# Project Management

[![CI](https://github.com/JSP-IT/project-management/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JSP-IT/project-management/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/JSP-IT/project-management)](https://github.com/JSP-IT/project-management/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node.js 24](https://img.shields.io/badge/Node.js-24-5fa04e)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6)
![React 19](https://img.shields.io/badge/React-19-149eca)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-4169e1)

A self-hosted application for the projects of a small organisation: tasks, milestones, planned hours and costs in one
place. In Finnish and English, with PostgreSQL. In Finnish the app is called *Projektinhallinta*. It works on its own, and
it is made to be a part of [Business Suite](https://github.com/JSP-IT/jsp-business-suite). No paid services, external APIs
or telemetry.

By JSP-IT Solutions.

![A project with its progress, tasks, milestones, members, hours and costs](docs/screenshots/project.png)

## Features

- **Internal and customer projects** with a code, status, owner, dates, a description and the customer's contact details.
- **Tasks and subtasks** with an assignee, a due date, a milestone and estimated hours. As a list or on a Kanban board. A
  card can be dragged, and everything also works with the keyboard.
- **Members** with their responsibilities, also people without an account, such as a subcontractor.
- **Milestones and deadlines.** One page shows everything that is late, due today and coming.
- **Progress** from the tasks that are done, and **planned hours** from their estimates.
- **Actual hours** next to the planned ones, from Timesheet when it is connected.
- **Budget and costs** without VAT. Only the owner and administrators see them.
- **Notes, links** and the **activity** of a project: who did what and when.
- **Corrective actions of a security review** become a project from a [file](docs/corrective-actions.md) that Security
  Audit Toolkit saves. You see the actions first, then choose and correct them.
- **Search and filters** by status, kind, own projects and what is late.
- **Archive:** an archived project can be read and restored. Nothing is deleted without a separate choice.
- **CSV files** of the projects and of a project's tasks, a **printable** project page, and a reference file for apps that
  work without a server.
- **Backup** as one file from the settings, and restoring it.
- **Single sign-on** with OpenID Connect, and interfaces for Business Suite. Both are optional.
- **Isolated mode** without any outbound connections.
- Works on phones, and follows the device's light or dark theme.

| | |
| --- | --- |
| ![Tasks on a board in three columns](docs/screenshots/board.png) | ![The list of projects with their status and progress](docs/screenshots/projects.png) |
| **Board** | **Projects** |
| ![Late, today's and coming deadlines](docs/screenshots/deadlines.png) | ![Settings with the backup](docs/screenshots/settings.png) |
| **Deadlines** | **Settings** |
| ![A project manager's home page in the dark theme](docs/screenshots/home-dark.png) | <img src="docs/screenshots/phone-project.png" alt="Tasks of a project on a phone" width="300"> |
| **Dark theme** | **Phone** |
| ![A project tells which details of its customer have changed, with a button to take them](docs/screenshots/customer-changed.png) | ![Corrective actions of a file, to be chosen and corrected before they become tasks](docs/screenshots/import-actions.png) |
| **The customer's details have changed** in Customer Management | **Corrective actions** of a security review become a project |

<details>
<summary>Kuvat suomeksi (in Finnish)</summary>

| | |
| --- | --- |
| ![Projekti: edistyminen, tehtävät, välitavoitteet, jäsenet, tunnit ja kulut](docs/screenshots/fi/project.png) | ![Tehtävät taululla kolmessa sarakkeessa](docs/screenshots/fi/board.png) |
| **Projekti** | **Taulu** |
| ![Projektit, niiden tila ja edistyminen](docs/screenshots/fi/projects.png) | ![Myöhässä olevat, tämän päivän ja tulevat määräpäivät](docs/screenshots/fi/deadlines.png) |
| **Projektit** | **Määräajat** |
| ![Asetukset ja varmuuskopio](docs/screenshots/fi/settings.png) | ![Projektipäällikön etusivu tummalla teemalla](docs/screenshots/fi/home-dark.png) |
| **Asetukset** | **Tumma teema** |
| ![Projekti kertoo, mitkä asiakkaan tiedot ovat muuttuneet, ja painikkeella ne voi ottaa käyttöön](docs/screenshots/fi/customer-changed.png) | ![Tiedoston korjaavat toimenpiteet, jotka valitaan ja korjataan ennen kuin niistä tulee tehtäviä](docs/screenshots/fi/import-actions.png) |
| **Asiakkaan tiedot ovat muuttuneet** Asiakkuudenhallinnassa | **Korjaavat toimenpiteet** tietoturvakatselmuksesta projektiksi |

<img src="docs/screenshots/fi/phone-home.png" alt="Etusivu puhelimella" width="300"> <img src="docs/screenshots/fi/phone-project.png" alt="Projektin tehtävät puhelimella" width="300">

</details>

Not in this version: Gantt charts, dependencies between tasks, recurring tasks, project templates, workload planning,
attached files, comments on a task, email messages and currency conversion.

## Quick start

With Docker:

```bash
git clone https://github.com/JSP-IT/project-management.git
cd project-management
cp .env.example .env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env
docker compose up -d
```

Open http://localhost:3000 on the same computer. The first visit asks you to create the administrator's account, so do
that right away. Then:

1. **Accounts:** add an account for each person who signs in.
2. **Projects:** add a project. You become its owner, and can choose another one.
3. **Members and tasks:** add the people to the project, and then its tasks.

### Sample data

To try the application with an invented company, set `SAMPLE_DATA=en` (or `fi` for Finnish) in `.env` before the first
start. Sign in as `aino@example.com` (administrator), `eero@example.com` (project manager) or `helmi@example.com` (employee)
with the password `sample-password`. The password is public, so never use the sample data for real work.

### Ready-made image

Each [release](https://github.com/JSP-IT/project-management/releases) will have an image for `linux/amd64` and
`linux/arm64`: `ghcr.io/jsp-it/project-management:<version>`. To use it instead of building one:

```bash
docker pull ghcr.io/jsp-it/project-management:0.1
docker tag ghcr.io/jsp-it/project-management:0.1 project-management
docker compose up -d --no-build
```

### Without Docker

The release will also have a package for Node.js 24 or newer and your own PostgreSQL 18. Check the download against
`SHA256SUMS`, unpack it and run in its folder:

```bash
npm ci --omit=dev --workspace=server
DATABASE_URL=postgres://user:password@localhost:5432/projectmanagement COOKIE_SECURE=false CLIENT_DIR="$PWD/client/dist" node server/dist/index.js
```

## Operating Modes and Deployment Options

Project Management works on its own, without Business Suite or any other service: one server with a PostgreSQL database and
its own accounts, and a browser for everyone. That is the default.

| Mode | Support | In this app |
| --- | --- | --- |
| Standalone | Supported | The default: accounts and passwords of its own, and the database in the same Compose setup. |
| Server | Supported | Always a server: Docker Compose, the ready-made image, or Node.js with your own PostgreSQL. |
| Local | Not applicable | People share the same projects, so they are on a server and never only in one browser. |
| Offline | Not supported | The pages need a connection to the application's server. The internet is not needed. |
| Isolated | Supported | `ISOLATED_MODE=true` stops every outbound connection. See [Isolated mode](#isolated-mode). |
| Headless | Not supported | Everything is done in the browser. |
| Suite-integrated | Supported | Single sign-on, the dashboard's figures and notifications, deadlines in the calendar, and projects for other apps. Business Suite does not have the app in its list yet. |

| | |
| --- | --- |
| Needs a server | Yes, one of your own. A computer in the office network is enough. |
| Internet | Not needed in use, when the single sign-on provider is inside the organisation or not used |
| Local network | From the browsers to the server, and from the server to its database |
| Sign-in | Own accounts with passwords; [single sign-on](#single-sign-on) next to them or instead of them |
| Where the data is | In your PostgreSQL |
| Data this app owns | Projects with their members, tasks, milestones, notes, links, budgets and costs |
| Synchronization | None. Hours and invoices are asked for when a page shows them. |
| Backup and restore | See [Backup and restore](#backup-and-restore) |

### Isolated mode

`ISOLATED_MODE=true` stops every outbound connection of the application, whatever the other settings say. People sign in
with passwords, the suite features and the questions to other apps are off, and administrators see a badge and a notice. The
settings that are ignored are listed by name in the log at start. The connection to the database is not affected.

If no administrator has a password, because everyone has used single sign-on, the first-run setup page opens again and
makes one. As there is data already, it asks for a code, which the server writes to its log at every start:

```bash
docker compose logs app | grep code
```

### When something is not available

- **The application's server or database**: the pages do not work until it answers.
- **The internet**: no effect on the application itself.
- **The single sign-on provider**: signing in through it is not possible. People who are signed in go on, and passwords
  work if they are on.
- **The suite's dashboard**: the bell and the administrators' messages are not shown. Everything else works.
- **Another app of the suite**: the page names the app that does not answer within 5 seconds, and everything else works.
  Customers and members can always be typed.

### Examples

- **A small company on one computer**: the commands of [Quick start](#quick-start). It listens only on that computer
  until you put a reverse proxy with HTTPS in front of it.
- **Next to other apps**: `OIDC_ISSUER`, `PUBLIC_URL`, `SUITE_URL` and the
  [addresses of the other apps](#integrations-with-other-jsp-it-applications).
- **In a closed network**: load the images from files, set `ISOLATED_MODE=true` in `.env` and start with
  `docker compose up -d --no-build`.

How the modes work in the whole suite:
[operating modes](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/operating-modes.md).

## Integrations with other JSP-IT applications

Every integration is optional and off until single sign-on and the setting are given. This is the first version, and the
other end of a connection may come in a later version of the other app. An app that does not offer something yet is named on
the page, and the work goes on without it.

| Application | Integration | Data exchanged | Setting |
| --- | --- | --- | --- |
| Business Suite | Dashboard, from this app | Late, due today, own tasks, active projects, and notifications of tasks and milestones | Single sign-on |
| Business Suite | Example data, export and import, both ways | The organisation's records as one file, for administrators | Single sign-on |
| Business Suite | Bell, messages and language | What the dashboard shows in every app | `SUITE_URL` |
| Business Calendar, Meeting Minutes | Agenda, from this app | Due dates of tasks and milestones, and ends of projects, that the person may see | This app's address in `SUITE_AGENDA_URLS` of the other app |
| Customer Management, Quotation Calculator, Contract Reminder | Customers, to this app | The name, business ID and contact details of a customer, copied to the project, and compared with it later | `SUITE_DIRECTORY_URL` |
| Customer Management | Records of a customer, from this app | The projects of a customer: code, name, status and date | This app's address in the setting of the other app |
| Staff Manager | People, to this app | The name, team and work email of a member | `SUITE_PEOPLE_URL` |
| Quotation Calculator | Planned project, to this app | An accepted quotation becomes a planned project once, with its customer, budget and tasks | This app's address in the setting of the other app |
| Timesheet, Meeting Minutes, Invoicing | Projects, from this app | Code, name, status, dates and customer of the projects that the person may open. The hourly rate only for those who see it here. | This app's address in the setting of the other app |
| Timesheet | Hours of a project, to this app | Sums of recorded, approved and billable time. Never single entries or people. | `SUITE_HOURS_URL` |
| Invoicing | Invoices of a project, to this app | How much has been invoiced and is unpaid | `SUITE_PROJECT_INVOICES_URL` |
| Business Checklists, Employee Onboarding | Tasks, from this app | The tasks that a person chooses to send, with the due date and the assignee's email. When one is done there, it becomes done here. | `SUITE_TASK_URLS` |
| Mileage Tracker | A file, from this app | Names and codes of the chosen projects, and their customers that came from another app | None. The file is moved by hand. |
| Security Audit Toolkit, which is not a part of Business Suite | A file, to this app | The open corrective actions of a security review: title, instructions, due date, severity, and the risk with its link. The chosen ones become tasks of a planned project, or of an open one. Nothing goes back. | None. [The file](docs/corrective-actions.md) is moved by hand. |

- **Sign-in and roles**: every question has the person's own access token, so nobody sees more here than in the other app, or
  the other way round. See [Who sees what](#who-sees-what).
- **Who owns the data**: Project Management owns the projects. The hours belong to Timesheet, the invoices to Invoicing, the
  customers to Customer Management and the people to Staff Manager. Sums are asked for when a page is opened and not stored.
- **Copied details stay as they were.** A change in the other app does not change a project. The link to the record stays.
  When someone who manages a project opens it, the customer is compared with the record it was copied from. If the details
  are different, the page shows both, and a button takes the current ones. A detail that is empty in the other app is not a
  difference and stays as it is here. Archived projects are not compared.
- **A corrective action** becomes a task once, also from a newer file. Small corrections suit Business Checklists, which
  reads the same file, and larger work suits a project.
- **A sent task** goes once to each app. When someone opens it here again after it was done there, it stays open.

`SUITE_DIRECTORY_URL` and `SUITE_TASK_URLS` take several addresses separated by commas; the others take one.
[docs/api.md](docs/api.md) describes the interfaces that this app offers.

### Business Suite

| Variable | Meaning |
| --- | --- |
| `SUITE_URL` | The dashboard's address. Adds a link to it, the bell and the administrators' messages, and the language chosen in the suite. |
| `SUITE_INTERNAL_URL` | The dashboard's address for calls from the server, when it is another one. |

A language chosen here goes to the dashboard, and so to the other apps. When the dashboard does not answer, the language
still changes here.

## Who sees what

A person has one role in the application, and a relation to each project.

| | Member of the project | Owner of the project | Administrator |
| --- | --- | --- | --- |
| The project, its tasks, milestones, members, links and activity | sees | changes | changes, in every project |
| State of a task | changes in their own tasks | changes | changes |
| Notes | adds, deletes own | adds, deletes | adds, deletes |
| Hourly rate, budget, costs and invoices | – | sees and changes | sees and changes |
| Archiving and restoring | – | yes | yes |
| Deleting an archived project for good | – | – | yes |
| Accounts, settings, audit log, backup | – | – | yes |

- **Employee**: sees the projects that they are a member of.
- **Project manager**: also creates projects and manages those that they own. The role alone does not open the projects of
  others.
- **Administrator**: sees and manages every project.

The server checks permissions from the current account for every request, so a change of a role, an owner or a member works
at once. A project that someone may not see looks the same as one that does not exist. A member who has no account yet
sees the project when they get one with the same email address.

## How the numbers are counted

- **Progress** is the tasks that are done of all tasks. A task with subtasks counts through its subtasks.
- **Planned hours** are the ones given for the project, or else the sum of the estimates of the same tasks.
- **Actual hours** are compared with the plan only when Timesheet gives the hours of everybody.
- **Costs** are what you add here. The value of the hours at the hourly rate and the invoices are shown next to them, and
  not added together.
- **Late** is a task that is not done, a milestone that is not reached or a project that has not ended after its day, in
  planned and active projects.

## Configuration

`compose.yaml` reads these from `.env`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | – | Password of the database. Required, letters and digits only. |
| `PORT` | `3000` | Port on this computer. |
| `COOKIE_SECURE` | `false` | `true` when the application is served over HTTPS. |
| `TRUST_PROXY` | `false` | `true` behind exactly one reverse proxy that sets `X-Forwarded-For`. |
| `TIME_ZONE` | `Europe/Helsinki` | Decides what day it is, for example what is late. |
| `SAMPLE_DATA` | `false` | `en` or `fi` adds the invented company to an empty database. |
| `ISOLATED_MODE` | `false` | `true` stops every outbound connection. |

The settings of [single sign-on](#single-sign-on), of [Business Suite](#business-suite) and of the
[other apps](#integrations-with-other-jsp-it-applications) are in their own sections.

Without Compose, the server also reads `DATABASE_URL` (`postgres://user:password@host:5432/name`) or `DATABASE_URL_FILE`
with the path of a file that has it, `HOST`, `CLIENT_DIR`, `SESSION_IDLE_MINUTES` (480), `SESSION_MAX_HOURS` (168) and
`LOG_LEVEL` (`info`). Then `COOKIE_SECURE` is `true` by default in production.

Serve the application over HTTPS through a reverse proxy when it is used over a network.

## Single sign-on

People can sign in through an OpenID Connect provider, such as Keycloak, with the authorization code flow and PKCE.
Passwords keep working next to it unless they are turned off.

| Variable | Meaning |
| --- | --- |
| `OIDC_ISSUER` | The issuer, such as `https://auth.example.com/realms/example`. Turns single sign-on on. |
| `OIDC_CLIENT_ID` | The client id, by default `project-management`. |
| `OIDC_CLIENT_SECRET` | The client secret. Without Compose, `OIDC_CLIENT_SECRET_FILE` can name a file that has it. |
| `OIDC_PROVIDER_NAME` | The name on the sign-in button. |
| `PUBLIC_URL` | The application's own address, such as `https://projects.example.com`. Required. |
| `AUTH_LOCAL_LOGIN` | `false` turns off passwords and the first-run setup, and the sign-in page goes straight to the provider. |

At the provider, make a confidential client with the redirect address `<PUBLIC_URL>/auth/oidc/callback` and the
sign-out address `<PUBLIC_URL>/`. Give it the client roles `employee`, `manager` and `admin`. The ID token must have
them in `resource_access.project-management.roles`. The back-channel logout address is
`<address of the application>/auth/oidc/backchannel-logout`, with the session id (`sid`) in the token. The provider calls
it, so it must be an address that the provider reaches.

Keycloak puts the client roles only in the access token by default, and then nobody gets in. Add a mapper to the
client's dedicated scope: type *User Client Role*, token claim name `resource_access.${client_id}.roles`, multivalued,
and *Add to ID token* on.

- A person without any of the roles does not get in. With several, the most privileged one counts.
- The role is updated at every sign-in, and the audit log records a change.
- An existing account is linked by its email address, only if the provider has verified the address. Others get a new
  account.
- Signing out ends the session at the provider too. When someone signs out elsewhere, such as on the suite's dashboard, the
  provider tells the application, and the session here ends at once. Sessions with a password stay.
- A closed account stays closed.

## Backup and restore

Both ways have everyone's personal data, so encrypt the files and limit who can read them.

**The database**, with everything in it, also the passwords as hashes:

```bash
docker compose exec -T db pg_dump -U projectmanagement -Fc projectmanagement > projectmanagement.dump
```

To restore, stop the application, replace the content of the database, and start again:

```bash
docker compose stop app
docker compose exec -T db pg_restore -U projectmanagement -d projectmanagement --clean --if-exists < projectmanagement.dump
docker compose start app
```

**A backup file** from the settings, for administrators. It has the projects, the people in them, the settings and the audit
log, but no passwords and no example data. It can be restored in the settings here or in another installation. There a new account has no
password until an administrator sets one.

- Projects that are here already are deleted only when you choose it. Without the choice, nothing is restored over them.
- The file is checked first. When anything in it is wrong, nothing is changed.

## Files

- **CSV:** the list of projects with the filters that are on, and the tasks of a project. The files have semicolons and open
  in a spreadsheet, in Finnish with decimal commas. A text that a spreadsheet would run as a formula has an apostrophe
  in front. They never have money.
- **Printing:** the project page prints as a report without its buttons. Choose the list or the board first.
- **Reference file:** the names and codes of the projects that you choose, as JSON, for an app that has no server to ask.
- **Corrective actions:** the [file of Security Audit Toolkit](docs/corrective-actions.md) is read here. An
  [example](docs/examples/security-audit-toolkit-corrective-actions.json) is there to try.

## Privacy

- **No outbound connections**, except to the provider of single sign-on, the dashboard and the apps whose addresses you set.
  [Isolated mode](#isolated-mode) makes sure of it.
- **Logs** have no names, addresses, searches or passwords. The audit log keeps numbers and field names, not values, except
  roles and statuses.
- **Deleting an account** keeps the person's tasks and notes without the account's name. Their name and email stay in the list of
  members until someone removes them from the project.
- Do not write health information, identity numbers or passwords in descriptions and notes.

## Architecture

| Part | |
| --- | --- |
| `server/` | Fastify in TypeScript. `policy.ts` decides every permission, and `outbound.ts` is the only way out. |
| `client/` | React and Vite. The server gives the built files. |
| PostgreSQL | All the data. The rules that must always hold are in the database too. The migrations run at start. |
| `e2e/` | Browser tests of the built application |

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for how the data is protected and how to report a
problem.

## Licence

[MIT](LICENSE). The licences of the packages in use are listed in
[docs/dependency-licenses.md](docs/dependency-licenses.md).
