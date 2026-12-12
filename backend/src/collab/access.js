// Authorization model for projects and teams. Like orgs/roles.js, the tables in
// this file are the single source of truth: change a policy here and add a test.
//
// Three layers, evaluated in this order:
//   1. Organization role (owner / admin / member). Not a member of the org means
//      "does not exist" (404) for everything below.
//   2. Org owners and admins hold an implicit "lead" role on every project and
//      may manage every team in their organization.
//   3. Everyone else holds a project role only through an explicit grant:
//        - a direct membership (lead / contributor / viewer), and/or
//        - a team assigned to the project (contributor / viewer).
//      The effective role is the highest of all grants. A team can never grant
//      "lead": leadership is a named, accountable person, not a group.

export const ORG_ROLES = Object.freeze({ OWNER: "owner", ADMIN: "admin", MEMBER: "member" });
export const PROJECT_ROLES = Object.freeze({ LEAD: "lead", CONTRIBUTOR: "contributor", TESTER: "tester", VIEWER: "viewer" });
export const TEAM_ROLES = Object.freeze({ LEAD: "lead", MEMBER: "member" });
// Roles a team assignment may carry. "lead" is deliberately absent.
export const TEAM_ASSIGNMENT_ROLES = Object.freeze([PROJECT_ROLES.CONTRIBUTOR, PROJECT_ROLES.TESTER, PROJECT_ROLES.VIEWER]);

// A strict ladder: each role can do everything the one below it can, so "highest grant wins" is exact.
const PROJECT_RANK = { [PROJECT_ROLES.LEAD]: 4, [PROJECT_ROLES.CONTRIBUTOR]: 3, [PROJECT_ROLES.TESTER]: 2, [PROJECT_ROLES.VIEWER]: 1 };

const { OWNER, ADMIN } = ORG_ROLES;
const { LEAD, CONTRIBUTOR, TESTER, VIEWER } = PROJECT_ROLES;

// Organization-wide actions.
export const ORG_PERMISSIONS = Object.freeze({
    "projects:create": [OWNER, ADMIN],
    "teams:create": [OWNER, ADMIN],
    "teams:edit": [OWNER, ADMIN],
    "teams:delete": [OWNER, ADMIN],
    "teams:set-lead": [OWNER, ADMIN]
});

// Actions on one project, by effective project role.
export const PROJECT_PERMISSIONS = Object.freeze({
    "project:view": [LEAD, CONTRIBUTOR, TESTER, VIEWER],
    "project:edit": [LEAD],
    "project:archive": [LEAD],
    "project:members": [LEAD],
    "project:teams": [LEAD],
    // Milestones: leads plan them; contributors keep their checklists up to date.
    "milestone:manage": [LEAD],
    "milestone:contribute": [LEAD, CONTRIBUTOR],
    // Bugs. The tester's special power is to file them; viewers are strictly read-only. Only people who can
    // fix (lead, contributor) may ask to be the resolver. Triage and assignment decisions belong to leads
    // (org owners and admins hold an implicit lead role).
    "bug:report": [LEAD, CONTRIBUTOR, TESTER],
    "bug:comment": [LEAD, CONTRIBUTOR, TESTER],
    "bug:request": [LEAD, CONTRIBUTOR],
    "bug:triage": [LEAD],
    "bug:assign": [LEAD]
});

/** Roles that may be made a bug's resolver. */
export const canResolveBugs = (projectRole) => canInProject(projectRole, "bug:request");

export const isProjectRole = (value) => Object.hasOwn(PROJECT_RANK, value);
export const isTeamRole = (value) => value === TEAM_ROLES.LEAD || value === TEAM_ROLES.MEMBER;
export const isOrgAdmin = (orgRole) => orgRole === OWNER || orgRole === ADMIN;

export const canInOrg = (orgRole, permission) => Boolean(ORG_PERMISSIONS[permission]?.includes(orgRole));
export const canInProject = (projectRole, permission) => Boolean(projectRole && PROJECT_PERMISSIONS[permission]?.includes(projectRole));

/**
 * The role a person effectively holds on a project, or null for no access.
 * `directRole` is their project membership, `teamRoles` the roles of every
 * assigned team they belong to.
 */
export function effectiveProjectRole({ orgRole, directRole = null, teamRoles = [] }) {
    if (isOrgAdmin(orgRole)) return LEAD;
    let best = null;
    for (const role of [directRole, ...teamRoles]) {
        if (isProjectRole(role) && (best === null || PROJECT_RANK[role] > PROJECT_RANK[best])) best = role;
    }
    return best;
}

/** Managing a team's roster: org admins, or the team's own lead. */
export const canManageTeamRoster = (orgRole, teamRole) => isOrgAdmin(orgRole) || teamRole === TEAM_ROLES.LEAD;
