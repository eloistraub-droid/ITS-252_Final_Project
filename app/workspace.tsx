'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { calendarDate, categories, type Board, type BoardSummary, type Column, type Invitation, type Member, type Task } from '@/lib/model';

class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function api<T>(path: string, payload?: Record<string, unknown>): Promise<T> {
  const response = await fetch('/api/' + path, payload === undefined ? { cache: 'no-store' } : {
    method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-Kanban-Time-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone,
    }, body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new ApiError(response.status, result?.message ?? 'Something went wrong.');
  return result;
}

type Viewer = { id: string; name: string };
type Dashboard = { boards: BoardSummary[]; invitations: Invitation[] };
type Panel = { type: 'board' | 'column' | 'task' | 'join' | 'share' | 'deleteBoard' | 'deleteTask' | 'deleteColumn' | 'move' | 'actions' | 'columnActions';
  column?: Column; task?: Task; anchor?: { x: number; y: number } };

const cardFirst: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const cards = hits.filter(({ id }) => args.droppableContainers.some((item) =>
    item.id === id && item.data.current?.columnId !== id));
  return cards.length ? cards : hits;
};

const emptyDashboard: Dashboard = { boards: [], invitations: [] };
const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong.';

function Dialog({ title, children, close, anchor }: {
  title: string; children: ReactNode; close: () => void; anchor?: Panel['anchor'];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const position = anchor ? {
    inset: 'auto', left: Math.max(8, Math.min(anchor.x, window.innerWidth - 248)),
    top: Math.max(8, Math.min(anchor.y, window.innerHeight - 230)), margin: 0, width: 240,
  } : undefined;
  return <dialog ref={dialog} style={position} aria-labelledby="dialog-title" onCancel={(event) => {
    event.preventDefault();
    close();
  }} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="dialog-content">
      <div className="dialog-header"><h2 id="dialog-title">{title}</h2>
        <button type="button" className="icon-button" aria-label="Close dialog" onClick={close}>×</button>
      </div>
      {children}
    </div>
  </dialog>;
}

function Password({ name, label, signup }: { name: string; label: string; signup: boolean }) {
  const [visible, setVisible] = useState(false);
  return <label>{label}<span className="password">
    <input name={name} type={visible ? 'text' : 'password'} required minLength={signup ? 15 : undefined}
      maxLength={128} autoComplete={signup ? 'new-password' : 'current-password'} />
    <button type="button" className="icon-button eye" aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
      onClick={() => setVisible(!visible)}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/>
        {visible && <path d="m4 4 16 16"/>}
      </svg>
    </button></span></label>;
}

function Preview() {
  return <div className="preview" aria-hidden="true">
    <div className="preview-top"><span className="board-mark">▦</span><div><small>BOARD</small><strong>My school week</strong></div></div>
    <div className="preview-grid">
      {[['To Do', 'gray', 'Homework', 'Read chapter 4'], ['In Progress', 'orange', 'Project', 'Outline group slides'],
        ['Complete', 'green', 'Exam Preparation', 'Review vocab']].map(([title, color, category, task]) =>
        <div className={'lane ' + color} key={title}><h3><i />{title}</h3>
          <div className="task-card"><span className="category">{category}</span><strong>{task}</strong></div>
        </div>)}
    </div>
  </div>;
}

function TaskDetails({ task, members, overdue = false }: { task: Task; members: Member[]; overdue?: boolean }) {
  return <>
    <span className="category">{task.category}</span>
    <strong className="task-title">{task.title}</strong>
    {task.description && <p className="task-description">{task.description}</p>}
    <div className="task-meta"><span>{members.find(({ id }) => id === task.assigneeId)?.name ?? 'Unassigned'}</span>
      <span>{task.dueDate ? <time className={overdue ? 'overdue-date' : undefined} dateTime={task.dueDate}>
        {overdue ? 'Overdue · ' : 'Due '}{task.dueDate}
      </time> : 'No due date'}</span></div>
  </>;
}

function Card({ task, column, members, today, open }: {
  task: Task; column: Column; members: Member[]; today: string; open: (panel: Panel) => void;
}) {
  const overdue = column.color !== 'green' && Boolean(task.dueDate && task.dueDate < today);
  const sortable = useSortable({ id: task.id, data: { columnId: column.id } });
  const actions = (x: number, y: number) => open({ type: 'actions', task, column, anchor: { x, y } });
  return <li ref={sortable.setNodeRef} className={overdue ? 'task-card overdue' : 'task-card'} aria-label={`${task.title}, ${column.name}`}
    {...sortable.listeners}
    style={{ transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition, opacity: sortable.isDragging ? 0.4 : 1 }}
    onContextMenu={(event) => { event.preventDefault(); actions(event.clientX, event.clientY); }}>
    <div className="card-tools">
      <button type="button" className="icon-button" aria-label={`Actions for ${task.title}`} aria-haspopup="dialog"
        onMouseDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()} onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        actions(rect.left, rect.bottom + 4);
      }}>⋯</button>
    </div>
    <TaskDetails task={task} members={members} overdue={overdue} />
  </li>;
}

