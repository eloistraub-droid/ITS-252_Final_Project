import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { database, transaction } from './db';
import { calendarDate, categories, defaultColumns, reorder, type Board, type BoardSummary, type Column, type Member, type Task } from './model';

export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const id = z.uuid();
const name = z.string().trim().min(1).max(80);
const revision = z.number().int().nonnegative();
const taskFields = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(5000),
  category: z.enum(categories),
  assigneeId: z.string().min(1).max(128).nullable(),
  dueDate: z.iso.date().nullable(),
});

export const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('renameBoard'), name, revision }),
  z.object({ action: z.literal('deleteBoard'), revision }),
  z.object({ action: z.literal('addColumn'), name, revision }),
  z.object({ action: z.literal('renameColumn'), columnId: id, name, revision }),
  z.object({ action: z.literal('deleteColumn'), columnId: id, revision }),
  taskFields.extend({ action: z.literal('addTask'), columnId: id, revision }),
  taskFields.extend({ action: z.literal('editTask'), taskId: id, revision }),
  z.object({ action: z.literal('deleteTask'), taskId: id, revision }),
  z.object({ action: z.literal('moveTask'), taskId: id, columnId: id, position: z.number().int().nonnegative(), revision }),
  z.object({ action: z.literal('createCode') }),
  z.object({ action: z.literal('revokeCode') }),
  z.object({ action: z.literal('invite'), email: z.string().trim().toLowerCase().pipe(z.email().max(254)) }),
  z.object({ action: z.literal('removeMember'), memberId: z.string().min(1).max(128), revision }),
]);

export const createBoardInput = z.object({ name });
export const joinInput = z.object({ code: z.string().trim().max(32) });
export const invitationResponse = z.object({ accept: z.boolean() });

const expired = "completed_at <= now() - interval '7 days'";

const summaryColumns = `b.id, b.name, m.role,
  EXISTS (SELECT 1 FROM board_members others WHERE others.board_id=b.id AND others.role='member') AS shared`;

export async function dashboard(userId: string) {
  const [boards, invitations] = await Promise.all([
    database().query<BoardSummary>(`SELECT ${summaryColumns} FROM boards b
      JOIN board_members m ON m.board_id=b.id WHERE m.user_id=$1 ORDER BY lower(b.name), b.id`, [userId]),
    database().query(`SELECT i.id, b.name FROM invitations i JOIN boards b ON b.id=i.board_id
      WHERE i.recipient_id=$1 AND i.expires_at>now() ORDER BY lower(b.name), i.id`, [userId]),
  ]);
  return { boards: boards.rows, invitations: invitations.rows };
}

export function createBoard(userId: string, title: string) {
  return transaction(async (client) => {
    const { rows: [board] } = await client.query('INSERT INTO boards(name) VALUES($1) RETURNING id', [title]);
    await client.query("INSERT INTO board_members VALUES($1,$2,'owner')", [board.id, userId]);
    for (const [position, column] of defaultColumns.entries()) {
      await client.query('INSERT INTO board_columns(board_id,name,color,position) VALUES($1,$2,$3,$4)',
        [board.id, column.name, column.color, position]);
    }
    return { id: board.id as string };
  });
}

export function readBoard(boardId: string, userId: string): Promise<Board> {
  return transaction(async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [board] } = await client.query<BoardSummary & { revision: number }>(
      `SELECT ${summaryColumns}, b.revision FROM boards b JOIN board_members m ON m.board_id=b.id
        WHERE b.id=$1 AND m.user_id=$2`, [boardId, userId]);
    if (!board) throw new RequestError(404, 'Board not found.');
    // The default columns keep their original positions even when renamed.
    const columns = await client.query<Omit<Column, 'tasks'>>(
      'SELECT id,name,color,position >= $2 AS "isCustom" FROM board_columns WHERE board_id=$1 ORDER BY position',
      [boardId, defaultColumns.length]);
    const tasks = await client.query<Task>(`SELECT id,column_id AS "columnId",title,description,category,
      assignee_id AS "assigneeId",due_date::text AS "dueDate" FROM tasks WHERE board_id=$1 AND (${expired}) IS NOT TRUE ORDER BY position`, [boardId]);
    const members = await client.query<Member>(`SELECT u.id,u.name FROM "user" u
      JOIN board_members m ON m.user_id=u.id WHERE m.board_id=$1 ORDER BY lower(u.name),u.id`, [boardId]);
    return { ...board, members: members.rows, columns: columns.rows.map((column) => ({
      ...column, tasks: tasks.rows.filter((task) => task.columnId === column.id),
    })) };
  });
}

async function lockBoard(client: PoolClient, boardId: string) {
  const { rows: [board] } = await client.query('SELECT revision FROM boards WHERE id=$1 FOR UPDATE', [boardId]);
  if (!board) throw new RequestError(404, 'Board not found.');
  return board.revision as number;
}

