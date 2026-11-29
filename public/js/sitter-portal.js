/* Fur Kids Home Sitters - sitter portal (/sitter/).

   Approved sitters sign in (Supabase Auth, invite only) to see the bookings
   assigned to them and check in at each visit with the time, their phone's
   location (if they allow it), a photo and a note.

   Sitters have no direct table access. The database functions
   claim_sitter_profile(), my_sittings() and sitter_check_in() check who is
   asking, and only show the address, owner contact, pets and vet once a
   booking is confirmed (paid). Everything from the database is shown with
   textContent, never as HTML. */
(function () {
  "use strict";

  var C = window.FKH_CONFIG || {};
  var URL_ = (C.supabaseUrl || "").replace(/\/+$/, "");
  var KEY = C.supabaseAnonKey || "";
  var SESSION_KEY = "fkh-sitter-session";
  var SERVICES = { house_sit: "House sitting", drop_in_twice_daily: "Twice-daily visits", drop_in_once: "Single visit" };
  var AREAS = { "walmer": "Walmer", "summerstrand": "Summerstrand", "mill-park": "Mill Park",
    "lovemore-heights": "Lovemore Heights", "sunridge-park": "Sunridge Park", "charlo": "Charlo" };
  var PET_TYPE = { dog: "Dog", cat: "Cat", bird: "Bird", small_pet: "Small pet", fish: "Fish", other: "Other" };
  var VIEWS = ["view-noconfig", "view-login", "view-forgot", "view-setpw", "view-notlinked", "view-app"];

  var session = null;
  var sittings = [];
  var flash = {}; // booking id -> message shown after the list reloads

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
  function fmtTime(d) {
    var dt = new Date(d);
    return dt.toLocaleString("en-ZA", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function addDays(s, n) {
    var d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function waNumber(phone) {
    var d = String(phone || "").replace(/\D/g, "");
    if (d.indexOf("00") === 0) d = d.slice(2);
    if (d.charAt(0) === "0") d = "27" + d.slice(1);
    return d.length >= 10 ? d : "";
  }
  function maps(q) { return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q); }
  function rand(n) { return n == null ? "" : "R" + Number(n).toLocaleString("en-ZA", { maximumFractionDigits: 2 }); }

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
            err.status = r.status; // the server answered: not just a dropped connection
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
  // Keeps the sitter signed in: the sign-in renews itself in the background and is
  // only dropped when Supabase says it's no longer valid (not when the phone is
  // offline for a moment). Other open tabs share the newest sign-in.
  var OFFLINE = "Couldn't reach the server. Check your internet connection and try again.";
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
      adoptStored(); // another tab may have just renewed it
      if (session && session.refresh_token !== used) return session;
      if (e.status) save(null); // Supabase turned it down: sign in again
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
      if (r.status === 401 && !retried) return rpc(name, args, true); // renew once and try again
      if (r.status === 401) { signOut(); throw new Error("Please sign in again."); }
      return r.text().then(function (t) {
        var j = t ? JSON.parse(t) : null;
        if (!r.ok) throw new Error((j && (j.message || j.hint)) || "Request failed (" + r.status + ")");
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
    // Refresh reloads the whole page: the newest bookings and the newest version of
    // the portal. Installed apps have no pull-down-to-refresh, so this is the way.
    $("reload").addEventListener("click", function () {
      if (typing() && !window.confirm("You have a check-in note or rating that isn't saved yet. Refresh anyway?")) return;
      location.reload();
    });
    $("show-forgot").addEventListener("click", function (e) {
      e.preventDefault(); $("forgot-email").value = $("login-email").value; show("view-forgot");
    });
    document.querySelectorAll(".back-to-login").forEach(function (a) {
      a.addEventListener("click", function (e) { e.preventDefault(); show("view-login"); });
    });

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
      return;
    }
    var s = load();
    if (s && s.refresh_token) { session = s; afterLogin(); } else show("view-login");
    watch();
  }

  // ---------------------------------------------------------------- staying up to date
  // The list reloads by itself when the sitter comes back to the page and every
  // minute while it's open, so a booking the admin confirms shows without a reload.
  // It never redraws while the sitter is typing a check-in note or rating.
  var lastLoad = 0;
  function appOpen() { return !!session && !$("view-app").classList.contains("hidden"); }
  function typing() {
    var lists = [$("list-now"), $("list-past")];
    var a = document.activeElement;
    return lists.some(function (box) {
      if (!box) return false;
      if (a && box.contains(a) && /^(TEXTAREA|INPUT|SELECT)$/.test(a.tagName)) return true;
      return Array.prototype.some.call(box.querySelectorAll("textarea, input[type=file], input[type=radio]"), function (el) {
        return el.type === "radio" ? el.checked && !el.defaultChecked : !!el.value;
      }) || !!box.querySelector("button:disabled");
    });
  }
  function quietRefresh() {
    if (!appOpen() || document.visibilityState === "hidden" || Date.now() - lastLoad < 20000) return;
    lastLoad = Date.now();
    rpc("my_sittings").then(function (rows) {
      rows = rows || [];
      if (JSON.stringify(rows) === JSON.stringify(sittings) || typing()) return;
      sittings = rows;
      render();
    }).catch(function () { /* try again next time */ });
  }
  function watch() {
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") quietRefresh(); });
    window.addEventListener("focus", quietRefresh);
    window.addEventListener("online", quietRefresh);
    setInterval(quietRefresh, 60000);
    window.addEventListener("storage", function (e) {
      if (e.key === SESSION_KEY && !e.newValue && session) signOut(); // signed out in another tab
    });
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
    authFetch("recover?redirect_to=" + encodeURIComponent(location.origin + "/sitter/"), { email: email })
      .then(function () { setStatus("forgot-status", "If that email belongs to a sitter account, a reset link is on its way. Check your inbox and spam folder.", "ok"); })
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

  function afterLogin() {
    fresh().then(function (s) {
      var who = (s.user && s.user.email) || "";
      $("who").textContent = who;
      $("signout").classList.remove("hidden");
      $("reload").classList.remove("hidden");
      return rpc("claim_sitter_profile");
    }).then(function (rows) {
      if (!rows || !rows.length) { show("view-notlinked"); return; }
      var me = rows[0];
      $("me-name").textContent = "Hello, " + String(me.full_name || "").split(" ")[0];
      showAvatar(me);
      $("photo-change").onclick = function () { photoEditor(me); };
      show("view-app");
      loadBank();
      loadDaysOff();
      return refresh();
    }).catch(function (err) {
      if (!session) { show("view-login"); setStatus("login-status", err.message, "error"); return; }
      if (err.message === OFFLINE) window.addEventListener("online", afterLogin, { once: true });
      show("view-app");
      setStatus("app-status", err.message, "error");
    });
  }

  function refresh() {
    setStatus("app-status", "Loading your sittings...", "info");
    lastLoad = Date.now();
    return rpc("my_sittings").then(function (rows) {
      sittings = rows || [];
      setStatus("app-status", "");
      render();
    }).catch(function (err) { setStatus("app-status", err.message, "error"); });
  }

  // ---------------------------------------------------------------- bank details
  // Sitters save their own bank details for payouts. We only ever get the last
  // 4 digits back; the full number is visible to admins only.
  var BANKS = ["Absa", "African Bank", "Bidvest Bank", "Capitec", "Discovery Bank", "FNB", "Investec", "Nedbank",
    "Standard Bank", "TymeBank", "Other"];
  var BRANCH = { "Absa": "632005", "African Bank": "430000", "Bidvest Bank": "462005", "Capitec": "470010",
    "Discovery Bank": "679000", "FNB": "250655", "Investec": "580105", "Nedbank": "198765", "Standard Bank": "051001", "TymeBank": "678910" };
  function loadBank() {
    var box = $("bank-box");
    if (!box) return;
    rpc("my_bank_details").then(function (d) { renderBank(d, false); })
      .catch(function () { $("bank-section").classList.add("hidden"); }); // not set up yet
  }
  function renderBank(d, editing) {
    var box = $("bank-box"); box.textContent = "";
    $("bank-section").classList.remove("hidden");
    if (d && !editing) {
      box.appendChild(h("div", { class: "panel sitting" },
        h("p", null, h("strong", { text: d.bank_name }), " · " + cap(d.account_type) + " account ending in " + d.account_last4),
        h("p", { class: "muted small", text: "Account holder: " + d.account_holder + " · Branch code " + d.branch_code }),
        h("p", { class: "small" }, d.verified ? h("span", { class: "badge s-paid", text: "Checked by us" })
          : h("span", { class: "badge s-new", text: "Waiting for us to check" }),
          d.verified ? "" : " We'll confirm these with you before your first payout."),
        h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { renderBank(d, true); } }, "Change bank details")));
      return;
    }
    var bank = h("select", { id: "bank-name", required: true }, h("option", { value: "" }, "Choose your bank"),
      BANKS.map(function (b) { return h("option", { value: b, selected: d && d.bank_name === b }, b); }));
    var other = h("input", { id: "bank-other", type: "text", maxlength: "60", placeholder: "Bank name" });
    var holder = h("input", { id: "bank-holder", type: "text", maxlength: "100", autocomplete: "name", value: d ? d.account_holder : "" });
    var num = h("input", { id: "bank-number", type: "text", inputmode: "numeric", autocomplete: "off", maxlength: "20", placeholder: d ? "Ends in " + d.account_last4 + ": type the full number" : "" });
    var branch = h("input", { id: "bank-branch", type: "text", inputmode: "numeric", maxlength: "7", value: d ? d.branch_code : "" });
    var type = h("select", { id: "bank-type", required: true },
      [["", "Choose"], ["cheque", "Cheque or current"], ["savings", "Savings"], ["transmission", "Transmission"]].map(function (o) {
        return h("option", { value: o[0], selected: d && d.account_type === o[0] }, o[1]);
      }));
    var otherField = h("div", { class: "field" + (bank.value === "Other" ? "" : " hidden") }, h("label", { for: other.id, text: "Bank name" }), other);
    if (d && BANKS.indexOf(d.bank_name) === -1) { bank.value = "Other"; other.value = d.bank_name; otherField.classList.remove("hidden"); }
    bank.addEventListener("change", function () {
      otherField.classList.toggle("hidden", bank.value !== "Other");
      if (BRANCH[bank.value] && !branch.value) branch.value = BRANCH[bank.value];
    });
    var msg = h("p", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn btn-primary", type: "submit" }, "Save bank details");
    var form = h("form", { class: "panel sitting", novalidate: true },
      h("p", { class: "muted small", text: "We pay by EFT after each booking. Only Fur Kids Home admins can see these details." }),
      h("div", { class: "field" }, h("label", { for: bank.id, text: "Bank" }), bank), otherField,
      h("div", { class: "field" }, h("label", { for: holder.id, text: "Account holder's name" }), holder),
      h("div", { class: "field" }, h("label", { for: num.id, text: "Account number" }), num),
      h("div", { class: "field-row" },
        h("div", { class: "field" }, h("label", { for: branch.id, text: "Branch code" }),
          h("span", { class: "hint", text: "Most banks use one universal code. We fill it in for you." }), branch),
        h("div", { class: "field" }, h("label", { for: type.id, text: "Account type" }), type)),
      h("div", { class: "save-row" }, btn,
        d ? h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { renderBank(d, false); } }, "Cancel") : null),
      msg);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = bank.value === "Other" ? other.value.trim() : bank.value;
      var problem = !name ? "Choose your bank." : !holder.value.trim() ? "Enter the account holder's name." :
        !/^\d{6,16}$/.test(num.value.replace(/\D/g, "")) ? "Check the account number (6 to 16 digits)." :
        !/^\d{6}$/.test(branch.value.replace(/\D/g, "")) ? "The branch code should be 6 digits." : !type.value ? "Choose the account type." : "";
      if (problem) { msg.className = "save-msg err"; msg.textContent = problem; return; }
      btn.disabled = true; msg.className = "save-msg"; msg.textContent = "Saving...";
      rpc("save_my_bank_details", { p_bank_name: name, p_account_holder: holder.value.trim(), p_account_number: num.value,
        p_branch_code: branch.value, p_account_type: type.value })
        .then(function () { return rpc("my_bank_details"); })
        .then(function (nd) { renderBank(nd, false); var m = h("p", { class: "save-msg ok", role: "status", text: "Saved. Thank you." }); $("bank-box").appendChild(m); })
        .catch(function (err) { msg.className = "save-msg err"; msg.textContent = err.message; btn.disabled = false; });
    });
    box.appendChild(form);
  }
  // ---------------------------------------------------------------- days off
  // Sitters mark the days they can't sit (a holiday, exams, family). Every
  // other day we treat them as available. Admins see these days on their
  // calendar, so we don't offer sittings on them.
  function rangeText(a, b) { return a === b ? fmtDate(a) : fmtDate(a) + " to " + fmtDate(b); }
  function loadDaysOff() {
    if (!$("daysoff-box")) return;
    rpc("my_unavailable_days").then(function (rows) { renderDaysOff(rows || [], ""); })
      .catch(function () { $("daysoff-section").classList.add("hidden"); }); // not set up yet
  }
  function renderDaysOff(rows, okMsg) {
    var box = $("daysoff-box"); box.textContent = "";
    $("daysoff-section").classList.remove("hidden");
    var today = todayStr();
    var list = h("div", { class: "daysoff-list" });
    if (!rows.length) list.appendChild(h("p", { class: "muted", text: "No days off marked. We'll treat you as available every day." }));
    rows.forEach(function (u) {
      var msg = h("span", { class: "save-msg", role: "status" });
      var del = h("button", { class: "btn-small btn-ghost-dark", type: "button" }, "Remove");
      del.addEventListener("click", function () {
        if (!window.confirm("Remove these days off (" + rangeText(u.start_date, u.end_date) + ")? You'll show as available again.")) return;
        del.disabled = true;
        rpc("remove_my_unavailable_days", { p_id: u.id })
          .then(function () { return rpc("my_unavailable_days"); })
          .then(function (nr) { renderDaysOff(nr || [], "Removed. You're available on those days again."); })
          .catch(function (err) { del.disabled = false; msg.className = "save-msg err"; msg.textContent = err.message; });
      });
      list.appendChild(h("div", { class: "daysoff-item" },
        h("span", null, h("strong", { text: rangeText(u.start_date, u.end_date) }), u.note ? " · " + u.note : "",
          u.added_by === "admin" ? h("span", { class: "muted small", text: " (added by us)" }) : null),
        del, msg));
    });
    var from = h("input", { id: "off-from", type: "date", min: today, value: "", required: true });
    var to = h("input", { id: "off-to", type: "date", min: today, value: "" });
    var note = h("input", { id: "off-note", type: "text", maxlength: "200", placeholder: "e.g. on holiday" });
    from.addEventListener("change", function () { to.min = from.value || today; if (!to.value || to.value < from.value) to.value = from.value; });
    var msg = h("p", { class: "save-msg" + (okMsg ? " ok" : ""), role: "status", text: okMsg || "" });
    var btn = h("button", { class: "btn btn-primary", type: "submit" }, "Save days off");
    var form = h("form", { class: "panel sitting daysoff-form", novalidate: true },
      list,
      h("h3", { text: "Add days you can't sit" }),
      h("p", { class: "muted small", text: "Choose the first and last day. For one day, choose the same day twice. We won't offer you sittings on these days." }),
      h("div", { class: "cal-two" },
        h("div", { class: "field" }, h("label", { for: from.id, text: "First day" }), from),
        h("div", { class: "field" }, h("label", { for: to.id, text: "Last day" }), to)),
      h("div", { class: "field" }, h("label", { for: note.id, text: "Note for us (optional)" }), note),
      h("div", { class: "save-row" }, btn), msg);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!from.value) { msg.className = "save-msg err"; msg.textContent = "Choose the first day."; return; }
      var a = from.value, b = to.value || from.value;
      if (b < a) { var t = a; a = b; b = t; }
      btn.disabled = true; msg.className = "save-msg"; msg.textContent = "Saving...";
      rpc("add_my_unavailable_days", { p_start: a, p_end: b, p_note: note.value.trim() || null })
        .then(function () { return rpc("my_unavailable_days"); })
        .then(function (nr) { renderDaysOff(nr || [], "Saved. Thank you for letting us know."); })
        .catch(function (err) { msg.className = "save-msg err"; msg.textContent = err.message; btn.disabled = false; });
    });
    box.appendChild(form);
  }

  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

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
  function loadPhoto(bucket, path, box, name) {
    signedUrl(bucket, path).then(function (u) {
      if (!u) { box.textContent = String(name || "?").charAt(0).toUpperCase(); return; }
      box.textContent = "";
      var img = h("img", { src: u, alt: name ? "Photo of " + name : "" });
      img.addEventListener("click", function () { window.open(u, "_blank", "noopener"); });
      box.appendChild(img);
    });
  }

  function showAvatar(me) {
    var box = $("me-avatar"); box.textContent = "";
    if (me.photo_path) loadPhoto("sitter-photos", me.photo_path, box, me.full_name);
    else box.textContent = String(me.full_name || "?").charAt(0).toUpperCase();
  }

  // "Change photo": the sitter's own profile photo. Owners see it in their
  // portal, and on the Our sitters page if the sitter is shown there.
  function photoEditor(me) {
    var box = $("photo-box"); box.textContent = ""; box.classList.remove("hidden");
    $("photo-change").classList.add("hidden");
    var cam = h("input", { type: "file", accept: "image/*", capture: "user", class: "visually-hidden", id: "me-photo-cam" });
    var gal = h("input", { type: "file", accept: "image/*", class: "visually-hidden", id: "me-photo-gal" });
    var pnote = h("span", { class: "hint pet-photo-note" });
    var preview = h("img", { class: "pet-preview", alt: "Your new photo", hidden: true });
    var chosen = null;
    var msg = h("p", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn btn-primary", type: "submit", disabled: true }, "Save photo");
    function picked(input, other) {
      other.value = "";
      chosen = window.FKH_PHOTOS.check(input, pnote, preview) && input.files && input.files[0] ? input.files[0] : null;
      btn.disabled = !chosen;
    }
    cam.addEventListener("change", function () { picked(cam, gal); });
    gal.addEventListener("change", function () { picked(gal, cam); });
    function close() { box.textContent = ""; box.classList.add("hidden"); $("photo-change").classList.remove("hidden"); }
    var form = h("form", { class: "panel sitting", novalidate: true },
      h("h3", { text: "Change your photo" }),
      h("p", { class: "muted small", text: "Pet owners see this photo once a booking with you is paid, and on the Our sitters page if you're shown there. Use a clear, friendly photo of your face, ideally with a pet." }),
      h("div", { class: "photo-buttons" },
        cam, h("label", { for: cam.id, class: "btn-small btn-solid" }, "Take a selfie"),
        gal, h("label", { for: gal.id, class: "btn-small btn-ghost-dark" }, "Choose from gallery")),
      pnote, preview,
      h("div", { class: "save-row" }, btn, h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: close }, "Cancel")),
      msg);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!chosen) { msg.className = "save-msg err"; msg.textContent = "Take or choose a photo first."; return; }
      busy(btn, true, "Uploading photo..."); msg.className = "save-msg"; msg.textContent = "";
      fresh().then(function (s) {
        return window.FKH_PHOTOS.upload({ url: URL_, headers: function () { return { apikey: KEY, Authorization: "Bearer " + s.access_token }; } },
          "sitter-photos", "sitters/" + me.id + "/" + Date.now().toString(36), chosen)
          .then(function (path) {
            if (!path) throw new Error("The photo didn't upload. Please check your signal, or try a different photo.");
            return rpc("set_my_sitter_photo", { p_path: path }).then(function (old) {
              // Tidy up the previous photo if it was one uploaded here (older ones are kept for the admin).
              if (old && old !== path && old.indexOf("sitters/" + me.id + "/") === 0) {
                fetch(URL_ + "/storage/v1/object/sitter-photos/" + old.split("/").map(encodeURIComponent).join("/"),
                  { method: "DELETE", headers: { apikey: KEY, Authorization: "Bearer " + s.access_token } }).catch(function () {});
              }
              me.photo_path = path;
            });
          });
      }).then(function () {
        close(); showAvatar(me);
        setStatus("app-status", "Your new photo is saved. Owners will see it from now on.", "ok");
      }).catch(function (err) {
        msg.className = "save-msg err"; msg.textContent = err.message;
      }).then(function () { busy(btn, false); });
    });
    box.appendChild(form);
  }

  // ---------------------------------------------------------------- render
  function render() {
    var today = todayStr();
    var now = sittings.filter(function (b) { return b.end_date >= today && b.status !== "completed"; });
    var past = sittings.filter(function (b) { return !(b.end_date >= today && b.status !== "completed"); }).reverse();
    fill($("list-now"), now, "No upcoming sittings yet. We'll let you know as soon as you're matched with a booking.");
    fill($("list-past"), past, "Nothing here yet.");
  }
  function fill(box, rows, empty) {
    box.textContent = "";
    if (!rows.length) { box.appendChild(h("p", { class: "empty", text: empty })); return; }
    rows.forEach(function (b) { box.appendChild(card(b)); });
  }

  function statusBadge(b) {
    if (b.status === "paid") return h("span", { class: "badge s-paid", text: "Confirmed" });
    if (b.status === "completed") return h("span", { class: "badge s-completed", text: "Completed" });
    return h("span", { class: "badge s-new", text: "Awaiting confirmation" });
  }

  function card(b) {
    var where = b.suburb_slug ? (AREAS[b.suburb_slug] || b.suburb_slug) : (b.area_other || "");
    var c = h("article", { class: "panel sitting" },
      h("div", { class: "sitting-head" },
        h("div", null,
          h("h3", { text: (SERVICES[b.service_code] || b.service_code) + " in " + where }),
          h("p", { class: "muted", text: fmtDate(b.start_date) + " to " + fmtDate(b.end_date) + (b.sitter_payout != null ? " · You earn " + rand(b.sitter_payout) : "") +
            (b.sitter_paid_at ? " · Paid " + fmtDate(String(b.sitter_paid_at).slice(0, 10)) : "") })),
        statusBadge(b)));

    if (!b.confirmed) {
      c.appendChild(h("p", { class: "muted small", text: "The address, owner's details, pets and vet show here once the owner has paid and the booking is confirmed." }));
      return c;
    }

    // Owner and address
    var wa = b.whatsapp_ok !== false && waNumber(b.owner_phone);
    c.appendChild(h("div", { class: "contact-row" },
      b.owner_phone ? h("a", { class: "btn-small btn-ghost-dark", href: "tel:" + String(b.owner_phone).replace(/\s/g, "") }, "Call " + (b.owner_first_name || "owner")) : null,
      wa ? h("a", { class: "btn-small btn-wa", href: "https://wa.me/" + wa, target: "_blank", rel: "noopener" }, "WhatsApp " + (b.owner_first_name || "owner")) : null,
      b.street_address || b.address_lat != null ? h("a", { class: "btn-small btn-ghost-dark", target: "_blank", rel: "noopener",
        href: b.address_lat != null ? maps(b.address_lat + "," + b.address_lon) : maps(b.street_address) }, "Directions") : null));
    var facts = h("dl", { class: "facts" });
    [["Owner", b.owner_first_name], ["Owner's rating from sitters", b.owner_rating != null ? Number(b.owner_rating).toFixed(1) + " out of 5 (" + b.owner_rating_count + " ratings)" : ""],
      ["Address", b.street_address], ["Care notes", b.pet_details], ["Other notes", b.notes]]
      .forEach(function (p) { if (p[1]) { facts.appendChild(h("dt", { text: p[0] })); facts.appendChild(h("dd", { text: p[1] })); } });
    c.appendChild(facts);

    // Pets
    var list = Array.isArray(b.pets) ? b.pets : [];
    if (list.length) {
      c.appendChild(h("h4", { text: "Pets" }));
      c.appendChild(h("div", { class: "pet-rows" }, list.map(function (p) {
        var thumb = h("span", { class: "thumb thumb-empty", text: String(p.name || "?").charAt(0).toUpperCase() });
        if (p.photo_path) loadPhoto("pet-photos", p.photo_path, thumb, p.name);
        return h("div", { class: "pet-row" }, thumb,
          h("div", null, h("strong", { text: p.name || "Unnamed" }),
            h("span", { class: "muted", text: " · " + [PET_TYPE[p.type] || p.type, p.age].filter(Boolean).join(" · ") })));
      })));
    }

    // Vet
    if (b.vet_name || b.vet_phone || b.vet_address) {
      c.appendChild(h("h4", { text: "Vet, for emergencies" }));
      c.appendChild(h("p", null, [b.vet_name, b.vet_address].filter(Boolean).join(", ")));
      c.appendChild(h("div", { class: "contact-row" },
        b.vet_phone ? h("a", { class: "btn-small btn-ghost-dark", href: "tel:" + String(b.vet_phone).replace(/\s/g, "") }, "Call the vet") : null,
        b.vet_address || b.vet_name ? h("a", { class: "btn-small btn-ghost-dark", target: "_blank", rel: "noopener", href: maps([b.vet_name, b.vet_address].filter(Boolean).join(", ")) }, "Vet directions") : null));
    }

    // Check-in
    var today = todayStr();
    var open = b.status === "paid" && today >= addDays(b.start_date, -1) && today <= addDays(b.end_date, 1);
    if (open) c.appendChild(checkInForm(b));
    else if (b.status === "paid") c.appendChild(h("p", { class: "muted small", text: "Check-ins open on " + fmtDate(addDays(b.start_date, -1)) + "." }));

    // Past check-ins
    var cis = Array.isArray(b.checkins) ? b.checkins : [];
    if (cis.length) {
      c.appendChild(h("h4", { text: "Check-ins (" + cis.length + ")" }));
      c.appendChild(h("div", { class: "checkin-list" }, cis.map(function (ci) {
        var thumb = null;
        if (ci.photo_path) { thumb = h("span", { class: "thumb" }); loadPhoto("visit-photos", ci.photo_path, thumb, "check-in"); }
        return h("div", { class: "checkin" }, thumb,
          h("div", null, h("strong", { text: fmtTime(ci.created_at) }), " ", h("span", { class: "badge", text: KINDS[ci.kind] || KINDS.visit }),
            ci.kind === "late" ? null : ci.distance_m != null ? h("span", { class: "muted", text: " · " + distText(ci.distance_m) })
              : h("span", { class: "muted", text: ci.located ? " · location shared" : " · no location" }),
            ci.note ? h("div", { text: ci.note }) : null));
      })));
    }

    if (b.status === "completed") c.appendChild(rateOwner(b));
    return c;
  }

  // ---------------------------------------------------------------- rate the owner
  // 1 to 5 stars plus an optional comment, after a completed sitting. Only the
  // admin sees it; other sitters see an average once the owner has enough ratings.
  function starPicker(name, value) {
    var box = h("div", { class: "stars" });
    [5, 4, 3, 2, 1].forEach(function (n) {
      var id = name + "-" + n;
      box.appendChild(h("input", { type: "radio", name: name, id: id, value: String(n), checked: value === n }));
      box.appendChild(h("label", { for: id, title: n + (n === 1 ? " star" : " stars") }, h("span", { class: "visually-hidden", text: n + (n === 1 ? " star" : " stars") })));
    });
    return box;
  }
  function rateOwner(b, editing) {
    var who = b.owner_first_name || "the owner";
    var wrap = h("div", { class: "rate-owner" });
    if (b.my_rating && !editing) {
      wrap.appendChild(h("h4", { text: "Your rating of " + who }));
      wrap.appendChild(h("p", null, h("span", { class: "star-line", "aria-hidden": "true" }, "★★★★★".slice(0, b.my_rating),
        h("span", { class: "off", text: "★★★★★".slice(b.my_rating) })), " " + b.my_rating + " out of 5"));
      if (b.my_rating_comment) wrap.appendChild(h("p", { class: "muted small", text: "\u201C" + b.my_rating_comment + "\u201D" }));
      wrap.appendChild(h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { wrap.replaceWith(rateOwner(b, true)); } }, "Change my rating"));
      return wrap;
    }
    var name = "rate-" + b.id;
    var stars = starPicker(name, b.my_rating || 0);
    var note = h("textarea", { id: name + "-note", maxlength: "1000", rows: "2", placeholder: "Optional. For example: clear instructions, pets as described, easy to reach." });
    note.value = b.my_rating_comment || "";
    var msg = h("span", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn-small btn-solid", type: "submit" }, "Save rating");
    var form = h("form", { class: "rate-form" },
      h("fieldset", { class: "stars-field" }, h("legend", { text: "How was it working with " + who + "?" }), stars),
      h("label", { class: "small", for: name + "-note", text: "Comment (only Fur Kids Home sees this)" }), note,
      h("div", { class: "save-row" }, btn, b.my_rating ? h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { form.parentNode.replaceWith(rateOwner(b)); } }, "Cancel") : null, msg));
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var picked = form.querySelector("input[name='" + name + "']:checked");
      if (!picked) { msg.className = "save-msg err"; msg.textContent = "Please choose 1 to 5 stars."; return; }
      btn.disabled = true; msg.className = "save-msg"; msg.textContent = "Saving...";
      rpc("rate_my_customer", { p_booking: b.id, p_rating: Number(picked.value), p_comment: note.value.trim() || null })
        .then(function () {
          b.my_rating = Number(picked.value); b.my_rating_comment = note.value.trim() || null;
          var fresh = rateOwner(b); fresh.appendChild(h("p", { class: "save-msg ok", role: "status", text: "Thank you. Your rating is saved." }));
          wrap.replaceWith(fresh);
        })
        .catch(function (err) { msg.className = "save-msg err"; msg.textContent = err.message; btn.disabled = false; });
    });
    wrap.appendChild(h("h4", { text: b.my_rating ? "Change your rating of " + who : "Rate " + who }));
    wrap.appendChild(h("p", { class: "muted small", text: "Only Fur Kids Home sees your rating. Other sitters only see an average once an owner has a few ratings." }));
    wrap.appendChild(form);
    return wrap;
  }

  function distText(m) {
    if (m <= 150) return "at the house";
    return m < 1000 ? m + " m from the house" : (m / 1000).toFixed(1) + " km from the house";
  }

  // How to switch location on, for the warning in the update box.
  var LOCATION_HELP = "To switch it on: on an iPhone, open Settings > Privacy & Security > Location Services, make sure it's on, " +
    "then tap Safari Websites and choose While Using the App (and turn on Precise Location). On Android, open Chrome, tap the " +
    "three dots > Settings > Site settings > Location, and allow this site. Then try again.";

  function getLocation() {
    return new Promise(function (resolve) {
      if (!navigator.geolocation) { resolve(null); return; }
      navigator.geolocation.getCurrentPosition(
        function (p) { resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy || 0) }); },
        function () { resolve(null); },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    });
  }

  // The kinds of update a sitter can send. Owners and the admin see them in
  // their portals; nothing goes out on WhatsApp.
  var KINDS = { visit: "Visit update", arrived: "Arrived at the house", fed: "Fed", walked: "Walked",
    meds: "Medicine given", all_well: "All well", done: "Leaving the house", late: "Running late" };
  // One-tap buttons, in the order a visit usually goes.
  var QUICK = [["arrived", "Arrived at the house"], ["fed", "Fed"], ["walked", "Walked"], ["meds", "Medicine given"],
    ["all_well", "All well"], ["done", "Leaving the house"], ["late", "Running late"]];

  function checkInForm(b) {
    var note = h("textarea", { maxlength: "1000", placeholder: "Optional, e.g. Bella ate everything, 20 minute walk, water bowls topped up." });
    // Two ways to add a photo: "Take photo" opens the phone camera straight away,
    // "Choose from gallery" picks one already taken. Big photos are shrunk before upload.
    var cam = h("input", { type: "file", accept: "image/*", capture: "environment", class: "visually-hidden", id: "ci-cam-" + b.id });
    var gal = h("input", { type: "file", accept: "image/*", class: "visually-hidden", id: "ci-gal-" + b.id });
    var pnote = h("span", { class: "hint pet-photo-note" });
    var preview = h("img", { class: "pet-preview", alt: "", hidden: true });
    var chosen = null;
    var clear = h("button", { class: "btn-small btn-ghost-dark", type: "button", hidden: true }, "Remove photo");
    function clearPhoto() {
      cam.value = ""; gal.value = ""; chosen = null; preview.hidden = true; pnote.textContent = ""; clear.hidden = true;
    }
    function picked(input, other) {
      other.value = "";
      chosen = window.FKH_PHOTOS.check(input, pnote, preview) && input.files && input.files[0] ? input.files[0] : null;
      clear.hidden = !chosen;
    }
    cam.addEventListener("change", function () { picked(cam, gal); });
    gal.addEventListener("change", function () { picked(gal, cam); });
    clear.addEventListener("click", clearPhoto);
    var photoRow = h("div", { class: "photo-buttons" },
      cam, h("label", { for: cam.id, class: "btn-small btn-solid" }, "Take photo"),
      gal, h("label", { for: gal.id, class: "btn-small btn-ghost-dark" }, "Choose from gallery"),
      clear);
    var bad = flash[b.id] && flash[b.id].indexOf(LOCATION_HELP) !== -1;
    var msg = h("p", { class: "save-msg" + (flash[b.id] ? (bad ? " err" : " ok") : ""), role: "status", text: flash[b.id] || "" });
    delete flash[b.id];
    var btn = h("button", { class: "btn btn-primary btn-block", type: "submit" }, "Send photo and note");
    var quick = QUICK.map(function (q) {
      var qb = h("button", { class: "btn-small " + (q[0] === "late" ? "btn-ghost-dark status-late" : "btn-solid"), type: "button" }, q[1]);
      qb.addEventListener("click", function () { send(q[0], qb); });
      return qb;
    });
    var all = quick.concat([btn]);
    // Warn straight away if the phone is set to never share location.
    var locWarn = h("p", { class: "save-msg err", hidden: true, text: "Your phone isn't sharing your location, so the owner can't see you were at the house. " + LOCATION_HELP });
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: "geolocation" }).then(function (st) {
        function upd() { locWarn.hidden = st.state !== "denied"; }
        upd(); st.onchange = upd;
      }).catch(function () {});
    }
    var form = h("form", { class: "edit-box checkin-form" },
      h("h4", { text: "Update the owner" }),
      h("p", { class: "muted small", text: "Tap a button and the owner and Fur Kids see it in their portal straight away, with the time. No WhatsApp is sent. A photo or note you've added below goes with it." }),
      locWarn,
      h("div", { class: "status-grid" }, quick),
      h("div", { class: "field" }, h("span", { class: "field-label", text: "Photo (recommended)" }), photoRow, pnote, preview),
      h("div", { class: "field" }, h("label", { text: "Note" }), note),
      btn, msg);

    function send(k, used) {
      var label = used.textContent;
      all.forEach(function (x) { x.disabled = true; });
      used.textContent = k === "late" ? "Sending..." : "Getting your location...";
      msg.className = "save-msg"; msg.textContent = "";
      var loc;
      // Running late: you're not at the house yet, so no location is taken.
      (k === "late" ? Promise.resolve(null) : getLocation()).then(function (l) {
        loc = l;
        var f = chosen;
        if (!f) return null;
        used.textContent = "Uploading photo...";
        return fresh().then(function (s) {
          return window.FKH_PHOTOS.upload({ url: URL_, headers: function () { return { apikey: KEY, Authorization: "Bearer " + s.access_token }; } },
            "visit-photos", "checkins/" + b.id + "/" + Date.now(), f);
        });
      }).then(function (path) {
        used.textContent = "Sending...";
        return rpc("sitter_check_in", {
          p_booking: b.id, p_lat: loc ? loc.lat : null, p_lon: loc ? loc.lon : null,
          p_accuracy: loc ? loc.acc : null, p_note: note.value.trim() || null, p_photo_path: path || null, p_kind: k
        });
      }).then(function (id) {
        notify(id);
        note.value = ""; clearPhoto();
        flash[b.id] = "\u201c" + KINDS[k] + "\u201d sent at " + new Date().toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" }) +
          (loc || k === "late" ? ". The owner can see it in their portal." : ", but without your location. " + LOCATION_HELP);
        return refresh();
      }).catch(function (err) {
        msg.className = "save-msg err"; msg.textContent = err.message;
      }).then(function () { all.forEach(function (x) { x.disabled = false; }); used.textContent = label; });
    }
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!note.value.trim() && !chosen) { msg.className = "save-msg err"; msg.textContent = "Add a photo or a note first, or tap one of the buttons above."; return; }
      send("visit", btn);
    });
    return form;
  }

  // Ask the server to email the admin and owner. Does nothing until email is set up.
  function notify(checkinId) {
    if (!checkinId) return;
    fresh().then(function (s) {
      return fetch(URL_ + "/functions/v1/notify-checkin", {
        method: "POST",
        headers: { apikey: KEY, Authorization: "Bearer " + s.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ checkin_id: checkinId })
      });
    }).catch(function () { /* email is optional */ });
  }

  start();
})();
