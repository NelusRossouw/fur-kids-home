/* Fur Kids Home Sitters - service worker for the installable app.
   (The admin, sitter and owner portals each have an identical copy, so each app
   only controls its own folder.)

   - Pages, styles and scripts from this site: always fetched fresh from the
     network, with the last good copy kept so the app still opens offline.
   - Everything else (Supabase data, logins, photos, maps, fonts) is never
     touched or stored here: those requests go straight to the network. */
var VERSION = "v1";
var CACHE = "fkh-" + new URL(self.registration.scope).pathname.replace(/[^a-z]/gi, "") + "-" + VERSION;

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.add(new Request("./", { cache: "reload" })); })
    .catch(function () {}).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    var mine = CACHE.slice(0, CACHE.length - VERSION.length); // older versions of this app's cache
    return Promise.all(keys.filter(function (k) { return k.indexOf(mine) === 0 && k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  var isPage = req.mode === "navigate";
  e.respondWith(fetch(req).then(function (res) {
    if (res && res.ok && res.type === "basic") {
      var copy = res.clone();
      // Pages are stored without the #token or ?query, so a sign-in link is never kept.
      caches.open(CACHE).then(function (c) { c.put(isPage ? "./" : url.origin + url.pathname, copy); });
    }
    return res;
  }).catch(function () {
    return caches.open(CACHE).then(function (c) {
      return c.match(isPage ? "./" : url.origin + url.pathname).then(function (hit) {
        return hit || new Response(isPage ? "<p>You're offline. Open the app again when you have signal.</p>" : "",
          { status: 503, headers: { "Content-Type": isPage ? "text/html" : "text/plain" } });
      });
    });
  }));
});
