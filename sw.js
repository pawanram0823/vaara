// Minimal service worker. Two jobs only: (1) satisfy the browser's
// installability requirement so "Add to Home Screen" actually offers itself,
// and (2) receive and display push notifications sent from send-push.js.
// Deliberately NOT doing offline caching here — that's a separate, riskier
// project (stale cached plans, cache-invalidation bugs) and isn't needed for
// either goal above. Add it later as its own deliberate piece of work, not
// bundled into this one.

self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// No-op fetch handler — required by some browsers' installability checks,
// but intentionally just passes every request straight through to the
// network rather than caching anything.
self.addEventListener("fetch", (event) => {
  // Intentionally not calling event.respondWith() — default network behavior.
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
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
