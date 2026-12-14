import { z } from 'zod';
import { auth } from '@/lib/auth';
import {
  changeBoard, command, createBoard, createBoardInput, dashboard, invitationResponse,
  joinBoard, joinInput, readBoard, RequestError, respondToInvitation,
} from '@/lib/boards';

export const runtime = 'nodejs';

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

async function body(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    throw new RequestError(415, 'Send JSON.');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError(400, 'Request body is missing.');
  const decoder = new TextDecoder();
  let size = 0;
  let data = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 32768) {
      await reader.cancel();
      throw new RequestError(413, 'Request is too large.');
    }
    data += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(data + decoder.decode()) as unknown; }
  catch { throw new RequestError(400, 'Invalid JSON.'); }
}

function requestTimeZone(request: Request) {
  const timeZone = request.headers.get('x-kanban-time-zone') || 'UTC';
  if (timeZone.length <= 64) {
    try { return new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone; }
    catch { /* Clients without a valid time zone use UTC. */ }
  }
  return 'UTC';
}

async function handle(request: Request, context: { params: Promise<{ path: string[] }> }) {
  try {
    const write = request.method === 'POST';
    if (write && request.headers.get('origin') !== new URL(process.env.BETTER_AUTH_URL!).origin) {
      throw new RequestError(403, 'Request origin is invalid.');
    }
    const session = await auth().api.getSession({ headers: request.headers });
    if (!session) throw new RequestError(401, 'Log in to continue.');
    const userId = session.user.id;
    const path = (await context.params).path;
    const [resource, key] = path;
    if (resource === 'boards' && path.length === 1) {
      if (!write) return json(await dashboard(userId));
      const input = createBoardInput.parse(await body(request));
      return json(await createBoard(userId, input.name), 201);
    }
    if (resource === 'join' && path.length === 1 && write) {
      const input = joinInput.parse(await body(request));
      return json(await joinBoard(input.code, userId));
    }
    if (path.length === 2 && (resource === 'boards' || (resource === 'invitations' && write))) {
      const keyId = z.uuid().parse(key);
      if (resource === 'invitations') {
        const input = invitationResponse.parse(await body(request));
        return json(await respondToInvitation(keyId, userId, input.accept));
      }
      return write
        ? json(await changeBoard(keyId, userId, command.parse(await body(request)), requestTimeZone(request)))
        : json(await readBoard(keyId, userId));
    }
    return json({ message: 'Not found.' }, 404);
  } catch (error) {
    if (error instanceof RequestError) return json({ message: error.message }, error.status);
    if (error instanceof z.ZodError) return json({ message: 'Check the required fields and field lengths.' }, 400);
    console.error('Kanban request failed', error instanceof Error ? error.name : 'Unknown error');
    return json({ message: 'Something went wrong. Try again.' }, 500);
  }
}

export { handle as GET, handle as POST };
