// Goes through every API route with every kind of viewer, so that a new route cannot be left out by accident.
import { beforeAll, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { enforceAccess } from '../src/http.ts';
import type { Access } from '../src/policy.ts';
import { world, type Client, type World } from './helpers.ts';

/** What each route needs. A change here is a change to who may do what. */
const EXPECTED: Record<string, Access> = {
  'GET /api/health': 'public',
  'GET /api/auth/status': 'public',
  'POST /api/auth/setup': 'public',
  'POST /api/auth/login': 'public',
  'POST /api/auth/logout': 'public',
  'PATCH /api/me': 'employee',
  'POST /api/me/password': 'employee',
  'GET /api/projects': 'employee',
  'POST /api/projects': 'manager',
  'GET /api/projects/:id': 'employee',
  'PATCH /api/projects/:id': 'manager',
  'DELETE /api/projects/:id': 'admin',
  'POST /api/projects/:id/archive': 'manager',
  'POST /api/projects/:id/restore': 'manager',
  'GET /api/projects/:id/activity': 'employee',
  'GET /api/projects/:id/export': 'employee',
  'POST /api/projects/:id/members': 'manager',
  'PATCH /api/members/:id': 'manager',
  'DELETE /api/members/:id': 'manager',
  'POST /api/projects/:id/milestones': 'manager',
  'PATCH /api/milestones/:id': 'manager',
  'DELETE /api/milestones/:id': 'manager',
  'GET /api/my/tasks': 'employee',
  'GET /api/deadlines': 'employee',
  'POST /api/projects/:id/tasks': 'manager',
  'PATCH /api/tasks/:id': 'employee',
  'POST /api/tasks/:id/move': 'manager',
  'DELETE /api/tasks/:id': 'manager',
  'POST /api/projects/:id/notes': 'employee',
  'DELETE /api/notes/:id': 'employee',
  'POST /api/projects/:id/links': 'manager',
  'DELETE /api/links/:id': 'manager',
  'POST /api/projects/:id/costs': 'manager',
  'DELETE /api/costs/:id': 'manager',
  'POST /api/corrective-actions/preview': 'manager',
  'POST /api/corrective-actions/import': 'manager',
  'GET /api/accounts': 'manager',
  'GET /api/lookup/customers': 'manager',
  'GET /api/lookup/people': 'manager',
  'GET /api/projects/:id/customer-now': 'manager',
  'GET /api/projects/:id/hours': 'employee',
  'GET /api/projects/:id/invoices': 'manager',
  'GET /api/task-targets': 'manager',
  'POST /api/projects/:id/send-tasks': 'manager',
  'POST /api/projects/:id/task-status': 'manager',
  'GET /api/settings': 'admin',
  'PUT /api/settings': 'admin',
  'GET /api/users': 'admin',
  'POST /api/users': 'admin',
  'PATCH /api/users/:id': 'admin',
  'DELETE /api/users/:id': 'admin',
  'GET /api/audit': 'admin',
  'GET /api/exports/projects': 'employee',
  'POST /api/exports/references': 'manager',
  'GET /api/backup': 'admin',
  'POST /api/backup/restore': 'admin',
  'GET /api/suite-bar': 'employee',
  'POST /api/suite-bar/messages/:id/dismiss': 'employee',
  'GET /api/suite/summary': 'suite',
  'GET /api/suite/feed': 'suite',
  'GET /api/suite/agenda': 'suite',
  'GET /api/suite/notifications': 'suite',
  'GET /api/suite/projects': 'suite',
  'GET /api/suite/customer-records': 'suite',
  'POST /api/suite/project-drafts': 'suiteManager',
  'GET /api/suite/demo': 'suite',
  'POST /api/suite/demo': 'suiteAdmin',
  'DELETE /api/suite/demo': 'suiteAdmin',
  'PUT /api/suite/demo/links': 'suiteAdmin',
  'GET /api/suite/export': 'suiteAdmin',
  'GET /api/suite/import': 'suiteAdmin',
  'POST /api/suite/import': 'suiteAdmin',
};
const LEVELS = ['employee', 'manager', 'admin'] as const;

describe('route access', () => {
  let w: World;
  const clients = {} as Record<(typeof LEVELS)[number], Client>;
  beforeAll(async () => {
    w = await world();
    for (const level of LEVELS) clients[level] = (await w.person(level, level)).api;
  });

  it('is what the table says, for every route', () => {
    const actual = w.app.apiRoutes.filter((r) => r.method !== 'HEAD' && r.url !== '/api/*').map((r) => [`${r.method} ${r.url}`, r.access]);
    expect(Object.fromEntries(actual)).toEqual(EXPECTED);
  });

  // An unknown id and an empty body: a permitted request gets as far as 400 or 404, a refused one never does.
  const send = (client: Client, route: string) => {
    const [method = '', url = ''] = route.split(' ');
    return client(method, url.replace(':id', '999999'), ['POST', 'PUT', 'PATCH'].includes(method) ? {} : undefined);
  };
  // The routes of the suite take a token instead of a session. suite.test.ts has the same checks for them.
  const suite = Object.keys(EXPECTED).filter((route) => EXPECTED[route]!.startsWith('suite'));
  const guarded = Object.entries(EXPECTED).filter(([route, level]) => level !== 'public' && !suite.includes(route));

  it.each(guarded)('%s refuses a request without a session', async (route) => {
    expect((await send(w.anonymous, route)).status).toBe(401);
  });

  it.each(guarded.flatMap(([route, needed]) => LEVELS.map((role) => [route, role, LEVELS.indexOf(role) >= LEVELS.indexOf(needed as 'admin')] as const)))(
    '%s as %s: allowed %s',
    async (route, role, allowed) => {
      const { status } = await send(clients[role], route);
      expect(status === 403).toBe(!allowed);
      expect([200, 204, 400, 403, 404]).toContain(status);
    },
  );

  it.each(Object.keys(EXPECTED).filter((r) => !r.startsWith('GET') && !suite.includes(r)))('%s refuses a request that another site could send', async (route) => {
    const [method = '', url = ''] = route.split(' ');
    const res = await clients.admin(method, url.replace(':id', '1'), {}, { 'x-requested-with': '' });
    expect(res.body).toMatchObject({ error: 'csrf' });
  });

  it.each(suite)('%s does not exist without single sign-on, not even for an administrator', async (route) => {
    const [method = '', url = ''] = route.split(' ');
    expect((await clients.admin(method, url)).status).toBe(404);
  });

  it('answers 404 to an unknown API path', async () => {
    expect((await clients.admin('GET', '/api/nothing')).status).toBe(404);
  });

  it('does not accept a route without an access level', () => {
    const app = Fastify();
    enforceAccess(app, () => Promise.reject(new Error('not used')));
    expect(() => app.get('/api/forgotten', () => 'data')).toThrow('no access level');
  });
});
