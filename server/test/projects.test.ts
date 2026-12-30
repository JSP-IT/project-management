import { beforeAll, describe, expect, it } from 'vitest';
import { make, world, type Person, type World } from './helpers.ts';

const CUSTOMER = { name: 'Asunto Oy Esimerkki', businessId: '1234567-8', contactPerson: 'Contact Person', email: 'office@example.com', phone: '050 555 0100', address: 'Street 1\n00100 Helsinki' };
const get = async (p: Person, id: number) => (await p.api('GET', `/api/projects/${id}`)).body;
const names = async (p: Person, query = '') => (await p.api('GET', `/api/projects${query}`)).body.items.map((i: { name: string }) => i.name);

describe('who sees and changes a project', () => {
  let w: World;
  let admin: Person, owner: Person, member: Person, otherManager: Person, outsider: Person;
  let id: number, memberId: number, ownTask: number, otherTask: number, milestone: number, link: number, cost: number;
  beforeAll(async () => {
    w = await world();
    [admin, owner, member, otherManager, outsider] = [await w.person('Admin', 'admin'), await w.person('Owner', 'manager'), await w.person('Member', 'employee'), await w.person('Other', 'manager'), await w.person('Outsider', 'employee')];
    id = await make(owner, '/api/projects', { name: 'Renovation', status: 'active', customer: CUSTOMER, hourlyRate: 62, budget: 7460, endDate: '2027-01-31' });
    memberId = await make(owner, `/api/projects/${id}/members`, { userId: member.userId, responsibility: 'Painting' });
    ownTask = await make(owner, `/api/projects/${id}/tasks`, { title: 'Paint', assigneeId: memberId, estimatedHours: 7.5 });
    otherTask = await make(owner, `/api/projects/${id}/tasks`, { title: 'Order paint' });
    milestone = await make(owner, `/api/projects/${id}/milestones`, { name: 'Handover', dueDate: '2027-01-30' });
    link = await make(owner, `/api/projects/${id}/links`, { title: 'Plan', url: 'https://example.com/plan' });
    cost = await make(owner, `/api/projects/${id}/costs`, { date: '2026-12-20', description: 'Paint', amount: 120.5 });
  });

  it('others do not learn that it exists, whatever they ask', async () => {
    for (const p of [otherManager, outsider]) {
      expect(await names(p, '?status=all')).toEqual([]);
      for (const path of ['', '/activity', '/export']) expect((await p.api('GET', `/api/projects/${id}${path}`)).status, path).toBe(404);
      expect((await p.api('POST', `/api/projects/${id}/notes`, { text: 'Hi' })).status).toBe(404);
      expect((await p.api('PATCH', `/api/tasks/${ownTask}`, { version: 1, status: 'done' })).status).toBe(404);
    }
    const p = otherManager;
    const tries: [string, string, object?][] = [
      ['PATCH', `/api/projects/${id}`, { version: 1, name: 'Mine now' }],
      ['POST', `/api/projects/${id}/archive`],
      ['POST', `/api/projects/${id}/restore`],
      ['POST', `/api/projects/${id}/members`, { userId: p.userId }],
      ['PATCH', `/api/members/${memberId}`, { responsibility: 'None' }],
      ['DELETE', `/api/members/${memberId}`],
      ['POST', `/api/projects/${id}/milestones`, { name: 'X', dueDate: '2027-01-01' }],
      ['PATCH', `/api/milestones/${milestone}`, { done: true }],
      ['DELETE', `/api/milestones/${milestone}`],
      ['POST', `/api/projects/${id}/tasks`, { title: 'X' }],
      ['POST', `/api/tasks/${ownTask}/move`, { before: null }],
      ['DELETE', `/api/tasks/${ownTask}`],
      ['POST', `/api/projects/${id}/links`, { title: 'X', url: 'https://example.com' }],
      ['DELETE', `/api/links/${link}`],
      ['POST', `/api/projects/${id}/costs`, { date: '2027-01-01', description: 'X', amount: 1 }],
      ['DELETE', `/api/costs/${cost}`],
      ['POST', '/api/exports/references', { projectIds: [id] }],
    ];
    for (const [method, path, body] of tries) expect((await p.api(method, path, body)).status, `${method} ${path}`).toBe(404);
  });

  it('a member sees everything but the money', async () => {
    const seen = await get(member, id);
    expect(seen).toMatchObject({ name: 'Renovation', relation: 'member', canManage: false, money: null, memberId, customer: { name: CUSTOMER.name } });
    expect(seen.tasks).toHaveLength(2);
    expect(JSON.stringify(seen)).not.toMatch(/7460|120\.5|hourlyRate|budget/);
    expect((await get(owner, id)).money).toEqual({ hourlyRate: 62, budget: 7460, currency: 'EUR', costs: [{ id: cost, date: '2026-12-20', description: 'Paint', amount: 120.5 }] });
    // Neither in the list of what has happened.
    await owner.api('PATCH', `/api/projects/${id}`, { version: 1, budget: 7500 });
    const activity = async (p: Person) => (await p.api('GET', `/api/projects/${id}/activity`)).body.items as { action: string; fields: string[] }[];
    expect((await activity(owner))[0]).toMatchObject({ action: 'project.update', fields: ['budget'] });
    expect((await activity(member))[0]).toMatchObject({ action: 'project.update', fields: [] });
    expect((await activity(member)).some((a) => a.action.startsWith('cost.'))).toBe(false);
  });

  it('a member moves their own tasks forward, and nothing else', async () => {
    const change = (task: number, body: object) => member.api('PATCH', `/api/tasks/${task}`, { version: 1, ...body });
    expect((await change(otherTask, { status: 'doing' })).status).toBe(403);
    expect((await change(ownTask, { title: 'Rest' })).status).toBe(403);
    expect((await change(ownTask, { status: 'done', estimatedHours: 1 })).status).toBe(403);
    expect((await change(ownTask, { status: 'doing' })).status).toBe(204);
    expect((await get(owner, id)).tasks[0]).toMatchObject({ status: 'doing', title: 'Paint', version: 2 });
    expect((await member.api('GET', '/api/my/tasks')).body).toMatchObject([{ id: ownTask, projectName: 'Renovation', status: 'doing' }]);
  });

  it('notes are removed by their writer or by those who manage the project', async () => {
    const byOwner = await make(owner, `/api/projects/${id}/notes`, { text: 'From the owner' });
    const [first, second] = [await make(member, `/api/projects/${id}/notes`, { text: 'One' }), await make(member, `/api/projects/${id}/notes`, { text: 'Two' })];
    const removable = (await get(member, id)).notes.map((n: { id: number; canRemove: boolean }) => [n.id, n.canRemove]);
    expect(removable).toEqual([[second, true], [first, true], [byOwner, false]]);
    expect((await member.api('DELETE', `/api/notes/${byOwner}`)).status).toBe(403);
    expect((await member.api('DELETE', `/api/notes/${first}`)).status).toBe(204);
    expect((await owner.api('DELETE', `/api/notes/${second}`)).status).toBe(204);
  });

  it('an administrator sees every project, and the lists say how one is related to them', async () => {
    const relation = async (p: Person) => (await p.api('GET', '/api/projects')).body.items[0]?.relation;
    expect([await relation(admin), await relation(owner), await relation(member)]).toEqual(['admin', 'owner', 'member']);
    expect(await names(admin, '?mine=true')).toEqual([]);
    expect((await get(admin, id)).canManage).toBe(true);
  });

  it('an owner who loses the role of a manager sees the project as a member', async () => {
    await admin.api('PATCH', `/api/users/${owner.userId}`, { role: 'employee' });
    expect(await get(owner, id)).toMatchObject({ relation: 'member', canManage: false, money: null });
    await admin.api('PATCH', `/api/users/${owner.userId}`, { role: 'manager' });
  });

  it('the accounts are listed for managers without anything but names and roles', async () => {
    const { body } = await owner.api('GET', '/api/accounts');
    expect(body).toHaveLength(5);
    expect(Object.keys(body[0]).sort()).toEqual(['email', 'id', 'name', 'role']);
  });
});

