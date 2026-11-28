/* Fur Kids Home Sitters - makes the admin dashboard, sitter portal and owner portal
   installable as a phone app ("Add to Home Screen").
   Registers the service worker, offers an Install button where the browser
   supports it, shows iPhone instructions in Safari, and shows a bar when the
   phone is offline. */
(function () {
  "use strict";
  var KEY = "fkh-install-dismissed";
  var standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;

  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });
  }

  function dismissed() {
    try { return Date.now() - Number(localStorage.getItem(KEY) || 0) < 30 * 86400000; } catch (e) { return false; }
  }
  function remember() { try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {} }

  var bar = null;
  function showBar(content) {
    if (bar || standalone || dismissed()) return;
    bar = document.createElement("div");
    bar.className = "install-bar"; bar.setAttribute("role", "region"); bar.setAttribute("aria-label", "Install the app");
    var text = document.createElement("p"); text.className = "install-text";
    content(text);
    var close = document.createElement("button");
    close.type = "button"; close.className = "install-close"; close.setAttribute("aria-label", "Not now"); close.textContent = "×";
    close.addEventListener("click", function () { remember(); hide(); });
    bar.appendChild(text); bar.appendChild(close);
    document.body.appendChild(bar);
  }
  function hide() { if (bar) { bar.remove(); bar = null; } }

  var appName = location.pathname.indexOf("/sitter") === 0 ? "the sitter app"
    : location.pathname.indexOf("/my") === 0 ? "the Fur Kids app" : "the admin app";

  // Android, Chrome and Edge: the browser's own install prompt, behind our button.
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    var prompt = e;
    showBar(function (text) {
      text.appendChild(document.createTextNode("Put " + appName + " on your home screen. "));
      var btn = document.createElement("button");
      btn.type = "button"; btn.className = "btn-small btn-solid"; btn.textContent = "Install";
      btn.addEventListener("click", function () {
        prompt.prompt();
        prompt.userChoice.then(function (r) { if (r.outcome !== "accepted") remember(); hide(); });
      });
      text.appendChild(btn);
    });
  });
  window.addEventListener("appinstalled", hide);

  // iPhone and iPad Safari have no install prompt: explain the Share menu instead.
  var ua = navigator.userAgent;
  var ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios && !standalone && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)) {
    window.addEventListener("load", function () {
      showBar(function (text) {
        text.appendChild(document.createTextNode("Install " + appName + ": tap "));
        var b = document.createElement("strong"); b.textContent = "Share"; text.appendChild(b);
        text.appendChild(document.createTextNode(" (the square with an arrow), then "));
        var b2 = document.createElement("strong"); b2.textContent = "Add to Home Screen"; text.appendChild(b2);
        text.appendChild(document.createTextNode("."));
      });
    });
  }

  // New version notice. The pages keep running the code they opened with, so an
  // app left open for days would miss updates. Every 10 minutes, and when the
  // app comes back to the front, this checks /version.json (written at each
  // deploy), so every app sees every new deploy. Where there is no version.json
  // (testing on a PC), it compares the page's own files instead.
  var scripts = Array.prototype.filter.call(document.scripts, function (s) {
    return s.src && new URL(s.src).origin === location.origin && !/config\.js$/.test(s.src);
  }).map(function (s) { return s.src.split("#")[0]; });
  // Also the page itself and its own stylesheets, so a change to the layout or
  // wording is noticed too, not only a change to the code.
  if (scripts.length) {
    scripts.push(location.origin + location.pathname);
    Array.prototype.forEach.call(document.querySelectorAll('link[rel="stylesheet"]'), function (l) {
      if (l.href && new URL(l.href).origin === location.origin) scripts.push(l.href.split("#")[0]);
    });
  }
  var baseline = null, lastCheck = 0, updBar = null;
  function fingerprint() {
    return fetch("/version.json", { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("no version file");
      return r.json();
    }).then(function (v) {
      if (!v || !v.version) throw new Error("no version");
      label(v);
      return "v:" + v.version;
    }).catch(filesFingerprint);
  }
  // Shows which version this page is running, at the bottom of the page.
  var shown = null;
  function label(v) {
    if (shown) return;
    shown = document.createElement("p");
    shown.className = "app-version";
    shown.style.cssText = "text-align:center;font-size:12px;opacity:.6;margin:24px 0 90px";
    var d = new Date(v.built);
    shown.textContent = "Version " + v.version + (isNaN(d) ? "" : " · " + d.toLocaleString("en-ZA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
    document.body.appendChild(shown);
  }
  function filesFingerprint() {
    return Promise.all(scripts.map(function (u) {
      return fetch(u, { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(); return r.text(); });
    })).then(function (texts) {
      var t = texts.join("\n"), h = 0;
      for (var i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
      return t.length + ":" + h;
    });
  }
  function showUpdate() {
    if (updBar) return;
    updBar = document.createElement("div");
    updBar.className = "install-bar update-bar"; updBar.setAttribute("role", "status");
    var text = document.createElement("p"); text.className = "install-text";
    text.appendChild(document.createTextNode("A new version of " + appName + " is ready. "));
    var btn = document.createElement("button");
    btn.type = "button"; btn.className = "btn-small btn-solid"; btn.textContent = "Update now";
    btn.addEventListener("click", function () { location.reload(); });
    text.appendChild(btn);
    updBar.appendChild(text);
    document.body.appendChild(updBar);
  }
  function checkUpdate() {
    if (!scripts.length || updBar || !navigator.onLine || document.visibilityState === "hidden" || Date.now() - lastCheck < 60000) return;
    lastCheck = Date.now();
    fingerprint().then(function (f) {
      if (baseline === null) baseline = f;
      else if (f !== baseline) showUpdate();
    }).catch(function () {});
  }
  window.addEventListener("load", function () { setTimeout(checkUpdate, 3000); });
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") checkUpdate(); });
  setInterval(checkUpdate, 10 * 60000);

  // Offline notice.
  var off = null;
  function net() {
    if (navigator.onLine) { if (off) { off.remove(); off = null; } return; }
    if (off) return;
    off = document.createElement("div"); off.className = "offline-bar"; off.setAttribute("role", "status");
    off.textContent = "You're offline. Changes and check-ins need a connection.";
    document.body.insertBefore(off, document.body.firstChild);
  }
  window.addEventListener("online", net); window.addEventListener("offline", net);
  if (document.readyState !== "loading") net(); else document.addEventListener("DOMContentLoaded", net);
})();
