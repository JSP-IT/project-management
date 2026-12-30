# Contributing

Never include real information of people or customers in issues, tests or screenshots. Report security problems as described in
[SECURITY.md](SECURITY.md), not in public issues.

## Setup

You need [Node.js 24](https://nodejs.org/) or later and a PostgreSQL 18 where the tests can create databases:

```bash
npm ci
docker run -d --name projectmanagement-dev -e POSTGRES_PASSWORD=test -p 127.0.0.1:55450:5432 postgres:18-alpine
docker exec projectmanagement-dev createdb -U postgres projectmanagement
DATABASE_URL=postgres://postgres:test@127.0.0.1:55450/projectmanagement SAMPLE_DATA=en npm run dev
```

Open http://localhost:5173. The tests use the same server, each test file with a database of its own. For another one,
set `TEST_DATABASE_URL`.

## Before a pull request

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run test:browser
npm run licenses
```

`npm run test:browser` starts the built application with a database of its own, and uses Google Chrome. For another
browser of the same family, give its path in `CHROME_PATH`.

## Screenshots

The README pictures are in `docs/screenshots`, and the Finnish ones with the same names in `docs/screenshots/fi`. After a
change to the pages, take them again in both languages from the sample data, and look at them:

```bash
npm run build
node scripts/screenshots.mjs en
node scripts/screenshots.mjs fi
```

## Guidelines

The lasting rules of the app, for people and for AI agents, are in
[.github/copilot-instructions.md](.github/copilot-instructions.md); [AGENTS.md](AGENTS.md) points to the same file.

- **Permissions belong in `server/src/policy.ts`.** Every route names its access level, and `server/test/access.test.ts`
  has the list of them: a change there is a change to who may do what.
- What a viewer may not see is left out on the server, never only hidden in the client.
- A change and its audit entry go in the same transaction. The audit log has the names of fields, never values.
- Do not log names, addresses, searches or request bodies, and do not add external services, fonts or analytics.
- Do not add fields for identity numbers, health or pay. The hours of people belong to Timesheet and are never stored here.
- Database changes are new files in `server/src/db/migrations`. Never change one that has been released. Rules that must
  always hold belong in the database too.
- Add every text to both `client/src/i18n/en.ts` and `fi.ts`. The server sends codes, and the client translates them.
- The Content Security Policy blocks inline styles and scripts. Use `client/src/styles.css`.
- Use only permissively licensed packages. `scripts/check-licenses.mjs` runs in CI.
- Update [CHANGELOG.md](CHANGELOG.md) under *Unreleased*.

Contributions are licensed under the [MIT License](LICENSE).
