// Moving everything of the organisation to another installation, and the backup of the application itself: one document with
// the projects, everything in them, the settings and the audit log. Passwords, sessions, single sign-on subjects, roles and
// example data are never in it.
import { z } from 'zod';
import { audit } from '../audit.ts';
import { isEmail } from '../auth/link.ts';
import type { SessionUser } from '../auth/sessions.ts';
import { APP_ID } from '../config.ts';
import { violatedConstraint, type Queryable } from '../db/database.ts';
import type { AppContext } from '../http.ts';
import { getSettings, saveSettings } from '../settings.ts';
import { isHttpUrl } from '../urls.ts';
import { VERSION } from '../version.ts';
import { demoState, lockDemo, removeDemo } from './demo.ts';

export const FORMAT = `${APP_ID}-suite-export`;
export const FORMAT_VERSION = 1;
/** The contract asks for 60 MB at least. */
export const IMPORT_BODY_LIMIT = 64 * 1024 * 1024;

const LAST_IMPORT = 'suite.lastImport';
/** What the administrators of this installation have done with the export and the backups stays here. */
const OWN_ACTIONS = '^(suite|backup)\\.';

const id = z.int().positive().max(1e15);
const ref = z.string().min(1).max(40);
const text = (max: number, min = 0) => z.string().min(min).max(max).refine((s) => !s.includes('\u0000'), 'NUL');
/** What the forms take: one line, or several. */
const line = (max: number, min = 0) => z.string().min(min).max(max).regex(/^\P{Cc}*$/u);
const lines = (max: number, min = 0) => z.string().min(min).max(max).regex(/^[\P{Cc}\n]*$/u);
const date = z.iso.date().refine((d) => d >= '1900-01-01' && d <= '2200-12-31');
const time = z.iso.datetime().transform((s) => new Date(s).toISOString());
const url = z.string().refine((s) => isHttpUrl(s), 'url');
const optionalUrl = z.union([z.literal(''), url]);
const version = z.int().positive().max(2 ** 31 - 2);
const decimal = (max: number, min = 0) => z.number().min(min).max(max).multipleOf(0.01);
const appId = z.string().regex(/^[a-z0-9-]{1,40}$/);
const recordId = z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/);
const row = z.strictObject;
const LARGE = 999_999_999_999;

