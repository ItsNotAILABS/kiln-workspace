#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import zlib from "node:zlib";
import { handleGithubRequest } from "./github-engine.mjs";
import { handleKilnApi, runAgentTurnStream } from "./agent-turn.mjs";
import { handleLoop, serveLive } from "./kiln-loop.mjs";
import { handleDomain } from "./kiln-domain.mjs";
import { handleStudioMcp } from "./kiln-mcp.mjs";
import { getBadge, badgePageHtml, getPassport, passportPageHtml } from "./kiln-badge.mjs";
import { profilePageHtml, loadAccount, sessionAccount, bearerFrom } from "./kiln-accounts.mjs";
import { baseBus, basePageHtml, canSeeBase, readWal } from "./kiln-base.mjs";
import { originIngest, repoIngest, seatIngest, llmsText, ingestPageHtml, wellKnownKiln, wellKnownAgent } from "./kiln-ingest.mjs";
import * as dockerEngine from "./docker-engine.mjs";
import { publicRepoRecord, forgeRepoRecordShape } from "./public-repo-record.mjs";

const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const PUB = path.join(ROOT, "public");
const PORT = Number(process.env.KILN_PORT || 8080);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".md": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

function send(res, code, headers, body) {
  res.writeHead(code, headers);
  res.end(body);
}

function cacheControl(file, ext) {
  const base = path.basename(file);
  // Fingerprinted bundles only. kiln-forge.js / kiln-boot.js must stay no-store
  // so ?k= cache-busts actually land.
  const fingerprinted = /-[A-Za-z0-9_]{6,}\.(js|css|woff2|map)$/.test(base);
  if (file.includes(`${path.sep}assets${path.sep}`) && fingerprinted) {
    return "public, max-age=31536000, immutable";
  }
  if ([".jpg", ".jpeg", ".png", ".webp", ".svg", ".mp4", ".woff2"].includes(ext)) {
    return "public, max-age=86400";
  }
  return "no-store";
}

const GZIP_EXT = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".md", ".txt", ".map", ".webmanifest"]);
const gzipCache = new Map();

function wantsGzip(req) {
  return /\bgzip\b/i.test(String(req && req.headers && req.headers["accept-encoding"] || ""));
}

function gzipFile(file, raw) {
  try {
    const st = fs.statSync(file);
    const key = file + ":" + st.mtimeMs + ":" + st.size;
    let hit = gzipCache.get(key);
    if (hit) return hit;
    if (gzipCache.size > 64) gzipCache.clear();
    hit = zlib.gzipSync(raw, { level: 5 });
    gzipCache.set(key, hit);
    return hit;
  } catch {
    return null;
  }
}

function pipeFile(stream, res) {
  stream.on("error", () => {
    try {
      res.destroy();
    } catch {
      /* ignore */
    }
  });
  res.on("close", () => {
    try {
      stream.destroy();
    } catch {
      /* ignore */
    }
  });
  stream.pipe(res);
}

// --- KILN Blog view counter -------------------------------------------------
// A view is one load of a post page by a browser. Crawlers, link previews,
// feed readers and non-browser clients are never counted — the definition
// the blog pages print. Counts persist in scripts/blog-views.json (created
// on the first view; a missing or unreadable file starts the count at
// zero, and a failed write never fails the page).
const BLOG_SLUGS = new Set([
  "effect-boundary-governance",
  "embeddings-dont-want-to-be-binary",
]);
const BLOG_BOT_UA =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|twitterbot|linkedinbot|whatsapp|telegrambot|discordbot|embedly|quora|pinterest|vkshare|skypeuripreview|googleusercontent|bingpreview|yandex|baidu|duckduckbot|ia_archiver|curl|wget|python-requests|python-urllib|go-http-client|node-fetch|axios|okhttp|headlesschrome|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot|semrush|ahrefs|mj12bot|dotbot/i;
const blogViewsFile = path.join(ROOT, "scripts", "blog-views.json");
let blogViews = {};
try {
  blogViews = JSON.parse(fs.readFileSync(blogViewsFile, "utf8")) || {};
} catch {}
function blogCountView(slug) {
  blogViews[slug] = (blogViews[slug] || 0) + 1;
  try {
    fs.writeFileSync(blogViewsFile, JSON.stringify(blogViews, null, 1));
  } catch {}
}

function sendFile(res, file, req) {
  try {
    const ext = path.extname(file).toLowerCase();
    const mime = MIME[ext] || "application/octet-stream";
    const st = fs.statSync(file);
    if (!st.isFile()) {
      send(res, 404, { "content-type": "text/plain" }, "not found");
      return;
    }
    const cache = cacheControl(file, ext);
    const range = req && req.headers && req.headers.range;
    if (range && st.size) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      if (m) {
        let start = m[1] ? parseInt(m[1], 10) : 0;
        let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
        if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || end >= st.size || start > end) {
          res.writeHead(416, { "content-range": `bytes */${st.size}` });
          res.end();
          return;
        }
        const chunk = end - start + 1;
        res.writeHead(206, {
          "content-type": mime,
          "content-length": chunk,
          "content-range": `bytes ${start}-${end}/${st.size}`,
          "accept-ranges": "bytes",
          "cache-control": cache,
        });
        pipeFile(fs.createReadStream(file, { start, end }), res);
        return;
      }
    }
    const headers = {
      "content-type": mime,
      "content-length": st.size,
      "accept-ranges": "bytes",
      "cache-control": cache,
    };
    try {
      const wantDl = req && req.url && /[?&](dl|download)=/i.test(String(req.url));
      const isPlate = String(file).includes(`${path.sep}badges${path.sep}`) && [".jpg", ".jpeg", ".png", ".svg", ".webp"].includes(ext);
      if (wantDl && isPlate) {
        const q = url.parse(req.url, true).query || {};
        const raw = String(q.name || q.download || path.basename(file));
        const safe = raw.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[.-]+/, "").slice(0, 96) || path.basename(file);
        headers["content-disposition"] = `attachment; filename="${safe}"`;
        headers["cache-control"] = "private, no-store";
      }
    } catch {
      /* serve the plate inline */
    }
    if (wantsGzip(req) && GZIP_EXT.has(ext) && st.size > 256 && st.size < 1_500_000 && !headers["content-disposition"]) {
      try {
        const raw = fs.readFileSync(file);
        const gz = gzipFile(file, raw);
        if (gz && gz.length < st.size * 0.92) {
          headers["content-encoding"] = "gzip";
          headers["content-length"] = gz.length;
          headers["vary"] = "Accept-Encoding";
          res.writeHead(200, headers);
          res.end(gz);
          return;
        }
      } catch {
        /* fall through to raw stream */
      }
    }
    res.writeHead(200, headers);
    pipeFile(fs.createReadStream(file), res);
  } catch {
    send(res, 404, { "content-type": "text/plain" }, "not found");
  }
}

function originOf(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "localhost:8080").split(",")[0].trim();
  return `${proto}://${host}`;
}

// ---------------------------------------------------------------------------
// Forge activity mirror (GET /api/kiln/forge-activity)
//
// Reads recent commits from the swarm daemon on this same host
// (loopback :18787) with the operator token from ~/.kiln-swarm/api.token and
// returns them normalized for the app's L1 ledger. The token is used only as
// a Bearer header to the daemon — never logged, never returned. Any failure
// (daemon down, token missing, bad payload) answers an empty list: this
// route must never break the app that consumes it.
// ---------------------------------------------------------------------------
const FORGE_DAEMON = "http://127.0.0.1:18787";
const FORGE_REPO_CAP = 40;
const FORGE_COMMITS_PER_REPO = 4;
const FORGE_ACTIVITY_CAP = 48;
const FORGE_FETCH_TIMEOUT_MS = 2500;
let forgeActivityCache = { at: 0, body: null };

async function daemonJson(pathname, token) {
  const res = await fetch(FORGE_DAEMON + pathname, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    signal: AbortSignal.timeout(FORGE_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`daemon ${res.status} for ${pathname.split("?")[0]}`);
  return res.json();
}

async function computeForgeActivity() {
  const token = fs.readFileSync(path.join(os.homedir(), ".kiln-swarm", "api.token"), "utf8").trim();
  if (!token) return [];
  const listed = await daemonJson("/git", token);
  const repoList = Array.isArray(listed) ? listed : Array.isArray(listed?.repos) ? listed.repos : [];
  const repos = repoList.filter((r) => r && r.owner && r.repo).slice(0, FORGE_REPO_CAP);
  const out = [];
  let idx = 0;
  const worker = async () => {
    while (idx < repos.length) {
      const r = repos[idx++];
      try {
        const data = await daemonJson(
          `/v1/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}/commits?limit=${FORGE_COMMITS_PER_REPO}`,
          token,
        );
        for (const c of Array.isArray(data?.commits) ? data.commits : []) {
          if (!c || !c.sha) continue;
          const rec = {
            sha: c.sha,
            owner: r.owner,
            repo: r.repo,
            authorName: c.author?.name || "unknown",
            message: typeof c.subject === "string" ? c.subject : "",
            timestamp: c.date || null,
          };
          // The daemon's actorOf(): agent tokens and account sessions both
          // stamp the account's real email, so git data cannot tell them
          // apart (kind omitted). Only the daemon's own plane — operator,
          // node, memory — writes under @kiln.local.
          if (typeof c.author?.email === "string" && c.author.email.endsWith("@kiln.local")) rec.authorKind = "operator";
          out.push(rec);
        }
      } catch {
        /* one bad repo must not sink the mirror */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(6, repos.length)) }, worker));
  out.sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
  return out.slice(0, FORGE_ACTIVITY_CAP);
}

