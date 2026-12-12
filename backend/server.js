import "./src/env.js"
import { assertConfig, reportDatabase } from "./src/startup.js"
assertConfig() // exit early with a readable message; must run before anything touches the database
import express from "express"
import {createServer} from "http"
import { Server } from "socket.io"
import {YSocketIO} from "y-socket.io/dist/server"
import cookieParser from "cookie-parser"
import path from 'path';
import { fileURLToPath } from 'url';
import helmet from "helmet"
import authRouter, { requireActiveSession, verifyAccessToken, ensureAuthDatabase, findUserByUsername, authEvents } from "./auth.js";
import { bindTokenLifetime, watchRevocations } from "./src/socketAuth.js";
import { requireEmailVerification } from "./src/config.js";
import { isSessionActive } from "./src/auth/store.js";
import { createOrgService } from "./src/orgs/service.js";
import { createPgRepository } from "./src/orgs/repository.pg.js";
import { getPool, describeError } from "./src/db/pool.js";
import { runMigrations } from "./src/db/migrate.js";
import { createYjsPostgresPersistence } from "./src/db/yjsPersistence.js";
import { createOrgRouter } from "./src/orgs/router.js";
import { createCollabService } from "./src/collab/service.js";
import { createPgCollabRepository } from "./src/collab/repository.pg.js";
import { createCollabRouter, createNotificationRouter } from "./src/collab/router.js";
import { attachDocumentAuthorization, enforceAwarenessIdentity } from "./src/realtime.js";
import { enforceFileTreeIntegrity } from "./src/collab/fileTree.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express()
// Behind a reverse proxy (Vercel, Render, nginx) req.ip is the proxy unless Express is told how many
// hops to trust. Too high lets clients spoof X-Forwarded-For and dodge rate limits; too low (unset)
// makes every user share one address. Set TRUST_PROXY=1 for a single proxy; leave unset when exposed directly.
if (process.env.TRUST_PROXY) app.set("trust proxy", /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY)
else if (process.env.NODE_ENV === "production") console.warn("TRUST_PROXY is not set: behind a proxy every client appears to share one IP, so login rate limits would apply to everyone at once.")
const clientOrigins = (process.env.CLIENT_ORIGIN ?? "").split(",").map((o) => o.trim()).filter(Boolean)
// CSP is built for the Monaco editor, which loads from jsDelivr, runs workers from blob: URLs and styles itself
// inline. It is enforced when CSP_ENFORCE=true and otherwise only reports to the browser console, so a missed
// source cannot silently break the editor: check the console, then enforce.
app.use(helmet({
    contentSecurityPolicy: {
        reportOnly: process.env.CSP_ENFORCE !== "true",
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "https://cdn.jsdelivr.net"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
            fontSrc: ["'self'", "data:", "https://cdn.jsdelivr.net"],
            imgSrc: ["'self'", "data:", "blob:"],
            connectSrc: ["'self'", "ws:", "wss:", ...clientOrigins],
            workerSrc: ["'self'", "blob:"],
            objectSrc: ["'none'"],
            frameAncestors: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"]
        }
    },
    // API responses carry tokens; make sure no cache keeps them.
    crossOriginResourcePolicy: { policy: "same-site" }
}))
app.use("/api", (req, res, next) => { res.set("Cache-Control", "no-store"); next() })
app.use(express.static("public"))
// 50mb is required by the GitHub push endpoint only, and is only parsed for signed-in users so an
// anonymous caller cannot make the server buffer 50 MB. Everything else stays small.
app.use('/api/github', requireActiveSession, express.json({ limit: '50mb' }))
app.use(express.json({ limit: '100kb' }))
app.use(cookieParser())
app.use('/api/auth', authRouter)

