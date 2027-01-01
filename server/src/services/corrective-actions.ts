// Tasks from the corrective actions of a security review: reads the file that Security Audit Toolkit saves (the format is
// in docs/corrective-actions.md) and makes a task of each action that the person chose. The file comes from a person's own
// device and may have been changed on the way, so nothing in it is trusted.
import { z } from 'zod';
import { audit } from '../audit.ts';
import { HttpError } from '../errors.ts';
import type { AppContext } from '../http.ts';
import { visibleProjects, type Viewer } from '../policy.ts';
import { isHttpUrl } from '../urls.ts';
import { date, MAX_IMPORT_TASKS, type ImportActions } from '../validation.ts';
import { checkRoom, invalidField, type ProjectService } from './projects.ts';

const FILE_FORMAT = 'business-suite/corrective-actions';
/** The newest version of the file that this app reads. */
const FILE_VERSION = 1;
const SOURCE_APP = 'security-audit-toolkit';
/** The largest file. */
export const MAX_FILE_BYTES = 1024 * 1024;
/** Body limit of the import: the file, and the edited texts of every task. */
export const IMPORT_BODY_LIMIT = 6 * 1024 * 1024;

/** One line of text, where line breaks and tabs are read as spaces. */
const title = z
  .string()
  .transform((s) => s.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1).max(300).regex(/^\P{Cc}*$/u));
const nullable = <T extends z.ZodType>(schema: T) => schema.nullish().transform((v) => v ?? null);

const fileSchema = z.object({
  exportedAt: z.iso.datetime({ offset: true }),
  actions: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9_.:-]{1,50}$/),
        title,
        instructions: z
          .string()
          .transform((s) => s.replace(/\r\n?/g, '\n').replaceAll('\t', ' ').trim())
          .pipe(z.string().max(8000).regex(/^[\P{Cc}\n]*$/u)),
        dueOn: nullable(date),
        severity: z.enum(['critical', 'high', 'medium', 'low']),
        risk: z.object({ number: z.int().positive(), title }),
        // The parser of addresses would quietly leave out a line break, for example.
        url: nullable(z.string().refine((s) => isHttpUrl(s) && !/[\s\p{Cc}]/u.test(s))),
      }),
    )
    .min(1)
    .max(MAX_IMPORT_TASKS)
    .refine((actions) => new Set(actions.map((a) => a.id)).size === actions.length),
});
type ActionFile = z.output<typeof fileSchema>;
type Action = ActionFile['actions'][number];

/** What is wrong, as a code that the pages have a text for. */
function problemOf(issue: z.core.$ZodIssue): string {
  const [top, index, field] = issue.path;
  if (top !== 'actions') return 'exportedAt';
  if (typeof index === 'number') return typeof field === 'string' ? field : 'action';
  if (issue.code === 'too_small') return 'none';
  if (issue.code === 'too_big') return 'too_many';
  return issue.code === 'custom' ? 'twice' : 'actions';
}

/**
 * Checks the whole file. Unknown fields are ignored, as a later version 1 may add some. Throws 400 with `not_action_file`
 * (another kind of file), `newer_action_file` or `invalid_action_file`, which tells the first thing that is wrong and, in
 * the path, in which action it is.
 */
export function parseActionFile(file: unknown): ActionFile {
  const head = (typeof file === 'object' && file !== null ? file : {}) as Record<string, unknown>;
  if (head.format !== FILE_FORMAT || head.source !== SOURCE_APP) throw new HttpError(400, 'Not a file of corrective actions', 'not_action_file');
  const damaged = (path: string, message: string) => new HttpError(400, 'The file of corrective actions is not valid', 'invalid_action_file', { issues: [{ path, message }] });
  if (typeof head.version !== 'number' || !Number.isInteger(head.version) || head.version < 1) throw damaged('version', 'version');
  if (head.version > FILE_VERSION) throw new HttpError(400, 'The file comes from a newer version', 'newer_action_file');
  const parsed = fileSchema.safeParse(file);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw damaged(issue.path.slice(0, 2).join('.'), problemOf(issue));
  }
  return parsed.data;
}

/** The id that the task keeps: the same action in a newer file has the same one. */
const refOf = (id: string) => `action:${id}`;
/** The risk as Security Audit Toolkit shows it. It needs no translation. */
const riskText = ({ risk }: Action) => `R-${risk.number} ${risk.title}`;

export class CorrectiveActions {
  private readonly ctx: AppContext;
  private readonly projects: ProjectService;

  constructor(ctx: AppContext, projects: ProjectService) {
    this.ctx = ctx;
    this.projects = projects;
  }

  /**
   * The actions of the file, and the project where each one is a task already. `imported.project` is null when the viewer
   * may not open that project. Changes nothing.
   */
  async preview(viewer: Viewer, raw: unknown) {
    const file = parseActionFile(raw);
    const values: unknown[] = [SOURCE_APP, file.actions.map((a) => refOf(a.id))];
    const { rows } = await this.ctx.db.query<{ ref: string; id: number; name: string; visible: boolean }>(
      `SELECT t.source_ref AS ref, p.id, p.name, ${visibleProjects(viewer, values)} AS visible
         FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.source_app = $1 AND t.source_ref = ANY ($2::text[])`,
      values,
    );
    const imported = new Map(rows.map((r) => [r.ref, { project: r.visible ? { id: r.id, name: r.name } : null }]));
    return {
      exportedAt: new Date(file.exportedAt).toISOString(),
      actions: file.actions.map((a) => ({ ...a, risk: riskText(a), imported: imported.get(refOf(a.id)) ?? null })),
    };
  }

  /**
   * Makes a task of each chosen action, all or none: in a new planned project that the viewer owns, or in a project that
   * they manage. The texts are as the person left them, and the risk and its address are always those of the file.
   */
  async import(viewer: Viewer, body: ImportActions): Promise<number> {
    const actions = new Map(parseActionFile(body.file).actions.map((a) => [a.id, a]));
    const chosen = body.tasks.map((task) => ({ task, action: actions.get(task.id) }));
    if (new Set(body.tasks.map((x) => x.id)).size !== chosen.length || chosen.some((c) => !c.action)) throw invalidField('tasks', 'invalid');
    const now = this.ctx.now();
    return this.projects.write(async (tx) => {
      let projectId = body.projectId;
      if (projectId === null) projectId = await this.projects.insert(tx, viewer, { name: body.name }, SOURCE_APP);
      else {
        await this.projects.openToManage(tx, viewer, projectId);
        await checkRoom(tx, 'tasks', projectId, chosen.length);
        await audit(tx, now, { actorId: viewer.userId, action: 'task.import', entity: 'project', entityId: projectId, detail: SOURCE_APP });
      }
      for (const { task, action } of chosen) {
        await tx.query(
          `INSERT INTO tasks (project_id, position, title, description, due_date, source_app, source_ref, source_title, source_url, created_at, updated_at)
           VALUES ($1, (SELECT COALESCE(max(position), 0) + 1 FROM tasks WHERE project_id = $1), $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
          [projectId, task.title, task.description, task.dueDate, SOURCE_APP, refOf(task.id), riskText(action!), action!.url, now],
        );
      }
      return projectId;
    });
  }
}
