# Security policy

Please do not open a public issue for a security problem. Report it through GitHub's
[private vulnerability reporting](https://github.com/JSP-IT/project-management/security/advisories/new) with the version, a
description and, if possible, steps to reproduce. Do not include real information of people or customers.

## How the application protects the data

- **Authentication:** everything except sign-in, first-run setup and the health check needs an account. Passwords are
  hashed with scrypt and have at least 10 characters. Ten failed sign-ins from an address or for an account stop further
  attempts for 15 minutes. An answer does not tell whether an account exists.
- **Single sign-on:** the authorization code flow with PKCE, state and nonce, bound to the browser that began it. The
  signature, issuer, audience and lifetime of every token are checked. An account is linked by an email address only when
  the provider has verified it. The person's tokens are encrypted in the database with a key that only their session
  cookie gives, and the browser never gets them.
- **Interfaces of the suite:** they take only an access token meant for this application, never a session cookie, and
  the same permissions apply as on the pages.
- **Outbound connections** go through one function, and the linter refuses others. Isolated mode closes it.
- **Sessions:** a random token in an `HttpOnly`, `SameSite=Strict` cookie. The database has only its hash. A changed
  password or a closed account ends the sessions. So does a signed logout token of the single sign-on provider
  (`POST /auth/oidc/backchannel-logout`), for the sessions that came from it. It takes no cookie: the signature is the
  authorization.
- **Authorization:** all permissions are in `server/src/policy.ts`, and the server checks them for every request from the
  current account. It does not start if a route has no access level. The tests go through every route with every role.
- **Isolation:** a project that someone may not see gives the same answer as one that does not exist, and the money is left
  out of the answer for those who may not see it.
- **Integrity:** the database itself refuses changes to the audit log, and a task whose assignee or milestone is in
  another project. A change and its audit entry are saved together or not at all. Version numbers detect simultaneous
  edits. A backup or an import that is damaged changes nothing, because it is checked first and then written in one
  transaction.
- **Other apps:** their answers are limited in size and time, redirects are not followed, and every field is checked. An
  address in them is kept only when it is `http` or `https`. The person's token goes only to the addresses in the
  settings.
- **Files:** a text in a CSV file that a spreadsheet would run as a formula has an apostrophe in front. A file that is
  restored is at most 64 MB.
- **Imported file:** the [file of corrective actions](docs/corrective-actions.md) is at most 1 MB. The server checks
  every field and the person's rights both in the preview and in the import, and refuses the whole file if anything is
  wrong. Its texts are shown only as text, and its addresses only when they are `http` or `https`.
- **Browser:** a Content Security Policy without inline scripts or styles, no framing, no caching of data, and a request
  header that other sites cannot send.
- **Logs:** no query strings, request bodies or stored values. Database errors are logged without their details, which
  would repeat the row.
- **Container:** a user without root rights, a read-only file system and no capabilities. The database has no port on the
  host and no way out to the network.
- **Repository:** gitleaks scans the full history on every change, next to GitHub's secret scanning, CodeQL and
  Dependabot.

An administrator of the database itself can read and change everything, the audit log included. Limit who that is.

## Operating it

- Create the administrator's account right after the first start: until then, anyone who reaches the page can. Later the
  page opens only when no administrator can sign in, and then it needs a code from the server log.
- A backup file and the document of the suite's export have everyone's personal data. Keep them encrypted, and delete them
  when they are no longer needed.
- Serve it over HTTPS with `COOKIE_SECURE=true`. Set `TRUST_PROXY=true` only behind a proxy.
- Keep `.env`, the data volume and the backups private, and encrypt the backups.
- Never use the sample data for real work: its password is public.