if (!requireEmailVerification()) {
    console.warn(`Email verification is OFF (REQUIRE_EMAIL_VERIFICATION is not true).${process.env.NODE_ENV === "production" ? " This is a production environment: anyone can register with any email address." : ""}`)
}
const orgService = createOrgService({ repo: createPgRepository(), findUserByUsername })
const withDatabase = (req, res, next) => ensureAuthDatabase().then(() => next(), (error) => { console.error(`org routes: ${describeError(error)}`); res.status(503).json({ message: "The server database is not configured correctly." }) })
// Opt-in: apply pending SQL migrations at boot (otherwise run `npm run migrate`).
if (process.env.AUTO_MIGRATE === "true") {
    runMigrations().then((applied) => applied.length && console.log(`migrations applied: ${applied.join(", ")}`))
        .catch((error) => console.error("migration failed:", error.message))
}
const orgRepo = createPgRepository()
const collabService = createCollabService({
    repo: createPgCollabRepository(),
    getOrgMembership: (orgId, userId) => orgRepo.getMembership(orgId, userId),
    listOrgMembers: (orgId) => orgRepo.listMembers(orgId),
    orgEvents: orgService.events
})
const requireOrgApiAuth = [requireActiveSession, withDatabase]
// Projects and teams first: it authenticates only its own paths (/:orgId/projects, /:orgId/teams) and falls through for the rest.
app.use('/api/orgs', createCollabRouter({ service: collabService, requireAuth: requireOrgApiAuth }))
app.use('/api/notifications', createNotificationRouter({ service: collabService, requireAuth: requireOrgApiAuth }))
app.use('/api/orgs', createOrgRouter({ service: orgService, requireAuth: requireOrgApiAuth }))

// Room Management
// rooms[roomId] = { type: 'public'|'private', passkey?: string, adminSocketId: string, users: Set<string> }
const rooms = new Map();
const passkeyRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8}$/;

app.get('/api/rooms', requireActiveSession, (req, res) => {
    const activeRooms = Array.from(rooms.entries()).map(([id, data]) => ({
        id,
        type: data.type,
        usersCount: data.users.size,
        hasAdmin: !!data.adminSocketId
    }));
    res.json(activeRooms);
});

app.post('/api/room/create', requireActiveSession, (req, res) => {
    const { id, type, passkey } = req.body ?? {};
    const roomId = typeof id === 'string' ? id.trim() : '';

    if (!roomId) {
        return res.status(400).json({ success: false, message: "Room ID is required" });
    }
    if (type !== 'public' && type !== 'private') {
        return res.status(400).json({ success: false, message: "Room type must be public or private" });
    }
    if (rooms.has(roomId)) {
        return res.status(400).json({ success: false, message: "Room already exists" });
    }
    if (type === 'private') {
        if (!passkeyRegex.test(passkey)) {
            return res.status(400).json({ success: false, message: "Passkey must be exactly 8 characters containing upper, lower, number, and special character." });
        }
    }
    rooms.set(roomId, {
        type,
        passkey: type === 'private' ? passkey : null,
        adminSocketId: null,
        users: new Set(),
        members: new Map(),
        pendingRequests: new Map()
    });
    res.json({ success: true });
});

