import { EventEmitter } from "node:events";

// In-process notifications so live sockets can be cut when a session is revoked.
//   "session-revoked"  { userId, sessionId }        logout, reuse detection, revoke one device
//   "sessions-revoked" { userId }                    logout everywhere
// Single-process only (like the rate limiter and the in-memory rooms); a
// multi-instance deployment would publish these over Redis or Postgres LISTEN/NOTIFY.
export const authEvents = new EventEmitter();
