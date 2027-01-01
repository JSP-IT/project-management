import { describe, expect, it } from 'vitest';
import type { SuiteDocument } from '../src/suite/transfer.ts';
import { make, world, type World } from './helpers.ts';
import { claims, ssoWorld, suite, useProvider } from './sso-helpers.ts';

const provider = useProvider();
const asAdmin = (w: World) => suite(w, provider.get(), claims('admin', 'admin'));

/** An organisation with something in every table, also traces of projects and accounts that have been deleted. */
async function organisation() {
  const w = await ssoWorld(provider.get());
  const [admin, boss, worker, gone] = [await w.person('Admin', 'admin'), await w.person('Boss', 'manager'), await w.person('Worker', 'employee'), await w.person('Gone', 'employee')];
  await worker.api('PATCH', '/api/me', { locale: 'fi' });
  const id = await make(boss, '/api/projects', {
    name: 'Renovation "A"',
    description: 'Line 1\nLine 2',
    status: 'active',
    startDate: '2026-12-01',
    endDate: '2027-06-30',
    plannedHours: 120.5,
    billable: true,
    hourlyRate: 62,
    budget: 7460.55,
    customer: { name: 'Customer Oy', businessId: '1234567-8', contactPerson: 'C', email: 'c@example.com', phone: '1', address: 'A\nB', app: 'customer-management', id: 'customer:12', url: 'https://old.example/customers/12' },
  });
  const member = await make(boss, `/api/projects/${id}/members`, { userId: worker.userId, responsibility: 'Painting' });
  await make(boss, `/api/projects/${id}/members`, { name: 'No Account', email: 'none@example.com', person: { app: 'staff-manager', id: 'employee:3', url: 'https://old.example/employees/3' } });
  const milestone = await make(boss, `/api/projects/${id}/milestones`, { name: 'Half', dueDate: '2027-02-01' });
  await boss.api('PATCH', `/api/milestones/${milestone}`, { done: true });
  const task = await make(boss, `/api/projects/${id}/tasks`, { title: 'Paint', assigneeId: member, milestoneId: milestone, dueDate: '2026-12-28', estimatedHours: 7.25 });
  await make(boss, `/api/projects/${id}/tasks`, { title: 'Primer', parentId: task, status: 'done' });
  await make(worker, `/api/projects/${id}/notes`, { text: 'Note 1\nNote 2' });
  await make(boss, `/api/projects/${id}/links`, { title: 'Quote', url: 'https://old.example/quotes/1' });
  await make(boss, `/api/projects/${id}/costs`, { date: '2026-12-20', description: 'Refund', amount: -12.3 });
  await w.db.query("INSERT INTO sent_tasks (task_id, app, remote_id, url, status, sent_by, sent_at) VALUES ($1, 'business-checklists', 'checklist-1', 'https://other.example/1', 'open', $2, $3)", [task, boss.userId, w.clock.now]);
  await w.db.query("UPDATE tasks SET source_app = 'security-audit-toolkit', source_ref = 'action:1', source_title = 'R-1 Risk', source_url = 'https://old.example/risks/1' WHERE id = $1", [task]);
  await make(gone, `/api/projects/${id}/notes`, { text: 'x' }).catch(() => undefined);
  await make(admin, '/api/users', { name: 'Brief', email: 'brief@example.com', password: 'a long enough one', role: 'employee' });
  await admin.api('PATCH', `/api/users/${gone.userId}`, { disabled: true });
  await admin.api('DELETE', `/api/users/${gone.userId}`);
  const archived = await make(admin, '/api/projects', { name: 'Archived' });
  await admin.api('POST', `/api/projects/${archived}/archive`);
  const deleted = await make(admin, '/api/projects', { name: 'Deleted' });
  await admin.api('POST', `/api/projects/${deleted}/archive`);
  await admin.api('DELETE', `/api/projects/${deleted}`);
  await admin.api('PUT', '/api/settings', { organizationName: 'Example Oy' });
  const manager = await suite(w, provider.get(), claims('boss', 'manager'));
  await manager('POST', '/project-drafts', { name: 'From a quotation', source: { app: 'quotation-calculator', id: 'quote:42', title: 'Q-42', url: 'https://old.example/quotes/42' } }, { 'idempotency-key': 'quotation-calculator:quote:42:project' });
  return { w, admin, worker, id, deleted, asSuite: await asAdmin(w) };
}

