/**
 * The More menu is a left column you can slide.
 * Models, Studio, Import, Explore, and Marketplace stay on top.
 */

const LINKS = [
  ["Profile", "/account"],
  ["People", "/people"],
  ["Wallet", "/wallet"],
  ["Apps", "/apps"],
  ["Assistants", "/assistants"],
  ["Cloud", "/cloud"],
  ["Organizations", "/orgs"],
  ["Pricing", "/pricing"],
  ["Architecture", "/architecture"],
  ["Docs", "/papers"],
  ["Hash freeze", "/freeze"],
  ["Gists", "/gists"],
  ["Bounties", "/bounties"],
  ["CLI", "/cli"],
  ["Rebel", "/gpu"],
  ["Get started", "/start"],
];

function cssText() {
  return `
#kiln-rail-edge{position:fixed;z-index:35;left:0;width:22px;touch-action:none;cursor:ew-resize}
#kiln-rail-edge::before{content:"";position:absolute;left:8px;top:50%;width:4px;height:44px;margin-top:-22px;border-radius:99px;background:#3f3f46}
#kiln-rail{position:fixed;z-index:45;left:0;width:min(320px,88vw);display:flex;flex-direction:column;background:#09090b;color:#fafafa;border-right:1px solid #27272a;transform:translateX(-105%);transition:transform .2s ease;font:400 16px/1.4 IBM Plex Sans,system-ui,sans-serif}
#kiln-rail[data-open="true"]{transform:translateX(0)}
#kiln-rail-scrim{position:fixed;z-index:40;inset:0;background:rgba(0,0,0,.45)}
#kiln-rail-scrim[hidden],#kiln-rail[hidden]{display:none !important}
#kiln-rail header{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid #27272a}
#kiln-rail header p{margin:0;font:600 18px/1 Newsreader,serif}
#kiln-rail header button,#kiln-rail .k-links button{appearance:none;background:transparent;color:#fafafa;border:1px solid #3f3f46;border-radius:10px;min-height:44px;padding:0 12px;font:inherit}
#kiln-rail .k-links{overflow:auto;padding:8px;-webkit-overflow-scrolling:touch}
#kiln-rail .k-links a,#kiln-rail .k-links button.k-short{display:flex;align-items:center;min-height:48px;padding:0 12px;border-radius:10px;color:#fafafa;text-decoration:none}
#kiln-rail .k-links a[aria-current="page"]{background:#18181b}
#kiln-rail .k-links button.k-short{width:100%;border:0;text-align:left}
#kiln-rail .k-note{margin:0;padding:0 14px 12px;color:#a1a1aa;font-size:13px}
html[data-kiln-motion="reduced"] #kiln-rail{transition:none}
`;
}

function pathNow() {
  return location.pathname.replace(/\/+$/, "") || "/";
}

export function installKilnRail() {
  if (installKilnRail._on) return;
  installKilnRail._on = true;
  if (!document.getElementById("kiln-rail-css")) {
    const style = document.createElement("style");
    style.id = "kiln-rail-css";
    style.textContent = cssText();
    document.head.appendChild(style);
  }

  const scrim = document.createElement("div");
  scrim.id = "kiln-rail-scrim";
  scrim.hidden = true;
  const rail = document.createElement("aside");
  rail.id = "kiln-rail";
  rail.setAttribute("aria-label", "More");
  rail.dataset.open = "false";
  rail.innerHTML = `<header><p>More</p><button type="button" data-close>Close</button></header><p class="k-note">Profile and the rest. Drag the edge to slide it.</p><nav class="k-links"></nav>`;
  const edge = document.createElement("div");
  edge.id = "kiln-rail-edge";
  edge.setAttribute("role", "button");
  edge.setAttribute("aria-label", "Slide More open");
  edge.tabIndex = 0;
  document.body.appendChild(scrim);
  document.body.appendChild(rail);
  document.body.appendChild(edge);

  const links = rail.querySelector(".k-links");
  links.innerHTML = LINKS.map(([label, href]) => `<a href="${href}">${label}</a>`).join("") + `<button type="button" class="k-short" data-shortcuts>Shortcuts</button>`;

  function place() {
    const header = document.querySelector("header.sticky");
    const top = header ? Math.round(header.getBoundingClientRect().height) : 48;
    const phone = document.documentElement.classList.contains("kiln-phone");
    const bottom = phone ? "calc(56px + env(safe-area-inset-bottom))" : "0px";
    rail.style.top = top + "px";
    rail.style.bottom = bottom;
    edge.style.top = top + "px";
    edge.style.bottom = bottom;
    const here = pathNow();
    links.querySelectorAll("a").forEach((a) => {
      const on = a.getAttribute("href") === here;
      if (on) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
  }

  function open(on) {
    place();
    rail.dataset.open = on ? "true" : "false";
    rail.style.transform = "";
    scrim.hidden = !on;
    edge.setAttribute("aria-expanded", on ? "true" : "false");
  }

  function hideDrop() {
    document.querySelectorAll("a[href='/apps']").forEach((a) => {
      const box = a.closest("div.absolute");
      if (!box || box.closest("#kiln-rail")) return;
      if (box.className.includes("w-48")) box.style.display = "none";
    });
  }

  scrim.addEventListener("click", () => open(false));
  rail.querySelector("[data-close]").addEventListener("click", () => open(false));
  rail.querySelector("[data-shortcuts]").addEventListener("click", () => {
    open(false);
    window.dispatchEvent(new Event("kiln:shortcuts"));
  });
  links.addEventListener("click", (ev) => {
    if (ev.target.closest("a")) open(false);
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") open(false);
  });

  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest && ev.target.closest("button");
    if (!btn || btn.closest("#kiln-rail")) return;
    if ((btn.textContent || "").replace(/\s+/g, " ").trim() !== "More") return;
    ev.preventDefault();
    ev.stopPropagation();
    open(rail.dataset.open !== "true");
  }, true);

  let drag = null;
  function width() {
    return rail.getBoundingClientRect().width || 300;
  }
  function onDown(ev) {
    if (ev.button != null && ev.button !== 0) return;
    drag = { x: ev.clientX, start: rail.dataset.open === "true" ? 0 : -width(), pointer: ev.pointerId };
    rail.style.transition = "none";
    if (ev.currentTarget.setPointerCapture) ev.currentTarget.setPointerCapture(ev.pointerId);
  }
  function onMove(ev) {
    if (!drag) return;
    const next = Math.max(-width(), Math.min(0, drag.start + (ev.clientX - drag.x)));
    rail.style.transform = `translateX(${next}px)`;
    scrim.hidden = next < -width() + 8;
  }
  function onUp(ev) {
    if (!drag) return;
    const moved = ev.clientX - drag.x;
    drag = null;
    rail.style.transition = "";
    const shown = rail.dataset.open === "true";
    if (!shown && moved > 36) open(true);
    else if (shown && moved < -36) open(false);
    else open(shown);
  }
  edge.addEventListener("pointerdown", onDown);
  edge.addEventListener("pointermove", onMove);
  edge.addEventListener("pointerup", onUp);
  edge.addEventListener("pointercancel", onUp);
  edge.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      open(rail.dataset.open !== "true");
    }
  });

  window.addEventListener("resize", place);
  window.addEventListener("popstate", () => {
    open(false);
    place();
  });
  const mo = new MutationObserver(() => {
    hideDrop();
    place();
  });
  mo.observe(document.body, { childList: true, subtree: true });
  place();
  hideDrop();
}
