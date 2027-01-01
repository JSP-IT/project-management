import { beforeAll, describe, expect, it } from 'vitest';
import type { Role } from '../src/policy.ts';
import { rfc3339, startOfDay } from '../src/dates.ts';
import { make, world, type Person, type World } from './helpers.ts';
import { claims, PUBLIC_URL, ssoWorld, suite, useProvider } from './sso-helpers.ts';

const provider = useProvider();
type Suite = Awaited<ReturnType<typeof suite>>;

const ROUTES: [method: string, path: string, needed: Role][] = [
  ['GET', '/summary', 'employee'],
  ['GET', '/feed', 'employee'],
  ['GET', '/agenda?from=2026-12-28&to=2026-12-28', 'employee'],
  ['GET', '/notifications', 'employee'],
  ['GET', '/projects?q=a', 'employee'],
  ['GET', '/customer-records?customer=customer:1', 'employee'],
  ['POST', '/project-drafts', 'manager'],
  ['GET', '/demo', 'employee'],
  ['POST', '/demo', 'admin'],
  ['DELETE', '/demo', 'admin'],
  ['PUT', '/demo/links', 'admin'],
  ['GET', '/export', 'admin'],
  ['GET', '/import', 'admin'],
  ['POST', '/import', 'admin'],
];

describe('access to the interfaces', () => {
  let w: World;
  const as = {} as Record<Role | 'nobody', Suite>;
  beforeAll(async () => {
    w = await ssoWorld(provider.get());
    for (const role of ['employee', 'manager', 'admin'] as const) as[role] = await suite(w, provider.get(), claims(role, role));
    as.nobody = await suite(w, provider.get(), claims('nobody'), 'fi');
  });

  it.each(ROUTES)('%s %s takes only a valid token, never a session', async (method, path) => {
    const p = provider.get();
    const { api } = await w.person(`Admin${method}${path}`.replace(/\W/g, ''), 'admin');
    const missing = await api(method, `/api/suite${path}`);
    expect(missing).toMatchObject({ status: 401, body: { error: 'unauthorized' }, headers: { 'www-authenticate': 'Bearer', 'cache-control': 'no-store' } });
    const who = claims('admin', 'admin');
    const { exp: _exp, ...noEnd } = who;
    const bad = [
      await p.signWithUnknownKey(who),
      await p.sign({ ...who, aud: 'another-app' }),
      await p.sign({ ...who, iss: 'https://evil.example' }),
      await p.sign({ ...who, exp: Math.floor(Date.now() / 1000) - 60 }),
      await p.sign({ ...noEnd, exp: undefined }),
      'not-a-token',
    ];
    for (const token of bad) {
      const res = await w.anonymous(method, `/api/suite${path}`, undefined, { authorization: `Bearer ${token}` });
      expect(res).toMatchObject({ status: 401, body: { error: 'invalid_token' }, headers: { 'www-authenticate': 'Bearer error="invalid_token"' } });
    }
  });

  it.each(ROUTES)('%s %s needs a role: %s', async (method, path, needed) => {
    expect(await as.nobody(method, path)).toMatchObject({ status: 403, body: { error: 'forbidden', message: 'Sinulla ei ole pääsyä tähän sovellukseen.' } });
    // Without a body.
    const granted = (method === 'POST' && path !== '/demo') || method === 'PUT' ? 400 : 200;
    for (const [i, role] of (['employee', 'manager', 'admin'] as const).entries()) {
      expect([role, (await as[role](method, path)).status]).toEqual([role, i >= ['employee', 'manager', 'admin'].indexOf(needed) ? granted : 403]);
    }
  });

  it('is refused when the account is closed', async () => {
    const leaver = await suite(w, provider.get(), claims('leaver', 'admin'));
    expect((await leaver('GET', '/summary')).status).toBe(200);
    await w.db.query("UPDATE users SET disabled = true WHERE email = 'leaver@example.com'");
    expect((await leaver('GET', '/export')).status).toBe(403);
  });

  it('tells when the provider cannot be reached', async () => {
    const lost = await world({ env: { OIDC_ISSUER: 'http://127.0.0.1:9', OIDC_CLIENT_SECRET: 'x', PUBLIC_URL } });
    expect((await lost.anonymous('GET', '/api/suite/summary', undefined, { authorization: 'Bearer abc' })).status).toBe(503);
  });
});

