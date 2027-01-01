// Projects for other apps: a planned project of an accepted quotation, and the records of a customer and the projects that
// other apps refer to. "Customers, projects and invoices" in the integration contract describes them.
import { createHash } from 'node:crypto';
import { audit } from '../audit.ts';
import type { SessionUser } from '../auth/sessions.ts';
import type { Queryable } from '../db/database.ts';
import { HttpError } from '../errors.ts';
import type { AppContext } from '../http.ts';
import { relationTo, seesMoney, visibleProjects, type Viewer } from '../policy.ts';
import type { ProjectDraft } from '../validation.ts';
import { STATUS_TEXT } from '../services/exports.ts';
import { like, PROJECT_LOCK, SELECT_PROJECT, type ProjectRecord, type ProjectService } from '../services/projects.ts';

/** A project as other apps get it. */
interface SuiteProject {
  id: string;
  code: string;
  name: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
  billable: boolean;
  hourlyRate: string | null;
  currency: string;
  customer: { app?: string; id?: string; name: string; businessId: string } | null;
  origin: { app: string; id: string } | null;
  url: string;
}
interface Draft {
  id: string;
  code: string;
  title: string;
  status: string;
  url: string;
}

const statusOf = (p: Pick<ProjectRecord, 'status' | 'archivedAt'>) => (p.archivedAt ? 'archived' : p.status);

export class SuiteProjects {
  private readonly ctx: AppContext;
  private readonly projects: ProjectService;

  constructor(ctx: AppContext, projects: ProjectService) {
    this.ctx = ctx;
    this.projects = projects;
  }

  private url(id: number): string {
    return `${this.ctx.config.publicUrl}/projects/${id}`;
  }

  /** Planned and active projects of a search, or the given ones whatever their status is. Only those that the person may open. */
  async find(viewer: Viewer, { q, ids, limit }: { q: string; ids?: number[] | undefined; limit: number }): Promise<SuiteProject[]> {
    const values: unknown[] = [viewer.userId, ids ?? like(q.trim())];
    const chosen = ids ? 'p.id = ANY($2)' : "p.archived_at IS NULL AND p.status IN ('planned', 'active') AND (p.code ILIKE $2 OR p.name ILIKE $2 OR p.customer_name ILIKE $2)";
    const { rows } = await this.ctx.db.query<ProjectRecord>(`${SELECT_PROJECT} WHERE ${visibleProjects(viewer, values)} AND ${chosen} ORDER BY lower(p.name), p.id LIMIT $${values.push(limit)}`, values);
    return rows.map((p) => ({
      id: `project:${p.id}`,
      code: p.code,
      name: p.name,
      status: statusOf(p),
      startDate: p.startDate,
      endDate: p.endDate,
      billable: p.billable,
      hourlyRate: p.hourlyRate !== null && seesMoney(relationTo(viewer, p)) ? p.hourlyRate.toFixed(2) : null,
      currency: p.currency,
      customer: p.customer && { ...(p.customer.app && p.customer.id ? { app: p.customer.app, id: p.customer.id } : {}), name: p.customer.name, businessId: p.customer.businessId },
      origin: p.source && { app: p.source.app, id: p.source.id },
      url: this.url(p.id),
    }));
  }

  /**
   * The projects of a customer: the same record of Customer Management, one of the customer's other records in `refs`
   * (`app/id`), or the same business ID. A name is never enough.
   */
  async ofCustomer(viewer: SessionUser, { customer, businessId, refs, limit }: { customer: string; businessId: string; refs: string[]; limit: number }) {
    const values: unknown[] = [viewer.userId, [`customer-management/${customer}`, ...refs], businessId.replace(/\s/g, '').toUpperCase()];
    const { rows } = await this.ctx.db.query<{ id: number; code: string; name: string; status: ProjectRecord['status']; archivedAt: Date | null; date: string; total: number }>(
      `SELECT p.id, p.code, p.name, p.status, p.archived_at AS "archivedAt", COALESCE(p.start_date, (p.created_at AT TIME ZONE $${values.push(this.ctx.config.timeZone)})::date) AS date,
              count(*) OVER () AS total
         FROM projects p
        WHERE ${visibleProjects(viewer, values)} AND $1::bigint IS NOT NULL
          AND ((p.customer_app || '/' || p.customer_ref) = ANY($2::text[]) OR ($3 <> '' AND upper(regexp_replace(p.customer_business_id, '\\s', '', 'g')) = $3))
        ORDER BY date DESC, p.id DESC LIMIT $${values.push(limit)}`,
      values,
    );
    return {
      total: rows[0]?.total ?? 0,
      items: rows.map((p) => ({
        id: `project:${p.id}`,
        kind: 'project',
        title: `${p.code} ${p.name}`,
        status: statusOf(p),
        statusText: STATUS_TEXT[viewer.locale][statusOf(p)],
        date: p.date,
        url: this.url(p.id),
      })),
    };
  }

