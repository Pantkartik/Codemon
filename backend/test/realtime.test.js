import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { YSocketIO } from "y-socket.io/dist/server";
import { attachDocumentAuthorization } from "../src/realtime.js";
import { setup } from "./helpers.js";

async function boot() {
    const ctx = setup();
    const http = createServer();
    const io = new Server(http);
    const ySocketIO = new YSocketIO(io, { authenticate: () => true });
    ySocketIO.initialize();
    attachDocumentAuthorization({
        ySocketIO,
        verifyAccessToken: (t) => { if (!t) throw new Error("no token"); return { userId: `u-${t}`, username: t, exp: Math.floor(Date.now() / 1000) + 600 }; },
        orgService: ctx.service,
        legacyRoomAccess: () => false
    });
    await new Promise((r) => http.listen(0, r));
    const url = `http://127.0.0.1:${http.address().port}`;
    const clients = [];
    const open = (orgId, token) => new Promise((resolve) => {
        const s = connect(`${url}/yjs|y-org:${orgId}`, { auth: { token }, reconnection: false, transports: ["websocket"] });
        clients.push(s);
        s.on("connect", () => resolve({ s, ok: true }));
        s.on("connect_error", () => { s.close(); resolve({ s, ok: false }); });
    });
    return { ctx, open, close: () => { clients.forEach((c) => c.close()); ySocketIO.documents.forEach((d) => d.destroy()); io.close(); http.close(); } };
}

test("only members connect to an org document, and removal evicts live sockets", async () => {
    const { ctx, open, close } = await boot();
    const owner = ctx.register("owner"), bob = ctx.register("bob");
    const org = await ctx.service.createOrg(owner, "Realtime Lab");
    const { code } = await ctx.service.getOrg(owner, org.id);
    await ctx.service.joinByCode(bob, code);

    assert.equal((await open(org.id, "stranger")).ok, false);
    const member = await open(org.id, "bob");
    assert.equal(member.ok, true);

    const dropped = new Promise((r) => member.s.on("disconnect", r));
    await ctx.service.removeMember(owner, org.id, bob.userId);
    await dropped;
    assert.equal((await open(org.id, "bob")).ok, false);
    close();
});
