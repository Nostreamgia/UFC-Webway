import test from "node:test";
import assert from "node:assert/strict";
import { createWebway } from "./webway.js";

test("one shared wallet with a safe offline reserve", () => {
  const w = createWebway({ file: ":memory:", botKey: "bot", servers: { s: "srv" } });
  const bot = (a, b) => w.call("bot", "/bot/" + a, b);
  const mc = (a, b) => w.call("srv", "/server/" + a, { uuid: "u1", ...b });
  bot("transaction", { id: "1", userId: "sam", amount: 1000 });
  bot("link", { userId: "sam", code: mc("code").code });
  assert.deepEqual(mc("reserve", { id: "r1" }), { balance: 700, reserved: 300 });
  assert.throws(() => bot("transaction", { id: "2", userId: "sam", amount: -800 }), /funds/);
  mc("transaction", { id: "m1", amount: -200 });
  mc("transaction", { id: "m1", amount: -200 }); // retry is not charged twice
  assert.deepEqual(mc("balance"), { balance: 700, reserved: 100 });
  assert.throws(() => mc("transaction", { id: "m2", amount: -101 }), /reserve/);
  assert.throws(() => mc("transaction", { id: "m1", amount: -5 }), /different/);
  assert.deepEqual(mc("release", { id: "x" }), { balance: 800, reserved: 0 });
  assert.throws(() => w.call("bad", "/bot/balance", { userId: "sam" }), /Unauthorized/);
});
