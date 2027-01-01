# Suite interfaces

Project Management offers the endpoints of the Business Suite integration contract, version 1, under `/api/suite/`.
They exist only when [single sign-on](../README.md#single-sign-on) is on and answer 404 otherwise, also in
[isolated mode](../README.md#isolated-mode).

The pages use other routes under `/api/`. They take only the session of a browser, and they can change in any version.

## Requests

- **Authentication:** `Authorization: Bearer <access token>`, an access token of the single sign-on provider. The
  issuer, the signature, the lifetime and the audience (the app's client id) are checked. The role comes from the
  token, and a person without an account gets one, as at the first sign-in.
- **Language:** `Accept-Language` with `fi` or `en`.
- **Caching:** every answer has `Cache-Control: no-store`.

| Endpoint | Role | Purpose |
| --- | --- | --- |
| `GET /api/suite/summary` | any | Numbers for the dashboard |
| `GET /api/suite/feed` | any | The day, as the person sees it in the app |
| `GET /api/suite/agenda` | any | Deadlines in a period |
| `GET /api/suite/notifications` | any | What needs the person's attention |
| `GET /api/suite/projects` | any | Projects, for an app that refers to them |
| `GET /api/suite/customer-records` | any | The projects of a customer |
| `POST /api/suite/project-drafts` | manager, admin | Makes a planned project |
| `GET /api/suite/demo` | any | Whether there is example data, and the address of the club room renovation |
| `POST /api/suite/demo`, `DELETE /api/suite/demo` | admin | Adds or removes example data |
| `PUT /api/suite/demo/links` | admin | Links the example projects to the examples of the other apps |
| `GET /api/suite/export` | admin | Everything the organisation has in the app |
| `GET /api/suite/import`, `POST /api/suite/import` | admin | Whether an import is possible; the import |

Every endpoint gives only what the person may open in the app: administrators every project, others those that they own or
are a member of.

## Sign-out from the provider

`POST /auth/oidc/backchannel-logout` is for the single sign-on provider: OpenID Connect Back-Channel Logout 1.0, a form
with `logout_token`. The application ends its sessions of the token's `sid`, or without it all the sessions of its `sub`
that came from single sign-on.

| Status | Body | When |
| --- | --- | --- |
| 200 | empty | The token is valid, also when there was no such session. |
| 400 | `{"error": "invalid_request"}` | The token is missing or not valid. |
| 404 | | Single sign-on is off, also in isolated mode. |
| 503 | `{"error": "unavailable"}` | The keys of the provider cannot be read. |

At most 6,000 requests a minute from one address, because every sign-out comes from the provider's address.

## Errors

An error is `{"error": "...", "message": "..."}`, with the message in the language of the request:

| Status | `error` | When |
| --- | --- | --- |
| 400 | `validation` | A parameter or a field is not valid. |
| 400 | `invalid_json` | The body is not a JSON object. |
| 401 | `unauthorized`, `invalid_token` | The token is missing or not valid. |
| 403 | `forbidden` | No role in this app, a closed account, or the endpoint needs another role. |
| 409 | `already_exists` | There is a project of the same record already. |
| 413 | `too_large` | The import is larger than 64 MB, or another body is too large. |
| 422 | `idempotency_key_reused` | The key was used for another request. |
| 429 | `rate_limited` | More than 1,200 requests a minute from one address. |
| 503 | `unavailable` | The keys of the single sign-on provider cannot be read. |

## Summary

```json
{
  "contract": 1,
  "app": "project-management",
  "items": [
    { "id": "overdue", "label": "Overdue", "value": 2, "tone": "danger", "url": "https://projects.example.com/deadlines" },
    { "id": "due_today", "label": "Due today", "value": 1, "tone": "warning", "url": "https://projects.example.com/deadlines" },
    { "id": "own_tasks", "label": "Own open tasks", "value": 4, "tone": "neutral", "url": "https://projects.example.com/" },
    { "id": "active_projects", "label": "Active projects", "value": 3, "tone": "neutral", "url": "https://projects.example.com/projects?status=active" }
  ]
}
```

`overdue` and `due_today` count tasks that are not done, milestones that are not reached and the ends of projects, in the
planned and active projects that the person may open.

## Feed and agenda

`GET /api/suite/feed?date=2027-02-10&tz=Europe/Helsinki`. Both parameters are optional: today, and the time zone of the
app. `GET /api/suite/agenda?from=2027-02-01&to=2027-02-28&tz=Europe/Helsinki` needs a period of at most 92 days.

| Item | `kind` | `id` | `mine` |
| --- | --- | --- | --- |
| A task that is not done, on its due date | `agenda` | `task:12` | The person's own task |
| A milestone that is not reached | `agenda` | `milestone:3` | The person owns the project |
| The end of a planned or active project | `agenda` | `project_end:5` | The person owns the project |
| A task or a milestone that someone else finished, in the feed only | `activity` | `task_done:12`, `milestone_done:3` | The person's own task or project |

- **Without `scope`** the agenda has the person's own tasks, and the milestones and ends of the projects that they own or are a
  member of. This is for a personal calendar.
- **`scope=all`** adds the tasks of others, and for an administrator every project. Another value is the same as none. The feed is
  always like this.
- **The same as the summary:** `overdue` is the items of `scope=all` before today, and `due_today` those of today. What is
  late stays on its own day until it is done, with the tone `danger`.
- The feed has at most 50 items, and the agenda 500. When there are more, what is late or due is kept first, then the person's own,
  and then the nearest to today.

## Notifications

`GET /api/suite/notifications?since=2027-01-11T00:00:00Z`. `since` is an RFC 3339 time; without it, the last 30 days.
At most 100 items, the newest first.

| Kind | `id` | `time` |
| --- | --- | --- |
| `task_assigned` | `task_assigned:12` | When someone else gave the task |
| `task_due` | `task_due:12` | 2 days before the due date, and again when it has passed |
| `milestone_due` (project managers and administrators) | `milestone_due:3` | 7 days before the day in an own project, and again when it has passed |
| `member_added` | `member_added:9` | When someone else added the person to a project |

A notification disappears when it no longer applies, for example when the task is done or given to someone else.

## Projects

`GET /api/suite/projects?q=club&limit=20` finds planned and active projects by code, name or the customer's name.
`ids=project:5,project:6` instead gives at most 50 projects that the other app already refers to, also finished and archived
ones. `limit` is from 1 to 50.

```json
{
  "id": "project:5",
  "code": "P-2027-005",
  "name": "Club room renovation",
  "status": "active",
  "startDate": "2027-01-04",
  "endDate": "2027-03-31",
  "billable": true,
  "hourlyRate": "62.00",
  "currency": "EUR",
  "customer": { "app": "customer-management", "id": "customer:12", "name": "Asunto Oy Koivurinne", "businessId": "1234567-8" },
  "origin": { "app": "quotation-calculator", "id": "quote:42" },
  "url": "https://projects.example.com/projects/5"
}
```

- `status` is `planned`, `active`, `on_hold`, `completed` or `archived`.
- `customer` is `null` for an internal project. Its `app` and `id` are missing when the customer was typed here.
- `hourlyRate` is `null` when it is not set, and for those who do not see the money of the project.
- `origin` is the record that the project was made from, or `null`.

## Projects of a customer

`GET /api/suite/customer-records?customer=customer:12&businessId=1234567-8&refs=quotation-calculator/customer:3&limit=20` gives the
projects whose customer is this record of Customer Management, or has the same business ID without regard to spaces and case.
`refs` is optional: the other records that Customer Management knows to be the same customer, as `<app>/<id>` separated by
commas, at most 50. A project whose customer came from one of them belongs to the customer too. A name alone is never enough. Every
status is included, newest first, and `total` tells how many there are. The amounts are not told.

```json
{ "id": "project:5", "kind": "project", "title": "P-2027-005 Club room renovation", "status": "active", "statusText": "Active", "date": "2027-01-04", "url": "https://projects.example.com/projects/5" }
```

`date` is the start of the project, or the day it was made when it has no start.

## Planned projects from other apps

`POST /api/suite/project-drafts` makes a planned project that the person owns. The body is that of the contract:

| Field | |
| --- | --- |
| `name` | Required, at most 200 characters |
| `source` | Required: `app`, `id`, `title` and `url` of the record that it is made from |
| `customer` | Optional: `app`, `id`, `name`, `businessId`, `contactPerson`, `email`, `phone`, `address`. With a customer the project is billable. |
| `startDate`, `endDate` | Optional, `YYYY-MM-DD` |
| `budget` | Optional: `amount` as a decimal string without VAT, and `currency` |
| `tasks` | Optional, at most 100: `title` and `estimatedHours` |
| `notes` | Optional, at most 10,000 characters. Becomes the first note. |
| `repeat` | `true` makes another project of the same `source` |

- The answer is 201 with `draft`: `id`, `code`, `title`, `status` and `url`.
- **`Idempotency-Key`** (optional): the same key with the same body gives the first project again with 200 and the header
  `Idempotent-Replayed: true`. With another body the answer is 422. A key belongs to the person who used it. A request that is refused does not use its key.
- **When there is a project of the same `source`** the answer is 409 `already_exists`. `existing` has its `id`, `title` and `url`, or
  is missing when the person may not open that project.
- A body is at most 512 kB.

## Example data

`POST /api/suite/demo?tz=Europe/Helsinki` adds four projects of the example company that the suite's apps share, with
members, tasks, milestones and costs, in the language of the request. It replaces an earlier set, and `DELETE` removes it. Only marked
projects are removed. The invented people have no accounts, and their addresses end with `demo.invalid`.

The first project belongs to the first real account with the role of a project manager, or else to the person who adds the data. That
person owns the rest and has a few of the tasks.

The club room renovation (*Kerhohuoneen remontti*) goes through several apps. Its budget is the sum of the example quotation in Quotation
Calculator, and its dates are those of the draft of the contract in Contract Reminder. Every answer has its address in `demo.records` as
`project-clubroom`, when it is there.

`PUT /api/suite/demo/links` with `{"links": {"<key>": "https://…"}}` gives the example projects the addresses of the other apps'
examples:

| Key | Where it is shown |
| --- | --- |
| `customer-koivurinne` | The customer of the example projects for Koivurinne |
| `quotation-clubroom` | The record that the club room renovation was made from |
| `contract-clubroom`, `invoice-clubroom` | Links of the club room renovation |

The number at the end of the address of the customer and the quotation is the record's id there (`…/quotes/4` is `quote:4`), and
without one the address is ignored. So are other keys and addresses of more than 500 characters. A body of another shape, more than 100
links, or an address that is not `http` or `https` or has more than 2000 characters is a `400`. Real projects are never changed.

## Export and import

`GET /api/suite/export` answers a document of the format `project-management-suite-export`, version 1. The backup of the
settings page is the same document.

| Part | Contents |
| --- | --- |
| `users` | `ref`, `email`, `name`, `active` and `prefs` (`locale`) |
| `data.settings` | `organizationName` |
| `data.projects` | With `owner` (a `ref`), `customer` and `source`, also archived projects |
| `data.members`, `data.milestones`, `data.tasks`, `data.notes`, `data.links`, `data.costs` | With `projectId`; people are a `ref` |
| `data.tasks[].source` | The corrective action that the task was [made from](corrective-actions.md): `app`, `id`, `title` and `url`, or `null`. Missing in the documents of older versions. |
| `data.sentTasks` | The tasks that were sent to other apps |
| `data.draftRequests` | The keys of the planned projects that other apps have made |
| `data.audit` | The audit log, except the exports, imports and example data of this installation |

Passwords, sessions, single sign-on subjects, roles and example data are never in it. **The document contains the personal
data of everyone:** keep it encrypted and delete it when it is no longer needed. Every export and import is in the audit
log.

`POST /api/suite/import` takes `{"contract": 1, "exportId": "...", "document": {...}, "urlRewrites": [...]}` into an app
without projects. Example data does not count and is removed. Nothing is written if anything is wrong.

- People are matched by email address. New ones get the role *Employee* and no password; their role comes at the first
  sign-in.
- Records keep their ids. Accounts do not, and the audit log is changed to match. An id that only the audit log still
  has is not given to a new record.
- `urlRewrites` change the beginning of the stored addresses of customers, sources of projects and tasks, members, links and sent tasks.

| Status | `error` | When |
| --- | --- | --- |
| 400 | `unsupported_format` | Another format, or a newer version. |
| 400 | `invalid_document` | `detail` tells what is wrong, in English and without the value. |
| 409 | `not_empty` | `blocking` has the number of projects. |

## What this app asks from others

With the person's own token, and only from the addresses in the settings. An answer is at most 1 MB, a question lasts at most
5 seconds, and redirects are not followed.

| Setting | Endpoint |
| --- | --- |
| `SUITE_DIRECTORY_URL` | `GET /api/suite/directory`, with `q` for a search and with `ids` for the current details of a project's customer |
| `SUITE_PEOPLE_URL` | `GET /api/suite/people` |
| `SUITE_HOURS_URL` | `GET /api/suite/project-hours` |
| `SUITE_PROJECT_INVOICES_URL` | `GET /api/suite/project-invoices` |
| `SUITE_TASK_URLS` | `GET /api/suite/tasks/targets`, `POST /api/suite/tasks`, `GET /api/suite/tasks` |
| `SUITE_URL` | `GET /api/suite/bar` and the other calls of the bar |

A sent task has the key `project-management:task:<id>:<app>`, so it is made only once. The state of sent tasks is asked when
someone who manages the project opens it, at most once a minute.

## Reference file

*Projects → Reference file* downloads `business-suite/project-references`, version 1, for an app that works in the browser:

```json
{
  "format": "business-suite/project-references",
  "version": 1,
  "app": "project-management",
  "exportedAt": "2027-01-11T09:00:00.000Z",
  "customers": [{ "app": "customer-management", "id": "customer:12", "name": "Asunto Oy Koivurinne" }],
  "projects": [{ "app": "project-management", "id": "project:5", "code": "P-2027-005", "name": "Club room renovation", "customer": { "app": "customer-management", "id": "customer:12" } }]
}
```

A customer that was typed here has no id, so its project has `customer` `null`.

## File of corrective actions

*Projects → Import corrective actions* reads `business-suite/corrective-actions`, version 1, from Security Audit
Toolkit. The file is described in [corrective-actions.md](corrective-actions.md). Only the pages use its routes, with
the session of a project manager or an administrator:

| Route | Body and answer |
| --- | --- |
| `POST /api/corrective-actions/preview` | `{ file }`, at most 1 MB. Answers `exportedAt` and `actions`, each with its fields and `imported`: `null`, or `{ "project": { "id", "name" } }`, where `project` is `null` when the person may not open it. Changes nothing. |
| `POST /api/corrective-actions/import` | `{ file, projectId, name, tasks }`, at most 6 MB. `projectId` is an open project, or `null` for a new one with the `name`. `tasks` has the `id`, `title`, `description` and `dueDate` of each chosen action. Answers 201 with the `id` of the project. |

| Status | `error` | When |
| --- | --- | --- |
| 400 | `not_action_file`, `newer_action_file` | Another kind of file, or a newer version |
| 400 | `invalid_action_file` | `issues` tells what is wrong and in which action |
| 400 | `validation` | A chosen action is not in the file, or an edited text is not valid |
| 409 | `already_imported` | One of the chosen actions is a task already. Nothing was made. |
| 409 | `archived`, `too_many` | The project is archived, or has no room for the tasks |
| 413 | `too_large` | The body is too large |
