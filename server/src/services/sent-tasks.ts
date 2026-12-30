// Tasks of a project as tasks in other apps of Business Suite, such as Business Checklists: where they can go, sending them and
// following how they are doing there. The rules are those of "Task endpoints" in the integration contract.
import { z } from 'zod';
import { audit } from '../audit.ts';
import { APP_ID } from '../config.ts';
import { notFound } from '../errors.ts';
import type { AppContext } from '../http.ts';
import type { Viewer } from '../policy.ts';
import { appName, nameOfAddress } from '../suite/apps.ts';
import type { SuiteCalls } from '../suite/calls.ts';
import { isHttpUrl } from '../urls.ts';
import type { Caller, State } from './connections.ts';
import type { ProjectService } from './projects.ts';
import type { TaskService } from './tasks.ts';

const ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const STATUS_BATCH = 50;
/** Each task is asked about at most once in this time. */
const STATUS_INTERVAL_MS = 60_000;
const MAX_TARGETS = 100;

const targetsAnswer = z.object({ contract: z.literal(1), app: z.string().regex(/^[a-z0-9-]{1,40}$/), name: z.string().max(100).catch(''), targets: z.array(z.unknown()).max(1000) });
const target = z.object({ id: z.string().regex(ID), title: z.string().trim().min(1).max(300), detail: z.string().trim().max(500).catch('') });
const taskAnswer = (app: string) =>
  z.object({ contract: z.literal(1), app: z.literal(app), task: z.object({ id: z.string().regex(ID), url: z.string().refine((s) => isHttpUrl(s)).catch('') }) });
const statusAnswer = (app: string) => z.object({ contract: z.literal(1), app: z.literal(app), tasks: z.array(z.unknown()).max(1000) });
const statusRow = z.object({ id: z.string().regex(ID), status: z.enum(['open', 'done', 'cancelled']), doneAt: z.iso.datetime({ offset: true }).nullable().catch(null) });

export interface TaskTargets {
  /** Null when the app did not tell its id, and nothing can be sent to it. */
  app: string | null;
  name: string;
  state: State;
  items: z.output<typeof target>[];
}
/** `not_found`: the target is gone in that app, or the app is not one of those in the settings. */
export type SendState = State | 'not_found';

const shorten = (text: string, max: number) => {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
};

export class SentTasks {
  private readonly ctx: AppContext;
  private readonly calls: SuiteCalls;
  private readonly projects: ProjectService;
  private readonly tasks: TaskService;
  /** Which address answered as which app. */
  private readonly addresses = new Map<string, string>();

  constructor(ctx: AppContext, calls: SuiteCalls, projects: ProjectService, tasks: TaskService) {
    this.ctx = ctx;
    this.calls = calls;
    this.projects = projects;
    this.tasks = tasks;
  }

  /** Asks every app, in parallel, where the person can send a task. One that fails hides nothing else. */
  targets(caller: Caller): Promise<TaskTargets[]> {
    return Promise.all(
      this.ctx.config.apps.tasks.map(async (address): Promise<TaskTargets> => {
        const none = { app: null, name: nameOfAddress(address, caller.lang), items: [] };
        if (caller.accessToken === null) return { ...none, state: 'sign_in' };
        const res = await this.calls.call(`${address}/api/suite/tasks/targets`, { method: 'GET', accessToken: caller.accessToken, lang: caller.lang }, caller.log);
        if (res.state !== 'ok') return { ...none, state: res.state };
        const parsed = targetsAnswer.safeParse(res.body);
        // The first address that answers as an app is that app. Another one does not get its tasks.
        const known = parsed.success ? this.addresses.get(parsed.data.app) : undefined;
        if (!parsed.success || (known !== undefined && known !== address)) {
          caller.log?.warn({ url: address }, 'an app of Business Suite sent task targets that cannot be used');
          return { ...none, state: 'unavailable' };
        }
        const { app, name, targets } = parsed.data;
        this.addresses.set(app, address);
        return { app, name: appName(app, caller.lang, name), state: 'ok', items: targets.flatMap((t) => target.safeParse(t).data ?? []).slice(0, MAX_TARGETS) };
      }),
    );
  }