const documentSchema = row({
  contract: z.literal(1),
  app: z.literal(APP_ID),
  format: z.literal(FORMAT),
  formatVersion: z.literal(1),
  appVersion: z.string().max(40),
  exportedAt: time,
  users: z.array(row({ ref, email: z.string().max(254).toLowerCase().refine(isEmail), name: text(120, 1), active: z.boolean(), prefs: row({ locale: z.enum(['fi', 'en']) }) })),
  data: row({
    settings: row({ organizationName: text(120) }),
    projects: z.array(
      row({
        id,
        code: line(30, 1),
        name: line(200, 1),
        description: lines(5000),
        status: z.enum(['planned', 'active', 'on_hold', 'completed']),
        owner: ref.nullable(),
        startDate: date.nullable(),
        endDate: date.nullable(),
        plannedHours: decimal(100_000).nullable(),
        billable: z.boolean(),
        hourlyRate: decimal(99_999_999).nullable(),
        budget: decimal(LARGE).nullable(),
        currency: z.string().regex(/^[A-Z]{3}$/),
        customer: row({
          name: line(200, 1),
          businessId: line(50),
          contactPerson: line(150),
          email: line(255),
          phone: line(50),
          address: lines(500),
          app: appId.nullable(),
          id: recordId.nullable(),
          url: optionalUrl,
        }).nullable(),
        source: row({ app: appId, id: recordId, title: line(200, 1), url }).nullable(),
        archivedAt: time.nullable(),
        version,
        createdAt: time,
        updatedAt: time,
      }),
    ),
    members: z.array(
      row({
        id,
        projectId: id,
        user: ref.nullable(),
        name: text(200, 1),
        email: z.string().max(254).refine((s) => s === '' || (isEmail(s) && s === s.toLowerCase())),
        responsibility: line(120),
        person: row({ app: appId, id: recordId, url: optionalUrl }).nullable(),
        addedBy: ref.nullable(),
        createdAt: time,
      }),
    ),
    milestones: z.array(row({ id, projectId: id, name: line(200, 1), dueDate: date, doneAt: time.nullable(), doneBy: ref.nullable(), createdAt: time, updatedAt: time })),
    tasks: z.array(
      row({
        id,
        projectId: id,
        parentId: id.nullable(),
        milestoneId: id.nullable(),
        assigneeId: id.nullable(),
        position: z.int().min(0).max(2 ** 31 - 10_000),
        title: line(200, 1),
        description: lines(4000),
        status: z.enum(['todo', 'doing', 'done']),
        dueDate: date.nullable(),
        estimatedHours: decimal(100_000).nullable(),
        assignedAt: time.nullable(),
        assignedBy: ref.nullable(),
        doneAt: time.nullable(),
        doneBy: ref.nullable(),
        version,
        createdAt: time,
        updatedAt: time,
        // Missing in the documents of older versions.
        source: row({ app: appId, id: recordId, title: line(330, 1), url: url.nullable() }).nullable().default(null),
      }),
    ),
    sentTasks: z.array(
      row({
        taskId: id,
        app: appId,
        remoteId: recordId,
        url: optionalUrl,
        status: z.enum(['open', 'done', 'cancelled']),
        sentBy: ref.nullable(),
        sentAt: time,
        doneApplied: z.boolean(),
      }),
    ),
    notes: z.array(row({ id, projectId: id, author: ref.nullable(), text: lines(10_000, 1), createdAt: time })),
    links: z.array(row({ id, projectId: id, title: line(200, 1), url, createdAt: time })),
    costs: z.array(row({ id, projectId: id, date, description: line(200, 1), amount: decimal(LARGE, -LARGE), createdAt: time })),
    // The keys of the requests that made projects, so that the same request does not make another one here.
    draftRequests: z.array(row({ user: ref, key: recordId, fingerprint: z.string().regex(/^[0-9a-f]{64}$/), projectId: id, createdAt: time })),
    // `actor` is null for the application itself. A `ref` that is not in `users` is an account that has been deleted.
    audit: z.array(
      row({
        at: time,
        actor: ref.nullable(),
        action: text(60, 1),
        entity: text(40, 1),
        entityId: id.nullable(),
        projectId: id.nullable(),
        user: ref.nullable(),
        fields: z.array(text(60, 1)).max(50),
        detail: text(200),
      }),
    ),
  }),
  counts: z.record(z.string().max(40), z.int().nonnegative()),
});
export type SuiteDocument = z.output<typeof documentSchema>;
type Data = SuiteDocument['data'];

export const importBody = z.object({
  contract: z.literal(1),
  exportId: z.string().regex(/^[\w.:-]{1,100}$/),
  document: z.unknown(),
  urlRewrites: z.array(z.object({ from: z.string().min(1).max(2000), to: z.string().max(2000) })).max(200).default([]),
});

const counts = (d: Data) => ({
  projects: d.projects.length,
  members: d.members.length,
  milestones: d.milestones.length,
  tasks: d.tasks.length,
  notes: d.notes.length,
  links: d.links.length,
  costs: d.costs.length,
});

/** References to accounts, which are ids in the database and refs in the document. */
type WithIds<R, K extends string> = Omit<R, K> & Record<K, number | null>;
type Row<K extends keyof Data> = Data[K] extends (infer R)[] ? R : never;