function Lane({ column, board, today, open }: { column: Column; board: Board; today: string; open: (panel: Panel) => void }) {
  const lane = useDroppable({ id: column.id, data: { columnId: column.id } });
  return <section ref={lane.setNodeRef} className={`lane ${column.color}${lane.isOver ? ' over' : ''}`}
    aria-labelledby={`lane-${column.id}`} onContextMenu={(event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      open({ type: 'columnActions', column, anchor: { x: event.clientX, y: event.clientY } });
    }}>
    <div className="lane-heading">
      <h3 id={`lane-${column.id}`}><i />{column.name}<span>{column.tasks.length}</span></h3>
      <button className="icon-button" aria-label={`Add task to ${column.name}`} onClick={() => open({ type: 'task', column })}>+</button>
      {board.role === 'owner' && <button className="icon-button" aria-haspopup="dialog" aria-label={`Column actions for ${column.name}`}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          open({ type: 'columnActions', column, anchor: { x: rect.left, y: rect.bottom + 4 } });
        }}>⋯</button>}
    </div>
    {column.color === 'green' && <p className="lane-note">Completed tasks disappear from the board after 7 days.</p>}
    <SortableContext items={column.tasks.map(({ id }) => id)} strategy={verticalListSortingStrategy}>
      <ul>{column.tasks.map((task) => <Card key={task.id} {...{ task, column, members: board.members, today, open }} />)}</ul>
    </SortableContext>
    {column.tasks.length === 0 && <p className="lane-empty">No tasks yet</p>}
  </section>;
}

