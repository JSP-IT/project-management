// What Business Suite shows about a person's work here: numbers, the day, the agenda and notifications. The view
// `open_items` tells what still waits, for all of them and for the pages of the application.
import type { SessionUser } from '../auth/sessions.ts';
import type { Lang } from '../auth/sso-messages.ts';
import { addDays, rfc3339, startOfDay } from '../dates.ts';
import type { AppContext } from '../http.ts';
import { hasRole, visibleProjects } from '../policy.ts';
import type { TaskService } from '../services/tasks.ts';

export const MAX_FEED = 50;
export const MAX_AGENDA = 500;
export const MAX_NOTIFICATIONS = 100;
/** A notification comes this many days before. */
const TASK_DAYS = 2;
const MILESTONE_DAYS = 7;

const TEXT = {
  fi: {
    overdue: 'Myöhässä',
    dueToday: 'Määräpäivä tänään',
    ownTasks: 'Omat avoimet tehtävät',
    active: 'Käynnissä olevat projektit',
    milestone: 'Välitavoite: {name}',
    project_end: 'Projekti päättyy: {name}',
    task_done: 'Tehtävä valmis: {name}',
    milestone_done: 'Välitavoite saavutettu: {name}',
    assigned: 'Sait tehtävän: {name}',
    taskDue: 'Tehtävän määräpäivä lähestyy: {name}',
    taskLate: 'Tehtävä on myöhässä: {name}',
    milestoneDue: 'Välitavoite lähestyy: {name}',
    milestoneLate: 'Välitavoite on myöhässä: {name}',
    added: 'Sinut lisättiin projektiin: {name}',
    kindAssigned: 'Sinulle annetut tehtävät',
    kindTaskDue: 'Tehtäviesi määräpäivät',
    kindMilestone: 'Projektiesi välitavoitteet',
    kindAdded: 'Projektit, joihin sinut lisätään',
  },
  en: {
    overdue: 'Overdue',
    dueToday: 'Due today',
    ownTasks: 'Own open tasks',
    active: 'Active projects',
    milestone: 'Milestone: {name}',
    project_end: 'Project ends: {name}',
    task_done: 'Task done: {name}',
    milestone_done: 'Milestone reached: {name}',
    assigned: 'You got a task: {name}',
    taskDue: 'Task due soon: {name}',
    taskLate: 'Task is late: {name}',
    milestoneDue: 'Milestone coming up: {name}',
    milestoneLate: 'Milestone is late: {name}',
    added: 'You were added to a project: {name}',
    kindAssigned: 'Tasks given to you',
    kindTaskDue: 'Due dates of your tasks',
    kindMilestone: 'Milestones of your projects',
    kindAdded: 'Projects you are added to',
  },
};

type Tone = 'neutral' | 'good' | 'warning' | 'danger';

export interface SummaryItem {
  id: string;
  label: string;
  value: number;
  tone: Tone;
  url: string;
}

export interface FeedItem {
  id: string;
  kind: 'agenda' | 'activity';
  time: string;
  allDay: boolean;
  title: string;
  detail: string;
  tone: Tone;
  url: string;
  /** The person's own task, or a milestone or an end of a project that they are responsible for. */
  mine: boolean;
}

export interface NotificationItem {
  id: string;
  kind: string;
  severity: 'info' | 'warning' | 'danger';
  title: string;
  detail: string;
  time: string;
  url: string;
}

type TimedItem = { at: Date; item: FeedItem };

export class SuiteItems {
  private readonly ctx: AppContext;
  private readonly tasks: TaskService;

  constructor(ctx: AppContext, tasks: TaskService) {
    this.ctx = ctx;
    this.tasks = tasks;
  }

  /** The language of the texts is the one of the request, which is in `viewer`. */
  async summary(viewer: SessionUser): Promise<SummaryItem[]> {
    const t = TEXT[viewer.locale];
    const today = this.ctx.today();
    const open = await this.tasks.open(viewer, '0001-01-01', today);
    const overdue = open.filter((i) => i.dueDate < today).length;
    const dueToday = open.length - overdue;
    const values: unknown[] = [];
    const active = await this.ctx.db.query<{ n: number }>(`SELECT count(*) AS n FROM projects p WHERE p.status = 'active' AND p.archived_at IS NULL AND ${visibleProjects(viewer, values)}`, values);
    return [
      { id: 'overdue', label: t.overdue, value: overdue, tone: overdue > 0 ? 'danger' : 'neutral', url: this.url('/deadlines') },
      { id: 'due_today', label: t.dueToday, value: dueToday, tone: dueToday > 0 ? 'warning' : 'neutral', url: this.url('/deadlines') },
      { id: 'own_tasks', label: t.ownTasks, value: (await this.tasks.mine(viewer)).length, tone: 'neutral', url: this.url('/') },
      { id: 'active_projects', label: t.active, value: active.rows[0]!.n, tone: 'neutral', url: this.url('/projects?status=active') },
    ];
  }

