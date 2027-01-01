# Instructions for developers and AI agents

Project Management is for the projects of a small organisation with their tasks, milestones, planned hours and costs: a
Fastify server in TypeScript (`server/`), a React client (`client/`) and PostgreSQL. It is one of the Business Suite apps.

## Build and test

```bash
npm ci
npm run lint
npm run typecheck
npm test               # needs a PostgreSQL 18 where the tests can create databases
npm run build
npm run test:browser   # the same database, the built app and Google Chrome
npm run licenses
```

How to start the database for the tests: [CONTRIBUTING.md](../CONTRIBUTING.md).

## Lasting rules

- **Works alone**: every feature works with the app's own accounts, without the suite or any other service.
- **Operating modes**: standalone, server, isolated and suite-integrated. Do not add an offline or browser-only mode, a
  PWA, a command-line tool or a synchronization without a decision by the maintainers.
- **One gate for outbound connections**: `outboundFetch` in `server/src/outbound.ts`. ESLint refuses `fetch` and the HTTP
  modules elsewhere on the server. With `ISOLATED_MODE=true` the gate refuses everything and the app still works:
  `server/test/isolated.test.ts` checks this.
- **Data**: the app owns projects, members, tasks, milestones, notes, links and costs. No shared database and no two-way
  synchronization. The hours belong to Timesheet, the invoices to Invoicing and the people to Staff Manager: the pages ask
  for them and store no sums.
- **Other apps** make only planned projects, through `POST /api/suite/project-drafts`, once for each idempotency key. Tasks
  go to other apps only when a person sends them. A task that is done there becomes done here once, and nothing else comes back.
- **Files that a person brings**, such as the corrective actions of Security Audit Toolkit
  ([format](../docs/corrective-actions.md)), are only shown until the person confirms, are checked on the server both
  times, and make the same record only once.
- **Other apps never get** the money of a project from someone who may not see it, and only what the person whose token it is
  may open.
- **Nothing is deleted silently**: a project is archived first, and restoring a backup over projects needs a choice.
- **Integrations are optional**, off without their setting, and never advertised before they exist.
- **Permissions** belong in `server/src/policy.ts`. What a person may not see is left out on the server, never only
  hidden in the client.
- **No fields** for identity numbers, health or pay.
- **No** telemetry, external services, CDNs or web fonts. The Content Security Policy blocks inline styles and scripts.
- **Logs** have no names, addresses, searches or request bodies. The audit log has names of fields, never values.
- **Texts** in English and Finnish, always both: `client/src/i18n/en.ts` and `fi.ts`.
- **Accessibility**: labels, keyboard use, never colour alone. Check the light and dark themes and a phone's width.
- **Released migrations** are never changed: add a new file in `server/src/db/migrations`.

## In the same change

- Tests for the changed behaviour, and a line under *Unreleased* in [CHANGELOG.md](../CHANGELOG.md).
- When a mode, a setting or an integration changes: the README sections *Operating Modes and Deployment Options* and
  *Integrations with other JSP-IT applications* with their tables, [docs/api.md](../docs/api.md), and the suite's registry
  (`internal/modules` in [jsp-business-suite](https://github.com/JSP-IT/jsp-business-suite)).
- Commit messages are plain English sentences, with no `Co-authored-by` or AI attribution lines.

## Rules of the whole suite

- [New app checklist](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/new-app-checklist.md)
- [Operating modes](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/operating-modes.md)
- [Data ownership](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/data-ownership.md)
- [Integration contract](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/integration.md)
