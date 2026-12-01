// The page loads this file before anything it draws, and waits for it.

// Before the first paint, so a pinned theme never flashes the other one.
try {
  const held = localStorage.getItem("onair.theme");
  if (held) document.documentElement.dataset.theme = held;
} catch {
  /* a browser that refuses storage follows the system, which is the default */
}

// Registering is left until the page has loaded, because the page must not wait for it.
if ("serviceWorker" in navigator)
  addEventListener("load", () => navigator.serviceWorker.register("sw.js"));
