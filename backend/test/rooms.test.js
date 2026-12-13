import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createMemoryRoomRepository } from "../src/rooms/repository.memory.js";
import { createPgRoomRepository } from "../src/rooms/repository.pg.js";
import { createRoomService } from "../src/rooms/service.js";
import { createLiveRooms } from "../src/rooms/live.js";
import { validatePasskey, hashPasskey } from "../src/rooms/passkeys.js";
import { TEST_DATABASE_URL, testPool, rejects, user } from "./helpers.js";
import * as store from "../src/auth/store.js";

const SECRET = "test-secret-test-secret-test-secret!";

// Rooms run against memory always and against Postgres when TEST_DATABASE_URL is set.
const backends = [
    ["memory", async () => ({ repo: createMemoryRoomRepository(), user: async (n) => user(`${n}-${randomUUID().slice(0, 6)}`) })],
    ["postgres", async () => {
        const pool = await testPool();
        const register = async (name) => {
            const u = await store.createUser({ username: `${name}-${randomUUID().slice(0, 8)}`.slice(0, 24), email: `${randomUUID()}@test.local`, passwordHash: "x" });
            await store.markVerified(u.id);
            return { userId: u.id, username: u.username };
        };
        return { repo: createPgRoomRepository(pool), user: register };
    }]
];
for (const [name, boot] of backends) {
    const skip = name === "postgres" && !TEST_DATABASE_URL && "set TEST_DATABASE_URL";
    const t = (title, fn) => test(`[${name}] ${title}`, { skip }, async () => {
        const { repo, user: mk } = await boot();
        await fn({ service: createRoomService({ repo, secret: () => SECRET }), mk, repo });
    });
    const rid = (p = "room") => `${p}-${randomUUID().slice(0, 8)}`;
    // Passkeys are globally unique and the Postgres database outlives a run, so tests draw fresh ones.
    const pk = (suffix = "") => randomUUID().replace(/-/g, "").slice(0, 8 - suffix.length) + suffix;

    t("any 8 characters work as a passkey: no case, digit or symbol rules", async ({ service, mk }) => {
        const owner = await mk("owner");
        for (const passkey of [pk("x").toLowerCase(), pk("X").toUpperCase(), String(Date.now()).slice(-8), pk("!").replace(/[a-f0-9]/g, "#"), `${pk().slice(0, 3)} ${pk().slice(0, 4)}`.slice(0, 8), `ünï${pk().slice(0, 5)}`]) {
            const room = await service.createRoom(owner, { id: rid(), type: "private", passkey });
            assert.equal(room.type, "private");
        }
    });

    t("passkey must be exactly 8 characters", async ({ service, mk }) => {
        const owner = await mk("owner");
        for (const passkey of ["", "short", "sevench", "ninechars", undefined, 12345678, "a\tbcdefg"]) {
            await rejects(service.createRoom(owner, { id: rid(), type: "private", passkey }), 400);
        }
    });

    t("a passkey can only belong to one room, whoever creates it", async ({ service, mk }) => {
        const [a, b] = [await mk("a"), await mk("b")];
        const same = pk(), race = pk();
        await service.createRoom(a, { id: rid(), type: "private", passkey: same });
        const err = await rejects(service.createRoom(b, { id: rid(), type: "private", passkey: same }), 409);
        assert.equal(err.code, "passkey_taken");
        // Concurrent creation cannot slip two through either: the constraint, not a pre-check, decides.
        const results = await Promise.allSettled([1, 2, 3].map(() => service.createRoom(b, { id: rid(), type: "private", passkey: race })));
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    });

    t("room IDs are unique and cannot impersonate organization workspaces", async ({ service, mk }) => {
        const owner = await mk("owner");
        const id = rid();
        await service.createRoom(owner, { id, type: "public" });
        const err = await rejects(service.createRoom(await mk("other"), { id, type: "public" }), 409);
        assert.equal(err.code, "room_exists");
        await rejects(service.createRoom(owner, { id: "org:abc", type: "public" }), 400);
        await rejects(service.createRoom(owner, { id: "  ", type: "public" }), 400);
        await rejects(service.createRoom(owner, { id: "x".repeat(65), type: "public" }), 400);
        await rejects(service.createRoom(owner, { id: rid(), type: "secret" }), 400);
    });

    t("the passkey is stored hashed and only the right one matches", async ({ service, mk, repo }) => {
        const owner = await mk("owner");
        const id = rid();
        const key = pk("A");
        await service.createRoom(owner, { id, type: "private", passkey: key });
        const stored = await repo.getRoom(id);
        assert.notEqual(stored.passkeyHash, key);
        assert.equal(stored.passkeyHash, hashPasskey(key, SECRET));
        assert.equal(service.checkPasskey(stored, key), true);
        assert.equal(service.checkPasskey(stored, key.toLowerCase()), false);
        assert.equal(service.checkPasskey(stored, undefined), false);
    });

    t("My Rooms data: own rooms of any type, plus public rooms, never other people's private rooms", async ({ service, mk }) => {
        const [a, b] = [await mk("a"), await mk("b")];
        const [aPub, aPriv, bPub, bPriv] = [rid("apub"), rid("apriv"), rid("bpub"), rid("bpriv")];
        await service.createRoom(a, { id: aPub, type: "public" });
        await service.createRoom(a, { id: aPriv, type: "private", passkey: pk() });
        await service.createRoom(b, { id: bPub, type: "public" });
        await service.createRoom(b, { id: bPriv, type: "private", passkey: pk() });
        const view = Object.fromEntries((await service.listRooms(a)).filter((r) => [aPub, aPriv, bPub, bPriv].includes(r.id)).map((r) => [r.id, r.mine]));
        assert.deepEqual(view, { [aPub]: true, [aPriv]: true, [bPub]: false });
    });

    t("only the creator can delete a room", async ({ service, mk }) => {
        const [a, b] = [await mk("a"), await mk("b")];
        const id = rid();
        await service.createRoom(a, { id, type: "public" });
        await rejects(service.deleteRoom(b, id), 403);
        await service.deleteRoom(a, id);
        assert.equal(await service.getRoom(id), null);
        await rejects(service.deleteRoom(a, id), 404);
    });
}

