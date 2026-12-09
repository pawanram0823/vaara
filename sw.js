// Minimal service worker. Three jobs: (1) satisfy the browser's
// installability requirement so "Add to Home Screen" actually offers itself,
// (2) receive and display push notifications sent from send-push.js, and
// (3) show a friendly offline page instead of a blank/broken screen if a
// page load fails with no connection.
// Deliberately NOT caching the app itself or its data -- that's a separate,
// riskier project (stale cached plans, cache-invalidation bugs). The one
// static offline.html page is the only thing ever cached, and it's never
// shown unless the network request itself genuinely fails.

const OFFLINE_CACHE = "vaara-offline-v1";

self.addEventListener("install", (event) => {
  // Caching the offline page is a nice-to-have, not a reason to fail the whole
  // install. A transient network blip while fetching /offline.html used to
  // reject install and so reject registration (logged as a js_error by the
  // page). Swallow it: the SW still installs and does its real jobs, and the
  // offline page gets cached on a later activation instead.
  event.waitUntil(
    caches.open(OFFLINE_CACHE).then((cache) => cache.add("/offline.html")).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// Only intercepts page navigations (loading a URL directly, e.g. opening the
// installed app) -- API calls, images, and everything else still pass
// straight through to the network untouched, exactly as before. This
// matters specifically for the installed-app / TWA case: losing signal
// there previously showed a blank native error screen instead of anything
// from this app at all, which reads as broken rather than offline.
// Sharing a picture or PDF into Vaara (Android share sheet) arrives as a POST. A static site cannot answer a
// POST, so the worker does: it keeps the files in a small inbox the Saved page empties, passes any link or
// text on in the address like a plain share, and sends the person to the Saved page.
const SHARE_INBOX = "vaara-share-inbox";
async function handleShare(request) {
  try {
    const form = await request.formData();
    const cache = await caches.open(SHARE_INBOX);
    const files = form.getAll("media").filter((f) => f && typeof f === "object" && f.size > 0).slice(0, 5);
    let n = 0;
    for (const f of files) {
      await cache.put("/__inbox/" + Date.now() + "-" + (n++), new Response(f, {
        headers: { "Content-Type": f.type || "application/octet-stream", "X-File-Name": encodeURIComponent(f.name || "file") },
      }));
    }
    const p = new URLSearchParams();
    for (const k of ["title", "text", "url"]) { const v = form.get(k); if (typeof v === "string" && v) p.set(k, v.slice(0, 2000)); }
    if (n) p.set("files", String(n));
    return Response.redirect(self.location.origin + "/saved" + (p.toString() ? "?" + p.toString() : ""), 303);
  } catch (e) {
    return Response.redirect(self.location.origin + "/saved", 303);
  }
}

self.addEventListener("fetch", (event) => {
  if (event.request.method === "POST" && new URL(event.request.url).pathname === "/share-target") {
    event.respondWith(handleShare(event.request));
    return;
  }
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() => caches.match("/offline.html"))
    );
  }
});

self.addEventListener("push", (event) => {
  let data = { title: "Vaara", body: "You have an update.", url: "/" };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch (e) { /* fall back to defaults above */ }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      vibrate: [200, 100, 200], // a short double buzz, so a phone on vibrate still notices
      silent: false,
      data: { url: data.url },
    })
  );
});

// Where a tap goes. Our own addresses (getvaara.com, its www, the old vaaram.netlify.app) are opened on this
// phone's own Vaara address, because a phone that signed up on one of them could not open a link to the other
// from a notification. Any other address is left as it is.
function tapTarget(url) {
  try {
    const u = new URL(url || "/", self.location.origin);
    if (/^(www\.)?getvaara\.com$|^vaaram\.netlify\.app$/.test(u.hostname)) return self.location.origin + u.pathname + u.search + u.hash;
    return u.href;
  } catch (e) { return self.location.origin + "/"; }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = tapTarget(event.notification.data && event.notification.data.url);
  const targetPath = new URL(targetUrl).pathname;
  event.waitUntil((async () => {
    const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // The page the tap is for is already open: bring it up and tell it what was tapped, so it can jump to the
    // right screen (e.g. Send to Cook). Another Vaara page being open is not enough: that used to show the
    // wrong page (or nothing) instead of the one the reminder was about.
    const same = clientList.find((c) => { try { return new URL(c.url).origin === self.location.origin && new URL(c.url).pathname === targetPath; } catch (e) { return false; } });
    if (same && "focus" in same) {
      const c = (await same.focus()) || same;
      c.postMessage({ type: "notification-click", url: targetUrl });
      if (c.url !== targetUrl && targetPath !== "/" && "navigate" in c) { try { await c.navigate(targetUrl); } catch (e) { /* stays on the page it was on */ } }
      return;
    }
    if (self.clients.openWindow) {
      const w = await self.clients.openWindow(targetUrl).catch(() => null);
      if (w) return;
    }
    // Could not open a new window: take over any open Vaara page instead, so the tap is never a dead end.
    const any = clientList.find((c) => "navigate" in c);
    if (any) { try { const n = await any.navigate(targetUrl); await (n || any).focus(); } catch (e) { /* nothing more to try */ } }
  })());
});
