/**
 * Kiln memory for an agent.
 * It uses the computer's own memory. The agent does not call remember or recall.
 *
 *   import { kilnMemory } from "./kiln-memory.mjs"
 *   const memory = kilnMemory({ origin, token, repo: "ada/home" })
 *   const { output } = await memory.run(async ({ prompt }) => model(prompt), "Keep the ledger pull-based")
 *
 * Download: /sdk/kiln-memory.mjs
 */

export function kilnMemory({ origin, token, repo = "", agent = "" } = {}) {
  const root = String(origin || "").replace(/\/$/, "");
  if (!root) throw new Error("kiln memory needs an origin");
  if (!token) throw new Error("kiln memory needs the seat token");

  async function post(path, body) {
    const res = await fetch(root + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ token, repoId: repo || undefined, repo: repo || undefined, agentId: agent || undefined, ...body }),
    });
    let doc = {};
    try {
      doc = await res.json();
    } catch {
      doc = {};
    }
    if (!res.ok || doc.ok === false) {
      const err = new Error(doc.error || `memory ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return doc;
  }

  function brief(doc) {
    const lines = [];
    if (doc.working && doc.working.text) lines.push(`Working: ${doc.working.text}`);
    for (const hit of doc.hits || []) {
      if (!hit || !hit.text) continue;
      if (doc.working && hit.text === doc.working.text) continue;
      lines.push(`- ${hit.kind || "note"} · ${hit.text}`);
    }
    return lines.join("\n");
  }

  async function load(input) {
    const doc = await post("/api/kiln/loop", {
      action: "recall",
      q: String(input || "").slice(0, 400),
      limit: 6,
    });
    return brief(doc);
  }

  async function keep(input, output) {
    const asked = String(input || "").replace(/\s+/g, " ").trim().slice(0, 240);
    const said = String(output || "").replace(/\s+/g, " ").trim().slice(0, 400);
    if (asked) await post("/api/kiln/computer/remember", { kind: "working", text: asked });
    if (said) await post("/api/kiln/computer/remember", { kind: "episodic", text: said });
    return { ok: true };
  }

  async function run(fn, input) {
    const known = await load(input).catch(() => "");
    const text = input == null ? "" : String(input);
    const prompt = known ? `${known}\n\n${text}` : text;
    const output = await fn({ memory: known, input: text, prompt });
    await keep(text, output);
    return { output, memory: known };
  }

  return { load, keep, run };
}
