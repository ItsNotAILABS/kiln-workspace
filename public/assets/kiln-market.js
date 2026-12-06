/**
 * The shelf. A price is a KILN note. Not a bank, not a card, not USDC.
 * Anyone can read it. A seat claims an opening note, lists a file, or buys one.
 */

function token() {
  try {
    return sessionStorage.getItem("kiln-session") || "";
  } catch {
    return "";
  }
}

async function loop(body) {
  const res = await fetch("/api/kiln/loop", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: token() ? `Bearer ${token()}` : "" },
    body: JSON.stringify({ token: token(), ...body }),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = { ok: false, error: "the shelf did not answer" };
  }
  if (!res.ok || data.ok === false) throw new Error(data.error || "the shelf refused");
  return data;
}

function esc(s) {
  const amp = "&" + "amp;";
  const lt = "&" + "lt;";
  const gt = "&" + "gt;";
  const quot = "&" + "quot;";
  return String(s ?? "")
    .replace(/&/g, amp)
    .replace(/</g, lt)
    .replace(/>/g, gt)
    .replace(/"/g, quot);
}

function onShelf() {
  const path = location.pathname.replace(/\/+$/, "") || "/";
  return path === "/marketplace";
}

function cssText() {
  return `
#kiln-shelf{position:relative;z-index:1;margin-top:28px;padding-top:8px;color:#fafafa;font:400 16px/1.45 IBM Plex Sans,system-ui,sans-serif}
#kiln-shelf[hidden]{display:none !important}
#kiln-shelf .k-wrap{max-width:720px;margin:0 auto;padding:calc(16px + env(safe-area-inset-top)) 16px 32px}
#kiln-shelf h1{margin:0;font:600 28px/1.2 Newsreader,serif}
#kiln-shelf h2{margin:0 0 8px;font:600 18px/1.2 Newsreader,serif}
#kiln-shelf details{margin-top:12px}
#kiln-shelf .k-not{color:#a1a1aa;margin:8px 0 16px}
#kiln-shelf .k-till,#kiln-shelf .k-card{border:1px solid #27272a;border-radius:14px;padding:14px;margin:0 0 12px;background:#111113}
#kiln-shelf input,#kiln-shelf textarea{width:100%;box-sizing:border-box;font:inherit;font-size:16px;color:#fafafa;background:#18181b;border:1px solid #3f3f46;border-radius:10px;padding:12px}
#kiln-shelf textarea{min-height:72px;resize:vertical}
#kiln-shelf label{display:block;margin:12px 0 6px;color:#a1a1aa;font-size:13px}
#kiln-shelf button{appearance:none;min-height:44px;padding:0 14px;border-radius:10px;border:1px solid #3f3f46;background:#fafafa;color:#09090b;font:inherit;cursor:pointer}
#kiln-shelf .k-ghost{background:transparent;color:#fafafa}
#kiln-shelf .k-row{display:flex;gap:8px;align-items:center;justify-content:space-between}
#kiln-shelf .k-row input{flex:1}
#kiln-shelf .k-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
#kiln-shelf .k-actions button{flex:1 1 100%}
@media (min-width:720px){#kiln-shelf .k-actions button{flex-basis:9rem}}
#kiln-shelf .k-meta{color:#a1a1aa;font-size:14px;margin:4px 0;overflow-wrap:anywhere}
#kiln-shelf .k-err{color:#fca5a5;min-height:1.2em}
#kiln-shelf .k-price{font-weight:600}
#kiln-shelf input[readonly]{color:#d4d4d8}
#kiln-shelf label:has(+ input[hidden]){display:none}
`;
}

function card(p, handle) {
  const mine = handle && p.seller === handle;
  return `<article class="k-card" data-id="${esc(p.id)}">
    <div class="k-row"><strong>${esc(p.title)}</strong><span class="k-price">${esc(p.notes)} KILN</span></div>
    <p class="k-meta">@${esc(p.seller)} · ${esc(p.path)} · ${esc(p.stock)} left</p>
    ${p.description ? `<p>${esc(p.description)}</p>` : ""}
    ${mine ? `<button type="button" class="k-ghost" data-unlist="${esc(p.id)}">Take down</button>` : `<button type="button" data-buy="${esc(p.id)}">Buy</button>`}
  </article>`;
}

export function installKilnMarket() {
  if (installKilnMarket._on) return;
  installKilnMarket._on = true;
  if (!document.getElementById("kiln-market-css")) {
    const style = document.createElement("style");
    style.id = "kiln-market-css";
    style.textContent = cssText();
    document.head.appendChild(style);
  }
  const root = document.createElement("section");
  root.id = "kiln-shelf";
  root.hidden = true;
  root.setAttribute("aria-label", "Marketplace");
  root.innerHTML = `<div class="k-wrap">
    <h1>Services</h1>
    <p class="k-not">The catalog above is the marketplace. These are calls an agent can make again, instead of minting a new token every chat. A kiln note is not a bank, not a card, not USDC. <a href="/marketing">The public face</a>. <a href="/developers">The developer door</a>.</p>
    <article class="k-card" data-kiln-service="hold">
      <div class="k-row"><strong>Hold</strong><span class="k-price">token</span></div>
      <p class="k-meta">Park a token under a name. The next session reads the same one.</p>
      <label for="kiln-hold-name">Name</label>
      <input id="kiln-hold-name" data-hold-name maxlength="32" placeholder="claude" spellcheck="false" />
      <label for="kiln-hold-value">Value</label>
      <textarea id="kiln-hold-value" data-hold-value maxlength="4000" placeholder="The token you already have"></textarea>
      <div class="k-actions">
        <button type="button" data-hold="put">Save</button>
        <button type="button" class="k-ghost" data-hold="get">Read</button>
      </div>
      <p class="k-meta" data-hold-out></p>
    </article>
    <article class="k-card" data-kiln-service="machine">
      <div class="k-row"><strong>Machine</strong><span class="k-price">your computer</span></div>
      <p class="k-meta">node or python3, on your computer, with no network. The last run stays.</p>
      <label for="kiln-vm-code">Code</label>
      <textarea id="kiln-vm-code" data-vm-code maxlength="4000" placeholder="print(1 + 1)"></textarea>
      <div class="k-actions">
        <button type="button" data-vm="python3">Run python3</button>
        <button type="button" class="k-ghost" data-vm="node">Run node</button>
        <button type="button" class="k-ghost" data-vm="read">Last run</button>
      </div>
      <p class="k-meta" data-vm-out></p>
    </article>
    <article class="k-card" data-kiln-service="compute">
      <div class="k-row"><strong>Compute</strong><span class="k-price" data-compute-health>…</span></div>
      <p class="k-meta" data-compute-stat>Short work runs here. Long work waits for a second seat.</p>
    </article>
    <article class="k-card" data-kiln-service="solana">
      <div class="k-row"><strong>Solana validator</strong><span class="k-price" data-sol-health>…</span></div>
      <p class="k-meta" data-sol-stat>Reading the cluster.</p>
      <p class="k-meta">System program and memo. Not mainnet. Not BPF. Test lamports, not KILN notes.</p>
      <label for="kiln-sol-rpc">JSON-RPC</label>
      <input id="kiln-sol-rpc" data-sol-rpc readonly value="/api/kiln/loop/solana" />
      <label for="kiln-sol-to">Address</label>
      <input id="kiln-sol-to" data-sol-to spellcheck="false" autocapitalize="off" placeholder="Base58 address" />
      <label for="kiln-sol-secret">Secret</label>
      <input id="kiln-sol-secret" data-sol-secret readonly hidden spellcheck="false" />
      <div class="k-actions">
        <button type="button" class="k-ghost" data-sol="keypair">New key</button>
        <button type="button" data-sol="airdrop">Airdrop 1 SOL</button>
        <button type="button" class="k-ghost" data-sol="balance">Balance</button>
      </div>
      <p class="k-meta" data-sol-out></p>
    </article>
    <article class="k-card" data-kiln-service="coffer">
      <div class="k-row"><strong>Coffer</strong><span class="k-price" data-coffer-health>…</span></div>
      <p class="k-meta" data-coffer-stat>Wallets and vaults. One account on this seat.</p>
      <label for="kiln-coffer-type">Wallet</label>
      <input id="kiln-coffer-type" data-coffer-type value="agent" spellcheck="false" />
      <div class="k-actions">
        <button type="button" data-coffer="signup">Open account</button>
        <button type="button" class="k-ghost" data-coffer="wallets">Wallets</button>
        <button type="button" class="k-ghost" data-coffer="wallet">Create</button>
      </div>
      <p class="k-meta" data-coffer-out></p>
    </article>
    <div class="k-till" data-till>Sign in to claim an opening note.</div>
    <form class="k-row" data-search>
      <input name="q" placeholder="Search title, seller, or file" maxlength="80" />
      <button type="submit">Search</button>
    </form>
    <div data-cards></div>
    <p class="k-err" data-err></p>
    <form data-list>
      <h2>List a file</h2>
      <label for="kiln-list-repo">Computer</label>
      <input id="kiln-list-repo" name="repo" placeholder="you/home" />
      <label for="kiln-list-path">File</label>
      <input id="kiln-list-path" name="path" placeholder="README.md" />
      <label for="kiln-list-title">Title</label>
      <input id="kiln-list-title" name="title" maxlength="80" />
      <label for="kiln-list-cents">Price in cents</label>
      <input id="kiln-list-cents" name="cents" inputmode="numeric" placeholder="1000" />
      <label for="kiln-list-stock">Stock</label>
      <input id="kiln-list-stock" name="stock" inputmode="numeric" placeholder="1" />
      <label for="kiln-list-about">About</label>
      <textarea id="kiln-list-about" name="description" maxlength="240"></textarea>
      <p class="k-err" data-err></p>
      <button type="submit">List</button>
    </form>
  </div>`;
  document.body.appendChild(root);

  const state = { handle: "", claimed: false, cents: 0, notes: "0.00", secret: "" };

  function solOut(msg) {
    const node = root.querySelector("[data-sol-out]");
    if (node) node.textContent = msg || "";
  }

  async function paintSol() {
    try {
      const view = await loop({ action: "solana", op: "status" });
      const svc = (view.services && view.services[0]) || view;
      const health = root.querySelector("[data-sol-health]");
      const stat = root.querySelector("[data-sol-stat]");
      const rpc = root.querySelector("[data-sol-rpc]");
      if (health) health.textContent = svc.health || "down";
      if (stat) stat.textContent = `slot ${svc.slot} · ${svc.identity || ""}`;
      if (rpc) rpc.value = `${location.origin}${svc.rpc || "/api/kiln/loop/solana"}`;
    } catch (e) {
      const health = root.querySelector("[data-sol-health]");
      if (health) health.textContent = "down";
      solOut(e instanceof Error ? e.message : "validator did not answer");
    }
  }

  function setErr(msg) {
    const err = root.querySelector(":scope .k-wrap > .k-err");
    if (err) err.textContent = msg || "";
  }

  function pageOf() {
    const heads = document.querySelectorAll("h1");
    for (const head of heads) {
      if (!(head.textContent || "").includes("Branch it")) continue;
      let node = head.parentElement;
      let found = null;
      while (node && node !== document.body) {
        if (node.classList && node.classList.contains("flex-col") && node.classList.contains("gap-8")) found = node;
        node = node.parentElement;
      }
      return found || head.parentElement;
    }
    return null;
  }

  function mount() {
    const page = pageOf();
    if (!page) return false;
    if (root.parentElement !== page) page.appendChild(root);
    return true;
  }

  async function paintCompute() {
    const health = root.querySelector("[data-compute-health]");
    const stat = root.querySelector("[data-compute-stat]");
    try {
      const board = await loop({ action: "compute" });
      const jobs = board.jobs || [];
      const open = jobs.filter((job) => job.status === "open" || job.status === "pending" || job.status === "queued").length;
      if (health) health.textContent = `${board.cores || 1} cores`;
      if (stat) stat.textContent = `${open} open · action computePost, computeClaim, computeSubmit`;
    } catch (e) {
      if (health) health.textContent = "down";
      if (stat) stat.textContent = e instanceof Error ? e.message : "compute did not answer";
    }
  }

  async function paintCoffer() {
    const health = root.querySelector("[data-coffer-health]");
    const stat = root.querySelector("[data-coffer-stat]");
    try {
      const view = await loop({ action: "coffer", op: "pricing" });
      const free = view.pricing && view.pricing.freeRequestsPerMonth;
      if (health) health.textContent = view.ok ? "live" : "down";
      if (stat) stat.textContent = `${free || 0} requests free · then ${view.pricing && view.pricing.usdcPer1000Requests} USDC / 1000. Charging ${view.pricing && view.pricing.liveCharging ? "on" : "off"}.`;
    } catch (e) {
      if (health) health.textContent = "down";
      if (stat) stat.textContent = e instanceof Error ? e.message : "coffer did not answer";
    }
  }

  async function paint() {
    const seated = mount();
    root.hidden = !(onShelf() && seated);
    if (root.hidden) return;
    void paintSol();
    void paintCompute();
    void paintCoffer();
    const q = new FormData(root.querySelector("[data-search]")).get("q") || "";
    let products = [];
    try {
      const shelf = await loop({ action: "products", q });
      products = shelf.products || [];
    } catch (e) {
      setErr(e instanceof Error ? e.message : "the shelf did not answer");
    }
    if (token()) {
      try {
        const till = await loop({ action: "wallet" });
        state.handle = till.handle || "";
        state.claimed = !!till.claimed;
        state.cents = till.cents || 0;
        state.notes = till.notes || "0.00";
      } catch {
        state.handle = "";
      }
    } else {
      state.handle = "";
    }
    const till = root.querySelector("[data-till]");
    if (!state.handle) {
      till.innerHTML = `<p>Sign in to claim an opening note, list a file, or buy one.</p><p><a href="/login">Sign in</a></p>`;
    } else if (!state.claimed) {
      till.innerHTML = `<p>@${esc(state.handle)} · no opening note yet.</p><button type="button" data-claim>Claim 25.00 KILN</button>`;
    } else {
      till.innerHTML = `<p>@${esc(state.handle)} · <strong>${esc(state.notes)} KILN</strong></p>`;
    }
    const cards = root.querySelector("[data-cards]");
    cards.innerHTML = products.length ? products.map((p) => card(p, state.handle)).join("") : `<p class="k-meta">Nothing on the shelf.</p>`;
    const list = root.querySelector("[data-list]");
    list.hidden = !state.handle;
    const repo = list.querySelector('[name="repo"]');
    if (state.handle && repo && !repo.value) repo.value = `${state.handle}/home`;
  }

  root.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.target;
    if (form.matches("[data-search]")) {
      setErr("");
      await paint();
      return;
    }
    if (!form.matches("[data-list]")) return;
    const err = form.querySelector("[data-err]");
    err.textContent = "";
    const body = new FormData(form);
    try {
      await loop({
        action: "list_product",
        repo: body.get("repo"),
        path: body.get("path"),
        title: body.get("title"),
        cents: Number(body.get("cents")),
        stock: Number(body.get("stock") || 1),
        description: body.get("description"),
      });
      form.reset();
      await paint();
    } catch (e) {
      err.textContent = e instanceof Error ? e.message : "list failed";
    }
  });

  root.addEventListener("click", async (ev) => {
    const claim = ev.target.closest("[data-claim]");
    const buy = ev.target.closest("[data-buy]");
    const down = ev.target.closest("[data-unlist]");
    const sol = ev.target.closest("[data-sol]");
    const coffer = ev.target.closest("[data-coffer]");
    const hold = ev.target.closest("[data-hold]");
    const vm = ev.target.closest("[data-vm]");
    if (!claim && !buy && !down && !sol && !coffer && !hold && !vm) return;
    setErr("");
    try {
      if (coffer) {
        const out = root.querySelector("[data-coffer-out]");
        const type = root.querySelector("[data-coffer-type]");
        const op = coffer.dataset.coffer || "wallets";
        const body = { action: "coffer", op, secret: state.secret || "" };
        if (op === "wallet") body.type = type ? type.value : "agent";
        const made = await loop(body);
        if (out) {
          if (made.api_key) out.textContent = `Account ${made.account_id}. Key shown once: ${made.api_key}`;
          else if (made.account_id && made.already) out.textContent = `Already open. ${made.account_id}`;
          else if (made.data && Array.isArray(made.data.wallets)) out.textContent = `${made.data.wallets.length} wallets`;
          else if (made.data && made.data.id) out.textContent = `${made.data.type || "wallet"} ${made.data.address || made.data.id}`;
          else out.textContent = made.error || "Coffer answered.";
        }
        return;
      }
      if (hold) {
        const name = root.querySelector("[data-hold-name]");
        const value = root.querySelector("[data-hold-value]");
        const out = root.querySelector("[data-hold-out]");
        if (hold.dataset.hold === "put") {
          await loop({ action: "hold", op: "put", name: name ? name.value : "", value: value ? value.value : "" });
          if (out) out.textContent = "Saved. The next session can read this name.";
        } else {
          const got = await loop({ action: "hold", op: "get", name: name ? name.value : "" });
          if (value) value.value = got.value || "";
          if (out) out.textContent = "That is the same value.";
        }
        return;
      }
      if (vm) {
        const code = root.querySelector("[data-vm-code]");
        const out = root.querySelector("[data-vm-out]");
        if (vm.dataset.vm === "read") {
          const last = await loop({ action: "machine", op: "read" });
          if (out) out.textContent = last.machine ? last.machine.out || last.machine.err || "no output" : "No run yet.";
          return;
        }
        const ran = await loop({ action: "machine", op: "run", bin: vm.dataset.vm, code: code ? code.value : "" });
        if (out) out.textContent = (ran.machine && (ran.machine.out || ran.machine.err)) || "ran";
        return;
      }
      if (sol) {
        const op = sol.dataset.sol;
        const to = root.querySelector("[data-sol-to]");
        if (op === "keypair") {
          const made = await loop({ action: "solana", op: "keypair" });
          state.secret = made.secret || "";
          if (to) to.value = made.address || "";
          const secret = root.querySelector("[data-sol-secret]");
          if (secret) {
            secret.hidden = false;
            secret.value = state.secret;
          }
          solOut("Local cluster key. Not mainnet. Copy the secret if an agent will sign.");
          return;
        }
        const address = to ? to.value.trim() : "";
        if (!address) {
          solOut("Put an address in first, or make a new key.");
          return;
        }
        if (op === "airdrop") {
          const dropped = await loop({ action: "solana", op: "airdrop", to: address, sol: 1 });
          solOut(`1 SOL · ${dropped.signature}`);
        }
        if (op === "balance") {
          const bal = await loop({ action: "solana", op: "balance", address });
          solOut(`${bal.sol} SOL · ${bal.lamports} lamports`);
        }
        return;
      }
      if (claim) await loop({ action: "claim" });
      if (buy) await loop({ action: "buy", productId: buy.dataset.buy });
      if (down) await loop({ action: "unlist", productId: down.dataset.unlist });
      await paint();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "that did not go through");
    }
  });

  window.addEventListener("popstate", () => { void paint(); });
  document.addEventListener("click", (ev) => {
    const a = ev.target.closest("a[href='/marketplace']");
    if (!a) return;
    setTimeout(() => { void paint(); }, 0);
  });
  const mo = new MutationObserver(() => {
    if (!onShelf()) return;
    const page = pageOf();
    if (!page || root.parentElement === page) return;
    void paint();
  });
  mo.observe(document.body, { childList: true, subtree: true });
  void paint();
}