  /** What waits, on its day. With `all`, everything that the pages of the application count for the person. */
  async agenda(viewer: SessionUser, from: string, to: string, timeZone: string, all: boolean): Promise<FeedItem[]> {
    return this.nearest(await this.days(viewer, from, to, timeZone, all), MAX_AGENDA);
  }

  /** Everything on a day, and what others finished on it in the projects that the person takes part in. */
  async feed(viewer: SessionUser, date: string, timeZone: string): Promise<FeedItem[]> {
    const t = TEXT[viewer.locale];
    const values: unknown[] = [viewer.userId, startOfDay(date, timeZone), startOfDay(addDays(date, 1), timeZone), this.ctx.now(), MAX_FEED];
    const { rows } = await this.ctx.db.query<{ kind: 'task_done' | 'milestone_done'; id: number; title: string; at: Date; projectId: number; projectName: string; mine: boolean }>(
      `SELECT d.kind, d.id, d.title, d.done_at AS at, p.id AS "projectId", p.name AS "projectName", d.mine
         FROM (SELECT 'task_done' AS kind, t.id, t.title, t.done_at, t.done_by, t.project_id, COALESCE(m.user_id = $1, false) AS mine
                 FROM tasks t LEFT JOIN members m ON m.id = t.assignee_id WHERE t.done_at >= $2 AND t.done_at < $3 AND t.done_at <= $4
               UNION ALL
               SELECT 'milestone_done', s.id, s.name, s.done_at, s.done_by, s.project_id, COALESCE(o.owner_id = $1, false)
                 FROM milestones s JOIN projects o ON o.id = s.project_id WHERE s.done_at >= $2 AND s.done_at < $3 AND s.done_at <= $4) d
         JOIN projects p ON p.id = d.project_id AND p.archived_at IS NULL
        WHERE d.done_by IS DISTINCT FROM $1 AND (p.owner_id = $1 OR EXISTS (SELECT 1 FROM members me WHERE me.project_id = p.id AND me.user_id = $1))
        ORDER BY d.done_at DESC, d.id LIMIT $5`,
      values,
    );
    const done = rows.map(({ kind, id, title, at, projectId, projectName, mine }) => ({
      at,
      item: {
        id: `${kind}:${id}`,
        kind: 'activity' as const,
        time: rfc3339(at, timeZone),
        allDay: false,
        title: fill(t[kind], title),
        detail: projectName,
        tone: 'good' as const,
        url: this.url(`/projects/${projectId}`),
        mine,
      },
    }));
    return this.nearest([...(await this.days(viewer, date, date, timeZone, true)), ...done], MAX_FEED);
  }

  private async days(viewer: SessionUser, from: string, to: string, timeZone: string, all: boolean): Promise<TimedItem[]> {
    const t = TEXT[viewer.locale];
    const today = this.ctx.today();
    return (await this.tasks.open(viewer, from, to, !all)).map((i) => {
      const at = startOfDay(i.dueDate, timeZone);
      const names = i.kind === 'project_end' ? [i.personName] : [i.projectName, i.personName];
      return {
        at,
        item: {
          id: `${i.kind}:${i.id}`,
          kind: 'agenda',
          time: rfc3339(at, timeZone),
          allDay: true,
          title: i.kind === 'task' ? limit(i.title) : fill(t[i.kind], i.title),
          detail: limit(names.filter(Boolean).join(', '), 200),
          tone: i.dueDate < today ? 'danger' : i.dueDate === today ? 'warning' : 'neutral',
          url: this.url(`/projects/${i.projectId}`),
          mine: i.mine,
        },
      };
    });
  }

  /** In the order of time. When there are too many: what is late, then the person's own, then the nearest to today. */
  private nearest(items: TimedItem[], max: number): FeedItem[] {
    const now = this.ctx.now().getTime();
    const rank = ({ item }: TimedItem) => (item.tone === 'warning' || item.tone === 'danger' ? 0 : item.mine ? 1 : 2);
    const distance = ({ at }: TimedItem) => Math.abs(at.getTime() - now);
    return items
      .sort((a, b) => rank(a) - rank(b) || distance(a) - distance(b) || a.item.id.localeCompare(b.item.id))
      .slice(0, max)
      .sort((a, b) => a.at.getTime() - b.at.getTime() || Number(b.item.allDay) - Number(a.item.allDay) || a.item.id.localeCompare(b.item.id))
      .map((i) => i.item);
  }

  kinds(viewer: SessionUser): { id: string; label: string }[] {
    const t = TEXT[viewer.locale];
    return [
      { id: 'task_assigned', label: t.kindAssigned },
      { id: 'task_due', label: t.kindTaskDue },
      // Only a manager or an administrator owns projects.
      ...(hasRole(viewer.role, 'manager') ? [{ id: 'milestone_due', label: t.kindMilestone }] : []),
      { id: 'member_added', label: t.kindAdded },
    ];
  }

