/**
 * Local Solana validator for the marketplace.
 * In-process cluster. JSON-RPC. System program and memo.
 * Not Agave, not mainnet, not BPF. Test lamports, not KILN notes.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const DEFAULT_DIR = path.join(ROOT, "data", "backend");
const ALPH = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const LAMPORTS = 1_000_000_000;
const SLOT_MS = 400;
const HASH_TTL = 150;
const FEE = 5_000;
const MAX_AIRDROP = 10 * LAMPORTS;
const FAUCET_LAMPORTS = 500_000 * LAMPORTS;
const IDENTITY_LAMPORTS = 1 * LAMPORTS;
const MAX_TX = 400;
const AIRDROP_CAP = 40;

export const SOLANA_RPC_PATH = "/api/kiln/loop/solana";
export const SYSTEM_PROGRAM = "11111111111111111111111111111111";
export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const CLUSTER = "kiln-local";
export const VERSION = "kiln-solana-native/1";

const LIMITS = "Local cluster. System program and memo. Not mainnet. Not BPF. Test lamports, not KILN notes.";

const clusters = new Map();

export function b58encode(buf) {
  const bytes = Buffer.from(buf);
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  if (zeros === bytes.length) return "1".repeat(bytes.length) || "1";
  const digits = [0];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let str = "1".repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i--) str += ALPH[digits[i]];
  return str;
}

export function b58decode(str) {
  if (typeof str !== "string" || !str) throw new Error("bad base58");
  let zeros = 0;
  while (zeros < str.length && str[zeros] === "1") zeros++;
  if (zeros === str.length) return Buffer.alloc(zeros);
  const bytes = [0];
  for (let i = zeros; i < str.length; i++) {
    const v = ALPH.indexOf(str[i]);
    if (v < 0) throw new Error("bad base58");
    let carry = v;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const body = Buffer.from(bytes.reverse());
  const out = Buffer.alloc(zeros + body.length);
  body.copy(out, zeros);
  return out;
}

function keyFromSeed(seed) {
  const raw = Buffer.from(seed);
  const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), raw]);
  const privateKey = crypto.createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
  const publicKey = crypto.createPublicKey(privateKey);
  const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  return { seed: raw, pub, privateKey, publicKey, address: b58encode(pub), secret: b58encode(Buffer.concat([raw, pub])) };
}

function newKeypair() {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  return keyFromSeed(privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32));
}

function readCompact(buf, o) {
  let value = 0;
  let shift = 0;
  let pos = o;
  for (let i = 0; i < 3; i++) {
    if (pos >= buf.length) throw new Error("truncated compact");
    const b = buf[pos++];
    value |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { value, pos };
    shift += 7;
  }
  throw new Error("compact too long");
}

function writeCompact(n) {
  if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new Error("compact");
  if (n < 128) return Buffer.from([n]);
  if (n < 16384) return Buffer.from([(n & 0x7f) | 0x80, (n >> 7) & 0x7f]);
  return Buffer.from([(n & 0x7f) | 0x80, ((n >> 7) & 0x7f) | 0x80, (n >> 14) & 0x03]);
}

function readU64(buf, o) {
  if (o + 8 > buf.length) throw new Error("truncated u64");
  const n = buf.readUInt32LE(o) + buf.readUInt32LE(o + 4) * 0x100000000;
  if (!Number.isSafeInteger(n)) throw new Error("lamports too large");
  return n;
}

function writeU64(n) {
  const b = Buffer.alloc(8);
  b.writeUInt32LE(n >>> 0, 0);
  b.writeUInt32LE(Math.floor(n / 0x100000000), 4);
  return b;
}

function solString(lamports) {
  const whole = Math.trunc(lamports / LAMPORTS);
  const frac = String(lamports % LAMPORTS).padStart(9, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}

function parseSecret(secret) {
  const raw = b58decode(String(secret || ""));
  if (raw.length === 64) return keyFromSeed(raw.subarray(0, 32));
  if (raw.length === 32) return keyFromSeed(raw);
  throw new Error("secret must be 32 or 64 bytes");
}

function accountView(row, encoding) {
  const data = row.data && row.data.length ? Buffer.from(row.data).toString("base64") : "";
  const base = {
    lamports: row.lamports,
    owner: row.owner,
    executable: !!row.executable,
    rentEpoch: row.rentEpoch || 0,
    space: row.data ? row.data.length : 0,
  };
  if (encoding === "jsonParsed") {
    return { ...base, data: { parsed: { info: {}, type: "account" }, program: "system", space: base.space } };
  }
  if (encoding === "base58") return { ...base, data: [row.data && row.data.length ? b58encode(row.data) : "", "base58"] };
  return { ...base, data: [data, "base64"] };
}

export function openCluster(opts = {}) {
  const dir = opts.dir || DEFAULT_DIR;
  if (!opts.fresh && clusters.has(dir)) return clusters.get(dir);
  const cluster = createCluster(dir, opts);
  if (!opts.fresh) clusters.set(dir, cluster);
  return cluster;
}

function createCluster(dir, opts) {
  const file = path.join(dir, "solana-ledger.json");
  const clock = { now: typeof opts.now === "function" ? opts.now : () => Date.now() };
  const systemBytes = b58decode(SYSTEM_PROGRAM);
  const memoBytes = b58decode(MEMO_PROGRAM);
  if (systemBytes.length !== 32 || memoBytes.length !== 32) throw new Error("program id is not 32 bytes");

  let identity;
  let faucet;
  let genesisMs = opts.genesisMs || Date.now();
  let genesisHash = "";
  const accounts = new Map();
  const txs = new Map();
  const airdropHits = [];

  function genesisHashOf() {
    return crypto.createHash("sha256").update("kiln-solana-genesis-v1").update(identity.pub).update(faucet.pub).digest();
  }

  function blankAccount(lamports) {
    return { lamports, owner: SYSTEM_PROGRAM, data: Buffer.alloc(0), executable: false, rentEpoch: 0 };
  }

  function bootFresh() {
    identity = newKeypair();
    faucet = newKeypair();
    genesisHash = b58encode(genesisHashOf());
    accounts.set(faucet.address, blankAccount(FAUCET_LAMPORTS));
    accounts.set(identity.address, blankAccount(IDENTITY_LAMPORTS));
  }

  function load() {
    let doc = null;
    try {
      if (fs.existsSync(file)) doc = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      doc = null;
    }
    if (!doc || doc.v !== 1 || !doc.identitySeed || !doc.faucetSeed) {
      bootFresh();
      save();
      return;
    }
    identity = keyFromSeed(b58decode(doc.identitySeed));
    faucet = keyFromSeed(b58decode(doc.faucetSeed));
    genesisMs = doc.genesisMs || genesisMs;
    genesisHash = doc.genesisHash || b58encode(genesisHashOf());
    for (const row of doc.accounts || []) {
      accounts.set(row.address, {
        lamports: row.lamports || 0,
        owner: row.owner || SYSTEM_PROGRAM,
        data: row.data ? Buffer.from(row.data, "base64") : Buffer.alloc(0),
        executable: !!row.executable,
        rentEpoch: row.rentEpoch || 0,
      });
    }
    if (!accounts.has(faucet.address)) accounts.set(faucet.address, blankAccount(0));
    if (!accounts.has(identity.address)) accounts.set(identity.address, blankAccount(0));
    for (const tx of doc.txs || []) txs.set(tx.signature, tx);
  }

  function save() {
    const doc = {
      v: 1,
      genesisMs,
      genesisHash,
      identitySeed: b58encode(identity.seed),
      faucetSeed: b58encode(faucet.seed),
      accounts: [...accounts].map(([address, row]) => ({
        address,
        lamports: row.lamports,
        owner: row.owner,
        data: row.data && row.data.length ? Buffer.from(row.data).toString("base64") : "",
        executable: !!row.executable,
        rentEpoch: row.rentEpoch || 0,
      })),
      txs: [...txs.values()].slice(-MAX_TX),
    };
    fs.mkdirSync(dir, { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(doc));
    fs.renameSync(tmp, file);
  }

  function slot() {
    const now = clock.now();
    const n = Math.floor((now - genesisMs) / SLOT_MS);
    return n < 0 ? 0 : n;
  }

  function hashAt(n) {
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64LE(BigInt(n));
    return crypto.createHash("sha256").update(b58decode(genesisHash)).update(buf).digest();
  }

  function hashOk(raw) {
    const tip = slot();
    const floor = tip > HASH_TTL ? tip - HASH_TTL : 0;
    const want = Buffer.from(raw);
    for (let n = tip; n >= floor; n--) {
      if (hashAt(n).equals(want)) return true;
    }
    return false;
  }

  function context() {
    return { slot: slot() };
  }

  function writable(index, count, numReq, numRoSigned, numRoUnsigned) {
    if (index < numReq) return index < numReq - numRoSigned;
    return index < count - numRoUnsigned;
  }

  function parseMessage(message) {
    let p = 0;
    let version = "legacy";
    if (message[p] & 0x80) {
      version = message[p] & 0x7f;
      if (version !== 0) throw new Error("only legacy and v0 messages");
      p++;
    }
    const numReq = message[p++];
    const numRoSigned = message[p++];
    const numRoUnsigned = message[p++];
    const nKeys = readCompact(message, p);
    p = nKeys.pos;
    const keys = [];
    for (let i = 0; i < nKeys.value; i++) {
      keys.push(message.subarray(p, p + 32));
      p += 32;
    }
    const blockhash = message.subarray(p, p + 32);
    p += 32;
    const nIx = readCompact(message, p);
    p = nIx.pos;
    const ixs = [];
    for (let i = 0; i < nIx.value; i++) {
      const programIdIndex = message[p++];
      const nAcc = readCompact(message, p);
      p = nAcc.pos;
      const accountsIx = [...message.subarray(p, p + nAcc.value)];
      p += nAcc.value;
      const nData = readCompact(message, p);
      p = nData.pos;
      const data = message.subarray(p, p + nData.value);
      p += nData.value;
      ixs.push({ programIdIndex, accounts: accountsIx, data });
    }
    if (version === 0) {
      const nAlt = readCompact(message, p);
      p = nAlt.pos;
      if (nAlt.value !== 0) throw new Error("address lookup tables are not on this cluster");
    }
    if (p !== message.length) throw new Error("trailing bytes");
    return { version, numReq, numRoSigned, numRoUnsigned, keys, blockhash, ixs };
  }

  function parseTx(raw) {
    let o = 0;
    const sigCount = readCompact(raw, o);
    o = sigCount.pos;
    const sigs = [];
    for (let i = 0; i < sigCount.value; i++) {
      sigs.push(raw.subarray(o, o + 64));
      o += 64;
    }
    const message = raw.subarray(o);
    const parsed = parseMessage(message);
    return { ...parsed, sigs, message };
  }

  function decodeWire(param, encoding) {
    if (param && typeof param === "object") {
      if (typeof param.transaction === "string") return decodeWire(param.transaction, param.encoding || encoding);
      if (typeof param.data === "string") return decodeWire(param.data, param.encoding || encoding);
    }
    if (typeof param !== "string" || !param) throw new Error("missing transaction");
    if (encoding === "base58") return b58decode(param);
    return Buffer.from(param, "base64");
  }

  function compileTransfer({ from, toPub, lamports, blockhash, corrupt, memo }) {
    const dest = b58decode(toPub);
    if (dest.length !== 32) throw new Error("bad destination");
    const keys = [from.pub, dest, systemBytes];
    if (memo) keys.push(memoBytes);
    const data = Buffer.concat([Buffer.from([2, 0, 0, 0]), writeU64(lamports)]);
    const memoBuf = memo ? Buffer.from(String(memo).slice(0, 80)) : null;
    const parts = [
      Buffer.from([1, 0, memo ? 2 : 1]),
      writeCompact(keys.length),
      Buffer.concat(keys),
      blockhash,
      writeCompact(memoBuf ? 2 : 1),
      Buffer.from([2]),
      writeCompact(2),
      Buffer.from([0, 1]),
      writeCompact(data.length),
      data,
    ];
    if (memoBuf) {
      parts.push(Buffer.from([3]), writeCompact(0), writeCompact(memoBuf.length), memoBuf);
    }
    const message = Buffer.concat(parts);
    let sig = crypto.sign(null, message, from.privateKey);
    if (corrupt) sig[0] ^= 0xff;
    const raw = Buffer.concat([writeCompact(1), sig, message]);
    return { raw, signature: b58encode(sig), message };
  }

  function runParsed(tx, { sigVerify, commit, replaceBlockhash }) {
    const tip = slot();
    if (!replaceBlockhash && !hashOk(tx.blockhash)) {
      return { ok: false, land: false, error: "Blockhash not found" };
    }
    if (sigVerify) {
      if (tx.sigs.length !== tx.numReq) return { ok: false, land: false, error: "signature count" };
      for (let i = 0; i < tx.numReq; i++) {
        const pub = crypto.createPublicKey({
          key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), tx.keys[i]]),
          format: "der",
          type: "spki",
        });
        const good = crypto.verify(null, tx.message, pub, tx.sigs[i]);
        if (!good) return { ok: false, land: false, error: "signature verification failure" };
      }
    }
    const signature = tx.sigs.length ? b58encode(tx.sigs[0]) : "";
    if (commit && signature && txs.has(signature)) {
      return { ok: false, land: false, error: "Already processed", signature };
    }
    const working = new Map();
    for (const [k, row] of accounts) working.set(k, { ...row, data: Buffer.from(row.data) });
    const addrs = tx.keys.map((k) => b58encode(k));
    const pre = addrs.map((a) => (working.get(a) ? working.get(a).lamports : 0));
    const logs = [];
    const feePayer = addrs[0];
    const payer = working.get(feePayer);
    const fee = FEE * Math.max(1, tx.numReq || 1);
    if (!payer || payer.lamports < fee) {
      return { ok: false, land: false, error: "InsufficientFundsForFee", logs };
    }
    payer.lamports -= fee;
    let err = null;
    for (let i = 0; i < tx.ixs.length; i++) {
      const ix = tx.ixs[i];
      const program = addrs[ix.programIdIndex];
      logs.push(`Program ${program} invoke [1]`);
      try {
        if (program === SYSTEM_PROGRAM) execSystem(ix, addrs, tx, working);
        else if (program === MEMO_PROGRAM) logs.push(`Program log: ${Buffer.from(ix.data).toString("utf8").slice(0, 256)}`);
        else throw new Error("IncorrectProgramId");
        logs.push(`Program ${program} success`);
      } catch (e) {
        const name = e instanceof Error ? e.message : "InvalidInstructionData";
        logs.push(`Program ${program} failed: ${name}`);
        err = { InstructionError: [i, name] };
        break;
      }
    }
    if (err) {
      for (let i = 0; i < addrs.length; i++) {
        const row = working.get(addrs[i]);
        if (row) row.lamports = pre[i];
      }
      const charged = working.get(feePayer);
      if (charged) charged.lamports = Math.max(0, pre[0] - fee);
    }
    const post = addrs.map((a) => (working.get(a) ? working.get(a).lamports : 0));
    const record = {
      signature,
      slot: tip,
      err,
      fee,
      logs,
      preBalances: pre,
      postBalances: post,
      keys: addrs,
      signatures: tx.sigs.map((s) => b58encode(s)),
      recentBlockhash: b58encode(replaceBlockhash ? hashAt(tip) : tx.blockhash),
      header: {
        numRequiredSignatures: tx.numReq,
        numReadonlySignedAccounts: tx.numRoSigned,
        numReadonlyUnsignedAccounts: tx.numRoUnsigned,
      },
      instructions: tx.ixs.map((ix) => ({
        programIdIndex: ix.programIdIndex,
        accounts: ix.accounts,
        data: b58encode(ix.data),
      })),
      blockTime: Math.floor(clock.now() / 1000),
    };
    if (commit) {
      if (!err) {
        for (const [k, row] of working) accounts.set(k, row);
      } else if (payer) {
        const live = accounts.get(feePayer) || blankAccount(0);
        live.lamports = Math.max(0, pre[0] - fee);
        accounts.set(feePayer, live);
      }
      if (signature) {
        txs.set(signature, record);
        while (txs.size > MAX_TX) txs.delete(txs.keys().next().value);
      }
      save();
    }
    return { ok: !err, land: !!commit, signature, err, logs, fee, slot: tip };
  }

  function execSystem(ix, addrs, tx, working) {
    if (ix.data.length < 4) throw new Error("InvalidInstructionData");
    const disc = ix.data.readUInt32LE(0);
    const touch = (idx) => {
      if (!writable(idx, tx.keys.length, tx.numReq, tx.numRoSigned, tx.numRoUnsigned)) throw new Error("InvalidArgument");
      return addrs[idx];
    };
    if (disc === 2) {
      if (ix.accounts.length < 2 || ix.data.length < 12) throw new Error("InvalidInstructionData");
      const fromA = touch(ix.accounts[0]);
      const toA = touch(ix.accounts[1]);
      const lamports = readU64(ix.data, 4);
      if (fromA === toA) throw new Error("InvalidArgument");
      const from = working.get(fromA);
      if (!from || from.lamports < lamports) throw new Error("InsufficientFunds");
      from.lamports -= lamports;
      const to = working.get(toA) || blankAccount(0);
      to.lamports += lamports;
      working.set(toA, to);
      return;
    }
    if (disc === 0) {
      if (ix.accounts.length < 2 || ix.data.length < 52) throw new Error("InvalidInstructionData");
      const fromA = touch(ix.accounts[0]);
      const toA = touch(ix.accounts[1]);
      if (ix.accounts[1] >= tx.numReq) throw new Error("MissingRequiredSignature");
      const lamports = readU64(ix.data, 4);
      const space = readU64(ix.data, 12);
      if (space > 1024) throw new Error("InvalidInstructionData");
      const owner = b58encode(ix.data.subarray(20, 52));
      const existing = working.get(toA);
      if (existing && existing.lamports > 0) throw new Error("AccountAlreadyInitialized");
      const from = working.get(fromA);
      if (!from || from.lamports < lamports) throw new Error("InsufficientFunds");
      from.lamports -= lamports;
      working.set(toA, { lamports, owner, data: Buffer.alloc(space), executable: false, rentEpoch: 0 });
      return;
    }
    throw new Error("InvalidInstructionData");
  }

  function execute(raw, flags) {
    let tx;
    try {
      tx = parseTx(raw);
    } catch (e) {
      return { ok: false, land: false, error: e instanceof Error ? e.message : "bad transaction" };
    }
    return runParsed(tx, flags);
  }

  function txResult(row) {
    if (!row) return null;
    return {
      slot: row.slot,
      blockTime: row.blockTime,
      transaction: {
        signatures: row.signatures,
        message: {
          accountKeys: row.keys,
          header: row.header,
          recentBlockhash: row.recentBlockhash,
          instructions: row.instructions,
        },
      },
      meta: {
        err: row.err,
        fee: row.fee,
        preBalances: row.preBalances,
        postBalances: row.postBalances,
        logMessages: row.logs,
        preTokenBalances: [],
        postTokenBalances: [],
        rewards: [],
        status: row.err ? { Err: row.err } : { Ok: null },
        computeUnitsConsumed: 0,
      },
    };
  }

  function configOf(params) {
    if (!Array.isArray(params) || !params.length) return { args: params || [] };
    const last = params[params.length - 1];
    if (typeof last === "string" && (last === "processed" || last === "confirmed" || last === "finalized")) {
      return { args: params.slice(0, -1), commitment: last };
    }
    if (last && typeof last === "object" && !Array.isArray(last) && ("commitment" in last || "encoding" in last || "searchTransactionHistory" in last || "sigVerify" in last || "replaceRecentBlockhash" in last || "minContextSlot" in last || "skipPreflight" in last)) {
      return { args: params.slice(0, -1), ...last };
    }
    return { args: params };
  }

  function rpcOne(body) {
    const id = body && Object.prototype.hasOwnProperty.call(body, "id") ? body.id : null;
    if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
      return { jsonrpc: "2.0", id, error: { code: -32600, message: "invalid request" } };
    }
    try {
      const result = method(body.method, Array.isArray(body.params) ? body.params : []);
      if (result && result.__rpcError) {
        return { jsonrpc: "2.0", id, error: result.__rpcError };
      }
      return { jsonrpc: "2.0", id, result };
    } catch (e) {
      return { jsonrpc: "2.0", id, error: { code: -32603, message: e instanceof Error ? e.message : "validator error" } };
    }
  }

  function failTx(out) {
    return {
      __rpcError: {
        code: -32002,
        message: out.error || "Transaction simulation failed",
        data: { err: out.err || out.error, logs: out.logs || [], unitsConsumed: 0 },
      },
    };
  }

  function method(name, params) {
    const cfg = configOf(params);
    const tip = slot();
    if (name === "getHealth") return "ok";
    if (name === "getVersion") return { "solana-core": VERSION, "feature-set": 0, "agave": null };
    if (name === "getIdentity") return { identity: identity.address };
    if (name === "getClusterNodes") {
      return [{ pubkey: identity.address, gossip: null, tpu: null, rpc: SOLANA_RPC_PATH, version: VERSION, featureSet: 0 }];
    }
    if (name === "getSlot" || name === "getBlockHeight" || name === "getTransactionCount" || name === "minimumLedgerSlot" || name === "getFirstAvailableBlock" || name === "getMaxRetransmitSlot") {
      if (name === "getTransactionCount") return txs.size;
      if (name === "minimumLedgerSlot" || name === "getFirstAvailableBlock") return 0;
      return tip;
    }
    if (name === "getGenesisHash") return genesisHash;
    if (name === "getEpochInfo") {
      const slotsInEpoch = 432000;
      return { epoch: Math.floor(tip / slotsInEpoch), slotIndex: tip % slotsInEpoch, slotsInEpoch, absoluteSlot: tip, blockHeight: tip, transactionCount: txs.size };
    }
    if (name === "getEpochSchedule") {
      return { slotsPerEpoch: 432000, leaderScheduleSlotOffset: 432000, warmup: false, firstNormalEpoch: 0, firstNormalSlot: 0 };
    }
    if (name === "getMinimumBalanceForRentExemption") {
      const bytes = Number(cfg.args[0] || 0);
      return (128 + (Number.isFinite(bytes) ? bytes : 0)) * 3480 * 2;
    }
    if (name === "getLatestBlockhash" || name === "getRecentBlockhash") {
      const value = name === "getRecentBlockhash"
        ? { blockhash: b58encode(hashAt(tip)), feeCalculator: { lamportsPerSignature: FEE } }
        : { blockhash: b58encode(hashAt(tip)), lastValidBlockHeight: tip + HASH_TTL };
      return { context: context(), value };
    }
    if (name === "isBlockhashValid") {
      let ok = false;
      try {
        ok = hashOk(b58decode(cfg.args[0]));
      } catch {
        ok = false;
      }
      return { context: context(), value: ok };
    }
    if (name === "getFeeForMessage") {
      try {
        const msg = decodeWire(cfg.args[0], cfg.encoding || "base64");
        const parsed = parseMessage(msg);
        return { context: context(), value: FEE * Math.max(1, parsed.numReq) };
      } catch {
        return { context: context(), value: null };
      }
    }
    if (name === "getRecentPrioritizationFees") return [];
    if (name === "getBalance") {
      const row = accounts.get(String(cfg.args[0] || ""));
      return { context: context(), value: row ? row.lamports : 0 };
    }
    if (name === "getAccountInfo") {
      const row = accounts.get(String(cfg.args[0] || ""));
      return { context: context(), value: row ? accountView(row, cfg.encoding) : null };
    }
    if (name === "getMultipleAccounts") {
      const list = Array.isArray(cfg.args[0]) ? cfg.args[0] : [];
      return { context: context(), value: list.map((a) => (accounts.get(String(a)) ? accountView(accounts.get(String(a)), cfg.encoding) : null)) };
    }
    if (name === "getProgramAccounts") {
      const owner = String(cfg.args[0] || "");
      const rows = [];
      for (const [address, row] of accounts) {
        if (row.owner === owner) rows.push({ pubkey: address, account: accountView(row, cfg.encoding) });
        if (rows.length >= 256) break;
      }
      return rows;
    }
    if (name === "getSignatureStatuses") {
      const list = Array.isArray(cfg.args[0]) ? cfg.args[0] : [];
      return {
        context: context(),
        value: list.map((sig) => {
          const row = txs.get(String(sig));
          if (!row) return null;
          return { slot: row.slot, confirmations: null, err: row.err, confirmationStatus: "finalized", status: row.err ? { Err: row.err } : { Ok: null } };
        }),
      };
    }
    if (name === "getTransaction") return txResult(txs.get(String(cfg.args[0] || "")));
    if (name === "getBlock") {
      const want = Number(cfg.args[0]);
      if (!Number.isInteger(want) || want < 0 || want > tip) return null;
      const landed = [...txs.values()].filter((row) => row.slot === want);
      return {
        blockhash: b58encode(hashAt(want)),
        previousBlockhash: b58encode(hashAt(want > 0 ? want - 1 : 0)),
        parentSlot: want > 0 ? want - 1 : 0,
        blockTime: Math.floor(clock.now() / 1000),
        blockHeight: want,
        signatures: landed.map((row) => row.signature),
        transactions: landed.map(txResult),
      };
    }
    if (name === "getBlocks") {
      const start = Number(cfg.args[0] || 0);
      const end = cfg.args.length > 1 ? Number(cfg.args[1]) : tip;
      const out = [];
      for (let n = Math.max(0, start); n <= Math.min(tip, end) && out.length < 500; n++) out.push(n);
      return out;
    }
    if (name === "getSupply") {
      let total = 0;
      for (const row of accounts.values()) total += row.lamports;
      return { context: context(), value: { total, circulating: total, nonCirculating: 0, nonCirculatingAccounts: [] } };
    }
    if (name === "getSlotLeader") return identity.address;
    if (name === "requestAirdrop") {
      const to = String(cfg.args[0] || "");
      const lamports = Number(cfg.args[1]);
      const out = airdrop({ to, lamports, internal: false });
      if (!out.ok) return failTx(out);
      return out.signature;
    }
    if (name === "simulateTransaction" || name === "sendTransaction") {
      const commit = name === "sendTransaction";
      const encoding = cfg.encoding || "base64";
      let raw;
      try {
        raw = decodeWire(cfg.args[0], encoding);
      } catch (e) {
        return failTx({ error: e instanceof Error ? e.message : "bad transaction" });
      }
      const out = execute(raw, {
        sigVerify: commit ? cfg.sigVerify !== false : cfg.sigVerify === true,
        commit,
        replaceBlockhash: cfg.replaceRecentBlockhash === true,
      });
      if (name === "simulateTransaction") {
        return { context: context(), value: { err: out.ok ? null : out.err || out.error, logs: out.logs || [out.error].filter(Boolean), accounts: null, unitsConsumed: 0, returnData: null } };
      }
      if (!out.ok) return failTx(out);
      return out.signature;
    }
    return { __rpcError: { code: -32601, message: `Method not found: ${name}` } };
  }

  function allowAirdrop() {
    const now = clock.now();
    while (airdropHits.length && airdropHits[0] < now - 60_000) airdropHits.shift();
    if (airdropHits.length >= AIRDROP_CAP) return false;
    airdropHits.push(now);
    return true;
  }

  function airdrop({ to, lamports, sol, internal }) {
    let amount = lamports;
    if (amount == null && sol != null) amount = Math.round(Number(sol) * LAMPORTS);
    amount = Number(amount);
    if (!Number.isInteger(amount) || amount < 1 || amount > MAX_AIRDROP) {
      return { ok: false, error: "airdrop is 1 lamport to 10 SOL" };
    }
    let dest;
    try {
      dest = b58decode(to);
    } catch {
      dest = Buffer.alloc(0);
    }
    if (dest.length !== 32) return { ok: false, error: "address must be a 32-byte public key" };
    if (b58encode(dest) === faucet.address) return { ok: false, error: "faucet does not airdrop to itself" };
    if (!internal && !allowAirdrop()) return { ok: false, error: "airdrop rate limit" };
    const built = compileTransfer({
      from: faucet,
      toPub: to,
      lamports: amount,
      blockhash: hashAt(slot()),
      memo: `kiln-airdrop-${crypto.randomBytes(8).toString("hex")}`,
    });
    const out = execute(built.raw, { sigVerify: true, commit: true, replaceBlockhash: false });
    if (!out.ok) return { ok: false, error: out.error || "airdrop failed", err: out.err, logs: out.logs };
    return { ok: true, signature: out.signature, address: to, lamports: amount, sol: solString(amount), cluster: CLUSTER };
  }

  function services() {
    const tip = slot();
    let supply = 0;
    for (const row of accounts.values()) supply += row.lamports;
    const faucetRow = accounts.get(faucet.address);
    return {
      ok: true,
      services: [
        {
          id: "solana",
          name: "Solana validator",
          native: true,
          cluster: CLUSTER,
          health: "ok",
          slot: tip,
          blockHeight: tip,
          identity: identity.address,
          genesisHash,
          version: VERSION,
          rpc: SOLANA_RPC_PATH,
          programs: ["system", "memo"],
          faucet: faucet.address,
          faucetLamports: faucetRow ? faucetRow.lamports : 0,
          supply,
          transactionCount: txs.size,
          not: LIMITS,
        },
      ],
    };
  }

  function op(data) {
    const name = String((data && (data.op || data.do)) || "status");
    if (name === "status" || name === "services") return services();
    if (name === "keypair") {
      const kp = newKeypair();
      return { ok: true, address: kp.address, secret: kp.secret, cluster: CLUSTER, not: LIMITS };
    }
    if (name === "airdrop") return airdrop({ to: data.to || data.address, lamports: data.lamports, sol: data.sol });
    if (name === "balance") {
      const address = String((data && (data.address || data.to)) || "");
      const row = accounts.get(address);
      const lamports = row ? row.lamports : 0;
      return { ok: true, address, lamports, sol: solString(lamports), exists: !!row, cluster: CLUSTER };
    }
    if (name === "transfer") {
      let from;
      try {
        from = parseSecret(data.secret);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : "bad secret" };
      }
      const lamports = data.lamports != null ? Number(data.lamports) : Math.round(Number(data.sol) * LAMPORTS);
      if (!Number.isInteger(lamports) || lamports < 1) return { ok: false, error: "lamports must be a positive integer" };
      const built = compileTransfer({ from, toPub: String(data.to || ""), lamports, blockhash: hashAt(slot()) });
      const out = execute(built.raw, { sigVerify: true, commit: true, replaceBlockhash: false });
      if (!out.ok) return { ok: false, error: out.error || "transfer failed", err: out.err, logs: out.logs };
      return { ok: true, signature: out.signature, from: from.address, to: data.to, lamports, cluster: CLUSTER };
    }
    if (name === "rpc") {
      return rpcOne({ jsonrpc: "2.0", id: data.id ?? 1, method: data.method, params: data.params || [] });
    }
    return { ok: false, error: "unknown solana op" };
  }

  load();

  return {
    clock,
    services,
    op,
    rpc(body) {
      if (Array.isArray(body)) return body.map((row) => rpcOne(row));
      return rpcOne(body);
    },
    airdrop,
    keypair() {
      const kp = newKeypair();
      return { ok: true, address: kp.address, secret: kp.secret, cluster: CLUSTER, not: LIMITS };
    },
    prepareTransfer({ secret, to, lamports, corrupt }) {
      const from = parseSecret(secret);
      const built = compileTransfer({ from, toPub: to, lamports, blockhash: hashAt(slot()), corrupt: !!corrupt });
      return { base64: built.raw.toString("base64"), signature: built.signature, from: from.address };
    },
  };
}

export function solanaServices(opts) {
  return openCluster(opts).services();
}