// GitHub Push Endpoint
app.post('/api/github/push', async (req, res) => {
    const { token, repo, commitMessage, files } = req.body;
    if (!token || !repo || !files) return res.status(400).json({ error: "Missing parameters" });

    try {
        // Simple multiple file commit via GitHub API is complex (requires trees and commits). 
        // For simplicity and speed in this demo, we'll sequentially create/update files.
        // A robust solution uses the Git Database API (trees, commits, refs).
        
        // 1. Get default branch
        const repoRes = await fetch(`https://api.github.com/repos/${repo}`, {
            headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/vnd.github.v3+json' }
        });
        if (!repoRes.ok) throw new Error("Repository not found or bad token");
        const repoData = await repoRes.json();
        const branch = repoData.default_branch;

        for (const file of files) {
            // Check if file exists to get its SHA
            let sha = undefined;
            const fileRes = await fetch(`https://api.github.com/repos/${repo}/contents/${file.path}?ref=${branch}`, {
                headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/vnd.github.v3+json' }
            });
            if (fileRes.ok) {
                const fileData = await fileRes.json();
                sha = fileData.sha;
            }

            // Create or update file
            const contentEncoded = Buffer.from(file.content).toString('base64');
            const updateRes = await fetch(`https://api.github.com/repos/${repo}/contents/${file.path}`, {
                method: 'PUT',
                headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/vnd.github.v3+json' },
                body: JSON.stringify({
                    message: commitMessage || `Update ${file.path}`,
                    content: contentEncoded,
                    branch: branch,
                    sha: sha
                })
            });
            
            if (!updateRes.ok) {
                const err = await updateRes.text();
                throw new Error(`Failed to push ${file.path}: ${err}`);
            }
        }
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});


const httpServer=createServer(app)
// CLIENT_ORIGIN (comma separated) restricts cross-origin sockets; unset keeps same-origin only.
const allowedOrigins = clientOrigins
const io=new Server(httpServer,{ cors: allowedOrigins?.length ? { origin: allowedOrigins, methods:["GET","POST"] } : undefined })

io.use(async (socket, next) => {
    try {
        const claims = verifyAccessToken(socket.handshake.auth?.token);
        // A socket opened with a revoked session's still-unexpired token must not connect either.
        if (!(await isSessionActive(claims.sid))) throw new Error("revoked");
        bindTokenLifetime(socket, claims, { verifyAccessToken });
        next();
    } catch {
        next(new Error("Authentication required"));
    }
});

const ySocketIO=new YSocketIO(io, {
    // Token check only; per-document authorization happens in attachDocumentAuthorization.
    authenticate: (handshake) => {
        try { verifyAccessToken(handshake.auth?.token); return true; } catch { return false; }
    }
})
if (process.env.DATABASE_URL) {
    // y-socket.io only exposes LevelDB publicly; its `persistence` slot accepts any
    // object with the same shape, which is how Postgres plugs in.
    ySocketIO.persistence = createYjsPostgresPersistence(getPool())
}
ySocketIO.initialize()
watchRevocations({ authEvents, io, ySocketIO })
enforceAwarenessIdentity(ySocketIO)
enforceFileTreeIntegrity(ySocketIO, { onReject: ({ map, paths }) => console.warn(`rejected ${paths.length} invalid ${map} path(s) from a collaborator`) })
attachDocumentAuthorization({
    ySocketIO,
    verifyAccessToken,
    isSessionActive,
    orgService,
    legacyRoomAccess: (user, roomId) => Boolean(rooms.get(roomId)?.members.get(user.userId)?.size)
})

function removeSocketFromRoom(socket) {
    const roomId = socket.roomId;
    if (!roomId) return;
    const room = rooms.get(roomId);
    socket.roomId = null;
    if (!room) return;

    room.users.delete(socket.id);
    const memberSockets = room.members.get(socket.data.user.userId);
    memberSockets?.delete(socket.id);
    if (memberSockets?.size === 0) room.members.delete(socket.data.user.userId);
    room.pendingRequests.delete(socket.id);
    socket.leave(`sys-${roomId}`);

    if (room.users.size === 0) {
        rooms.delete(roomId);
        return;
    }
    if (room.adminSocketId === socket.id) {
        room.adminSocketId = Array.from(room.users)[0];
        io.to(room.adminSocketId).emit('admin-promoted');
    }
}

io.on('connection', (socket) => {
    socket.on('join-room-req', ({ roomId, passkey } = {}) => {
        if (typeof roomId !== 'string' || !roomId.trim()) {
            return socket.emit('join-decision', { success: false, message: "Room ID is required" });
        }
        roomId = roomId.trim();
        const room = rooms.get(roomId);
        if (!room) return socket.emit('join-decision', { success: false, message: "Room not found" });

        if (socket.roomId === roomId && room.users.has(socket.id)) {
            return socket.emit('join-decision', { success: true, isAdmin: room.adminSocketId === socket.id });
        }
        if (socket.roomId) removeSocketFromRoom(socket);

        if (room.type === 'public' && room.users.size >= 20) {
            return socket.emit('join-decision', { success: false, message: "Room is full (max 20)" });
        }

        if (room.type === 'private') {
            if (room.passkey !== passkey) return socket.emit('join-decision', { success: false, message: "Invalid passkey" });
            
            // Require Admin approval if an admin exists and it's not the first user
            if (room.users.size > 0 && room.adminSocketId) {
                room.pendingRequests.set(socket.id, socket.data.user.username);
                io.to(room.adminSocketId).emit('join-request', {
                    socketId: socket.id,
                    username: socket.data.user.username,
                    roomId
                });
                return socket.emit('join-pending', { message: "Waiting for the room admin to approve your request." });
            }
        }

        // First user or public room -> join directly
        const isAdmin = room.users.size === 0;
        finalizeJoin(socket, room, roomId);
        if (isAdmin) room.adminSocketId = socket.id;
        socket.emit('join-decision', { success: true, isAdmin });
        io.emit('rooms-updated');
    });

    socket.on('admin-decision', ({ reqSocketId, approved, roomId }) => {
        const room = rooms.get(roomId);
        if (!room || socket.id !== room.adminSocketId || !room.pendingRequests.has(reqSocketId)) return;
        const reqSocket = io.sockets.sockets.get(reqSocketId);
        room.pendingRequests.delete(reqSocketId);

        if (approved) {
            if (reqSocket) {
                finalizeJoin(reqSocket, room, roomId);
                reqSocket.emit('join-decision', { success: true, isAdmin: false });
                io.emit('rooms-updated');
            }
        } else {
            reqSocket?.emit('join-decision', { success: false, message: "Admin denied your request" });
        }
    });

    socket.on('cancel-join-request', ({ roomId } = {}) => {
        rooms.get(roomId)?.pendingRequests.delete(socket.id);
    });

    function finalizeJoin(socket, room, roomId) {
        socket.join(`sys-${roomId}`); // System room for tracking
        room.users.add(socket.id);
        const userId = socket.data.user.userId;
        if (!room.members.has(userId)) room.members.set(userId, new Set());
        room.members.get(userId).add(socket.id);
        socket.roomId = roomId;
    }

    socket.on('leave-room', () => {
        removeSocketFromRoom(socket);
        io.emit('rooms-updated');
    });

    socket.on('disconnect', () => {
        removeSocketFromRoom(socket);
        io.emit('rooms-updated');
    });
});

app.get('/health',(req,res)=> res.status(200).json({ message:"ok", success:true }))

// Serve static frontend in production
app.use(express.static(path.join(__dirname, '../frontend/dist')));
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '../frontend/dist/index.html'));
});

const PORT = process.env.PORT || 3000;
// Last-resort handler: every 500 is logged with its real cause (never secrets), then answered generically.
app.use((error, req, res, next) => {
    if (!((error.status ?? error.statusCode) >= 400 && (error.status ?? error.statusCode) < 500)) console.error(`500 ${req.method} ${req.path}: ${describeError(error)}`)
    if (res.headersSent) return next(error)
    // Client mistakes (for example malformed JSON) keep their own 4xx status.
    const status = error.status ?? error.statusCode
    if (status >= 400 && status < 500) return res.status(status).json({ message: "Invalid request." })
    res.status(500).json({ message: "Something went wrong on the server." })
})
process.on("unhandledRejection", (reason) => console.error("unhandled rejection:", describeError(reason)))

httpServer.listen(PORT,()=> {
    console.log(`Server is running on port ${PORT}`)
    reportDatabase()
})