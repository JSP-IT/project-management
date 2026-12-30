import { audit } from '../audit.ts';
import type { Lang } from '../auth/sso-messages.ts';
import { APP_ID } from '../config.ts';
import { toCsv } from '../csv.ts';
import { notFound } from '../errors.ts';
import type { AppContext } from '../http.ts';
import { visibleProjects, type Viewer } from '../policy.ts';
import type { ProjectFilter } from '../validation.ts';
import type { ProjectService, Status } from './projects.ts';
import type { TaskStatus } from './tasks.ts';

export const STATUS_TEXT: Record<Lang, Record<Status | 'archived', string>> = {
  fi: { planned: 'Suunnitteilla', active: 'Käynnissä', on_hold: 'Keskeytetty', completed: 'Valmis', archived: 'Arkistoitu' },
  en: { planned: 'Planned', active: 'Active', on_hold: 'On hold', completed: 'Completed', archived: 'Archived' },
};
const TASK_TEXT: Record<Lang, Record<TaskStatus, string>> = {
  fi: { todo: 'Aloittamatta', doing: 'Työn alla', done: 'Valmis' },
  en: { todo: 'To do', doing: 'In progress', done: 'Done' },
};
const COLUMNS: Record<Lang, { projects: string[]; tasks: string[] }> = {
  fi: {
    projects: ['Tunnus', 'Projekti', 'Tila', 'Asiakas', 'Vastuuhenkilö', 'Alkaa', 'Päättyy', 'Tehtäviä', 'Valmiita', 'Myöhässä'],
    tasks: ['Tehtävä', 'Kuuluu tehtävään', 'Tila', 'Tekijä', 'Välitavoite', 'Määräpäivä', 'Arvioidut tunnit', 'Kuvaus'],
  },
  en: {
    projects: ['Code', 'Project', 'Status', 'Customer', 'Owner', 'Starts', 'Ends', 'Tasks', 'Done', 'Late'],
    tasks: ['Task', 'Part of', 'State', 'Assignee', 'Milestone', 'Due', 'Estimated hours', 'Description'],
  },
};

/** The project list and the tasks of a project for a spreadsheet, and the references for apps that work without a server. */
export class ExportService {
  private readonly ctx: AppContext;
  private readonly projects: ProjectService;

  constructor(ctx: AppContext, projects: ProjectService) {
    this.ctx = ctx;
    this.projects = projects;
  }

  /** The projects of the list with the same choices. No money, also for those who see it in the project. */
  async projectList(viewer: Viewer, lang: Lang, filter: ProjectFilter): Promise<string> {
    const { items } = await this.projects.list(viewer, filter);
    await audit(this.ctx.db, this.ctx.now(), { actorId: viewer.userId, action: 'export.projects', entity: 'export' });
    return toCsv(
      [
        COLUMNS[lang].projects,
        ...items.map((p) => [p.code, p.name, STATUS_TEXT[lang][p.archived ? 'archived' : p.status], p.customerName, p.ownerName, p.startDate, p.endDate, p.tasks, p.tasksDone, p.overdue]),
      ],
      lang,
    );
  }

  async tasks(viewer: Viewer, lang: Lang, projectId: number): Promise<string> {
    await this.projects.load(this.ctx.db, viewer, projectId);
    const { rows } = await this.ctx.db.query<{ title: string; parent: string | null; status: TaskStatus; assignee: string | null; milestone: string | null; dueDate: string | null; hours: number | null; description: string }>(
      `SELECT t.title, p.title AS parent, t.status, COALESCE(u.name, m.name) AS assignee, s.name AS milestone, t.due_date AS "dueDate", t.estimated_hours AS hours, t.description
         FROM tasks t LEFT JOIN tasks p ON p.id = t.parent_id LEFT JOIN members m ON m.id = t.assignee_id LEFT JOIN users u ON u.id = m.user_id
         LEFT JOIN milestones s ON s.id = t.milestone_id
        WHERE t.project_id = $1 ORDER BY COALESCE(p.position, t.position), COALESCE(p.id, t.id), t.parent_id NULLS FIRST, t.position, t.id`,
      [projectId],
    );
    await audit(this.ctx.db, this.ctx.now(), { actorId: viewer.userId, action: 'export.tasks', entity: 'export', projectId });
    return toCsv([COLUMNS[lang].tasks, ...rows.map((t) => [t.title, t.parent, TASK_TEXT[lang][t.status], t.assignee, t.milestone, t.dueDate, t.hours, t.description])], lang);
  }

  /**
   * The project reference file of the integration contract, which Mileage Tracker reads. Only codes, names and ids of the
   * chosen projects. A customer that was typed here has no id, so its project has no customer in the file.
   */
  async references(viewer: Viewer, projectIds: number[]): Promise<object> {
    const values: unknown[] = [projectIds];
    const { rows } = await this.ctx.db.query<{ id: number; code: string; name: string; customer: { app: string; id: string; name: string } | null }>(
      `SELECT p.id, p.code, p.name,
              CASE WHEN p.customer_app IS NOT NULL THEN json_build_object('app', p.customer_app, 'id', p.customer_ref, 'name', p.customer_name) END AS customer
         FROM projects p WHERE p.id = ANY($1) AND ${visibleProjects(viewer, values)} ORDER BY p.id`,
      values,
    );
    if (rows.length !== new Set(projectIds).size) throw notFound('Project');
    const customers = new Map(rows.flatMap(({ customer: c }) => (c ? [[`${c.app}/${c.id}`, c] as const] : [])));
    await audit(this.ctx.db, this.ctx.now(), { actorId: viewer.userId, action: 'export.references', entity: 'export' });
    return {
      format: 'business-suite/project-references',
      version: 1,
      app: APP_ID,
      exportedAt: this.ctx.now().toISOString(),
      customers: [...customers.values()],
      projects: rows.map(({ id, code, name, customer: c }) => ({ app: APP_ID, id: `project:${id}`, code, name, customer: c && { app: c.app, id: c.id } })),
    };
  }
}
