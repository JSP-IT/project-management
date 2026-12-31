// The interfaces of Business Suite, version 1 of its integration contract. `suite` routes take an access token
// of the single sign-on provider and answer 404 without single sign-on. docs/api.md describes them.
import type { FastifyInstance } from 'fastify';
import { audit } from '../audit.ts';
import { APP_NAMES, pickLang } from '../auth/sso-messages.ts';
import { APP_ID } from '../config.ts';
import { todayIn } from '../dates.ts';
import type { Queryable } from '../db/database.ts';
import { HttpError } from '../errors.ts';
import { access, currentUser, type AppContext } from '../http.ts';
import { ProjectService } from '../services/projects.ts';
import { TaskService } from '../services/tasks.ts';
import { addDemo, demoState, linkDemo, lockDemo, removeDemo } from '../suite/demo.ts';
import { SuiteItems } from '../suite/items.ts';
import { suiteText } from '../suite/messages.ts';
import { SuiteProjects } from '../suite/projects.ts';
import { exportDocument, IMPORT_BODY_LIMIT, importBody, importDocument, ImportRefused, importStatus } from '../suite/transfer.ts';
import { agendaQuery, customerRecordsQuery, demoLinksBody, demoQuery, feedQuery, idempotencyKey, idParams, notificationsQuery, projectDraftBody, projectsQuery } from '../validation.ts';

const NOTIFICATION_DAYS = 30;
/** 100 tasks and the longest notes, also when every character is written as an escape. */
const DRAFT_BODY_LIMIT = 512 * 1024;

export function registerSuiteRoutes(app: FastifyInstance, ctx: AppContext): void {
  const projects = new ProjectService(ctx);
  const items = new SuiteItems(ctx, new TaskService(ctx, projects));
  const suiteProjects = new SuiteProjects(ctx, projects);
  const answer = (content: object) => ({ contract: 1, app: APP_ID, ...content });
  const zone = ctx.config.timeZone;

  app.get('/api/suite/summary', access('suite'), async (req) => answer({ items: await items.summary(currentUser(req)) }));

  app.get('/api/suite/feed', access('suite'), async (req) => {
    const { tz = zone, date = todayIn(tz, ctx.now()) } = feedQuery.parse(req.query);
    return answer({ date, items: await items.feed(currentUser(req), date, tz) });
  });

  app.get('/api/suite/agenda', access('suite'), async (req) => {
    const { from, to, tz = zone, scope } = agendaQuery.parse(req.query);
    return answer({ from, to, items: await items.agenda(currentUser(req), from, to, tz, scope === 'all') });
  });

  app.get('/api/suite/notifications', access('suite'), async (req) => {
    const { since = new Date(ctx.now().getTime() - NOTIFICATION_DAYS * 86_400_000) } = notificationsQuery.parse(req.query);
    const viewer = currentUser(req);
    return answer({ kinds: items.kinds(viewer), items: await items.notifications(viewer, since) });
  });

  // For Timesheet, Meeting Minutes and Invoicing, which refer to projects.
  app.get('/api/suite/projects', access('suite'), async (req) => {
    const { q, ids, limit = ids ? 50 : 20 } = projectsQuery.parse(req.query);
    const viewer = currentUser(req);
    return answer({ name: APP_NAMES[viewer.locale], items: await suiteProjects.find(viewer, { q, ids, limit }) });
  });

  app.get('/api/suite/customer-records', access('suite'), async (req) => {
    const viewer = currentUser(req);
    return answer({ name: APP_NAMES[viewer.locale], ...(await suiteProjects.ofCustomer(viewer, customerRecordsQuery.parse(req.query))) });
  });

  app.post('/api/suite/project-drafts', { ...access('suiteManager'), bodyLimit: DRAFT_BODY_LIMIT }, async (req, reply) => {
    if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) throw new HttpError(400, 'The body must be a JSON object', 'invalid_json');
    const key = idempotencyKey.parse(req.headers['idempotency-key']);
    const { draft, replayed } = await suiteProjects.makeDraft(currentUser(req), projectDraftBody.parse(req.body), key);
    if (replayed) reply.header('Idempotent-Replayed', 'true');
    return reply.status(replayed ? 200 : 201).send(answer({ draft }));
  });

  const changeDemo = (entry: { actorId: number; action: string }, change: (tx: Queryable) => Promise<void>) =>
    ctx.db.transaction(async (tx) => {
      await lockDemo(tx);
      await change(tx);
      await audit(tx, ctx.now(), { ...entry, entity: 'settings' });
      return answer({ demo: await demoState(tx, ctx.config.publicUrl) });
    });

  app.get('/api/suite/demo', access('suite'), async () => answer({ demo: await demoState(ctx.db, ctx.config.publicUrl) }));

  app.post('/api/suite/demo', access('suiteAdmin'), async (req) => {
    const { tz = zone } = demoQuery.parse(req.query);
    const { userId, locale } = currentUser(req);
    return changeDemo({ actorId: userId, action: 'suite.demo_add' }, (tx) => addDemo(tx, userId, locale, todayIn(tz, ctx.now()), ctx.now(), tz));
  });

  app.delete('/api/suite/demo', access('suiteAdmin'), async (req) => {
    return changeDemo({ actorId: currentUser(req).userId, action: 'suite.demo_remove' }, removeDemo);
  });

  /** The pages of the other apps' example records, for the example projects here. */
  app.put('/api/suite/demo/links', access('suiteAdmin'), async (req) => {
    const { links } = demoLinksBody.parse(req.body);
    return ctx.db.transaction(async (tx) => {
      await lockDemo(tx);
      await linkDemo(tx, links, ctx.now());
      return answer({ demo: await demoState(tx, ctx.config.publicUrl) });
    });
  });

  app.get('/api/suite/export', access('suiteAdmin'), async (req) => exportDocument(ctx, currentUser(req), 'suite.export'));

  app.get('/api/suite/import', access('suiteAdmin'), async () => importStatus(ctx.db));

  /** The person is checked before the body, which can be large, is read. */
  app.post('/api/suite/import', { ...access('suiteAdmin'), bodyLimit: IMPORT_BODY_LIMIT }, async (req, reply) => {
    try {
      return await importDocument(ctx, currentUser(req), importBody.parse(req.body), { action: 'suite.import', replace: false });
    } catch (err) {
      if (err instanceof ImportRefused) return reply.status(err.status).send({ ...err.body, message: suiteText(err.message, pickLang(req.headers['accept-language'])) });
      throw err;
    }
  });
}

/** The bell and the messages of the dashboard for the pages. The server asks, so the browser never gets the token. */
export function registerSuiteBarRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/suite-bar', access('employee'), async (req, reply) => {
    const { locale } = currentUser(req);
    const bar = ctx.suiteBar && (await ctx.suiteBar.get(req.sessionToken!, locale, req.log));
    return bar ?? reply.status(204).send();
  });

  /** Always 204: the message goes away on the page, whatever the dashboard answers. */
  app.post('/api/suite-bar/messages/:id/dismiss', access('employee'), async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await ctx.suiteBar?.dismiss(req.sessionToken!, id, currentUser(req).locale, req.log);
    return reply.status(204).send();
  });
}