const comparable = ({ exportedAt: _at, ...d }: SuiteDocument, log = d.data.audit) => ({ ...d, data: { ...d.data, audit: log } });
const body = (document: unknown, urlRewrites: object[] = [], exportId = 'export-1') => ({ contract: 1, exportId, document, urlRewrites });

describe('moving to another installation', () => {
  it('brings everything over, and new records work after it', async () => {
    const { asSuite, id, deleted } = await organisation();
    // Example data stays behind.
    expect((await asSuite('POST', '/demo')).status).toBe(200);
    const first = await asSuite('GET', '/export');
    const document: SuiteDocument = first.body;
    expect(first.status).toBe(200);
    expect(document).toMatchObject({ contract: 1, app: 'project-management', format: 'project-management-suite-export', formatVersion: 1, counts: { projects: 3, members: 2, milestones: 1, tasks: 2, notes: 1, links: 1, costs: 1 } });
    expect(document.data).toMatchObject({ sentTasks: [{ remoteId: 'checklist-1' }], draftRequests: [{ key: 'quotation-calculator:quote:42:project' }], settings: { organizationName: 'Example Oy' } });
    expect(JSON.stringify(document)).not.toMatch(/scrypt|sub-admin|demo\.invalid|suite\.demo|DEMO-/);
    expect(comparable((await asSuite('GET', '/export')).body)).toEqual(comparable(document));

    const target = await ssoWorld(provider.get());
    await target.db.query("SELECT nextval(pg_get_serial_sequence('users', 'id')) FROM generate_series(1, 100)");
    const there = await asAdmin(target);
    expect((await there('POST', '/demo')).status).toBe(200);
    expect((await there('GET', '/import')).body).toEqual({
      contract: 1,
      app: 'project-management',
      empty: true,
      blocking: {},
      demo: true,
      accepts: [{ format: 'project-management-suite-export', formatVersions: [1] }],
      importedFrom: null,
    });
    // The address is the same person, whatever its letter case.
    const upper = { ...document, users: document.users.map((u) => ({ ...u, email: u.email.toUpperCase() })) };
    expect(await there('POST', '/import', body(upper))).toMatchObject({ status: 200, body: { imported: document.counts, users: { matched: 1, created: 3 } } });

    const second: SuiteDocument = (await there('GET', '/export')).body;
    // This installation has its own first event: the administrator's account.
    const [own, ...log] = second.data.audit;
    expect(own).toMatchObject({ action: 'user.create', user: 'u1' });
    expect(comparable(second, log)).toEqual(comparable(document));
    expect((await there('GET', '/import')).body).toMatchObject({ empty: false, blocking: { projects: 3 }, demo: false, importedFrom: 'export-1' });

    // People sign in to their old records, and get their roles from the provider.
    const { rows } = await target.db.query("SELECT role, password_hash, locale FROM users WHERE email = 'worker@example.com'");
    expect(rows).toEqual([{ role: 'employee', password_hash: null, locale: 'fi' }]);
    const workerThere = await suite(target, provider.get(), claims('worker', 'employee'));
    expect((await workerThere('GET', '/summary')).body.items).toMatchObject([{ value: 0 }, { id: 'due_today', value: 1 }, { id: 'own_tasks', value: 1 }, { value: 1 }]);
    // The same request of a quotation does not make another project here either.
    const bossThere = await suite(target, provider.get(), claims('boss', 'manager'));
    const draft = { name: 'From a quotation', source: { app: 'quotation-calculator', id: 'quote:42', title: 'Q-42', url: 'https://old.example/quotes/42' } };
    expect((await bossThere('POST', '/project-drafts', draft, { 'idempotency-key': 'quotation-calculator:quote:42:project' })).status).toBe(200);
    // A new project does not get the number of the deleted one, whom the log still has.
    const admin = await target.person('Second', 'admin');
    expect(await make(admin, '/api/projects', { name: 'New' })).toBeGreaterThan(deleted);
    expect((await admin.api('GET', `/api/projects/${id}/activity`)).body.items.length).toBeGreaterThan(5);
  });

  it('moves the addresses that point to the apps, the longest beginning first', async () => {
    const { asSuite, id } = await organisation();
    const { body: document } = await asSuite('GET', '/export');
    const w = await ssoWorld(provider.get());
    const there = await asAdmin(w);
    const rewrites = [{ from: 'https://old.example', to: 'https://new.example' }, { from: 'https://old.example/quotes', to: 'https://quotes.example' }];
    expect((await there('POST', '/import', body(document, [{ from: 'https://old.example', to: 'javascript:' }]))).body.error).toBe('invalid_document');
    expect((await there('POST', '/import', body(document, rewrites))).status).toBe(200);
    const { data } = (await there('GET', '/export')).body as SuiteDocument;
    expect(data.projects.find((p) => p.id === id)!.customer!.url).toBe('https://new.example/customers/12');
    expect(data.projects.find((p) => p.source)!.source!.url).toBe('https://quotes.example/42');
    expect(data.members.map((m) => m.person?.url)).toEqual([undefined, 'https://new.example/employees/3']);
    expect(data.links[0]!.url).toBe('https://quotes.example/1');
    expect(data.tasks.map((t) => t.source?.url)).toEqual(['https://new.example/risks/1', undefined]);
    expect(data.sentTasks[0]!.url).toBe('https://other.example/1');
  });

  it('only goes into an empty application', async () => {
    const { asSuite } = await organisation();
    const { body: document } = await asSuite('GET', '/export');
    expect(await asSuite('POST', '/import', body(document))).toMatchObject({ status: 409, body: { error: 'not_empty', blocking: { projects: 3 } } });
  });

  it('changes nothing when anything in the document is wrong', async () => {
    const { asSuite } = await organisation();
    const good: SuiteDocument = (await asSuite('GET', '/export')).body;
    const w = await ssoWorld(provider.get());
    const there = await asAdmin(w);
    expect((await there('POST', '/demo')).status).toBe(200);
    const before = await state(w);
    const broken = (change: (d: SuiteDocument) => unknown) => {
      const copy = structuredClone(good);
      change(copy);
      return copy;
    };
    const p = (x: SuiteDocument) => x.data.projects[0]!;
    const wrong: [unknown, string][] = [
      [broken((x) => Object.assign(x, { formatVersion: 2 })), 'unsupported_format'],
      [broken((x) => Object.assign(x, { format: 'timesheet-suite-export' })), 'unsupported_format'],
      [broken((x) => Object.assign(x, { extra: 1 })), 'invalid_document'],
      [broken((x) => (p(x).name = '')), 'invalid_document'],
      [broken((x) => (p(x).name = 'a\nb')), 'invalid_document'],
      [broken((x) => (p(x).owner = 'nobody')), 'invalid_document'],
      [broken((x) => (p(x).endDate = '2020-01-01')), 'invalid_document'],
      [broken((x) => (p(x).budget = -1)), 'invalid_document'],
      [broken((x) => (p(x).customer!.id = null)), 'invalid_document'],
      [broken((x) => (p(x).customer!.url = 'javascript:alert(1)')), 'invalid_document'],
      [broken((x) => (p(x).id = x.data.projects[1]!.id)), 'invalid_document'],
      [broken((x) => (p(x).code = x.data.projects[1]!.code.toLowerCase())), 'invalid_document'],
      [broken((x) => (x.data.members[0]!.projectId = 999)), 'invalid_document'],
      [broken((x) => (x.data.members[1]!.user = x.data.members[0]!.user)), 'invalid_document'],
      [broken((x) => (x.data.tasks[0]!.assigneeId = 999)), 'invalid_document'],
      [broken((x) => (x.data.tasks[0]!.projectId = x.data.projects[1]!.id)), 'invalid_document'],
      [broken((x) => (x.data.tasks[0]!.parentId = x.data.tasks[1]!.id)), 'invalid_document'],
      [broken((x) => (x.data.tasks[0]!.status = 'done')), 'invalid_document'],
      [broken((x) => (x.data.links[0]!.url = 'file:///etc/passwd')), 'invalid_document'],
      [broken((x) => (x.data.costs[0]!.amount = 0)), 'invalid_document'],
      [broken((x) => (x.data.sentTasks[0]!.taskId = 999)), 'invalid_document'],
      [broken((x) => (x.data.draftRequests[0]!.projectId = 999)), 'invalid_document'],
      [broken((x) => (x.users[1]!.email = x.users[0]!.email)), 'invalid_document'],
      [null, 'invalid_document'],
    ];
    for (const [i, [document, error]] of wrong.entries()) {
      const res = await there('POST', '/import', body(document));
      expect([i, res.status, res.body.error]).toEqual([i, 400, error]);
      // The answer does not repeat personal data.
      expect(JSON.stringify(res.body)).not.toMatch(/example\.com|Boss|Worker/);
    }
    expect(await state(w)).toEqual(before);
    expect((await there('POST', '/import', body(good))).status).toBe(200);
  });

  it('takes a document of 60 megabytes, but the other routes do not take large bodies', async () => {
    const w = await ssoWorld(provider.get());
    const there = await asAdmin(w);
    const filler = 'x'.repeat(60 * 1024 * 1024);
    expect((await there('POST', '/import', { ...body({ format: 'other', formatVersion: 1 }), filler })).body.error).toBe('unsupported_format');
    const token = await provider.get().sign(claims('someone', 'employee'));
    const refused = await w.anonymous('POST', '/api/suite/import', { filler: 'x'.repeat(100_000) }, { authorization: `Bearer ${token}` });
    expect(refused.status).toBe(403);
    expect((await w.anonymous('POST', '/api/auth/login', { filler: 'x'.repeat(100_000) })).body.error).toBe('too_large');
  });
});