export function exportDocument(ctx: AppContext, viewer: SessionUser, action: 'suite.export' | 'backup.create'): Promise<SuiteDocument> {
  return ctx.db.transaction(async (tx) => {
    // Every query below sees the same moment.
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const all = async <R extends object>(sql: string, values: unknown[] = []) => (await tx.query<R>(sql, values)).rows;
    /** The rows of a table that belongs to projects, without the example data. */
    const parts = <R extends object>(columns: string, table: string) => all<R>(`SELECT ${columns} FROM ${table} x JOIN projects p ON p.id = x.project_id AND NOT p.demo ORDER BY x.id`);

    // In the order of the addresses, so that the same people get the same refs in every installation.
    const accounts = await all<{ id: number; email: string; name: string; disabled: boolean; locale: 'fi' | 'en' }>(
      'SELECT id, email, name, disabled, locale FROM users ORDER BY email COLLATE "C"',
    );
    const refs = new Map(accounts.map((u, i) => [u.id, `u${i + 1}`]));
    let deleted = 0;
    /** The ref of an account. The audit log can have one that no longer exists. */
    const refOf = (userId: number | null) => {
      if (userId === null) return null;
      if (!refs.has(userId)) refs.set(userId, `deleted${++deleted}`);
      return refs.get(userId)!;
    };

    const projects = await all<WithIds<Row<'projects'>, 'owner'>>(
      `SELECT id, code, name, description, status, owner_id AS owner, start_date AS "startDate", end_date AS "endDate", planned_hours AS "plannedHours",
              billable, hourly_rate AS "hourlyRate", budget, currency,
              CASE WHEN customer_name IS NOT NULL THEN json_build_object('name', customer_name, 'businessId', customer_business_id, 'contactPerson', customer_contact,
                'email', customer_email, 'phone', customer_phone, 'address', customer_address, 'app', customer_app, 'id', customer_ref, 'url', customer_url) END AS customer,
              CASE WHEN source_app IS NOT NULL THEN json_build_object('app', source_app, 'id', source_ref, 'title', source_title, 'url', source_url) END AS source,
              archived_at AS "archivedAt", version, created_at AS "createdAt", updated_at AS "updatedAt"
         FROM projects WHERE NOT demo ORDER BY id`,
    );
    const members = await parts<WithIds<Row<'members'>, 'user' | 'addedBy'>>(
      `x.id, x.project_id AS "projectId", x.user_id AS "user", x.name, x.email, x.responsibility,
       CASE WHEN x.person_app IS NOT NULL THEN json_build_object('app', x.person_app, 'id', x.person_ref, 'url', x.person_url) END AS person,
       x.added_by AS "addedBy", x.created_at AS "createdAt"`,
      'members',
    );
    const milestones = await parts<WithIds<Row<'milestones'>, 'doneBy'>>(
      `x.id, x.project_id AS "projectId", x.name, x.due_date AS "dueDate", x.done_at AS "doneAt", x.done_by AS "doneBy", x.created_at AS "createdAt", x.updated_at AS "updatedAt"`,
      'milestones',
    );
    const tasks = await parts<WithIds<Row<'tasks'>, 'assignedBy' | 'doneBy'>>(
      `x.id, x.project_id AS "projectId", x.parent_id AS "parentId", x.milestone_id AS "milestoneId", x.assignee_id AS "assigneeId", x.position, x.title, x.description,
       x.status, x.due_date AS "dueDate", x.estimated_hours AS "estimatedHours", x.assigned_at AS "assignedAt", x.assigned_by AS "assignedBy", x.done_at AS "doneAt",
       x.done_by AS "doneBy", x.version, x.created_at AS "createdAt", x.updated_at AS "updatedAt",
       CASE WHEN x.source_app IS NOT NULL THEN json_build_object('app', x.source_app, 'id', x.source_ref, 'title', x.source_title, 'url', x.source_url) END AS source`,
      'tasks',
    );
    const sentTasks = await all<WithIds<Row<'sentTasks'>, 'sentBy'>>(
      `SELECT s.task_id AS "taskId", s.app, s.remote_id AS "remoteId", s.url, s.status, s.sent_by AS "sentBy", s.sent_at AS "sentAt", s.done_applied AS "doneApplied"
         FROM sent_tasks s JOIN tasks t ON t.id = s.task_id JOIN projects p ON p.id = t.project_id AND NOT p.demo ORDER BY s.task_id, s.app`,
    );
    const notes = await parts<WithIds<Row<'notes'>, 'author'>>('x.id, x.project_id AS "projectId", x.author_id AS author, x.text, x.created_at AS "createdAt"', 'notes');
    const draftRequests = await all<WithIds<Row<'draftRequests'>, 'user'>>(
      `SELECT d.user_id AS "user", d.key, d.fingerprint, d.project_id AS "projectId", d.created_at AS "createdAt"
         FROM draft_requests d JOIN projects p ON p.id = d.project_id AND NOT p.demo ORDER BY d.project_id, d.key COLLATE "C", d.user_id`,
    );
    const log = await all<Omit<Row<'audit'>, 'actor' | 'user'> & { actor: number | null }>(
      `SELECT a.at, a.actor_id AS actor, a.action, a.entity, a.entity_id AS "entityId", a.project_id AS "projectId", a.fields, a.detail
         FROM audit_log a WHERE a.action !~ $1 AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = a.project_id AND p.demo) ORDER BY a.id`,
      [OWN_ACTIONS],
    );
    const data = {
      settings: await getSettings(tx),
      projects: projects.map((p) => ({ ...p, owner: refOf(p.owner) })),
      members: members.map((m) => ({ ...m, user: refOf(m.user), addedBy: refOf(m.addedBy) })),
      milestones: milestones.map((m) => ({ ...m, doneBy: refOf(m.doneBy) })),
      tasks: tasks.map((t) => ({ ...t, assignedBy: refOf(t.assignedBy), doneBy: refOf(t.doneBy) })),
      sentTasks: sentTasks.map((s) => ({ ...s, sentBy: refOf(s.sentBy) })),
      notes: notes.map((n) => ({ ...n, author: refOf(n.author) })),
      links: await parts<Row<'links'>>('x.id, x.project_id AS "projectId", x.title, x.url, x.created_at AS "createdAt"', 'links'),
      costs: await parts<Row<'costs'>>('x.id, x.project_id AS "projectId", x.date, x.description, x.amount, x.created_at AS "createdAt"', 'costs'),
      draftRequests: draftRequests.map((d) => ({ ...d, user: refOf(d.user)! })),
      audit: log.map((l) => {
        const about = l.entity === 'user';
        return { ...l, actor: refOf(l.actor), entityId: about ? null : l.entityId, user: about ? refOf(l.entityId) : null };
      }),
    };
    await audit(tx, ctx.now(), { actorId: viewer.userId, action, entity: 'export' });
    // The driver gives times as Date, and the document has them as text.
    return JSON.parse(
      JSON.stringify({
        contract: 1,
        app: APP_ID,
        format: FORMAT,
        formatVersion: FORMAT_VERSION,
        appVersion: VERSION,
        exportedAt: ctx.now(),
        users: accounts.map((u) => ({ ref: refs.get(u.id), email: u.email, name: u.name, active: !u.disabled, prefs: { locale: u.locale } })),
        data,
        counts: counts(data as unknown as Data),
      }),
    ) as SuiteDocument;
  });
}

