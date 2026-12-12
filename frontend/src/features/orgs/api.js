export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createOrgApi(getToken) {
  async function call(method, path, body) {
    const res = await fetch(`/api/orgs${path}`, {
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

  return {
    list: () => call("GET", "/"),
    create: (name) => call("POST", "/", { name }),
    get: (id) => call("GET", `/${id}`),
    remove: (id) => call("DELETE", `/${id}`),
    members: (id) => call("GET", `/${id}/members`),
    addMember: (id, username) => call("POST", `/${id}/members`, { username }),
    removeMember: (id, userId) => call("DELETE", `/${id}/members/${userId}`),
    leave: (id) => call("DELETE", `/${id}/members/me`),
    setRole: (id, userId, role) => call("PATCH", `/${id}/members/${userId}`, { role }),
    rotateCode: (id) => call("POST", `/${id}/code/rotate`),
    invites: (id) => call("GET", `/${id}/invites`),
    createInvite: (id, options) => call("POST", `/${id}/invites`, options),
    revokeInvite: (id, inviteId) => call("DELETE", `/${id}/invites/${inviteId}`),
    joinWithCode: (code) => call("POST", "/join/code", { code }),
    joinWithInvite: (token) => call("POST", "/join/invite", { token }),
  };
}