describe('projects for other apps', () => {
  const CUSTOMER = { name: 'Asunto Oy Koivurinne', businessId: '1234567-8', app: 'customer-management', id: 'customer:12', url: 'https://customers.example.test/customers/12' };
  let w: World;
  let boss: Person;
  let bossSuite: Suite, memberSuite: Suite, strangerSuite: Suite, adminSuite: Suite;
  let club: number, internal: number, typed: number, done: number, archived: number;
  beforeAll(async () => {
    w = await ssoWorld(provider.get());
    boss = await w.person('Boss', 'manager');
    club = await make(boss, '/api/projects', { name: 'Club room 50 %', status: 'active', startDate: '2027-01-04', endDate: '2027-03-31', billable: true, hourlyRate: 62, budget: 7460, customer: CUSTOMER });
    internal = await make(boss, '/api/projects', { name: 'Internal work' });
    typed = await make(boss, '/api/projects', { name: 'Typed customer', customer: { name: 'Koivurinne Two', businessId: ' 1234567-8' } });
    done = await make(boss, '/api/projects', { name: 'Done', status: 'completed', customer: { name: CUSTOMER.name } });
    archived = await make(boss, '/api/projects', { name: 'Archived', customer: { name: 'A', app: 'customer-management', id: 'customer:12' } });
    expect((await boss.api('POST', `/api/projects/${archived}/archive`)).status).toBe(204);
    await make(boss, `/api/projects/${club}/members`, { name: 'Member', email: 'member@example.com' });
    [bossSuite, memberSuite, strangerSuite, adminSuite] = await Promise.all([
      suite(w, provider.get(), claims('boss', 'manager')),
      suite(w, provider.get(), claims('member', 'employee'), 'fi'),
      suite(w, provider.get(), claims('stranger', 'manager')),
      suite(w, provider.get(), claims('admin', 'admin')),
    ]);
  });
  const names = (res: { body: { items: { name: string }[] } }) => res.body.items.map((i) => i.name);

  it('have what the contract asks, and money only for those who see it', async () => {
    const item = {
      id: `project:${club}`,
      code: 'P-2026-001',
      name: 'Club room 50 %',
      status: 'active',
      startDate: '2027-01-04',
      endDate: '2027-03-31',
      billable: true,
      hourlyRate: '62.00',
      currency: 'EUR',
      customer: { app: 'customer-management', id: 'customer:12', name: 'Asunto Oy Koivurinne', businessId: '1234567-8' },
      origin: null,
      url: `${PUBLIC_URL}/projects/${club}`,
    };
    expect((await bossSuite('GET', '/projects?q=club')).body).toEqual({ contract: 1, app: 'project-management', name: 'Project Management', items: [item] });
    expect((await memberSuite('GET', '/projects?q=p-2026')).body).toEqual({ contract: 1, app: 'project-management', name: 'Projektinhallinta', items: [{ ...item, hourlyRate: null }] });
    expect((await bossSuite('GET', `/projects?ids=project:${typed}`)).body.items[0].customer).toEqual({ name: 'Koivurinne Two', businessId: '1234567-8' });
    expect((await bossSuite('GET', `/projects?ids=project:${internal}`)).body.items[0]).toMatchObject({ customer: null, billable: false, startDate: null, hourlyRate: null });
  });

  it('a search finds planned and active ones, and ids every one that the person may open', async () => {
    expect(names(await bossSuite('GET', '/projects'))).toEqual(['Club room 50 %', 'Internal work', 'Typed customer']);
    expect(names(await bossSuite('GET', '/projects?q=KOIVURINNE'))).toEqual(['Club room 50 %', 'Typed customer']);
    expect(names(await bossSuite('GET', '/projects?q=%25'))).toEqual(['Club room 50 %']);
    expect(names(await bossSuite('GET', '/projects?limit=1'))).toHaveLength(1);
    const ids = `/projects?ids=project:${done},project:${archived},project:${club},project:999999,invoice:1`;
    expect((await bossSuite('GET', ids)).body.items.map((i: { name: string; status: string }) => [i.name, i.status])).toEqual([['Archived', 'archived'], ['Club room 50 %', 'active'], ['Done', 'completed']]);
    expect(names(await memberSuite('GET', ids))).toEqual(['Club room 50 %']);
    expect(names(await strangerSuite('GET', ids))).toEqual([]);
    expect(names(await adminSuite('GET', ids))).toHaveLength(3);
    const many = Array.from({ length: 51 }, (_, i) => `project:${i + 1}`).join(',');
    for (const query of ['limit=0', 'limit=51', 'limit=x', `q=${'a'.repeat(101)}`, 'ids=', 'ids=a%20b', `ids=${many}`]) {
      expect((await bossSuite('GET', `/projects?${query}`)).status, query).toBe(400);
    }
  });

  it('a customer has the projects that refer to it or have its business ID, never those with only its name', async () => {
    const { body } = await bossSuite('GET', '/customer-records?customer=customer:12&businessId=1234567-8%20');
    expect(body).toMatchObject({ contract: 1, app: 'project-management', name: 'Project Management', total: 3 });
    expect(body.items[0]).toEqual({ id: `project:${club}`, kind: 'project', title: 'P-2026-001 Club room 50 %', status: 'active', statusText: 'Active', date: '2027-01-04', url: `${PUBLIC_URL}/projects/${club}` });
    expect(body.items.map((i: { id: string; date: string }) => [i.id, i.date])).toEqual([[`project:${club}`, '2027-01-04'], [`project:${archived}`, '2026-12-28'], [`project:${typed}`, '2026-12-28']]);
    expect((await bossSuite('GET', '/customer-records?customer=customer:12&limit=1')).body).toMatchObject({ total: 2, items: [{ id: `project:${club}` }] });
    expect((await memberSuite('GET', '/customer-records?customer=customer:12&businessId=1234567-8')).body).toMatchObject({ total: 1, items: [{ statusText: 'Käynnissä' }] });
    expect((await strangerSuite('GET', '/customer-records?customer=customer:12&businessId=1234567-8')).body).toMatchObject({ total: 0, items: [] });
    // No amounts.
    expect(JSON.stringify(body)).not.toMatch(/62|7460/);
    for (const query of ['', '?customer=a%20b', '?customer=customer:1&limit=51', `?customer=customer:1&businessId=${'1'.repeat(51)}`]) {
      expect((await bossSuite('GET', `/customer-records${query}`)).status, query).toBe(400);
    }
  });

  it('a customer has also the projects of its other records', async () => {
    const other = await make(boss, '/api/projects', { name: 'From a quotation', customer: { name: 'B', app: 'quotation-calculator', id: 'customer:3' } });
    const merged = await make(boss, '/api/projects', { name: 'Of the merged one', customer: { name: 'C', app: 'customer-management', id: 'customer:8' } });
    const ask = async (refs: string, as = bossSuite, more = '') => {
      const { status, body } = await as('GET', `/customer-records?customer=customer:12${more}&refs=${refs}`);
      expect(status, refs).toBe(200);
      expect(body.items, refs).toHaveLength(body.total);
      return body.items.map((i: { id: string }) => Number(i.id.split(':')[1])).sort((a: number, b: number) => a - b);
    };
    const own = [club, archived].sort((a, b) => a - b);
    expect(await ask('')).toEqual(own);
    expect(await ask('quotation-calculator/customer:3')).toEqual([...own, other]);
    expect(await ask('quotation-calculator%2Fcustomer%3A3%2Ccustomer-management%2Fcustomer%3A8')).toEqual([...own, other, merged]);
    // A project that belongs for several reasons is there once.
    expect(await ask('customer-management/customer:12,customer-management/customer:12', bossSuite, '&businessId=1234567-8')).toEqual([...own, typed].sort((a, b) => a - b));
    // The same id in another app is another record.
    const list = (count: number) => Array.from({ length: count }, (_, i) => `timesheet/customer:${i + 1}`).join(',');
    expect(await ask('contract-reminder/customer:3,quotation-calculator/customer:8,quotation-calculator/customer:33')).toEqual(own);
    expect(await ask(list(50))).toEqual(own);
    // Only what the person may open.
    expect(await ask('quotation-calculator/customer:3', memberSuite)).toEqual([club]);
    expect(await ask('quotation-calculator/customer:3', strangerSuite)).toEqual([]);
    for (const refs of ['customer:3', 'quotation-calculator/', '/customer:3', 'Quotation/customer:3', 'quotation-calculator/customer%203', 'quotation-calculator/customer:3/4', 'quotation-calculator/customer:3%0A', 'quotation-calculator/customer:3,', list(51), 'a/b&refs=a/c']) {
      expect((await bossSuite('GET', `/customer-records?customer=customer:12&refs=${refs}`)).status, refs).toBe(400);
    }
  });
});