  /**
   * Makes a planned project that the person owns. The same key with the same request gives the project that was made the
   * first time. A request that is refused does not use up its key.
   */
  async makeDraft(viewer: Viewer, body: ProjectDraft, key: string | undefined): Promise<{ draft: Draft; replayed: boolean }> {
    const fingerprint = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const now = this.ctx.now();
    return this.projects.write(async (tx) => {
      // Two requests at the same time must not make the same project twice.
      await tx.query('SELECT pg_advisory_xact_lock($1)', [PROJECT_LOCK]);
      if (key !== undefined) {
        const { rows } = await tx.query<{ fingerprint: string; projectId: number }>('SELECT fingerprint, project_id AS "projectId" FROM draft_requests WHERE user_id = $1 AND key = $2', [viewer.userId, key]);
        if (rows[0]) {
          if (rows[0].fingerprint !== fingerprint) throw new HttpError(422, 'The key was used for another request', 'idempotency_key_reused');
          const made = await this.visible(tx, viewer, rows[0].projectId);
          if (!made) throw exists();
          return { draft: this.draft(made), replayed: true };
        }
      }
      const { source } = body;
      if (!body.repeat) {
        const { rows } = await tx.query<{ id: number }>('SELECT id FROM projects WHERE source_app = $1 AND source_ref = $2 ORDER BY id DESC', [source.app, source.id]);
        for (const { id } of rows) {
          const existing = await this.visible(tx, viewer, id);
          if (existing) throw exists({ id: `project:${id}`, title: existing.name, url: this.url(id) });
        }
        if (rows.length > 0) throw exists();
      }

      const customer = body.customer ?? null;
      // A reference is of use only with both of its parts.
      const known = customer?.app && customer.id ? { app: customer.app, id: customer.id } : null;
      const code = await this.projects.nextCode(tx);
      const { rows } = await tx.query<{ id: number }>(
        `INSERT INTO projects (code, name, status, owner_id, start_date, end_date, billable, budget, currency, customer_name, customer_business_id, customer_contact,
                               customer_email, customer_phone, customer_address, customer_app, customer_ref, source_app, source_ref, source_title, source_url, created_at, updated_at)
         VALUES ($1, $2, 'planned', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $21) RETURNING id`,
        [
          code,
          body.name,
          viewer.userId,
          body.startDate ?? null,
          body.endDate ?? null,
          customer !== null,
          body.budget?.amount ?? null,
          body.budget?.currency ?? 'EUR',
          customer?.name ?? null,
          customer?.businessId ?? '',
          customer?.contactPerson ?? '',
          customer?.email ?? '',
          customer?.phone ?? '',
          customer?.address ?? '',
          known?.app ?? null,
          known?.id ?? null,
          source.app,
          source.id,
          source.title,
          source.url,
          now,
        ],
      );
      const id = rows[0]!.id;
      for (const [i, task] of (body.tasks ?? []).entries()) {
        await tx.query('INSERT INTO tasks (project_id, position, title, estimated_hours, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)', [id, i + 1, task.title, task.estimatedHours ?? null, now]);
      }
      if (body.notes) await tx.query('INSERT INTO notes (project_id, author_id, text, created_at) VALUES ($1, $2, $3, $4)', [id, viewer.userId, body.notes, now]);
      if (key !== undefined) await tx.query('INSERT INTO draft_requests (user_id, key, fingerprint, project_id, created_at) VALUES ($1, $2, $3, $4, $5)', [viewer.userId, key, fingerprint, id, now]);
      await audit(tx, now, { actorId: viewer.userId, action: 'project.create', entity: 'project', entityId: id, detail: source.app });
      return { draft: this.draft({ id, code, name: body.name, status: 'planned', archivedAt: null }), replayed: false };
    });
  }

  private draft(p: Pick<ProjectRecord, 'id' | 'code' | 'name' | 'status' | 'archivedAt'>): Draft {
    return { id: `project:${p.id}`, code: p.code, title: p.name, status: statusOf(p), url: this.url(p.id) };
  }

  private async visible(tx: Queryable, viewer: Viewer, id: number): Promise<ProjectRecord | null> {
    const { rows } = await tx.query<ProjectRecord>(`${SELECT_PROJECT} WHERE p.id = $2`, [viewer.userId, id]);
    return rows[0] && relationTo(viewer, rows[0]) !== 'none' ? rows[0] : null;
  }
}

const exists = (existing?: { id: string; title: string; url: string }) => new HttpError(409, 'There is a project of this already', 'already_exists', existing ? { existing } : {});
