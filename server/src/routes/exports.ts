import type { FastifyInstance, FastifyReply } from 'fastify';
import { access, currentUser, type AppContext } from '../http.ts';
import { ExportService } from '../services/exports.ts';
import { ProjectService } from '../services/projects.ts';
import { exportDocument, IMPORT_BODY_LIMIT, ImportRefused, importDocument } from '../suite/transfer.ts';
import { idParams, projectQuery, referencesBody, restoreBody } from '../validation.ts';

/** Taking data out of the application, and a backup back into it. */
export function registerDataRoutes(app: FastifyInstance, ctx: AppContext): void {
  const exports = new ExportService(ctx, new ProjectService(ctx));
  // The file name has no name of a project or a customer: it ends up in download histories.
  const file = (reply: FastifyReply, name: string, type: string) =>
    reply.type(`${type}; charset=utf-8`).header('Content-Disposition', `attachment; filename="projectmanagement-${name}"`);

  app.get('/api/exports/projects', access('employee'), async (req, reply) => {
    const user = currentUser(req);
    return file(reply, `projects-${ctx.today()}.csv`, 'text/csv').send(await exports.projectList(user, user.locale, projectQuery.parse(req.query)));
  });
  app.get('/api/projects/:id/export', access('employee'), async (req, reply) => {
    const user = currentUser(req);
    const { id } = idParams.parse(req.params);
    return file(reply, `tasks-${id}-${ctx.today()}.csv`, 'text/csv').send(await exports.tasks(user, user.locale, id));
  });
  app.post('/api/exports/references', access('manager'), async (req, reply) => {
    const { projectIds } = referencesBody.parse(req.body);
    const content = await exports.references(currentUser(req), projectIds);
    return file(reply, `references-${ctx.today()}.json`, 'application/json').send(JSON.stringify(content, null, 2));
  });

  app.get('/api/backup', access('admin'), async (req, reply) => {
    const content = await exportDocument(ctx, currentUser(req), 'backup.create');
    return file(reply, `backup-${ctx.today()}.json`, 'application/json').send(JSON.stringify(content));
  });
  app.post('/api/backup/restore', { ...access('admin'), bodyLimit: IMPORT_BODY_LIMIT }, async (req, reply) => {
    const { document, replace } = restoreBody.parse(req.body);
    try {
      return await importDocument(ctx, currentUser(req), { document, urlRewrites: [] }, { action: 'backup.restore', replace });
    } catch (err) {
      if (err instanceof ImportRefused) return reply.status(err.status).send(err.body);
      throw err;
    }
  });
}