describe('a project from another app', () => {
  const DRAFT = {
    name: 'Club room renovation',
    customer: { app: 'customer-management', id: 'customer:12', name: 'Asunto Oy Koivurinne', businessId: '1234567-8', contactPerson: 'Anna Laine', email: 'anna.laine@example.com', phone: '050 555 0110', address: 'Koivurinteentie 4\n02100 Espoo' },
    startDate: '2027-01-04',
    endDate: null,
    budget: { amount: '7460.00', currency: 'EUR' },
    tasks: [{ title: 'Demolition', estimatedHours: '16.00' }, { title: 'Painting', estimatedHours: null }],
    notes: 'Work from 8 to 16.',
    source: { app: 'quotation-calculator', id: 'quote:42', title: 'Q-2026-0042 Club room renovation', url: 'https://quotes.example.test/quotes/42' },
    later: 'A field of a later version',
  };
  const key = (value: string) => ({ 'idempotency-key': value });
  let w: World;
  let bossSuite: Suite, otherSuite: Suite, adminSuite: Suite;
  beforeAll(async () => {
    w = await ssoWorld(provider.get());
    [bossSuite, otherSuite, adminSuite] = await Promise.all([suite(w, provider.get(), claims('boss', 'manager')), suite(w, provider.get(), claims('other', 'manager'), 'fi'), suite(w, provider.get(), claims('admin', 'admin'))]);
  });
  const count = async () => (await w.db.query('SELECT 1 FROM projects')).rows.length;
  const post = (s: Suite, body: object, k?: string) => s('POST', '/project-drafts', body, k ? key(k) : {});

  it('is planned, belongs to the person, and the same request makes it only once', async () => {
    const [first, second] = await Promise.all([post(bossSuite, DRAFT, 'quotation-calculator:quote:42:project'), post(bossSuite, DRAFT, 'quotation-calculator:quote:42:project')]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    const [made, again] = first.status === 201 ? [first, second] : [second, first];
    const id = Number(made.body.draft.id.split(':')[1]);
    expect(made.body).toEqual({ contract: 1, app: 'project-management', draft: { id: `project:${id}`, code: 'P-2026-001', title: DRAFT.name, status: 'planned', url: `${PUBLIC_URL}/projects/${id}` } });
    expect(again).toMatchObject({ body: made.body, headers: { 'idempotent-replayed': 'true' } });
    expect(await count()).toBe(1);

    await w.db.query("UPDATE users SET password_hash = NULL WHERE email = 'boss@example.com'");
    const admin = await w.person('Second', 'admin');
    expect((await admin.api('GET', `/api/projects/${id}`)).body).toMatchObject({
      code: 'P-2026-001',
      status: 'planned',
      ownerName: 'boss Test',
      startDate: '2027-01-04',
      billable: true,
      customer: { ...DRAFT.customer, url: '' },
      source: DRAFT.source,
      money: { budget: 7460, hourlyRate: null, currency: 'EUR' },
      tasks: [{ title: 'Demolition', estimatedHours: 16, status: 'todo' }, { title: 'Painting', estimatedHours: null }],
      notes: [{ text: 'Work from 8 to 16.', authorName: 'boss Test' }],
    });
    // The other apps see where it came from, by the project and not by the answer of the draft.
    expect((await bossSuite('GET', `/projects?ids=project:${id}`)).body.items[0].origin).toEqual({ app: 'quotation-calculator', id: 'quote:42' });
  });

  it('the same key with another request is refused', async () => {
    expect(await post(bossSuite, { ...DRAFT, name: 'Another' }, 'quotation-calculator:quote:42:project')).toMatchObject({ status: 422, body: { error: 'idempotency_key_reused' } });
    // A key belongs to the person who used it.
    expect((await post(otherSuite, { ...DRAFT, source: { ...DRAFT.source, id: 'quote:7' } }, 'quotation-calculator:quote:42:project')).status).toBe(201);
  });

  it('the same record is not made into a second project unless the person wants it', async () => {
    const before = await count();
    expect(await post(bossSuite, DRAFT, 'another-key')).toMatchObject({ status: 409, body: { error: 'already_exists', existing: { title: DRAFT.name, url: `${PUBLIC_URL}/projects/1`, id: 'project:1' } } });
    // Someone who may not open it is not told more.
    const hidden = await post(otherSuite, DRAFT);
    expect(hidden).toMatchObject({ status: 409, body: { error: 'already_exists', message: 'Tästä on jo projekti.' } });
    expect(hidden.body.existing).toBeUndefined();
    expect((await post(adminSuite, DRAFT)).body.existing).toMatchObject({ id: 'project:1' });
    expect(await count()).toBe(before);
    // The refused key can be used again.
    expect((await post(bossSuite, { ...DRAFT, repeat: true }, 'another-key')).status).toBe(201);
    expect((await post(bossSuite, { ...DRAFT, repeat: true }, 'another-key')).status).toBe(200);
    expect(await count()).toBe(before + 1);
  });

  it('needs only a name and a source', async () => {
    const res = await post(adminSuite, { name: 'Small', source: { ...DRAFT.source, id: 'quote:1' } });
    expect(res.status).toBe(201);
    expect((await adminSuite('GET', `/projects?ids=${res.body.draft.id}`)).body.items[0]).toMatchObject({ customer: null, billable: false, startDate: null });
  });

  it('what does not fit is refused, and nothing is made', async () => {
    const before = await count();
    const fresh = { ...DRAFT, source: { ...DRAFT.source, id: 'quote:9' } };
    const wrong: object[] = [
      { ...fresh, name: ' ' },
      { ...fresh, name: 'x'.repeat(201) },
      { ...fresh, name: undefined },
      { ...fresh, source: undefined },
      { ...fresh, source: { ...fresh.source, url: 'javascript:alert(1)' } },
      { ...fresh, source: { ...fresh.source, app: 'Not An App' } },
      { ...fresh, customer: { name: '' } },
      { ...fresh, startDate: '2027-02-30' },
      { ...fresh, startDate: '2027-02-02', endDate: '2027-02-01' },
      { ...fresh, budget: { amount: 7460, currency: 'EUR' } },
      { ...fresh, budget: { amount: '-1.00', currency: 'EUR' } },
      { ...fresh, tasks: [{ title: 'x', estimatedHours: '1,5' }] },
      { ...fresh, tasks: Array.from({ length: 101 }, () => ({ title: 'x' })) },
      { ...fresh, notes: 'x'.repeat(10_001) },
      { ...fresh, repeat: 'yes' },
    ];
    for (const [i, body] of wrong.entries()) expect([i, await post(bossSuite, body)]).toMatchObject([i, { status: 400, body: { error: 'validation' } }]);
    expect(await post(bossSuite, fresh, 'a key with spaces')).toMatchObject({ status: 400 });
    expect(await post(bossSuite, [fresh])).toMatchObject({ status: 400, body: { error: 'invalid_json' } });
    const token = await provider.get().sign(claims('boss', 'manager'));
    const raw = await w.app.inject({ method: 'POST', url: '/api/suite/project-drafts', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'accept-language': 'fi' }, payload: '{"name":' });
    expect([raw.statusCode, raw.json()]).toMatchObject([400, { error: 'invalid_json', message: 'Pyynnön sisällön pitää olla JSON-olio.' }]);
    expect(await count()).toBe(before);
  });
});