describe('the project itself', () => {
  let w: World;
  let owner: Person, admin: Person;
  beforeAll(async () => {
    w = await world();
    [owner, admin] = [await w.person('Owner', 'manager'), await w.person('Admin', 'admin')];
  });
  const patch = (id: number, body: object) => owner.api('PATCH', `/api/projects/${id}`, body);

  it('gets the next free code of the year, also when two are made at the same time', async () => {
    await make(owner, '/api/projects', { name: 'Own code', code: 'P-2026-007' });
    const ids = await Promise.all([1, 2, 3].map((n) => make(owner, '/api/projects', { name: `Project ${n}` })));
    const codes = await Promise.all(ids.map(async (id) => (await get(owner, id)).code));
    expect(codes.sort()).toEqual(['P-2026-008', 'P-2026-009', 'P-2026-010']);
    expect((await owner.api('POST', '/api/projects', { name: 'Again', code: 'p-2026-007' })).body.error).toBe('code_taken');
  });

  it('refuses what the form would not take, and names the field', async () => {
    const issues = async (body: object) => (await owner.api('POST', '/api/projects', body)).body.issues?.map((i: { path: string; message: string }) => `${i.path}: ${i.message}`);
    expect(await issues({ name: ' ' })).toEqual(['name: required']);
    expect(await issues({ name: 'X', startDate: '2027-02-01', endDate: '2027-01-31' })).toEqual(['endDate: before_start']);
    expect(await issues({ name: 'X', budget: -1 })).toEqual(['budget: invalid_amount']);
    expect(await issues({ name: 'X', plannedHours: 1.234 })).toEqual(['plannedHours: invalid_hours']);
    expect(await issues({ name: 'X', currency: 'euro' })).toEqual(['currency: invalid_currency']);
    expect(await issues({ name: 'X', customer: { ...CUSTOMER, app: 'customer-management' } })).toEqual(['customer: invalid']);
    expect(await issues({ name: 'X', customer: { ...CUSTOMER, url: 'javascript:alert(1)' } })).toHaveLength(1);
    const employee = await w.person('Employee', 'employee');
    expect(await issues({ name: 'X', ownerId: employee.userId })).toEqual(['ownerId: invalid_owner']);
    const id = await make(owner, '/api/projects', { name: 'Dates', startDate: '2027-02-01' });
    expect((await patch(id, { version: 1, endDate: '2027-01-01' })).body.issues).toEqual([{ path: 'endDate', message: 'before_start' }]);
    expect((await patch(id, { version: 1, code: '' })).body.issues).toEqual([{ path: 'code', message: 'required' }]);
  });

  it('two people do not overwrite each other', async () => {
    const id = await make(owner, '/api/projects', { name: 'Shared' });
    expect((await admin.api('PATCH', `/api/projects/${id}`, { version: 1, name: 'First' })).status).toBe(204);
    expect(await patch(id, { version: 1, name: 'Second' })).toMatchObject({ status: 409, body: { error: 'changed' } });
    expect((await get(owner, id)).name).toBe('First');
    const task = await make(owner, `/api/projects/${id}/tasks`, { title: 'T' });
    expect((await admin.api('PATCH', `/api/tasks/${task}`, { version: 1, title: 'A' })).status).toBe(204);
    expect((await owner.api('PATCH', `/api/tasks/${task}`, { version: 1, title: 'B' })).body.error).toBe('changed');
  });

  it('the one who gives it to someone else stays in it as a member', async () => {
    const next = await w.person('Next', 'manager');
    const id = await make(owner, '/api/projects', { name: 'Given away', budget: 100 });
    expect((await patch(id, { version: 1, ownerId: next.userId })).status).toBe(204);
    expect(await get(owner, id)).toMatchObject({ relation: 'member', money: null });
    expect(await get(next, id)).toMatchObject({ relation: 'owner', ownerName: 'Next', money: { budget: 100 } });
    const made = await make(owner, '/api/projects', { name: 'For another', ownerId: next.userId });
    expect((await get(owner, made)).relation).toBe('member');
  });

  it('is found by text, status, kind and lateness', async () => {
    const lister = await w.person('Lister', 'manager');
    const late = await make(lister, '/api/projects', { name: '100% late', status: 'active', endDate: '2026-12-27' });
    await make(lister, '/api/projects', { name: 'Customer work', customer: CUSTOMER });
    await make(lister, '/api/projects', { name: 'Finished', status: 'completed', endDate: '2026-12-01' });
    await make(lister, '/api/projects', { name: 'Waiting', status: 'on_hold', endDate: '2026-12-01' });
    const archived = await make(lister, '/api/projects', { name: 'Old', status: 'active' });
    await lister.api('POST', `/api/projects/${archived}/archive`);
    expect(await names(lister)).toEqual(['Waiting', '100% late', 'Customer work']);
    expect(await names(lister, '?status=all')).toHaveLength(5);
    expect(await names(lister, '?status=archived')).toEqual(['Old']);
    expect(await names(lister, '?status=completed')).toEqual(['Finished']);
    expect(await names(lister, '?kind=customer')).toEqual(['Customer work']);
    expect(await names(lister, '?kind=internal')).toEqual(['Waiting', '100% late']);
    expect(await names(lister, '?late=true')).toEqual(['100% late']);
    expect(await names(lister, '?q=esimerkki')).toEqual(['Customer work']);
    expect(await names(lister, `?q=${encodeURIComponent('0%')}`)).toEqual(['100% late']);
    expect((await lister.api('GET', '/api/projects?status=nothing')).status).toBe(400);
    expect((await lister.api('GET', '/api/projects')).body.items.find((p: { id: number }) => p.id === late).overdue).toBe(1);
  });

  it('an archived one is only read, comes back as it was, and is deleted only by an administrator', async () => {
    const id = await make(owner, '/api/projects', { name: 'Archive me', status: 'active' });
    const task = await make(owner, `/api/projects/${id}/tasks`, { title: 'T' });
    expect((await admin.api('DELETE', `/api/projects/${id}`)).body.error).toBe('not_archived');
    expect((await owner.api('POST', `/api/projects/${id}/archive`)).status).toBe(204);
    expect(await get(owner, id)).toMatchObject({ archived: true, canManage: false, status: 'active' });
    for (const [method, path, body] of [
      ['PATCH', `/api/projects/${id}`, { version: 2, name: 'X' }],
      ['POST', `/api/projects/${id}/tasks`, { title: 'X' }],
      ['PATCH', `/api/tasks/${task}`, { version: 1, status: 'done' }],
      ['DELETE', `/api/tasks/${task}`, undefined],
      ['POST', `/api/projects/${id}/notes`, { text: 'X' }],
    ] as const) {
      expect((await owner.api(method, path, body)).body.error, path).toBe('archived');
    }
    expect((await owner.api('POST', `/api/projects/${id}/restore`)).status).toBe(204);
    expect(await get(owner, id)).toMatchObject({ archived: false, status: 'active', tasks: [{ title: 'T' }] });
    await owner.api('POST', `/api/projects/${id}/archive`);
    expect((await owner.api('DELETE', `/api/projects/${id}`)).status).toBe(403);
    expect((await admin.api('DELETE', `/api/projects/${id}`)).status).toBe(204);
    expect((await get(admin, id)).error).toBe('not_found');
    const { rows } = await w.db.query('SELECT (SELECT count(*) FROM tasks WHERE project_id = $1) AS tasks, (SELECT count(*) FROM audit_log WHERE project_id = $1) > 0 AS log', [id]);
    expect(rows).toEqual([{ tasks: 0, log: true }]);
  });
});

