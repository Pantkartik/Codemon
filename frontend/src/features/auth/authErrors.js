/**
 * Message to show for a failed auth response. The server always answers with JSON `{ message }`, so a
 * response without one did not come from our API at all (a crashed or misrouted deployment, a gateway
 * error page). Saying "Authentication failed" then sends people to check their password when the real
 * problem is the server; say so instead.
 */
export function authFailureMessage(status, data, fallback = "Authentication failed.") {
  if (typeof data?.message === "string" && data.message) return data.message;
  if (status >= 500) return `The server is not responding correctly (HTTP ${status}). This is not a problem with your credentials; try again shortly.`;
  if (status === 404) return "The sign-in service was not found (HTTP 404). The app may be misconfigured.";
  return fallback;
}
