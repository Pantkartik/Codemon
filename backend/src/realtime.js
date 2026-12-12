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
