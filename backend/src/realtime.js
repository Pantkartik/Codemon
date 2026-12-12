import { removeAwarenessStates } from "y-protocols/awareness";
import { bindTokenLifetime } from "./socketAuth.js";

const ORG_DOC = /^y-org:(.+)$/;

/**
 * Authorization and eviction for collaborative documents.
 *
 * y-socket.io serves each document on its own socket.io namespace named
 * "/yjs|<doc>". We authorize against the namespace the socket is actually
 * connecting to, not a client-supplied field, so a user cannot claim access to
 * room A while connecting to room B.
 *
 * Doc names:  y-org:<orgId>   organization workspace (membership required)
 *             y-<roomId>      legacy ad-hoc room (checked by `legacyRoomAccess`)
 */
export function attachDocumentAuthorization({ ySocketIO, verifyAccessToken, isSessionActive = async () => true, orgService, legacyRoomAccess }) {
    // Document sockets obey the same token lifetime as the main socket (see socketAuth.js).
    ySocketIO.nsp.use(async (socket, next) => {
        try {
            const user = verifyAccessToken(socket.handshake.auth?.token);
            if (!(await isSessionActive(user.sid))) return next(new Error("Unauthorized"));
            const docName = socket.nsp.name.replace(/^\/yjs\|/, "");
            const org = ORG_DOC.exec(docName);
            const allowed = org
                ? await orgService.canCollaborate(user.userId, org[1])
                : legacyRoomAccess(user, docName.replace(/^y-/, ""));
            if (!allowed) return next(new Error("Unauthorized"));
            bindTokenLifetime(socket, user, { verifyAccessToken });
            socket.data.orgId = org ? org[1] : null;
            return next();
        } catch {
            return next(new Error("Unauthorized"));
        }
    });

    // Membership changes take effect on live sockets, not just on the next connect.
    const evict = (predicate) => {
        for (const namespace of ySocketIO.nsp.children) {
            for (const socket of namespace.sockets.values()) if (predicate(socket.data)) socket.disconnect(true);
        }
    };
    orgService.events.on("member-removed", ({ orgId, userId }) =>
        evict((d) => d.orgId === orgId && d.user?.userId === userId));
    orgService.events.on("org-deleted", ({ orgId }) => evict((d) => d.orgId === orgId));
}

/**
 * Presence names come from the verified token, never from the client.
 *
 * Awareness is relayed by y-socket.io exactly as the client sent it, so a client
 * could otherwise label its cursor with any name. The server's awareness 'change'
 * event fires before the update is re-broadcast, so we overwrite `user` in place
 * with the authenticated username. Colour is derived from that name on each
 * client, so it is not trusted from the wire either. When a socket leaves, the
 * states it created are removed so no stale cursor label lingers.
 */
export function enforceAwarenessIdentity(ySocketIO) {
    ySocketIO.on("document-loaded", (doc) => {
        const owned = new Map(); // socket -> Set<clientId>
        doc.awareness.on("change", ({ added, updated }, origin) => {
            const socket = origin;
            const username = socket?.data?.user?.username;
            if (!socket || typeof socket.once !== "function" || !username) return;
            let ids = owned.get(socket);
            if (!ids) {
                ids = new Set();
                owned.set(socket, ids);
                socket.once("disconnect", () => {
                    owned.delete(socket);
                    removeAwarenessStates(doc.awareness, [...ids], null);
                });
            }
            for (const id of [...added, ...updated]) {
                const state = doc.awareness.getStates().get(id);
                if (!state) continue;
                ids.add(id);
                state.user = { name: username };
            }
        });
    });
}
