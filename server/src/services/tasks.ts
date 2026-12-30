import { audit } from '../audit.ts';
import { violatedConstraint, type Queryable } from '../db/database.ts';
import { conflict, forbidden, notFound } from '../errors.ts';
import type { AppContext } from '../http.ts';
import { manages, movesTask, visibleProjects, type Viewer } from '../policy.ts';
import type { CreateTask, UpdateTask } from '../validation.ts';
import { changed, checkRoom, invalidField, type ProjectService } from './projects.ts';

export type TaskStatus = 'todo' | 'doing' | 'done';

interface TaskRecord {
  id: number;
  projectId: number;
  parentId: number | null;
  title: string;
  description: string;
  status: TaskStatus;
  assigneeId: number | null;
  milestoneId: number | null;
  dueDate: string | null;
  estimatedHours: number | null;
  version: number;
}
const COLUMN = {
  title: 'title',
  description: 'description',
  status: 'status',
  assigneeId: 'assignee_id',
  milestoneId: 'milestone_id',
  dueDate: 'due_date',
  estimatedHours: 'estimated_hours',
} as const;
type Field = keyof typeof COLUMN;
const FIELDS = Object.keys(COLUMN) as Field[];

export interface MyTask {
  id: number;
  title: string;
  status: TaskStatus;
  dueDate: string | null;
  projectId: number;
  projectName: string;
  version: number;
}

/** Something with a date that still waits, as the page of deadlines shows it. */
export interface OpenItem {
  kind: 'task' | 'milestone' | 'project_end';
  id: number;
  title: string;
  dueDate: string;
  projectId: number;
  projectName: string;
  /** The assignee of a task, and the owner of the project for the rest. */
  personName: string | null;
  mine: boolean;
}

export class TaskService {
  private readonly ctx: AppContext;
  private readonly projects: ProjectService;

  constructor(ctx: AppContext, projects: ProjectService) {
    this.ctx = ctx;
    this.projects = projects;
  }

  /** The viewer's own open tasks in the projects that are going on, those that are due first at the top. */
  async mine(viewer: Viewer): Promise<MyTask[]> {
    const { rows } = await this.ctx.db.query<MyTask>(
      `SELECT t.id, t.title, t.status, t.due_date AS "dueDate", p.id AS "projectId", p.name AS "projectName", t.version
         FROM tasks t JOIN members m ON m.id = t.assignee_id AND m.user_id = $1 JOIN projects p ON p.id = t.project_id
        WHERE t.status <> 'done' AND p.archived_at IS NULL AND p.status IN ('planned', 'active')
        ORDER BY t.due_date NULLS LAST, t.id LIMIT 200`,
      [viewer.userId],
    );
    return rows;
  }

  /**
   * What waits in a period in the projects that the viewer may open, those that are due first at the top. With `own`, only
   * their own tasks, and the milestones and ends of the projects that they take part in.
   */
  async open(viewer: Viewer, from: string, to: string, own = false): Promise<OpenItem[]> {
    const values: unknown[] = [viewer.userId, from, to];
    const visible = visibleProjects(viewer, values);
    const takesPart = '(p.owner_id = $1 OR EXISTS (SELECT 1 FROM members me WHERE me.project_id = p.id AND me.user_id = $1))';
    const { rows } = await this.ctx.db.query<OpenItem>(
      `SELECT i.kind, i.id, i.title, i.due_date AS "dueDate", p.id AS "projectId", p.name AS "projectName",
              CASE WHEN i.kind = 'task' THEN COALESCE(tu.name, tm.name) ELSE o.name END AS "personName",
              COALESCE(i.person_id = $1, false) AS mine
         FROM open_items i JOIN projects p ON p.id = i.project_id LEFT JOIN users o ON o.id = p.owner_id
         LEFT JOIN tasks t ON i.kind = 'task' AND t.id = i.id LEFT JOIN members tm ON tm.id = t.assignee_id LEFT JOIN users tu ON tu.id = tm.user_id
        WHERE i.due_date BETWEEN $2 AND $3 AND ${visible} ${own ? `AND CASE WHEN i.kind = 'task' THEN i.person_id = $1 ELSE ${takesPart} END` : ''}
        ORDER BY i.due_date, p.id, i.kind, i.id`,
      values,
    );
    return rows;
  }

  async create(viewer: Viewer, projectId: number, body: CreateTask): Promise<number> {
    const now = this.ctx.now();
    return this.write(async (tx) => {
      await this.projects.openToManage(tx, viewer, projectId);
      await checkRoom(tx, 'tasks', projectId);
      if (body.parentId !== null) {
        const { rows } = await tx.query('SELECT 1 FROM tasks WHERE id = $1 AND project_id = $2 AND parent_id IS NULL', [body.parentId, projectId]);
        if (rows.length === 0) throw invalidField('parentId', 'invalid');
      }
      const status = body.status ?? 'todo';
      const { rows } = await tx.query<{ id: number }>(
        `INSERT INTO tasks (project_id, parent_id, position, title, description, status, assignee_id, milestone_id, due_date, estimated_hours,
                            assigned_at, assigned_by, done_at, done_by, created_at, updated_at)
         VALUES ($1, $2, (SELECT COALESCE(max(position), 0) + 1 FROM tasks WHERE project_id = $1), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14) RETURNING id`,
        [
          projectId,
          body.parentId,
          body.title,
          body.description ?? '',
          status,
          body.assigneeId ?? null,
          body.milestoneId ?? null,
          body.dueDate ?? null,
          body.estimatedHours ?? null,
          body.assigneeId ? now : null,
          body.assigneeId ? viewer.userId : null,
          status === 'done' ? now : null,
          status === 'done' ? viewer.userId : null,
          now,
        ],
      );
      await audit(tx, now, { actorId: viewer.userId, action: 'task.create', entity: 'task', entityId: rows[0]!.id, projectId });
      return rows[0]!.id;
    });
  }