async function forgeActivityBody() {
  const now = Date.now();
  if (forgeActivityCache.body && now - forgeActivityCache.at < 30000) return forgeActivityCache.body;
  let activities = [];
  try {
    activities = await computeForgeActivity();
  } catch {
    activities = [];
  }
  const body = JSON.stringify({ ok: true, activities });
  forgeActivityCache = { at: now, body };
  return body;
}

// ---------------------------------------------------------------------------
// Public account surface
// (GET /api/kiln/public/accounts/:owner/repos[/:repo/commits])
//
// Reads the swarm daemon ANONYMOUSLY — deliberately no token, unlike the
// forge-activity mirror above. The daemon's own visibility gate is the
// enforcement: with no credential it only ever surfaces public repos, so
// this surface cannot leak a private repo even if the code below has a bug.
// As belt-and-braces, each repo's details must still say visibility:"public"
// before the repo is included. Any failure answers 200 with an empty list:
// this surface must never break the app that consumes it. But a
// failure-produced empty is marked degraded:true and never cached (see
// publicAccountBody) — an unreachable forge and a truly empty account are
// different facts, and only the second may be presented as one.
// ---------------------------------------------------------------------------
const PUBLIC_REPO_CAP = 40;
const PUBLIC_COMMITS_LIMIT = 30;
const PUBLIC_COMMITS_PAGE_LIMIT = 100;
const PUBLIC_TREE_FILE_CAP = 200;
const PUBLIC_TEXT_FILE_CAP = 40;
const PUBLIC_TEXT_MAX_BYTES = 32768;
const publicAccountCache = new Map();

// The public surface computes whole accounts at once (several repos in
// parallel, each walking its tree and fetching file contents), so daemon
// calls can queue behind each other in the fetch connection pool — and an
// abort timeout ticks while a request is still queued. This reader gets a
// longer timeout than the forge-activity reader plus one retry, so queue
// waits never masquerade as daemon failures. The budget matches the
// account-doc reader's 25 s: the daemon derives details live from git and
// under this host's routine load a single repo's answer can take ~20 s —
// at the old 8 s budget every repo in an account timed out, was retried,
// timed out again, and was silently dropped, so a busy moment read as
// "this account has no public repos" (reproduced cold through the live
// domain: 200 in 21 s with repos: [] while four public repos exist).
const PUBLIC_FETCH_TIMEOUT_MS = 25000;

