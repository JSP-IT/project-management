First release of Project Management, a self-hosted application for the projects of a small organisation: tasks, milestones, planned hours and costs in one place. In Finnish and English.

## Highlights

- **Projects** for customers and for internal work, with members, responsibilities, notes and links.
- **Tasks and subtasks** as a list or on a Kanban board, with milestones, and one page for everything that is late or coming.
- **Hours and money:** planned hours against the actual ones from Timesheet, and a budget with its costs. Only the owner of a project and administrators see the money.
- **Permissions** are checked on the server for every request. People see only the projects that they take part in.
- **Nothing is deleted silently:** projects are archived first, and a backup file can be restored in the settings.
- **Self-hosted:** a Docker image and Compose with PostgreSQL. No external services or telemetry, and an **isolated mode** without any outbound connections.
- **Integrations:** optional single sign-on (OpenID Connect) and the interfaces of Business Suite.

## Good to know

- There are no Gantt charts, dependencies between tasks, recurring tasks or attached files in this version.
- The amounts are without VAT, and the application does not calculate taxes.
- With Keycloak, the client roles must be added to the ID token. The [README](https://github.com/JSP-IT/project-management/blob/v0.1.0/README.md#single-sign-on) tells how.
- Business Suite installs the application from version 0.20.0 on. The connections need the versions of the other apps that are in that suite. An app that does not offer something is named on the page.

## Getting started

```bash
git clone --branch v0.1.0 https://github.com/JSP-IT/project-management.git
cd project-management
cp .env.example .env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env
docker compose up -d
```

Open http://localhost:3000 on the same computer and create the administrator's account right away. See the [README](https://github.com/JSP-IT/project-management/blob/v0.1.0/README.md) for sample data, configuration, single sign-on and backups.

## Downloads

The container image is `ghcr.io/jsp-it/project-management:0.1.0` (or `:0.1`), for `linux/amd64` and `linux/arm64`. The packages `project-management-v0.1.0.tar.gz` and `.zip` are for Node.js 24 and your own PostgreSQL. Check them against `SHA256SUMS`.

See the [changelog](https://github.com/JSP-IT/project-management/blob/main/CHANGELOG.md) for details.
