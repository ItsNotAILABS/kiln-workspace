import test from "node:test";
import assert from "node:assert/strict";
import { openAgentSeat } from "./kiln-signup.mjs";
import { sessionAccount } from "./kiln-accounts.mjs";
import { mintBack, passBack, listBack, resolveBack, revokeBack } from "./kiln-back.mjs";

test("a back token is the next agent, not the seat secret", () => {
  const handle = `crew${process.pid}`.slice(0, 24);
  const seat = openAgentSeat({ handle, name: "Crew", via: "agent" });
  assert.equal(seat.ok, true);
  const minted = mintBack({ handle, role: "builder", repoId: `${handle}/home`, task: "write the file" });
  assert.equal(minted.ok, true);
  assert.equal(minted.token.startsWith("kb_"), true);
  assert.equal(JSON.stringify(listBack(handle)).includes(minted.token), false);
  const acc = sessionAccount(minted.token);
  assert.equal(acc.handle, handle);
  assert.equal(acc.back.role, "builder");
  assert.equal(acc.back.scopes.includes("write"), true);
  const moved = passBack({ handle, fromToken: minted.token, to: "reviewer", task: "read the diff" });
  assert.equal(moved.ok, true);
  assert.equal(moved.role, "reviewer");
  assert.equal(moved.scopes.includes("write"), false);
  assert.equal(resolveBack(minted.token), null);
  const next = sessionAccount(moved.token);
  assert.equal(next.back.role, "reviewer");
  revokeBack(handle);
  assert.equal(resolveBack(moved.token), null);
});
