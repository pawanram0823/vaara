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
self.addEventListener("fetch", (event) => {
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
      data: { url: data.url },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(self.registration.scope) && "focus" in client) {
          // App already open: focus it and tell the page what was tapped, so
          // it can jump to the right screen (e.g. Send to Cook).
          return client.focus().then((c) => {
            (c || client).postMessage({ type: "notification-click", url: targetUrl });
          });
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
