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

    milestones: (id, params = {}) => call("GET", `/projects/${id}/milestones${qs(params)}`),
    createMilestone: (id, input) => call("POST", `/projects/${id}/milestones`, input),
    updateMilestone: (id, mid, input) => call("PATCH", `/projects/${id}/milestones/${mid}`, input),
    closeMilestone: (id, mid) => call("POST", `/projects/${id}/milestones/${mid}/close`),
    reopenMilestone: (id, mid) => call("POST", `/projects/${id}/milestones/${mid}/reopen`),
    deleteMilestone: (id, mid) => call("DELETE", `/projects/${id}/milestones/${mid}`),
    tasks: (id, mid) => call("GET", `/projects/${id}/milestones/${mid}/tasks`),
    addTask: (id, mid, title) => call("POST", `/projects/${id}/milestones/${mid}/tasks`, { title }),
    setTaskDone: (id, mid, tid, done) => call("PATCH", `/projects/${id}/milestones/${mid}/tasks/${tid}`, { done }),
    deleteTask: (id, mid, tid) => call("DELETE", `/projects/${id}/milestones/${mid}/tasks/${tid}`),

    mentionable: (id) => call("GET", `/projects/${id}/mentionable`),
    bugs: (id, params = {}) => call("GET", `/projects/${id}/bugs${qs(params)}`),
    reportBug: (id, input) => call("POST", `/projects/${id}/bugs`, input),
    bug: (id, bid) => call("GET", `/projects/${id}/bugs/${bid}`),
    updateBug: (id, bid, input) => call("PATCH", `/projects/${id}/bugs/${bid}`, input),
    setBugStatus: (id, bid, status) => call("POST", `/projects/${id}/bugs/${bid}/status`, { status }),
    bugHistory: (id, bid, params = {}) => call("GET", `/projects/${id}/bugs/${bid}/history${qs(params)}`),
    bugComments: (id, bid, params = {}) => call("GET", `/projects/${id}/bugs/${bid}/comments${qs(params)}`),
    addBugComment: (id, bid, body) => call("POST", `/projects/${id}/bugs/${bid}/comments`, { body }),
    bugRequests: (id, bid) => call("GET", `/projects/${id}/bugs/${bid}/requests`),
    requestAssignment: (id, bid, message) => call("POST", `/projects/${id}/bugs/${bid}/requests`, { message }),
    decideAssignment: (id, bid, rid, decision) => call("POST", `/projects/${id}/bugs/${bid}/requests/${rid}/decision`, { decision }),
    clearResolver: (id, bid) => call("DELETE", `/projects/${id}/bugs/${bid}/resolver`),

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

/** Notifications belong to the signed-in user across organizations, so they are not under /api/orgs. */
export function createNotificationsApi(getToken) {
  async function call(method, path, body) {
    const res = await fetch(`/api/notifications${path}`, {
      method,
      headers: { Authorization: `Bearer ${getToken()}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data.code, data.message || "Request failed.");
    return data;
  }
  return {
    list: (unread = false) => call("GET", unread ? "?unread=true&limit=15" : "?limit=15"),
    unreadCount: () => call("GET", "/unread-count"),
    markRead: (ids) => call("POST", "/read", ids ? { ids } : { all: true }),
  };
}