  /** Sends the tasks one by one. The key makes sending again give the task that was made the first time. */
  async send(viewer: Viewer, caller: Caller, projectId: number, to: { app: string; target: string; taskIds: number[] }): Promise<{ id: number; state: SendState }[]> {
    const project = await this.projects.openToManage(this.ctx.db, viewer, projectId);
    const { rows } = await this.ctx.db.query<{ id: number; title: string; description: string; dueDate: string | null; email: string }>(
      `SELECT t.id, t.title, t.description, t.due_date AS "dueDate", COALESCE(u.email, m.email, '') AS email
         FROM tasks t LEFT JOIN members m ON m.id = t.assignee_id LEFT JOIN users u ON u.id = m.user_id
        WHERE t.project_id = $1 AND t.id = ANY($2) ORDER BY t.position, t.id`,
      [projectId, to.taskIds],
    );
    if (rows.length !== new Set(to.taskIds).size) throw notFound('Task');
    if (caller.accessToken !== null && !this.addresses.has(to.app)) await this.targets(caller);
    const address = this.addresses.get(to.app);
    const results: { id: number; state: SendState }[] = [];
    for (const task of rows) {
      let state: SendState = caller.accessToken === null ? 'sign_in' : address ? 'ok' : 'not_found';
      if (state === 'ok') state = await this.sendOne(viewer, { ...caller, accessToken: caller.accessToken! }, address!, to, project, task);
      results.push({ id: task.id, state });
      // The rest would fail in the same way.
      if (state === 'sign_in' || state === 'unavailable') break;
    }
    return results;
  }

  private async sendOne(
    viewer: Viewer,
    caller: Caller & { accessToken: string },
    address: string,
    to: { app: string; target: string },
    project: { id: number; name: string },
    task: { id: number; title: string; description: string; dueDate: string | null; email: string },
  ): Promise<SendState> {
    const title = shorten(task.title, 160);
    const res = await this.calls.call(
      `${address}/api/suite/tasks`,
      {
        method: 'POST',
        accessToken: caller.accessToken,
        lang: caller.lang,
        headers: { 'Idempotency-Key': `${APP_ID}:task:${task.id}:${to.app}` },
        body: {
          target: to.target,
          title,
          detail: shorten([title === task.title ? '' : task.title, task.description].filter(Boolean).join('\n\n'), 2000),
          due: task.dueDate,
          assignee: task.email || null,
          source: { app: APP_ID, title: project.name, url: `${this.ctx.config.publicUrl}/projects/${project.id}` },
        },
      },
      caller.log,
    );
    // The app has answered with its targets, so 404 means that this one is gone.
    if (res.status === 404) return 'not_found';
    if (res.state !== 'ok') return res.state;
    const sent = taskAnswer(to.app).safeParse(res.body);
    if (!sent.success) {
      caller.log?.warn({ url: address }, 'an app of Business Suite sent a task answer of the wrong shape');
      return 'unavailable';
    }
    const now = this.ctx.now();
    await this.ctx.db.transaction(async (tx) => {
      const { rowCount } = await tx.query('SELECT 1 FROM tasks WHERE id = $1 FOR UPDATE', [task.id]);
      if (!rowCount) return;
      // The same task again keeps what is known of it. A new one there, when the old one is gone, takes its place.
      await tx.query(
        `INSERT INTO sent_tasks AS s (task_id, app, remote_id, url, sent_by, sent_at) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (task_id, app) DO UPDATE SET remote_id = excluded.remote_id, url = excluded.url, sent_by = excluded.sent_by, sent_at = excluded.sent_at,
                                                  status = 'open', checked_at = NULL, done_applied = false
          WHERE s.remote_id <> excluded.remote_id`,
        [task.id, to.app, sent.data.task.id, sent.data.task.url, viewer.userId, now],
      );
      await audit(tx, now, { actorId: viewer.userId, action: 'task.send', entity: 'task', entityId: task.id, projectId: project.id });
    });
    return 'ok';
  }