/** Own records that stand in the way of an import. Everything else belongs to a project, and the settings are replaced. */
async function blocking(db: Queryable): Promise<Record<string, number>> {
  const { rows } = await db.query<{ projects: number }>('SELECT count(*) AS projects FROM projects WHERE NOT demo');
  return rows[0]!.projects > 0 ? rows[0]! : {};
}

export async function importStatus(db: Queryable): Promise<object> {
  const own = await blocking(db);
  const { rows } = await db.query<{ value: string }>('SELECT value FROM settings WHERE key = $1', [LAST_IMPORT]);
  return {
    contract: 1,
    app: APP_ID,
    empty: Object.keys(own).length === 0,
    blocking: own,
    demo: (await demoState(db)).present,
    accepts: [{ format: FORMAT, formatVersions: [FORMAT_VERSION] }],
    importedFrom: rows[0]?.value ?? null,
  };
}

/** An import that cannot be done. Nothing has changed. */
export class ImportRefused extends Error {
  readonly status: number;
  readonly body: object;

  constructor(status: number, body: { error: string; message: string; detail?: string; blocking?: object }) {
    super(body.message);
    this.status = status;
    this.body = body;
  }
}
const invalid = (detail: string) => new ImportRefused(400, { error: 'invalid_document', message: 'The document is not valid', detail });