async function bump(client: PoolClient, boardId: string) {
  await client.query('UPDATE boards SET revision=revision+1 WHERE id=$1', [boardId]);
}

async function requireColumn(client: PoolClient, boardId: string, columnId: string) {
  const { rows: [column] } = await client.query<{ position: number }>(
    'SELECT position FROM board_columns WHERE board_id=$1 AND id=$2', [boardId, columnId]);
  if (!column) throw new RequestError(404, 'Column not found.');
  return column;
}

async function requireTask(client: PoolClient, boardId: string, taskId: string) {
  const { rows: [task] } = await client.query<{ columnId: string; dueDate: string | null }>(
    `SELECT column_id AS "columnId", due_date::text AS "dueDate" FROM tasks WHERE board_id=$1 AND id=$2 AND (${expired}) IS NOT TRUE`, [boardId, taskId]);
  if (!task) throw new RequestError(404, 'Task not found.');
  return task;
}

async function writePositions(client: PoolClient, columnId: string, taskIds: string[]) {
  await client.query(`UPDATE tasks SET column_id=$1, position=ordered.position-1
    FROM unnest($2::uuid[]) WITH ORDINALITY AS ordered(id,position) WHERE tasks.id=ordered.id`, [columnId, taskIds]);
}

async function taskIds(client: PoolClient, columnId: string) {
  const { rows } = await client.query<{ id: string }>('SELECT id FROM tasks WHERE column_id=$1 ORDER BY position', [columnId]);
  return rows.map(({ id }) => id);
}

const membersAllowed = new Set(['addTask', 'editTask', 'deleteTask', 'moveTask']);
const digest = (code: string) => createHash('sha256').update(code).digest('hex');

export function changeBoard(boardId: string, userId: string, input: z.infer<typeof command>, timeZone: string) {
  return transaction(async (client) => {
    const current = await lockBoard(client, boardId);
    const { rows: [member] } = await client.query('SELECT role FROM board_members WHERE board_id=$1 AND user_id=$2', [boardId, userId]);
    if (!member) throw new RequestError(404, 'Board not found.');
    if (member.role !== 'owner' && !membersAllowed.has(input.action)) {
      throw new RequestError(403, 'Only the board owner can do this.');
    }
    if ('revision' in input && input.revision !== current) {
      throw new RequestError(409, 'This board changed. Review the updated board and try again.');
    }

    switch (input.action) {
      case 'deleteBoard':
        await client.query('DELETE FROM boards WHERE id=$1', [boardId]);
        return { ok: true };
      case 'renameBoard':
        await client.query('UPDATE boards SET name=$2 WHERE id=$1', [boardId, input.name]);
        break;
      case 'addColumn':
        await client.query(`INSERT INTO board_columns(board_id,name,color,position)
          SELECT $1,$2,'blue',coalesce(max(position)+1,0) FROM board_columns WHERE board_id=$1`, [boardId, input.name]);
        break;
      case 'renameColumn':
        await requireColumn(client, boardId, input.columnId);
        await client.query('UPDATE board_columns SET name=$2 WHERE id=$1', [input.columnId, input.name]);
        break;
      case 'deleteColumn': {
        const column = await requireColumn(client, boardId, input.columnId);
        if (column.position < defaultColumns.length) {
          throw new RequestError(400, 'Only custom columns can be deleted.');
        }
        const movedTasks = await taskIds(client, input.columnId);
        if (movedTasks.length) {
          const { rows: [destination] } = await client.query<{ id: string }>(
            'SELECT id FROM board_columns WHERE board_id=$1 AND position=0', [boardId]);
          if (!destination) throw new RequestError(409, 'The board needs its first column to move these tasks.');
          const existingTasks = await taskIds(client, destination.id);
          await writePositions(client, destination.id, [...existingTasks, ...movedTasks]);
        }
        await client.query('DELETE FROM board_columns WHERE board_id=$1 AND id=$2', [boardId, input.columnId]);
        break;
      }
      case 'addTask':
      case 'editTask': {
        const previous = input.action === 'editTask' ? await requireTask(client, boardId, input.taskId) : null;
        if (input.dueDate && input.dueDate !== previous?.dueDate && input.dueDate < calendarDate(new Date(), timeZone)) {
          throw new RequestError(400, 'Choose a due date of today or later.');
        }
        if (input.assigneeId) {
          const assignee = await client.query('SELECT 1 FROM board_members WHERE board_id=$1 AND user_id=$2', [boardId, input.assigneeId]);
          if (!assignee.rowCount) throw new RequestError(400, 'Choose a member of this board.');
        }
        const fields = [input.title, input.description, input.category, input.assigneeId, input.dueDate];
        if (input.action === 'addTask') {
          await requireColumn(client, boardId, input.columnId);
          await client.query(`INSERT INTO tasks(board_id,column_id,title,description,category,assignee_id,due_date,position)
            SELECT $1,$2,$3,$4,$5,$6,$7,coalesce(max(position)+1,0) FROM tasks WHERE column_id=$2`,
          [boardId, input.columnId, ...fields]);
        } else {
          await client.query('UPDATE tasks SET title=$2,description=$3,category=$4,assignee_id=$5,due_date=$6 WHERE id=$1',
            [input.taskId, ...fields]);
        }
        break;
      }
      case 'deleteTask': {
        const { columnId } = await requireTask(client, boardId, input.taskId);
        await client.query('DELETE FROM tasks WHERE id=$1', [input.taskId]);
        await writePositions(client, columnId, await taskIds(client, columnId));
        break;
      }
      case 'moveTask': {
        const { columnId: source } = await requireTask(client, boardId, input.taskId);
        await requireColumn(client, boardId, input.columnId);
        const { rows } = await client.query<{ id: string; archived: boolean }>(
          `SELECT id, (${expired}) IS TRUE AS archived FROM tasks WHERE column_id=$1 ORDER BY position`, [input.columnId]);
        const visible = rows.filter(({ archived }) => !archived).map(({ id }) => id);
        const archived = rows.filter((task) => task.archived).map(({ id }) => id);
        await writePositions(client, input.columnId, [...reorder(visible, input.taskId, input.position), ...archived]);
        if (source !== input.columnId) await writePositions(client, source, await taskIds(client, source));
        break;
      }
      case 'createCode': {
        const code = randomBytes(10).toString('hex').toUpperCase();
        await client.query(`INSERT INTO join_codes VALUES($1,$2,now()+interval '7 days')
          ON CONFLICT (board_id) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at`, [boardId, digest(code)]);
        return { code };
      }
      case 'revokeCode':
        await client.query('DELETE FROM join_codes WHERE board_id=$1', [boardId]);
        return { ok: true };
      case 'invite':
        await client.query(`INSERT INTO invitations(board_id,recipient_id,expires_at)
          SELECT $1,u.id,now()+interval '7 days' FROM "user" u WHERE u.email=$2
          AND NOT EXISTS (SELECT 1 FROM board_members WHERE board_id=$1 AND user_id=u.id)
          ON CONFLICT(board_id,recipient_id) DO UPDATE SET expires_at=excluded.expires_at`, [boardId, input.email]);
        return { ok: true };
      case 'removeMember':
        if (userId === input.memberId) throw new RequestError(400, 'The owner must stay on the board.');
        await client.query('UPDATE tasks SET assignee_id=NULL WHERE board_id=$1 AND assignee_id=$2', [boardId, input.memberId]);
        await client.query('DELETE FROM board_members WHERE board_id=$1 AND user_id=$2', [boardId, input.memberId]);
        break;
    }
    await bump(client, boardId);
    return { ok: true };
  });
}

