const standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
}

if (!standalone) {
  const bar = document.createElement("button");
  bar.type = "button";
  bar.id = "kiln-install";
  bar.textContent = "Install app";
  bar.hidden = true;
  const style = document.createElement("style");
  style.textContent = "#kiln-install{position:fixed;z-index:80;right:16px;bottom:16px;border:1px solid #c6a36a;background:#101113;color:#f4efe4;font:500 13px/1 system-ui,sans-serif;padding:10px 14px;border-radius:999px;cursor:pointer}#kiln-install[hidden]{display:none}@media(max-width:639px){#kiln-install{bottom:calc(4.5rem + env(safe-area-inset-bottom))}}";
  document.head.appendChild(style);
  document.body.appendChild(bar);

  let promptEvent = null;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    promptEvent = event;
    bar.hidden = false;
  });
  bar.addEventListener("click", async () => {
    if (!promptEvent) return;
    promptEvent.prompt();
    await promptEvent.userChoice;
    promptEvent = null;
    bar.hidden = true;
  });

  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (ios) {
    bar.hidden = false;
    bar.textContent = "Add to Home Screen";
    bar.addEventListener("click", () => {
      bar.textContent = "Share, then Add to Home Screen";
    });
  }
}
