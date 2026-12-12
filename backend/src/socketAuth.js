// Socket authentication that does not stop at the handshake.
//
// A bearer token is only checked when a socket connects, so without this a socket
// opened with a 10 minute token would stay authorized for days. Each socket here:
//   - is cut off at its token's `exp` (reason "auth-expired"),
//   - can extend itself by sending a fresh token on the "reauth" event (the client
//     does this right after it refreshes, so nothing visibly reconnects),
//   - is cut off immediately when its session is revoked (logout, reuse detection).

const MAX_TIMEOUT = 2 ** 31 - 1;

function schedule(socket, claims, now) {
    clearTimeout(socket.data.expiryTimer);
    const ms = Math.min(Math.max(0, claims.exp * 1000 - now()), MAX_TIMEOUT);
    socket.data.expiryTimer = setTimeout(() => {
        socket.emit("auth-expired");
        socket.disconnect(true);
    }, ms);
    socket.data.expiryTimer.unref?.();
}

/** Records the verified identity on the socket and arms the expiry timer. */
export function bindTokenLifetime(socket, claims, { verifyAccessToken, now = Date.now } = {}) {
    socket.data.user = claims;
    schedule(socket, claims, now);
    socket.once("disconnect", () => clearTimeout(socket.data.expiryTimer));

    // A new token may extend the socket only for the same user and the same session;
    // otherwise a socket could be handed to a different account mid-flight.
    socket.on("reauth", (token, ack) => {
        const reply = typeof ack === "function" ? ack : () => {};
        try {
            const next = verifyAccessToken(token);
            if (next.userId !== socket.data.user.userId || next.sid !== socket.data.user.sid) throw new Error("identity changed");
            socket.data.user = next;
            schedule(socket, next, now);
            reply({ ok: true });
        } catch {
            reply({ ok: false });
            socket.disconnect(true);
        }
    });
}

/** Disconnects live sockets whose session was revoked. `sessionId` omitted = every session of the user. */
export function disconnectRevoked(sockets, { userId, sessionId }) {
    for (const socket of sockets) {
        const u = socket.data.user;
        if (u?.userId === userId && (!sessionId || u.sid === sessionId)) {
            socket.emit("auth-expired");
            socket.disconnect(true);
        }
    }
}

export function* allSockets(io, ySocketIO) {
    yield* io.sockets.sockets.values();
    if (ySocketIO) for (const namespace of ySocketIO.nsp.children) yield* namespace.sockets.values();
}

export function watchRevocations({ authEvents, io, ySocketIO }) {
    authEvents.on("session-revoked", (e) => disconnectRevoked(allSockets(io, ySocketIO), e));
    authEvents.on("sessions-revoked", (e) => disconnectRevoked(allSockets(io, ySocketIO), { userId: e.userId }));
}
