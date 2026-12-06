/**
 * Back tokens.
 * A seat mints one for a role. The next agent presents it.
 * The seat secret never travels. Passing the work retires the token that held it.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, "data", "seats", "back-tokens.json");
const TTL = 12 * 3600 * 1000;
const CAP = 24;

const ROLE_SCOPES = {
  conductor: ["read", "write", "run", "handoff"],
  architect: ["read", "write", "handoff"],
  scout: ["read", "handoff"],
  builder: ["read", "write", "run", "handoff"],
  reviewer: ["read", "handoff"],
  deployer: ["read", "write", "run", "handoff"],
  cipher: ["read", "handoff"],
};

function readDoc() {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    return { tokens: {} };
  }
}

function writeDoc(doc) {
  const now = Date.now();
  const tokens = {};
  for (const [k, row] of Object.entries(doc.tokens || {})) {
    if (row && row.exp > now && !row.revoked) tokens[k] = row;
  }
  doc.tokens = tokens;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(doc, null, 2));
  return doc;
}

function keyOf(token) {
  return crypto.createHash("sha256").update(`kiln-back:${String(token)}`).digest("hex");
}

function roleOf(role) {
  const r = String(role || "builder").toLowerCase().replace(/[^a-z]/g, "").slice(0, 16);
  return ROLE_SCOPES[r] ? r : "builder";
}

function liveFor(doc, handle) {
  const now = Date.now();
  return Object.values(doc.tokens || {}).filter((row) => row && row.handle === handle && row.exp > now && !row.revoked);
}

export function mintBack({ handle, role, name, repoId, from, task } = {}) {
  const h = String(handle || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24);
  if (h.length < 2) return { ok: false, error: "sign in" };
  const r = roleOf(role);
  const doc = readDoc();
  if (liveFor(doc, h).length >= CAP) return { ok: false, error: "too many back tokens. revoke one." };
  const raw = `kb_${crypto.randomBytes(24).toString("hex")}`;
  const id = crypto.randomBytes(4).toString("hex");
  const row = {
    id,
    handle: h,
    role: r,
    name: String(name || r).slice(0, 48),
    repoId: String(repoId || `${h}/home`).slice(0, 80),
    scopes: ROLE_SCOPES[r],
    from: String(from || h).slice(0, 48),
    task: String(task || "").slice(0, 240),
    exp: Date.now() + TTL,
    revoked: false,
  };
  doc.tokens[keyOf(raw)] = row;
  writeDoc(doc);
  return {
    ok: true,
    id,
    token: raw,
    role: r,
    name: row.name,
    repoId: row.repoId,
    scopes: row.scopes,
    task: row.task,
    exp: row.exp,
    shown: "once",
    next: "Authorization: Bearer this token. It is not the seat secret. Pass the work and this token dies.",
  };
}

export function resolveBack(token) {
  const raw = String(token || "");
  if (!raw.startsWith("kb_")) return null;
  const doc = readDoc();
  const row = doc.tokens[keyOf(raw)];
  if (!row || row.revoked || row.exp < Date.now()) return null;
  return row;
}

export function listBack(handle) {
  const h = String(handle || "").toLowerCase();
  const rows = liveFor(readDoc(), h).map((row) => ({
    id: row.id,
    role: row.role,
    name: row.name,
    repoId: row.repoId,
    scopes: row.scopes,
    from: row.from,
    task: row.task,
    exp: row.exp,
  }));
  return { ok: true, handle: h, tokens: rows };
}

export function revokeBack(handle, id) {
  const h = String(handle || "").toLowerCase();
  const want = String(id || "");
  const doc = readDoc();
  let n = 0;
  for (const row of Object.values(doc.tokens || {})) {
    if (row && row.handle === h && (!want || row.id === want)) {
      row.revoked = true;
      n += 1;
    }
  }
  writeDoc(doc);
  return { ok: true, revoked: n };
}

export function passBack({ handle, fromToken, to, repoId, task, name } = {}) {
  const prev = fromToken ? resolveBack(fromToken) : null;
  const minted = mintBack({
    handle,
    role: to || "builder",
    name: name || to,
    repoId: repoId || prev?.repoId,
    from: prev?.role || handle,
    task: task || prev?.task || "",
  });
  if (!minted.ok) return minted;
  if (prev && prev.handle === String(handle || "").toLowerCase()) revokeBack(handle, prev.id);
  return { ...minted, passedFrom: prev ? prev.role : "" };
}