async function addMember(client: PoolClient, boardId: string, userId: string) {
  const inserted = await client.query(`INSERT INTO board_members VALUES($1,$2,'member') ON CONFLICT DO NOTHING`, [boardId, userId]);
  await client.query('DELETE FROM invitations WHERE board_id=$1 AND recipient_id=$2', [boardId, userId]);
  if (inserted.rowCount) await bump(client, boardId);
  return { id: boardId };
}

export function joinBoard(code: string, userId: string) {
  return transaction(async (client) => {
    const normalized = code.toUpperCase().replace(/[\s-]/g, '');
    if (!/^[A-F0-9]{20}$/.test(normalized)) throw new RequestError(404, 'This code is invalid or expired.');
    const token = digest(normalized);
    const { rows: [match] } = await client.query('SELECT board_id FROM join_codes WHERE digest=$1 AND expires_at>now()', [token]);
    if (!match) throw new RequestError(404, 'This code is invalid or expired.');
    await lockBoard(client, match.board_id);
    const valid = await client.query('SELECT 1 FROM join_codes WHERE board_id=$1 AND digest=$2 AND expires_at>now()', [match.board_id, token]);
    if (!valid.rowCount) throw new RequestError(404, 'This code is invalid or expired.');
    return addMember(client, match.board_id, userId);
  });
}

export function respondToInvitation(invitation: string, userId: string, accept: boolean) {
  return transaction(async (client) => {
    const { rows: [match] } = await client.query(
      'SELECT board_id FROM invitations WHERE id=$1 AND recipient_id=$2 AND expires_at>now()', [invitation, userId]);
    if (!match) throw new RequestError(404, 'Invitation not found.');
    await lockBoard(client, match.board_id);
    const consumed = await client.query(
      'DELETE FROM invitations WHERE id=$1 AND recipient_id=$2 AND expires_at>now()', [invitation, userId]);
    if (!consumed.rowCount) throw new RequestError(404, 'Invitation not found.');
    return accept ? addMember(client, match.board_id, userId) : { ok: true };
  });
}
