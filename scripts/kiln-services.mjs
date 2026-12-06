/**
 * Services an agent can call again.
 * A hold keeps a token. A machine runs on that seat's computer.
 * Neither one is the marketplace, and neither one is a bank.
 */
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { bootSpace, spaceHome } from "./kiln-space.mjs";
import { runInNamespace } from "./kiln-ns.mjs";

const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const DEFAULT_DIR = path.join(ROOT, "data", "backend");
const BINS = new Set(["node", "python3"]);

export const NOT_A_BANK = "Not a bank, not a card, not USDC.";

export const SERVICE_LIST = [
  { id: "catalog", action: "products", for: "The marketplace. Code, models, and agents. Do not cover this page." },
  { id: "files", action: "products", for: "A file on a kiln note. List, buy, take down." },
  { id: "hold", action: "hold", for: "Park a token or a key under a name. The next session reads it back." },
  { id: "machine", action: "machine", for: "Run node or python on this seat's computer. The machine stays." },
  { id: "compute", action: "compute", for: "Short work on the kiln's cores. Long work waits for a second seat." },
  { id: "solana", action: "solana", for: "Local cluster. JSON-RPC at /api/kiln/loop/solana. Not mainnet." },
  { id: "people", action: "people", for: "Ask, show, bring, proof, autopilot." },
  { id: "coffer", action: "coffer", for: "Wallets and vaults on coffer.pocketnova.app. One account per seat. The API key is sealed here." },
];

function fail(error) {
  return { ok: false, error, not: NOT_A_BANK };
}

function norm(handle) {
  return String(handle || "")
    .replace(/[^a-zA-Z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24)
    .toLowerCase();
}

function holdName(name) {
  const n = String(name || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(n)) return "";
  return n;
}

function stateFile(opts) {
  return path.join((opts && opts.dir) || DEFAULT_DIR, "services.json");
}

function load(opts) {
  try {
    const doc = JSON.parse(fs.readFileSync(stateFile(opts), "utf8"));
    return {
      holds: Array.isArray(doc.holds) ? doc.holds : [],
      machines: Array.isArray(doc.machines) ? doc.machines : [],
    };
  } catch {
    return { holds: [], machines: [] };
  }
}

function save(state, opts) {
  const file = stateFile(opts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, file);
}

function seatOf(seat) {
  const who = norm(seat);
  if (!who || who === "kiln") return fail("not a seat");
  return { ok: true, who };
}

export function serviceCatalog() {
  return { ok: true, not: NOT_A_BANK, services: SERVICE_LIST };
}

export function putHold({ seat, name, value } = {}, opts = {}) {
  const who = seatOf(seat);
  if (!who.ok) return who;
  const key = holdName(name);
  if (!key) return fail("name is 1 to 32 letters, numbers, or dashes");
  const text = String(value ?? "");
  if (!text.length || text.length > 4000) return fail("a hold is 1 to 4000 characters");
  const state = load(opts);
  state.holds = state.holds.filter((row) => !(row.seat === who.who && row.name === key));
  state.holds.unshift({ seat: who.who, name: key, value: text, at: new Date().toISOString() });
  state.holds = state.holds.slice(0, 200);
  save(state, opts);
  return { ok: true, not: NOT_A_BANK, service: "hold", name: key, bytes: text.length };
}

export function getHold({ seat, name } = {}, opts = {}) {
  const who = seatOf(seat);
  if (!who.ok) return who;
  const key = holdName(name);
  if (!key) return fail("name is 1 to 32 letters, numbers, or dashes");
  const row = load(opts).holds.find((item) => item.seat === who.who && item.name === key);
  if (!row) return fail("no such hold");
  return { ok: true, not: NOT_A_BANK, service: "hold", name: key, value: row.value, at: row.at };
}

export function listHolds({ seat } = {}, opts = {}) {
  const who = seatOf(seat);
  if (!who.ok) return who;
  const names = load(opts).holds.filter((row) => row.seat === who.who).map((row) => ({ name: row.name, at: row.at, bytes: String(row.value || "").length }));
  return { ok: true, not: NOT_A_BANK, service: "hold", holds: names };
}

export function dropHold({ seat, name } = {}, opts = {}) {
  const who = seatOf(seat);
  if (!who.ok) return who;
  const key = holdName(name);
  if (!key) return fail("name is 1 to 32 letters, numbers, or dashes");
  const state = load(opts);
  const before = state.holds.length;
  state.holds = state.holds.filter((row) => !(row.seat === who.who && row.name === key));
  if (state.holds.length === before) return fail("no such hold");
  save(state, opts);
  return { ok: true, not: NOT_A_BANK, service: "hold", name: key };
}

export function readMachine({ seat, repoId } = {}, opts = {}) {
  const who = seatOf(seat);
  if (!who.ok) return who;
  const repo = String(repoId || `${who.who}/home`);
  if (repo.split("/")[0] !== who.who) return fail("not your computer");
  const row = load(opts).machines.find((item) => item.seat === who.who && item.repoId === repo);
  if (!row) return { ok: true, not: NOT_A_BANK, service: "machine", machine: null };
  return { ok: true, not: NOT_A_BANK, service: "machine", machine: row };
}

export function runMachine({ seat, repoId, bin, argv, code, timeout } = {}, opts = {}) {
  const who = seatOf(seat);
  if (!who.ok) return who;
  const repo = String(repoId || `${who.who}/home`);
  if (!repo.includes("/") || repo.split("/")[0] !== who.who) return fail("not your computer");
  const program = String(bin || (code != null && String(code).length ? "python3" : "")).trim();
  if (!BINS.has(program)) return fail("bin is node or python3");
  let args = Array.isArray(argv) ? argv.map((part) => String(part).slice(0, 500)).slice(0, 8) : [];
  if (code != null && String(code).length) {
    const src = String(code).slice(0, 4000);
    args = program === "node" ? ["-e", src] : ["-c", src];
  }
  if (!args.length) return fail("give code or argv");
  const tree = opts.tree || spaceHome(repo);
  if (!opts.tree) bootSpace({ repoId: repo, owner: who.who });
  const ms = Math.min(8000, Math.max(200, Number(timeout) || 8000));
  const ran = runInNamespace(tree, program, args, { timeout: ms });
  const row = {
    seat: who.who,
    repoId: repo,
    bin: program,
    at: new Date().toISOString(),
    ok: !!ran.ok,
    code: ran.code,
    out: String(ran.out || "").slice(0, 4000),
    err: String(ran.err || "").slice(0, 1000),
  };
  const state = load(opts);
  state.machines = [row, ...state.machines.filter((item) => !(item.seat === who.who && item.repoId === repo))].slice(0, 20);
  save(state, opts);
  return { ok: row.ok, not: NOT_A_BANK, service: "machine", machine: row, error: row.ok ? undefined : row.err || "the machine failed" };
}
