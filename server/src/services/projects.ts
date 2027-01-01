import { ZodError } from 'zod';
import { audit, type AuditEntry } from '../audit.ts';
import { violatedConstraint, type Queryable } from '../db/database.ts';
import { conflict, forbidden, HttpError, notFound } from '../errors.ts';
import type { AppContext } from '../http.ts';
import { manages, relationTo, removesNote, seesMoney, visibleProjects, type ProjectAccess, type Relation, type Viewer } from '../policy.ts';
import type { CreateProject, Customer, NewMember, ProjectFilter, UpdateProject } from '../validation.ts';

export const STATUSES = ['planned', 'active', 'on_hold', 'completed'] as const;
export type Status = (typeof STATUSES)[number];

export interface Source {
  app: string;
  id: string;
  title: string;
  url: string;
}

/** A project as stored. It never leaves the server as such: see `visible`. */
export interface ProjectRecord extends ProjectAccess {
  id: number;
  code: string;
  name: string;
  description: string;
  status: Status;
  ownerName: string | null;
  startDate: string | null;
  endDate: string | null;
  plannedHours: number | null;
  billable: boolean;
  hourlyRate: number | null;
  budget: number | null;
  currency: string;
  customer: Customer | null;
  source: Source | null;
  archivedAt: Date | null;
  demo: boolean;
  version: number;
}

/** `$1` is always the viewer. */
export const SELECT_PROJECT = `
  SELECT p.id, p.code, p.name, p.description, p.status, p.owner_id AS "ownerId", o.name AS "ownerName", p.start_date AS "startDate",
         p.end_date AS "endDate", p.planned_hours AS "plannedHours", p.billable, p.hourly_rate AS "hourlyRate", p.budget, p.currency,
         CASE WHEN p.customer_name IS NOT NULL THEN json_build_object('name', p.customer_name, 'businessId', p.customer_business_id,
           'contactPerson', p.customer_contact, 'email', p.customer_email, 'phone', p.customer_phone, 'address', p.customer_address,
           'app', p.customer_app, 'id', p.customer_ref, 'url', p.customer_url) END AS customer,
         CASE WHEN p.source_app IS NOT NULL THEN json_build_object('app', p.source_app, 'id', p.source_ref, 'title', p.source_title,
           'url', p.source_url) END AS source,
         p.archived_at AS "archivedAt", p.demo, p.version,
         (SELECT me.id FROM members me WHERE me.project_id = p.id AND me.user_id = $1) AS "memberId"
    FROM projects p LEFT JOIN users o ON o.id = p.owner_id`;

const COLUMN = {
  code: 'code',
  name: 'name',
  description: 'description',
  status: 'status',
  ownerId: 'owner_id',
  startDate: 'start_date',
  endDate: 'end_date',
  plannedHours: 'planned_hours',
  billable: 'billable',
  hourlyRate: 'hourly_rate',
  budget: 'budget',
  currency: 'currency',
} as const;
type Field = keyof typeof COLUMN;
const FIELDS = Object.keys(COLUMN) as Field[];
const MONEY_FIELDS = ['hourlyRate', 'budget', 'currency'];
const CUSTOMER_COLUMNS = ['customer_name', 'customer_business_id', 'customer_contact', 'customer_email', 'customer_phone', 'customer_address', 'customer_app', 'customer_ref', 'customer_url'];
const customerValues = (c: Customer | null) => (c ? [c.name, c.businessId, c.contactPerson, c.email, c.phone, c.address, c.app, c.id, c.url] : [null, '', '', '', '', '', null, null, '']);

/** Serialises giving codes and making projects of the records of other apps. */
export const PROJECT_LOCK = 4_215_085;
const LIST_LIMIT = 500;
/** More than this in one project is a mistake or misuse, and the page would not be usable. */
const MAX_PARTS = { members: 500, milestones: 500, tasks: 2000, notes: 2000, links: 500, costs: 5000 };

export const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/** An error at a field of a form. */
export const invalidField = (path: string, message: string) => new ZodError([{ code: 'custom', path: [path], message, input: undefined }]);

