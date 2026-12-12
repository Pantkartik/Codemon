// UI-side mirror of backend/src/orgs/roles.js, used only to decide which
// controls to show. The server enforces every rule; never rely on this for security.
const RANK = { owner: 3, admin: 2, member: 1 };

export const roleLabel = (role) => ({ owner: "Owner", admin: "Admin", member: "Member" })[role] ?? role;
export const canManage = (role) => role === "owner" || role === "admin";
export const canDeleteOrg = (role) => role === "owner";
export const canActOn = (actor, target) => (RANK[actor] ?? 0) > (RANK[target] ?? 0);
export const canPromote = (actor, target) => canManage(actor) && target === "member";
export const canDemote = (actor, target) => actor === "owner" && target === "admin";
