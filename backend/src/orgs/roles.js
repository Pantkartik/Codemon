// Role-based access control. The permission table is the single source of truth:
// to change what a role may do, edit this file only.
//
//   owner   creator of the organization (one per org)
//   admin   "sub-admin": shares the owner's day-to-day powers
//   member  can collaborate in the org workspace
//
// Two rules sit on top of the table:
//   1. Hierarchy: an actor may only act on someone of strictly lower rank.
//   2. The owner is immovable: nobody can remove or demote them.

export const ROLES = Object.freeze({ OWNER: "owner", ADMIN: "admin", MEMBER: "member" });
const RANK = { [ROLES.OWNER]: 3, [ROLES.ADMIN]: 2, [ROLES.MEMBER]: 1 };

export const PERMISSIONS = Object.freeze({
    "org:view": [ROLES.OWNER, ROLES.ADMIN, ROLES.MEMBER],
    "org:collaborate": [ROLES.OWNER, ROLES.ADMIN, ROLES.MEMBER],
    "org:leave": [ROLES.ADMIN, ROLES.MEMBER],
    "org:delete": [ROLES.OWNER],
    "members:add": [ROLES.OWNER, ROLES.ADMIN],
    "members:remove": [ROLES.OWNER, ROLES.ADMIN],
    "members:promote": [ROLES.OWNER, ROLES.ADMIN],
    "members:demote": [ROLES.OWNER],
    "invites:manage": [ROLES.OWNER, ROLES.ADMIN],
    "code:rotate": [ROLES.OWNER, ROLES.ADMIN]
});

export const isRole = (value) => Object.hasOwn(RANK, value);
export const rank = (role) => RANK[role] ?? 0;

export function can(role, permission) {
    return Boolean(PERMISSIONS[permission]?.includes(role));
}

// Whether `actorRole` may perform a member-targeted action on `targetRole`.
export function canActOn(actorRole, targetRole) {
    return rank(actorRole) > rank(targetRole);
}
