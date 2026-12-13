import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { randomBytes } from 'node:crypto';
import { database } from './db';

function configureAuth() {
  const { BETTER_AUTH_SECRET, BETTER_AUTH_URL } = process.env;
  if (!BETTER_AUTH_SECRET || !BETTER_AUTH_URL) throw new Error('Set BETTER_AUTH_SECRET and BETTER_AUTH_URL.');
  return betterAuth({
    appName: 'Student Kanban',
    baseURL: BETTER_AUTH_URL,
    secret: BETTER_AUTH_SECRET,
    database: database(),
    emailAndPassword: { enabled: true, minPasswordLength: 15, maxPasswordLength: 128 },
    user: { additionalFields: { school: { type: 'string', required: false, returned: false } } },
    rateLimit: {
      enabled: true, storage: 'database',
      customRules: { '/sign-up/email': { window: 60, max: 12 }, '/sign-in/email': { window: 60, max: 15 } },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-up/email') return;
        const { email, password, confirmPassword, school, name } = ctx.body ?? {};
        if (typeof password !== 'string' || password !== confirmPassword) {
          throw new APIError('BAD_REQUEST', { message: 'Passwords must match.' });
        }
        if (typeof email !== 'string' || email.length > 254 ||
            (school !== undefined && (typeof school !== 'string' || school.length > 120)) ||
            (name !== undefined && (typeof name !== 'string' || name.length > 60))) {
          throw new APIError('BAD_REQUEST', { message: 'Check the lengths of the account fields.' });
        }
        return { context: { body: {
          email: email.trim().toLowerCase(), password, school: school?.trim() || undefined,
          name: name?.trim() || `Student ${randomBytes(3).toString('hex').toUpperCase()}`,
        } } };
      }),
    },
  });
}

let instance: ReturnType<typeof configureAuth> | undefined;
export function auth() {
  return instance ??= configureAuth();
}
