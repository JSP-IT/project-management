import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { ZodError } from 'zod';
import { OidcClient, PendingLogins } from './auth/oidc.ts';
import { AttemptLimiter } from './auth/rate-limit.ts';
import { resolveSession, SESSION_COOKIE } from './auth/sessions.ts';
import { pickLang } from './auth/sso-messages.ts';
import type { Config } from './config.ts';
import { todayIn } from './dates.ts';
import type { Db } from './db/database.ts';
import { HttpError } from './errors.ts';
import { access, CSRF_HEADER, CSRF_VALUE, enforceAccess, isForSuite, parseCookies, type AppContext, type RouteAccess } from './http.ts';
import { outboundFetch } from './outbound.ts';
import { registerAdminRoutes } from './routes/admin.ts';
import { registerAuthRoutes } from './routes/auth.ts';
import { registerCorrectiveActionRoutes } from './routes/corrective-actions.ts';
import { registerDataRoutes } from './routes/exports.ts';
import { registerConnectionRoutes } from './routes/connections.ts';
import { registerProjectRoutes } from './routes/projects.ts';
import { registerSsoRoutes } from './routes/sso.ts';
import { registerSuiteBarRoutes, registerSuiteRoutes } from './routes/suite.ts';
import { suitePerson } from './suite/access.ts';
import { connections } from './suite/apps.ts';
import { SuiteBar } from './suite/bar.ts';
import { SuiteCalls } from './suite/calls.ts';
import { suiteText } from './suite/messages.ts';

declare module 'fastify' {
  interface FastifyInstance {
    /** Every API route with its access level. The tests go through them all. */
    apiRoutes: RouteAccess[];
    setupCode: string;
  }
}

export interface AppDeps {
  config: Config;
  db: Db;
  /** Injected clock, so that tests control what day it is. */
  now?: () => Date;
  /** Where log lines go. No logging without it. */
  logTo?: { write(line: string): void };
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

/** Requests per client address and minute. Behind a proxy that hides addresses a whole organisation shares one. */
const REQUESTS_PER_MINUTE = 1200;

/** A database error repeats the stored values in its details, so only what identifies the fault goes to the log. */
export function loggableError(err: unknown): object {
  if (err instanceof pg.DatabaseError) {
    return { type: 'DatabaseError', code: err.code, table: err.table, constraint: err.constraint, routine: err.routine };
  }
  return err instanceof Error ? { type: err.name, message: err.message, stack: err.stack } : { type: typeof err };
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, db } = deps;
  const now = deps.now ?? (() => new Date());
  const fetch = outboundFetch(config.isolated);
  const oidc = config.oidc && new OidcClient(config.oidc, fetch);
  const { suiteUrl, suiteInternalUrl } = config;
  // The person's tokens are kept only when something needs them.
  const callsApps = suiteUrl !== null || Object.values(connections(config)).includes(true);
  const suiteCalls = oidc && callsApps ? new SuiteCalls({ db, oidc, now, fetch }) : null;
  const ctx: AppContext = {
    config,
    db,
    now,
    today: () => todayIn(config.timeZone, now()),
    loginLimiter: new AttemptLimiter(10, 15 * 60_000),
    oidc,
    pendingLogins: new PendingLogins(() => now().getTime()),
    suiteCalls,
    suiteBar: suiteCalls && suiteUrl && suiteInternalUrl ? new SuiteBar({ calls: suiteCalls, url: suiteInternalUrl, suiteUrl, now }) : null,
    setupCode: randomBytes(12).toString('base64url'),
  };

  const app = Fastify({
    logger: deps.logTo
      ? {
          level: config.logLevel,
          stream: deps.logTo,
          // The query string can have the name of the person who was searched for.
          serializers: { req: (req: FastifyRequest) => ({ method: req.method, path: req.url.split('?')[0] }), err: loggableError as never },
        }
      : false,
    // One proxy in front, so a client cannot choose its own address by sending the header itself.
    trustProxy: config.trustProxy ? (_address, hop) => hop === 0 : false,
    bodyLimit: 64 * 1024,
  });

