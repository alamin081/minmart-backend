import { canAccessOwnedResource, isStaffRole, STAFF_ROLES } from './ownership.helper';
import { Role } from '../enums/role.enum';

describe('isStaffRole', () => {
  it.each([Role.SUPER_ADMIN, Role.ADMIN, Role.MANAGER])('is true for %s', (role) => {
    expect(isStaffRole(role)).toBe(true);
  });

  it.each([Role.USER, Role.DELIVERY_AGENT])('is false for %s', (role) => {
    expect(isStaffRole(role)).toBe(false);
  });

  it.each([undefined, null, '', 'ADMINISTRATOR', 'admin'])(
    'is false for malformed role %p',
    (role) => {
      expect(isStaffRole(role as Role | string | null | undefined)).toBe(false);
    },
  );
});

describe('canAccessOwnedResource', () => {
  it('allows the owner', () => {
    expect(
      canAccessOwnedResource({ requesterId: 7, requesterRole: Role.USER, ownerId: 7 }),
    ).toBe(true);
  });

  it('denies a different customer', () => {
    expect(
      canAccessOwnedResource({ requesterId: 8, requesterRole: Role.USER, ownerId: 7 }),
    ).toBe(false);
  });

  it.each(STAFF_ROLES)('allows staff role %s on someone else\'s resource', (role) => {
    expect(canAccessOwnedResource({ requesterId: 99, requesterRole: role, ownerId: 7 })).toBe(true);
  });

  it('denies a delivery agent on someone else\'s resource', () => {
    expect(
      canAccessOwnedResource({
        requesterId: 99,
        requesterRole: Role.DELIVERY_AGENT,
        ownerId: 7,
      }),
    ).toBe(false);
  });

  it('allows a delivery agent on their own resource', () => {
    expect(
      canAccessOwnedResource({
        requesterId: 7,
        requesterRole: Role.DELIVERY_AGENT,
        ownerId: 7,
      }),
    ).toBe(true);
  });

  describe('orphaned resources (owner account deleted — Order.user is ON DELETE SET NULL)', () => {
    it('are staff-only', () => {
      expect(
        canAccessOwnedResource({ requesterId: 7, requesterRole: Role.ADMIN, ownerId: null }),
      ).toBe(true);
      expect(
        canAccessOwnedResource({ requesterId: 7, requesterRole: Role.USER, ownerId: null }),
      ).toBe(false);
      expect(
        canAccessOwnedResource({ requesterId: 7, requesterRole: Role.USER, ownerId: undefined }),
      ).toBe(false);
    });
  });

  describe('malformed identities never grant access', () => {
    it.each([
      { requesterId: undefined, ownerId: undefined },
      { requesterId: null, ownerId: null },
      { requesterId: undefined, ownerId: 7 },
      { requesterId: 7, ownerId: undefined },
    ])('denies %p for a non-staff requester', ({ requesterId, ownerId }) => {
      expect(
        canAccessOwnedResource({ requesterId, requesterRole: Role.USER, ownerId }),
      ).toBe(false);
    });

    it('denies when the role is missing entirely', () => {
      expect(
        canAccessOwnedResource({ requesterId: 8, requesterRole: undefined, ownerId: 7 }),
      ).toBe(false);
    });

    // Guards against a '7' === 7 style mismatch if a payload ever
    // arrives with a string subject.
    it('does not coerce a string id into a match', () => {
      expect(
        canAccessOwnedResource({
          requesterId: '7' as unknown as number,
          requesterRole: Role.USER,
          ownerId: 7,
        }),
      ).toBe(false);
    });
  });
});