async function daemonAnonJson(pathname) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(FORGE_DAEMON + pathname, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(PUBLIC_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`daemon ${res.status} for ${pathname.split("?")[0]}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
    }
  }
  throw lastErr;
}

const PUBLIC_LANG_BY_EXT = {
  md: "Markdown", markdown: "Markdown", ts: "TypeScript", tsx: "TypeScript",
  js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript",
  json: "JSON", rs: "Rust", py: "Python", sol: "Solidity", toml: "toml",
  css: "CSS", html: "HTML", yml: "YAML", yaml: "YAML", sh: "Shell", go: "Go",
  txt: "Text",
};
const PUBLIC_TEXT_EXTS = new Set([
  ...Object.keys(PUBLIC_LANG_BY_EXT), "gitignore", "lock", "cfg", "ini", "env.example",
]);

function publicExtOf(p) {
  const base = String(p).split("/").pop() || "";
  if (base === ".gitignore") return "gitignore";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

function publicLangOf(p) {
  return PUBLIC_LANG_BY_EXT[publicExtOf(p)] || "";
}

async function walkPublicTree(owner, repo, branch) {
  // Level-by-level, directories in parallel. A failed tree read aborts the
  // walk (and with it the whole repo record): a partial tree presented as
  // complete would be a false surface, so this is all-or-nothing per repo.
  const files = [];
  let level = [""];
  while (level.length && files.length < PUBLIC_TREE_FILE_CAP) {
    const datas = await Promise.all(
      level.map((dir) =>
        daemonAnonJson(
          `/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tree?ref=${encodeURIComponent(branch)}${dir ? `&path=${encodeURIComponent(dir)}` : ""}`,
        ),
      ),
    );
    const next = [];
    for (const data of datas) {
      for (const e of Array.isArray(data?.entries) ? data.entries : []) {
        if (!e || !e.path) continue;
        if (e.type === "tree") {
          if (next.length < 32) next.push(e.path);
          continue;
        }
        if (e.type !== "blob") continue;
        files.push({
          path: e.path,
          size: typeof e.size === "number" ? e.size : 0,
          sha: e.sha || "",
          language: publicLangOf(e.path),
        });
        if (files.length >= PUBLIC_TREE_FILE_CAP) break;
      }
    }
    level = next;
  }
  return files;
}

async function publicFileContent(owner, repo, filePath) {
  const data = await daemonAnonJson(
    `/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents?path=${encodeURIComponent(filePath)}`,
  );
  if (!data || data.encoding !== "base64" || typeof data.content !== "string") return null;
  const buf = Buffer.from(data.content, "base64");
  if (buf.length > PUBLIC_TEXT_MAX_BYTES || buf.includes(0)) return null;
  return buf.toString("utf8");
}

function mapDaemonCommit(c) {
  if (!c || !c.sha) return null;
  return {
    sha: c.sha,
    subject: typeof c.subject === "string" ? c.subject : "",
    author: c.author?.name || "unknown",
    email: c.author?.email || "",
    date: c.date || null,
  };
}

async function computePublicRepo(owner, repo) {
  const details = await daemonAnonJson(
    `/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/details`,
  );
  // Belt-and-braces on top of the daemon's anonymous gate: a repo is only
  // ever surfaced when its own details call it public.
  if (!details || details.visibility !== "public") return null;
  const branch = details.defaultBranch || "main";
  let commits = [];
  try {
    const data = await daemonAnonJson(
      `/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?limit=${PUBLIC_COMMITS_LIMIT}`,
    );
    commits = (Array.isArray(data?.commits) ? data.commits : []).map(mapDaemonCommit).filter(Boolean);
  } catch {
    commits = [];
  }
  const files = await walkPublicTree(owner, repo, branch);
  let readme = null;
  const isRootReadme = (p) => !p.includes("/") && /^readme(\.md|\.markdown|\.txt)?$/i.test(p);
  const candidates = files
    .filter((f) => (PUBLIC_TEXT_EXTS.has(publicExtOf(f.path)) || isRootReadme(f.path)) && f.size <= PUBLIC_TEXT_MAX_BYTES)
    .sort((a, b) => (isRootReadme(b.path) ? 1 : 0) - (isRootReadme(a.path) ? 1 : 0))
    .slice(0, PUBLIC_TEXT_FILE_CAP + 1);
  let ci = 0;
  const fetchWorker = async () => {
    while (ci < candidates.length) {
      const f = candidates[ci++];
      try {
        const content = await publicFileContent(owner, repo, f.path);
        if (content != null) {
          f.content = content;
          if (isRootReadme(f.path)) readme = content;
        }
      } catch {
        /* one unreadable file must not sink the repo */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(6, candidates.length)) }, fetchWorker));
  const languages = {};
  for (const f of files) {
    if (!f.language) continue;
    languages[f.language] = (languages[f.language] || 0) + 1;
  }
  const language = Object.entries(languages).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  const tip =
    commits[0] ||
    (details.lastCommit
      ? {
          sha: details.lastCommit.sha,
          subject: details.lastCommit.subject || "",
          author: details.lastCommit.author || "unknown",
          email: "",
          date: details.lastCommit.date || null,
        }
      : null);
  return publicRepoRecord(details, {
    owner,
    repo,
    branch,
    commits,
    files,
    readme,
    languages,
    language,
    tip,
  });
}

// Reports what actually happened, not just the survivors: how many repos
// the anonymous listing named for this owner, and how many of those reads
// failed. The caller needs the distinction — an account whose every repo
// read failed is UNREACHABLE, not empty, and must never be cached or
// presented as an account with no public repos. A repo whose details say
// non-public resolves to null (not a failure): the listing names private
// repos too, and the visibility gate is what keeps them out.
async function computePublicAccount(owner) {
  const listed = await daemonAnonJson("/git");
  const repoList = Array.isArray(listed) ? listed : Array.isArray(listed?.repos) ? listed.repos : [];
  const names = repoList
    .filter((r) => r && r.owner === owner && r.repo)
    .map((r) => r.repo)
    .slice(0, PUBLIC_REPO_CAP);
  const out = [];
  let failures = 0;
  let idx = 0;
  const worker = async () => {
    while (idx < names.length) {
      const name = names[idx++];
      try {
        const rec = await computePublicRepo(owner, name);
        if (rec) out.push(rec);
      } catch {
        failures += 1;
        /* one bad repo must not sink the account — but it is counted, so
           an all-failed account is never mistaken for an empty one */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, names.length)) }, worker));
  out.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  return { repos: out, failures, listed: names.length };
}

const publicAccountInFlight = new Map();

// One deduped refresh per owner. Resolves to the fresh body, or null when
// the read failed outright (listing unreachable, or every named repo's
// read failed with nothing to show). A partial read (some repos landed)
// fills an empty or partial cache — those records are real — but never
// replaces a complete cached answer (see below), and is marked
// incomplete so the next request revalidates instead of treating the
// partial list as the whole truth for a full TTL.
function refreshPublicAccount(owner) {
  const running = publicAccountInFlight.get(owner);
  if (running) return running;
  const job = (async () => {
    try {
      const { repos, failures, listed } = await computePublicAccount(owner);
      if (listed > 0 && repos.length === 0 && failures > 0) return null;
      // A partial body says so on its face: the repos in it are real, but
      // the list is not the whole account, and no reader may present it
      // as one.
      const body = JSON.stringify({ ok: true, owner, repos, ...(failures > 0 ? { partial: true } : {}) });
      // Never downgrade: a partial re-read must not replace a complete
      // cached answer. (Observed live: a complete 4-repo cache regressed
      // to a partial 2-repo body after a background revalidation ran in a
      // bad daemon window — the partial records were real, but two real
      // repos vanished from the public list.) The complete body stays;
      // the next revalidation tries again.
      const prev = publicAccountCache.get(owner);
      if (failures > 0 && prev && prev.complete && prev.body) return prev.body;
      publicAccountCache.set(owner, { at: Date.now(), body, complete: failures === 0 });
      return body;
    } catch {
      return null;
    } finally {
      publicAccountInFlight.delete(owner);
    }
  })();
  publicAccountInFlight.set(owner, job);
  return job;
}

// Stale-while-revalidate, the accountDocBody pattern: a public account's
// full record set takes real time to compute against the daemon (tens of
// seconds cold under load), so no phone should ever wait on a recompute
// when a previous good answer exists. Fresh complete answers serve
// directly; anything older (or partial) serves instantly while one
// background refresh runs. A failure with nothing cached answers an
// empty list marked degraded:true — and is NEVER cached, so the next
// request retries the forge instead of serving the failure as truth for
// a TTL (the old behavior: one wedged daemon moment blanked the public
// list for every visitor, and the app's copy claimed it had read live).
async function publicAccountBody(owner) {
  const hit = publicAccountCache.get(owner);
  if (hit && hit.body) {
    if (hit.complete && Date.now() - hit.at < 30000) return hit.body;
    void refreshPublicAccount(owner);
    return hit.body;
  }
  const body = await refreshPublicAccount(owner);
  if (body) return body;
  return JSON.stringify({ ok: true, owner, repos: [], degraded: true });
}

// --- Summary shape -----------------------------------------------------------
//
// List surfaces (Explore, the repos hub, profile repo lists, search) render
// name / description / tip / counts — they never render file bodies, commit
// lists, or README text. Shipping the full records to them made the account
// payload ~645 KB for six repos, most of it file contents nobody on those
// pages displays. A summary record keeps every field a list renders and
// drops the three heavy ones; it is marked summary:true so a client merge
// can tell it apart from a full record and never let it downgrade one.
function summarizePublicRepo(rec) {
  if (!rec || typeof rec !== "object") return rec;
  const files = (Array.isArray(rec.files) ? rec.files : []).map((f) => ({
    path: f.path,
    size: f.size,
    sha: f.sha,
    language: f.language,
  }));
  const { readme, commits, files: _fullFiles, ...rest } = rec;
  return { ...rest, summary: true, commits: [], files };
}

function summarizePublicBody(body) {
  try {
    const data = JSON.parse(body);
    if (!data || !Array.isArray(data.repos)) return body;
    return JSON.stringify({ ...data, repos: data.repos.map(summarizePublicRepo) });
  } catch {
    return body;
  }
}

// --- Per-repo record shape: metadata on the wire, bodies on open -------------
//
// computePublicRepo builds the full record — every text file's body
// included — because the account surface's consumers use it whole. The
// per-repo wire shape is slimmer: the repo page's tree renders from file
// metadata alone (path, size, sha), and a file's body is only ever read
// when that file is opened (the blob view), where the content surface
// below serves it on demand. Shipping every body in the record made one
// repo page pay ~250 KB of file contents it never displayed
// (auro/esim-store: a 277,920 B record, 250,189 B of it bodies).
//
// One body stays in the record, deliberately: the README's. The repo
// home renders its README from the readme file entry's content (and the
// record's own readme field travels with it), so the root README file
// keeps its body; every other file ships metadata only.
function isPublicRootReadme(p) {
  return !String(p).includes("/") && /^readme(\.md|\.markdown|\.txt)?$/i.test(String(p));
}

function recordShapePublicRepo(rec) {
  if (!rec || typeof rec !== "object") return rec;
  const files = (Array.isArray(rec.files) ? rec.files : []).map((f) => {
    if (!f || typeof f.content !== "string" || isPublicRootReadme(f.path)) return f;
    const { content, ...meta } = f;
    return meta;
  });
  return { ...rec, files };
}

// --- Per-repo surface ----------------------------------------------------------
//
// The big forges serve a repo page by asking for THAT repo alone; the
// account-wide payload above exists for list surfaces. A repo page that
// merged the whole account paid for every repo's tree and file bodies to
// render one — the dominant cost on the repo-page path. This surface
// computes ONE repo (the daemon's per-repo reads: details, commits, one
// tree walk, that repo's file bodies) behind the same SWR + dedup cache
// discipline as the account surface. A private or unknown repo answers
// repo:null — indistinguishable, by design — and a failed read answers
// repo:null marked degraded:true and is never cached.
const publicRepoCache = new Map();
const publicRepoInFlight = new Map();

function refreshPublicRepo(owner, repo) {
  const key = `${owner}/${repo}`;
  const running = publicRepoInFlight.get(key);
  if (running) return running;
  const job = (async () => {
    try {
      const rec = await computePublicRepo(owner, repo);
      const body = JSON.stringify({ ok: true, owner, repo: rec ? recordShapePublicRepo(rec) : null });
      publicRepoCache.set(key, { at: Date.now(), body });
      return body;
    } catch {
      return null;
    } finally {
      publicRepoInFlight.delete(key);
    }
  })();
  publicRepoInFlight.set(key, job);
  return job;
}

async function publicRepoBody(owner, repo) {
  const key = `${owner}/${repo}`;
  const hit = publicRepoCache.get(key);
  if (hit && hit.body) {
    if (Date.now() - hit.at < 30000) return hit.body;
    void refreshPublicRepo(owner, repo);
    return hit.body;
  }
  const body = await refreshPublicRepo(owner, repo);
  if (body) return body;
  return JSON.stringify({ ok: true, owner, repo: null, degraded: true });
}

// --- Per-file content surface --------------------------------------------------
//
// GET /api/kiln/public/accounts/:owner/repos/:repo/content?path=<path>
// serves ONE file's body — the other half of the record shape above: the
// blob view asks for the body when a file is opened, not before. Same
// rules as the rest of this surface: the daemon is read anonymously (its
// gate refuses private repos outright), the repo's own details must
// still say public before any byte is served, answers are always 200, a
// failed read answers content:null marked degraded:true and is never
// cached, and a settled answer — a body, or the settled fact that there
// is none to serve (private, missing, binary, oversized) — is
// SWR-cached per repo+path behind the same dedup discipline.
//
// The size ceiling is higher than the record path's 32 KB: an opened
// file may legitimately be bigger (auro/agent-phone's paper.md is
// ~66 KB). 1 MB of decodable text is the honest ceiling for an in-page
// view; past it, or on any NUL byte, the answer is content:null and the
// blob view shows the same empty body it showed for unshipped bodies
// before this surface existed.
const PUBLIC_CONTENT_MAX_BYTES = 1048576;
const publicContentCache = new Map();
const publicContentInFlight = new Map();

async function computePublicContent(owner, repo, filePath) {
  const details = await daemonAnonJson(
    `/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/details`,
  );
  if (!details || details.visibility !== "public") return null;
  const data = await daemonAnonJson(
    `/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents?path=${encodeURIComponent(filePath)}`,
  );
  if (!data || data.encoding !== "base64" || typeof data.content !== "string") return null;
  const buf = Buffer.from(data.content, "base64");
  if (buf.length > PUBLIC_CONTENT_MAX_BYTES || buf.includes(0)) return null;
  return buf.toString("utf8");
}

function refreshPublicContent(owner, repo, filePath) {
  const key = `${owner}/${repo}::${filePath}`;
  const running = publicContentInFlight.get(key);
  if (running) return running;
  const job = (async () => {
    try {
      const content = await computePublicContent(owner, repo, filePath);
      const body = JSON.stringify({ ok: true, owner, repo, path: filePath, content });
      publicContentCache.set(key, { at: Date.now(), body });
      return body;
    } catch {
      return null;
    } finally {
      publicContentInFlight.delete(key);
    }
  })();
  publicContentInFlight.set(key, job);
  return job;
}

async function publicContentBody(owner, repo, filePath) {
  const key = `${owner}/${repo}::${filePath}`;
  const hit = publicContentCache.get(key);
  if (hit && hit.body) {
    if (Date.now() - hit.at < 30000) return hit.body;
    void refreshPublicContent(owner, repo, filePath);
    return hit.body;
  }
  const body = await refreshPublicContent(owner, repo, filePath);
  if (body) return body;
  return JSON.stringify({ ok: true, owner, repo, path: filePath, content: null, degraded: true });
}

// The path names a file inside the repo's tree — nothing else. Rejects
// absolutes, backslashes, and dot segments before the daemon is asked;
// the daemon's own tree is the final arbiter of what exists.
function publicContentPathOk(p) {
  if (typeof p !== "string" || !p || p.length > 512) return false;
  if (p.startsWith("/") || p.includes("\\") || p.includes("\0")) return false;
  return p.split("/").every((seg) => seg && seg !== "." && seg !== "..");
}

// Public-surface warmer: a cold compute is real work against the daemon
// (one repo measured 23.7 s cold in a loaded boot window, the whole
// account worse), and SWR only helps visitors who arrive AFTER somebody
// paid it. So nobody should have to: shortly after boot, and every few
// minutes after, the surface recomputes itself in the background — the
// anonymous listing names the owners and repos, and the Body functions'
// own dedup makes a warmer pass and a user request share one compute
// instead of racing two. Best-effort by construction: a failed pass
// leaves the caches exactly as they were. KILN_PUBLIC_WARM=0 disables.
async function warmPublicSurface() {
  try {
    const listed = await daemonAnonJson("/git");
    const repoList = Array.isArray(listed) ? listed : Array.isArray(listed?.repos) ? listed.repos : [];
    const owners = [...new Set(repoList.map((r) => r?.owner).filter(Boolean))].slice(0, 4);
    for (const owner of owners) {
      void publicAccountBody(owner);
      const names = repoList
        .filter((r) => r && r.owner === owner && r.repo)
        .map((r) => r.repo)
        .slice(0, PUBLIC_REPO_CAP);
      for (const name of names) void publicRepoBody(owner, name);
    }
  } catch {
    /* the warmer is background polish; the surfaces still answer cold */
  }
}

if (process.env.KILN_PUBLIC_WARM !== "0") {
  setTimeout(warmPublicSurface, 15000).unref();
  setInterval(warmPublicSurface, 600000).unref();
}

async function publicCommitsBody(owner, repo) {
  const empty = JSON.stringify({ ok: true, owner, repo, commits: [] });
  try {
    const listed = await daemonAnonJson("/git");
    const repoList = Array.isArray(listed) ? listed : Array.isArray(listed?.repos) ? listed.repos : [];
    // Not in the anonymous listing → not public → answer exactly as if the
    // repo did not exist.
    if (!repoList.some((r) => r && r.owner === owner && r.repo === repo)) return empty;
    const details = await daemonAnonJson(
      `/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/details`,
    );
    if (!details || details.visibility !== "public") return empty;
    const data = await daemonAnonJson(
      `/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?limit=${PUBLIC_COMMITS_PAGE_LIMIT}`,
    );
    const commits = (Array.isArray(data?.commits) ? data.commits : []).map(mapDaemonCommit).filter(Boolean);
    return JSON.stringify({ ok: true, owner, repo, commits });
  } catch {
    return empty;
  }
}

// Public search (GET /api/kiln/public/search?q=): matches account handles
// and repo names across the ANONYMOUS daemon listing only — the same
// public-only universe as the account surface. Repo records are the full
// account-surface records (reused through the per-account cache), so a
// search hit carries everything the app needs to render it.
async function publicSearchBody(q) {
  const empty = JSON.stringify({ ok: true, q, accounts: [], repos: [] });
  if (!q || q.length < 2) return empty;
  try {
    const listed = await daemonAnonJson("/git");
    const repoList = Array.isArray(listed) ? listed : Array.isArray(listed?.repos) ? listed.repos : [];
    const owners = [];
    const seenOwners = new Set();
    const addOwner = (o) => {
      if (o && !seenOwners.has(o) && owners.length < 4) {
        seenOwners.add(o);
        owners.push(o);
      }
    };
    for (const r of repoList) if (r?.owner && r.owner.includes(q)) addOwner(r.owner);
    for (const r of repoList)
      if (r?.owner && r?.repo && (r.repo.includes(q) || `${r.owner}/${r.repo}`.includes(q))) addOwner(r.owner);
    if (!owners.length) return empty;
    const accounts = [];
    const repos = [];
    for (const owner of owners) {
      let recs = [];
      try {
        recs = JSON.parse(await publicAccountBody(owner)).repos || [];
      } catch {
        recs = [];
      }
      if (!recs.length) continue;
      if (owner.includes(q)) accounts.push({ owner, repoCount: recs.length });
      for (const rec of recs) {
        // Search is a list surface: it ships the summary shape, never
        // file bodies or README text (see summarizePublicRepo).
        if (repos.length < 8 && (rec.name.includes(q) || rec.id.includes(q))) repos.push(summarizePublicRepo(rec));
      }
    }
    return JSON.stringify({ ok: true, q, accounts, repos });
  } catch {
    return empty;
  }
}

// ---------------------------------------------------------------------------
// Live forge account doc (GET /kiln-account.json)
//
// The frozen frontend boots its operator account from /kiln-account.json.
// That file is a static snapshot (scripts/kiln-account.mjs): the kiln
// account's own published drops, built from local files — NOT the forge.
// This route keeps the snapshot's account scaffolding and DERIVES every
// forge-hosted repo's record live from the daemon with the operator
// token (the forge-activity posture above), shaped by forgeRepoRecord
// and marked forgeBridge — so Studio opens on the forge's actual repos
// alongside the account's (non-hosted) drops. The snapshot's records
// survive only for repos the forge does not host and as per-repo
// fallbacks. Any whole-build failure answers the static snapshot
// unchanged: boot must never break on the bridge.
// ---------------------------------------------------------------------------
const ACCOUNT_DOC_OWNER = "auro";
const ACCOUNT_DOC_REPO_CAP = 1000; // safety valve only — a hit is reported as `truncated` in the doc's forgeBridge block, never silent
const ACCOUNT_DOC_FILE_CAP = 150;
const ACCOUNT_DOC_CONTENT_CAP = 8;
const ACCOUNT_DOC_CONTENT_MAX_BYTES = 12288;
let accountDocCache = { at: 0, body: null };

// Authenticated twin of daemonAnonJson: same one-retry shape, but with the
// operator token, because the forge's working repos are private and this
// doc is the operator's own boot surface. The timeout is long on purpose:
// the daemon derives details live from git and a few repos answer in
// ~20 s — this reader only ever runs inside the background doc build
// (see accountDocBody), so a slow call blocks nothing user-facing.
const ACCOUNT_DOC_FETCH_TIMEOUT_MS = 25000;
async function daemonAuthJson(pathname, token) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(FORGE_DAEMON + pathname, {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        signal: AbortSignal.timeout(ACCOUNT_DOC_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`daemon ${res.status} for ${pathname.split("?")[0]}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
    }
  }
  throw lastErr;
}