describe('members', () => {
  it('without an account see the project when they get one with the same address', async () => {
    const w = await world();
    const admin = await w.person('Admin', 'admin');
    const id = await make(admin, '/api/projects', { name: 'Open house', status: 'active' });
    await make(admin, `/api/projects/${id}/members`, { name: 'Late Comer', email: 'Late@Example.com', person: { app: 'staff-manager', id: 'employee:7', url: 'https://staff.example.com/employees/7' } });
    expect((await get(admin, id)).members).toMatchObject([{ userId: null, name: 'Late Comer', email: 'late@example.com', personApp: 'staff-manager' }]);
    expect((await admin.api('POST', `/api/projects/${id}/members`, { name: 'Twice', email: 'late@example.com' })).body.error).toBe('member_exists');
    await make(admin, '/api/users', { name: 'Late C.', email: 'late@example.com', password: 'a long enough one', role: 'employee' });
    const late = await w.signIn('late@example.com', 'a long enough one');
    expect((await late('GET', `/api/projects/${id}`)).body).toMatchObject({ relation: 'member', members: [{ name: 'Late C.' }] });
  });

  it('are the only ones who can get a task, and their tasks stay when they leave', async () => {
    const w = await world();
    const admin = await w.person('Admin', 'admin');
    const [a, b] = [await make(admin, '/api/projects', { name: 'A' }), await make(admin, '/api/projects', { name: 'B' })];
    const other = await make(admin, `/api/projects/${b}/members`, { name: 'In another project' });
    expect((await admin.api('POST', `/api/projects/${a}/tasks`, { title: 'T', assigneeId: other })).body.issues).toEqual([{ path: 'assigneeId', message: 'invalid' }]);
    const member = await make(admin, `/api/projects/${a}/members`, { name: 'Member' });
    await make(admin, `/api/projects/${a}/tasks`, { title: 'T', assigneeId: member });
    expect((await admin.api('DELETE', `/api/members/${member}`)).status).toBe(204);
    expect((await get(admin, a)).tasks).toMatchObject([{ title: 'T', assigneeId: null }]);
  });
});

