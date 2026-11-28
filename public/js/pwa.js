/* Fur Kids Home Sitters - makes the admin dashboard and sitter portal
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

  var appName = location.pathname.indexOf("/sitter") === 0 ? "the sitter app" : "the admin app";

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
