import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { divisions } from "./kiln-divisions.mjs";
import { dropHold, getHold, listHolds, putHold, readMachine, runMachine, serviceCatalog } from "./kiln-services.mjs";

function scratch() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "kiln-svc-"));
}

test("a hold is the same token the next time, and another seat cannot read it", () => {
  const dir = scratch();
  const opts = { dir };
  const saved = putHold({ seat: "ada", name: "claude", value: "sk-already-minted" }, opts);
  assert.equal(saved.ok, true);
  assert.equal(saved.value, undefined);
  assert.equal(getHold({ seat: "ada", name: "claude" }, opts).value, "sk-already-minted");
  putHold({ seat: "ada", name: "claude", value: "sk-same" }, opts);
  assert.equal(listHolds({ seat: "ada" }, opts).holds.length, 1);
  assert.equal(getHold({ seat: "ada", name: "claude" }, opts).value, "sk-same");
  assert.equal(getHold({ seat: "bea", name: "claude" }, opts).ok, false);
  assert.equal(dropHold({ seat: "bea", name: "claude" }, opts).ok, false);
  assert.equal(dropHold({ seat: "ada", name: "claude" }, opts).ok, true);
  assert.equal(putHold({ seat: "kiln", name: "claude", value: "no" }, opts).ok, false);
});

test("a machine runs on the seat computer and the output is still there", () => {
  const dir = scratch();
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), "kiln-vm-"));
  const opts = { dir, tree };
  const ran = runMachine({ seat: "ada", repoId: "ada/home", bin: "python3", code: "print(20 + 22)" }, opts);
  assert.equal(ran.ok, true, ran.error || ran.machine && ran.machine.err);
  assert.match(ran.machine.out, /42/);
  const again = readMachine({ seat: "ada", repoId: "ada/home" }, opts);
  assert.match(again.machine.out, /42/);
  assert.equal(runMachine({ seat: "bea", repoId: "ada/home", code: "print(1)" }, opts).ok, false);
  assert.equal(runMachine({ seat: "ada", repoId: "ada/home", bin: "bash", code: "echo no" }, opts).error, "bin is node or python3");
});

test("divisions share one repo and the catalog is not a service page", () => {
  const map = divisions();
  assert.equal(map.trunk.repo, "ItsNotAILABS/kiln-workspace");
  assert.match(map.trunk.work, /Do not fork/);
  assert.equal(map.divisions.length, 5);
  const market = map.divisions.find((row) => row.id === "market");
  assert.match(market.does, /Never cover/);
  const services = serviceCatalog().services.map((row) => row.id);
  assert.deepEqual(services, ["catalog", "files", "hold", "machine", "compute", "solana", "people"]);
});
