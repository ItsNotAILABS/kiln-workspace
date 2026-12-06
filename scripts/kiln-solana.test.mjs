import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { b58decode, b58encode, openCluster, SYSTEM_PROGRAM } from "./kiln-solana.mjs";

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "kiln-sol-"));
}

test("system program id is 32 zero bytes and keys round-trip", () => {
  assert.equal(b58decode(SYSTEM_PROGRAM).length, 32);
  assert.equal(b58decode(SYSTEM_PROGRAM).every((b) => b === 0), true);
  const raw = Buffer.from("c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470", "hex");
  assert.equal(b58decode(b58encode(raw)).equals(raw), true);
  assert.equal(b58decode(b58encode(Buffer.alloc(32))).equals(Buffer.alloc(32)), true);
});

test("airdrop, transfer, and a bad signature stay on the ledger they belong on", () => {
  const c = openCluster({ dir: tmp(), fresh: true });
  const view = c.services();
  const svc = view.services[0];
  assert.equal(svc.native, true);
  assert.equal(svc.health, "ok");
  assert.equal(svc.cluster, "kiln-local");
  assert.match(svc.not, /Not mainnet/);
  assert.equal(svc.programs.includes("system"), true);

  const alice = c.keypair();
  const bob = c.keypair();
  const dropped = c.airdrop({ to: alice.address, lamports: 2_000_000_000, internal: true });
  assert.equal(dropped.ok, true, dropped.error);
  assert.equal(c.op({ op: "balance", address: alice.address }).lamports, 2_000_000_000);

  const again = c.airdrop({ to: alice.address, sol: 1, internal: true });
  assert.equal(again.ok, true, again.error);
  assert.notEqual(again.signature, dropped.signature);
  assert.equal(c.op({ op: "balance", address: alice.address }).lamports, 3_000_000_000);

  const sent = c.op({ op: "transfer", secret: alice.secret, to: bob.address, lamports: 500_000_000 });
  assert.equal(sent.ok, true, sent.error);
  assert.equal(c.op({ op: "balance", address: bob.address }).lamports, 500_000_000);
  assert.equal(c.op({ op: "balance", address: alice.address }).lamports, 3_000_000_000 - 500_000_000 - 5_000);

  const rich = c.op({ op: "transfer", secret: alice.secret, to: bob.address, lamports: 5_000_000_000 });
  assert.equal(rich.ok, false);
  assert.equal(c.op({ op: "balance", address: bob.address }).lamports, 500_000_000);

  const bad = c.prepareTransfer({ secret: alice.secret, to: bob.address, lamports: 1_000, corrupt: true });
  const rejected = c.rpc({ jsonrpc: "2.0", id: 7, method: "sendTransaction", params: [bad.base64, { encoding: "base64" }] });
  assert.equal(rejected.id, 7);
  assert.match(rejected.error.message, /signature verification failure/);
  assert.equal(c.op({ op: "balance", address: bob.address }).lamports, 500_000_000);

  const status = c.rpc({ jsonrpc: "2.0", id: 1, method: "getSignatureStatuses", params: [[sent.signature]] });
  assert.equal(status.result.value[0].confirmationStatus, "finalized");
  assert.equal(status.result.value[0].err, null);
  const tx = c.rpc({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [sent.signature] });
  assert.equal(tx.result.meta.fee, 5_000);
  assert.equal(tx.result.meta.err, null);
});

test("JSON-RPC speaks the methods an agent wallet actually calls", () => {
  const c = openCluster({ dir: tmp(), fresh: true });
  const batch = c.rpc([
    { jsonrpc: "2.0", id: "a", method: "getHealth" },
    { jsonrpc: "2.0", id: "b", method: "getSlot" },
    { jsonrpc: "2.0", id: "c", method: "getLatestBlockhash" },
    { jsonrpc: "2.0", id: "d", method: "noSuchMethod" },
  ]);
  assert.equal(batch[0].result, "ok");
  assert.equal(typeof batch[1].result, "number");
  assert.equal(batch[2].result.value.blockhash.length > 20, true);
  assert.equal(batch[2].result.value.lastValidBlockHeight, batch[1].result + 150);
  assert.equal(batch[3].error.code, -32601);

  const kp = c.keypair();
  const sig = c.rpc({ jsonrpc: "2.0", id: 1, method: "requestAirdrop", params: [kp.address, 1_000_000_000] });
  assert.equal(typeof sig.result, "string", JSON.stringify(sig.error));
  const bal = c.rpc({ jsonrpc: "2.0", id: 1, method: "getBalance", params: [kp.address] });
  assert.equal(bal.result.value, 1_000_000_000);
  const info = c.rpc({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [kp.address, { encoding: "base64" }] });
  assert.equal(info.result.value.lamports, 1_000_000_000);
  assert.equal(info.result.value.owner, SYSTEM_PROGRAM);
  const missing = c.rpc({ jsonrpc: "2.0", id: 1, method: "getBalance", params: [c.keypair().address] });
  assert.equal(missing.result.value, 0);
  const rent = c.rpc({ jsonrpc: "2.0", id: 1, method: "getMinimumBalanceForRentExemption", params: [0] });
  assert.equal(rent.result, 890880);
});

test("a blockhash dies after 150 slots and the ledger reloads", () => {
  const dir = tmp();
  const clock = { t: Date.now() };
  const c = openCluster({ dir, fresh: true, now: () => clock.t });
  const alice = c.keypair();
  assert.equal(c.airdrop({ to: alice.address, lamports: 2_000_000_000, internal: true }).ok, true);
  const prepared = c.prepareTransfer({ secret: alice.secret, to: c.keypair().address, lamports: 1000 });
  clock.t += 400 * 200;
  const stale = c.rpc({ jsonrpc: "2.0", id: 1, method: "sendTransaction", params: [prepared.base64, { encoding: "base64" }] });
  assert.match(stale.error.message, /Blockhash not found/);

  const fresh = openCluster({ dir, fresh: true });
  assert.equal(fresh.op({ op: "balance", address: alice.address }).lamports, 2_000_000_000);
});