async function forgeRepoRecord(owner, name, token) {
  const base = `/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const details = await daemonAuthJson(`${base}/details`, token);
  if (!details) return null;
  if (details.empty) {
    // An empty hosted repo is still hosted state: derive its (minimal)
    // record through the same shaping module instead of dropping it —
    // the account doc is a function of what the forge hosts, all of it.
    return forgeRepoRecordShape(details, {
      owner,
      name,
      branch: details.defaultBranch || "main",
      tip: null,
      files: [],
      fileCountFallback: 0,
      languages: {},
      language: "",
      readme: "",
    });
  }
  const branch = details.defaultBranch || "main";
  // The tip is details.lastCommit — one call less per repo in a build that
  // already makes hundreds; the daemon derives it from the same history.
  const tip = details.lastCommit
    ? {
        sha: details.lastCommit.sha,
        subject: details.lastCommit.subject || "",
        date: details.lastCommit.date || null,
      }
    : null;
  // Tree walk, level by level. All-or-nothing per repo, like the public
  // walk: a partial tree presented as complete would be a false surface,
  // so a failed level skips the repo (the caller's catch) instead.
  const entries = [];
  let level = [""];
  while (level.length && entries.length < ACCOUNT_DOC_FILE_CAP) {
    const next = [];
    // Fetch a level in small batches and stop early once the file cap is
    // hit — wide repos (minutely: 800+ files) otherwise cost a tree call
    // per directory on the level for listings nobody will read, and the
    // daemon's serialized git work makes each of those calls slow.
    for (let i = 0; i < level.length && entries.length < ACCOUNT_DOC_FILE_CAP; i += 6) {
      const datas = await Promise.all(
        level.slice(i, i + 6).map((dir) =>
          daemonAuthJson(
            `${base}/tree?ref=${encodeURIComponent(branch)}${dir ? `&path=${encodeURIComponent(dir)}` : ""}`,
            token,
          ),
        ),
      );
      for (const data of datas) {
        for (const e of Array.isArray(data?.entries) ? data.entries : []) {
          if (!e || !e.path) continue;
          if (e.type === "tree") {
            if (next.length < 32) next.push(e.path);
            continue;
          }
          if (e.type !== "blob") continue;
          entries.push({
            path: e.path,
            size: typeof e.size === "number" ? e.size : 0,
            sha: e.sha || "",
            language: publicLangOf(e.path),
          });
          if (entries.length >= ACCOUNT_DOC_FILE_CAP) break;
        }
      }
    }
    level = next;
  }
  const files = entries.map((f) => ({
    path: f.path,
    size: f.size,
    sha: f.sha,
    language: f.language,
    message: tip ? tip.subject : "",
    updatedAt: tip?.date || details.createdAt || null,
  }));
  const byPath = new Map(files.map((f) => [f.path, f]));
  const isRootReadme = (p) => !p.includes("/") && /^readme(\.md|\.markdown|\.txt)?$/i.test(p);
  const candidates = entries
    .filter((f) => (PUBLIC_TEXT_EXTS.has(publicExtOf(f.path)) || isRootReadme(f.path)) && f.size <= ACCOUNT_DOC_CONTENT_MAX_BYTES)
    .sort((a, b) => (isRootReadme(b.path) ? 1 : 0) - (isRootReadme(a.path) ? 1 : 0))
    .slice(0, ACCOUNT_DOC_CONTENT_CAP);
  let readme = "";
  await Promise.all(
    candidates.map(async (f) => {
      try {
        const data = await daemonAuthJson(`${base}/contents?path=${encodeURIComponent(f.path)}`, token);
        if (data && data.encoding === "base64" && typeof data.content === "string") {
          const buf = Buffer.from(data.content, "base64");
          if (!buf.includes(0)) {
            const text = buf.toString("utf8");
            byPath.get(f.path).content = text;
            if (isRootReadme(f.path)) readme = text;
          }
        }
      } catch {
        /* content is decoration; the listing is the fact */
      }
    }),
  );
  const languages = {};
  for (const f of entries) {
    if (!f.language) continue;
    languages[f.language] = (languages[f.language] || 0) + 1;
  }
  const language = Object.entries(languages).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  return forgeRepoRecordShape(details, {
    owner,
    name,
    branch,
    tip,
    files,
    fileCountFallback: entries.length,
    languages,
    language,
    readme,
  });
}

async function buildAccountDoc() {
  const staticDoc = JSON.parse(fs.readFileSync(path.join(PUB, "kiln-account.json"), "utf8"));
  const token = fs.readFileSync(path.join(os.homedir(), ".kiln-swarm", "api.token"), "utf8").trim();
  if (!token) return staticDoc;
  const listed = await daemonAuthJson("/git", token);
  const repoList = Array.isArray(listed) ? listed : Array.isArray(listed?.repos) ? listed.repos : [];
  // The hosted repos are the truth (ENTERPRISE-PLAN §6.4): EVERY repo the
  // daemon lists gets its record derived from the daemon, so the served
  // doc is a function of hosted state. The static snapshot no longer
  // shadows a hosted record: its records survive only for ids the forge
  // does not host (the kiln account's published drops) and as the
  // per-repo fallback when a derivation fails. The forgeBridge block
  // reports the mix — derived / fallback / static-only — never silently.
  const hosted = repoList.filter((r) => r && r.owner && r.repo);
  const truncated = hosted.length > ACCOUNT_DOC_REPO_CAP;
  const names = hosted.slice(0, ACCOUNT_DOC_REPO_CAP);
  const staticById = new Map((staticDoc.repos || []).map((r) => [r.id, r]));
  const hostedIds = new Set(names.map((r) => `${r.owner}/${r.repo}`));
  const derived = new Map();
  const fallbacks = new Set();
  let idx = 0;
  const worker = async () => {
    while (idx < names.length) {
      const { owner, repo } = names[idx++];
      const id = `${owner}/${repo}`;
      try {
        const rec = await forgeRepoRecord(owner, repo, token);
        if (rec) {
          derived.set(id, rec);
          continue;
        }
      } catch {
        /* one bad repo must not sink the doc */
      }
      if (staticById.has(id)) fallbacks.add(id);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, names.length)) }, worker));
  const derivedSorted = [...derived.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const fallbackRecs = (staticDoc.repos || []).filter((r) => fallbacks.has(r.id));
  const staticOnly = (staticDoc.repos || []).filter((r) => !hostedIds.has(r.id));
  return {
    ...staticDoc,
    repos: [...staticOnly, ...fallbackRecs, ...derivedSorted],
    forgeBridge: {
      owner: ACCOUNT_DOC_OWNER,
      reposDerived: derived.size,
      reposStaticFallback: fallbacks.size,
      reposStaticOnly: staticOnly.length,
      ...(truncated ? { truncated: true, cap: ACCOUNT_DOC_REPO_CAP } : {}),
      at: new Date().toISOString(),
    },
  };
}

let accountDocBuilding = null;

// Stale-while-revalidate: a full build walks 40 repos against a daemon that
// derives everything live from git (a few repos answer in ~20 s), so a
// build takes real time and must never sit in front of a boot fetch. The
// first answer is the static snapshot — the honest floor — and the
// background build replaces the cache when it lands; later answers are at
// most one build cycle stale, and the frontend re-fetches this doc on
// visibilitychange, so an open Studio picks the live doc up on return.
async function accountDocBody() {
  const now = Date.now();
  if (accountDocCache.body && now - accountDocCache.at < 30000) return accountDocCache.body;
  if (!accountDocBuilding) {
    accountDocBuilding = (async () => {
      try {
        const body = JSON.stringify(await buildAccountDoc());
        accountDocCache = { at: Date.now(), body };
      } catch {
        /* keep whatever we had; the static file is the floor */
      } finally {
        accountDocBuilding = null;
      }
    })();
  }
  if (accountDocCache.body) return accountDocCache.body;
  return fs.readFileSync(path.join(PUB, "kiln-account.json"), "utf8");
}

// ---------------------------------------------------------------------------
// Docker operator console (ALL of /api/kiln/docker/*)
//
// Drives the host's real docker CLI through scripts/docker-engine.mjs.
// Every route is gated on the operator token (~/.kiln-swarm/api.token),
// compared in constant time by the engine's authorizeDocker — an operator
// surface, not an account surface, and it fails closed: no token file or
// no match means no service. Build jobs are in-memory only (state plus a
// capped log ring buffer); a backend restart loses them (docs/DOCKER.md).
// ---------------------------------------------------------------------------
const DOCKER_TOKEN_PATH = path.join(os.homedir(), ".kiln-swarm", "api.token");
const dockerJobs = new Map();
const DOCKER_JOB_LOG_CAP = 500;

function dockerJobView(job) {
  return {
    ok: true,
    id: job.id,
    state: job.state,
    owner: job.owner,
    repo: job.repo,
    ref: job.ref,
    tag: job.tag,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    error: job.error,
    log: job.logLines.slice(-100),
    logTotal: job.logLines.length,
  };
}

async function runDockerBuildJob(job) {
  let ctx = null;
  try {
    ctx = await dockerEngine.resolveBuildContext(job.owner, job.repo, job.ref);
    dockerEngine.requireDockerfile(ctx.dir, job.dockerfile || undefined);
    job.state = "building";
    await dockerEngine.buildImage({
      contextDir: ctx.dir,
      tag: job.tag,
      dockerfile: job.dockerfile || undefined,
      onLine: (line) => {
        job.logLines.push(line);
        if (job.logLines.length > DOCKER_JOB_LOG_CAP) {
          job.logLines.splice(0, job.logLines.length - DOCKER_JOB_LOG_CAP);
        }
      },
    });
    job.state = "done";
  } catch (e) {
    job.state = "failed";
    job.error = e instanceof Error ? e.message : "build failed";
  } finally {
    job.finishedAt = new Date().toISOString();
    if (ctx) {
      try {
        ctx.cleanup();
      } catch {
        /* temp-dir cleanup is best-effort */
      }
    }
  }
}

const server = http.createServer(async (req, res) => {
  const u = url.parse(req.url, true);
  let pathname = decodeURIComponent(u.pathname || "/");

  if (req.method === "OPTIONS") {
    send(
      res,
      204,
      {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
        "access-control-allow-headers": "content-type,accept,authorization",
      },
      "",
    );
    return;
  }

  // KILN Pages proxy: /papers/<repo>/... -> daemon
  // http://127.0.0.1:18787/pages/auro/<repo>/... — the paper sites
  // designated in the forge (owner is fixed to auro, the papers owner).
  // GET/HEAD only; status, content type and body pass through.
  if (pathname.startsWith("/papers/")) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      send(res, 405, { "content-type": "text/plain; charset=utf-8" }, "method not allowed");
      return;
    }
    const rest = pathname.slice("/papers/".length);
    const slash = rest.indexOf("/");
    const repo = slash === -1 ? rest : rest.slice(0, slash);
    const remainder = slash === -1 ? "/" : rest.slice(slash);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(repo)) {
      send(res, 404, { "content-type": "text/plain; charset=utf-8" }, "not found");
      return;
    }
    const target = `/pages/auro/${encodeURIComponent(repo)}${remainder}${u.search || ""}`;
    const headers = {};
    if (req.headers.accept) headers.accept = req.headers.accept;
    const upstream = http.request(
      { host: "127.0.0.1", port: 18787, path: target, method: req.method, headers },
      (up) => {
        const parts = [];
        up.on("data", (d) => parts.push(d));
        up.on("end", () => {
          const out = { "cache-control": "no-store" };
          if (up.headers["content-type"]) out["content-type"] = up.headers["content-type"];
          if (up.headers["content-length"]) out["content-length"] = up.headers["content-length"];
          send(res, up.statusCode || 502, out, Buffer.concat(parts));
        });
      },
    );
    upstream.on("error", (e) => {
      send(
        res,
        502,
        { "content-type": "application/json; charset=utf-8" },
        JSON.stringify({ ok: false, error: `pages daemon unreachable: ${e.message}` }),
      );
    });
    upstream.end();
    return;
  }

  // KILN Blog: /blog and /blog/<slug>/... -> the blog's KILN Pages site
  // (repo auro/kiln-blog, designated path "site") on the daemon. An alias,
  // not a copy: the daemon serves the site rendered from the blog's post
  // records; this route adds the /blog address and the view counter.
  // /blog/views.json answers the counts. A view is one load of a post
  // page by a browser — bot, crawler, link-preview and non-browser user
  // agents are never counted. GET/HEAD only.
  if (pathname === "/blog" || pathname.startsWith("/blog/")) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      send(res, 405, { "content-type": "text/plain; charset=utf-8" }, "method not allowed");
      return;
    }
    if (pathname === "/blog/views.json") {
      send(
        res,
        200,
        { "content-type": "application/json", "cache-control": "no-store" },
        JSON.stringify(blogViews),
      );
      return;
    }
    const rest = pathname === "/blog" ? "/" : pathname.slice("/blog".length);
    const target = `/pages/auro/kiln-blog${rest}${u.search || ""}`;
    const headers = {};
    if (req.headers.accept) headers.accept = req.headers.accept;
    const upstream = http.request(
      { host: "127.0.0.1", port: 18787, path: target, method: req.method, headers },
      (up) => {
        const parts = [];
        up.on("data", (d) => parts.push(d));
        up.on("end", () => {
          if ((up.statusCode || 0) === 200 && req.method === "GET") {
            const seg = rest.replace(/^\/+|\/+$/g, "");
            if (BLOG_SLUGS.has(seg) && !BLOG_BOT_UA.test(req.headers["user-agent"] || "")) {
              blogCountView(seg);
            }
          }
          const out = { "cache-control": "no-store" };
          if (up.headers["content-type"]) out["content-type"] = up.headers["content-type"];
          if (up.headers["content-length"]) out["content-length"] = up.headers["content-length"];
          if (up.headers.location) out.location = up.headers.location;
          send(res, up.statusCode || 502, out, Buffer.concat(parts));
        });
      },
    );
    upstream.on("error", (e) => {
      send(
        res,
        502,
        { "content-type": "application/json; charset=utf-8" },
        JSON.stringify({ ok: false, error: `pages daemon unreachable: ${e.message}` }),
      );
    });
    upstream.end();
    return;
  }

  // General KILN Pages proxy (G17): /pages/<owner>/<repo>/... -> daemon
  // http://127.0.0.1:18787/pages/<owner>/<repo>/... — any pages-designated
  // repo, any owner (the /papers route above stays as the auro paper
  // shortcut). The daemon enforces the visibility law itself: public ->
  // anonymous 200; private -> anon 401 / non-owner 403; not designated ->
  // 404. Status, content type and body pass through faithfully; no
  // credential is injected here. GET/HEAD only.
  if (pathname.startsWith("/pages/")) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      send(res, 405, { "content-type": "text/plain; charset=utf-8" }, "method not allowed");
      return;
    }
    const rest = pathname.slice("/pages/".length);
    const parts = rest.split("/");
    const segOk = (x) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(x);
    if (parts.length < 2 || !segOk(parts[0]) || !segOk(parts[1])) {
      send(res, 404, { "content-type": "text/plain; charset=utf-8" }, "not found");
      return;
    }
    const target = `${pathname}${u.search || ""}`;
    const headers = {};
    if (req.headers.accept) headers.accept = req.headers.accept;
    if (req.headers.authorization) headers.authorization = req.headers.authorization;
    if (req.headers.cookie) headers.cookie = req.headers.cookie;
    const upstream = http.request(
      { host: "127.0.0.1", port: 18787, path: target, method: req.method, headers },
      (up) => {
        const chunks = [];
        up.on("data", (d) => chunks.push(d));
        up.on("end", () => {
          const out = { "cache-control": "no-store" };
          if (up.headers["content-type"]) out["content-type"] = up.headers["content-type"];
          if (up.headers["content-length"]) out["content-length"] = up.headers["content-length"];
          if (up.headers.location) out.location = up.headers.location;
          send(res, up.statusCode || 502, out, Buffer.concat(chunks));
        });
      },
    );
    upstream.on("error", (e) => {
      send(
        res,
        502,
        { "content-type": "application/json; charset=utf-8" },
        JSON.stringify({ ok: false, error: `pages daemon unreachable: ${e.message}` }),
      );
    });
    upstream.end();
    return;
  }

  // Paper-ID resolver proxy: /doi/<owner>/<slug>[/v/<n>] -> daemon
  // http://127.0.0.1:18787/doi/<owner>/<slug>[/v/<n>] — the path passes
  // through unchanged (unlike /papers, which maps onto /pages/auro/<repo>).
  // The daemon answers 302 to the paper's Pages URL, so the Location
  // header passes through alongside status, content type and body.
  // GET/HEAD only.
  if (pathname.startsWith("/doi/")) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      send(res, 405, { "content-type": "text/plain; charset=utf-8" }, "method not allowed");
      return;
    }
    const segments = pathname.slice("/doi/".length).split("/");
    const segOk = (s) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(s);
    const shapeOk =
      (segments.length === 2 && segOk(segments[0]) && segOk(segments[1])) ||
      (segments.length === 4 &&
        segOk(segments[0]) &&
        segOk(segments[1]) &&
        segments[2] === "v" &&
        /^\d+$/.test(segments[3]));
    if (!shapeOk) {
      send(res, 404, { "content-type": "text/plain; charset=utf-8" }, "not found");
      return;
    }
    const target = `${pathname}${u.search || ""}`;
    const headers = {};
    if (req.headers.accept) headers.accept = req.headers.accept;
    const upstream = http.request(
      { host: "127.0.0.1", port: 18787, path: target, method: req.method, headers },
      (up) => {
        const parts = [];
        up.on("data", (d) => parts.push(d));
        up.on("end", () => {
          const out = { "cache-control": "no-store" };
          if (up.headers["content-type"]) out["content-type"] = up.headers["content-type"];
          if (up.headers["content-length"]) out["content-length"] = up.headers["content-length"];
          if (up.headers.location) out.location = up.headers.location;
          send(res, up.statusCode || 502, out, Buffer.concat(parts));
        });
      },
    );
    upstream.on("error", (e) => {
      send(
        res,
        502,
        { "content-type": "application/json; charset=utf-8" },
        JSON.stringify({ ok: false, error: `doi daemon unreachable: ${e.message}` }),
      );
    });
    upstream.end();
    return;
  }

  // Forge API proxy: /api/forge/X -> daemon http://127.0.0.1:18787/X
  // The caller's Authorization header is forwarded verbatim; no token is
  // injected server-side — the daemon enforces accounts-only itself (401
  // without a credential). Status, content type and body pass through.
  if (pathname.startsWith("/api/forge/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const target = pathname.slice("/api/forge".length) + (u.search || "");
    const headers = {};
    if (req.headers.authorization) headers.authorization = req.headers.authorization;
    if (req.headers["content-type"]) headers["content-type"] = req.headers["content-type"];
    if (body.length) headers["content-length"] = body.length;
    const upstream = http.request(
      { host: "127.0.0.1", port: 18787, path: target, method: req.method, headers },
      (up) => {
        const parts = [];
        up.on("data", (d) => parts.push(d));
        up.on("end", () => {
          const out = { "cache-control": "no-store" };
          if (up.headers["content-type"]) out["content-type"] = up.headers["content-type"];
          if (up.headers["content-disposition"]) out["content-disposition"] = up.headers["content-disposition"];
          send(res, up.statusCode || 502, out, Buffer.concat(parts));
        });
      },
    );
    upstream.on("error", (e) => {
      send(
        res,
        502,
        { "content-type": "application/json; charset=utf-8" },
        JSON.stringify({ ok: false, error: `forge daemon unreachable: ${e.message}` }),
      );
    });
    if (body.length) upstream.write(body);
    upstream.end();
    return;
  }

  // Original createServerFn client passes this JSON to next(). next(null) throws.
  // `{result:null}` makes sessionUser null without crashing beforeLoad.
  if (pathname.startsWith("/_serverFn/")) {
    send(
      res,
      200,
      {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
      },
      JSON.stringify({ result: null }),
    );
    return;
  }

  // Forge activity mirror — answered here, before the agent-turn API, so the
  // handler stays self-contained. Always 200; failures answer an empty list.
  if (pathname === "/api/kiln/forge-activity" && req.method === "GET") {
    send(
      res,
      200,
      {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
      },
      await forgeActivityBody(),
    );
    return;
  }

  // Public account surface — answered here for the same reason. Reads the
  // daemon anonymously (see the section above); always 200, and an invalid
  // or unknown handle answers exactly like an account with no public repos.
  const publicReposMatch = pathname.match(/^\/api\/kiln\/public\/accounts\/([^/]+)\/repos$/);
  const publicCommitsMatch = pathname.match(/^\/api\/kiln\/public\/accounts\/([^/]+)\/repos\/([^/]+)\/commits$/);
  const publicContentMatch = pathname.match(/^\/api\/kiln\/public\/accounts\/([^/]+)\/repos\/([^/]+)\/content$/);
  const publicRepoMatch = pathname.match(/^\/api\/kiln\/public\/accounts\/([^/]+)\/repos\/([^/]+)$/);
  if (req.method === "GET" && (publicReposMatch || publicCommitsMatch || publicContentMatch || publicRepoMatch)) {
    const owner = String((publicReposMatch || publicCommitsMatch || publicContentMatch || publicRepoMatch)[1]).toLowerCase();
    const ownerOk = /^[a-z0-9][a-z0-9-]{0,38}$/.test(owner);
    const repoNameOk = (r) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(r);
    let body;
    let cacheControl = "no-store";
    if (publicCommitsMatch) {
      const repo = String(publicCommitsMatch[2]);
      body =
        ownerOk && repoNameOk(repo)
          ? await publicCommitsBody(owner, repo)
          : JSON.stringify({ ok: true, owner, repo, commits: [] });
    } else if (publicContentMatch) {
      // One file's body, on open. Same no-store rule as the repo read
      // below: the zone's cache TTL would rewrite a max-age into hours
      // of staleness, and freshness already lives in the origin's SWR
      // cache, which answers warm in single-digit milliseconds.
      const repo = String(publicContentMatch[2]);
      const filePath = typeof u.query?.path === "string" ? u.query.path : "";
      body =
        ownerOk && repoNameOk(repo) && publicContentPathOk(filePath)
          ? await publicContentBody(owner, repo, filePath)
          : JSON.stringify({ ok: true, owner, repo, path: filePath, content: null });
    } else if (publicRepoMatch) {
      // The repo-page path: one repo, its record, nothing else. The
      // response stays no-store on purpose: this zone's Browser Cache
      // TTL rewrites an origin max-age to 14400 on the way out and the
      // edge then HITs the body, which would serve a repo tree that is
      // hours stale after a push (measured live when a public max-age
      // was tried here). Freshness lives in the origin's SWR cache
      // above, which answers in single-digit milliseconds — the HTTP
      // cache layer adds staleness, not speed, on this path.
      const repo = String(publicRepoMatch[2]);
      body =
        ownerOk && repoNameOk(repo)
          ? await publicRepoBody(owner, repo)
          : JSON.stringify({ ok: true, owner, repo: null });
    } else {
      body = ownerOk ? await publicAccountBody(owner) : JSON.stringify({ ok: true, owner, repos: [] });
      // ?summary=1 — list surfaces ask for the light shape (see
      // summarizePublicRepo); the default stays the full record set.
      if (String(u.query?.summary || "") === "1") body = summarizePublicBody(body);
    }
    send(
      res,
      200,
      {
        "content-type": "application/json; charset=utf-8",
        "cache-control": cacheControl,
        "access-control-allow-origin": "*",
      },
      body,
    );
    return;
  }

  // Public search — same anonymous-only universe as the account surface.
  if (pathname === "/api/kiln/public/search" && req.method === "GET") {
    const q = String(u.query?.q || "").trim().toLowerCase();
    send(
      res,
      200,
      {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
      },
      await publicSearchBody(q),
    );
    return;
  }

  // Live forge account doc — the static snapshot plus the forge's real
  // repos (built above). Any failure serves the static file unchanged.
  if (pathname === "/kiln-account.json" && req.method === "GET") {
    try {
      send(
        res,
        200,
        {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "access-control-allow-origin": "*",
        },
        await accountDocBody(),
      );
    } catch {
      sendFile(res, path.join(PUB, "kiln-account.json"), req);
    }
    return;
  }

  // Docker operator console — answered here, BEFORE the generic /api/kiln
  // API block below, so the agent-turn engine never sees these paths.
  // Every route first passes the operator-token gate; failure is a 401.
  if (pathname === "/api/kiln/docker" || pathname.startsWith("/api/kiln/docker/")) {
    const jsonHeaders = {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    };
    const sendJson = (code, obj) => send(res, code, jsonHeaders, JSON.stringify(obj));
    const readJsonBody = async () => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      try {
        return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        return {};
      }
    };
    if (!dockerEngine.authorizeDocker(req.headers.authorization || "", DOCKER_TOKEN_PATH)) {
      sendJson(401, { ok: false, error: "docker console requires the operator token" });
      return;
    }
    try {
      const rest = pathname.slice("/api/kiln/docker/".length);
      if (req.method === "GET" && rest === "status") {
        const probe = await dockerEngine.probe();
        let images = null;
        let containers = null;
        if (probe.available) {
          try {
            images = (await dockerEngine.listImages()).length;
          } catch {
            images = null;
          }
          try {
            containers = (await dockerEngine.listContainers(true)).length;
          } catch {
            containers = null;
          }
        }
        sendJson(200, { ok: true, engine: probe, counts: { images, containers } });
        return;
      }
      if (req.method === "GET" && rest === "images") {
        sendJson(200, { ok: true, images: await dockerEngine.listImages() });
        return;
      }
      if (req.method === "GET" && rest === "containers") {
        sendJson(200, { ok: true, containers: await dockerEngine.listContainers(true) });
        return;
      }
      const logsMatch = rest.match(/^containers\/([^/]+)\/logs$/);
      if (req.method === "GET" && logsMatch) {
        const out = await dockerEngine.containerLogs(logsMatch[1], Number(u.query?.tail) || 200);
        sendJson(200, { ok: true, ...out });
        return;
      }
      const jobMatch = rest.match(/^jobs\/([^/]+)$/);
      if (req.method === "GET" && jobMatch) {
        const job = dockerJobs.get(jobMatch[1]);
        if (!job) {
          sendJson(404, { ok: false, error: "no such build job (jobs are in-memory and lost on restart)" });
          return;
        }
        sendJson(200, dockerJobView(job));
        return;
      }
      if (req.method === "POST" && rest === "build") {
        const body = await readJsonBody();
        const owner = dockerEngine.validateOwner(String(body.owner || "").toLowerCase());
        const repo = dockerEngine.validateRepo(String(body.repo || ""));
        const ref = dockerEngine.validateRef(body.ref);
        const tag = body.tag
          ? dockerEngine.validateImageRef(String(body.tag))
          : dockerEngine.validateImageRef(`kiln/${repo.toLowerCase()}:latest`);
        const job = {
          id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          state: "queued",
          owner,
          repo,
          ref,
          tag,
          dockerfile: body.dockerfile ? dockerEngine.validateDockerfileRel(String(body.dockerfile)) : null,
          logLines: [],
          startedAt: new Date().toISOString(),
          finishedAt: null,
          error: null,
        };
        dockerJobs.set(job.id, job);
        void runDockerBuildJob(job);
        sendJson(202, { ok: true, jobId: job.id });
        return;
      }
      if (req.method === "POST" && rest === "run") {
        const body = await readJsonBody();
        const out = await dockerEngine.runContainer({
          image: String(body.image || ""),
          name: body.name ? String(body.name) : undefined,
          ports: Array.isArray(body.ports) ? body.ports.map(String) : undefined,
          env: body.env && typeof body.env === "object" && !Array.isArray(body.env) ? body.env : undefined,
          memoryMb: body.memoryMb,
          cpus: body.cpus,
          network: body.network ? String(body.network) : undefined,
          cmd: Array.isArray(body.cmd) ? body.cmd.map(String) : undefined,
          entrypoint: body.entrypoint ? String(body.entrypoint) : undefined,
        });
        sendJson(200, { ok: true, container: out });
        return;
      }
      const actionMatch = rest.match(/^containers\/([^/]+)\/(start|stop|restart)$/);
      if (req.method === "POST" && actionMatch) {
        const fn = {
          start: dockerEngine.startContainer,
          stop: dockerEngine.stopContainer,
          restart: dockerEngine.restartContainer,
        }[actionMatch[2]];
        const out = await fn(actionMatch[1]);
        sendJson(200, { ok: true, ...out });
        return;
      }
      const containerMatch = rest.match(/^containers\/([^/]+)$/);
      if (req.method === "GET" && containerMatch) {
        sendJson(200, { ok: true, container: await dockerEngine.inspectContainer(containerMatch[1]) });
        return;
      }
      if (req.method === "DELETE" && containerMatch) {
        const force = u.query?.force === "1" || u.query?.force === "true";
        const out = await dockerEngine.removeContainer(containerMatch[1], { force });
        sendJson(200, { ok: true, ...out });
        return;
      }
      sendJson(404, { ok: false, error: "unknown docker route" });
      return;
    } catch (e) {
      const code = e instanceof dockerEngine.DockerError ? e.code : undefined;
      const status =
        code === "DOCKER_UNAVAILABLE"
          ? 503
          : code && code.startsWith("BAD_")
            ? 400
            : code === "NO_DOCKERFILE" || code === "REPO_NOT_FOUND" || code === "DOCKER_NOT_FOUND"
              ? 404
              : 500;
      sendJson(status, {
        ok: false,
        error: e instanceof Error ? e.message : "docker error",
        ...(code ? { code } : {}),
      });
      return;
    }
  }

  if (pathname.startsWith("/api/kiln") || pathname === "/api/mcp") {
    try {
      const chunks = [];
      if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") {
        for await (const c of req) chunks.push(c);
      }
      const bodyText = Buffer.concat(chunks).toString("utf8");
      let parsed = {};
      try {
        parsed = JSON.parse(bodyText || "{}");
      } catch {
        parsed = {};
      }
      if (pathname === "/api/mcp" || pathname === "/api/kiln/mcp") {
        const mcp = await handleStudioMcp({
          method: req.method,
          bodyText,
          authorization: req.headers.authorization || "",
          accept: String(req.headers.accept || ""),
          query: u.query || {},
          origin: originOf(req),
          ip: String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim(),
        });
        if (mcp) {
          send(res, mcp.status, mcp.headers || {}, mcp.body ?? "");
          return;
        }
      }
      const wantsStream =
        pathname === "/api/kiln/agent-turn" &&
        (parsed.stream === true || String(req.headers.accept || "").includes("text/event-stream"));
      const wantsBaseStream = pathname === "/api/kiln/base/realtime";
      if (wantsBaseStream) {
        const repoId = String(u.query?.repo || parsed.repo || parsed.repoId || "");
        const tok = bearerFrom({ authorization: req.headers.authorization || "", token: u.query?.token || parsed.token });
        const acc = sessionAccount(tok);
        const viewer = acc?.handle || null;
        if (repoId && !canSeeBase(viewer, repoId)) {
          send(res, 404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, JSON.stringify({ ok: false, error: "unknown base" }));
          return;
        }
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
          "access-control-allow-origin": "*",
          connection: "keep-alive",
        });
        const snap = repoId ? readWal(repoId, viewer, { limit: 24 }) : { events: [] };
        try {
          res.write(`data: ${JSON.stringify({ ok: true, hello: true, repoId: repoId || null, events: snap.events || [] })}\n\n`);
        } catch {
          /* closed */
        }
        const push = (kind) => (ev) => {
          if (repoId && ev.repoId !== repoId) return;
          if (ev.repoId && !canSeeBase(viewer, ev.repoId)) return;
          try {
            res.write(`data: ${JSON.stringify({ kind, ...ev })}\n\n`);
          } catch {
            /* closed */
          }
        };
        const onWal = push("wal");
        const onPresence = push("presence");
        const onBroadcast = push("broadcast");
        const onHook = push("hook");
        baseBus.on("wal", onWal);
        baseBus.on("presence", onPresence);
        baseBus.on("broadcast", onBroadcast);
        baseBus.on("hook", onHook);
        const hb = setInterval(() => {
          try {
            res.write(": hb\n\n");
          } catch {
            /* closed */
          }
        }, 15000);
        const stop = () => {
          clearInterval(hb);
          baseBus.off("wal", onWal);
          baseBus.off("presence", onPresence);
          baseBus.off("broadcast", onBroadcast);
          baseBus.off("hook", onHook);
        };
        req.on("close", stop);
        req.on("aborted", stop);
        return;
      }
      if (wantsStream) {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
          "access-control-allow-origin": "*",
          connection: "keep-alive",
        });
        await runAgentTurnStream(parsed, (ev) => {
          try {
            res.write(`data: ${JSON.stringify(ev)}\n\n`);
          } catch {
            /* closed */
          }
        });
        res.end();
        return;
      }
      const result = await handleKilnApi(pathname, {
        method: req.method,
        bodyText,
        query: u.query || {},
        authorization: req.headers.authorization || "",
        auth: req.headers.authorization || "",
        ip: String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim(),
        userAgent: String(req.headers["user-agent"] || "").slice(0, 180),
        origin: originOf(req),
      });
      if (result) {
        send(res, result.status, result.headers, result.body);
        return;
      }
      if (pathname === "/api/kiln/domain" || pathname.startsWith("/api/kiln/domain/")) {
        const domain = await handleDomain(pathname, {
          method: req.method,
          bodyText,
          query: u.query || {},
          authorization: req.headers.authorization || "",
          origin: originOf(req),
          host: String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim(),
        });
        if (domain) {
          send(res, domain.status, domain.headers, domain.body);
          return;
        }
      }
      if (pathname === "/api/kiln/loop" || pathname.startsWith("/api/kiln/loop/")) {
        const loop = await handleLoop(pathname, {
          method: req.method,
          bodyText,
          query: u.query || {},
          authorization: req.headers.authorization || "",
          ip: String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim(),
          origin: originOf(req),
        });
        if (loop) {
          send(res, loop.status, loop.headers, loop.body);
          return;
        }
      }
    } catch (e) {
      send(
        res,
        500,
        { "content-type": "application/json; charset=utf-8" },
        JSON.stringify({ ok: false, error: e instanceof Error ? e.message : "kiln api error" }),
      );
      return;
    }
  }

  if (pathname.startsWith("/api/github")) {
    try {
      const q = new URLSearchParams(u.search || "");
      if ((req.method === "POST" || req.method === "PUT") && !q.get("q") && !q.get("owner")) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          if (body.query || body.q) q.set("q", body.query || body.q);
          if (body.owner) q.set("owner", body.owner);
          if (body.repo) q.set("repo", body.repo);
          if (body.data?.query) q.set("q", body.data.query);
          if (body.data?.owner) q.set("owner", body.data.owner);
          if (body.data?.repo) q.set("repo", body.data.repo);
        } catch {
          /* ignore */
        }
      }
      const result = await handleGithubRequest(pathname, q);
      if (result) {
        send(res, result.status, result.headers, result.body);
        return;
      }
    } catch (e) {
      send(
        res,
        500,
        { "content-type": "application/json; charset=utf-8" },
        JSON.stringify({ ok: false, error: e instanceof Error ? e.message : "engine error", items: [], files: [] }),
      );
      return;
    }
  }

  if (pathname.startsWith("/u/")) {
    const handle = decodeURIComponent(pathname.slice(3)).replace(/\/+$/, "").split("/")[0];
    const origin = originOf(req);
    const html = profilePageHtml(handle, origin);
    if (!html || !loadAccount(handle)) {
      send(res, 404, { "content-type": "text/plain; charset=utf-8" }, "unknown account");
      return;
    }
    send(res, 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }, html);
    return;
  }

  if (pathname.startsWith("/p/")) {
    const handle = decodeURIComponent(pathname.slice(3)).replace(/\/+$/, "").split("/")[0];
    const pass = getPassport(handle);
    if (!pass) {
      send(res, 404, { "content-type": "text/plain; charset=utf-8" }, "unknown passport");
      return;
    }
    const origin = originOf(req);
    send(res, 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }, passportPageHtml(pass, origin));
    return;
  }

  if (pathname.startsWith("/b/")) {
    const token = decodeURIComponent(pathname.slice(3)).replace(/\/+$/, "").split("/")[0];
    const b = getBadge(token);
    if (!b) {
      send(res, 404, { "content-type": "text/plain; charset=utf-8" }, "unknown badge");
      return;
    }
    const origin = originOf(req);
    send(res, 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }, badgePageHtml(b, origin));
    return;
  }

  if (pathname === "/base" || pathname.startsWith("/base/")) {
    const rest = pathname.slice("/base".length).replace(/^\/+/, "").replace(/\/+$/, "");
    const repoId = rest || "";
    const origin = originOf(req);
    const tok = bearerFrom({
      authorization: req.headers.authorization || "",
      token: u.query?.token,
    });
    const acc = sessionAccount(tok);
    const html = basePageHtml(repoId, origin, acc?.handle || null);
    send(res, 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }, html);
    return;
  }

  if (pathname === "/llms.txt" || pathname === "/.well-known/llms.txt") {
    const origin = originOf(req);
    const tok = bearerFrom({ authorization: req.headers.authorization || "", token: u.query?.token });
    const acc = sessionAccount(tok);
    send(
      res,
      200,
      {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
      },
      llmsText(origin, acc?.handle || null),
    );
    return;
  }

  if (pathname === "/.well-known/kiln.json" || pathname === "/.well-known/mcp.json") {
    send(
      res,
      200,
      {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
      },
      JSON.stringify(wellKnownKiln(originOf(req))),
    );
    return;
  }

  if (pathname === "/.well-known/agent.json") {
    send(
      res,
      200,
      {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
      },
      JSON.stringify(wellKnownAgent(originOf(req))),
    );
    return;
  }

  if (pathname === "/ingest" || pathname.startsWith("/ingest/")) {
    const rest = pathname.slice("/ingest".length).replace(/^\/+/, "").replace(/\/+$/, "");
    const origin = originOf(req);
    const tok = bearerFrom({ authorization: req.headers.authorization || "", token: u.query?.token });
    const acc = sessionAccount(tok);
    const viewer = acc?.handle || null;
    let card;
    if (!rest) card = originIngest(origin, viewer);
    else if (!rest.includes("/")) card = seatIngest(rest, origin, viewer);
    else card = repoIngest(rest, origin, viewer);
    if (!card || card.ok === false) {
      send(res, 404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, JSON.stringify(card || { ok: false, error: "unknown ingest" }));
      return;
    }
    const accept = String(req.headers.accept || "");
    const wantsJson = accept.includes("application/json") || String(u.query?.format || "") === "json";
    if (wantsJson) {
      send(
        res,
        200,
        {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "access-control-allow-origin": "*",
        },
        JSON.stringify(card),
      );
      return;
    }
    send(res, 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" }, ingestPageHtml(card, origin));
    return;
  }

  if (pathname === "/live" || pathname.startsWith("/live/")) {
    try {
      const live = await serveLive({
        method: req.method,
        pathname,
        query: u.query || {},
        authorization: req.headers.authorization || "",
        origin: originOf(req),
      });
      if (live) {
        send(res, live.status, live.headers, live.body);
        return;
      }
    } catch (e) {
      send(
        res,
        500,
        { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
        e instanceof Error ? e.message : "live failed",
      );
      return;
    }
  }

  if (pathname === "/") pathname = "/index.html";
  if (pathname === "/marketing" || pathname === "/marketing/") pathname = "/marketing/index.html";
  if (pathname === "/developers" || pathname === "/developers/") pathname = "/developers/index.html";
  if (pathname === "/freeze" || pathname === "/freeze/") pathname = "/freeze/index.html";
  const rel = pathname.replace(/^\/+/, "");
  const file = path.join(PUB, rel);
  if (file.startsWith(PUB) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    sendFile(res, file, req);
    return;
  }
  if (pathname.startsWith("/assets/")) {
    send(res, 404, { "content-type": "text/plain" }, "not found");
    return;
  }
  sendFile(res, path.join(PUB, "index.html"), req);
});

server.requestTimeout = 120000;
server.headersTimeout = 66000;
server.keepAliveTimeout = 65000;
server.timeout = 120000;
server.listen(PORT, "0.0.0.0", () => {
  console.log("original kiln on :" + PORT);
  // Warm the forge account doc in the background so the first Studio boot
  // usually answers with the live doc already built.
  accountDocBody().catch(() => {});
  // Warm the public account cache for the discovery seed accounts (the
  // /repos hub's seeds) in the background too: a cold public compute
  // takes tens of seconds against the daemon, and the first signed-out
  // visitor after a restart should meet the SWR cache, not the compute.
  // Failures warm nothing — the cache only ever holds real answers.
  for (const owner of ["auro", "itsnotailabs"]) {
    refreshPublicAccount(owner).catch(() => {});
  }
});
process.on("uncaughtException", (e) => console.error("kiln serve", e instanceof Error ? e.message : e));
process.on("unhandledRejection", (e) => console.error("kiln serve", e instanceof Error ? e.message : e));
