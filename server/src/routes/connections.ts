// What the pages ask from the other apps of Business Suite. This server asks with the person's own token, so the browser
// never gets it. Without the setting of an app, or without single sign-on, the route answers 404 and the pages do not ask.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { forbidden, notFound } from '../errors.ts';
import { access, currentUser, type AppContext } from '../http.ts';
import { manages, seesMoney } from '../policy.ts';
import { Connections, type Caller } from '../services/connections.ts';
import { ProjectService } from '../services/projects.ts';
import { SentTasks } from '../services/sent-tasks.ts';
import { TaskService } from '../services/tasks.ts';
import { connections as configured } from '../suite/apps.ts';
import type { SuiteCalls } from '../suite/calls.ts';
import { idParams, lookupQuery, sendTasksBody } from '../validation.ts';

export function registerConnectionRoutes(app: FastifyInstance, ctx: AppContext): void {
  const projects = new ProjectService(ctx);
  const has = configured(ctx.config);
  const calls = ctx.suiteCalls;
  const apps = calls && new Connections(ctx.config.apps, calls);
  const sent = calls && new SentTasks(ctx, calls, projects, new TaskService(ctx, projects));

  const need = <T>(service: T | null, on: boolean): T => {
    if (!service || !on) throw notFound('Connection');
    return service;
  };
  const caller = async (req: FastifyRequest): Promise<Caller> => ({
    accessToken: await (calls as SuiteCalls).accessToken(req.sessionToken!, req.log),
    lang: currentUser(req).locale,
    log: req.log,
  });
  const idOf = (req: FastifyRequest) => idParams.parse(req.params).id;

  app.get('/api/lookup/customers', access('manager'), async (req) => need(apps, has.customers).customers(await caller(req), lookupQuery.parse(req.query).q));
  app.get('/api/lookup/people', access('manager'), async (req) => need(apps, has.people).people(await caller(req), lookupQuery.parse(req.query).q));

  /**
   * The current details of the customer in the app that they were copied from, for someone who may take them into the
   * project. An archived project stays as it is, and a customer that was typed here has nothing to be compared with.
   */
  app.get('/api/projects/:id/customer-now', access('manager'), async (req) => {
    const service = need(apps, has.customers);
    const { project, relation } = await projects.load(ctx.db, currentUser(req), idOf(req));
    if (!manages(relation)) throw forbidden();
    const { app: from, id } = project.customer ?? {};
    if (project.archivedAt || !from || !id) throw notFound('Record');
    return service.customerNow(await caller(req), { app: from, id });
  });

  /** The sums of the hours that the person sees in Timesheet. */
  app.get('/api/projects/:id/hours', access('employee'), async (req) => {
    const service = need(apps, has.hours);
    const { project } = await projects.load(ctx.db, currentUser(req), idOf(req));
    return service.hours(await caller(req), project.id);
  });
  app.get('/api/projects/:id/invoices', access('manager'), async (req) => {
    const service = need(apps, has.invoices);
    const { project, relation } = await projects.load(ctx.db, currentUser(req), idOf(req));
    if (!seesMoney(relation)) throw forbidden();
    return service.invoices(await caller(req), project.id);
  });

  app.get('/api/task-targets', access('manager'), async (req) => need(sent, has.tasks).targets(await caller(req)));
  app.post('/api/projects/:id/send-tasks', access('manager'), async (req) => {
    const service = need(sent, has.tasks);
    return service.send(currentUser(req), await caller(req), idOf(req), sendTasksBody.parse(req.body));
  });
  /** Asks how the sent tasks are doing. A change here, so it is not a GET. */
  app.post('/api/projects/:id/task-status', access('manager'), async (req) => need(sent, has.tasks).refresh(currentUser(req), await caller(req), idOf(req)));
}
