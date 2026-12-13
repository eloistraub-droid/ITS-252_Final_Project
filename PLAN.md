# Development Plan

Student Kanban gives students a place to organize academic tasks and coordinate with teammates. The public homepage leads to account creation and sign-in. Members can create or join boards and save work across sessions and devices.

## Development stages

- [x] Set up the Next.js app, PostgreSQL migrations, and account screens.
- [x] Add board creation, renaming, deletion, and default status columns.
- [x] Add task editing, drag-and-drop, contextual actions, and accessible movement controls.
- [x] Add teammate invitations, join codes, board permissions, and revision checks.
- [x] Add unit, API, browser, and accessibility tests and the GitHub Actions workflow.
- [x] Publish the source to GitHub and deploy the verified main branch to Vercel with a dedicated Neon database.
- [x] Verify production over HTTPS with two accounts and publish the URL in the README.
- [ ] Link the Vercel account to GitHub and enable the tested-main deployment workflow.

## Application and data

The React workspace reads board snapshots from the same-origin API. The server checks the session and board membership for each protected operation. The owner's controls include board and column settings and member management. Teammates can manage cards on boards they have joined.

Better Auth stores users, credential hashes, and sessions. A board owns its member records, columns, invitations, and joining code. A task references a column on its board and optionally a board member as assignee. A board revision and transaction keep task movement atomic and prevent concurrent writes from silently overwriting one another. PostgreSQL stores only the digest of a joining code.

## Testing and deployment

The tests cover password confirmation, protected API access, board and task operations, card ordering, persisted status, code revocation, email-addressed invitations, collaboration, and concurrent edits. Browser checks cover pointer movement, menu movement, login, and accessibility across desktop, tablet, and mobile sizes. Run GitHub Actions for each push and pull request and deploy passing main-branch changes to Vercel. Keep production data in Neon and run targeted smoke checks after release.
