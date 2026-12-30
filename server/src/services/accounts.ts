import { audit } from '../audit.ts';
import type { Config } from '../config.ts';
import type { Queryable } from '../db/database.ts';
import { HttpError } from '../errors.ts';

/**
 * Gives an account the memberships that were added with its email address before it existed. Only for an address that
 * an administrator has given or the provider has verified: a membership opens the project.
 */
export async function linkMembers(tx: Queryable, userId: number, email: string): Promise<void> {
  await tx.query(
    `UPDATE members m SET user_id = $1
      WHERE m.user_id IS NULL AND m.email = $2 AND NOT EXISTS (SELECT 1 FROM members o WHERE o.project_id = m.project_id AND o.user_id = $1)`,
    [userId, email],
  );
}

/** Deletes an account that is closed, and tells whether it was. Projects and tasks stay, without the account. */
export async function removeClosedAccount(tx: Queryable, userId: number, actorId: number | null, now: Date): Promise<boolean> {
  const { rowCount } = await tx.query('DELETE FROM users WHERE id = $1 AND disabled', [userId]);
  if (rowCount) await audit(tx, now, { actorId, action: 'user.delete', entity: 'user', entityId: userId });
  return Boolean(rowCount);
}

const ADMIN_LOCK = 4_215_081;

/**
 * Refuses a change that would leave the application without an administrator who can sign in. Call it before the
 * account is locked or changed: it makes such changes wait for each other.
 */
export async function requireAnotherAdmin(tx: Queryable, userId: number, config: Pick<Config, 'oidc'>): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock($1)', [ADMIN_LOCK]);
  // Without single sign-on, an administrator who has always used it cannot sign in.
  const { rows } = await tx.query<{ others: number; self: number }>(
    `SELECT count(*) FILTER (WHERE id <> $1) AS others, count(*) FILTER (WHERE id = $1) AS self
       FROM users WHERE role = 'admin' AND NOT disabled AND ($2 OR password_hash IS NOT NULL)`,
    [userId, config.oidc !== null],
  );
  if (rows[0]!.self > 0 && rows[0]!.others === 0) {
    throw new HttpError(409, 'At least one active administrator is required', 'last_admin');
  }
}
