# Student Kanban

ITS 252 final project for organizing homework, projects, exam preparation, and other schoolwork. Students can keep private boards or share a board with teammates. The app saves task positions and progress in PostgreSQL.

**Public website:** [Student Kanban](https://its-252-final-project.vercel.app).

## Features

- Email and password accounts, optional school and display names, and password visibility controls.
- Private and shared boards with To Do, In Progress, and Complete columns. Board owners can add, rename, and delete custom columns using the column menu. Tasks from a deleted column move to the bottom of the first column in their current order.
- Task descriptions, categories, assignees, due dates, and neon status colors. Unfinished tasks show an Overdue label after their due date. New or changed deadlines must be today or later. Completed cards disappear from the board after seven days.
- Drag-and-drop with a pointer or trackpad. Use a card's Actions button to edit, delete, or move it by keyboard or touch. Right-click cards or columns for contextual actions.
- Share a joining code or enter a registered student's email to send an invitation to their in-app inbox. Codes and pending invitations expire after seven days.
- Changes save automatically. Shared boards refresh periodically, and the app reports when another edit must be reviewed before retrying.

## Run locally

Use Node.js 24 or newer and a fresh PostgreSQL 17 database. A local PostgreSQL database or an isolated Neon development branch works.

```sh
npm ci
cp .env.example .env.local
openssl rand -base64 32
```

Put the generated value in `BETTER_AUTH_SECRET` and set `DATABASE_URL` to your database's connection string in `.env.local`. Keep `BETTER_AUTH_URL` set to the exact URL you open in the browser. The default is `http://localhost:3000`.

```sh
npm run db:migrate
npm run dev
```

Open [Student Kanban locally](http://localhost:3000). Use `npm run build` followed by `npm start` to run a production build.

## Run the tests

```sh
npm test
npm run build
npx playwright install chromium
npm run test:local
```

The local end-to-end runner starts a fresh PostgreSQL instance, applies the migrations twice, and runs Playwright against the production build. It removes the test database when finished. If Google Chrome is already installed, use `PLAYWRIGHT_CHANNEL=chrome npm run test:local`. To use a PostgreSQL instance you provide instead, set the three app environment variables to test values, apply the migrations, and run `npm run test:e2e`.

## Deploy from GitHub

1. Create the `ITS-252_Final_Project` GitHub repository. Import it into a separate Vercel project. Provision a fresh Neon PostgreSQL production database.
2. In Vercel production, set `DATABASE_URL` to Neon's pooled connection string, `BETTER_AUTH_SECRET` to a generated secret, and `BETTER_AUTH_URL` to the production HTTPS origin.
3. In GitHub Actions, create the `production` environment and set its `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, and `KANBAN_PUBLIC_URL` variables. Set its `VERCEL_TOKEN`, `DATABASE_URL_UNPOOLED`, and `BETTER_AUTH_SECRET` secrets. The migration job uses a direct Neon connection.
4. Set the repository Actions variable `KANBAN_DEPLOY_ENABLED` to `true`. Push a tested update to `main`. The production job runs only after automated checks pass.
5. Verify signup, task movement, and sharing with two test accounts, then add the verified HTTPS address above.

The app uses TypeScript, React, Next.js, Better Auth, PostgreSQL, and dnd-kit. The versioned board schema is in `db/`. Better Auth's PostgreSQL migration supplies the account, session, and rate-limit tables. Playwright and axe exercise key browser flows.