async function state(w: World) {
  const tables = ['users', 'projects', 'members', 'milestones', 'tasks', 'sent_tasks', 'notes', 'links', 'costs', 'draft_requests', 'audit_log', 'settings'];
  return Promise.all(tables.map(async (t) => (await w.db.query(`SELECT * FROM ${t} ORDER BY 1, 2`)).rows));
}

describe('a backup', () => {
  it('comes back to the same application, and later changes give way only when the person chooses it', async () => {
    const w = await world();
    const [admin, boss] = [await w.person('Admin', 'admin'), await w.person('Boss', 'manager')];
    const id = await make(boss, '/api/projects', { name: 'Before' });
    await make(boss, `/api/projects/${id}/tasks`, { title: 'Task' });
    const backup = await admin.api('GET', '/api/backup');
    expect(backup.headers).toMatchObject({ 'content-disposition': 'attachment; filename="projectmanagement-backup-2026-12-28.json"' });
    await boss.api('PATCH', `/api/projects/${id}`, { version: 1, name: 'After' });
    const later = await make(boss, '/api/projects', { name: 'Later' });
    const restore = (body: object) => admin.api('POST', '/api/backup/restore', body);
    const names = async () => (await admin.api('GET', '/api/projects?status=all')).body.items.map((p: { name: string }) => p.name);

    const before = await state(w);
    expect(await restore({ document: backup.body })).toMatchObject({ status: 409, body: { error: 'not_empty' } });
    // A file that is wrong deletes nothing, although the person chose to replace.
    const bad = structuredClone(backup.body);
    bad.data.tasks[0].projectId = 999;
    expect(await restore({ document: bad, replace: true })).toMatchObject({ status: 400, body: { error: 'invalid_document' } });
    expect(await restore({ document: 'text', replace: true })).toMatchObject({ status: 400 });
    expect(await state(w)).toEqual(before);

    expect(await restore({ document: backup.body, replace: true })).toMatchObject({ status: 200, body: { imported: { projects: 1, tasks: 1 }, users: { matched: 2, created: 0 } } });
    expect(await names()).toEqual(['Before']);
    expect((await boss.api('GET', `/api/projects/${id}`)).body).toMatchObject({ relation: 'owner', tasks: [{ title: 'Task' }] });
    // What had happened is in the log once, and a new project gets a number that nobody has had.
    const created = (await admin.api('GET', '/api/audit')).body.items.filter((i: { action: string; projectId: number }) => i.action === 'project.create' && i.projectId === id);
    expect(created).toHaveLength(1);
    expect(await make(boss, '/api/projects', { name: 'New' })).toBeGreaterThan(later);
  });

  it('is only for administrators', async () => {
    const w = await world();
    const boss = await w.person('Boss', 'manager');
    expect((await boss.api('GET', '/api/backup')).status).toBe(403);
    expect((await boss.api('POST', '/api/backup/restore', { document: {} })).status).toBe(403);
  });
});
