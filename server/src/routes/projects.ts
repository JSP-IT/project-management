import type { FastifyInstance } from 'fastify';
import { access, currentUser, type AppContext } from '../http.ts';
import { ProjectService } from '../services/projects.ts';
import { TaskService } from '../services/tasks.ts';
import {
  auditQuery,
  costBody,
  createProjectBody,
  createTaskBody,
  idParams,
  linkBody,
  memberBody,
  milestoneBody,
  moveTaskBody,
  noteBody,
  projectQuery,
  updateMemberBody,
  updateMilestoneBody,
  updateProjectBody,
  updateTaskBody,
} from '../validation.ts';

const MAX_DEADLINES = 500;

/** Projects and everything in them. The services check how the person is related to the project. */
export function registerProjectRoutes(app: FastifyInstance, ctx: AppContext): void {
  const projects = new ProjectService(ctx);
  const tasks = new TaskService(ctx, projects);
  const idOf = (req: { params: unknown }) => idParams.parse(req.params).id;

  app.get('/api/projects', access('employee'), async (req) => projects.list(currentUser(req), projectQuery.parse(req.query)));
  app.post('/api/projects', access('manager'), async (req, reply) => {
    return reply.status(201).send({ id: await projects.create(currentUser(req), createProjectBody.parse(req.body)) });
  });
  app.get('/api/projects/:id', access('employee'), async (req) => projects.get(currentUser(req), idOf(req)));
  app.patch('/api/projects/:id', access('manager'), async (req, reply) => {
    await projects.update(currentUser(req), idOf(req), updateProjectBody.parse(req.body));
    return reply.status(204).send();
  });
  app.post('/api/projects/:id/archive', access('manager'), async (req, reply) => {
    await projects.setArchived(currentUser(req), idOf(req), true);
    return reply.status(204).send();
  });
  app.post('/api/projects/:id/restore', access('manager'), async (req, reply) => {
    await projects.setArchived(currentUser(req), idOf(req), false);
    return reply.status(204).send();
  });
  /** For good. A project is archived first, so that nobody deletes one that is in use by a slip. */
  app.delete('/api/projects/:id', access('admin'), async (req, reply) => {
    await projects.remove(currentUser(req), idOf(req));
    return reply.status(204).send();
  });
  app.get('/api/projects/:id/activity', access('employee'), async (req) => projects.activity(currentUser(req), idOf(req), auditQuery.parse(req.query).before));

  app.post('/api/projects/:id/members', access('manager'), async (req, reply) => {
    return reply.status(201).send({ id: await projects.addMember(currentUser(req), idOf(req), memberBody.parse(req.body)) });
  });
  app.patch('/api/members/:id', access('manager'), async (req, reply) => {
    await projects.updateMember(currentUser(req), idOf(req), updateMemberBody.parse(req.body).responsibility);
    return reply.status(204).send();
  });
  app.delete('/api/members/:id', access('manager'), async (req, reply) => {
    await projects.removeMember(currentUser(req), idOf(req));
    return reply.status(204).send();
  });

  app.post('/api/projects/:id/milestones', access('manager'), async (req, reply) => {
    return reply.status(201).send({ id: await projects.addMilestone(currentUser(req), idOf(req), milestoneBody.parse(req.body)) });
  });
  app.patch('/api/milestones/:id', access('manager'), async (req, reply) => {
    await projects.updateMilestone(currentUser(req), idOf(req), updateMilestoneBody.parse(req.body));
    return reply.status(204).send();
  });
  app.delete('/api/milestones/:id', access('manager'), async (req, reply) => {
    await projects.removeMilestone(currentUser(req), idOf(req));
    return reply.status(204).send();
  });

  app.get('/api/my/tasks', access('employee'), async (req) => tasks.mine(currentUser(req)));
  /** Everything with a date that still waits in the projects that the person may open. */
  app.get('/api/deadlines', access('employee'), async (req) => {
    const items = await tasks.open(currentUser(req), '0001-01-01', '9999-12-31');
    return { items: items.slice(0, MAX_DEADLINES), more: items.length > MAX_DEADLINES };
  });
  app.post('/api/projects/:id/tasks', access('manager'), async (req, reply) => {
    return reply.status(201).send({ id: await tasks.create(currentUser(req), idOf(req), createTaskBody.parse(req.body)) });
  });
  /** An employee changes only the state of their own tasks. */
  app.patch('/api/tasks/:id', access('employee'), async (req, reply) => {
    await tasks.update(currentUser(req), idOf(req), updateTaskBody.parse(req.body));
    return reply.status(204).send();
  });
  app.post('/api/tasks/:id/move', access('manager'), async (req, reply) => {
    await tasks.move(currentUser(req), idOf(req), moveTaskBody.parse(req.body).before);
    return reply.status(204).send();
  });
  app.delete('/api/tasks/:id', access('manager'), async (req, reply) => {
    await tasks.remove(currentUser(req), idOf(req));
    return reply.status(204).send();
  });

  app.post('/api/projects/:id/notes', access('employee'), async (req, reply) => {
    return reply.status(201).send({ id: await projects.addNote(currentUser(req), idOf(req), noteBody.parse(req.body).text) });
  });
  app.delete('/api/notes/:id', access('employee'), async (req, reply) => {
    await projects.removeNote(currentUser(req), idOf(req));
    return reply.status(204).send();
  });
  app.post('/api/projects/:id/links', access('manager'), async (req, reply) => {
    return reply.status(201).send({ id: await projects.addLink(currentUser(req), idOf(req), linkBody.parse(req.body)) });
  });
  app.delete('/api/links/:id', access('manager'), async (req, reply) => {
    await projects.removeLink(currentUser(req), idOf(req));
    return reply.status(204).send();
  });
  app.post('/api/projects/:id/costs', access('manager'), async (req, reply) => {
    return reply.status(201).send({ id: await projects.addCost(currentUser(req), idOf(req), costBody.parse(req.body)) });
  });
  app.delete('/api/costs/:id', access('manager'), async (req, reply) => {
    await projects.removeCost(currentUser(req), idOf(req));
    return reply.status(204).send();
  });

  /** The open accounts, for choosing an owner and members. */
  app.get('/api/accounts', access('manager'), async () => {
    const { rows } = await ctx.db.query('SELECT id, name, email, role FROM users WHERE NOT disabled ORDER BY lower(name), id');
    return rows;
  });
}