describe('what the dashboard shows', () => {
  let w: World;
  let boss: Person, worker: Person;
  let project: number, other: number, late: number, today: number, second: number;
  const suites = {} as Record<'boss' | 'worker' | 'admin' | 'stranger', Suite>;
  type Item = { id: string; title: string; mine: boolean; time: string; allDay: boolean };
  const items = async (s: Suite, path: string): Promise<Item[]> => {
    const res = await s('GET', path);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.items;
  };
  const ids = async (s: Suite, path: string) => (await items(s, path)).map((i) => i.id);

  beforeAll(async () => {
    // Monday 28 December 2026, 12 o'clock in Helsinki.
    w = await ssoWorld(provider.get());
    boss = await w.person('Boss', 'manager');
    worker = await w.person('Worker', 'employee');
    const admin = await w.person('Admin', 'admin');
    project = await make(boss, '/api/projects', { name: 'Renovation', status: 'active', startDate: '2026-12-01', endDate: '2027-01-20', hourlyRate: 61, budget: 7461 });
    const member = await make(boss, `/api/projects/${project}/members`, { userId: worker.userId });
    const second_ = await make(boss, `/api/projects/${project}/members`, { name: 'No Account' });
    const task = (title: string, body: object) => make(boss, `/api/projects/${project}/tasks`, { title, ...body });
    late = await task('Order the paint', { assigneeId: member, dueDate: '2026-12-21' });
    today = await task('Primer', { assigneeId: member, dueDate: '2026-12-28' });
    second = await task('Someone else', { assigneeId: second_, dueDate: '2026-12-30' });
    await task('Without a date', { assigneeId: member });
    await make(boss, `/api/projects/${project}/milestones`, { name: 'Half', dueDate: '2027-01-02' });
    // A project of others, which only the administrator sees.
    other = await make(admin, '/api/projects', { name: 'Secret plans', status: 'planned' });
    await make(admin, `/api/projects/${other}/tasks`, { title: 'Secret task', dueDate: '2026-12-20' });
    // Nothing waits in a project that is on hold.
    const hold = await make(boss, '/api/projects', { name: 'On hold', status: 'on_hold' });
    await make(boss, `/api/projects/${hold}/tasks`, { title: 'Waits', dueDate: '2026-12-20' });
    for (const [name, role] of [['boss', 'manager'], ['worker', 'employee'], ['admin', 'admin'], ['stranger', 'manager']] as const) suites[name] = await suite(w, provider.get(), claims(name, role), name === 'worker' ? 'fi' : 'en');
  });

  it('the numbers are those of the person\'s own pages', async () => {
    expect((await suites.boss('GET', '/summary')).body).toEqual({
      contract: 1,
      app: 'project-management',
      items: [
        { id: 'overdue', label: 'Overdue', value: 1, tone: 'danger', url: `${PUBLIC_URL}/deadlines` },
        { id: 'due_today', label: 'Due today', value: 1, tone: 'warning', url: `${PUBLIC_URL}/deadlines` },
        { id: 'own_tasks', label: 'Own open tasks', value: 0, tone: 'neutral', url: `${PUBLIC_URL}/` },
        { id: 'active_projects', label: 'Active projects', value: 1, tone: 'neutral', url: `${PUBLIC_URL}/projects?status=active` },
      ],
    });
    expect((await suites.worker('GET', '/summary')).body.items.map((i: { label: string; value: number }) => [i.label, i.value])).toEqual([['Myöhässä', 1], ['Määräpäivä tänään', 1], ['Omat avoimet tehtävät', 3], ['Käynnissä olevat projektit', 1]]);
    expect((await suites.stranger('GET', '/summary')).body.items.map((i: { value: number }) => i.value)).toEqual([0, 0, 0, 0]);
  });

  it('overdue and due today are the same items in the numbers, the whole agenda and the page, for each role', async () => {
    for (const name of ['boss', 'worker', 'admin', 'stranger'] as const) {
      const [overdue, dueToday] = (await suites[name]('GET', '/summary')).body.items.map((i: { value: number }) => i.value);
      expect([name, (await ids(suites[name], '/agenda?from=2026-10-01&to=2026-12-27&scope=all')).length]).toEqual([name, overdue]);
      expect([name, (await ids(suites[name], '/agenda?from=2026-12-28&to=2026-12-28&scope=all')).length]).toEqual([name, dueToday]);
    }
    const page = (await boss.api('GET', '/api/deadlines')).body.items as { kind: string; id: number; dueDate: string }[];
    expect(page.filter((i) => i.dueDate <= '2026-12-28').map((i) => `${i.kind}:${i.id}`)).toEqual([`task:${late}`, `task:${today}`]);
  });

  it('the agenda has the person\'s own, with a mark, and everything only when it is asked for', async () => {
    const range = 'from=2026-12-01&to=2027-02-28';
    const own = await items(suites.worker, `/agenda?${range}`);
    expect(own.map((i) => [i.id.split(':')[0], i.title, i.mine])).toEqual([
      ['task', 'Order the paint', true],
      ['task', 'Primer', true],
      ['milestone', 'Välitavoite: Half', false],
      ['project_end', 'Projekti päättyy: Renovation', false],
    ]);
    expect(own[0]).toMatchObject({ kind: 'agenda', time: '2026-12-21T00:00:00+02:00', allDay: true, detail: 'Renovation, worker Test', tone: 'danger', url: `${PUBLIC_URL}/projects/${project}` });
    expect(await ids(suites.worker, `/agenda?${range}&scope=all`)).toContain(`task:${second}`);
    // The own list of an owner has no tasks of others, and an unknown scope gives the own list.
    expect((await items(suites.boss, `/agenda?${range}`)).map((i) => [i.id.split(':')[0], i.mine])).toEqual([['milestone', true], ['project_end', true]]);
    expect(await ids(suites.admin, `/agenda?${range}&scope=something`)).toEqual([]);
    expect(await ids(suites.admin, `/agenda?${range}&scope=all`)).toHaveLength(6);
    expect(await ids(suites.stranger, `/agenda?${range}&scope=all`)).toEqual([]);
  });

  it('something late stays in the agenda on its own day until it is done', async () => {
    const path = '/agenda?from=2026-12-14&to=2026-12-27';
    expect(await ids(suites.worker, path)).toEqual([`task:${late}`]);
    w.clock.now = new Date('2027-01-05T10:00:00Z');
    expect(await ids(suites.worker, path)).toEqual([`task:${late}`]);
    w.clock.now = new Date('2026-12-28T10:00:00Z');
    const assigneeId = (await boss.api('GET', `/api/projects/${project}`)).body.members.find((m: { userId: number | null }) => m.userId === worker.userId).id;
    const extra = await make(boss, `/api/projects/${project}/tasks`, { title: 'Clean', dueDate: '2026-12-22', assigneeId });
    expect(await ids(suites.worker, path)).toEqual([`task:${late}`, `task:${extra}`]);
    expect((await worker.api('PATCH', `/api/tasks/${extra}`, { version: 1, status: 'done' })).status).toBe(204);
    expect(await ids(suites.worker, path)).toEqual([`task:${late}`]);
    // The owner sees what others finished on the day.
    expect((await items(suites.boss, '/feed')).filter((i) => i.id.startsWith('task_done'))).toMatchObject([{ id: `task_done:${extra}`, kind: 'activity', title: 'Task done: Clean', detail: 'Renovation', tone: 'good', time: '2026-12-28T12:00:00+02:00', allDay: false }]);
    // Nobody needs to be told what they did themselves.
    expect((await items(suites.worker, '/feed')).filter((i) => i.id.startsWith('task_done'))).toEqual([]);
  });

  it('the day has its own items at midnight of the time zone', async () => {
    expect((await items(suites.boss, '/feed?date=2026-12-28&tz=America/New_York')).filter((i) => i.allDay).map((i) => [i.title, i.time])).toEqual([['Primer', '2026-12-28T00:00:00-05:00']]);
    expect(await ids(suites.boss, '/feed?date=2026-12-30')).toEqual([`task:${second}`]);
  });

  it('notifications are the person\'s own, newest first', async () => {
    const { body } = await suites.worker('GET', '/notifications');
    expect(body.kinds.map((k: { id: string }) => k.id)).toEqual(['task_assigned', 'task_due', 'member_added']);
    expect(body.items.map((i: { id: string; severity: string }) => [i.id.split(':')[0], i.severity]).sort()).toEqual([
      ['member_added', 'info'],
      ['task_assigned', 'info'],
      ['task_assigned', 'info'],
      ['task_assigned', 'info'],
      ['task_due', 'danger'],
      ['task_due', 'warning'],
    ]);
    expect(body.items.find((i: Item) => i.id === `task_due:${late}`)).toMatchObject({ title: 'Tehtävä on myöhässä: Order the paint', detail: 'Renovation, 21.12.2026', time: '2026-12-28T12:00:00+02:00', url: `${PUBLIC_URL}/projects/${project}` });
    const own = (await suites.boss('GET', '/notifications')).body;
    expect(own.kinds.map((k: { id: string }) => k.id)).toContain('milestone_due');
    expect(own.items).toMatchObject([{ kind: 'milestone_due', severity: 'warning', title: 'Milestone coming up: Half', detail: 'Renovation, 2 Jan 2027' }]);
    expect((await suites.worker('GET', '/notifications?since=2026-12-28T12:01:00%2B02:00')).body.items).toEqual([]);
    // Two days before a due date, and once more when it has passed.
    w.clock.now = new Date('2026-12-29T10:00:00Z');
    expect((await suites.worker('GET', '/notifications?since=2026-12-28T12:01:00%2B02:00')).body.items).toMatchObject([{ id: `task_due:${today}`, severity: 'danger', time: '2026-12-29T00:00:00+02:00' }]);
    w.clock.now = new Date('2026-12-28T10:00:00Z');
    expect((await suites.stranger('GET', '/notifications')).body.items).toEqual([]);
  });

  it('nothing tells of money or of projects that the person may not open', async () => {
    for (const name of ['boss', 'worker', 'stranger'] as const) {
      for (const path of ['/summary', '/feed', '/agenda?from=2026-12-01&to=2027-02-28&scope=all', '/notifications']) {
        expect(JSON.stringify((await suites[name]('GET', path)).body)).not.toMatch(/secret|7461/i);
      }
    }
  });

  it('a wrong date, time zone, range or time is refused', async () => {
    for (const path of [
      '/feed?date=2026-02-30',
      '/feed?tz=Mars/Base',
      '/feed?tz=%2B02:00',
      '/agenda',
      '/agenda?from=2026-12-28',
      '/agenda?from=2026-12-28&to=2026-12-27',
      '/agenda?from=2026-01-01&to=2026-12-31',
      '/notifications?since=yesterday',
    ]) {
      expect(await suites.worker('GET', path), path).toMatchObject({ status: 400, body: { error: 'validation' } });
    }
  });
});

