// Who may see and change what. Every permission of the application is decided here and nowhere else.
//
// Two checks protect a request:
//  1. Every route names its access level (`access()` in http.ts). The server does not start if a route has none.
//  2. What a person sees and changes of a project depends on how the two are related (`relationTo`).

export const ROLES = ['employee', 'manager', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/**
 * `public`: no sign-in. A role: a session of an account with at least that role. `suite`, `suiteManager` and
 * `suiteAdmin`: an access token of the single sign-on provider for Business Suite, with at least that role.
 */
export type Access = 'public' | Role | 'suite' | 'suiteManager' | 'suiteAdmin';

const RANK: Record<Role, number> = { employee: 0, manager: 1, admin: 2 };

export function hasRole(role: Role, needed: Role): boolean {
  return RANK[role] >= RANK[needed];
}

export interface Viewer {
  userId: number;
  role: Role;
}

/** What the relation is decided from. `memberId` is the viewer's own membership, or null. */
export interface ProjectAccess {
  ownerId: number | null;
  memberId: number | null;
}

/**
 * How the viewer is related to a project:
 * - `admin`: sees and changes every project
 * - `owner`: is responsible for the project and has the role for it: sees and changes everything in it
 * - `member`: takes part in the project: sees everything but the money, and moves their own tasks forward
 * - `none`: for them the project does not exist
 *
 * The role of a manager alone opens no project of others.
 */
export type Relation = 'admin' | 'owner' | 'member' | 'none';

export function relationTo(viewer: Viewer, project: ProjectAccess): Relation {
  if (viewer.role === 'admin') return 'admin';
  if (project.ownerId === viewer.userId) return hasRole(viewer.role, 'manager') ? 'owner' : 'member';
  return project.memberId === null ? 'none' : 'member';
}

/** The same rule as `relationTo` for a query: the projects `p` that the viewer may open. */
export function visibleProjects(viewer: Viewer, values: unknown[]): string {
  if (viewer.role === 'admin') return 'true';
  values.push(viewer.userId);
  const me = `$${values.length}`;
  return `(p.owner_id = ${me} OR EXISTS (SELECT 1 FROM members own WHERE own.project_id = p.id AND own.user_id = ${me}))`;
}

/** Changing the project itself, its members, plan, tasks, links and costs. */
export const manages = (relation: Relation): boolean => relation === 'admin' || relation === 'owner';

/** The hourly rate, the budget, the costs and what has been invoiced. */
export const seesMoney = (relation: Relation): boolean => manages(relation);

/** The state of a task: those who manage the project, and the person whose task it is. */
export const movesTask = (relation: Relation, project: ProjectAccess, assigneeId: number | null): boolean =>
  manages(relation) || (relation === 'member' && assigneeId !== null && assigneeId === project.memberId);

/** A note is removed by its writer, or by those who manage the project. */
export const removesNote = (relation: Relation, viewer: Viewer, authorId: number | null): boolean =>
  manages(relation) || (relation === 'member' && authorId === viewer.userId);