describe('tasks and milestones', () => {
  let w: World;
  let admin: Person;
  let id: number;
  const tasks = async () => (await get(admin, id)).tasks as { id: number; parentId: number | null; title: string; status: string; doneAt: string | null; version: number }[];
  beforeAll(async () => {
    w = await world();
    admin = await w.person('Admin', 'admin');
    id = await make(admin, '/api/projects', { name: 'Work', status: 'active' });
  });
  const task = (title: string, body: object = {}) => make(admin, `/api/projects/${id}/tasks`, { title, ...body });

  it('have subtasks on one level, in the order that people choose', async () => {
    const [a, b, c] = [await task('A'), await task('B'), await task('C')];
    const [a1, a2] = [await task('A1', { parentId: a }), await task('A2', { parentId: a })];
    expect((await admin.api('POST', `/api/projects/${id}/tasks`, { title: 'Deep', parentId: a1 })).body.issues).toEqual([{ path: 'parentId', message: 'invalid' }]);
    expect((await admin.api('POST', `/api/tasks/${c}/move`, { before: a })).status).toBe(204);
    expect((await admin.api('POST', `/api/tasks/${a2}/move`, { before: a1 })).status).toBe(204);
    expect((await admin.api('POST', `/api/tasks/${b}/move`, { before: a1 })).status).toBe(400);
    const titles = async (parent: number | null) => (await tasks()).filter((t) => t.parentId === parent).map((t) => t.title);
    expect([await titles(null), await titles(a)]).toEqual([['C', 'A', 'B'], ['A2', 'A1']]);
    expect((await admin.api('POST', `/api/tasks/${c}/move`, { before: null })).status).toBe(204);
    expect(await titles(null)).toEqual(['A', 'B', 'C']);
    // Deleting a task takes its subtasks along, and only them.
    expect((await admin.api('DELETE', `/api/tasks/${a}`)).status).toBe(204);
    expect((await tasks()).map((t) => t.title)).toEqual(['B', 'C']);
  });

  it('a done task remembers when, and forgets it when it is opened again', async () => {
    const t = await task('Finish me');
    const find = async () => (await tasks()).find((x) => x.id === t)!;
    await admin.api('PATCH', `/api/tasks/${t}`, { version: 1, status: 'done' });
    expect(await find()).toMatchObject({ status: 'done', doneAt: '2026-12-28T10:00:00.000Z' });
    await admin.api('PATCH', `/api/tasks/${t}`, { version: 2, status: 'todo' });
    expect(await find()).toMatchObject({ status: 'todo', doneAt: null });
  });

  it('the list counts a task with subtasks through them', async () => {
    const p = await make(admin, '/api/projects', { name: 'Progress', status: 'active' });
    const parent = await make(admin, `/api/projects/${p}/tasks`, { title: 'Parent' });
    await make(admin, `/api/projects/${p}/tasks`, { title: 'One', parentId: parent, status: 'done' });
    await make(admin, `/api/projects/${p}/tasks`, { title: 'Two', parentId: parent });
    await make(admin, `/api/projects/${p}/tasks`, { title: 'Alone', status: 'done' });
    expect((await admin.api('GET', '/api/projects?q=Progress')).body.items).toMatchObject([{ tasks: 3, tasksDone: 2 }]);
  });

  it('a milestone is marked done and opened again, and its tasks stay when it is deleted', async () => {
    const m = await make(admin, `/api/projects/${id}/milestones`, { name: 'Half way', dueDate: '2027-01-15' });
    const t = await task('In the milestone', { milestoneId: m });
    expect((await admin.api('PATCH', `/api/milestones/${m}`, { done: true })).status).toBe(204);
    expect((await get(admin, id)).milestones).toMatchObject([{ doneAt: '2026-12-28T10:00:00.000Z' }]);
    await admin.api('PATCH', `/api/milestones/${m}`, { done: false, name: 'Half' });
    expect((await get(admin, id)).milestones).toMatchObject([{ name: 'Half', doneAt: null, dueDate: '2027-01-15' }]);
    expect((await admin.api('DELETE', `/api/milestones/${m}`)).status).toBe(204);
    expect((await get(admin, id)).tasks.find((x: { id: number }) => x.id === t)).toMatchObject({ milestoneId: null });
  });
});