it('a day begins at the right moment in every time zone', () => {
  const start = (date: string, zone: string) => rfc3339(startOfDay(date, zone), zone);
  expect(start('2026-07-01', 'Europe/Helsinki')).toBe('2026-07-01T00:00:00+03:00');
  expect(start('2026-10-25', 'Europe/Helsinki')).toBe('2026-10-25T00:00:00+03:00');
  expect(start('2026-03-29', 'Europe/Helsinki')).toBe('2026-03-29T00:00:00+02:00');
  expect(start('2026-03-30', 'Europe/Helsinki')).toBe('2026-03-30T00:00:00+03:00');
  expect(start('2026-01-01', 'Asia/Kolkata')).toBe('2026-01-01T00:00:00+05:30');
  expect(start('2026-01-01', 'Pacific/Kiritimati')).toBe('2026-01-01T00:00:00+14:00');
  // The clocks skipped midnight that day.
  expect(start('2018-11-04', 'America/Sao_Paulo')).toBe('2018-11-04T01:00:00-02:00');
});

describe('example data', () => {
  it('can be added, replaced and removed without touching anything real', async () => {
    const w = await ssoWorld(provider.get());
    const boss = await w.person('Boss', 'manager');
    const real = await make(boss, '/api/projects', { name: 'Real', code: 'DEMO-001' });
    const [en, fi] = [await suite(w, provider.get(), claims('admin', 'admin')), await suite(w, provider.get(), claims('admin', 'admin'), 'fi')];
    const codes = async () => (await w.db.query<{ code: string }>('SELECT code FROM projects WHERE demo ORDER BY id')).rows.map((p) => p.code);
    const before = (await boss.api('GET', `/api/projects/${real}`)).body;

    expect((await en('GET', '/demo')).body).toEqual({ contract: 1, app: 'project-management', demo: { present: false, items: 0 } });
    const added = await en('POST', '/demo?tz=Europe/Helsinki');
    expect(added.body.demo.present).toBe(true);
    expect(added.body.demo.items).toBeGreaterThan(30);
    expect(await codes()).toEqual(['DEMO-002', 'DEMO-003', 'DEMO-004', 'DEMO-005']);
    // Again and in another language: the same amount in the place of the first, at a new address.
    const again = (await fi('POST', '/demo')).body;
    expect(again.demo.items).toBe(added.body.demo.items);
    expect(again.demo.records).not.toEqual(added.body.demo.records);
    expect(await codes()).toEqual(['ESIM-001', 'ESIM-002', 'ESIM-003', 'ESIM-004']);
    // The dashboard has something to show at once, and nobody can sign in as the invented people.
    const numbers = (await en('GET', '/summary')).body.items as { value: number }[];
    expect(numbers.every((i) => i.value > 0)).toBe(true);
    expect((await w.db.query("SELECT 1 FROM members m JOIN projects p ON p.id = m.project_id WHERE p.demo AND m.user_id IS NULL AND m.email NOT LIKE '%@demo.invalid'")).rows).toEqual([]);
    // A manager has one of them to run.
    expect((await boss.api('GET', '/api/projects')).body.items.map((p: { name: string }) => p.name)).toEqual(['Kerhohuoneen remontti', 'Real']);

    expect((await en('DELETE', '/demo')).body.demo).toEqual({ present: false, items: 0 });
    expect((await boss.api('GET', `/api/projects/${real}`)).body).toEqual(before);
    expect((await w.db.query('SELECT 1 FROM projects')).rows).toHaveLength(1);
    expect((await w.db.query("SELECT action FROM audit_log WHERE action LIKE 'suite.%' ORDER BY id")).rows.map((r) => r.action)).toEqual(['suite.demo_add', 'suite.demo_add', 'suite.demo_remove']);
  });

  it('is the same story as in the other apps', async () => {
    const w = await ssoWorld(provider.get());
    const admin = await suite(w, provider.get(), claims('admin', 'admin'));
    await admin('POST', '/demo');
    const today = (await admin('GET', '/feed')).body.date as string;
    const { rows } = await w.db.query(
      'SELECT name, status, start_date - $1::date AS start, end_date - $1::date AS end, budget, customer_name AS customer, customer_business_id AS "businessId" FROM projects WHERE demo AND customer_name IS NOT NULL ORDER BY id',
      [today],
    );
    // The sum of the quotation, and the days of the contract made from it.
    expect(rows[0]).toEqual({ name: 'Club room renovation', status: 'active', start: 14, end: 42, budget: 4510.8, customer: 'Koivurinne Housing Company', businessId: '0000001-9' });
    expect(rows[1]).toMatchObject({ customer: 'Koivurinne Housing Company', businessId: '0000001-9' });
    // Customer Management finds the projects by the business ID, as it does real ones.
    expect((await admin('GET', '/customer-records?customer=customer:1&businessId=0000001-9')).body.total).toBe(2);
  });

  it('gives the page of the club room renovation, and links it to the other apps', async () => {
    const w = await ssoWorld(provider.get());
    const boss = await w.person('Boss', 'manager');
    const real = await make(boss, '/api/projects', { name: 'Club room renovation', customer: { name: 'Koivurinne Housing Company' } });
    const before = (await boss.api('GET', `/api/projects/${real}`)).body;
    const links = {
      'customer-koivurinne': 'https://customers.example.com/customers/1',
      'quotation-clubroom': 'https://quotes.example.com/quotes/4',
      'contract-clubroom': 'https://contracts.example.com/contracts/9',
      'invoice-clubroom': 'https://invoices.example.com/invoices/7',
      'onboarding-antti': 'https://onboarding.example.com/plans/3',
    };
    for (const [lang, name, titles] of [
      ['en', 'Club room renovation', ['Draft of the contract', 'Invoice for the first part']],
      ['fi', 'Kerhohuoneen remontti', ['Sopimuksen luonnos', '1. osan lasku']],
    ] as const) {
      const admin = await suite(w, provider.get(), claims('admin', 'admin'), lang);
      const added = (await admin('POST', '/demo')).body.demo;
      const id = Number(/^https:\/\/projects\.example\.test\/projects\/(\d+)$/.exec(added.records['project-clubroom'])?.[1]);
      expect((await admin('GET', '/demo')).body.demo).toEqual(added);
      const page = async () => (await boss.api('GET', `/api/projects/${id}`)).body;
      // An address that does not tell which record it is of links nothing.
      await admin('PUT', '/demo/links', { links: { 'quotation-clubroom': 'https://quotes.example.com/', 'customer-koivurinne': 'https://customers.example.com/customers' } });
      expect(await page()).toMatchObject({ name, source: null, links: [] });

      const answer = await admin('PUT', '/demo/links', { links });
      expect(answer).toMatchObject({ status: 200, body: { contract: 1, app: 'project-management', demo: { present: true, records: added.records } } });
      const linked = await page();
      // The ids are the real ones, so that Customer Management finds the project also by its own id.
      expect((await admin('GET', '/customer-records?customer=customer:1')).body.total).toBe(2);
      expect(linked).toMatchObject({
        customer: { app: 'customer-management', id: 'customer:1', url: links['customer-koivurinne'] },
        source: { app: 'quotation-calculator', id: 'quote:4', title: name, url: links['quotation-clubroom'] },
        links: [{ title: titles[0], url: links['contract-clubroom'] }, { title: titles[1], url: links['invoice-clubroom'] }],
      });
      // The same again changes nothing, and what is not told stays.
      expect((await admin('PUT', '/demo/links', { links })).body).toEqual(answer.body);
      await admin('PUT', '/demo/links', { links: {} });
      expect(await page()).toEqual(linked);
      const moved = 'https://invoices.example.com/invoices/8';
      await admin('PUT', '/demo/links', { links: { 'invoice-clubroom': moved } });
      expect((await page()).links.map((l: { url: string }) => l.url)).toEqual([links['contract-clubroom'], moved]);
    }
    // A real project of the same name is left alone, and a project that is gone has no address.
    expect((await boss.api('GET', `/api/projects/${real}`)).body).toEqual(before);
    const admin = await suite(w, provider.get(), claims('admin', 'admin'));
    await w.db.query("DELETE FROM projects WHERE demo AND name = 'Kerhohuoneen remontti'");
    expect((await admin('PUT', '/demo/links', { links })).body.demo).toEqual({ present: true, items: expect.any(Number) as number });
  });

  it('refuses links of another shape', async () => {
    const w = await ssoWorld(provider.get());
    const admin = await suite(w, provider.get(), claims('admin', 'admin'), 'fi');
    await admin('POST', '/demo');
    const many = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`key-${i}`, 'https://a.example.com/']));
    for (const body of [{}, [], { links: null }, { links: [] }, { links: { a: 1 } }, { links: { a: 'javascript:alert(1)' } }, { links: { a: '/projects/1' } }, { links: { a: `https://a.example.com/${'x'.repeat(2000)}` } }, { links: many(101) }]) {
      expect(await admin('PUT', '/demo/links', body)).toMatchObject({ status: 400, body: { error: 'validation', message: 'Osa tiedoista ei kelpaa.' } });
    }
    expect((await admin('PUT', '/demo/links', { links: many(100) })).status).toBe(200);
    expect((await w.db.query("SELECT 1 FROM projects WHERE customer_app IS NOT NULL OR source_app IS NOT NULL UNION ALL SELECT 1 FROM links")).rows).toEqual([]);
  });
});