  app.decorateRequest('user', null);
  app.decorateRequest('sessionToken', null);

  app.addHook('onSend', async (req, reply, payload) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) reply.header(k, v);
    if (config.cookieSecure) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  app.addHook('onRequest', async (req) => {
    // A request of the suite has a token instead of a cookie, and another site cannot make a browser send that.
    if (!req.url.startsWith('/api/') || ['GET', 'HEAD', 'OPTIONS'].includes(req.method) || isForSuite(req)) return;
    if (req.headers[CSRF_HEADER] !== CSRF_VALUE) throw new HttpError(403, 'Missing or invalid request header', 'csrf');
  });

  app.setErrorHandler((err: unknown, req: FastifyRequest, reply: FastifyReply) => {
    const forSuite = isForSuite(req);
    const say = (text: string) => (forSuite ? suiteText(text, pickLang(req.headers['accept-language'])) : text);
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: 'validation',
        message: say('Some fields are invalid'),
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    if (err instanceof HttpError) return reply.status(err.statusCode).send({ ...err.extra, error: err.code, message: say(err.message) });
    const { statusCode, message, code } = err as { statusCode?: number; message?: string; code?: string };
    if (statusCode === 413) return reply.status(413).send({ error: 'too_large', message: say('The request is too large') });
    // Not JSON, or not said to be JSON.
    if (forSuite && code?.startsWith('FST_ERR_CTP_')) return reply.status(400).send({ error: 'invalid_json', message: say('The body must be a JSON object') });
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      return reply.status(statusCode).send({ error: 'bad_request', message: message ?? 'Bad request' });
    }
    req.log.error({ err }, 'request failed');
    return reply.status(500).send({ error: 'internal', message: say('Internal server error') });
  });

  // The limit counts before the session is looked up, so that a flood does not reach the database.
  await app.register(rateLimit, {
    max: REQUESTS_PER_MINUTE,
    timeWindow: 60_000,
    errorResponseBuilder: (_req, c) => new HttpError(429, `Too many requests. Try again in ${c.after}.`, 'rate_limited'),
  });

  app.addHook('preParsing', async (req) => {
    if (!req.url.startsWith('/api/') || isForSuite(req)) return;
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return;
    req.user = await resolveSession(db, token, { idleMinutes: config.sessionIdleMinutes, maxHours: config.sessionMaxHours }, now());
    if (req.user) req.sessionToken = token;
  });
  app.decorate('setupCode', ctx.setupCode);
  app.decorate('apiRoutes', enforceAccess(app, (req, reply) => suitePerson(ctx, req, reply)));

  app.get('/api/health', access('public'), async () => {
    await db.query('SELECT 1');
    return { status: 'ok' };
  });
  registerAuthRoutes(app, ctx);
  registerProjectRoutes(app, ctx);
  registerCorrectiveActionRoutes(app, ctx);
  registerConnectionRoutes(app, ctx);
  registerAdminRoutes(app, ctx);
  registerDataRoutes(app, ctx);
  registerSsoRoutes(app, ctx);
  registerSuiteRoutes(app, ctx);
  registerSuiteBarRoutes(app, ctx);
  app.all('/api/*', access('public'), async () => {
    throw new HttpError(404, 'Not found', 'not_found');
  });

  if (config.clientDir && existsSync(join(config.clientDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: config.clientDir, wildcard: false, index: false });
    // Single-page app: unknown page paths render index.html, and missing files (paths with an extension) are 404.
    app.setNotFoundHandler((req, reply) => {
      const path = req.url.split('?')[0] ?? '';
      if ((req.method !== 'GET' && req.method !== 'HEAD') || path.startsWith('/api/') || /\.[A-Za-z0-9]+$/.test(path)) {
        return reply.status(404).send({ error: 'not_found', message: 'Not found' });
      }
      return reply.type('text/html').sendFile('index.html');
    });
  }

  return app;
}
