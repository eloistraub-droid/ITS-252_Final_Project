import { randomUUID } from 'node:crypto';
import { test, expect, type APIRequestContext, type Browser } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { Board, Dashboard } from './types';

const password = 'Student Kanban test password';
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

  const fields = { description: 'Practice problems', category: 'Homework', assigneeId: emailGuest.user.id, dueDate: '2027-01-15' };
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
  const grip = card.locator('.grip');
  const from = (await grip.boundingBox())!;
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
