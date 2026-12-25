// Opens the app with no network and shows wicket alerts.
// The page saves the scorecard into this cache itself (see offline.ts), so it is as fresh as the last ball seen.
const CACHE = "krikbuzz-v1";
const MATCH = /^\/api\/matches\/[^/]+$/;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const page = await fetch("/", { cache: "no-cache" });
    const assets = [...(await page.clone().text()).matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
    await cache.put("/", page);
    await cache.addAll(assets);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/** Network first, so an online fan always gets the newest version. The copy is only for when there is no network. */
async function networkFirst(request, key) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(key, response.clone());
    return response;
  } catch (err) {
    const saved = await cache.match(key);
    if (saved) return saved;
    throw err;
  }
}

/** Built files have a hash in their name, so a saved copy is never out of date. */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(request);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) {
    // A new build: drop the files of the old one.
    for (const old of await cache.keys()) {
      const { pathname } = new URL(old.url);
      if (pathname.startsWith("/assets/") && pathname.split(".").at(-1) === new URL(request.url).pathname.split(".").at(-1)) await cache.delete(old);
    }
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (request.mode === "navigate" && !url.pathname.startsWith("/api/")) event.respondWith(networkFirst(request, "/"));
  else if (MATCH.test(url.pathname)) event.respondWith(networkFirst(request, url.pathname));
  else if (url.pathname.startsWith("/assets/")) event.respondWith(cacheFirst(request));
});

self.addEventListener("push", (event) => {
  const { title, body } = event.data.json();
  // One tag: a new wicket replaces the last alert instead of piling up.
  event.waitUntil(self.registration.showNotification(title, { body, icon: "/icon-192.png", tag: "wicket", renotify: true }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: "window" });
    return open ? open.focus() : self.clients.openWindow("/");
  })());
});
