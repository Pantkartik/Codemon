// UI-side mirror of backend/src/collab/access.js, used only to decide which controls to show.
// The server enforces every rule; a hidden button is a convenience, never a security boundary.
export const isOrgAdmin = (orgRole) => orgRole === "owner" || orgRole === "admin";
export const canCreateProject = isOrgAdmin;
export const canManageTeams = isOrgAdmin;
export const canManageRoster = (orgRole, teamRole) => isOrgAdmin(orgRole) || teamRole === "lead";
// Org admins arrive from the server already as "lead", so the project role is all the UI needs.
export const canManageProject = (projectRole) => projectRole === "lead";

// Leads plan milestones; contributors and leads keep checklists up to date.
export const canContribute = (projectRole) => projectRole === "lead" || projectRole === "contributor";

export const PROJECT_ROLES = ["lead", "contributor", "tester", "viewer"];
export const TEAM_ASSIGNMENT_ROLES = ["contributor", "tester", "viewer"];
// The Code Tester's power, shared with contributors and leads. Viewers are read-only.
export const canReportBug = (projectRole) => ["lead", "contributor", "tester"].includes(projectRole);
export const TEAM_ROLES = ["lead", "member"];

export const projectRoleLabel = (role) => ({ lead: "Lead", contributor: "Contributor", tester: "Code Tester", viewer: "Viewer" })[role] ?? role;
export const teamRoleLabel = (role) => ({ lead: "Lead", member: "Member" })[role] ?? role;
