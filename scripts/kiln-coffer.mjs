/**
 * Coffer on this kiln.
 * The door is coffer.pocketnova.app. A seat opens one account.
 * The API key is sealed in the seat vault and shown once.
 */
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { openBlob, sealBlob } from "./kiln-vault.mjs";

export const DOOR = "https://coffer.pocketnova.app";
const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const INDEX = path.join(ROOT, "data", "seats", "coffer-index.json");
const SCOPE = "coffer:key";

function readIndex() {
  try {
    return JSON.parse(fs.readFileSync(INDEX, "utf8"));
  } catch {
    return {};
  }
}

function writeIndex(doc) {
  fs.mkdirSync(path.dirname(INDEX), { recursive: true });
  fs.writeFileSync(INDEX, JSON.stringify(doc, null, 2));
}

function handleOf(handle) {
  return String(handle || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24);
}

async function call(pathName, { method = "GET", key = "", body, fetchImpl } = {}) {
  const headers = { accept: "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await (fetchImpl || fetch)(`${DOOR}${pathName}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text.slice(0, 180) };
  }
  if (data && data.api_key) data = { ...data, api_key: undefined, key: "sealed" };
  return { ok: res.ok, status: res.status, door: DOOR, data };
}

function keyFor(handle, secret) {
  const opened = openBlob({ handle, scope: SCOPE, secret });
  if (!opened.ok) return "";
  return opened.text;
}

export async function cofferPricing({ fetchImpl } = {}) {
  const out = await call("/v1/pricing", { fetchImpl });
  if (!out.ok) return { ok: false, error: "coffer pricing did not answer", status: out.status, door: DOOR };
  const pricing = out.data.pricing || {};
  return {
    ok: true,
    door: DOOR,
    console: `${DOOR}/app`,
    docs: `${DOOR}/docs`,
    pricing,
    walletTypes: (out.data.wallet_types || []).map((row) => row.type),
    networks: (out.data.networks_catalog || []).map((row) => row.name),
  };
}

export async function cofferSignup({ handle, name, secret, fetchImpl } = {}) {
  const h = handleOf(handle);
  if (h.length < 2) return { ok: false, error: "sign in" };
  if (!secret) return { ok: false, error: "seat secret required to seal the coffer key" };
  const have = readIndex()[h];
  if (have && have.account_id) return { ok: true, account_id: have.account_id, already: true, door: DOOR };
  const res = await (fetchImpl || fetch)(`${DOOR}/v1/signup`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ name: String(name || h).slice(0, 120) }),
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.api_key || !data.account_id) {
    return { ok: false, status: res.status, error: data.error || data.message || "coffer signup refused", door: DOOR };
  }
  const sealed = sealBlob({ handle: h, scope: SCOPE, plaintext: data.api_key, secret });
  if (!sealed.ok) return { ok: false, error: sealed.error };
  const index = readIndex();
  index[h] = { account_id: data.account_id, name: String(name || h).slice(0, 120), door: DOOR, at: new Date().toISOString() };
  writeIndex(index);
  return {
    ok: true,
    account_id: data.account_id,
    api_key: data.api_key,
    shown: "once",
    sealed: true,
    door: DOOR,
    next: "The key is sealed on this seat. Later calls use the seat secret. Do not send the key again.",
  };
}

export async function cofferAct({ handle, secret, op, type, label, network, service, vault, item, value, fetchImpl } = {}) {
  const h = handleOf(handle);
  if (op === "pricing" || op === "status") return cofferPricing({ fetchImpl });
  if (op === "signup" || op === "open") return cofferSignup({ handle: h, name: label || h, secret, fetchImpl });
  const key = keyFor(h, secret);
  if (!key) return { ok: false, error: "no coffer account on this seat. action coffer, op signup." };
  const account = readIndex()[h] || {};
  if (op === "account") {
    const out = await call("/v1/account", { key, fetchImpl });
    return { ...out, account_id: account.account_id };
  }
  if (op === "wallets" || op === "list") {
    const out = await call("/v1/wallets", { key, fetchImpl });
    return { ...out, account_id: account.account_id };
  }
  if (op === "wallet") {
    const body = { type: String(type || "agent").slice(0, 24), label: String(label || "kiln").slice(0, 80) };
    if (network) body.network = String(network).slice(0, 40);
    if (service) body.service = String(service).slice(0, 64);
    return call("/v1/wallets", { method: "POST", key, body, fetchImpl });
  }
  if (op === "usage") return call("/v1/usage", { key, fetchImpl });
  if (op === "services") return call("/v1/services", { key, fetchImpl });
  if (op === "vault") return call("/v1/vaults", { method: "POST", key, body: { name: String(label || "kiln").slice(0, 80) }, fetchImpl });
  if (op === "vault_put") {
    if (!vault || !item) return { ok: false, error: "vault and item required" };
    return call(`/v1/vaults/${encodeURIComponent(vault)}/items/${encodeURIComponent(item)}`, {
      method: "PUT",
      key,
      body: { value: String(value || "") },
      fetchImpl,
    });
  }
  if (op === "vault_get") {
    if (!vault || !item) return { ok: false, error: "vault and item required" };
    return call(`/v1/vaults/${encodeURIComponent(vault)}/items/${encodeURIComponent(item)}`, { key, fetchImpl });
  }
  return { ok: false, error: "unknown coffer op" };
}
