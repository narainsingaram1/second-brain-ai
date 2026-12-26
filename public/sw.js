// Lets Synapse open without a connection. Pages always come from the network when there is one, so a new release is
// never held back; the saved copy is only used when the network doesn't answer. Records and the API are never cached here.
const CACHE = "synapse-shell-v1", MAX_FILES = 400, WAIT_MS = 6000;
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith("synapse-shell-") && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));
const trim = async cache => { const files = (await cache.keys()).filter(r => new URL(r.url).pathname !== "/"); await Promise.all(files.slice(0, Math.max(0, files.length - MAX_FILES)).map(r => cache.delete(r))); };
async function page(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(WAIT_MS) });
    if (response.ok && (response.headers.get("content-type") || "").includes("text/html")) await cache.put("/", response.clone());
    return response;
  } catch (error) {
    const saved = await cache.match("/");
    if (saved) return saved;
    throw error;
  }
}
async function file(request) {
  const cache = await caches.open(CACHE), saved = await cache.match(request);
  if (saved) return saved; // Built files are named by their content, so a saved one is always right.
  const response = await fetch(request);
  // A missing file is answered with the app's page: never save that under a script's name.
  if (response.ok && !(response.headers.get("content-type") || "").includes("text/html")) { await cache.put(request, response.clone()); void trim(cache); }
  return response;
}
self.addEventListener("fetch", event => {
  const { request } = event, url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") { if (!/^\/(vault|approval)(\.html)?$/.test(url.pathname)) event.respondWith(page(request)); }
  else if (url.pathname.startsWith("/assets/")) event.respondWith(file(request));
});
// A reminder was tapped: bring Synapse forward, or open it.
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(open => open[0] ? open[0].focus() : self.clients.openWindow("/")));
});
