/**
 * Kiln kit. Memory is automatic. Sit, list, and write are here when the agent needs them.
 * Import from the kiln. Do not copy it onto another machine.
 *
 *   import { kilnKit } from "https://your-kiln/sdk/kiln-kit.mjs"
 *   const kit = kilnKit({ origin: "https://your-kiln", token })
 *   const { output } = await kit.run(async ({ prompt }) => model(prompt), userText)
 */
import { kilnMemory } from "./kiln-memory.mjs";

export function kilnKit({ origin, token, repo = "", agent = "" } = {}) {
  const root = String(origin || "").replace(/\/$/, "");
  const memory = kilnMemory({ origin: root, token, repo, agent });

  async function act(action, body = {}) {
    const res = await fetch(root + "/api/kiln/loop", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action,
        token,
        repoId: repo || undefined,
        repo: repo || undefined,
        ...body,
      }),
    });
    let doc = {};
    try {
      doc = await res.json();
    } catch {
      doc = {};
    }
    if (!res.ok || doc.ok === false) {
      const err = new Error(doc.error || `kit ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return doc;
  }

  return {
    memory,
    load: (input) => memory.load(input),
    keep: (input, output) => memory.keep(input, output),
    run: (fn, input) => memory.run(fn, input),
    sit: () => act("sit"),
    repos: () => act("repos"),
    tree: () => act("tree"),
    write: async (path, content, message) => {
      const out = await act("write", { path, content, message: message || "" });
      const line = String(content || "").replace(/\s+/g, " ").trim().slice(0, 240);
      if (line) await memory.keep(`Wrote ${path}`, line);
      return out;
    },
  };
}