describe('files for other programs', () => {
  it('CSV protects a spreadsheet from formulas and has only what the person sees', async () => {
    const w = await world();
    const owner = await w.person('Owner', 'manager');
    const id = await make(owner, '/api/projects', { name: '=HYPERLINK("http://evil.example")', budget: 5000, status: 'active' });
    await make(owner, '/api/projects', { name: 'Finished', status: 'completed' });
    await make(owner, `/api/projects/${id}/tasks`, { title: '+1; "x"', estimatedHours: 1.5, description: '@SUM(A1)' });
    const list = await owner.api('GET', '/api/exports/projects');
    expect(list.headers).toMatchObject({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="projectmanagement-projects-2026-12-28.csv"' });
    expect(list.body).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
    expect(list.body).not.toMatch(/5000|Finished/);
    const tasks = (await owner.api('GET', `/api/projects/${id}/export`)).body;
    expect(tasks).toContain(`"'+1; ""x""";;To do;;;;1.5;'@SUM(A1)`);
    await owner.api('PATCH', '/api/me', { locale: 'fi' });
    expect((await owner.api('GET', `/api/projects/${id}/export`)).body).toContain(';Aloittamatta;;;;1,5;');
  });

  it('the reference file has the chosen projects with names, codes and ids only', async () => {
    const w = await world();
    const owner = await w.person('Owner', 'manager');
    const linked = await make(owner, '/api/projects', { name: 'Linked', customer: { ...CUSTOMER, app: 'customer-management', id: 'customer:12' }, budget: 5000 });
    const typed = await make(owner, '/api/projects', { name: 'Typed', customer: CUSTOMER });
    await make(owner, '/api/projects', { name: 'Not chosen' });
    const res = await owner.api('POST', '/api/exports/references', { projectIds: [typed, linked] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      format: 'business-suite/project-references',
      version: 1,
      app: 'project-management',
      exportedAt: '2026-12-28T10:00:00.000Z',
      customers: [{ app: 'customer-management', id: 'customer:12', name: CUSTOMER.name }],
      projects: [
        { app: 'project-management', id: `project:${linked}`, code: 'P-2026-001', name: 'Linked', customer: { app: 'customer-management', id: 'customer:12' } },
        { app: 'project-management', id: `project:${typed}`, code: 'P-2026-002', name: 'Typed', customer: null },
      ],
    });
  });
});