/** The document, when it is one that the pages of the application could have made. The database checks the rest. */
function checkDocument(raw: unknown): SuiteDocument {
  const head = z.looseObject({ format: z.string(), formatVersion: z.int() }).safeParse(raw);
  if (!head.success) throw invalid('format and formatVersion are required');
  if (head.data.format !== FORMAT || head.data.formatVersion > FORMAT_VERSION) {
    throw new ImportRefused(400, { error: 'unsupported_format', message: 'The format or its version is not supported' });
  }
  const parsed = documentSchema.safeParse(raw);
  if (!parsed.success) {
    // Without the value, which can be personal data.
    const issue = parsed.error.issues[0]!;
    throw invalid(`${issue.path.join('.')}: ${issue.code}`);
  }
  const { users, data } = parsed.data;

  const known = new Set(users.map((u) => u.ref));
  if (known.size !== users.length) throw invalid('users: the same ref twice');
  if (new Set(users.map((u) => u.email)).size !== users.length) throw invalid('users: the same email twice');
  for (const [name, refs] of [
    ['projects.owner', data.projects.map((p) => p.owner)],
    ['members', data.members.flatMap((m) => [m.user, m.addedBy])],
    ['milestones.doneBy', data.milestones.map((m) => m.doneBy)],
    ['tasks', data.tasks.flatMap((t) => [t.assignedBy, t.doneBy])],
    ['sentTasks.sentBy', data.sentTasks.map((s) => s.sentBy)],
    ['notes.author', data.notes.map((n) => n.author)],
    ['draftRequests.user', data.draftRequests.map((d) => d.user)],
  ] as const) {
    if (refs.some((r) => r !== null && !known.has(r))) throw invalid(`${name}: unknown ref`);
  }
  // Subtasks are on one level. The database checks that the task above is in the same project.
  const top = new Set(data.tasks.filter((t) => t.parentId === null).map((t) => t.id));
  if (data.tasks.some((t) => t.parentId !== null && !top.has(t.parentId))) throw invalid('tasks.parentId: not a task of the first level');
  return parsed.data;
}

/** Moves the stored addresses that point to other apps: the longest `from` that begins the address counts. */
function rewriteUrls(data: Data, rewrites: { from: string; to: string }[]): void {
  const sorted = [...rewrites].sort((a, b) => b.from.length - a.from.length);
  const move = (address: string) => {
    const found = sorted.find((r) => address.startsWith(r.from));
    if (address === '' || !found) return address;
    const moved = `${found.to}${address.slice(found.from.length)}`;
    if (!isHttpUrl(moved)) throw invalid('urlRewrites: an address would not be valid');
    return moved;
  };
  for (const p of data.projects) {
    if (p.customer) p.customer.url = move(p.customer.url);
    if (p.source) p.source.url = move(p.source.url);
  }
  for (const m of data.members) if (m.person) m.person.url = move(m.person.url);
  for (const t of data.tasks) if (t.source?.url) t.source.url = move(t.source.url);
  for (const s of data.sentTasks) s.url = move(s.url);
  for (const l of data.links) l.url = move(l.url);
}

export interface ImportOptions {
  action: 'suite.import' | 'backup.restore';
  /** Deletes the projects that are here now, in the same transaction. The person has chosen it. */
  replace: boolean;
}