  /** Newest first. What has been done, moved or given to someone else goes away, and a deadline that passes is news once more. */
  async notifications(viewer: SessionUser, since: Date): Promise<NotificationItem[]> {
    const t = TEXT[viewer.locale];
    const zone = this.ctx.config.timeZone;
    const now = this.ctx.now();
    const today = this.ctx.today();
    type Found = Omit<NotificationItem, 'time' | 'url' | 'detail' | 'title'> & { at: Date; text: string; name: string; projectId: number; projectName: string };
    const found: Found[] = [];
    const onGoing = "p.archived_at IS NULL AND p.status IN ('planned', 'active')";
    const query = async <R extends object>(sql: string, values: unknown[]) => (await this.ctx.db.query<R & { id: number; projectId: number; projectName: string }>(sql, values)).rows;

    for (const { at, name, ...a } of await query<{ at: Date; name: string }>(
      `SELECT t.id, t.title AS name, t.assigned_at AS at, p.id AS "projectId", p.name AS "projectName"
         FROM tasks t JOIN members m ON m.id = t.assignee_id JOIN projects p ON p.id = t.project_id
        WHERE m.user_id = $1 AND t.status <> 'done' AND t.assigned_by IS DISTINCT FROM $1 AND t.assigned_at BETWEEN $2 AND $3 AND ${onGoing}
        ORDER BY t.assigned_at DESC LIMIT $4`,
      [viewer.userId, since, now, MAX_NOTIFICATIONS],
    )) {
      found.push({ ...a, id: `task_assigned:${a.id}`, kind: 'task_assigned', severity: 'info', at, text: t.assigned, name });
    }
    for (const { at, ...a } of await query<{ at: Date }>(
      `SELECT m.id, m.created_at AS at, p.id AS "projectId", p.name AS "projectName" FROM members m JOIN projects p ON p.id = m.project_id
        WHERE m.user_id = $1 AND m.added_by IS NOT NULL AND m.added_by <> $1 AND m.created_at BETWEEN $2 AND $3 AND ${onGoing}
        ORDER BY m.created_at DESC LIMIT $4`,
      [viewer.userId, since, now, MAX_NOTIFICATIONS],
    )) {
      found.push({ ...a, id: `member_added:${a.id}`, kind: 'member_added', severity: 'info', at, text: t.added, name: a.projectName });
    }
    for (const { kind, name, dueDate, known, ...a } of await query<{ kind: 'task' | 'milestone'; name: string; dueDate: string; known: Date }>(
      `SELECT i.kind, i.id, i.title AS name, i.due_date AS "dueDate", COALESCE(t.assigned_at, s.created_at, p.created_at) AS known, p.id AS "projectId", p.name AS "projectName"
         FROM open_items i JOIN projects p ON p.id = i.project_id
         LEFT JOIN tasks t ON i.kind = 'task' AND t.id = i.id LEFT JOIN milestones s ON i.kind = 'milestone' AND s.id = i.id
        WHERE i.person_id = $1 AND i.kind <> 'project_end' AND i.due_date <= CASE WHEN i.kind = 'task' THEN $2::date ELSE $3::date END`,
      [viewer.userId, addDays(today, TASK_DAYS), addDays(today, MILESTONE_DAYS)],
    )) {
      const late = dueDate < today;
      const own = kind === 'task';
      const due = startOfDay(addDays(dueDate, late ? 1 : own ? -TASK_DAYS : -MILESTONE_DAYS), zone);
      // Something that was given later than that is news from the moment it was given.
      const at = known > due ? known : due;
      if (at < since || at > now) continue;
      found.push({
        ...a,
        id: `${kind}_due:${a.id}`,
        kind: `${kind}_due`,
        severity: late ? 'danger' : 'warning',
        at,
        text: own ? (late ? t.taskLate : t.taskDue) : late ? t.milestoneLate : t.milestoneDue,
        name,
        projectName: `${a.projectName}, ${formatDate(dueDate, viewer.locale)}`,
      });
    }
    return found
      .sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))
      .slice(0, MAX_NOTIFICATIONS)
      .map((f) => ({
        id: f.id,
        kind: f.kind,
        severity: f.severity,
        title: fill(f.text, f.name),
        detail: f.kind === 'member_added' ? '' : limit(f.projectName, 200),
        time: rfc3339(f.at, zone),
        url: this.url(`/projects/${f.projectId}`),
      }));
  }

  private url(path: string): string {
    return `${this.ctx.config.publicUrl}${path}`;
  }
}

const limit = (text: string, max = 160) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
/** A function as the replacement, because `$&` in a name would mean something else. */
const fill = (text: string, name: string) => limit(text.replace('{name}', () => name));

const FORMATS: Record<Lang, Intl.DateTimeFormat> = {
  fi: new Intl.DateTimeFormat('fi-FI', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }),
  en: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
};
const formatDate = (date: string, lang: Lang) => FORMATS[lang].format(new Date(`${date}T00:00:00Z`));
