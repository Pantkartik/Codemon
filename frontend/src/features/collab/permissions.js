// UI-side mirror of backend/src/collab/access.js, used only to decide which controls to show.
// The server enforces every rule; a hidden button is a convenience, never a security boundary.
export const isOrgAdmin = (orgRole) => orgRole === "owner" || orgRole === "admin";
export const canCreateProject = isOrgAdmin;
export const canManageTeams = isOrgAdmin;
export const canManageRoster = (orgRole, teamRole) => isOrgAdmin(orgRole) || teamRole === "lead";
// Org admins arrive from the server already as "lead", so the project role is all the UI needs.
export const canManageProject = (projectRole) => projectRole === "lead";

export const PROJECT_ROLES = ["lead", "contributor", "viewer"];
export const TEAM_ASSIGNMENT_ROLES = ["contributor", "viewer"];
export const TEAM_ROLES = ["lead", "member"];

export const projectRoleLabel = (role) => ({ lead: "Lead", contributor: "Contributor", viewer: "Viewer" })[role] ?? role;
export const teamRoleLabel = (role) => ({ lead: "Lead", member: "Member" })[role] ?? role;