export async function importDocument(
  ctx: AppContext,
  viewer: SessionUser,
  body: { document?: unknown; exportId?: string; urlRewrites: { from: string; to: string }[] },
  { action, replace }: ImportOptions,
): Promise<object> {
  const { users, data } = checkDocument(body.document);
  rewriteUrls(data, body.urlRewrites);
  const now = ctx.now();
  try {
    return await ctx.db.transaction(async (tx) => {
      await lockDemo(tx);
      await tx.query('LOCK TABLE projects, users IN SHARE ROW EXCLUSIVE MODE');
      const own = await blocking(tx);
      if (Object.keys(own).length > 0 && !replace) throw new ImportRefused(409, { error: 'not_empty', message: 'The application has data already', blocking: own });
      await removeDemo(tx);
      await tx.query('DELETE FROM projects');

      const userIds = new Map<string, number>();
      const result = { matched: 0, created: 0 };
      for (const u of users) {
        const existing = (await tx.query<{ id: number }>('SELECT id FROM users WHERE email = $1', [u.email])).rows[0];
        result[existing ? 'matched' : 'created']++;
        const created = async () =>
          (
            await tx.query<{ id: number }>(
              "INSERT INTO users (email, name, role, locale, disabled, created_at, updated_at) VALUES ($1, $2, 'employee', $3, $4, $5, $5) RETURNING id",
              [u.email, u.name, u.prefs.locale, !u.active, now],
            )
          ).rows[0]!.id;
        userIds.set(u.ref, existing?.id ?? (await created()));
      }
      // A deleted account gets a number of its own, so that the log does not give its events to anyone else.
      for (const deleted of new Set(data.audit.flatMap((l) => [l.actor, l.user]))) {
        if (deleted === null || userIds.has(deleted)) continue;
        userIds.set(deleted, (await tx.query<{ id: number }>("SELECT nextval(pg_get_serial_sequence('users', 'id')) AS id")).rows[0]!.id);
      }
      const userId = (r: string | null) => (r === null ? null : userIds.get(r)!);

      /** One statement for a table, so that rows can refer to rows after them. */
      const insert = (table: string, columns: Record<string, string>, rows: object[]) => {
        const names = Object.keys(columns).join(', ');
        const types = Object.entries(columns).map(([name, type]) => `${name} ${type}`).join(', ');
        return tx.query(`INSERT INTO ${table} (${names}) OVERRIDING SYSTEM VALUE SELECT ${names} FROM jsonb_to_recordset($1::jsonb) AS r (${types})`, [JSON.stringify(rows)]);
      };
      const part = { id: 'bigint', project_id: 'bigint' };
      const created = { created_at: 'timestamptz' };
      const times = { ...created, updated_at: 'timestamptz' };

      await insert(
        'projects',
        {
          id: 'bigint', code: 'text', name: 'text', description: 'text', status: 'text', owner_id: 'bigint', start_date: 'date', end_date: 'date', planned_hours: 'numeric',
          billable: 'boolean', hourly_rate: 'numeric', budget: 'numeric', currency: 'text', customer_name: 'text', customer_business_id: 'text', customer_contact: 'text',
          customer_email: 'text', customer_phone: 'text', customer_address: 'text', customer_app: 'text', customer_ref: 'text', customer_url: 'text',
          source_app: 'text', source_ref: 'text', source_title: 'text', source_url: 'text', archived_at: 'timestamptz', version: 'integer', ...times,
        },
        data.projects.map((p) => ({
          id: p.id, code: p.code, name: p.name, description: p.description, status: p.status, owner_id: userId(p.owner), start_date: p.startDate, end_date: p.endDate,
          planned_hours: p.plannedHours, billable: p.billable, hourly_rate: p.hourlyRate, budget: p.budget, currency: p.currency,
          customer_name: p.customer?.name ?? null, customer_business_id: p.customer?.businessId ?? '', customer_contact: p.customer?.contactPerson ?? '',
          customer_email: p.customer?.email ?? '', customer_phone: p.customer?.phone ?? '', customer_address: p.customer?.address ?? '',
          customer_app: p.customer?.app ?? null, customer_ref: p.customer?.id ?? null, customer_url: p.customer?.url ?? '',
          source_app: p.source?.app ?? null, source_ref: p.source?.id ?? null, source_title: p.source?.title ?? null, source_url: p.source?.url ?? null,
          archived_at: p.archivedAt, version: p.version, created_at: p.createdAt, updated_at: p.updatedAt,
        })),
      );
      await insert(
        'members',
        { ...part, user_id: 'bigint', name: 'text', email: 'text', responsibility: 'text', person_app: 'text', person_ref: 'text', person_url: 'text', added_by: 'bigint', ...created },
        data.members.map((m) => ({
          id: m.id, project_id: m.projectId, user_id: userId(m.user), name: m.name, email: m.email, responsibility: m.responsibility,
          person_app: m.person?.app ?? null, person_ref: m.person?.id ?? null, person_url: m.person?.url ?? '', added_by: userId(m.addedBy), created_at: m.createdAt,
        })),
      );
      await insert(
        'milestones',
        { ...part, name: 'text', due_date: 'date', done_at: 'timestamptz', done_by: 'bigint', ...times },
        data.milestones.map((m) => ({ id: m.id, project_id: m.projectId, name: m.name, due_date: m.dueDate, done_at: m.doneAt, done_by: userId(m.doneBy), created_at: m.createdAt, updated_at: m.updatedAt })),
      );
      await insert(
        'tasks',
        {
          ...part, parent_id: 'bigint', milestone_id: 'bigint', assignee_id: 'bigint', position: 'integer', title: 'text', description: 'text', status: 'text', due_date: 'date',
          estimated_hours: 'numeric', assigned_at: 'timestamptz', assigned_by: 'bigint', done_at: 'timestamptz', done_by: 'bigint', version: 'integer',
          source_app: 'text', source_ref: 'text', source_title: 'text', source_url: 'text', ...times,
        },
        data.tasks.map((t) => ({
          id: t.id, project_id: t.projectId, parent_id: t.parentId, milestone_id: t.milestoneId, assignee_id: t.assigneeId, position: t.position, title: t.title,
          description: t.description, status: t.status, due_date: t.dueDate, estimated_hours: t.estimatedHours, assigned_at: t.assignedAt, assigned_by: userId(t.assignedBy),
          done_at: t.doneAt, done_by: userId(t.doneBy), version: t.version,
          source_app: t.source?.app ?? null, source_ref: t.source?.id ?? null, source_title: t.source?.title ?? null, source_url: t.source?.url ?? null, created_at: t.createdAt, updated_at: t.updatedAt,
        })),
      );
      await insert(
        'sent_tasks',
        { task_id: 'bigint', app: 'text', remote_id: 'text', url: 'text', status: 'text', sent_by: 'bigint', sent_at: 'timestamptz', done_applied: 'boolean' },
        data.sentTasks.map((s) => ({ task_id: s.taskId, app: s.app, remote_id: s.remoteId, url: s.url, status: s.status, sent_by: userId(s.sentBy), sent_at: s.sentAt, done_applied: s.doneApplied })),
      );
      await insert('notes', { ...part, author_id: 'bigint', text: 'text', ...created }, data.notes.map((n) => ({ id: n.id, project_id: n.projectId, author_id: userId(n.author), text: n.text, created_at: n.createdAt })));
      await insert('links', { ...part, title: 'text', url: 'text', ...created }, data.links.map((l) => ({ id: l.id, project_id: l.projectId, title: l.title, url: l.url, created_at: l.createdAt })));
      await insert(
        'costs',
        { ...part, date: 'date', description: 'text', amount: 'numeric', ...created },
        data.costs.map((c) => ({ id: c.id, project_id: c.projectId, date: c.date, description: c.description, amount: c.amount, created_at: c.createdAt })),
      );
      await insert(
        'draft_requests',
        { project_id: 'bigint', user_id: 'bigint', key: 'text', fingerprint: 'text', ...created },
        data.draftRequests.map((d) => ({ project_id: d.projectId, user_id: userId(d.user), key: d.key, fingerprint: d.fingerprint, created_at: d.createdAt })),
      );
      // The log has numbers of its own here, in the same order. A backup that comes back where it was made finds its rows here.
      await tx.query(
        `INSERT INTO audit_log (at, actor_id, action, entity, entity_id, project_id, fields, detail)
         SELECT at, actor_id, action, entity, entity_id, project_id, fields, detail
           FROM jsonb_to_recordset($1::jsonb) AS r (n integer, at timestamptz, actor_id bigint, action text, entity text, entity_id bigint, project_id bigint, fields text[], detail text)
          WHERE NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.at = r.at AND a.action = r.action AND a.entity_id IS NOT DISTINCT FROM r.entity_id AND a.project_id IS NOT DISTINCT FROM r.project_id)
          ORDER BY n`,
        [
          JSON.stringify(
            data.audit.map((l, n) => ({ n, at: l.at, actor_id: userId(l.actor), action: l.action, entity: l.entity, entity_id: l.user ? userId(l.user) : l.entityId, project_id: l.projectId, fields: l.fields, detail: l.detail })),
          ),
        ],
      );

      // New records continue after the numbers in use, also after those that only the log still has.
      for (const [table, entity] of [
        ['projects', 'project'],
        ['members', 'member'],
        ['milestones', 'milestone'],
        ['tasks', 'task'],
        ['notes', 'note'],
        ['links', 'link'],
        ['costs', 'cost'],
      ] as const) {
        await tx.query(
          `SELECT setval(pg_get_serial_sequence('${table}', 'id'),
                         GREATEST(nextval(pg_get_serial_sequence('${table}', 'id')), (SELECT max(id) FROM ${table}), (SELECT max(entity_id) FROM audit_log WHERE entity = $1)))`,
          [entity],
        );
      }

      await saveSettings(tx, { organizationName: data.settings.organizationName });
      if (body.exportId) await tx.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [LAST_IMPORT, body.exportId]);
      await audit(tx, now, { actorId: viewer.userId, action, entity: 'export' });
      return { contract: 1, app: APP_ID, imported: counts(data), users: result };
    });
  } catch (err) {
    const constraint = violatedConstraint(err);
    if (constraint !== null) throw invalid(`refused by ${constraint}`);
    throw err;
  }
}
