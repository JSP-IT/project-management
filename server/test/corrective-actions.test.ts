import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { make, world, type Person, type World } from './helpers.ts';

// The example file of docs/corrective-actions.md.
const EXAMPLE = readFileSync(new URL('../../docs/examples/security-audit-toolkit-corrective-actions.json', import.meta.url), 'utf8');
interface FileJson {
  [field: string]: unknown;
  actions: Record<string, unknown>[];
}
const example = () => JSON.parse(EXAMPLE) as FileJson;
const ids = example().actions.map((a) => a.id as string);
const RISK_URL = 'https://audit.example.com/o/1/risks/12';
/** The example with something else in its first action. */
const changed = (change: Record<string, unknown>) => {
  const file = example();
  Object.assign(file.actions[0]!, change);
  return file;
};
const choose = (...of: string[]) => of.map((id) => ({ id, title: `Task of ${id.slice(0, 4)}`, description: 'Line 1\nLine 2', dueDate: '2027-03-15' as string | null }));

let w: World;
let boss: Person;
let other: Person;
beforeEach(async () => {
  // Isolated mode: the file needs no other application.
  w = await world({ config: { isolated: true } });
  boss = await w.person('Boss', 'manager');
  other = await w.person('Other', 'manager');
});
const preview = (who: Person, file: unknown = example()) => who.api('POST', '/api/corrective-actions/preview', { file });
const send = (who: Person, body: object) => who.api('POST', '/api/corrective-actions/import', { file: example(), projectId: null, name: 'Follow-up', ...body });
const count = async (table: string) => (await w.db.query<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).rows[0]!.n;

describe('the preview of a file of corrective actions', () => {
  it('shows the actions with the risk, the severity and the due date, and changes nothing', async () => {
    const res = await preview(boss);
    expect(res.status).toBe(200);
    expect(res.body.exportedAt).toBe('2027-01-01T10:00:00.000Z');
    expect(res.body.actions).toHaveLength(3);
    expect(res.body.actions[0]).toEqual({
      id: ids[0],
      title: 'Move the backups to a second location',
      instructions: 'Choose the location and agree on the cost.\nCopy the backups there every night, then repeat the restore test.',
      dueOn: '2027-03-15',
      severity: 'critical',
      risk: 'R-12 The backups are in the same room as the server',
      url: RISK_URL,
      imported: null,
    });
    expect(res.body.actions[2]).toMatchObject({ instructions: '', dueOn: null, severity: 'low', url: null });
    expect([await count('projects'), await count('tasks'), await count('audit_log')]).toEqual([0, 0, 0]);
  });

  it('reads what the format allows: unknown fields, missing ones that can be empty, line breaks and tabs', async () => {
    const file = changed({ title: ' Two\r\nlines\there ', instructions: 'a\r\n\tb', dueOn: undefined, url: undefined, extra: { a: 1 } });
    file.exportedAt = '2027-01-15T08:30:00.1234567+02:00';
    const { body } = await preview(boss, { ...file, extra: true });
    expect(body.exportedAt).toBe('2027-01-15T06:30:00.123Z');
    expect(body.actions[0]).toMatchObject({ title: 'Two lines here', instructions: 'a\n b', dueOn: null, url: null });
    const largest = changed({ id: 'x'.repeat(50), title: 't'.repeat(300), instructions: 'i'.repeat(8000), risk: { number: 1, title: 'r'.repeat(300) }, url: `https://a.example/${'u'.repeat(482)}` });
    expect((await preview(boss, largest)).status).toBe(200);
  });

  const many = (n: number) => ({ ...example(), actions: Array.from({ length: n }, (_, i) => ({ ...example().actions[0], id: `a-${i}` })) });
  const wrong: [string, unknown, string, object?][] = [
    ['nothing', null, 'not_action_file'],
    ['a list', [], 'not_action_file'],
    ['another format', { ...example(), format: 'business-suite/project-references' }, 'not_action_file'],
    ['another source', { ...example(), source: 'another-app' }, 'not_action_file'],
    ['a newer version', { ...example(), version: 2 }, 'newer_action_file'],
    ['no version', { ...example(), version: '1' }, 'invalid_action_file', { path: 'version', message: 'version' }],
    ['no time', { ...example(), exportedAt: '1.1.2027' }, 'invalid_action_file', { path: 'exportedAt', message: 'exportedAt' }],
    ['no list of actions', { ...example(), actions: undefined }, 'invalid_action_file', { path: 'actions', message: 'actions' }],
    ['no actions', { ...example(), actions: [] }, 'invalid_action_file', { path: 'actions', message: 'none' }],
    ['too many actions', many(201), 'invalid_action_file', { path: 'actions', message: 'too_many' }],
    ['the same action twice', { ...example(), actions: [example().actions[0], example().actions[0]] }, 'invalid_action_file', { path: 'actions', message: 'twice' }],
    ['not an action', { ...example(), actions: [example().actions[0], 'text'] }, 'invalid_action_file', { path: 'actions.1', message: 'action' }],
    ...(
      [
        ['id', ''],
        ['id', 'x'.repeat(51)],
        ['id', 'a b'],
        ['title', ' '],
        ['title', 'x'.repeat(301)],
        ['title', 'bell\u0007'],
        ['instructions', null],
        ['instructions', 'x'.repeat(8001)],
        ['instructions', 'nul\u0000'],
        ['dueOn', '2027-02-30'],
        ['dueOn', '2027-02-01T00:00:00Z'],
        ['severity', 'urgent'],
        ['risk', null],
        ['risk', { number: 0, title: 'Risk' }],
        ['risk', { number: 1.5, title: 'Risk' }],
        ['risk', { number: 1, title: '' }],
        ['url', 'javascript:alert(1)'],
        ['url', 'https://audit.example.com/\nrisks'],
        ['url', `https://a.example/${'u'.repeat(483)}`],
      ] as const
    ).map(([field, value]): [string, unknown, string, object] => [`${field} ${JSON.stringify(value)?.slice(0, 30)}`, changed({ [field]: value }), 'invalid_action_file', { path: 'actions.0', message: field }]),
  ];
  it.each(wrong)('refuses %s as a whole, also in the import', async (_what, file, error, issue) => {
    const res = await preview(boss, file);
    expect(res).toMatchObject({ status: 400, body: { error } });
    if (issue) expect(res.body.issues).toEqual([issue]);
    expect(await send(boss, { file, tasks: choose(ids[1]!) })).toMatchObject({ status: 400, body: { error } });
    expect(await count('projects')).toBe(0);
  });

  it('takes 200 actions, but not a file of more than a megabyte', async () => {
    expect((await preview(boss, many(200))).body.actions).toHaveLength(200);
    expect(await preview(boss, { ...example(), filler: 'x'.repeat(1024 * 1024) })).toMatchObject({ status: 413, body: { error: 'too_large' } });
  });
});

