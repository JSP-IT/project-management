import type { FastifyInstance } from 'fastify';
import { access, currentUser, type AppContext } from '../http.ts';
import { CorrectiveActions, IMPORT_BODY_LIMIT, MAX_FILE_BYTES } from '../services/corrective-actions.ts';
import { ProjectService } from '../services/projects.ts';
import { importActionsBody, previewActionsBody } from '../validation.ts';

/** Tasks from a file of corrective actions: a preview that changes nothing, and the import. */
export function registerCorrectiveActionRoutes(app: FastifyInstance, ctx: AppContext): void {
  const actions = new CorrectiveActions(ctx, new ProjectService(ctx));
  app.post('/api/corrective-actions/preview', { ...access('manager'), bodyLimit: MAX_FILE_BYTES + 1024 }, async (req) => actions.preview(currentUser(req), previewActionsBody.parse(req.body).file));
  app.post('/api/corrective-actions/import', { ...access('manager'), bodyLimit: IMPORT_BODY_LIMIT }, async (req, reply) => {
    return reply.status(201).send({ id: await actions.import(currentUser(req), importActionsBody.parse(req.body)) });
  });
}