/** The number of parts in a project stays reasonable, also after `adding` more. */
export async function checkRoom(tx: Queryable, table: keyof typeof MAX_PARTS, projectId: number, adding = 1): Promise<void> {
  const { rows } = await tx.query<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE project_id = $1`, [projectId]);
  if (rows[0]!.n + adding > MAX_PARTS[table]) throw conflict('The project has too many of these', 'too_many');
}

export interface ProjectListItem {
  id: number;
  code: string;
  name: string;
  status: Status;
  archived: boolean;
  customerName: string | null;
  ownerName: string | null;
  startDate: string | null;
  endDate: string | null;
  relation: Relation;
  tasks: number;
  tasksDone: number;
  /** Tasks, milestones and an end date that have passed. */
  overdue: number;
}

export class ProjectService {
  private readonly ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  /** The projects that the viewer may open, those that end first at the top. */
  async list(viewer: Viewer, filter: ProjectFilter): Promise<{ items: ProjectListItem[]; more: boolean }> {
    const values: unknown[] = [viewer.userId, this.ctx.today()];
    const add = (value: unknown) => `$${values.push(value)}`;
    const where = [visibleProjects(viewer, values)];
    if (filter.status === 'archived') where.push('p.archived_at IS NOT NULL');
    else if (filter.status !== 'all') {
      where.push('p.archived_at IS NULL');
      where.push(filter.status === 'open' ? "p.status <> 'completed'" : `p.status = ${add(filter.status)}`);
    }
    const q = filter.q.trim();
    if (q) {
      const text = add(like(q));
      where.push(`(p.code ILIKE ${text} OR p.name ILIKE ${text} OR p.customer_name ILIKE ${text})`);
    }
    if (filter.kind) where.push(`p.customer_name IS ${filter.kind === 'customer' ? 'NOT ' : ''}NULL`);
    if (filter.mine) where.push('(p.owner_id = $1 OR EXISTS (SELECT 1 FROM members m WHERE m.project_id = p.id AND m.user_id = $1))');
    if (filter.late) where.push('EXISTS (SELECT 1 FROM open_items i WHERE i.project_id = p.id AND i.due_date < $2)');
    const { rows } = await this.ctx.db.query<Omit<ProjectListItem, 'relation' | 'archived'> & ProjectAccess & { archivedAt: Date | null }>(
      `SELECT p.id, p.code, p.name, p.status, p.archived_at AS "archivedAt", p.customer_name AS "customerName", o.name AS "ownerName",
              p.start_date AS "startDate", p.end_date AS "endDate", p.owner_id AS "ownerId",
              (SELECT me.id FROM members me WHERE me.project_id = p.id AND me.user_id = $1) AS "memberId",
              work.tasks, work.done AS "tasksDone",
              (SELECT count(*) FROM open_items i WHERE i.project_id = p.id AND i.due_date < $2) AS overdue
         FROM projects p
         LEFT JOIN users o ON o.id = p.owner_id
         CROSS JOIN LATERAL (
           -- A task with subtasks is counted by them.
           SELECT count(*) AS tasks, count(*) FILTER (WHERE t.status = 'done') AS done FROM tasks t
            WHERE t.project_id = p.id AND NOT EXISTS (SELECT 1 FROM tasks sub WHERE sub.parent_id = t.id)
         ) work
        WHERE ${where.join(' AND ')}
        ORDER BY p.end_date NULLS LAST, lower(p.name), p.id LIMIT ${LIST_LIMIT + 1}`,
      values,
    );
    return {
      items: rows.slice(0, LIST_LIMIT).map(({ archivedAt, ownerId, memberId, ...p }) => ({ ...p, archived: archivedAt !== null, relation: relationTo(viewer, { ownerId, memberId }) })),
      more: rows.length > LIST_LIMIT,
    };
  }

  /** The project, if the viewer may open it. One they may not looks the same as one that does not exist. */
  async load(db: Queryable, viewer: Viewer, id: number, lock = false): Promise<{ project: ProjectRecord; relation: Relation }> {
    const { rows } = await db.query<ProjectRecord>(`${SELECT_PROJECT} WHERE p.id = $2${lock ? ' FOR UPDATE OF p' : ''}`, [viewer.userId, id]);
    const relation = rows[0] ? relationTo(viewer, rows[0]) : 'none';
    if (relation === 'none') throw notFound('Project');
    return { project: rows[0]!, relation };
  }

  /** Locks the project for a change. An archived one is only read. */
  async open(tx: Queryable, viewer: Viewer, id: number): Promise<{ project: ProjectRecord; relation: Relation }> {
    const found = await this.load(tx, viewer, id, true);
    if (found.project.archivedAt) throw conflict('The project is archived. Restore it first.', 'archived');
    return found;
  }

  /** The same for someone who manages the project. */
  async openToManage(tx: Queryable, viewer: Viewer, id: number): Promise<ProjectRecord> {
    const { project, relation } = await this.load(tx, viewer, id, true);
    if (!manages(relation)) throw forbidden();
    if (project.archivedAt) throw conflict('The project is archived. Restore it first.', 'archived');
    return project;
  }

  async get(viewer: Viewer, id: number) {
    const { project, relation } = await this.load(this.ctx.db, viewer, id);
    const { archivedAt, hourlyRate, budget, currency, demo: _demo, memberId, ...rest } = project;
    const all = async <R extends object>(sql: string) => (await this.ctx.db.query<R>(sql, [id])).rows;
    const [members, milestones, tasks, sent, notes, links, costs] = await Promise.all([
      all(`SELECT m.id, m.user_id AS "userId", COALESCE(u.name, m.name) AS name, m.email, m.responsibility, m.person_app AS "personApp", m.person_url AS "personUrl"
             FROM members m LEFT JOIN users u ON u.id = m.user_id WHERE m.project_id = $1 ORDER BY lower(COALESCE(u.name, m.name)), m.id`),
      all(`SELECT id, name, due_date AS "dueDate", done_at AS "doneAt" FROM milestones WHERE project_id = $1 ORDER BY due_date, id`),
      all<{ id: number; assigneeId: number | null }>(
        `SELECT t.id, t.parent_id AS "parentId", t.title, t.description, t.status, t.assignee_id AS "assigneeId", COALESCE(u.name, m.name) AS "assigneeName",
                t.milestone_id AS "milestoneId", t.due_date AS "dueDate", t.estimated_hours AS "estimatedHours", t.done_at AS "doneAt", t.version,
                CASE WHEN t.source_app IS NOT NULL THEN json_build_object('app', t.source_app, 'title', t.source_title, 'url', t.source_url) END AS source
           FROM tasks t LEFT JOIN members m ON m.id = t.assignee_id LEFT JOIN users u ON u.id = m.user_id
          WHERE t.project_id = $1 ORDER BY t.position, t.id`,
      ),
      all<{ taskId: number; app: string; url: string; status: string }>(
        `SELECT s.task_id AS "taskId", s.app, s.url, s.status FROM sent_tasks s JOIN tasks t ON t.id = s.task_id WHERE t.project_id = $1 ORDER BY s.app`,
      ),
      all<{ authorId: number | null }>(
        `SELECT n.id, n.text, n.author_id AS "authorId", u.name AS "authorName", n.created_at AS "createdAt"
           FROM notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.project_id = $1 ORDER BY n.id DESC`,
      ),
      all('SELECT id, title, url FROM links WHERE project_id = $1 ORDER BY id'),
      seesMoney(relation) ? all('SELECT id, date, description, amount FROM costs WHERE project_id = $1 ORDER BY date, id') : [],
    ]);
    const editable = archivedAt === null;
    return {
      ...rest,
      archived: !editable,
      relation,
      memberId,
      /** Whether the viewer may change the project and everything in it. */
      canManage: manages(relation) && editable,
      money: seesMoney(relation) ? { hourlyRate, budget, currency, costs } : null,
      members,
      milestones,
      tasks: tasks.map((t) => ({ ...t, sent: sent.filter((s) => s.taskId === t.id).map(({ app, url, status }) => ({ app, url, status })) })),
      notes: notes.map(({ authorId, ...n }) => ({ ...n, canRemove: editable && removesNote(relation, viewer, authorId) })),
      links,
    };
  }

  async create(viewer: Viewer, body: CreateProject): Promise<number> {
    return this.write((tx) => this.insert(tx, viewer, body));
  }

  /** Makes a project as a part of a larger change. `from` is the app that it came from, for the audit log. */
  async insert(tx: Queryable, viewer: Viewer, body: CreateProject, from = ''): Promise<number> {
    const now = this.ctx.now();
    const ownerId = body.ownerId === undefined ? viewer.userId : body.ownerId;
    await this.checkOwner(tx, ownerId);
    checkDates(body.startDate, body.endDate);
    const given = { ...body, ownerId, code: body.code || (await this.nextCode(tx)) };
    const fields = FIELDS.filter((f) => given[f] !== undefined);
    const columns = [...fields.map((f) => COLUMN[f]), ...CUSTOMER_COLUMNS, 'created_at', 'updated_at'];
    const values = [...fields.map((f) => given[f]), ...customerValues(body.customer ?? null), now, now];
    const { rows } = await tx.query<{ id: number }>(
      `INSERT INTO projects (${columns.join(', ')}) VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      values,
    );
    const id = rows[0]!.id;
    // Someone who gives the project to another person goes on seeing it.
    if (ownerId !== viewer.userId && viewer.role !== 'admin') await this.keepAsMember(tx, id, viewer.userId, viewer.userId);
    await audit(tx, now, { actorId: viewer.userId, action: 'project.create', entity: 'project', entityId: id, detail: from });
    return id;
  }

  async update(viewer: Viewer, id: number, body: UpdateProject): Promise<void> {
    const now = this.ctx.now();
    await this.write(async (tx) => {
      const project = await this.openToManage(tx, viewer, id);
      if (project.version !== body.version) throw changed();
      if (body.code === '') throw invalidField('code', 'required');
      const fields = FIELDS.filter((f) => body[f] !== undefined && body[f] !== project[f]);
      const customer = body.customer !== undefined && JSON.stringify(customerValues(body.customer)) !== JSON.stringify(customerValues(project.customer));
      if (fields.length === 0 && !customer) return;
      const next = { ...project, ...Object.fromEntries(fields.map((f) => [f, body[f]])) };
      checkDates(next.startDate, next.endDate);
      if (fields.includes('ownerId')) {
        await this.checkOwner(tx, next.ownerId);
        if (project.ownerId !== null) await this.keepAsMember(tx, id, project.ownerId, viewer.userId);
      }
      const set: [string, unknown][] = fields.map((f) => [COLUMN[f], body[f]]);
      if (customer) set.push(...customerValues(body.customer!).map((value, i): [string, unknown] => [CUSTOMER_COLUMNS[i]!, value]));
      await tx.query(`UPDATE projects SET ${set.map(([column], i) => `${column} = $${i + 3}`).join(', ')}, version = version + 1, updated_at = $2 WHERE id = $1`, [id, now, ...set.map(([, value]) => value)]);
      await audit(tx, now, {
        actorId: viewer.userId,
        action: 'project.update',
        entity: 'project',
        entityId: id,
        fields: [...fields, ...(customer ? ['customer'] : [])],
        detail: fields.includes('status') ? next.status : '',
      });
    });
  }

  /** An archived project is out of the lists and cannot be changed, but nothing of it is deleted. */
  async setArchived(viewer: Viewer, id: number, archived: boolean): Promise<void> {
    const now = this.ctx.now();
    await this.write(async (tx) => {
      const { project, relation } = await this.load(tx, viewer, id, true);
      if (!manages(relation)) throw forbidden();
      if ((project.archivedAt !== null) === archived) return;
      await tx.query('UPDATE projects SET archived_at = $2, updated_at = $3, version = version + 1 WHERE id = $1', [id, archived ? now : null, now]);
      await audit(tx, now, { actorId: viewer.userId, action: archived ? 'project.archive' : 'project.restore', entity: 'project', entityId: id });
    });
  }

  /** Deletes an archived project with everything in it for good. The audit log keeps only the numbers. */
  async remove(viewer: Viewer, id: number): Promise<void> {
    await this.write(async (tx) => {
      const { project } = await this.load(tx, viewer, id, true);
      if (!project.archivedAt) throw conflict('Archive the project first', 'not_archived');
      await tx.query('DELETE FROM projects WHERE id = $1', [id]);
      await audit(tx, this.ctx.now(), { actorId: viewer.userId, action: 'project.delete', entity: 'project', entityId: id });
    });
  }

  // ---- Parts of a project -------------------------------------------------------------------------------------

  async addMember(viewer: Viewer, projectId: number, body: NewMember): Promise<number> {
    const now = this.ctx.now();
    return this.write(async (tx) => {
      await this.openToManage(tx, viewer, projectId);
      await checkRoom(tx, 'members', projectId);
      // The same address is the same person, so they see the project when they have an account.
      const { rows: users } = await tx.query<{ id: number; name: string; email: string }>(
        `SELECT id, name, email FROM users WHERE NOT disabled AND ${body.userId === undefined ? 'email = $1' : 'id = $1'}`,
        [body.userId ?? body.email],
      );
      if (body.userId !== undefined && !users[0]) throw notFound('User');
      const { rows } = await tx.query<{ id: number }>(
        `INSERT INTO members (project_id, user_id, name, email, responsibility, person_app, person_ref, person_url, added_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [
          projectId,
          users[0]?.id ?? null,
          body.name ?? users[0]!.name,
          users[0]?.email ?? body.email,
          body.responsibility,
          body.person?.app ?? null,
          body.person?.id ?? null,
          body.person?.url ?? '',
          viewer.userId,
          now,
        ],
      );
      await audit(tx, now, { actorId: viewer.userId, action: 'member.add', entity: 'member', entityId: rows[0]!.id, projectId });
      return rows[0]!.id;
    });
  }

  async updateMember(viewer: Viewer, id: number, responsibility: string): Promise<void> {
    await this.changePart(viewer, 'members', id, { action: 'member.update', entity: 'member', fields: ['responsibility'] }, (tx) =>
      tx.query('UPDATE members SET responsibility = $2 WHERE id = $1', [id, responsibility]),
    );
  }

  /** The person's tasks stay in the project without an assignee. */
  async removeMember(viewer: Viewer, id: number): Promise<void> {
    await this.removePart(viewer, 'members', id, { action: 'member.remove', entity: 'member' });
  }

  async addMilestone(viewer: Viewer, projectId: number, body: { name: string; dueDate: string }): Promise<number> {
    const now = this.ctx.now();
    return this.addPart(viewer, 'milestones', projectId, { action: 'milestone.create', entity: 'milestone' }, 'name, due_date, created_at, updated_at', [body.name, body.dueDate, now, now]);
  }

  async updateMilestone(viewer: Viewer, id: number, body: { name?: string | undefined; dueDate?: string | undefined; done?: boolean | undefined }): Promise<void> {
    const now = this.ctx.now();
    const entry = { action: body.done ? 'milestone.done' : 'milestone.update', entity: 'milestone' as const, fields: Object.keys(body) };
    await this.changePart(viewer, 'milestones', id, entry, (tx) =>
      tx.query(
        `UPDATE milestones SET name = COALESCE($2, name), due_date = COALESCE($3, due_date), updated_at = $5,
                done_at = CASE WHEN $4::boolean IS NULL THEN done_at WHEN $4 THEN COALESCE(done_at, $5) END,
                done_by = CASE WHEN $4::boolean IS NULL THEN done_by WHEN $4 THEN COALESCE(done_by, $6) END
          WHERE id = $1`,
        [id, body.name ?? null, body.dueDate ?? null, body.done ?? null, now, viewer.userId],
      ),
    );
  }

  async removeMilestone(viewer: Viewer, id: number): Promise<void> {
    await this.removePart(viewer, 'milestones', id, { action: 'milestone.delete', entity: 'milestone' });
  }

  async addLink(viewer: Viewer, projectId: number, body: { title: string; url: string }): Promise<number> {
    return this.addPart(viewer, 'links', projectId, { action: 'link.add', entity: 'link' }, 'title, url, created_at', [body.title, body.url, this.ctx.now()]);
  }

  async removeLink(viewer: Viewer, id: number): Promise<void> {
    await this.removePart(viewer, 'links', id, { action: 'link.remove', entity: 'link' });
  }

  async addCost(viewer: Viewer, projectId: number, body: { date: string; description: string; amount: number }): Promise<number> {
    return this.addPart(viewer, 'costs', projectId, { action: 'cost.add', entity: 'cost' }, 'date, description, amount, created_at', [body.date, body.description, body.amount, this.ctx.now()]);
  }

  async removeCost(viewer: Viewer, id: number): Promise<void> {
    await this.removePart(viewer, 'costs', id, { action: 'cost.remove', entity: 'cost' });
  }

  /** Everyone who sees the project may write a note. */
  async addNote(viewer: Viewer, projectId: number, text: string): Promise<number> {
    const now = this.ctx.now();
    return this.write(async (tx) => {
      await this.open(tx, viewer, projectId);
      await checkRoom(tx, 'notes', projectId);
      const { rows } = await tx.query<{ id: number }>('INSERT INTO notes (project_id, author_id, text, created_at) VALUES ($1, $2, $3, $4) RETURNING id', [projectId, viewer.userId, text, now]);
      await audit(tx, now, { actorId: viewer.userId, action: 'note.add', entity: 'note', entityId: rows[0]!.id, projectId });
      return rows[0]!.id;
    });
  }

  async removeNote(viewer: Viewer, id: number): Promise<void> {
    await this.write(async (tx) => {
      const { rows } = await tx.query<{ projectId: number; authorId: number | null }>('SELECT project_id AS "projectId", author_id AS "authorId" FROM notes WHERE id = $1', [id]);
      if (!rows[0]) throw notFound('Note');
      const { relation } = await this.open(tx, viewer, rows[0].projectId);
      if (!removesNote(relation, viewer, rows[0].authorId)) throw forbidden();
      await tx.query('DELETE FROM notes WHERE id = $1', [id]);
      await audit(tx, this.ctx.now(), { actorId: viewer.userId, action: 'note.remove', entity: 'note', entityId: id, projectId: rows[0].projectId });
    });
  }

  /** What has happened in the project, the newest first. Nothing about money for those who do not see it. */
  async activity(viewer: Viewer, projectId: number, before?: number) {
    const PAGE = 20;
    const { relation } = await this.load(this.ctx.db, viewer, projectId);
    const { rows } = await this.ctx.db.query<{ id: number; fields: string[] }>(
      `SELECT a.id, a.at, a.action, a.fields, a.detail, a.actor_id IS NULL AS automatic, actor.name AS "actorName",
              COALESCE(t.title, s.name, u.name, m.name, l.title) AS "targetName"
         FROM audit_log a
         LEFT JOIN users actor ON actor.id = a.actor_id
         LEFT JOIN tasks t ON a.entity = 'task' AND t.id = a.entity_id
         LEFT JOIN milestones s ON a.entity = 'milestone' AND s.id = a.entity_id
         LEFT JOIN members m ON a.entity = 'member' AND m.id = a.entity_id
         LEFT JOIN users u ON u.id = m.user_id
         LEFT JOIN links l ON a.entity = 'link' AND l.id = a.entity_id
        WHERE a.project_id = $1 AND ($2::bigint IS NULL OR a.id < $2) AND ($3 OR a.entity <> 'cost')
        ORDER BY a.id DESC LIMIT $4`,
      [projectId, before ?? null, seesMoney(relation), PAGE + 1],
    );
    const items = rows.slice(0, PAGE).map((r) => (seesMoney(relation) ? r : { ...r, fields: r.fields.filter((f) => !MONEY_FIELDS.includes(f)) }));
    return { items, next: rows.length > PAGE ? items.at(-1)!.id : null };
  }

  // ---- Shared ---------------------------------------------------------------------------------------------------

  /** Adds a row that belongs to a project, for those who manage it. */
  private async addPart(viewer: Viewer, table: 'milestones' | 'links' | 'costs', projectId: number, entry: Pick<AuditEntry, 'action' | 'entity'>, columns: string, values: unknown[]): Promise<number> {
    return this.write(async (tx) => {
      await this.openToManage(tx, viewer, projectId);
      await checkRoom(tx, table, projectId);
      const { rows } = await tx.query<{ id: number }>(`INSERT INTO ${table} (project_id, ${columns}) VALUES ($1, ${values.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`, [projectId, ...values]);
      await audit(tx, this.ctx.now(), { ...entry, actorId: viewer.userId, entityId: rows[0]!.id, projectId });
      return rows[0]!.id;
    });
  }

  private async changePart(viewer: Viewer, table: 'members' | 'milestones' | 'links' | 'costs', id: number, entry: Pick<AuditEntry, 'action' | 'entity' | 'fields'>, change: (tx: Queryable) => Promise<unknown>): Promise<void> {
    await this.write(async (tx) => {
      const { rows } = await tx.query<{ projectId: number }>(`SELECT project_id AS "projectId" FROM ${table} WHERE id = $1`, [id]);
      if (!rows[0]) throw notFound('Record');
      const { projectId } = rows[0];
      await this.openToManage(tx, viewer, projectId);
      await change(tx);
      await audit(tx, this.ctx.now(), { ...entry, actorId: viewer.userId, entityId: id, projectId });
    });
  }

  private removePart(viewer: Viewer, table: 'members' | 'milestones' | 'links' | 'costs', id: number, entry: Pick<AuditEntry, 'action' | 'entity'>): Promise<void> {
    return this.changePart(viewer, table, id, entry, (tx) => tx.query(`DELETE FROM ${table} WHERE id = $1`, [id]));
  }

  /** The next free code of the year: P-2027-005. */
  async nextCode(tx: Queryable): Promise<string> {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [PROJECT_LOCK]);
    const start = `P-${this.ctx.today().slice(0, 4)}-`;
    const { rows } = await tx.query<{ last: number }>("SELECT COALESCE(max(substr(code, $2)::integer), 0) AS last FROM projects WHERE code ~ ('^' || $1 || '\\d{1,6}$')", [start, start.length + 1]);
    return `${start}${String(rows[0]!.last + 1).padStart(3, '0')}`;
  }

  /** The owner is a manager or an administrator. Nobody else could look after the project. */
  private async checkOwner(tx: Queryable, ownerId: number | null): Promise<void> {
    if (ownerId === null) return;
    const { rows } = await tx.query("SELECT 1 FROM users WHERE id = $1 AND NOT disabled AND role IN ('manager', 'admin')", [ownerId]);
    if (rows.length === 0) throw invalidField('ownerId', 'invalid_owner');
  }

  private async keepAsMember(tx: Queryable, projectId: number, userId: number, addedBy: number): Promise<void> {
    await tx.query(
      `INSERT INTO members (project_id, user_id, name, email, added_by, created_at) SELECT $1, u.id, u.name, u.email, $3, $4 FROM users u WHERE u.id = $2 ON CONFLICT DO NOTHING`,
      [projectId, userId, addedBy, this.ctx.now()],
    );
  }

  async write<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    try {
      return await this.ctx.db.transaction(fn);
    } catch (err) {
      switch (violatedConstraint(err)) {
        case 'projects_code_unique':
          throw conflict('Another project has this code', 'code_taken');
        case 'members_user_unique':
        case 'members_email_unique':
          throw conflict('The person is in the project already', 'member_exists');
        case 'tasks_source_unique':
          throw conflict('Some of these are tasks already', 'already_imported');
        default:
          throw err;
      }
    }
  }
}

export const changed = () => new HttpError(409, 'Someone else changed this in the meantime. Reload the page and try again.', 'changed');

function checkDates(start: string | null | undefined, end: string | null | undefined): void {
  if (start && end && end < start) throw invalidField('endDate', 'before_start');
}