export function Workspace() {
  const [today, setToday] = useState(() => calendarDate());
  const [viewer, setViewer] = useState<Viewer | null>();
  const [screen, setScreen] = useState<'home' | 'signin' | 'signup'>('home');
  const [dashboard, setDashboard] = useState(emptyDashboard);
  const [board, setBoard] = useState<Board | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [dragging, setDragging] = useState<Task | null>(null);
  const [moveColumn, setMoveColumn] = useState('');
  const [movePosition, setMovePosition] = useState(0);
  const selected = useRef<string | null>(null);
  const active = useRef(false);
  const generation = useRef(0);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
  );

  useEffect(() => {
    api<{ user: Viewer } | null>('auth/get-session').then((session) => {
      setViewer(session?.user ?? null);
    }).catch((failure) => { setError(message(failure)); setViewer(null); });
  }, []);

  async function refreshBoard(id: string, requestGeneration = generation.current) {
    const value = await api<Board>('boards/' + id);
    if (requestGeneration === generation.current && selected.current === id) {
      setBoard((previous) => previous?.id === id && previous.revision > value.revision ? previous : value);
    }
  }

  async function refreshDashboard(requestGeneration = generation.current) {
    const value = await api<Dashboard>('boards');
    if (requestGeneration === generation.current) setDashboard(value);
  }

  async function select(id: string | null) {
    generation.current++;
    selected.current = id;
    setBoard(null);
    setPanel(null);
    setError('');
    if (id) await refreshBoard(id);
  }

  useEffect(() => {
    if (!viewer) return;
    const refresh = async () => {
      setToday(calendarDate());
      if (active.current) return;
      const requestGeneration = generation.current;
      const boardId = selected.current;
      try {
        await Promise.all([refreshDashboard(requestGeneration), boardId && refreshBoard(boardId, requestGeneration)]);
      } catch (failure) {
        if (generation.current !== requestGeneration) return;
        if (failure instanceof ApiError && failure.status === 401) {
          await select(null);
          setViewer(null);
          setScreen('signin');
        } else if (failure instanceof ApiError && failure.status === 404 && boardId) {
          await select(null);
          setNotice('This board is no longer available.');
          await refreshDashboard();
        } else {
          setError(message(failure));
        }
      }
    };
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [viewer]);

  async function run(work: () => Promise<void>) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try { await work(); }
    catch (failure) {
      setError(message(failure));
      if (failure instanceof ApiError && failure.status === 409 && selected.current) {
        try { await refreshBoard(selected.current); } catch { /* Keep the conflict message visible. */ }
      }
      if (failure instanceof ApiError && failure.status === 401 && viewer) {
        await select(null);
        setViewer(null);
        setScreen('signin');
        setError('Your session ended. Log in again.');
      }
    } finally { active.current = false; setBusy(false); }
  }

  function open(next: Panel) {
    setError('');
    setNotice('');
    setCode('');
    if (next.type === 'move') {
      setMoveColumn(next.column!.id);
      setMovePosition(next.column!.tasks.findIndex(({ id }) => id === next.task!.id));
    }
    setPanel(next);
  }

  async function change(payload: Record<string, unknown>, close = true) {
    if (!board) return;
    const completedColumn = board.columns.find(({ color }) => color === 'green');
    const completed = completedColumn && payload.columnId === completedColumn.id &&
      (payload.action === 'addTask' || (payload.action === 'moveTask' &&
        !completedColumn.tasks.some(({ id }) => id === payload.taskId)));
    const result = await api<{ code?: string }>('boards/' + board.id, { revision: board.revision, ...payload });
    if (payload.action === 'deleteBoard') await select(null);
    else if (payload.action !== 'invite' && !result.code) await refreshBoard(board.id);
    await refreshDashboard();
    if (close) setPanel(null);
    if (result.code) setCode(result.code);
    if (completed) {
      setNotice('Task completed. It will disappear from the board in 7 days.');
      return;
    }
    setNotice(payload.action === 'invite' ? 'An invitation will appear if the email matches a registered account.' :
      payload.action === 'revokeCode' ? 'Joining code revoked.' : payload.action === 'moveTask' ? 'Task moved.' : 'Saved.');
  }

  function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      const signup = screen === 'signup';
      if (signup && data.password !== data.confirmPassword) throw new Error('Passwords must match.');
      const result = await api<{ user: Viewer }>(`auth/${signup ? 'sign-up' : 'sign-in'}/email`,
        { ...data, email: String(data.email).trim().toLowerCase() });
      setViewer(result.user);
    });
  }

  function submitPanel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      if (!panel) return;
      if (panel.type === 'join' || (panel.type === 'board' && !board)) {
        const endpoint = panel.type === 'join' ? 'join' : 'boards';
        const value = await api<{ id: string }>(endpoint, data);
        await select(value.id);
        await refreshDashboard();
      } else if (panel.type === 'board') {
        await change({ action: 'renameBoard', name: data.name });
      } else if (panel.type === 'column') {
        await change({ action: panel.column ? 'renameColumn' : 'addColumn', columnId: panel.column?.id, name: data.name });
      } else if (panel.type === 'task') {
        const dueDate = typeof data.dueDate === 'string' && data.dueDate ? data.dueDate : null;
        if (dueDate && dueDate !== panel.task?.dueDate && dueDate < calendarDate()) {
          throw new Error('Choose a due date of today or later.');
        }
        await change({
          action: panel.task ? 'editTask' : 'addTask', taskId: panel.task?.id, columnId: panel.column?.id,
          ...data, assigneeId: data.assigneeId || null, dueDate,
        });
      } else if (panel.type === 'move') {
        await change({ action: 'moveTask', taskId: panel.task?.id, columnId: moveColumn, position: movePosition });
      } else if (panel.type === 'share') {
        await change({ action: 'invite', email: data.email }, false);
        const form = document.querySelector<HTMLFormElement>('#invite-form');
        form?.reset();
      }
    });
  }

  function endDrag(event: DragEndEvent) {
    setDragging(null);
    const target = event.over;
    if (!board || !target || event.active.id === target.id) return;
    const dest = board.columns.find(({ id }) => id === target.data.current?.columnId);
    if (!dest) return;
    const index = dest.tasks.findIndex(({ id }) => id === target.id);
    const movedBetweenColumns = event.active.data.current?.columnId !== dest.id;
    const translated = event.active.rect.current.translated;
    const afterTarget = movedBetweenColumns && translated &&
      translated.top + translated.height / 2 > target.rect.top + target.rect.height / 2;
    void run(() => change({ action: 'moveTask', taskId: event.active.id, columnId: dest.id,
      position: index < 0 ? dest.tasks.length : index + (afterTarget ? 1 : 0) }));
  }

  const titles = { board: board ? 'Rename board' : 'Create board', column: panel?.column ? 'Rename column' : 'Add column',
    task: panel?.task ? 'Edit task' : 'Add task', join: 'Join a board', share: 'Share board', move: 'Move task',
    deleteBoard: 'Delete board', deleteTask: 'Delete task', deleteColumn: 'Delete column',
    actions: 'Task actions', columnActions: 'Column actions' };
  const destinationCount = board?.columns.find(({ id }) => id === moveColumn)?.tasks.filter(({ id }) => id !== panel?.task?.id).length ?? 0;

  return <>
    <header className="topbar">
      <button className="brand" onClick={() => viewer ? void select(null) : (setScreen('home'), setError(''))}>
        <span className="logo" aria-hidden="true"><i/><i/><i/></span> Student Kanban
      </button>
      {viewer ? <div className="header-actions"><span>{viewer.name}</span>
        <button className="button secondary" disabled={busy} onClick={() => void run(async () => {
          await api('auth/sign-out', {});
          await select(null);
          setDashboard(emptyDashboard);
          setViewer(null);
          setScreen('home');
        })}>Log out</button>
      </div> : <button className="button secondary" onClick={() => { setError(''); setScreen('signin'); }}>Log in</button>}
    </header>
    {viewer === undefined ? <main className="loading" role="status">Loading…</main> :
      !viewer ? <main className="landing">
        {screen === 'home' ? <div className="hero">
          <div><h1>Make room for what’s due.</h1><p>Organize assignments, track your progress, and plan group projects on shared boards.</p>
            <button className="button primary" onClick={() => { setError(''); setScreen('signup'); }}>Create an account</button>
          </div>
          <Preview />
        </div> : <section className="auth-box">
          <h1>{screen === 'signup' ? 'Create your account' : 'Log in'}</h1>
          <form key={screen} onSubmit={submitAuth} className="form">
            <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
            {screen === 'signup' && <>
              <label>Display name <small>Optional</small><input name="name" autoComplete="nickname" maxLength={60} /></label>
              <label>School name <small>Optional</small><input name="school" autoComplete="organization" maxLength={120} /></label>
            </>}
            <Password name="password" label="Password" signup={screen === 'signup'} />
            {screen === 'signup' && <><small>Use at least 15 characters.</small><Password name="confirmPassword" label="Confirm password" signup /></>}
            {error && <p className="error" role="alert">{error}</p>}
            <button className="button primary" disabled={busy}>{screen === 'signup' ? 'Sign up' : 'Log in'}</button>
          </form>
          <button className="text-button" onClick={() => { setError(''); setScreen(screen === 'signup' ? 'signin' : 'signup'); }}>
            {screen === 'signup' ? 'Already have an account? Log in' : 'New here? Create an account'}
          </button>
        </section>}
      </main> : <main className="workspace">
        <aside className="sidebar" aria-label="Workspace">
          <div className="side-heading"><h2>Your boards</h2><button className="icon-button" aria-label="Create board" disabled={busy}
            onClick={() => { void select(null); open({ type: 'board' }); }}>+</button></div>
          <nav aria-label="Your boards">
            {dashboard.boards.map((item) => <button key={item.id} className="board-link" aria-current={board?.id === item.id ? 'page' : undefined}
              disabled={busy} onClick={() => void run(() => select(item.id))}><span>{item.name}</span><small>{item.shared ? 'Shared' : 'Private'}</small></button>)}
          </nav>
          <button className="button secondary" disabled={busy} onClick={() => open({ type: 'join' })}>Join with a code</button>
          <div className="invitations">
            <h2>Invitations</h2>
            {dashboard.invitations.length === 0 && <p>No pending invitations.</p>}
            {dashboard.invitations.map((invitation) => <div className="invitation" key={invitation.id}>
              <strong>{invitation.name}</strong>
              <div className="actions">
                <button className="button primary" disabled={busy} onClick={() => void run(async () => {
                  const value = await api<{ id: string }>('invitations/' + invitation.id, { accept: true });
                  await select(value.id); await refreshDashboard();
                })}>Accept</button>
                <button className="button secondary" disabled={busy} onClick={() => void run(async () => {
                  await api('invitations/' + invitation.id, { accept: false }); await refreshDashboard();
                })}>Decline</button>
              </div>
            </div>)}
          </div>
        </aside>
        <div className="main-board">
          {error && !panel && <p className="error" role="alert">{error}</p>}
          <div className="status" role="status">{!panel && notice}</div>
          {!board ? <section className="welcome">
            <span className="board-mark" aria-hidden="true">▦</span>
            <h1>Your schoolwork, organized</h1><p>Create a board for a class or project, or open one from your workspace.</p>
            <button className="button primary" disabled={busy} onClick={() => open({ type: 'board' })}>Create a board</button>
          </section> : <>
            <div className="board-header">
              <div><small>{board.shared ? 'Shared board' : 'Private board'}</small><h1>{board.name}</h1></div>
              {board.role === 'owner' && <div className="actions">
                <button className="button secondary" disabled={busy} onClick={() => open({ type: 'column' })}>Add column</button>
                <button className="button secondary" disabled={busy} onClick={() => open({ type: 'board' })}>Rename board</button>
                <button className="button primary" disabled={busy} onClick={() => open({ type: 'share' })}>Share board</button>
                <button className="icon-button" disabled={busy} aria-label="Delete board" title="Delete board" onClick={() => open({ type: 'deleteBoard' })}>×</button>
              </div>}
            </div>
            <DndContext sensors={sensors} collisionDetection={cardFirst}
              accessibility={{ announcements: {
                onDragStart: () => 'Task picked up.',
                onDragOver: () => undefined,
                onDragEnd: () => undefined,
                onDragCancel: () => 'Task movement canceled.',
              } }}
              onDragStart={({ active: item }) => setDragging(board.columns.flatMap(({ tasks }) => tasks).find(({ id }) => id === item.id) ?? null)}
              onDragEnd={endDrag} onDragCancel={() => setDragging(null)}>
              <div className="board-grid">{board.columns.map((column) => <Lane key={column.id} {...{ column, board, today, open }} />)}</div>
              <DragOverlay dropAnimation={null}>{dragging && <div className="task-card drag-preview" aria-hidden="true">
                <TaskDetails task={dragging} members={board.members} />
              </div>}</DragOverlay>
            </DndContext>
          </>}
        </div>
      </main>}
    {panel && <Dialog key={panel.type} title={titles[panel.type]} close={() => { if (!busy) { setPanel(null); setError(''); } }} anchor={panel.anchor}>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {(panel.type === 'actions' || panel.type === 'columnActions') && <div className="menu-items">
        {panel.type === 'actions' ? <>
          <button onClick={() => open({ ...panel, type: 'task', anchor: undefined })}>Edit task</button>
          <button onClick={() => open({ ...panel, type: 'move', anchor: undefined })}>Move task</button>
          <button onClick={() => open({ ...panel, type: 'deleteTask', anchor: undefined })}>Delete task</button>
        </> : <>
          <button onClick={() => open({ ...panel, type: 'task', anchor: undefined })}>Add task</button>
          {board?.role === 'owner' && <>
            <button onClick={() => open({ ...panel, type: 'column', anchor: undefined })}>Rename column</button>
            {panel.column?.isCustom && <button onClick={() => open({ ...panel, type: 'deleteColumn', anchor: undefined })}>Delete column</button>}
          </>}
        </>}
      </div>}
      {panel.type === 'deleteColumn' && <>
        <p>Delete “{panel.column?.name}”? Any tasks in this column will move to “{board?.columns[0]?.name}”.</p>
        <button className="button danger" disabled={busy} onClick={() => void run(() =>
          change({ action: 'deleteColumn', columnId: panel.column?.id }))}>Delete column</button>
      </>}
      {(panel.type === 'deleteBoard' || panel.type === 'deleteTask') && <>
        <p>{panel.type === 'deleteBoard' ? `Delete “${board?.name}” and all its tasks?` : `Delete “${panel.task?.title}”?`}</p>
        <button className="button danger" disabled={busy} onClick={() => void run(() => change({ action: panel.type, taskId: panel.task?.id }))}>Delete</button>
      </>}
      {panel.type === 'share' && <div className="share-tools">
        <div><h3>Joining code</h3><p>Anyone with the code and an account can join for up to seven days.</p>
          <div className="actions">
            <button className="button secondary" disabled={busy} onClick={() => void run(() => change({ action: 'createCode' }, false))}>Generate code</button>
            <button className="button secondary" disabled={busy} onClick={() => void run(async () => {
              await change({ action: 'revokeCode' }, false); setCode('');
            })}>Revoke code</button>
          </div>
          {code && <label>Share this code<input readOnly value={code} onFocus={(event) => event.currentTarget.select()} /></label>}
        </div>
        <form className="form" id="invite-form" onSubmit={submitPanel}>
          <label>Invite by account email<input type="email" name="email" required maxLength={254} /></label>
          <button className="button primary" disabled={busy}>Send invitation</button>
        </form>
        <section><h3>Members</h3><ul className="member-list">{board?.members.map((member) => <li key={member.id}>
          {member.name}{member.id === viewer?.id ? <small>Owner</small> :
            <button className="text-button" disabled={busy} aria-label={`Remove ${member.name}`} onClick={() =>
              void run(() => change({ action: 'removeMember', memberId: member.id }, false))}>Remove</button>}
        </li>)}</ul></section>
      </div>}
      {['board', 'column', 'task', 'move', 'join'].includes(panel.type) && <form className="form" onSubmit={submitPanel}>
        {(panel.type === 'board' || panel.type === 'column') && <label>Name<input name="name" required maxLength={80}
          defaultValue={panel.type === 'board' ? board?.name : panel.column?.name} /></label>}
        {panel.type === 'join' && <label>Joining code<input name="code" required maxLength={32} autoComplete="off" /></label>}
        {panel.type === 'task' && <>
          <label>Title<input name="title" required maxLength={160} defaultValue={panel.task?.title} /></label>
          <label>Description<textarea name="description" rows={3} maxLength={5000} defaultValue={panel.task?.description} /></label>
          <label>Category<select name="category" defaultValue={panel.task?.category}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
          <label>Assignee<select name="assigneeId" defaultValue={panel.task?.assigneeId ?? ''}>
            <option value="">Unassigned</option>{board?.members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</select></label>
          <label>Due date<input name="dueDate" type="date" defaultValue={panel.task?.dueDate ?? ''}
            min={panel.task?.dueDate && panel.task.dueDate < today ? undefined : today} /></label>
          <p className="field-note">Status: {panel.column?.name}</p>
        </>}
        {panel.type === 'move' && <>
          <label>Column<select value={moveColumn} onChange={(event) => { setMoveColumn(event.target.value); setMovePosition(0); }}>
            {board?.columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
          <label>Position<select value={Math.min(movePosition, destinationCount)} onChange={(event) => setMovePosition(Number(event.target.value))}>
            {Array.from({ length: destinationCount + 1 }, (_, index) => <option key={index} value={index}>{index + 1}</option>)}</select></label>
        </>}
        <button className="button primary" disabled={busy}>{panel.type === 'join' ? 'Join board' : 'Save'}</button>
      </form>}
    </Dialog>}
  </>;
}