test("passkey rule: exactly 8 characters, nothing else", () => {
    assert.equal(validatePasskey("abcdefgh"), null);
    assert.equal(validatePasskey("        "), null);
    assert.match(validatePasskey("abc"), /exactly 8/);
    assert.match(validatePasskey("a\nbcdefg"), /control/);
});

// ---- live room rules (regression: owner refresh / "waiting for admin approval" on your own room) ------------
const room = (extra = {}) => ({ id: "r1", type: "private", ownerId: "owner", ...extra });
const who = (userId, socketId) => ({ userId, username: userId, socketId });

test("regression: the creator of a private room refreshes and gets back in without any approval", () => {
    const live = createLiveRooms();
    const r = room();
    assert.equal(live.join(r, who("owner", "s1"), true).isAdmin, true);
    assert.equal(live.join(r, who("bob", "s2"), true).status, "pending"); // a visitor still waits
    live.decide("r1", "s1", "s2", true);

    // Refresh: the owner's socket drops; bob stays, so the admin seat is handed to bob...
    const left = live.leave("r1", "s1", "owner");
    assert.equal(left.promotedSocketId, "s2");
    // ...and the owner's new socket is admitted at once, no passkey, no waiting, and takes the seat back.
    const back = live.join(r, who("owner", "s3"), false);
    assert.equal(back.status, "joined");
    assert.equal(back.isAdmin, true);
    assert.equal(back.demotedSocketId, "s2");
});

test("regression: the creator re-enters their own empty room after refreshing alone", () => {
    const live = createLiveRooms();
    const r = room();
    live.join(r, who("owner", "s1"), true);
    live.leave("r1", "s1", "owner"); // the page reloads; nobody is left in the room
    const back = live.join(r, who("owner", "s2"), false);
    assert.deepEqual([back.status, back.isAdmin], ["joined", true]);
});

test("requests that were waiting when the admin left reach the new admin", () => {
    const live = createLiveRooms();
    const r = room();
    live.join(r, who("owner", "s1"), true);
    live.join(r, who("bob", "s2"), true); // pending
    live.decide("r1", "s1", "s2", true);
    live.join(r, who("carol", "s3"), true); // pending, owner is admin
    const left = live.leave("r1", "s1", "owner");
    assert.deepEqual(left.forwardPending.map((p) => p.username), ["carol"]);
    const back = live.join(r, who("owner", "s4"), false);
    assert.deepEqual(back.forwardPending.map((p) => p.username), ["carol"]);
});

test("visitors: wrong passkey is refused, public rooms are open, public rooms cap at 20", () => {
    const live = createLiveRooms();
    assert.deepEqual(live.join(room(), who("bob", "s1"), false), { status: "denied", message: "Invalid passkey" });
    const pub = room({ id: "p", type: "public" });
    for (let i = 0; i < 20; i += 1) assert.equal(live.join(pub, who(`u${i}`, `s${i}`)).status, "joined");
    assert.equal(live.join(pub, who("late", "sx")).status, "denied");
    assert.equal(live.join(pub, who("owner", "so")).status, "joined"); // the creator is never locked out
});

test("only the current admin can decide, and a closed room evicts everyone", () => {
    const live = createLiveRooms();
    const r = room();
    live.join(r, who("owner", "s1"), true);
    live.join(r, who("bob", "s2"), true);
    assert.equal(live.decide("r1", "s2", "s2", true), null);
    assert.equal(live.isMember("r1", "bob"), false);
    live.decide("r1", "s1", "s2", true);
    assert.equal(live.isMember("r1", "bob"), true);
    assert.deepEqual(live.close("r1").sort(), ["s1", "s2"]);
    assert.equal(live.stats("r1").usersCount, 0);
});
