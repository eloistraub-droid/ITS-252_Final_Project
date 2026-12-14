import { randomUUID } from 'node:crypto';
import { test, expect, type APIRequestContext, type Browser } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { Pool } from 'pg';
import type { Board, Dashboard } from './types';
import { calendarDate } from '../lib/model';

const password = 'Student Kanban test password';
const futureDueDate = calendarDate(new Date(Date.now() + 604800000), 'UTC');
const origin = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000';

async function account(browser: Browser, name: string) {
  const context = await browser.newContext({ baseURL: origin, extraHTTPHeaders: { Origin: origin } });
  const email = `${randomUUID()}@example.com`;
  const response = await context.request.post('/api/auth/sign-up/email', {
    data: { email, name, password, confirmPassword: password },
  });
  expect(response.status(), await response.text()).toBe(200);
  return { context, email, user: (await response.json()).user as { id: string } };
}

async function snapshot(request: APIRequestContext, id: string): Promise<Board> {
  const response = await request.get('/api/boards/' + id);
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function change(request: APIRequestContext, id: string, data: object) {
  const response = await request.post('/api/boards/' + id, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

test('auth validation, board CRUD, ordering, invitations and member permissions', async ({ browser, request }) => {
  const mismatch = await request.post('/api/auth/sign-up/email', { headers: { Origin: origin }, data: {
    email: 'mismatch@example.com', name: 'Test', password, confirmPassword: 'different',
  } });
  expect(mismatch.status()).toBe(400);
  expect((await request.get('/api/boards')).status()).toBe(401);
  const owner = await account(browser, 'Owner');
  const codeGuest = await account(browser, 'Code guest');
  const emailGuest = await account(browser, 'Email guest');
  const ownerApi = owner.context.request;
  const codeApi = codeGuest.context.request;
  const emailApi = emailGuest.context.request;
  const created = await ownerApi.post('/api/boards', { data: { name: 'Weekly plan' } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  let board = await snapshot(ownerApi, id);
  const [todo, progress, complete] = board.columns;
  expect(board.columns.map(({ name, color }) => [name, color])).toEqual([
    ['To Do', 'gray'], ['In Progress', 'orange'], ['Complete', 'green'],
  ]);
  expect((await codeApi.get('/api/boards/' + id)).status()).toBe(404);
  expect((await codeApi.post('/api/boards/' + id, { data: { action: 'createCode' } })).status()).toBe(404);

  const { code } = await change(ownerApi, id, { action: 'createCode' });
  expect((await codeApi.post('/api/join', { data: { code: code.toLowerCase() } })).status()).toBe(200);
  await change(ownerApi, id, { action: 'revokeCode' });
  expect((await emailApi.post('/api/join', { data: { code } })).status()).toBe(404);
  await change(ownerApi, id, { action: 'invite', email: emailGuest.email });
  const { invitations }: Dashboard = await (await emailApi.get('/api/boards')).json();
  expect(invitations).toHaveLength(1);
  expect((await codeApi.post('/api/invitations/' + invitations[0].id, { data: { accept: true } })).status()).toBe(404);
  expect((await emailApi.post('/api/invitations/' + invitations[0].id, { data: { accept: true } })).status()).toBe(200);
  board = await snapshot(ownerApi, id);
  expect(board.members).toHaveLength(3);
  expect(board.shared).toBe(true);
  expect((await codeApi.post('/api/boards/' + id, { data: {
    action: 'renameBoard', name: 'Forbidden', revision: board.revision,
  } })).status()).toBe(403);

  const fields = { description: 'Practice problems', category: 'Homework', assigneeId: emailGuest.user.id, dueDate: futureDueDate };
  await change(codeApi, id, { action: 'addTask', columnId: todo.id, title: 'Task A', ...fields, revision: board.revision });
  board = await snapshot(ownerApi, id);
  const a = board.columns[0].tasks[0].id;
  await change(ownerApi, id, { action: 'addTask', columnId: todo.id, title: 'Task B', ...fields, revision: board.revision });
  board = await snapshot(ownerApi, id);
  await change(ownerApi, id, { action: 'moveTask', taskId: a, columnId: todo.id, position: 1, revision: board.revision });
  board = await snapshot(ownerApi, id);
  expect(board.columns[0].tasks.map(({ title }) => title)).toEqual(['Task B', 'Task A']);
  const updates = await Promise.all([
    ownerApi.post('/api/boards/' + id, { data: { action: 'moveTask', taskId: a, columnId: complete.id, position: 0, revision: board.revision } }),
    emailApi.post('/api/boards/' + id, { data: { action: 'moveTask', taskId: a, columnId: progress.id, position: 0, revision: board.revision } }),
  ]);
  expect(updates.map((response) => response.status()).sort()).toEqual([200, 409]);
  board = await snapshot(codeApi, id);
  expect(board.columns.slice(1).flatMap(({ tasks }) => tasks).map(({ id: taskId }) => taskId)).toEqual([a]);
  await change(ownerApi, id, { action: 'editTask', taskId: a, title: 'Updated', ...fields, revision: board.revision });
  board = await snapshot(ownerApi, id);
  await change(ownerApi, id, { action: 'removeMember', memberId: emailGuest.user.id, revision: board.revision });
  expect((await emailApi.get('/api/boards/' + id)).status()).toBe(404);
  board = await snapshot(ownerApi, id);
  expect(board.columns.flatMap(({ tasks }) => tasks).find(({ id: taskId }) => taskId === a)?.assigneeId).toBeNull();
  await change(ownerApi, id, { action: 'deleteTask', taskId: a, revision: board.revision });
  board = await snapshot(ownerApi, id);
  await change(ownerApi, id, { action: 'renameBoard', name: 'Renamed board', revision: board.revision });
  board = await snapshot(ownerApi, id);
  expect(board.name).toBe('Renamed board');
  await change(ownerApi, id, { action: 'deleteBoard', revision: board.revision });
  expect((await codeApi.get('/api/boards/' + id)).status()).toBe(404);
  for (const accountContext of [owner.context, codeGuest.context, emailGuest.context]) await accountContext.close();
});

test('task movement, saved status, accessibility, and responsive layout', async ({ browser }) => {
  const { context, email } = await account(browser, 'Student');
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Create a board' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Design project');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Add task to To Do' }).click();
  await page.getByLabel('Title').fill('Design review');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const card = page.getByRole('listitem', { name: 'Design review, To Do' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Actions for Design review' }).click();
  await expect(page.getByRole('dialog', { name: 'Task actions' })).toBeVisible();
  await page.keyboard.press('Escape');
  const from = (await card.getByText('Design review', { exact: true }).boundingBox())!;
  const to = (await page.getByRole('region', { name: 'In Progress' }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 110, { steps: 16 });
  await page.mouse.up();
  const inProgress = page.getByRole('listitem', { name: 'Design review, In Progress' });
  await expect(inProgress).toBeVisible();
  await inProgress.click({ button: 'right' });
  await page.getByRole('button', { name: 'Move task', exact: true }).click();
  await page.getByRole('combobox', { name: 'Column', exact: true }).selectOption({ label: 'Complete' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('listitem', { name: 'Design review, Complete' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Design project Private' }).click();
  await expect(page.getByRole('listitem', { name: 'Design review, Complete' })).toBeVisible();

  for (const width of [1200, 820, 390]) {
    await page.setViewportSize({ width, height: 850 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(result.violations).toEqual([]);
  }
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('heading', { name: 'Make room for what’s due.' })).toBeVisible();
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  await page.locator('form').getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Design project Private' })).toBeVisible();
  await context.close();
});

test('the owner can delete a custom column and its tasks move to the first column in order', async ({ browser }) => {
  const owner = await account(browser, 'Column owner');
  const teammate = await account(browser, 'Teammate');
  const ownerApi = owner.context.request;
  const created = await ownerApi.post('/api/boards', { data: { name: 'Column test board' } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const { code } = await change(ownerApi, id, { action: 'createCode' });
  expect((await teammate.context.request.post('/api/join', { data: { code } })).ok()).toBe(true);
  let board = await snapshot(ownerApi, id);
  const [first] = board.columns;
  await change(ownerApi, id, { action: 'renameColumn', columnId: first.id, name: 'Next up', revision: board.revision });
  board = await snapshot(ownerApi, id);
  await change(ownerApi, id, { action: 'addColumn', name: 'Waiting', revision: board.revision });
  board = await snapshot(ownerApi, id);
  await change(ownerApi, id, { action: 'addColumn', name: 'Empty custom column', revision: board.revision });
  board = await snapshot(ownerApi, id);

  const waiting = board.columns.find(({ name }) => name === 'Waiting')!;
  const empty = board.columns.find(({ name }) => name === 'Empty custom column')!;
  for (const [title, columnId] of [['Already there', first.id], ['First task', waiting.id], ['Second task', waiting.id]]) {
    await change(ownerApi, id, {
      action: 'addTask', columnId, title, category: 'Project', description: 'Keep these details',
      dueDate: futureDueDate, assigneeId: teammate.user.id, revision: board.revision,
    });
    board = await snapshot(ownerApi, id);
  }

  const rejectDeletion = (request: APIRequestContext, columnId: string, revision = board.revision) =>
    request.post('/api/boards/' + id, { data: { action: 'deleteColumn', columnId, revision } });
  expect((await rejectDeletion(teammate.context.request, waiting.id)).status()).toBe(403);
  expect((await rejectDeletion(ownerApi, first.id)).status()).toBe(400);
  expect((await rejectDeletion(ownerApi, waiting.id, board.revision - 1)).status()).toBe(409);

  const page = await owner.context.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Column test board Shared' }).click();
  await page.getByRole('button', { name: 'Column actions for Next up' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Delete column', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Column actions for Waiting' }).press('Enter');
  await page.getByRole('button', { name: 'Delete column', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Delete column' });
  await expect(confirmation).toContainText('Any tasks in this column will move to “Next up”.');
  await confirmation.getByRole('button', { name: 'Delete column', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Waiting' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Next up' }).getByRole('listitem')).toHaveCount(3);

  board = await snapshot(teammate.context.request, id);
  expect(board.columns[0].tasks.map(({ title }) => title)).toEqual(['Already there', 'First task', 'Second task']);
  expect(board.columns[0].tasks[2]).toMatchObject({
    description: 'Keep these details', dueDate: futureDueDate, assigneeId: teammate.user.id, columnId: first.id,
  });
  await change(ownerApi, id, { action: 'deleteColumn', columnId: empty.id, revision: board.revision });
  expect((await snapshot(ownerApi, id)).columns.map(({ name }) => name)).toEqual(['Next up', 'In Progress', 'Complete']);

  await owner.context.close();
  await teammate.context.close();
});

test('past due dates are rejected and unfinished tasks become overdue after their due day', async ({ browser }) => {
  const { context } = await account(browser, 'Deadline tester');
  const request = context.request;
  const { id } = await (await request.post('/api/boards', { data: { name: 'Deadlines' } })).json();
  let board = await snapshot(request, id);
  const [todo, , complete] = board.columns;
  const today = calendarDate(new Date(), 'UTC');
  const yesterday = calendarDate(new Date(Date.now() - 86400000), 'UTC');
  const fields = { category: 'Homework', title: 'Read chapter', description: '', assigneeId: null };
  const endpoint = '/api/boards/' + id;
  const past = await request.post(endpoint, {
    data: { action: 'addTask', columnId: todo.id, ...fields, dueDate: yesterday, revision: board.revision },
  });
  expect(past.status()).toBe(400);
  expect(await past.json()).toMatchObject({ message: 'Choose a due date of today or later.' });
  await change(request, id, { action: 'addTask', columnId: todo.id, ...fields, dueDate: today, revision: board.revision });
  board = await snapshot(request, id);
  const taskId = board.columns[0].tasks[0].id;
  expect((await request.post(endpoint, {
    data: { action: 'editTask', taskId, ...fields, dueDate: yesterday, revision: board.revision },
  })).status()).toBe(400);
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(Date.now() + 172800000));
  await page.goto('/');
  await page.getByRole('button', { name: 'Deadlines Private' }).click();
  const card = page.getByRole('listitem', { name: 'Read chapter, To Do' });
  await expect(card).toHaveClass(/overdue/);
  await expect(card.getByText('Overdue · ' + today)).toBeVisible();
  await page.getByRole('button', { name: 'Add task to To Do' }).click();
  const dueInput = page.getByLabel('Due date', { exact: true });
  expect((await dueInput.getAttribute('min'))! > today).toBe(true);
  await dueInput.fill(today);
  expect(await dueInput.evaluate((element: HTMLInputElement) => element.validity.rangeUnderflow)).toBe(true);
  await page.keyboard.press('Escape');

  const cardBox = (await card.boundingBox())!;
  const completedLane = (await page.getByRole('region', { name: 'Complete' }).boundingBox())!;
  await page.mouse.move(cardBox.x + cardBox.width - 14, cardBox.y + cardBox.height - 10);
  await page.mouse.down();
  await page.mouse.move(completedLane.x + completedLane.width / 2, completedLane.y + 110, { steps: 16 });
  await page.mouse.up();
  await expect(page.getByText('Task completed. It will disappear from the board in 7 days.')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Deadlines Private' }).click();
  await expect(page.getByRole('listitem', { name: 'Read chapter, Complete' })).not.toHaveClass(/overdue/);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { rows: [saved] } = await pool.query('SELECT completed_at FROM tasks WHERE id=$1', [taskId]);
    expect(saved.completed_at).toBeTruthy();
    await pool.query("UPDATE tasks SET completed_at=now()-interval '7 days' WHERE id=$1", [taskId]);
    expect((await snapshot(request, id)).columns.find(({ id }) => id === complete.id)?.tasks).toEqual([]);
    expect((await pool.query('SELECT 1 FROM tasks WHERE id=$1', [taskId])).rowCount).toBe(1);
  } finally {
    await pool.end();
  }
  await context.close();
});
