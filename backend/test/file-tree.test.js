import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { YSocketIO } from "y-socket.io/dist/server";
import { SocketIOProvider } from "y-socket.io";
import * as Y from "yjs";
import { attachDocumentAuthorization } from "../src/realtime.js";
import { enforceFileTreeIntegrity, validPath } from "../src/collab/fileTree.js";
import { setup } from "./helpers.js";

test("path validation rejects traversal, empty segments, forbidden characters and excess depth or length", () => {
    for (const ok of ["main.js", "src/app/index.js", "a b.txt", ".env", "constructor/x", "__proto__"]) assert.equal(validPath(ok), true, ok);
    const bad = ["", "/", "a//b", "/a", "a/", "..", "a/../b", "./a", "a\\b", "a:b", "a*b", "a?b", "a\nb", " a", "a ", "a.", "x".repeat(101),
        Array(13).fill("d").join("/"), Array(80).fill("abc").join("/"), null, undefined, 7];
    for (const path of bad) assert.equal(validPath(path), false, JSON.stringify(path));
});

async function boot() {
    const ctx = setup();
    const http = createServer();
    const io = new Server(http);
    const ySocketIO = new YSocketIO(io, { authenticate: () => true });
    ySocketIO.initialize();
    const rejected = [];
    enforceFileTreeIntegrity(ySocketIO, { onReject: (r) => rejected.push(r) });
    attachDocumentAuthorization({
        ySocketIO,
        verifyAccessToken: (t) => ({ userId: `u-${t}`, username: t, exp: Math.floor(Date.now() / 1000) + 600 }),
        orgService: ctx.service,
        legacyRoomAccess: () => false
    });
    await new Promise((r) => http.listen(0, r));
    const url = `http://127.0.0.1:${http.address().port}`;
    const providers = [];
    const join = (orgId, token) => {
        const doc = new Y.Doc();
        const provider = new SocketIOProvider(url, `y-org:${orgId}`, doc, { autoConnect: true, auth: { token } });
        providers.push(provider);
        const state = { doc, provider, disconnects: 0 };
        provider.socket.on("disconnect", () => { state.disconnects += 1; });
        return state;
    };
    const close = () => { providers.forEach((p) => p.destroy()); ySocketIO.documents.forEach((d) => d.destroy()); io.close(); http.close(); };
    return { ctx, join, rejected, close };
}
const until = async (fn) => { for (let i = 0; i < 150 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 20)); };

async function twoMembers(ctx) {
    const owner = ctx.register("owner"), bob = ctx.register("bob");
    const org = await ctx.service.createOrg(owner, "Tree Lab");
    const { code } = await ctx.service.getOrg(owner, org.id);
    await ctx.service.joinByCode(bob, code);
    return org;
}

test("creating a folder or a clashing file/folder pair never disconnects the other collaborator and reaches late joiners", async () => {
    const { ctx, join, close } = await boot();
    const org = await twoMembers(ctx);
    const alice = join(org.id, "owner"), bob = join(org.id, "bob");
    await until(() => alice.provider.socket.connected && bob.provider.socket.connected);

    // A folder, then the structure that used to crash every other client's renderer: "x" as a file and as a folder.
    alice.doc.transact(() => {
        alice.doc.getMap("folders").set("src", true);
        alice.doc.getMap("files").set("x", new Y.Text("file"));
        alice.doc.getMap("files").set("x/y", new Y.Text("nested"));
    });
    await until(() => bob.doc.getMap("files").has("x/y"));

    assert.deepEqual([...bob.doc.getMap("folders").keys()], ["src"]);
    assert.equal(bob.doc.getMap("files").get("x/y").toString(), "nested");
    assert.equal(bob.provider.socket.connected, true);
    assert.equal(bob.disconnects, 0, "the other user must stay connected");

    // A user who joins afterwards (the "log in again" case) receives the same structure.
    const late = join(org.id, "owner");
    await until(() => late.doc.getMap("files").has("x/y"));
    assert.deepEqual([...late.doc.getMap("files").keys()].sort(), ["x", "x/y"]);
    assert.deepEqual([...late.doc.getMap("folders").keys()], ["src"]);
    close();
});

test("invalid paths written by a modified client are removed and never reach other collaborators for good", async () => {
    const { ctx, join, rejected, close } = await boot();
    const org = await twoMembers(ctx);
    const alice = join(org.id, "owner"), mallory = join(org.id, "bob");
    await until(() => alice.provider.socket.connected && mallory.provider.socket.connected);

    mallory.doc.transact(() => {
        mallory.doc.getMap("files").set("../../etc/passwd", new Y.Text("x"));
        mallory.doc.getMap("files").set("ok.js", new Y.Text("fine"));
        mallory.doc.getMap("folders").set("a//b", true);
    });
    await until(() => rejected.length >= 2);
    await until(() => !alice.doc.getMap("files").has("../../etc/passwd") && alice.doc.getMap("files").has("ok.js"));

    assert.equal(alice.doc.getMap("files").has("../../etc/passwd"), false);
    assert.equal(alice.doc.getMap("files").has("ok.js"), true);
    assert.equal(alice.doc.getMap("folders").has("a//b"), false);
    // The server removed it from its own copy too, so late joiners never receive it.
    const late = join(org.id, "owner");
    await until(() => late.doc.getMap("files").has("ok.js"));
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual([...late.doc.getMap("files").keys()], ["ok.js"]);
    assert.equal(alice.disconnects, 0);
    close();
});