describe('importing corrective actions', () => {
  it('makes one planned project with a task for each chosen action, as the person left them', async () => {
    const tasks = [...choose(ids[2]!), { ...choose(ids[0]!)[0]!, title: 'My own title', dueDate: null }];
    const res = await send(boss, { tasks });
    expect(res.status).toBe(201);
    const { body } = await boss.api('GET', `/api/projects/${res.body.id}`);
    expect(body).toMatchObject({ name: 'Follow-up', code: 'P-2026-001', status: 'planned', relation: 'owner', customer: null, billable: false });
    expect(body.tasks).toMatchObject([
      { title: 'Task of e48b', description: 'Line 1\nLine 2', dueDate: '2027-03-15', status: 'todo', assigneeId: null, source: { app: 'security-audit-toolkit', title: 'R-15 Keys to the server room are not listed', url: null } },
      { title: 'My own title', dueDate: null, source: { app: 'security-audit-toolkit', title: 'R-12 The backups are in the same room as the server', url: RISK_URL } },
    ]);
    const { rows } = await w.db.query('SELECT action, entity, entity_id, project_id, detail FROM audit_log');
    expect(rows).toEqual([{ action: 'project.create', entity: 'project', entity_id: res.body.id, project_id: res.body.id, detail: 'security-audit-toolkit' }]);
  });

  it('makes each action a task only once, also from a newer file, and shows where it is', async () => {
    const { id } = (await send(boss, { tasks: choose(ids[0]!) })).body;
    const newer = changed({ title: 'Another title', severity: 'low', url: 'https://audit.example.com/o/1/risks/99' });
    const shown = async (who: Person) => (await preview(who, newer)).body.actions.map((a: { imported: unknown }) => a.imported);
    expect(await shown(boss)).toEqual([{ project: { id, name: 'Follow-up' } }, null, null]);
    // Someone who may not open the project learns only that there is one.
    expect(await shown(other)).toEqual([{ project: null }, null, null]);

    // All or nothing: the action that is new is not imported either, and no project is left behind.
    expect(await send(other, { file: newer, tasks: choose(ids[1]!, ids[0]!) })).toMatchObject({ status: 409, body: { error: 'already_imported' } });
    expect([await count('projects'), await count('tasks'), await count('audit_log')]).toEqual([1, 1, 1]);
    expect((await boss.api('GET', `/api/projects/${id}`)).body.tasks[0].source.url).toBe(RISK_URL);

    // It holds for a finished task and an archived project. Deleting the task makes the action free again.
    const [task] = (await boss.api('GET', `/api/projects/${id}`)).body.tasks;
    await boss.api('PATCH', `/api/tasks/${task.id}`, { version: 1, status: 'done', title: 'Renamed' });
    await boss.api('POST', `/api/projects/${id}/archive`);
    expect((await shown(boss))[0]).toEqual({ project: { id, name: 'Follow-up' } });
    await boss.api('POST', `/api/projects/${id}/restore`);
    await boss.api('DELETE', `/api/tasks/${task.id}`);
    expect(await shown(boss)).toEqual([null, null, null]);
    expect((await send(other, { file: newer, tasks: choose(ids[0]!) })).status).toBe(201);
  });

  it('two people with the same file at the same time make the tasks once', async () => {
    const results = await Promise.all([boss, other, boss].map((who) => send(who, { tasks: choose(...ids) })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect([await count('projects'), await count('tasks')]).toEqual([1, 3]);
  });

  it('adds to a project that the person manages, after the tasks that are there', async () => {
    const id = await make(boss, '/api/projects', { name: 'Security work', status: 'active' });
    await make(boss, `/api/projects/${id}/tasks`, { title: 'Earlier' });
    expect(await send(boss, { projectId: id, name: '', tasks: choose(ids[1]!, ids[0]!) })).toMatchObject({ status: 201, body: { id } });
    const { body } = await boss.api('GET', `/api/projects/${id}`);
    expect(body.tasks.map((t: { title: string }) => t.title)).toEqual(['Earlier', 'Task of c29f', 'Task of 5b0e']);
    expect(body).toMatchObject({ name: 'Security work', status: 'active' });
    const { items } = (await boss.api('GET', `/api/projects/${id}/activity`)).body;
    expect(items[0]).toMatchObject({ action: 'task.import', detail: 'security-audit-toolkit', actorName: 'Boss' });
  });

  it('refuses a project of someone else, an archived one and one without room', async () => {
    const id = await make(boss, '/api/projects', { name: 'Security work' });
    const tasks = choose(ids[0]!, ids[1]!);
    expect((await send(other, { projectId: id, tasks })).status).toBe(404);
    await make(boss, `/api/projects/${id}/members`, { userId: other.userId });
    expect((await send(other, { projectId: id, tasks })).status).toBe(403);
    await w.db.query("INSERT INTO tasks (project_id, position, title, created_at, updated_at) SELECT $1, n, 'x', now(), now() FROM generate_series(1, 1999) n", [id]);
    expect(await send(boss, { projectId: id, tasks })).toMatchObject({ status: 409, body: { error: 'too_many' } });
    await boss.api('POST', `/api/projects/${id}/archive`);
    expect(await send(boss, { projectId: id, tasks: tasks.slice(1) })).toMatchObject({ status: 409, body: { error: 'archived' } });
    expect(await count('tasks')).toBe(1999);
  });

  it('checks the texts of the person, and that the actions are in the file', async () => {
    const [task] = choose(ids[0]!);
    const wrong: [object, string][] = [
      [{ tasks: [] }, 'tasks'],
      [{ tasks: choose('not-in-the-file') }, 'tasks'],
      [{ tasks: [task, task] }, 'tasks'],
      [{ tasks: [task], name: ' ' }, 'name'],
      [{ tasks: [{ ...task, title: '' }] }, 'tasks.0.title'],
      [{ tasks: [{ ...task, title: 'x'.repeat(201) }] }, 'tasks.0.title'],
      [{ tasks: [{ ...task, description: 'x'.repeat(4001) }] }, 'tasks.0.description'],
      [{ tasks: [{ ...task, dueDate: 'soon' }] }, 'tasks.0.dueDate'],
      // The address of the risk comes only from the file.
      [{ tasks: [{ ...task, url: 'https://evil.example' }] }, 'tasks.0'],
    ];
    for (const [body, path] of wrong) {
      const res = await send(boss, body);
      expect([path, res.status, res.body.issues?.[0].path]).toEqual([path, 400, path]);
    }
    expect(await count('projects')).toBe(0);
  });

  it('is not for an employee', async () => {
    const worker = await w.person('Worker', 'employee');
    expect((await preview(worker)).status).toBe(403);
    expect((await send(worker, { tasks: choose(ids[0]!) })).status).toBe(403);
  });

  it('is remembered by a backup, and an older one without sources can be restored', async () => {
    const admin = await w.person('Admin', 'admin');
    await send(boss, { tasks: choose(ids[0]!, ids[2]!) });
    const document = (await admin.api('GET', '/api/backup')).body;
    const restore = (content: object) => admin.api('POST', '/api/backup/restore', { document: content, replace: true });
    const imported = async () => (await preview(boss)).body.actions.map((a: { imported: unknown }) => a.imported !== null);
    await admin.api('DELETE', `/api/tasks/${document.data.tasks[0].id}`);
    expect(await imported()).toEqual([false, false, true]);
    expect((await restore(document)).status).toBe(200);
    expect(await imported()).toEqual([true, false, true]);
    expect((await boss.api('GET', `/api/projects/${document.data.projects[0].id}`)).body.tasks[0].source).toEqual({ app: 'security-audit-toolkit', title: 'R-12 The backups are in the same room as the server', url: RISK_URL });

    const twice = structuredClone(document);
    twice.data.tasks[1].source = twice.data.tasks[0].source;
    const script = structuredClone(document);
    script.data.tasks[0].source.url = 'javascript:alert(1)';
    for (const bad of [twice, script]) expect(await restore(bad)).toMatchObject({ status: 400, body: { error: 'invalid_document' } });

    const older = structuredClone(document);
    for (const task of older.data.tasks) delete task.source;
    expect((await restore(older)).status).toBe(200);
    expect(await imported()).toEqual([false, false, false]);
  });
});
