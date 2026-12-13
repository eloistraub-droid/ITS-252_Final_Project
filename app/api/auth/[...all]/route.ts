import { auth } from '@/lib/auth';

export const runtime = 'nodejs';

const allowed = new Map([
  ['sign-up/email', 'POST'], ['sign-in/email', 'POST'], ['sign-out', 'POST'], ['get-session', 'GET'],
]);

async function handle(request: Request, context: { params: Promise<{ all: string[] }> }) {
  const path = (await context.params).all.join('/');
  if (allowed.get(path) !== request.method) return new Response(null, { status: 404 });
  if (request.method === 'POST' && request.headers.get('origin') !== new URL(process.env.BETTER_AUTH_URL!).origin) {
    return new Response(null, { status: 403 });
  }
  return auth().handler(request);
}

export { handle as GET, handle as POST };
