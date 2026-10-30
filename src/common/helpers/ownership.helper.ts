/**
 * ============================================================
 * Ownership Helper — Single source of truth for "may I see this?"
 * ============================================================
 *
 * Rule: a user-owned resource (order, invoice, payment) is readable by
 *   - the user who owns it, or
 *   - any staff role (SUPER_ADMIN / ADMIN / MANAGER).
 *
 * Everyone else is denied. Callers decide the status code:
 *   - reads  → 404, so sequential ids cannot be used to probe which
 *              records exist
 *   - writes → 403, which is actionable for the caller
 */

import { Role } from '../enums/role.enum';

/** Roles that may act on any user's data. */
export const STAFF_ROLES: readonly Role[] = [
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.MANAGER,
];

/** True when the role is one that may act on any user's data. */
export function isStaffRole(role: Role | string | null | undefined): boolean {
  return typeof role === 'string' && (STAFF_ROLES as readonly string[]).includes(role);
}

export interface OwnedResourceAccess {
  /** `sub` from the JWT payload. */
  requesterId: number | null | undefined;
  /** `role` from the JWT payload. */
  requesterRole: Role | string | null | undefined;
  /** Owner of the resource. Null when the owning user was removed. */
  ownerId: number | null | undefined;
}

/**
 * True when the requester owns the resource or is staff.
 *
 * An orphaned resource (ownerId null — the owner's account was deleted,
 * since Order.user is ON DELETE SET NULL) is staff-only.
 */
export function canAccessOwnedResource({
  requesterId,
  requesterRole,
  ownerId,
}: OwnedResourceAccess): boolean {
  if (isStaffRole(requesterRole)) {
    return true;
  }

  if (typeof requesterId !== 'number' || typeof ownerId !== 'number') {
    return false;
  }

  return requesterId === ownerId;
}
