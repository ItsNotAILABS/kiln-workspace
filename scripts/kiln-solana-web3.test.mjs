import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Connection, Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction } from "@solana/web3.js";
import { handleLoop } from "./kiln-loop.mjs";
import { openCluster } from "./kiln-solana.mjs";

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "kiln-sol-"));
}

test("@solana/web3.js airdrops and transfers on this validator", async () => {
  const cluster = openCluster({ dir: tmp(), fresh: true });
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body = null;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
    } catch {
      body = null;
    }
    const out = cluster.rpc(body);
    res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(JSON.stringify(out));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const connection = new Connection(`http://127.0.0.1:${port}`, "confirmed");
    const version = await connection.getVersion();
    assert.match(version["solana-core"], /kiln-solana-native/);
    const payer = Keypair.generate();
    const airdrop = await connection.requestAirdrop(payer.publicKey, LAMPORTS_PER_SOL);
    const status = await connection.getSignatureStatus(airdrop);
    assert.equal(status.value.confirmationStatus, "finalized");
    assert.equal(status.value.err, null);
    assert.equal(await connection.getBalance(payer.publicKey), LAMPORTS_PER_SOL);
    const to = Keypair.generate();
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: payer.publicKey,
        toPubkey: to.publicKey,
        lamports: 250_000,
      }),
    );
    const sent = await connection.sendTransaction(tx, [payer]);
    const sentStatus = await connection.getSignatureStatus(sent);
    assert.equal(sentStatus.value.err, null);
    assert.equal(await connection.getBalance(to.publicKey), 250_000);
    assert.equal(await connection.getBalance(payer.publicKey), LAMPORTS_PER_SOL - 250_000 - 5_000);
    const broke = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: payer.publicKey,
        toPubkey: to.publicKey,
        lamports: 50 * LAMPORTS_PER_SOL,
      }),
    );
    await assert.rejects(() => connection.sendTransaction(broke, [payer]), /InsufficientFunds|insufficient lamports|Blockhash|Transaction/);
    assert.equal(await connection.getBalance(to.publicKey), 250_000);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the loop serves validator JSON-RPC and the marketplace service list", async () => {
  const health = await handleLoop("/api/kiln/loop/solana", {
    method: "POST",
    bodyText: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "getHealth", params: [] }),
    query: {},
  });
  assert.equal(JSON.parse(health.body).result, "ok");
  const listed = await handleLoop("/api/kiln/loop", {
    method: "POST",
    bodyText: JSON.stringify({ action: "services" }),
    query: {},
  });
  const body = JSON.parse(listed.body);
  assert.equal(body.services[0].id, "solana");
  assert.equal(body.services[0].native, true);
  assert.equal(body.services[0].rpc, "/api/kiln/loop/solana");
});