  /** Asks how the sent tasks of a project are doing, and finishes here those that are done there. Tells whether anything changed. */
  async refresh(viewer: Viewer, caller: Caller, projectId: number): Promise<{ signIn: boolean; changed: boolean }> {
    await this.projects.openToManage(this.ctx.db, viewer, projectId);
    const { rows } = await this.ctx.db.query<{ taskId: number; app: string; remoteId: string; status: string }>(
      `SELECT s.task_id AS "taskId", s.app, s.remote_id AS "remoteId", s.status FROM sent_tasks s JOIN tasks t ON t.id = s.task_id
        WHERE t.project_id = $1 AND s.status = 'open' AND (s.checked_at IS NULL OR s.checked_at <= $2) ORDER BY s.task_id, s.app LIMIT 500`,
      [projectId, new Date(this.ctx.now().getTime() - STATUS_INTERVAL_MS)],
    );
    if (rows.length === 0) return { signIn: false, changed: false };
    const { accessToken } = caller;
    if (accessToken === null) return { signIn: true, changed: false };
    if (rows.some((r) => !this.addresses.has(r.app))) await this.targets(caller);
    let signIn = false;
    let changed = false;
    const ask = async (app: string) => {
      const address = this.addresses.get(app);
      const sent = rows.filter((r) => r.app === app);
      for (let i = 0; address && i < sent.length; i += STATUS_BATCH) {
        const batch = sent.slice(i, i + STATUS_BATCH);
        const query = new URLSearchParams({ ids: batch.map((r) => r.remoteId).join(',') }).toString();
        const res = await this.calls.call(`${address}/api/suite/tasks?${query}`, { method: 'GET', accessToken, lang: caller.lang }, caller.log);
        if (res.state === 'sign_in') signIn = true;
        // Whatever the answer is, each task waits a minute before the next question.
        await this.ctx.db.query('UPDATE sent_tasks SET checked_at = $3 WHERE app = $1 AND task_id = ANY($2)', [app, batch.map((r) => r.taskId), this.ctx.now()]);
        const parsed = statusAnswer(app).safeParse(res.body);
        // A task that is left out is gone there, or not for this person to see. What was known stays.
        for (const found of parsed.success ? parsed.data.tasks.flatMap((t) => statusRow.safeParse(t).data ?? []) : []) {
          const row = batch.find((r) => r.remoteId === found.id);
          if (row && found.status !== row.status && (await this.apply(row, found))) changed = true;
        }
      }
    };
    await Promise.all([...new Set(rows.map((r) => r.app))].map(ask));
    return { signIn, changed };
  }

  private apply(row: { taskId: number; app: string; remoteId: string }, found: z.output<typeof statusRow>): Promise<boolean> {
    return this.ctx.db.transaction(async (tx) => {
      const { rowCount } = await tx.query('UPDATE sent_tasks SET status = $4 WHERE task_id = $1 AND app = $2 AND remote_id = $3 AND status <> $4', [row.taskId, row.app, row.remoteId, found.status]);
      if (!rowCount) return false;
      if (found.status === 'done') {
        const first = await tx.query('UPDATE sent_tasks SET done_applied = true WHERE task_id = $1 AND app = $2 AND NOT done_applied', [row.taskId, row.app]);
        const now = this.ctx.now();
        const doneAt = found.doneAt ? new Date(found.doneAt) : now;
        if (first.rowCount) await this.tasks.finishFromApp(tx, row.taskId, doneAt < now ? doneAt : now);
      }
      return true;
    });
  }
}
