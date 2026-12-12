import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createMongoRepository } from "../src/orgs/repository.mongo.js";
import { createOrgService } from "../src/orgs/service.js";

// Runs only when a disposable database is supplied:
//   MONGO_TEST_URI=mongodb://127.0.0.1:27017/codemon_test npm test
const uri = process.env.MONGO_TEST_URI;

test("mongo repository: atomic limit and invite consumption", { skip: !uri }, async (t) => {
    await mongoose.connect(uri);
    t.after(() => mongoose.disconnect());
    const service = createOrgService({ repo: createMongoRepository(), findUserByUsername: async () => null, memberLimit: 5 });
    const owner = { userId: new mongoose.Types.ObjectId().toString(), username: "owner" };
    const org = await service.createOrg(owner, `Contract ${Date.now()}`);
    t.after(() => service.deleteOrg(owner, org.id));
    const { code } = await service.getOrg(owner, org.id);

    const joins = await Promise.allSettled(Array.from({ length: 15 }, (_, i) =>
        service.joinByCode({ userId: new mongoose.Types.ObjectId().toString(), username: `u${i}` }, code)));
    assert.equal(joins.filter((r) => r.status === "fulfilled").length, 4);
    assert.equal((await service.getOrg(owner, org.id)).memberCount, 5);
});
