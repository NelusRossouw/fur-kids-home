/* Fur Kids Home Sitters - pet owner portal (/my/).

   Pet owners sign in (Supabase Auth, invite only) to see their bookings, the
   sitter we've matched them with, and every check-in (time, note, photo and
   whether the sitter was at the house). The list updates by itself while the
   page is open, so owners don't need a WhatsApp after every visit.

   Owners have no direct table access. The database functions
   claim_customer_profile() and my_bookings() check who is asking and only
   return that owner's own bookings. The sitter's details and the check-ins
   are only included once a booking is paid (confirmed). Everything from the
   database is shown with textContent, never as HTML.

   Two ways in:
   - a private owner link from WhatsApp (/my/#k=<32 hex>): the key is swapped
     for its link login through owner_link_login(), and the page signs in
     with it. No email or password for the owner. The admin can extend,
     replace or turn off the link.
   - an email invite and password. Invite and password-reset links can land
     here (the home page forwards them). If the login turns out to be a
     sitter's, it is handed on to the sitter portal. */
(function () {
  "use strict";

  var C = window.FKH_CONFIG || {};
  var URL_ = (C.supabaseUrl || "").replace(/\/+$/, "");
  var KEY = C.supabaseAnonKey || "";
  var SESSION_KEY = "fkh-owner-session";
  var SITTER_SESSION_KEY = "fkh-sitter-session";
  var SEEN_KEY = "fkh-owner-seen";
  var POLL_MS = 30000;
  var SERVICES = { house_sit: "House sitting", drop_in_twice_daily: "Twice-daily visits", drop_in_once: "Single visit" };
  var AREAS = { "walmer": "Walmer", "summerstrand": "Summerstrand", "mill-park": "Mill Park",
    "lovemore-heights": "Lovemore Heights", "sunridge-park": "Sunridge Park", "charlo": "Charlo" };
  var PET_TYPE = { dog: "Dog", cat: "Cat", bird: "Bird", small_pet: "Small pet", fish: "Fish", other: "Other" };
  var VIEWS = ["view-noconfig", "view-login", "view-forgot", "view-setpw", "view-notlinked", "view-app"];
  var OFFLINE = "Couldn't reach the server. Check your internet connection and try again.";

  var session = null;
  var bookings = [];
  var openDetails = {};   // booking id -> "Your booking details" left open
  var newIds = {};        // check-in ids that arrived since the owner last looked
  var seen = loadSeen();  // booking id -> time of the newest check-in already seen
  var baseTitle = document.title;

  // ---------------------------------------------------------------- helpers
  function $(id) { return document.getElementById(id); }
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
  }
  function show(id) { VIEWS.forEach(function (v) { $(v).classList.toggle("hidden", v !== id); }); }
  function setStatus(id, msg, kind) {
    var el = $(id);
    el.className = "form-status" + (msg ? " show " + (kind || "info") : "");
    el.textContent = msg || "";
  }
  function fmtDate(d) {
    var dt = new Date(String(d).length === 10 ? d + "T12:00:00" : d);
    return isNaN(dt) ? d : dt.toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" });
  }
  function fmtDay(d) {
    return new Date(d).toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long" });
  }
  function fmtClock(d) {
    return new Date(d).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" });
  }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function waNumber(phone) {
    var d = String(phone || "").replace(/\D/g, "");
    if (d.indexOf("00") === 0) d = d.slice(2);
    if (d.charAt(0) === "0") d = "27" + d.slice(1);
    return d.length >= 10 ? d : "";
  }
  function rand(n) { return n == null ? "" : "R" + Number(n).toLocaleString("en-ZA", { maximumFractionDigits: 2 }); }
  function first(name) { return String(name || "").trim().split(/\s+/)[0]; }
  function loadSeen() { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || "{}") || {}; } catch (e) { return {}; } }
  function saveSeen() { try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch (e) { /* private mode */ } }

  // ---------------------------------------------------------------- auth
  function save(s) {
    session = s;
    try { if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s)); else localStorage.removeItem(SESSION_KEY); } catch (e) { /* private mode */ }
  }
  function load() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; } }
  function authFetch(path, body, method, token) {
    var headers = { apikey: KEY, "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    return fetch(URL_ + "/auth/v1/" + path, { method: method || "POST", headers: headers, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) {
        return r.text().then(function (t) {
          var j = t ? JSON.parse(t) : {};
          if (!r.ok) {
            var err = new Error(j.error_description || j.msg || j.message || "Something went wrong");
            err.status = r.status;
            throw err;
          }
          return j;
        });
      }, function () { throw new Error(OFFLINE); });
  }
  function token(grant, body) {
    return authFetch("token?grant_type=" + grant, body).then(function (j) {
      j.expires_at = j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600);
      return j;
    });
  }
  // The sign-in renews itself in the background and is only dropped when
  // Supabase says it's no longer valid, not when the phone is briefly offline.
  var renewing = null;
  function adoptStored() {
    var st = load();
    if (st && st.refresh_token && (!session || (st.refresh_token !== session.refresh_token && st.expires_at >= session.expires_at))) {
      if (session && session.user && !st.user) st.user = session.user;
      session = st;
    }
  }
  function fresh(force) {
    adoptStored();
    if (!session) return Promise.reject(new Error("Signed out"));
    if (!force && session.expires_at - 300 > Date.now() / 1000) return Promise.resolve(session);
    if (renewing) return renewing;
    var used = session.refresh_token, user = session.user;
    renewing = token("refresh_token", { refresh_token: used }).then(function (s) {
      if (!s.user) s.user = user;
      save(s); renewing = null; return s;
    }, function (e) {
      renewing = null;
      adoptStored();
      if (session && session.refresh_token !== used) return session;
      if (e.status) save(null);
      throw e;
    });
    return renewing;
  }
  function signOut() {
    var s = session;
    save(null);
    if (s) authFetch("logout", null, "POST", s.access_token).catch(function () {});
    $("who").textContent = "";
    $("signout").classList.add("hidden");
    $("reload").classList.add("hidden");
    document.title = baseTitle;
    show("view-login");
  }
  function rpc(name, args, retried) {
    return fresh(retried).then(function (s) {
      return fetch(URL_ + "/rest/v1/rpc/" + name, {
        method: "POST",
        headers: { apikey: KEY, Authorization: "Bearer " + s.access_token, "Content-Type": "application/json" },
        body: JSON.stringify(args || {})
      }).catch(function () { throw new Error(OFFLINE); });
    }).then(function (r) {
      if (r.status === 401 && !retried) return rpc(name, args, true);
      if (r.status === 401) { signOut(); throw new Error("Please sign in again."); }
      return r.text().then(function (t) {
        var j = t ? JSON.parse(t) : null;
        if (!r.ok) {
          var err = new Error((j && (j.message || j.hint)) || "Request failed (" + r.status + ")");
          err.code = j && j.code;
          throw err;
        }
        return j;
      });
    });
  }

  // Invite and password-reset links land here with the session in the URL hash.
  function fromHash() {
    if (!location.hash || location.hash.length < 2) return null;
    var p = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, "", location.pathname + location.search);
    if (p.get("error_description")) return { error: p.get("error_description").replace(/\+/g, " ") };
    if (!p.get("access_token")) return null;
    return {
      session: {
        access_token: p.get("access_token"), refresh_token: p.get("refresh_token"),
        expires_at: Number(p.get("expires_at")) || Math.floor(Date.now() / 1000) + Number(p.get("expires_in") || 3600)
      },
      type: p.get("type")
    };
  }

  // ---------------------------------------------------------------- start
  function start() {
    if (!URL_ || !KEY || URL_.indexOf("YOUR-") !== -1) { show("view-noconfig"); return; }
    $("login-form").addEventListener("submit", onLogin);
    $("forgot-form").addEventListener("submit", onForgot);
    $("setpw-form").addEventListener("submit", onSetPassword);
    $("signout").addEventListener("click", signOut);
    $("reload").addEventListener("click", function () { location.reload(); });
    $("show-forgot").addEventListener("click", function (e) {
      e.preventDefault(); $("forgot-email").value = $("login-email").value; show("view-forgot");
    });
    document.querySelectorAll(".back-to-login").forEach(function (a) {
      a.addEventListener("click", function (e) { e.preventDefault(); show("view-login"); });
    });

    var key = (location.hash.match(/(?:^#|&)k=([0-9a-fA-F]{32})(?:&|$)/) || [])[1];
    if (key) {
      history.replaceState(null, "", location.pathname + location.search); // keep the key out of the address bar
      watch();
      signInWithKey(key.toLowerCase());
      return;
    }
    var link = fromHash();
    if (link && link.error) {
      show("view-login");
      setStatus("login-status", "That link didn't work (" + link.error + "). Links expire after a while: use \"Forgot your password?\" to get a new one.", "error");
      return;
    }
    if (link && link.session) {
      save(link.session);
      authFetch("user", null, "GET", link.session.access_token).then(function (u) {
        session.user = u; save(session);
        if (link.type === "invite" || link.type === "recovery") show("view-setpw");
        else afterLogin();
      }).catch(function () { save(null); show("view-login"); });
      watch();
      return;
    }
    var s = load();
    if (s && s.refresh_token) { session = s; afterLogin(); } else show("view-login");
    watch();
  }

  function busy(btn, on, label) {
    btn.disabled = on;
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label; } else btn.textContent = btn.dataset.label || btn.textContent;
  }

  function onLogin(e) {
    e.preventDefault();
    var btn = e.target.querySelector("button");
    setStatus("login-status", "");
    busy(btn, true, "Signing in...");
    token("password", { email: $("login-email").value.trim(), password: $("login-password").value })
      .then(function (s) { save(s); $("login-password").value = ""; afterLogin(); })
      .catch(function (err) { setStatus("login-status", err.message, "error"); })
      .then(function () { busy(btn, false); });
  }

  function onForgot(e) {
    e.preventDefault();
    var btn = e.target.querySelector("button");
    var email = $("forgot-email").value.trim();
    if (!email) { setStatus("forgot-status", "Please enter your email.", "error"); return; }
    busy(btn, true, "Sending...");
    authFetch("recover?redirect_to=" + encodeURIComponent(location.origin + "/my/"), { email: email })
      .then(function () { setStatus("forgot-status", "If that email has a Fur Kids Home login, a reset link is on its way. Check your inbox and spam folder.", "ok"); })
      .catch(function (err) { setStatus("forgot-status", err.message, "error"); })
      .then(function () { busy(btn, false); });
  }

  function onSetPassword(e) {
    e.preventDefault();
    var a = $("new-password").value, b = $("new-password2").value;
    if (a.length < 8) { setStatus("setpw-status", "Please use at least 8 characters.", "error"); return; }
    if (a !== b) { setStatus("setpw-status", "The two passwords don't match.", "error"); return; }
    var btn = e.target.querySelector("button");
    busy(btn, true, "Saving...");
    fresh().then(function (s) { return authFetch("user", { password: a }, "PUT", s.access_token); })
      .then(function () { $("new-password").value = ""; $("new-password2").value = ""; afterLogin(); })
      .catch(function (err) { setStatus("setpw-status", err.message, "error"); })
      .then(function () { busy(btn, false); });
  }

  // Private owner link: swap the key for its login, then sign in with it.
  function signInWithKey(key) {
    show("view-login");
    setStatus("login-status", "Opening your bookings...", "info");
    fetch(URL_ + "/rest/v1/rpc/owner_link_login", {
      method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify({ p_key: key })
    }).catch(function () { throw new Error(OFFLINE); }).then(function (r) {
      return r.text().then(function (t) {
        var j = t ? JSON.parse(t) : null;
        if (!r.ok) throw new Error((j && j.message) || "That link didn't work. Please ask us for a new one.");
        return j;
      });
    }).then(function (email) {
      return token("password", { email: email, password: key });
    }).then(function (s) {
      s.link = true;
      save(s);
      setStatus("login-status", "");
      afterLogin();
    }).catch(function (err) {
      if (err.message === OFFLINE) window.addEventListener("online", function () { signInWithKey(key); }, { once: true });
      setStatus("login-status", err.message === "Invalid login credentials"
        ? "This link no longer works. Please ask us for your latest link." : err.message, "error");
    });
  }

  // A sitter who landed here (for example from an invite link) goes to the sitter portal.
  function handOverToSitter() {
    return rpc("claim_sitter_profile").then(function (rows) {
      if (!rows || !rows.length) return false;
      try { localStorage.setItem(SITTER_SESSION_KEY, JSON.stringify(session)); } catch (e) { return false; }
      try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
      location.replace("/sitter/");
      return true;
    }).catch(function () { return false; });
  }

  function afterLogin() {
    fresh().then(function (s) {
      var mail = (s.user && s.user.email) || "";
      $("who").textContent = /@links\.furkidshome\.co\.za$/.test(mail) ? "" : mail;
      $("signout").classList.remove("hidden");
      $("reload").classList.remove("hidden");
      return rpc("claim_customer_profile");
    }).then(function (rows) {
      if (!rows || !rows.length) {
        if (session && session.link) { notLinkedLink(); return; }
        return handOverToSitter().then(function (moved) { if (!moved) show("view-notlinked"); });
      }
      var me = rows[0];
      $("me-name").textContent = "Hello, " + first(me.full_name);
      $("me-avatar").textContent = String(me.full_name || "?").charAt(0).toUpperCase();
      show("view-app");
      return refresh();
    }).catch(function (err) {
      if (!session) { show("view-login"); setStatus("login-status", err.message, "error"); return; }
      if (err.message === OFFLINE) window.addEventListener("online", afterLogin, { once: true });
      if (err.code === "PGRST202") err = new Error("The owner portal isn't switched on yet. Please try again later.");
      show("view-app");
      setStatus("app-status", err.message, "error");
    });
  }

  // A link login whose link was turned off or ran out.
  function notLinkedLink() {
    var v = $("view-notlinked");
    v.textContent = "";
    v.appendChild(h("h1", { text: "This link has ended" }));
    v.appendChild(h("p", { text: "Your private link has expired or was replaced with a new one. Please ask us for your latest link, or sign in with your email if you have a password." }));
    v.appendChild(h("p", null, h("a", { class: "btn btn-outline", href: "/contact.html" }, "Contact us"), " ",
      h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: signOut }, "Sign in with email")));
    show("view-notlinked");
  }

  // ---------------------------------------------------------------- staying up to date
  // While the page is open it checks for new check-ins every 30 seconds, and
  // straight away when the owner comes back to it.
  var lastLoad = 0, lastOk = 0;
  function appOpen() { return !!session && !$("view-app").classList.contains("hidden"); }
  function refresh(quiet) {
    if (!quiet) setStatus("app-status", "Loading your bookings...", "info");
    lastLoad = Date.now();
    return rpc("my_bookings").then(function (rows) {
      rows = rows || [];
      lastOk = Date.now();
      setStatus("app-status", "");
      var changed = JSON.stringify(rows) !== JSON.stringify(bookings);
      bookings = rows;
      if (changed || !quiet) render();
      liveNote();
    }).catch(function (err) {
      if (!quiet) setStatus("app-status", err.message, "error");
      liveNote(true);
    });
  }
  function quietRefresh() {
    if (!appOpen() || document.visibilityState === "hidden" || Date.now() - lastLoad < 10000) return;
    refresh(true);
  }
  function liveNote(failed) {
    var el = $("live");
    if (!el) return;
    el.textContent = "";
    if (!bookings.some(function (b) { return b.confirmed; })) return;
    el.appendChild(h("span", { class: "live-dot" + (failed ? " off" : ""), "aria-hidden": "true" }));
    el.appendChild(document.createTextNode(failed
      ? " Can't check for new check-ins right now. We'll keep trying."
      : " Check-ins appear here by themselves. Last checked " + fmtClock(lastOk) + "."));
  }
  function markSeen() {
    if (document.visibilityState === "hidden") return;
    bookings.forEach(function (b) {
      var cis = Array.isArray(b.checkins) ? b.checkins : [];
      if (cis.length) seen[b.id] = cis[0].created_at;
    });
    saveSeen();
    document.title = baseTitle;
  }
  function watch() {
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") { markSeen(); quietRefresh(); }
    });
    window.addEventListener("focus", quietRefresh);
    window.addEventListener("online", quietRefresh);
    setInterval(quietRefresh, POLL_MS);
    // Photo links last an hour: get new ones well before then.
    setInterval(function () { signed = {}; }, 45 * 60000);
    window.addEventListener("storage", function (e) {
      if (e.key === SESSION_KEY && !e.newValue && session) signOut();
    });
  }

  // ---------------------------------------------------------------- photos
  var signed = {};
  function signedUrl(bucket, path) {
    var k = bucket + "/" + path;
    if (!signed[k]) signed[k] = fresh().then(function (s) {
      return fetch(URL_ + "/storage/v1/object/sign/" + bucket + "/" + path.split("/").map(encodeURIComponent).join("/"), {
        method: "POST",
        headers: { apikey: KEY, Authorization: "Bearer " + s.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: 3600 })
      });
    }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      var u = j && (j.signedURL || j.signedUrl);
      if (!u) { delete signed[k]; return null; }
      return /^https?:/.test(u) ? u : URL_ + "/storage/v1" + u;
    }).catch(function () { delete signed[k]; return null; });
    return signed[k];
  }
  function loadPhoto(bucket, path, box, name, alt) {
    signedUrl(bucket, path).then(function (u) {
      if (!u) { box.textContent = name ? String(name).charAt(0).toUpperCase() : "Photo not available"; return; }
      box.textContent = "";
      var img = h("img", { src: u, alt: alt || (name ? "Photo of " + name : ""), loading: "lazy" });
      img.addEventListener("click", function () { window.open(u, "_blank", "noopener"); });
      box.appendChild(img);
    });
  }

  // ---------------------------------------------------------------- render
  function render() {
    var today = todayStr();
    var isPast = function (b) { return b.status === "completed" || b.status === "cancelled" || b.end_date < today; };
    var now = bookings.filter(function (b) { return !isPast(b); }).sort(function (a, b) { return a.start_date < b.start_date ? -1 : 1; });
    var past = bookings.filter(isPast);
    // Note which check-ins are new since the owner last looked.
    var fresh = 0;
    bookings.forEach(function (b) {
      (Array.isArray(b.checkins) ? b.checkins : []).forEach(function (ci) {
        if (seen[b.id] !== undefined && ci.created_at > seen[b.id] && !newIds[ci.id]) { newIds[ci.id] = true; fresh++; }
      });
    });
    fill($("list-now"), now, "No bookings coming up. When you book a sitting, it shows here.");
    fill($("list-past"), past, "Nothing here yet.");
    if (fresh && document.visibilityState === "hidden") document.title = "(" + fresh + ") New check-in · " + baseTitle;
    markSeen();
  }
  function fill(box, rows, empty) {
    box.textContent = "";
    if (!rows.length) { box.appendChild(h("p", { class: "empty", text: empty })); return; }
    rows.forEach(function (b) { box.appendChild(card(b)); });
  }

  var STATUS = {
    "new": ["s-new", "Request received", "Thank you! We're finding the right sitter for you and will be in touch soon."],
    contacted: ["s-new", "Request received", "We're finding the right sitter for you and will be in touch soon."],
    matched: ["s-matched", "Sitter found", "We've found a sitter for you. Your quote and payment link follow next."],
    quoted: ["s-quoted", "Waiting for payment", "Your booking is confirmed once payment is received. Your sitter's details then show here."],
    paid: ["s-paid", "Confirmed", ""],
    completed: ["s-completed", "Completed", ""],
    cancelled: ["s-cancelled", "Cancelled", "This booking was cancelled."]
  };

  function card(b) {
    var where = b.suburb_slug ? (AREAS[b.suburb_slug] || b.suburb_slug) : (b.area_other || "");
    var st = STATUS[b.status] || ["s-new", b.status, ""];
    var c = h("article", { class: "panel sitting owner-booking" },
      h("div", { class: "sitting-head" },
        h("div", null,
          h("h3", { text: (SERVICES[b.service_code] || b.service_code) + (where ? " in " + where : "") }),
          h("p", { class: "muted", text: fmtDate(b.start_date) + " to " + fmtDate(b.end_date) +
            (b.quoted_amount != null && b.status !== "cancelled" ? " · " + rand(b.quoted_amount) : "") })),
        h("span", { class: "badge " + st[0], text: st[1] })));
    if (st[2]) c.appendChild(h("p", { class: "small", text: st[2] }));
    if (b.status === "quoted" && b.pay_token) {
      c.appendChild(h("p", null, h("a", { class: "btn btn-primary", href: "/pay/?t=" + encodeURIComponent(b.pay_token) }, "Pay now")));
    }

    if (b.confirmed && b.sitter) c.appendChild(sitterBox(b.sitter));
    if (b.confirmed) c.appendChild(checkinBox(b));

    if (b.status === "completed") {
      if (b.review_token) c.appendChild(h("p", { class: "rate-row" }, h("a", { class: "btn-small btn-solid", href: "/leave-a-review.html?t=" + encodeURIComponent(b.review_token) },
        "Rate " + (b.sitter ? b.sitter.first_name : "your sitter")), h("span", { class: "small muted", text: " It takes a minute and helps other pet owners." })));
      else if (b.reviewed) c.appendChild(h("p", { class: "small muted", text: "Thank you for your review." }));
    }

    c.appendChild(detailsBox(b));
    return c;
  }

  function sitterBox(s) {
    var avatar = h("span", { class: "sitter-avatar big" }, String(s.first_name || "?").charAt(0).toUpperCase());
    if (s.photo_path) loadPhoto("sitter-photos", s.photo_path, avatar, s.first_name);
    var checks = [[s.id_checked, "ID checked"], [s.references_checked, "References checked"],
      [s.interviewed, "Interviewed"], [s.criminal_checked, "Criminal record check"]]
      .filter(function (x) { return x[0]; }).map(function (x) { return h("span", { class: "badge s-paid", text: "✓ " + x[1] }); });
    var wa = s.whatsapp_ok !== false && waNumber(s.phone);
    return h("div", { class: "owner-sitter" },
      h("h4", { text: "Your sitter" }),
      h("div", { class: "owner-sitter-row" }, avatar,
        h("div", null,
          h("strong", { class: "owner-sitter-name", text: s.name || s.first_name }),
          s.rating != null ? h("div", { class: "small", text: Number(s.rating).toFixed(1) + " ★ from " + s.rating_count + " reviews" }) : null,
          s.about ? h("p", { class: "small muted", text: s.about }) : null,
          checks.length ? h("div", { class: "flags" }, checks) : null)),
      h("div", { class: "contact-row" },
        s.phone ? h("a", { class: "btn-small btn-ghost-dark", href: "tel:" + String(s.phone).replace(/\s/g, "") }, "Call " + s.first_name) : null,
        wa ? h("a", { class: "btn-small btn-wa", href: "https://wa.me/" + wa, target: "_blank", rel: "noopener" }, "WhatsApp " + s.first_name) : null));
  }

  function placeText(m, located) {
    if (m == null) return located ? "Location shared" : "No location shared";
    if (m <= 150) return "At your home";
    return (m < 1000 ? m + " m" : (m / 1000).toFixed(1) + " km") + " from your home";
  }

  // What each kind of sitter update says.
  var KIND_TEXT = { visit: "checked in", arrived: "has arrived at your home", fed: "fed your fur kids", walked: "took them for a walk",
    meds: "gave their medicine", all_well: "says all is well", done: "has finished and is leaving", late: "is running a bit late" };
  function checkinBox(b) {
    var cis = Array.isArray(b.checkins) ? b.checkins : [];
    var who = b.sitter ? b.sitter.first_name : "Your sitter";
    var box = h("div", { class: "owner-checkins" }, h("h4", { text: cis.length ? "Check-ins (" + cis.length + ")" : "Check-ins" }));
    if (!cis.length) {
      box.appendChild(h("p", { class: "muted small", text: b.status === "completed" ? "There were no check-ins on this booking."
        : who + " checks in at every visit with the time, a note and usually a photo. Each one appears here by itself." }));
      return box;
    }
    var lastDay = "";
    var list = h("ol", { class: "timeline" });
    cis.forEach(function (ci) {
      var day = fmtDay(ci.created_at);
      if (day !== lastDay) { list.appendChild(h("li", { class: "timeline-day", text: day })); lastDay = day; }
      var photo = null;
      if (ci.photo_path) {
        photo = h("span", { class: "checkin-photo" }, "Loading photo...");
        loadPhoto("visit-photos", ci.photo_path, photo, null, "Check-in photo from " + who);
      }
      var place = placeText(ci.distance_m, ci.located);
      list.appendChild(h("li", { class: "timeline-item" + (newIds[ci.id] ? " is-new" : "") },
        h("div", { class: "timeline-head" },
          h("strong", { text: fmtClock(ci.created_at) }),
          ci.kind === "late" ? null : ci.lat != null && ci.lon != null
            // Tap to see where the check-in was recorded.
            ? h("a", { class: (ci.distance_m != null && ci.distance_m <= 150 ? "badge s-paid" : "badge") + " badge-link", target: "_blank", rel: "noopener",
                href: "https://www.google.com/maps/search/?api=1&query=" + ci.lat + "," + ci.lon, "aria-label": place + ": show on map" }, place + " · map")
            : h("span", { class: ci.distance_m != null && ci.distance_m <= 150 ? "badge s-paid" : "badge", text: place }),
          newIds[ci.id] ? h("span", { class: "badge owed", text: "New" }) : null),
        h("div", { class: "small muted", text: KIND_TEXT[ci.kind] ? who + " " + KIND_TEXT[ci.kind] : who + " checked in" }),
        ci.note ? h("p", { class: "checkin-note", text: ci.note }) : null,
        photo));
    });
    box.appendChild(list);
    return box;
  }

  function detailsBox(b) {
    var d = h("details", { class: "owner-details", open: !!openDetails[b.id] });
    d.addEventListener("toggle", function () { openDetails[b.id] = d.open; });
    d.appendChild(h("summary", { text: "Your booking details" }));
    var pets = Array.isArray(b.pets) ? b.pets : [];
    if (pets.length) {
      d.appendChild(h("div", { class: "pet-rows" }, pets.map(function (p) {
        var thumb = h("span", { class: "thumb thumb-empty", text: String(p.name || "?").charAt(0).toUpperCase() });
        if (p.photo_path) loadPhoto("pet-photos", p.photo_path, thumb, p.name);
        return h("div", { class: "pet-row" }, thumb,
          h("div", null, h("strong", { text: p.name || "Unnamed" }),
            h("span", { class: "muted", text: " · " + [PET_TYPE[p.type] || p.type, p.age].filter(Boolean).join(" · ") })));
      })));
    } else if (b.pet_count) {
      d.appendChild(h("p", { text: b.pet_count + (b.pet_count === 1 ? " pet" : " pets") +
        ((b.pet_types || []).length ? ": " + b.pet_types.map(function (t) { return PET_TYPE[t] || t; }).join(", ") : "") }));
    }
    var facts = h("dl", { class: "facts" });
    [["Address", b.street_address], ["Care notes", b.pet_details], ["Other notes", b.notes],
      ["Vet", [b.vet_name, b.vet_phone, b.vet_address].filter(Boolean).join(", ")],
      ["Paid", b.paid_at ? fmtDate(String(b.paid_at).slice(0, 10)) : ""]]
      .forEach(function (p) { if (p[1]) { facts.appendChild(h("dt", { text: p[0] })); facts.appendChild(h("dd", { text: p[1] })); } });
    d.appendChild(facts);
    d.appendChild(h("p", { class: "small muted" }, "Something wrong or changed? ", h("a", { href: "/contact.html" }, "Let us know"), "."));
    return d;
  }

  start();
})();