  /** Changes the given fields. The person whose task it is may change only its state. */
  async update(viewer: Viewer, id: number, body: UpdateTask): Promise<void> {
    const now = this.ctx.now();
    await this.write(async (tx) => {
      const { projectId } = await this.find(tx, id);
      const { project, relation } = await this.projects.open(tx, viewer, projectId);
      // Read again: the project is locked now, and with it its tasks.
      const task = await this.find(tx, id);
      const given = FIELDS.filter((f) => body[f] !== undefined);
      const allowed = manages(relation) || (movesTask(relation, project, task.assigneeId) && given.every((f) => f === 'status'));
      if (!allowed) throw forbidden();
      if (task.version !== body.version) throw changed();
      const fields = given.filter((f) => body[f] !== task[f]);
      if (fields.length === 0) return;
      const values: unknown[] = [id, now];
      const set = (column: string, value: unknown) => `${column} = $${values.push(value)}`;
      const changes = fields.map((f) => set(COLUMN[f], body[f]));
      if (fields.includes('status')) {
        const done = body.status === 'done';
        changes.push(set('done_at', done ? now : null), set('done_by', done ? viewer.userId : null));
      }
      if (fields.includes('assigneeId')) {
        changes.push(set('assigned_at', body.assigneeId ? now : null), set('assigned_by', body.assigneeId ? viewer.userId : null));
      }
      await tx.query(`UPDATE tasks SET ${changes.join(', ')}, version = version + 1, updated_at = $2 WHERE id = $1`, values);
      await audit(tx, now, {
        actorId: viewer.userId,
        action: 'task.update',
        entity: 'task',
        entityId: id,
        projectId,
        fields,
        detail: fields.includes('status') ? body.status! : '',
      });
    });
  }

  /** Puts the task before another one of the same level, or last. */
  async move(viewer: Viewer, id: number, before: number | null): Promise<void> {
    const now = this.ctx.now();
    await this.write(async (tx) => {
      const { projectId } = await this.find(tx, id);
      await this.projects.openToManage(tx, viewer, projectId);
      const { rows } = await tx.query<{ id: number; parentId: number | null }>('SELECT id, parent_id AS "parentId" FROM tasks WHERE project_id = $1 ORDER BY position, id', [projectId]);
      const task = rows.find((t) => t.id === id);
      if (!task) throw notFound('Task');
      const target = before === null ? null : rows.find((t) => t.id === before && t.parentId === task.parentId && t.id !== id);
      if (target === undefined) throw invalidField('before', 'invalid');
      const others = rows.filter((t) => t.id !== id);
      others.splice(target ? others.indexOf(target) : others.length, 0, task);
      await tx.query('UPDATE tasks t SET position = o.n FROM unnest($1::bigint[]) WITH ORDINALITY AS o (id, n) WHERE t.id = o.id AND t.position <> o.n', [others.map((t) => t.id)]);
      await audit(tx, now, { actorId: viewer.userId, action: 'task.move', entity: 'task', entityId: id, projectId });
    });
  }

  /** Deletes a task with its subtasks. */
  async remove(viewer: Viewer, id: number): Promise<void> {
    await this.write(async (tx) => {
      const { projectId } = await this.find(tx, id);
      await this.projects.openToManage(tx, viewer, projectId);
      const { rowCount } = await tx.query('DELETE FROM tasks WHERE id = $1', [id]);
      if (!rowCount) throw notFound('Task');
      await audit(tx, this.ctx.now(), { actorId: viewer.userId, action: 'task.delete', entity: 'task', entityId: id, projectId });
    });
  }

  /** The task that was sent to another app is done there. It becomes done here once, unless it already is. */
  async finishFromApp(tx: Queryable, id: number, doneAt: Date): Promise<boolean> {
    const task = await this.find(tx, id);
    if (task.status === 'done') return false;
    await tx.query("UPDATE tasks SET status = 'done', done_at = $2, done_by = NULL, version = version + 1, updated_at = $3 WHERE id = $1", [id, doneAt, this.ctx.now()]);
    await audit(tx, this.ctx.now(), { actorId: null, action: 'task.update', entity: 'task', entityId: id, projectId: task.projectId, fields: ['status'], detail: 'done' });
    return true;
  }

  private async find(tx: Queryable, id: number): Promise<TaskRecord> {
    const { rows } = await tx.query<TaskRecord>(
      `SELECT id, project_id AS "projectId", parent_id AS "parentId", title, description, status, assignee_id AS "assigneeId", milestone_id AS "milestoneId",
              due_date AS "dueDate", estimated_hours AS "estimatedHours", version FROM tasks WHERE id = $1`,
      [id],
    );
    if (!rows[0]) throw notFound('Task');
    return rows[0];
  }

  private async write<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    try {
      return await this.ctx.db.transaction(fn);
    } catch (err) {
      switch (violatedConstraint(err)) {
        case 'tasks_assignee_fk':
          throw invalidField('assigneeId', 'invalid');
        case 'tasks_milestone_fk':
          throw invalidField('milestoneId', 'invalid');
        case 'tasks_parent_fk':
          throw conflict('The task that this belongs to is gone', 'changed');
        default:
          throw err;
      }
    }
  }
}
