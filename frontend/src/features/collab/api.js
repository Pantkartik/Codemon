import { ApiError } from "../orgs/api";

/** REST client for projects and teams, scoped to one organization. Identity comes from the bearer token only. */
export function createCollabApi(getToken, orgId) {
  async function call(method, path, body) {
    const res = await fetch(`/api/orgs/${orgId}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${getToken()}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data.code, data.message || "Request failed.");
    return data;
  }
  const qs = (params) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
    return q.size ? `?${q}` : "";
  };

  return {
    projects: (params = {}) => call("GET", `/projects${qs(params)}`),
    createProject: (input) => call("POST", "/projects", input),
    project: (id) => call("GET", `/projects/${id}`),
    updateProject: (id, input) => call("PATCH", `/projects/${id}`, input),
    archiveProject: (id) => call("POST", `/projects/${id}/archive`),
    unarchiveProject: (id) => call("POST", `/projects/${id}/unarchive`),
    projectEvents: (id, params = {}) => call("GET", `/projects/${id}/events${qs(params)}`),
    projectMembers: (id) => call("GET", `/projects/${id}/members`),
    addProjectMember: (id, userId, role) => call("POST", `/projects/${id}/members`, { userId, role }),
    setProjectMemberRole: (id, userId, role) => call("PATCH", `/projects/${id}/members/${userId}`, { role }),
    removeProjectMember: (id, userId) => call("DELETE", `/projects/${id}/members/${userId}`),
    projectTeams: (id) => call("GET", `/projects/${id}/teams`),
    assignTeam: (id, teamId, role) => call("POST", `/projects/${id}/teams`, { teamId, role }),
    setTeamAssignmentRole: (id, teamId, role) => call("PATCH", `/projects/${id}/teams/${teamId}`, { role }),
    unassignTeam: (id, teamId) => call("DELETE", `/projects/${id}/teams/${teamId}`),

    teams: (params = {}) => call("GET", `/teams${qs(params)}`),
    createTeam: (input) => call("POST", "/teams", input),
    team: (id) => call("GET", `/teams/${id}`),
    updateTeam: (id, input) => call("PATCH", `/teams/${id}`, input),
    deleteTeam: (id) => call("DELETE", `/teams/${id}`),
    teamMembers: (id) => call("GET", `/teams/${id}/members`),
    addTeamMember: (id, userId, role) => call("POST", `/teams/${id}/members`, { userId, role }),
    setTeamMemberRole: (id, userId, role) => call("PATCH", `/teams/${id}/members/${userId}`, { role }),
    removeTeamMember: (id, userId) => call("DELETE", `/teams/${id}/members/${userId}`),
  };
}
