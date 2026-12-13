import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { YSocketIO } from "y-socket.io/dist/server";
import * as Y from "yjs";
import { Awareness, encodeAwarenessUpdate, applyAwarenessUpdate } from "y-protocols/awareness";
import { attachDocumentAuthorization, enforceAwarenessIdentity } from "../src/realtime.js";
import { setup } from "./helpers.js";

async function boot() {
    const ctx = setup();
    const http = createServer();
    const io = new Server(http);
    const ySocketIO = new YSocketIO(io, { authenticate: () => true });
    ySocketIO.initialize();
    enforceAwarenessIdentity(ySocketIO);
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

test("awareness names are stamped from the token and cleared on disconnect", async () => {
    const { ctx, open, close } = await boot();
    const owner = ctx.register("owner"), bob = ctx.register("bob");
    const org = await ctx.service.createOrg(owner, "Presence Lab");
    const { code } = await ctx.service.getOrg(owner, org.id);
    await ctx.service.joinByCode(bob, code);

    const watcher = await open(org.id, "owner");
    const seen = new Awareness(new Y.Doc());
    watcher.s.on("awareness-update", (u) => applyAwarenessUpdate(seen, new Uint8Array(u), "remote"));

    const liar = await open(org.id, "bob");
    const fake = new Awareness(new Y.Doc());
    fake.setLocalState({ user: { name: "owner", color: "#ff0000" }, cursor: null });
    liar.s.emit("awareness-update", encodeAwarenessUpdate(fake, [fake.clientID]));

    const until = async (fn) => { for (let i = 0; i < 100 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 20)); };
    await until(() => seen.getStates().has(fake.clientID));
    assert.deepEqual(seen.getStates().get(fake.clientID).user, { name: "bob" });

    liar.s.close();
    await until(() => !seen.getStates().has(fake.clientID));
    assert.equal(seen.getStates().has(fake.clientID), false);
    fake.destroy(); seen.destroy();
    close();
});

test("a client relaying someone else's awareness cannot relabel their caret with its own name", async () => {
    const { ctx, open, close } = await boot();
    const owner = ctx.register("owner"), bob = ctx.register("bob");
    const org = await ctx.service.createOrg(owner, "Relay Lab");
    const { code } = await ctx.service.getOrg(owner, org.id);
    await ctx.service.joinByCode(bob, code);

    const until = async (fn) => { for (let i = 0; i < 100 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 20)); };
    const watcher = await open(org.id, "owner");
    const seen = new Awareness(new Y.Doc());
    watcher.s.on("awareness-update", (u) => applyAwarenessUpdate(seen, new Uint8Array(u), "remote"));

    // Bob introduces his own caret first.
    const bobClient = await open(org.id, "bob");
    const bobState = new Awareness(new Y.Doc());
    bobState.setLocalState({ user: { name: "bob" }, activity: "typing" });
    bobClient.s.emit("awareness-update", encodeAwarenessUpdate(bobState, [bobState.clientID]));
    await until(() => seen.getStates().has(bobState.clientID));

    // The owner's client then echoes what it heard about Bob, with a newer clock (as the stock provider does).
    const echo = new Awareness(new Y.Doc());
    applyAwarenessUpdate(echo, encodeAwarenessUpdate(bobState, [bobState.clientID]), "remote");
    echo.getStates().get(bobState.clientID).activity = "moving";
    echo.meta.get(bobState.clientID).clock += 1;
    watcher.s.emit("awareness-update", encodeAwarenessUpdate(echo, [bobState.clientID]));
    await until(() => seen.getStates().get(bobState.clientID)?.activity === "moving");
    assert.equal(seen.getStates().get(bobState.clientID).activity, "moving");
    assert.deepEqual(seen.getStates().get(bobState.clientID).user, { name: "bob" });
    [bobState, echo, seen].forEach((a) => a.destroy());
    close();
});
