// The other apps of Business Suite, as fakes on this computer that answer what each test wants.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { claims, PUBLIC_URL, signIn, ssoWorld, useProvider } from './sso-helpers.ts';
import { make, type World } from './helpers.ts';

const provider = useProvider();
const TOKENS = { accessToken: 'token-1', refreshToken: 'refresh-1', expiresIn: 3600 };

interface Asked {
  method: string;
  path: string;
  token: string | undefined;
  lang: string | undefined;
  key: string | string[] | undefined;
  body: unknown;
}
type Answer = (asked: Asked, res: ServerResponse) => void;
/** What each fake app answers, by its place in the address. */
const answers: Record<string, Answer> = {};
const asked: Asked[] = [];
let server: Server;
let base: string;
beforeAll(async () => {
  server = createServer((req: IncomingMessage, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const [, app = '', path = ''] = /^\/([^/]+)\/api\/suite(.*)$/.exec(req.url ?? '') ?? [];
      const question = { method: req.method!, path, token: req.headers.authorization, lang: req.headers['accept-language'], key: req.headers['idempotency-key'], body: body ? JSON.parse(body) : null };
      asked.push(question);
      const answer = new Map(Object.entries(answers)).get(app);
      if (typeof answer === 'function') answer(question, res);
      else res.writeHead(404).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  return new Promise((done) => server.close(done));
});
beforeEach(() => {
  asked.length = 0;
  for (const app of Object.keys(answers)) delete answers[app];
});

const json = (body: unknown, status = 200): Answer => (_q, res) => void res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
const status = (code: number): Answer => (_q, res) => void res.writeHead(code, { 'Content-Type': 'application/json' }).end('{"error":"x"}');

async function start() {
  const w = await ssoWorld(provider.get(), {
    SUITE_DIRECTORY_URL: `${base}/customers, ${base}/quotes`,
    SUITE_PEOPLE_URL: `${base}/staff`,
    SUITE_HOURS_URL: `${base}/timesheet`,
    SUITE_PROJECT_INVOICES_URL: `${base}/invoices`,
    SUITE_TASK_URLS: `${base}/checklists,${base}/onboarding`,
  });
  const { api } = await signIn(w, provider.get(), claims('maija', 'manager'), { tokens: TOKENS });
  const id = await make({ api }, '/api/projects', { name: 'Renovation', status: 'active', hourlyRate: 60 });
  return { w, api, id };
}

describe('another app that does not answer properly', () => {
  let started: Awaited<ReturnType<typeof start>>;
  beforeAll(async () => {
    started = await start();
  });

  const good = { contract: 1, app: 'customer-management', name: 'CM', items: [{ id: 'customer:1', name: 'Good Oy' }] };
  const wrong: [string, Answer, string][] = [
    ['closes the connection', (_q, res) => void res.destroy(), 'unavailable'],
    ['is broken', status(500), 'unavailable'],
    ['asks for a new sign-in', status(401), 'sign_in'],
    ['does not know the person', status(403), 'forbidden'],
    ['does not have the endpoint', status(404), 'unsupported'],
    ['does not take the method', status(405), 'unsupported'],
    ['answers something else than JSON', (_q, res) => void res.end('<html>'), 'unavailable'],
    ['answers with another contract', json({ ...good, contract: 2 }), 'unavailable'],
    ['answers with the wrong types', json({ ...good, items: 'none' }), 'unavailable'],
    ['has an id that is not one', json({ ...good, app: '../evil' }), 'unavailable'],
    ['sends too much', (_q, res) => void res.end(JSON.stringify({ ...good, filler: 'x'.repeat(1_100_000) })), 'unavailable'],
    ['sends too much without saying how much', (_q, res) => {
      res.write('{"filler":"');
      for (let i = 0; i < 20; i++) res.write('x'.repeat(100_000));
      res.end('"}');
    }, 'unavailable'],
    ['sends the caller elsewhere', (_q, res) => void res.writeHead(302, { Location: `${base}/secret/api/suite/x` }).end(), 'unavailable'],
  ];
  it.each(wrong)('%s: the others are still shown, and the person is told', async (_name, bad, state) => {
    answers.customers = bad;
    answers.quotes = json({ contract: 1, app: 'quotation-calculator', name: 'x', items: [{ id: 'customer:9', name: 'From Quotes' }] });
    answers.staff = answers.timesheet = answers.invoices = answers.checklists = bad;
    const { api, id } = started;
    const customers = (await api('GET', '/api/lookup/customers?q=oy')).body;
    expect(customers).toMatchObject([{ app: null, name: '127.0.0.1', state, items: [] }, { app: 'quotation-calculator', name: 'Quotation Calculator', state: 'ok', items: [{ name: 'From Quotes' }] }]);
    expect((await api('GET', '/api/lookup/people?q=a')).body).toMatchObject([{ name: 'Staff Manager', state, items: [] }]);
    expect((await api('GET', `/api/projects/${id}/hours`)).body).toMatchObject({ name: 'Timesheet', state, sums: null });
    expect((await api('GET', `/api/projects/${id}/invoices`)).body).toMatchObject({ name: 'Invoicing', state, sums: null });
    expect((await api('GET', '/api/task-targets')).body[0]).toMatchObject({ app: null, state, items: [] });
    // The project works all the same, and the token went nowhere else.
    expect((await api('GET', `/api/projects/${id}`)).body.name).toBe('Renovation');
    expect(asked.some((a) => a.path.includes('/x'))).toBe(false);
  });

  it('is not waited for longer than five seconds', { timeout: 12_000 }, async () => {
    answers.timesheet = () => undefined;
    const before = Date.now();
    expect((await started.api('GET', `/api/projects/${started.id}/hours`)).body).toMatchObject({ state: 'unavailable', sums: null });
    expect(Date.now() - before).toBeLessThan(8_000);
  });

  it('the log tells which app it was, but not what was searched for', () => {
    const log = started.w.logs.join('');
    expect(log).toContain(`${base}/customers/api/suite/directory`);
    expect(log).not.toMatch(/token-1|q=oy/);
  });
});

describe('customers and people', () => {
  it('are asked with the person\'s own token and language, and only what fits is used', async () => {
    const { api } = await start();
    const full = { id: 'customer:12', name: 'Asunto Oy Esimerkki', businessId: '1234567-8', contactPerson: 'Anna', email: 'anna@example.com', phone: '040', address: 'Street 1\r\n00100 Helsinki', url: 'https://customers.example.com/customers/12' };
    answers.customers = json({
      contract: 1,
      app: 'customer-management',
      name: 'Ignored',
      items: [full, { id: 'customer:13', name: 'Odd', email: 7, address: null, url: 'javascript:alert(1)', phone: 'x'.repeat(60) }, { id: 'no name' }, { id: 'bad id!', name: 'X' }, 'text'],
    });
    answers.staff = json({ contract: 1, app: 'staff-manager', name: 'x', items: [{ id: 'employee:7', name: 'Aino', email: 'aino@example.com', team: 'Facilities', url: 'https://staff.example.com/employees/7' }] });
    await api('PATCH', '/api/me', { locale: 'fi' });
    const [found] = (await api('GET', '/api/lookup/customers?q=esim%20oy')).body;
    expect(found).toEqual({
      app: 'customer-management',
      name: 'Asiakkuudenhallinta',
      state: 'ok',
      items: [{ ...full, address: 'Street 1\n00100 Helsinki' }, { id: 'customer:13', name: 'Odd', businessId: '', contactPerson: '', email: '', phone: '', address: '', url: '' }],
    });
    expect(asked[0]).toMatchObject({ method: 'GET', path: '/directory?q=esim+oy&limit=20', token: 'Bearer token-1', lang: 'fi' });
    expect((await api('GET', '/api/lookup/people?q=aino')).body[0]).toMatchObject({ app: 'staff-manager', items: [{ id: 'employee:7', team: 'Facilities' }] });
  });

  it('a person who signed in with a password is asked to sign in again', async () => {
    const { w } = await start();
    const local = await w.person('Local', 'manager');
    expect((await local.api('GET', '/api/lookup/customers?q=a')).body).toMatchObject([{ state: 'sign_in' }, { state: 'sign_in' }]);
    expect(asked).toEqual([]);
  });

  it('without the settings there is nothing to ask, and the pages know it', async () => {
    const w = await ssoWorld(provider.get());
    const { api } = await signIn(w, provider.get(), claims('maija', 'manager'), { tokens: TOKENS });
    expect((await api('GET', '/api/auth/status')).body.connections).toEqual({ customers: false, people: false, hours: false, invoices: false, tasks: false });
    expect((await api('GET', '/api/lookup/customers?q=a')).status).toBe(404);
  });
});

describe('the customer of a project, compared with the record it was copied from', () => {
  const REF = { app: 'customer-management', id: 'customer:12' };
  const copy = { name: 'Asunto Oy Esimerkki', businessId: '1234567-8', contactPerson: 'Anna', email: 'anna@example.com', phone: '040', address: 'Street 1' };
  const record = { id: 'customer:12', ...copy, phone: '050', url: 'https://customers.example.com/customers/12' };
  const directory = (items: unknown[], app = 'customer-management') => json({ contract: 1, app, name: 'x', items });
  let w: World, api: Awaited<ReturnType<typeof start>>['api'], id: number;
  beforeAll(async () => {
    ({ w, api } = await start());
    id = await make({ api }, '/api/projects', { name: 'Painting', customer: { ...copy, ...REF } });
  });
  const now = (project = id) => api('GET', `/api/projects/${project}/customer-now`);

  it('is asked by its id, and only the app of the record counts', async () => {
    answers.customers = directory([record]);
    // The same id in another app is another customer.
    answers.quotes = directory([{ ...record, name: 'Somebody Else Oy' }], 'quotation-calculator');
    expect((await now()).body).toEqual({ state: 'ok', name: 'Customer Management', record });
    expect(asked.map((a) => a.path)).toEqual(['/directory?ids=customer%3A12', '/directory?ids=customer%3A12']);
    expect(asked[0]).toMatchObject({ method: 'GET', token: 'Bearer token-1' });
    answers.customers = directory([{ ...record, id: 'partner:1' }], 'contract-reminder');
    expect((await now()).body).toEqual({ state: 'not_connected', name: 'Customer Management', record: null });
  });

  it('after a merge the remaining record is given', async () => {
    answers.customers = directory([{ ...record, id: 'customer:30', name: 'Remaining Oy', mergedFrom: [7, 'customer:9', 'customer:12'] }]);
    expect((await now()).body).toEqual({ state: 'ok', name: 'Customer Management', record: { ...record, id: 'customer:30', name: 'Remaining Oy' } });
  });

  it('an older app that answers with other customers gives nothing to compare with', async () => {
    for (const items of [[{ ...record, id: 'customer:1' }], [record, { ...record, id: 'customer:13' }], [{ ...record, id: 'customer:30', mergedFrom: 'customer:12' }]]) {
      answers.customers = directory(items);
      expect((await now()).body).toEqual({ state: 'unsupported', name: 'Customer Management', record: null });
    }
  });

  it('a record that is gone, and an app that does not answer, are told', async () => {
    answers.customers = directory([]);
    expect((await now()).body).toEqual({ state: 'ok', name: 'Customer Management', record: null });
    answers.quotes = directory([], 'quotation-calculator');
    for (const [answer, state] of [[status(500), 'unavailable'], [status(401), 'sign_in'], [status(403), 'forbidden'], [status(404), 'unsupported'], [json({ contract: 2 }), 'unavailable']] as const) {
      answers.customers = answer;
      expect((await now()).body).toEqual({ state, name: 'Customer Management', record: null });
    }
    expect((await api('GET', `/api/projects/${id}`)).body.customer).toMatchObject(copy);
  });

  it('is not asked for someone who cannot change the project, and not without a record or in the archive', async () => {
    answers.customers = directory([record]);
    const member = await signIn(w, provider.get(), claims('member', 'manager'), { tokens: TOKENS });
    expect((await member.api('GET', `/api/projects/${id}/customer-now`)).status).toBe(404);
    await make({ api }, `/api/projects/${id}/members`, { name: 'Member', email: 'member@example.com' });
    expect((await member.api('GET', `/api/projects/${id}/customer-now`)).status).toBe(403);
    expect((await now(await make({ api }, '/api/projects', { name: 'Typed', customer: copy }))).status).toBe(404);
    expect((await now(await make({ api }, '/api/projects', { name: 'Internal' }))).status).toBe(404);
    const old = await make({ api }, '/api/projects', { name: 'Old', customer: { ...copy, ...REF } });
    await api('POST', `/api/projects/${old}/archive`);
    expect((await now(old)).status).toBe(404);
    expect(asked).toEqual([]);
  });

  it('the current details are taken with an ordinary change: checked, audited and refused when somebody was faster', async () => {
    answers.customers = directory([record]);
    const project = await make({ api }, '/api/projects', { name: 'Floor', customer: { ...copy, ...REF } });
    const { body } = await now(project);
    const customer = { ...body.record, app: 'customer-management' };
    expect((await api('PATCH', `/api/projects/${project}`, { customer, version: 1 })).status).toBe(204);
    expect((await api('GET', `/api/projects/${project}`)).body).toMatchObject({ version: 2, customer });
    expect((await w.db.query("SELECT fields FROM audit_log WHERE action = 'project.update' AND entity_id = $1", [project])).rows).toEqual([{ fields: ['customer'] }]);
    expect((await api('PATCH', `/api/projects/${project}`, { customer: { ...customer, phone: '1' }, version: 1 })).body.error).toBe('changed');
  });
});

describe('hours and invoices of a project', () => {
  it('are sums that nobody can ask of a project they do not see', async () => {
    const { w, api, id } = await start();
    answers.timesheet = json({ contract: 1, app: 'timesheet', scope: 'team', items: [{ project: 'project:999', minutes: 1, approvedMinutes: 1, billableMinutes: 1 }, { project: `project:${id}`, minutes: 5430, approvedMinutes: 4800, billableMinutes: 5100, lastDate: '2027-01-29' }] });
    answers.invoices = json({ contract: 1, app: 'invoicing', currency: 'EUR', items: [{ project: `project:${id}`, count: 2, invoiced: '3720.00', outstanding: '1240.00', drafts: 1 }] });
    expect((await api('GET', `/api/projects/${id}/hours`)).body).toEqual({ state: 'ok', name: 'Timesheet', scope: 'team', sums: { minutes: 5430, approvedMinutes: 4800, billableMinutes: 5100 } });
    expect((await api('GET', `/api/projects/${id}/invoices`)).body).toEqual({ state: 'ok', name: 'Invoicing', currency: 'EUR', sums: { count: 2, invoiced: 3720, outstanding: 1240, drafts: 1 } });
    expect(asked.map((a) => a.path)).toEqual([`/project-hours?ids=project:${id}`, `/project-invoices?ids=project:${id}`]);
    asked.length = 0;
    const other = await signIn(w, provider.get(), claims('other', 'manager'), { tokens: TOKENS });
    for (const path of ['hours', 'invoices']) expect((await other.api('GET', `/api/projects/${id}/${path}`)).status).toBe(404);
    // A member sees the hours but not the money.
    await make({ api }, `/api/projects/${id}/members`, { name: 'Other', email: 'other@example.com' });
    expect((await other.api('GET', `/api/projects/${id}/hours`)).status).toBe(200);
    expect((await other.api('GET', `/api/projects/${id}/invoices`)).status).toBe(403);
    expect(asked).toHaveLength(1);
  });

  it('a project that is not linked, and a row that does not fit, have no sums', async () => {
    const { api, id } = await start();
    answers.timesheet = json({ contract: 1, app: 'timesheet', scope: 'all', items: [] });
    answers.invoices = json({ contract: 1, app: 'invoicing', currency: 'EUR', items: [{ project: `project:${id}`, count: 2, invoiced: 'lots', outstanding: '1', drafts: 0 }] });
    expect((await api('GET', `/api/projects/${id}/hours`)).body).toMatchObject({ state: 'ok', sums: null });
    expect((await api('GET', `/api/projects/${id}/invoices`)).body).toMatchObject({ state: 'ok', sums: null });
  });
});

describe('tasks in other apps', () => {
  const TARGETS = { contract: 1, app: 'business-checklists', name: 'Business Checklists', targets: [{ id: 'new', title: 'New one-off checklist', detail: 'One item' }] };
  let w: World, api: Awaited<ReturnType<typeof start>>['api'], id: number;
  let paint: number, order: number;
  /** The status that the fake app tells of its tasks. */
  let told: unknown[];
  beforeEach(async () => {
    ({ w, api, id } = await start());
    const member = await make({ api }, `/api/projects/${id}/members`, { name: 'Painter', email: 'painter@example.com' });
    paint = await make({ api }, `/api/projects/${id}/tasks`, { title: 'Paint', description: 'Two coats', dueDate: '2027-01-10', assigneeId: member });
    order = await make({ api }, `/api/projects/${id}/tasks`, { title: 'x'.repeat(170) });
    told = [];
    answers.checklists = (q, res) => {
      if (q.path === '/tasks/targets') return json(TARGETS)(q, res);
      if (q.method === 'GET') return json({ contract: 1, app: 'business-checklists', tasks: told })(q, res);
      json({ contract: 1, app: 'business-checklists', task: { id: `checklist-${String(q.key).split(':')[2]}`, url: 'https://checklists.example.com/checklists/1' } }, 201)(q, res);
    };
    // A second address that claims to be the same app gets nothing.
    answers.onboarding = json(TARGETS);
  });
  const send = (body: object = {}) => api('POST', `/api/projects/${id}/send-tasks`, { app: 'business-checklists', target: 'new', taskIds: [paint, order], ...body });
  const sentOf = async (task: number) => (await api('GET', `/api/projects/${id}`)).body.tasks.find((t: { id: number }) => t.id === task);
  const refresh = () => api('POST', `/api/projects/${id}/task-status`);

  it('are sent with what the contract asks, and once', async () => {
    expect((await api('GET', '/api/task-targets')).body).toMatchObject([{ app: 'business-checklists', state: 'ok', items: [{ id: 'new' }] }, { app: null, state: 'unavailable', items: [] }]);
    expect((await send()).body).toEqual([{ id: paint, state: 'ok' }, { id: order, state: 'ok' }]);
    const posts = asked.filter((a) => a.method === 'POST');
    expect(posts[0]).toMatchObject({
      key: `project-management:task:${paint}:business-checklists`,
      token: 'Bearer token-1',
      body: { target: 'new', title: 'Paint', detail: 'Two coats', due: '2027-01-10', assignee: 'painter@example.com', source: { app: 'project-management', title: 'Renovation', url: `${PUBLIC_URL}/projects/${id}` } },
    });
    const long = posts[1]!.body as { title: string; detail: string };
    expect([Array.from(long.title).length, long.detail]).toEqual([160, 'x'.repeat(170)]);
    expect((await sentOf(paint)).sent).toEqual([{ app: 'business-checklists', url: 'https://checklists.example.com/checklists/1', status: 'open' }]);
    await send();
    expect((await w.db.query('SELECT 1 FROM sent_tasks')).rows).toHaveLength(2);
  });

  it('are refused for an unknown app, a target that is gone and tasks of another project', async () => {
    expect((await send({ app: 'other-app' })).body).toMatchObject([{ state: 'not_found' }, { state: 'not_found' }]);
    const another = await make({ api }, '/api/projects', { name: 'Another' });
    const foreign = await make({ api }, `/api/projects/${another}/tasks`, { title: 'Foreign' });
    expect((await send({ taskIds: [paint, foreign] })).status).toBe(404);
    answers.checklists = (q, res) => (q.path === '/tasks/targets' ? json(TARGETS) : status(404))(q, res);
    expect((await send()).body).toMatchObject([{ state: 'not_found' }, { state: 'not_found' }]);
    answers.checklists = (q, res) => (q.path === '/tasks/targets' ? json(TARGETS) : json({ contract: 1, app: 'timesheet', task: { id: 'x' } }))(q, res);
    // An app that does not work is not asked about the rest.
    expect((await send()).body).toEqual([{ id: paint, state: 'unavailable' }]);
    expect((await w.db.query('SELECT 1 FROM sent_tasks')).rows).toHaveLength(0);
  });

  it('that are done there become done here once, and are asked about once a minute', async () => {
    await send();
    told = [{ id: `checklist-${paint}`, status: 'open', doneAt: null }];
    expect((await refresh()).body).toEqual({ signIn: false, changed: false });
    const questions = () => asked.filter((a) => a.method === 'GET' && a.path.startsWith('/tasks?')).length;
    expect(asked.at(-1)!.path).toBe(`/tasks?ids=checklist-${paint}%2Cchecklist-${order}`);
    await refresh();
    expect(questions()).toBe(1);
    w.clock.now = new Date(w.clock.now.getTime() + 61_000);
    told = [{ id: `checklist-${paint}`, status: 'done', doneAt: '2026-12-28T09:00:00Z' }, { id: `checklist-${order}`, status: 'cancelled' }, { id: 'checklist-foreign', status: 'done' }, 'text'];
    expect((await refresh()).body).toEqual({ signIn: false, changed: true });
    expect(await sentOf(paint)).toMatchObject({ status: 'done', doneAt: '2026-12-28T09:00:00.000Z', sent: [{ status: 'done' }], version: 2 });
    expect(await sentOf(order)).toMatchObject({ status: 'todo', sent: [{ status: 'cancelled' }] });
    // Someone opens it again, and it stays open.
    await api('PATCH', `/api/tasks/${paint}`, { version: 2, status: 'doing' });
    w.clock.now = new Date(w.clock.now.getTime() + 61_000);
    expect((await refresh()).body).toEqual({ signIn: false, changed: false });
    expect(await sentOf(paint)).toMatchObject({ status: 'doing' });
    expect(questions()).toBe(2);
  });
});
