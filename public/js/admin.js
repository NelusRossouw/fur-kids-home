/* Fur Kids Home Sitters - admin dashboard (/admin/).

   Talks to Supabase directly with the publishable (anon) key plus the signed-in
   user's access token. Row Level Security does the real protection: only a login
   whose public.profiles.role is 'admin' can read or change the intake tables.
   Nothing here is secret, and no secret key is ever used in the browser.

   Every value that came from a website visitor is shown with textContent, never
   as HTML, so a form submission can't inject script into this page. */
(function () {
  "use strict";

  var C = window.FKH_CONFIG || {};
  var S = window.FKH_SETTINGS || {};
  // Public address for links sent to owners and sitters (see siteUrl in settings.js).
  var SITE = (S.siteUrl || location.origin).replace(/\/+$/, "");
  var URL_ = (C.supabaseUrl || "").replace(/\/+$/, "");
  var KEY = C.supabaseAnonKey || "";
  var SESSION_KEY = "fkh-admin-session";

  var BOOKING_STATUSES = ["new", "contacted", "matched", "quoted", "paid", "completed", "cancelled", "spam"];
  var SITTER_STATUSES = ["applied", "interviewing", "approved", "paused", "rejected", "spam"];
  var PET_LABELS = { dog: "Dogs", cat: "Cats", bird: "Birds", small_pet: "Small pets", fish: "Fish", other: "Other" };
  var CHECKS = [
    ["id_checked_at", "ID checked"],
    ["references_checked_at", "References checked"],
    ["interviewed_at", "Interviewed"],
    ["criminal_check_at", "Criminal record check"]
  ];

  var state = {
    session: null,
    tab: "bookings",
    filter: { bookings: "open", sitters: "open", messages: "open", customers: "all", reviews: "pending", ratings: "all" },
    search: "",
    bookings: [], sitters: [], messages: [], checkins: [], customers: [],
    customersReady: false,                     // false until the customers SQL has been run
    reviews: [], reviewsReady: false,          // owner reviews (false until the reviews SQL has been run)
    ratings: [], ratingsReady: false,          // sitters' ratings of owners (false until the ratings SQL has been run)
    suburbs: {}, services: {},
    serviceRows: [], extras: [], rates: null,  // Rates tab (null until the rates SQL has been run)
    banks: null,                               // sitter bank details by sitter id (null until that SQL has been run)
    unavail: [], unavailReady: false           // sitters' days off (false until the sitter availability SQL has been run)
  };

  // ---------------------------------------------------------------- helpers
  function $(id) { return document.getElementById(id); }

  // h("div", {class: "x", onclick: fn}, child, "text", [more])
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else if (k === "checked" || k === "selected" || k === "disabled") el[k] = !!v;
      else el.setAttribute(k, v === true ? "" : v);
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(el, x); }); return; }
    el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
  }
  function show(id) {
    ["view-noconfig", "view-login", "view-denied", "view-app"].forEach(function (v) {
      $(v).classList.toggle("hidden", v !== id);
    });
  }

  function fmtDate(d) {
    if (!d) return "";
    var dt = new Date(d.length === 10 ? d + "T12:00:00" : d);
    if (isNaN(dt)) return d;
    return dt.toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" });
  }
  function fmtDateTime(d) {
    if (!d) return "";
    var dt = new Date(d);
    return dt.toLocaleString("en-ZA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }
  function dateInput(ts) { // timestamptz -> yyyy-mm-dd in local time
    if (!ts) return "";
    var d = new Date(ts);
    if (isNaN(d)) return "";
    var m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }
  function dateToTs(v) { return v ? v + "T12:00:00+02:00" : null; } // midday SAST, so the date never shifts
  function rand(n) {
    if (n == null || n === "") return "";
    return "R" + Number(n).toLocaleString("en-ZA", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }
  function nights(a, b) {
    var ms = new Date(b + "T12:00:00") - new Date(a + "T12:00:00");
    return Math.round(ms / 86400000);
  }
  function today() { return dateInput(new Date().toISOString()); }
  // Service areas (js/areas.js): "Walmer, Gqeberha", or the typed area.
  var AR = window.FKHAreas;
  function suburbName(slug, other) { return AR.label(slug, other) || (slug ? (state.suburbs[slug] || slug) : (other || "")); }
  function bookingTown(b) { return b.town_slug || AR.townOf(b.suburb_slug) || null; }
  function sitterHomeTown(s) { return s.home_town_slug || AR.townOf(s.home_suburb_slug) || null; }
  // Towns a sitter covers: the towns they ticked, plus the towns of any suburbs they ticked.
  function sitterTowns(s) {
    var out = (s.towns_covered || []).slice();
    (s.suburbs_covered || []).forEach(function (x) { var t = AR.townOf(x); if (t && out.indexOf(t) === -1) out.push(t); });
    return out;
  }
  function sitterCovers(s, b) {
    var t = bookingTown(b);
    // Sitters from before towns existed: their suburbs still count, and their towns are worked out from them.
    var sc = { suburbs_covered: s.suburbs_covered, towns_covered: (s.towns_covered && s.towns_covered.length) ? s.towns_covered : sitterTowns(s) };
    return AR.covers(sc, { suburb_slug: b.suburb_slug, town_slug: t });
  }
  // "Gqeberha (Walmer, Charlo), Jeffreys Bay"
  function coverText(s) {
    var subs = s.suburbs_covered || [], out = [], done = {};
    sitterTowns(s).forEach(function (t) {
      var mine = subs.filter(function (x) { return AR.townOf(x) === t; });
      mine.forEach(function (x) { done[x] = true; });
      var whole = (s.towns_covered || []).indexOf(t) !== -1;
      out.push(AR.shortTown(t) + (mine.length ? " (" + mine.map(function (x) { return (AR.suburb(x) || {}).name || x; }).join(", ") + ")" : whole ? "" : ""));
    });
    subs.forEach(function (x) { if (!done[x]) out.push(state.suburbs[x] || x); });
    return out.join(", ");
  }
  function rateText(s) {
    var p = [["rate_visit_from", "visit"], ["rate_day_from", "day (2 visits)"], ["rate_night_from", "night"]]
      .filter(function (k) { return s[k[0]] != null; }).map(function (k) { return "from " + rand(s[k[0]]) + " a " + k[1]; });
    return p.join(" · ");
  }
  function townFilterFits(r, tab) {
    var t = state.townFilter;
    if (!t) return true;
    if (tab === "bookings") return bookingTown(r) === t;
    if (tab === "sitters") return sitterHomeTown(r) === t || sitterTowns(r).indexOf(t) !== -1;
    return true;
  }
  function serviceName(code) { return state.services[code] || code; }
  function pets(list) { return (list || []).map(function (p) { return PET_LABELS[p] || p; }).join(", "); }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  // South African numbers: 082 123 4567 -> 27821234567
  function waNumber(phone) {
    var d = String(phone || "").replace(/\D/g, "");
    if (d.indexOf("00") === 0) d = d.slice(2);
    if (d.charAt(0) === "0") d = "27" + d.slice(1);
    return d.length >= 10 ? d : "";
  }
  function waLink(phone, text) {
    var n = waNumber(phone);
    return n ? "https://wa.me/" + n + (text ? "?text=" + encodeURIComponent(text) : "") : "";
  }
  function firstName(n) { return String(n || "").trim().split(/\s+/)[0]; }

  // ---------------------------------------------------------------- auth
  function saveSession(s) {
    state.session = s;
    try { if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s)); else localStorage.removeItem(SESSION_KEY); } catch (e) { /* private mode */ }
  }
  function loadSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; }
  }
  function authCall(grant, body) {
    return fetch(URL_ + "/auth/v1/token?grant_type=" + grant, {
      method: "POST",
      headers: { apikey: KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) {
          var err = new Error(j.error_description || j.msg || j.message || "Sign in failed");
          err.status = r.status; // the server answered: not just a dropped connection
          throw err;
        }
        j.expires_at = j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600);
        return j;
      });
    }, function () { throw new Error(OFFLINE); });
  }
  // Keeps the admin signed in: the sign-in renews itself in the background and is
  // only dropped when Supabase says it's no longer valid (not when the internet
  // drops for a moment). Other open admin tabs share the newest sign-in.
  var OFFLINE = "Couldn't reach the server. Check your internet connection and try again.";
  var renewing = null;
  function adoptStored() {
    var st = loadSession(), cur = state.session;
    if (st && st.refresh_token && (!cur || (st.refresh_token !== cur.refresh_token && st.expires_at >= cur.expires_at))) {
      if (cur && cur.user && !st.user) st.user = cur.user;
      state.session = st;
    }
  }
  function ensureFresh(force) {
    adoptStored();
    var s = state.session;
    if (!s) return Promise.reject(new Error("Signed out"));
    if (!force && s.expires_at - 300 > Date.now() / 1000) return Promise.resolve(s);
    if (renewing) return renewing;
    var used = s.refresh_token, user = s.user;
    renewing = authCall("refresh_token", { refresh_token: used }).then(function (n) {
      if (!n.user) n.user = user;
      saveSession(n); renewing = null; return n;
    }, function (e) {
      renewing = null;
      adoptStored(); // another tab may have just renewed it
      if (state.session && state.session.refresh_token !== used) return state.session;
      if (e.status) saveSession(null); // Supabase turned it down: sign in again
      throw e;
    });
    return renewing;
  }
  function signOut() {
    var s = state.session;
    saveSession(null);
    if (s) fetch(URL_ + "/auth/v1/logout", { method: "POST", headers: { apikey: KEY, Authorization: "Bearer " + s.access_token } }).catch(function () {});
    $("who").textContent = "";
    $("signout").classList.add("hidden");
    show("view-login");
  }

  // ---------------------------------------------------------------- REST
  function api(path, opts, retried) {
    opts = opts || {};
    return ensureFresh(retried).then(function (s) {
      var headers = { apikey: KEY, Authorization: "Bearer " + s.access_token, "Content-Type": "application/json" };
      if (opts.prefer) headers.Prefer = opts.prefer;
      return fetch(URL_ + "/rest/v1/" + path, { method: opts.method || "GET", headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined })
        .catch(function () { throw new Error(OFFLINE); });
    }).then(function (r) {
      if (r.status === 401 && !retried) return api(path, opts, true); // renew once and try again
      if (r.status === 401) { signOut(); throw new Error("Your sign-in expired. Please sign in again."); }
      return r.text().then(function (t) {
        var j = t ? JSON.parse(t) : null;
        if (!r.ok) throw new Error((j && (j.message || j.hint)) || ("Request failed (" + r.status + ")"));
        return j;
      });
    });
  }
  function patch(table, id, body) {
    return api(table + "?id=eq." + encodeURIComponent(id), { method: "PATCH", body: body, prefer: "return=representation" })
      .then(function (rows) {
        if (!rows || !rows.length) throw new Error("Not saved. Is this login an admin?");
        return rows[0];
      });
  }

  // ---------------------------------------------------------------- start
  function start() {
    if (!URL_ || !KEY || URL_.indexOf("YOUR-") !== -1) { show("view-noconfig"); return; }
    $("login-form").addEventListener("submit", onLogin);
    $("signout").addEventListener("click", signOut);
    $("refresh").addEventListener("click", loadAll);
    $("export").addEventListener("click", exportCsv);
    $("add-new").addEventListener("click", function () { openNew(state.tab); });
    $("search").addEventListener("input", function (e) { state.search = e.target.value.trim().toLowerCase(); renderList(); });
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (t) {
      t.addEventListener("click", function () { setTab(t.getAttribute("data-tab")); });
    });
    var s = loadSession();
    if (s && s.refresh_token) { state.session = s; afterLogin(); } else show("view-login");
    window.addEventListener("storage", function (e) {
      if (e.key === SESSION_KEY && !e.newValue && state.session) signOut(); // signed out in another tab
    });
  }

  function onLogin(e) {
    e.preventDefault();
    var st = $("login-status");
    st.classList.remove("show");
    var btn = e.target.querySelector("button");
    btn.disabled = true; btn.textContent = "Signing in...";
    authCall("password", { email: $("login-email").value.trim(), password: $("login-password").value })
      .then(function (s) { saveSession(s); $("login-password").value = ""; afterLogin(); })
      .catch(function (err) { st.textContent = err.message; st.classList.add("show"); })
      .then(function () { btn.disabled = false; btn.textContent = "Sign in"; });
  }

  function afterLogin() {
    ensureFresh().then(function (s) {
      var u = s.user || {};
      return api("profiles?select=role&id=eq." + encodeURIComponent(u.id)).then(function (rows) {
        $("who").textContent = u.email || "";
        $("signout").classList.remove("hidden");
        if (!rows || !rows.length || rows[0].role !== "admin") { show("view-denied"); return; }
        show("view-app");
        return loadAll();
      });
    }).catch(function (err) {
      if (state.session && err.message === OFFLINE) {
        // Still signed in, just no connection: try again when it's back.
        window.addEventListener("online", afterLogin, { once: true });
        err = new Error(OFFLINE + " You're still signed in: this page carries on once you're back online.");
      }
      show("view-login");
      var st = $("login-status");
      st.textContent = err.message; st.classList.add("show");
    });
  }

  function status(msg, kind) {
    var st = $("app-status");
    st.className = "form-status" + (msg ? " show " + (kind || "info") : "");
    st.textContent = msg || "";
  }

  function loadAll() {
    status("Loading...", "info");
    return Promise.all([
      api("suburbs?select=slug,name&order=name"),
      api("service_types?select=*&order=sort_order,id"),
      api("booking_requests?select=*&order=created_at.desc&limit=1000"),
      api("sitter_applications?select=*&order=created_at.desc&limit=1000"),
      api("contact_messages?select=*&order=created_at.desc&limit=1000"),
      // Check-ins come from the sitter portal; an empty list if that isn't set up yet.
      api("checkins?select=*&order=created_at.desc&limit=2000").catch(function () { return []; }),
      // Rates: empty until the rates SQL has been run.
      api("rate_settings?select=*&id=eq.1").catch(function () { return []; }),
      api("price_extras?select=*&order=sort_order,id").catch(function () { return []; }),
      api("sitter_bank_accounts?select=*").catch(function () { return null; }),
      api("customers?select=*&order=created_at.desc&limit=5000").catch(function () { return null; }),
      api("owner_reviews?select=*&order=created_at.desc&limit=2000").catch(function () { return null; }),
      api("message_templates?select=*&order=sort_order,id").catch(function () { return null; }),
      api("customer_ratings?select=*&order=created_at.desc&limit=5000").catch(function () { return null; }),
      // Sitters' days off: null until the sitter availability SQL has been run.
      api("sitter_unavailable_days?select=*&order=start_date&limit=5000").catch(function () { return null; }),
      // Service areas (province > town > suburb): null until the service areas SQL has been run.
      Promise.all([api("provinces?select=*&order=sort_order"), api("towns?select=*&order=name"),
        api("suburbs?select=slug,name,town_slug,active&order=name")]).catch(function () { return null; })
    ]).then(function (r) {
      state.areasReady = !!r[14];
      if (r[14]) AR.setData({
        provinces: r[14][0],
        towns: r[14][1].map(function (t) { return { slug: t.slug, name: t.name, province: t.province_code, district: t.district, active: t.active }; }),
        suburbs: r[14][2].filter(function (x) { return x.town_slug; }).map(function (x) { return { slug: x.slug, name: x.name, town: x.town_slug, active: x.active }; })
      });
      state.suburbs = {}; r[0].forEach(function (s) { state.suburbs[s.slug] = s.name; });
      state.services = {}; r[1].forEach(function (s) { state.services[s.code] = s.name; });
      state.serviceRows = r[1]; state.rates = (r[6] && r[6][0]) || null; state.extras = r[7] || [];
      state.banks = r[8] ? {} : null; (r[8] || []).forEach(function (a) { state.banks[a.sitter_application_id] = a; });
      state.customersReady = !!r[9]; state.customers = r[9] || [];
      state.reviewsReady = !!r[10]; state.reviews = r[10] || [];
      state.templatesReady = !!r[11]; state.templateRows = r[11] || [];
      state.ratingsReady = !!r[12]; state.ratings = r[12] || [];
      state.unavailReady = !!r[13]; state.unavail = r[13] || [];
      state.bookings = r[2]; state.sitters = r[3]; state.messages = r[4]; state.checkins = r[5] || [];
      status("");
      render();
    }).catch(function (err) { status(err.message, "error"); });
  }

  // ---------------------------------------------------------------- derived
  function isOpenBooking(b) { return ["completed", "cancelled", "spam"].indexOf(b.status) === -1; }
  // Owed once the owner has paid: the booking is paid or completed, a payout is set, and no EFT recorded yet.
  function payoutOwed(b) { return b.sitter_payout != null && !b.sitter_paid_at && (b.status === "paid" || b.status === "completed"); }
  function sitterById(id) { return state.sitters.filter(function (s) { return s.id === id; })[0]; }
  function approvedSitters() { return state.sitters.filter(function (s) { return s.status === "approved"; }); }
  // Straight-line distance in km between two map points (null if either is missing).
  function distanceKm(aLat, aLon, bLat, bLon) {
    if (aLat == null || aLon == null || bLat == null || bLon == null) return null;
    var R = 6371, toRad = Math.PI / 180;
    var dLat = (bLat - aLat) * toRad, dLon = (bLon - aLon) * toRad;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(aLat * toRad) * Math.cos(bLat * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function sitterDistance(s, b) {
    // A missing map pin must stay "unknown" (Number(null) would be 0, a point off the coast of Africa).
    function n(v) { return v == null || v === "" ? null : Number(v); }
    return distanceKm(n(s.address_lat), n(s.address_lon), n(b.address_lat), n(b.address_lon));
  }
  function fmtKm(d) { return d == null ? "" : (d < 10 ? d.toFixed(1) : Math.round(d)) + " km"; }
  // A good fit offers the service and either lives within their travel distance
  // of the owner's address, or (with no map pin) covers the owner's town and suburb.
  function sitterFits(s, b) {
    var svc = (s.services_offered || []).indexOf(b.service_code) !== -1;
    if (!svc) return false;
    var d = b.address_lat != null && s.address_lat != null ? sitterDistance(s, b) : null;
    if (d != null && s.travel_km) return d <= s.travel_km;
    return sitterCovers(s, b);
  }

  // ---------------------------------------------------------------- pricing
  function sitterSharePct() { return state.rates ? 100 - Number(state.rates.commission_pct) : null; }
  function serviceRow(code) { return state.serviceRows.filter(function (s) { return s.code === code; })[0]; }
  // Units charged (nights, days or visits) and trips the sitter drives for this booking.
  function bookingUnits(b) {
    var n = nights(b.start_date, b.end_date);
    if (b.service_code === "house_sit") return { units: Math.max(n, 1), trips: 1, label: Math.max(n, 1) === 1 ? "night" : "nights" };
    var days = n + 1;
    var perDay = b.service_code === "drop_in_twice_daily" ? 2 : 1;
    return { units: days, trips: days * perDay, label: days === 1 ? "day" : "days" };
  }
  // Travel charge from the sitter's home to the owner's house, using the Rates settings.
  // Straight-line km, so it slightly under-counts the real drive.
  function travelFor(s, b) {
    var r = state.rates, d = s ? sitterDistance(s, b) : null;
    if (!r || d == null) return null;
    var km = Math.max(0, d - Number(r.travel_free_km)) * (r.travel_round_trip ? 2 : 1);
    var perTrip = Math.round(km * Number(r.travel_per_km));
    var t = bookingUnits(b).trips;
    return { perTrip: perTrip, trips: t, total: perTrip * t, km: km };
  }
  function fmtTravel(t) {
    if (!t) return "";
    if (!t.total) return "Free (within free km)";
    return rand(t.total) + (t.trips > 1 ? " (" + rand(t.perTrip) + " × " + t.trips + " trips)" : "");
  }
  // Suggested quote and payout: base price × units + travel. Extras are added by hand.
  function suggestPrice(s, b) {
    var svc = serviceRow(b.service_code), share = sitterSharePct();
    if (!svc || svc.price == null || share == null) return null;
    var u = bookingUnits(b), base = Number(svc.price) * u.units, tr = travelFor(s, b);
    var travel = tr ? tr.total : 0;
    var sitterTravel = state.rates.travel_to_sitter ? travel : Math.round(travel * share / 100);
    return { base: base, units: u, price: Number(svc.price), travel: travel, quote: base + travel,
      payout: Math.round(base * share / 100) + sitterTravel, share: share };
  }

  // Private photos: short-lived signed links, fetched with the admin's login.
  var signed = {};
  function signedUrl(bucket, path) {
    var k = bucket + "/" + path;
    if (signed[k]) return signed[k];
    signed[k] = ensureFresh().then(function (sess) {
      return fetch(URL_ + "/storage/v1/object/sign/" + bucket + "/" + path.split("/").map(encodeURIComponent).join("/"), {
        method: "POST",
        headers: { apikey: KEY, Authorization: "Bearer " + sess.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: 3600 })
      });
    }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        var u = j && (j.signedURL || j.signedUrl);
        if (!u) { delete signed[k]; return null; }
        return /^https?:/.test(u) ? u : URL_ + "/storage/v1" + u;
      }).catch(function () { delete signed[k]; return null; });
    return signed[k];
  }
  function photo(bucket, path, alt, cls) {
    var img = h("img", { class: cls || "thumb", alt: alt || "", hidden: true });
    if (!path) return null;
    signedUrl(bucket, path).then(function (u) {
      if (!u) return;
      img.src = u; img.hidden = false;
      img.addEventListener("click", function () { window.open(u, "_blank", "noopener"); });
    });
    return img;
  }
  var PET_TYPE = { dog: "Dog", cat: "Cat", bird: "Bird", small_pet: "Small pet", fish: "Fish", other: "Other" };
  function petList(b) {
    var list = Array.isArray(b.pets) ? b.pets : [];
    if (!list.length) return null;
    return h("div", { class: "pet-rows" }, list.map(function (p) {
      return h("div", { class: "pet-row" },
        p.photo_path ? photo("pet-photos", p.photo_path, "Photo of " + (p.name || "pet")) : h("span", { class: "thumb thumb-empty", text: (p.name || "?").charAt(0).toUpperCase() }),
        h("div", null, h("strong", { text: p.name || "Unnamed" }), h("span", { class: "muted", text: " · " + [PET_TYPE[p.type] || p.type, p.age].filter(Boolean).join(" · ") })));
    }));
  }

  var FILTERS = {
    bookings: [
      ["open", "Open", isOpenBooking],
      ["new", "New", function (b) { return b.status === "new"; }],
      ["awaiting", "Awaiting payment", function (b) { return b.status === "quoted"; }],
      ["upcoming", "Paid and upcoming", function (b) { return b.status === "paid" && b.end_date >= today(); }],
      ["owed", "Sitter payout owed", payoutOwed],
      ["all", "All", function () { return true; }]
    ].concat(BOOKING_STATUSES.slice(5).map(function (s) { return [s, cap(s), function (b) { return b.status === s; }]; })),
    sitters: [
      ["open", "To review", function (s) { return s.status === "applied" || s.status === "interviewing"; }],
      ["approved", "Approved", function (s) { return s.status === "approved"; }],
      ["all", "All", function () { return true; }]
    ].concat(["paused", "rejected", "spam"].map(function (st) { return [st, cap(st), function (s) { return s.status === st; }]; })),
    messages: [
      ["open", "Not handled", function (m) { return !m.handled; }],
      ["all", "All", function () { return true; }]
    ],
    reviews: [
      ["pending", "To approve", function (r) { return r.status === "pending"; }],
      ["approved", "On the website", function (r) { return r.status === "approved"; }],
      ["hidden", "Hidden", function (r) { return r.status === "hidden"; }],
      ["all", "All", function () { return true; }]
    ],
    ratings: [
      ["all", "All", function () { return true; }],
      ["low", "2 stars or less", function (r) { return r.rating <= 2; }],
      ["hidden", "Left out of the average", function (r) { return r.hidden; }]
    ],
    customers: [
      ["all", "All", function () { return true; }],
      ["repeat", "Booked more than once", function (c) { return customerBookings(c).length > 1; }],
      ["active", "Upcoming sitting", function (c) { return customerBookings(c).some(function (b) { return (b.status === "paid" || b.status === "quoted" || b.status === "matched") && b.end_date >= today(); }); }]
    ]
  };

  // ---------------------------------------------------------------- render
  function render() { renderTiles(); renderCounts(); renderChips(); renderList(); }
  function updateAddButton() {
    var addLabel = { bookings: "New booking", sitters: "Add sitter", customers: "Add customer" }[state.tab];
    $("add-new").hidden = !addLabel; if (addLabel) $("add-new").textContent = "+ " + addLabel;
  }

  function renderTiles() {
    var bk = state.bookings;
    var owed = bk.filter(payoutOwed);
    var owedTotal = owed.reduce(function (t, b) { return t + Number(b.sitter_payout || 0); }, 0);
    var toReview = state.sitters.filter(FILTERS.sitters[0][2]).length;
    var tiles = [
      { n: bk.filter(function (b) { return b.status === "new"; }).length, l: "New booking requests", tab: "bookings", f: "new", cls: "warn" },
      { n: bk.filter(function (b) { return b.status === "quoted"; }).length, l: "Quoted, awaiting payment", tab: "bookings", f: "awaiting" },
      { n: owed.length, l: "Sitter payouts owed", sub: owed.length ? rand(owedTotal) : "", tab: "payrun", f: "owed", cls: "money" },
      { n: toReview, l: "Sitter applications to review", tab: "sitters", f: "open", cls: "warn" }
    ];
    var box = $("tiles"); box.textContent = "";
    tiles.forEach(function (t) {
      box.appendChild(h("button", { class: "tile " + (t.cls || ""), type: "button", onclick: function () {
        state.filter[t.tab] = t.f; setTab(t.tab);
      } }, h("span", { class: "num", text: t.n }), h("span", { class: "lbl", text: t.l }), t.sub ? h("span", { class: "sub", text: t.sub }) : null));
    });
  }

  function renderCounts() {
    if ($("count-customers")) $("count-customers").textContent = state.customers.length;
    if ($("tab-customers")) $("tab-customers").hidden = !state.customersReady;
    if ($("count-reviews")) $("count-reviews").textContent = state.reviews.filter(function (r) { return r.status === "pending"; }).length;
    if ($("tab-reviews")) $("tab-reviews").hidden = !state.reviewsReady;
    if ($("tab-ratings")) $("tab-ratings").hidden = !state.ratingsReady;
    if ($("count-ratings")) $("count-ratings").textContent = state.ratings.filter(function (r) { return r.rating <= 2 && !r.hidden; }).length || "";
    $("count-bookings").textContent = state.bookings.filter(isOpenBooking).length;
    $("count-sitters").textContent = state.sitters.filter(FILTERS.sitters[0][2]).length;
    $("count-messages").textContent = state.messages.filter(function (m) { return !m.handled; }).length;
  }

  function setTab(tab) {
    state.tab = tab;
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (t) {
      t.setAttribute("aria-selected", String(t.getAttribute("data-tab") === tab));
    });
    // The list tools (filters, search, export) don't apply to the Rates screen.
    $("search").hidden = $("export").hidden = tab === "rates" || tab === "payrun" || tab === "stats" || tab === "whatsapp" || tab === "history" || tab === "calendar" || tab === "paysetup";

    renderChips(); renderList();
  }

  function renderChips() {
    updateAddButton();
    var box = $("chips"); box.textContent = "";
    if (!FILTERS[state.tab]) return;
    FILTERS[state.tab].forEach(function (f) {
      box.appendChild(h("button", { class: "chip", type: "button", "aria-pressed": String(state.filter[state.tab] === f[0]), onclick: function () {
        state.filter[state.tab] = f[0]; renderChips(); renderList();
      } }, f[1]));
    });
    if (state.tab === "bookings" || state.tab === "sitters") box.appendChild(townSelect(state.townFilter, function (v) { state.townFilter = v; renderList(); }));
  }

  function currentRows() {
    var tab = state.tab;
    var f = FILTERS[tab].filter(function (x) { return x[0] === state.filter[tab]; })[0] || FILTERS[tab][0];
    var rows = state[tab].filter(f[2]).filter(function (r) { return townFilterFits(r, tab); });
    if (state.search) {
      var q = state.search;
      rows = rows.filter(function (r) {
        return [r.full_name, r.email, r.phone, r.street_address, r.vet_name, state.tab === "customers" ? customerSearchText(r) : "", (Array.isArray(r.pets) ? r.pets.map(function (p) { return p.name; }).join(" ") : ""), suburbName(r.suburb_slug || r.home_suburb_slug, r.area_other), AR.townName(r.town_slug || r.home_town_slug || ""), r.yoco_reference, r.payment_reference, r.zoho_invoice_number]
          .join(" ").toLowerCase().indexOf(q) !== -1;
      });
    }
    return rows;
  }

  function renderList() {
    var list = $("list"); list.textContent = "";
    if (state.tab === "rates") { list.appendChild(ratesView()); return; }
    if (state.tab === "payrun") { list.appendChild(payRunView()); return; }
    if (state.tab === "stats") { list.appendChild(statsView()); return; }
    if (state.tab === "whatsapp") { list.appendChild(templatesView()); return; }
    if (state.tab === "history") { list.appendChild(historyView()); return; }
    if (state.tab === "paysetup") {
      list.appendChild(window.FKHPayments ? window.FKHPayments.setupView(payCtx()) : h("p", { class: "empty", text: "Refresh the page." }));
      return;
    }
    if (state.tab === "calendar") { list.appendChild(calendarView()); return; }
    var rows = currentRows();
    if (!rows.length) { list.appendChild(h("p", { class: "empty", text: "Nothing here yet." })); return; }
    rows.forEach(function (r) {
      var btn;
      if (state.tab === "bookings") {
        var sitter = r.matched_sitter_application_id && sitterById(r.matched_sitter_application_id);
        btn = h("button", { class: "row", type: "button" },
          h("span", { class: "title", text: r.full_name }),
          h("span", null, payoutOwed(r) ? h("span", { class: "badge owed", text: "Payout owed" }) : null, " ",
            h("span", { class: "badge s-" + r.status, text: r.status })),
          h("span", { class: "meta" },
            h("b", { text: serviceName(r.service_code) }), " in ", suburbName(r.suburb_slug, r.area_other),
            " · ", fmtDate(r.start_date), " to ", fmtDate(r.end_date),
            " · ", r.pet_count + " " + (pets(r.pet_types) || "pets").toLowerCase(),
            sitter ? " · Sitter: " + sitter.full_name : "",
            r.quoted_amount != null ? " · " + rand(r.quoted_amount) : "",
            checkinsFor(r.id).length ? " · " + checkinsFor(r.id).length + " check-ins, last " + fmtDateTime(checkinsFor(r.id)[0].created_at) : "",
            " · Received " + fmtDateTime(r.created_at)));
      } else if (state.tab === "sitters") {
        btn = h("button", { class: "row", type: "button" },
          h("span", { class: "title", text: r.full_name }),
          h("span", null, r.show_on_site && r.status === "approved" ? h("span", { class: "badge s-paid", text: "On website" }) : null, " ",
            h("span", { class: "badge s-" + r.status, text: r.status })),
          h("span", { class: "meta" },
            "Lives in ", h("b", { text: suburbName(r.home_suburb_slug, r.area_other) }),
            " · Covers ", coverText(r), r.travel_km ? " · Up to " + r.travel_km + " km" : "",
            " · ", (r.services_offered || []).map(serviceName).join(", "),
            " · Applied " + fmtDate(r.created_at)));
      } else if (state.tab === "reviews") {
        var rb = state.bookings.filter(function (x) { return x.id === r.booking_request_id; })[0] || {};
        var rs = r.sitter_application_id && sitterById(r.sitter_application_id);
        btn = h("button", { class: "row", type: "button" },
          h("span", { class: "title" }, starText(r.rating), " " + r.display_name),
          h("span", { class: "badge " + ({ pending: "s-new", approved: "s-paid", hidden: "s-cancelled" }[r.status] || ""), text: { pending: "To approve", approved: "On website", hidden: "Hidden" }[r.status] }),
          h("span", { class: "meta" }, (r.comment ? "\u201C" + String(r.comment).slice(0, 140) + (String(r.comment).length > 140 ? "..." : "") + "\u201D · " : "No comment · ") +
            (rs ? "Sitter: " + rs.full_name + " · " : "") + (rb.full_name ? rb.full_name + " · " : "") + fmtDateTime(r.created_at) +
            (r.publish_consent ? "" : " · Owner did NOT agree to it being shown")));
      } else if (state.tab === "ratings") {
        var ob = state.bookings.filter(function (x) { return x.id === r.booking_request_id; })[0] || {};
        var os = r.sitter_application_id && sitterById(r.sitter_application_id);
        var oc = r.customer_id && customerById(r.customer_id);
        btn = h("button", { class: "row", type: "button" },
          h("span", { class: "title" }, starText(r.rating), " " + (oc ? oc.full_name : (ob.full_name || "Owner"))),
          r.hidden ? h("span", { class: "badge s-cancelled", text: "Left out" }) : h("span"),
          h("span", { class: "meta" }, (r.comment ? "\u201C" + String(r.comment).slice(0, 140) + (String(r.comment).length > 140 ? "..." : "") + "\u201D · " : "No comment · ") +
            (os ? "By " + os.full_name + " · " : "") + (ob.start_date ? serviceName(ob.service_code) + ", " + fmtDate(ob.start_date) + " · " : "") + fmtDateTime(r.updated_at || r.created_at)));
      } else if (state.tab === "customers") {
        var cb = customerBookings(r), spent = customerSpent(cb), last = cb[0];
        btn = h("button", { class: "row", type: "button" },
          h("span", { class: "title", text: r.full_name }),
          h("span", null, h("span", { class: "badge" + (cb.length > 1 ? " s-paid" : ""), text: cb.length + (cb.length === 1 ? " booking" : " bookings") })),
          h("span", { class: "meta" },
            [r.email, r.phone ? "+" + r.phone : ""].filter(Boolean).join(" · "),
            customerPets(cb).length ? " · Pets: " + customerPets(cb).map(function (p) { return p.name; }).join(", ") : "",
            spent ? " · Paid " + rand(spent) : "",
            last ? " · Last: " + serviceName(last.service_code) + ", " + fmtDate(last.start_date) : ""));
      } else {
        btn = h("button", { class: "row", type: "button" },
          h("span", { class: "title", text: r.full_name }),
          h("span", { class: "badge " + (r.handled ? "s-completed" : "s-new"), text: r.handled ? "Handled" : "New" }),
          h("span", { class: "meta" }, String(r.message || "").slice(0, 140) + (String(r.message || "").length > 140 ? "..." : ""),
            " · ", fmtDateTime(r.created_at)));
      }
      btn.addEventListener("click", function () { openDetail(state.tab, r.id); });
      list.appendChild(btn);
    });
  }

  // ---------------------------------------------------------------- detail
  function field(label, input, hint) {
    var id = "f-" + Math.random().toString(36).slice(2, 8);
    input.id = id;
    return h("div", { class: "field" }, h("label", { for: id, text: label }), hint ? h("span", { class: "hint", text: hint }) : null, input);
  }
  function select(options, value) {
    var s = h("select");
    options.forEach(function (o) {
      var v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : cap(o);
      s.appendChild(h("option", { value: v, selected: v === (value == null ? "" : value) }, l));
    });
    return s;
  }
  function facts(pairs) {
    var dl = h("dl", { class: "facts" });
    pairs.forEach(function (p) {
      if (p[1] == null || p[1] === "" || (Array.isArray(p[1]) && !p[1].length)) return;
      dl.appendChild(h("dt", { text: p[0] })); dl.appendChild(h("dd", { text: p[1] }));
    });
    return dl;
  }
  function contactButtons(r, waText) {
    var wa = r.whatsapp_ok !== false && waLink(r.phone, waText);
    return h("div", { class: "contact-row" },
      wa ? h("a", { class: "btn-small btn-wa", href: wa, target: "_blank", rel: "noopener" }, "WhatsApp " + firstName(r.full_name)) : null,
      r.phone ? h("a", { class: "btn-small btn-ghost-dark", href: "tel:" + r.phone.replace(/\s/g, "") }, "Call " + r.phone) : null,
      r.email ? h("a", { class: "btn-small btn-ghost-dark", href: "mailto:" + r.email }, "Email") : null);
  }
  function saveRow(onSave) {
    var msg = h("span", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn-small btn-solid", type: "submit" }, "Save changes");
    return { el: h("div", { class: "save-row" }, btn, msg), msg: msg, btn: btn, onSave: onSave };
  }
  function wireSave(form, row, table, id, build, listName) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var body;
      try { body = build(); } catch (err) { row.msg.className = "save-msg err"; row.msg.textContent = err.message; return; }
      row.btn.disabled = true; row.msg.className = "save-msg"; row.msg.textContent = "Saving...";
      patch(table, id, body).then(function (updated) {
        var arr = state[listName];
        for (var i = 0; i < arr.length; i++) if (arr[i].id === id) arr[i] = updated;
        row.msg.className = "save-msg ok"; row.msg.textContent = "Saved";
        render();
        openDetail(listName, id, "Saved");
      }).catch(function (err) {
        row.msg.className = "save-msg err"; row.msg.textContent = err.message;
      }).then(function () { row.btn.disabled = false; });
    });
  }
  function num(v, label) {
    if (v === "" || v == null) return null;
    var n = Number(String(v).replace(/[R\s,]/g, ""));
    if (isNaN(n) || n < 0) throw new Error(label + " must be a number in rand");
    return n;
  }

  function openDetail(tab, id, savedMsg) {
    var body = $("detail-body"); body.textContent = "";
    var r = state[tab].filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    if (tab === "bookings") body.appendChild(bookingDetail(r));
    else if (tab === "sitters") body.appendChild(sitterDetail(r));
    else if (tab === "customers") body.appendChild(customerDetail(r));
    else if (tab === "reviews") body.appendChild(reviewDetail(r));
    else if (tab === "ratings") body.appendChild(ratingDetail(r));
    else body.appendChild(messageDetail(r));
    if (savedMsg) {
      var m = body.querySelector(".save-msg"); if (m) { m.className = "save-msg ok"; m.textContent = savedMsg; }
    }
    var dlg = $("detail");
    if (!dlg.open) { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
  }

  // After a completed sit: a ready-written WhatsApp or email asking the owner for a review.
  // With the reviews SQL in place it's their private link to rate the sitting on our
  // own site (then optionally Google); otherwise the Google review page.
  function reviewAsk(b) {
    var own = state.reviewsReady && b.review_token;
    var done = own && state.reviews.some(function (r) { return r.booking_request_id === b.id; });
    if (done) return h("p", { class: "small" }, h("span", { class: "badge s-paid", text: "Reviewed" }), " This owner has left a review. See the Reviews tab.");
    var link = own ? SITE + "/leave-a-review.html?t=" + b.review_token : (S.googleReviewUrl || (SITE + "/review.html"));
    var ask = own ? "If you have a minute, please rate your sitting here. It helps other pet owners and your sitter: "
      : "If you have a minute, a short Google review would help us a lot: ";
    var wa = b.whatsapp_ok !== false && waLink(b.phone, "Hi " + firstName(b.full_name) + ", thank you for choosing Fur Kids Home Sitters! " +
      "We hope your fur kids enjoyed their time with us. " + ask + link);
    var mail = "mailto:" + b.email + "?subject=" + encodeURIComponent("How did we do?") + "&body=" + encodeURIComponent(
      "Hi " + firstName(b.full_name) + ",\n\nThank you for choosing Fur Kids Home Sitters! " + ask + "\n" + link + "\n\nThank you,\nFur Kids Home Sitters");
    return h("div", { class: "contact-row" },
      wa ? h("a", { class: "btn-small btn-solid", href: wa, target: "_blank", rel: "noopener" }, "Ask for a review on WhatsApp") : null,
      h("a", { class: "btn-small btn-ghost-dark", href: mail }, "Ask for a review by email"));
  }

  // Every approved sitter with their approximate (straight-line) distance from
  // the owner's house, nearest first, flagging anyone outside their own range.
  function nearestSitters(b, approved, choose) {
    var box = h("div", null, h("h3", { text: "Sitters by distance" }));
    if (!approved.length) { box.appendChild(h("p", { class: "muted", text: "No approved sitters yet." })); return box; }
    if (b.address_lat == null) box.appendChild(h("p", { class: "muted small",
      text: "This owner didn't pick an address from the lookup, so distances can't be worked out. Sitters are matched on the towns and suburbs they cover instead." }));
    var rows = approved.map(function (s) {
      var d = sitterDistance(s, b);
      return { s: s, d: d, svc: (s.services_offered || []).indexOf(b.service_code) !== -1,
        out: d != null && s.travel_km ? d > s.travel_km : null };
    }).sort(function (x, y) { return (x.d == null ? 1e9 : x.d) - (y.d == null ? 1e9 : y.d); });
    var table = h("table", { class: "dist-table" },
      h("thead", null, h("tr", null, h("th", { text: "Sitter" }), h("th", { text: "Distance" }), h("th", { text: "Travels" }), h("th", { text: "Their rate" }), state.rates ? h("th", { text: "Travel charge" }) : null, state.reviewsReady ? h("th", { text: "Rating" }) : null, h("th", { text: "Fit" }), h("th"))),
      h("tbody", null, rows.map(function (r) {
        var flags = [];
        if (!r.svc) flags.push(h("span", { class: "badge s-cancelled", text: "Doesn't offer " + serviceName(b.service_code).toLowerCase() }));
        if (r.out === true) flags.push(h("span", { class: "badge owed", text: "Outside their range" }));
        if (r.out === false && r.svc) flags.push(h("span", { class: "badge s-paid", text: "In range" }));
        if (r.out === null && r.svc) flags.push(h("span", { class: "badge", text: sitterCovers(r.s, b) ? "Covers this area" : "Check area" }));
        return h("tr", { class: r.s.id === b.matched_sitter_application_id ? "current" : null },
          h("td", { text: r.s.full_name }),
          h("td", { text: r.d == null ? "Unknown" : "≈ " + fmtKm(r.d) }),
          h("td", { text: r.s.travel_km ? r.s.travel_km + " km" : "Not given" }),
          h("td", { text: (function (k) { return r.s[k] != null ? "from " + rand(r.s[k]) : "Not given"; })(b.service_code === "house_sit" ? "rate_night_from" : b.service_code === "drop_in_twice_daily" ? "rate_day_from" : "rate_visit_from") }),
          state.rates ? h("td", { text: r.d == null ? "Unknown" : fmtTravel(travelFor(r.s, b)) }) : null,
          state.reviewsReady ? h("td", { text: (function (x) { return x.n ? x.avg.toFixed(1) + " ★ (" + x.n + ")" : "None yet"; })(sitterRating(r.s.id)) }) : null,
          h("td", null, h("div", { class: "flags" }, flags)),
          h("td", null, h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { choose(r.s.id); } }, "Choose")));
      })));
    box.appendChild(h("div", { class: "table-scroll" }, table));
    box.appendChild(h("p", { class: "muted small", text: "Distances are approximate, measured in a straight line between the two addresses. Driving distance is usually a bit further." }));
    return box;
  }

  var CHECKIN_KINDS = { visit: "Visit update", arrived: "Arrived at the house", fed: "Fed", walked: "Walked", meds: "Medicine given", all_well: "All well", done: "Leaving the house", late: "Running late" };
  function checkinsFor(id) { return state.checkins.filter(function (c) { return c.booking_request_id === id; }); }
  function checkinList(b) {
    var list = checkinsFor(b.id);
    if (!list.length) return b.status === "paid" || b.status === "completed"
      ? [h("h3", { text: "Check-ins" }), h("p", { class: "muted", text: "No check-ins yet. The sitter checks in from the sitter portal at each visit." })] : null;
    return [h("h3", { text: "Check-ins (" + list.length + ")" }), h("div", { class: "checkin-list" }, list.map(function (c) {
      var where = c.distance_m == null ? (c.lat != null ? "location recorded" : "no location")
        : c.distance_m <= 150 ? "at the house" : (c.distance_m < 1000 ? c.distance_m + " m" : (c.distance_m / 1000).toFixed(1) + " km") + " from the house";
      return h("div", { class: "checkin" },
        c.photo_path ? photo("visit-photos", c.photo_path, "Check-in photo") : null,
        h("div", null,
          h("strong", { text: fmtDateTime(c.created_at) }),
          " ", h("span", { class: "badge", text: CHECKIN_KINDS[c.kind] || CHECKIN_KINDS.visit }),
          c.kind === "late" ? null : [" ", h("span", { class: c.distance_m != null && c.distance_m > 500 ? "badge owed" : "muted", text: where })],
          c.lat != null ? [" ", h("a", { href: "https://www.google.com/maps/search/?api=1&query=" + c.lat + "," + c.lon, target: "_blank", rel: "noopener" }, "map")] : null,
          c.note ? h("div", { text: c.note }) : null));
    }))];
  }

  // What js/admin-payments.js needs from this page.
  function payCtx() {
    return { h: h, facts: facts, field: field, rand: rand, fmtDate: fmtDate, fmtDateTime: fmtDateTime, today: today,
      waLink: waLink, firstName: firstName, serviceName: serviceName, api: api, patch: patch, url: URL_, key: KEY,
      token: function () { return ensureFresh().then(function (s) { return s.access_token; }); } };
  }
  function bookingDetail(b) {
    var n = nights(b.start_date, b.end_date);
    var length = b.service_code === "house_sit" ? n + (n === 1 ? " night" : " nights") : (n + 1) + ((n + 1) === 1 ? " day" : " days");
    var sitter = b.matched_sitter_application_id && sitterById(b.matched_sitter_application_id);

    var wrap = h("div", null,
      h("h2", { id: "detail-title", text: b.full_name }),
      h("p", { class: "muted" }, serviceName(b.service_code) + " in " + suburbName(b.suburb_slug, b.area_other) + " · ", h("span", { class: "badge s-" + b.status, text: b.status })),
      contactButtons(b, "Hi " + firstName(b.full_name) + ", it's Fur Kids Home Sitters about your " + serviceName(b.service_code).toLowerCase() +
        " request for " + fmtDate(b.start_date) + " to " + fmtDate(b.end_date) + "."),
      b.status === "completed" ? reviewAsk(b) : null,
      waComposer({ audience: "owner", phone: b.phone, ok: b.whatsapp_ok !== false, to: firstName(b.full_name),
        vars: function () { return bookingVars(b, sitterById(b.matched_sitter_application_id)); },
        pick: suggestedOwnerTemplate(b) }),
      customerLink(b),
      extensionLinks(b),
      b.customer_id && ["quoted", "paid", "completed"].indexOf(b.status) !== -1
        ? ownerPortalBox(customerById(b.customer_id), b, b, function () { openDetail("bookings", b.id); }) : null,
      h("h3", { text: "Request" }),
      b.address_lat != null && b.address_lon != null ? h("p", { class: "contact-row" },
        h("a", { class: "btn-small btn-ghost-dark", target: "_blank", rel: "noopener",
          href: "https://www.google.com/maps/search/?api=1&query=" + b.address_lat + "," + b.address_lon }, "Open address in Google Maps")) : null,
      facts([
        ["Address", b.street_address],
        ["Dates", fmtDate(b.start_date) + " to " + fmtDate(b.end_date) + " (" + length + ")"],
        ["Pets", Array.isArray(b.pets) && b.pets.length ? null : b.pet_count + " · " + pets(b.pet_types)],
        ["Pet details", b.pet_details],
        ["Notes", b.notes],
        ["Email", b.email],
        ["Phone", b.phone + (b.whatsapp_ok ? " (WhatsApp OK)" : " (no WhatsApp)")],
        ["Heard via", [b.how_heard, b.source].filter(Boolean).join(" · ")],
        ["Received", fmtDateTime(b.created_at)]
      ]),
      Array.isArray(b.pets) && b.pets.length ? [h("h3", { text: "Pets" }), petList(b)] : null,
      b.vet_name || b.vet_phone || b.vet_address ? [h("h3", { text: "Vet for emergencies" }), facts([
        ["Vet", b.vet_name], ["Phone", b.vet_phone], ["Address", b.vet_address]])] : null,
      checkinList(b));

    // Sitter choice: approved sitters who cover this suburb and service first.
    var approved = approvedSitters();
    function byDistance(a, c) {
      var da = sitterDistance(a, b), dc = sitterDistance(c, b);
      return (da == null ? 1e9 : da) - (dc == null ? 1e9 : dc);
    }
    var fits = approved.filter(function (s) { return sitterFits(s, b); }).sort(byDistance);
    var others = approved.filter(function (s) { return !sitterFits(s, b); }).sort(byDistance);
    function optLabel(s) {
      var d = sitterDistance(s, b);
      var out = d != null && s.travel_km && d > s.travel_km;
      var busy = sitterBusyFor(s.id, b);
      return s.full_name + (d != null ? " (about " + fmtKm(d) + (out ? ", outside their " + s.travel_km + " km" : "") + ")" : "") +
        (busy ? " – " + busy : "");
    }
    var sel = h("select");
    sel.appendChild(h("option", { value: "" }, "No sitter yet"));
    if (fits.length) {
      var g1 = h("optgroup", { label: "Good fit: offers this service and covers this address" });
      fits.forEach(function (s) { g1.appendChild(h("option", { value: s.id, selected: s.id === b.matched_sitter_application_id }, optLabel(s))); });
      sel.appendChild(g1);
    }
    if (others.length) {
      var g2 = h("optgroup", { label: "Other approved sitters" });
      others.forEach(function (s) { g2.appendChild(h("option", { value: s.id, selected: s.id === b.matched_sitter_application_id }, optLabel(s))); });
      sel.appendChild(g2);
    }
    if (sitter && sitter.status !== "approved") {
      sel.appendChild(h("option", { value: sitter.id, selected: true }, sitter.full_name + " (" + sitter.status + ")"));
    }

    var f = {
      status: select(BOOKING_STATUSES, b.status),
      quoted: h("input", { type: "number", min: "0", step: "10", inputmode: "decimal", value: b.quoted_amount == null ? "" : b.quoted_amount }),
      yoco: h("input", { type: "text", maxlength: "120", value: b.yoco_reference || "" }),
      paid: h("input", { type: "date", value: dateInput(b.paid_at) }),
      payout: h("input", { type: "number", min: "0", step: "10", inputmode: "decimal", value: b.sitter_payout == null ? "" : b.sitter_payout }),
      paidOut: h("input", { type: "date", value: dateInput(b.sitter_paid_at) }),
      payRef: h("input", { type: "text", maxlength: "120", value: b.sitter_payout_reference || "" }),
      notes: h("textarea", { maxlength: "4000" })
    };
    f.notes.value = b.admin_notes || "";

    var marginLine = h("p", { class: "margin-line" });
    function updateMargin() {
      var q = Number(f.quoted.value), p = Number(f.payout.value);
      marginLine.textContent = "";
      if (f.quoted.value && f.payout.value && !isNaN(q) && !isNaN(p)) {
        append(marginLine, ["You keep ", h("b", { text: rand(q - p) }), q ? " (" + Math.round((q - p) / q * 100) + "% of the price)" : ""]);
      }
    }
    f.quoted.addEventListener("input", updateMargin); f.payout.addEventListener("input", updateMargin); updateMargin();

    var sitterInfo = h("div", { class: "sitter-hint" });
    function updateSitterInfo() {
      sitterInfo.textContent = "";
      var s = sitterById(sel.value);
      if (!s) { if (!approved.length) sitterInfo.textContent = "No approved sitters yet. Approve one in the Sitters tab."; return; }
      var wa = waLink(s.phone, "Hi " + firstName(s.full_name) + ", are you available for a " + serviceName(b.service_code).toLowerCase() +
        " in " + suburbName(b.suburb_slug, b.area_other) + " from " + fmtDate(b.start_date) + " to " + fmtDate(b.end_date) +
        "? " + b.pet_count + " " + pets(b.pet_types).toLowerCase() + ".");
      append(sitterInfo, [s.phone + " · " + (s.services_offered || []).map(serviceName).join(", "), " "]);
      if (wa) sitterInfo.appendChild(h("a", { href: wa, target: "_blank", rel: "noopener" }, "Ask on WhatsApp"));
    }
    sel.addEventListener("change", updateSitterInfo); updateSitterInfo();

    // Ready-written WhatsApp messages to the chosen sitter.
    var sitterMsgs = h("div");
    function updateSitterMsgs() {
      sitterMsgs.textContent = "";
      var s = sitterById(sel.value);
      if (!s) return;
      sitterMsgs.appendChild(h("h3", { text: "Message " + sitterFirst(s) }));
      sitterMsgs.appendChild(waComposer({ audience: "sitter", phone: s.phone, ok: true, to: sitterFirst(s),
        vars: function () { return bookingVars(b, s); }, pick: b.status === "paid" ? "sitter_confirmed" : "sitter_job_offer" }));
    }
    sel.addEventListener("change", updateSitterMsgs); updateSitterMsgs();

    // Suggested price from the Rates screen, for the chosen sitter.
    var suggestLine = h("div", { class: "margin-line suggest" });
    function updateSuggest() {
      suggestLine.textContent = "";
      var g = suggestPrice(sitterById(sel.value), b);
      if (!g) return;
      var parts = ["Suggested: ", h("b", { text: rand(g.quote) }), " = " + g.units.units + " " + g.units.label + " × " + rand(g.price)];
      if (g.travel) parts.push(" + " + rand(g.travel) + " travel");
      else if (!sel.value) parts.push(" (pick a sitter to add travel)");
      parts.push(". Sitter gets ", h("b", { text: rand(g.payout) }), " (" + g.share + "%" + (g.travel && state.rates.travel_to_sitter ? " plus all travel" : "") + "). Add extras by hand. ");
      parts.push(h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () {
        f.quoted.value = g.quote; f.payout.value = g.payout; updateMargin();
      } }, "Use these amounts"));
      append(suggestLine, parts);
    }
    sel.addEventListener("change", updateSuggest); updateSuggest();

    var row = saveRow();
    var form = h("form", { class: "edit-box" },
      h("div", { class: "field-row" }, field("Status", f.status), h("div", { class: "field" }, h("label", { text: "Sitter" }), sel, sitterInfo)),
      suggestLine,
      h("div", { class: "field-row" }, field("Price quoted to owner (R)", f.quoted), field("Yoco payment reference", f.yoco)),
      h("div", { class: "field-row" }, field("Owner paid on", f.paid), field("Sitter payout (R)", f.payout)),
      marginLine,
      h("div", { class: "field-row" }, field("Sitter paid on (EFT)", f.paidOut), field("EFT reference", f.payRef)),
      field("Your notes", f.notes, "Private. Never store alarm or gate codes."),
      row.el);
    sel.previousSibling.setAttribute("for", sel.id = "f-sitter");

    wireSave(form, row, "booking_requests", b.id, function () {
      var out = {
        status: f.status.value,
        matched_sitter_application_id: sel.value || null,
        quoted_amount: num(f.quoted.value, "Price quoted"),
        yoco_reference: f.yoco.value.trim() || null,
        paid_at: f.paid.value ? (dateInput(b.paid_at) === f.paid.value ? b.paid_at : dateToTs(f.paid.value)) : null,
        sitter_payout: num(f.payout.value, "Sitter payout"),
        sitter_paid_at: f.paidOut.value ? (dateInput(b.sitter_paid_at) === f.paidOut.value ? b.sitter_paid_at : dateToTs(f.paidOut.value)) : null,
        sitter_payout_reference: f.payRef.value.trim() || null,
        admin_notes: f.notes.value.trim() || null
      };
      if (out.status === "matched" && !out.matched_sitter_application_id) throw new Error("Pick a sitter before marking it matched");
      return out;
    }, "bookings");

    // Payments panel (js/admin-payments.js): payment link, Zoho invoice, mark paid by EFT.
    if (window.FKHPayments) wrap.appendChild(window.FKHPayments.panel(b, Object.assign(payCtx(), {
      refresh: function (stayPut) { return loadAll().then(function () { if (!stayPut) openDetail("bookings", b.id, "Payment recorded"); }); }
    })));
    if (["cancelled", "spam"].indexOf(b.status) === -1) wrap.appendChild(editSection("Extend this booking", extendForm(b, sel)));
    wrap.appendChild(nearestSitters(b, approved, function (id) {
      sel.value = id; sel.dispatchEvent(new Event("change"));
      sel.scrollIntoView({ behavior: "smooth", block: "center" }); sel.focus();
    }));
    wrap.appendChild(sitterMsgs);
    wrap.appendChild(h("h3", { text: "Manage" }));
    wrap.appendChild(form);
    wrap.appendChild(editSection("Edit the request: owner, dates, address, pets, vet", bookingForm(b, false)));
    wrap.appendChild(historyBox("booking_requests", b.id));
    wrap.appendChild(deleteButton("Delete this booking", "Delete the booking for " + b.full_name + " (" + fmtDate(b.start_date) +
      ")? Its check-ins and payments are deleted with it.", "booking_requests", "id", b.id, "bookings"));
    return wrap;
  }

  // ---------- Extensions
  // When an owner extends a sit, the extra days become their own linked booking with the
  // owner, pets, address, vet and sitter copied over. It gets its own price, payment link,
  // invoice and sitter payout, so a booking that is already paid is never changed.
  function addDays(d, n) {
    var dt = new Date(d + "T12:00:00"); dt.setDate(dt.getDate() + n);
    return dateInput(dt.toISOString());
  }
  // House sits count nights, so the extension starts on the old last day. Visits and walks
  // count days, so it starts the day after.
  function extensionStart(b) { return b.service_code === "house_sit" ? b.end_date : addDays(b.end_date, 1); }
  function extensionLinks(b) {
    var parent = b.extends_request_id && state.bookings.filter(function (x) { return x.id === b.extends_request_id; })[0];
    var kids = state.bookings.filter(function (x) { return x.extends_request_id === b.id; });
    if (!parent && !kids.length) return null;
    function go(x, label) {
      return h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { openDetail("bookings", x.id); } },
        label + " " + fmtDate(x.start_date) + " to " + fmtDate(x.end_date) + " (" + x.status + ")");
    }
    return h("p", { class: "contact-row" },
      parent ? go(parent, "Extension of") : null,
      kids.map(function (k) { return go(k, "Extended:"); }));
  }
  function extendForm(b, sitterSel) {
    var startDay = extensionStart(b);
    var end = h("input", { type: "date", min: b.service_code === "house_sit" ? addDays(b.end_date, 1) : startDay });
    var quoted = h("input", { type: "text", inputmode: "decimal" });
    var payout = h("input", { type: "text", inputmode: "decimal" });
    var info = h("div", { class: "margin-line suggest" });
    function draft() { return Object.assign({}, b, { start_date: startDay, end_date: end.value }); }
    function update() {
      info.textContent = "";
      if (!end.value) return;
      var d = draft(), n = nights(d.start_date, d.end_date);
      var len = b.service_code === "house_sit" ? n + (n === 1 ? " extra night" : " extra nights") : (n + 1) + (n === 0 ? " extra day" : " extra days");
      var parts = [fmtDate(d.start_date) + " to " + fmtDate(d.end_date) + " (" + len + "). "];
      var g = suggestPrice(sitterById(sitterSel.value || b.matched_sitter_application_id), d);
      if (g) parts.push("Suggested: ", h("b", { text: rand(g.quote) }), ", sitter gets ", h("b", { text: rand(g.payout) }), ". ",
        h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { quoted.value = g.quote; payout.value = g.payout; } }, "Use these amounts"));
      append(info, parts);
    }
    end.addEventListener("change", update);
    var row = saveRow();
    row.btn.textContent = "Create the extension";
    var form = h("form", { class: "edit-box" },
      h("p", { class: "hint", text: "Makes a new booking for the extra days, linked to this one, with the same owner, pets, address, vet and sitter. " +
        "It has its own price, payment link, invoice and sitter payout, so this booking stays as it is." }),
      h("div", { class: "field-row" }, field("New last day", end), h("div")),
      info,
      h("div", { class: "field-row" }, field("Extra price to owner (R)", quoted), field("Extra sitter payout (R)", payout)),
      row.el);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var extra, ins;
      try {
        if (!end.value) throw new Error("Choose the new last day");
        if (end.value <= b.end_date) throw new Error("The new last day must be after " + fmtDate(b.end_date));
        extra = {
          status: "quoted",
          matched_sitter_application_id: sitterSel.value || b.matched_sitter_application_id || null,
          quoted_amount: num(quoted.value, "Extra price"),
          sitter_payout: num(payout.value, "Extra sitter payout"),
          customer_id: b.customer_id || null,
          extends_request_id: b.id,
          admin_notes: "Extension of the booking " + fmtDate(b.start_date) + " to " + fmtDate(b.end_date) +
            (b.payment_reference ? " (" + b.payment_reference + ")" : "") + "."
        };
        if (extra.quoted_amount == null) throw new Error("Enter the extra price to the owner");
        if (!extra.matched_sitter_application_id) extra.status = "contacted";
        // Only the columns the public form may set go in the insert; the rest follow as an admin update.
        ins = { popia_consent: true, source: "admin", start_date: startDay, end_date: end.value };
        ["full_name", "email", "phone", "whatsapp_ok", "service_code", "suburb_slug", "area_other", "town_slug",
          "street_address", "address_lat", "address_lon", "pet_count", "pet_types", "pets", "pet_details", "notes",
          "vet_name", "vet_phone", "vet_address"].forEach(function (k) { if (b[k] != null) ins[k] = b[k]; });
      } catch (err) { row.msg.className = "save-msg err"; row.msg.textContent = err.message; return; }
      savedBy(row.btn, row.msg, function () {
        return insertRow("booking_requests", ins).then(function (nb) {
          return patch("booking_requests", nb.id, extra);
        }).then(function (nb) {
          return loadAll().then(function () { openDetail("bookings", nb.id, "Extension created. Send the payment link below."); });
        });
      });
    });
    return form;
  }

  function sitterDetail(s) {
    var wrap = h("div", null,
      h("div", { class: "sitter-head" },
        s.photo_path ? photo("sitter-photos", s.photo_path, "Photo of " + s.full_name, "sitter-photo") : null,
        h("div", null,
          h("h2", { id: "detail-title", text: s.full_name }),
          h("p", { class: "muted" }, "Lives in " + suburbName(s.home_suburb_slug, s.area_other) + " · ", h("span", { class: "badge s-" + s.status, text: s.status })))),
      contactButtons(s, "Hi " + firstName(s.full_name) + ", it's Fur Kids Home Sitters about your sitter application."),
      s.status === "approved" ? waComposer({ audience: "sitter", phone: s.phone, ok: true, to: sitterFirst(s),
        vars: function () { return sitterVars(s); }, pick: "sitter_invite" }) : null,
      s.address_lat != null && s.address_lon != null ? h("p", { class: "contact-row" },
        h("a", { class: "btn-small btn-ghost-dark", target: "_blank", rel: "noopener",
          href: "https://www.google.com/maps/search/?api=1&query=" + s.address_lat + "," + s.address_lon }, "Open home address in Google Maps")) : null,
      h("h3", { text: "Application" }),
      facts([
        ["Home address", s.street_address ? s.street_address + " (private)" : null],
        ["Will travel", s.travel_km ? "Up to " + s.travel_km + " km from home" : null],
        ["Website", s.website_consent ? "Agreed to be shown on the website" : "Has NOT agreed to be shown on the website"],
        ["Sitter portal", s.user_id ? "Has a login" : (s.status === "approved"
          ? "No login yet. Invite them: Supabase > Authentication > Users > Invite user, with " + s.email
          : "Approve them first, then invite them to the portal")],
        ["Covers", coverText(s)],
        ["Preferred rates", rateText(s) || "Not given"],
        ["Services", (s.services_offered || []).map(serviceName).join(", ")],
        ["Pets", pets(s.pet_types)],
        ["Own transport", s.has_transport ? "Yes" : "No"],
        ["Availability", s.availability],
        ["Days off", state.unavailReady ? (upcomingDaysOff(s.id).map(function (u) { return rangeText(u.start_date, u.end_date) + (u.note ? " (" + u.note + ")" : ""); }).join("; ") || "None coming up") : null],
        ["Experience", s.experience],
        ["About", s.about],
        ["Email", s.email],
        ["Phone", s.phone + (s.whatsapp_ok ? " (WhatsApp OK)" : " (no WhatsApp)")],
        ["Heard via", [s.how_heard, s.source].filter(Boolean).join(" · ")],
        ["Applied", fmtDateTime(s.created_at)]
      ]));

    var jobs = state.bookings.filter(function (b) { return b.matched_sitter_application_id === s.id; });
    if (jobs.length) {
      var owed = jobs.filter(payoutOwed).reduce(function (t, b) { return t + Number(b.sitter_payout || 0); }, 0);
      wrap.appendChild(h("h3", { text: "Bookings" }));
      wrap.appendChild(facts([
        ["Matched", String(jobs.length)],
        ["Completed", String(jobs.filter(function (b) { return b.status === "completed"; }).length)],
        ["Payout owed", owed ? rand(owed) : "Nothing"]
      ]));
    }

    if (state.reviewsReady) {
      var sr = state.reviews.filter(function (x) { return x.sitter_application_id === s.id; });
      wrap.appendChild(h("h3", { text: "Ratings from owners" }));
      wrap.appendChild(h("p", { text: ratingLine(sitterRating(s.id), "website visitors") }));
      if (sr.length) wrap.appendChild(ratingsTable(sr.map(function (x) {
        return { id: x.id, tab: "reviews", rating: x.rating, who: x.display_name, comment: x.comment, created_at: x.created_at, off: x.status === "hidden" };
      }), "Owner"));
    }

    wrap.appendChild(idDocsBox(s));
    if (state.banks) wrap.appendChild(bankBox(s));

    var st = select(SITTER_STATUSES, s.status);
    var boxes = CHECKS.map(function (c) {
      var cb = h("input", { type: "checkbox", checked: !!s[c[0]] });
      return { col: c[0], cb: cb, el: h("label", null, cb, c[1], s[c[0]] ? h("small", { text: " (" + fmtDate(s[c[0]]) + ")" }) : null) };
    });
    var notes = h("textarea", { maxlength: "4000" }); notes.value = s.admin_notes || "";
    var parts = String(s.full_name || "").trim().split(/\s+/);
    var suggested = parts[0] + (parts.length > 1 ? " " + parts[parts.length - 1].charAt(0).toUpperCase() + "." : "");
    var onSite = h("input", { type: "checkbox", checked: !!s.show_on_site });
    var pubName = h("input", { type: "text", maxlength: "40", value: s.public_name || "", placeholder: suggested });
    var pubBlurb = h("textarea", { maxlength: "300", placeholder: "e.g. Vet nursing student who grew up with Labradors. Happy with cats and older dogs." });
    pubBlurb.value = s.public_blurb || "";
    var row = saveRow();
    var form = h("form", { class: "edit-box" },
      field("Status", st, "Only approved sitters can be matched to bookings."),
      h("div", { class: "field" }, h("span", { class: "label", text: "Vetting" }), h("div", { class: "checks" }, boxes.map(function (b) { return b.el; }))),
      h("div", { class: "field" }, h("span", { class: "label", text: "On the website (Our sitters page)" }),
        h("div", { class: "checks" }, h("label", null, onSite, "Show on the website", h("small", { text: " (only once approved, and only if the sitter agreed)" })))),
      h("div", { class: "field-row" }, field("Name shown", pubName, "Blank uses: " + (parts[0] || "first name")), field("Short intro (300 characters)", pubBlurb)),
      field("Your notes", notes, "Private. Interview notes, reference feedback."),
      row.el);
    // A clear one-press approve, next to Save (the Status menu is at the top of the form).
    if (s.status !== "approved") {
      row.btn.parentNode.insertBefore(h("button", { class: "btn-small btn-wa", type: "button", onclick: function () {
        st.value = "approved";
        if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event("submit", { cancelable: true }));
      } }, "Approve " + firstName(s.full_name)), row.msg);
    }

    wireSave(form, row, "sitter_applications", s.id, function () {
      var out = { status: st.value, admin_notes: notes.value.trim() || null,
        show_on_site: onSite.checked, public_name: pubName.value.trim() || null, public_blurb: pubBlurb.value.trim() || null };
      if (out.public_name && out.public_name.length < 2) throw new Error("Name shown needs at least 2 letters");
      if (out.show_on_site && !s.website_consent && !s.show_on_site && !window.confirm("This sitter didn't tick the website consent box on their application. Only show them if they've agreed since. Show anyway?")) throw new Error("Not saved");
      boxes.forEach(function (b) { out[b.col] = b.cb.checked ? (s[b.col] || new Date().toISOString()) : null; });
      // Ticked every check (or chose to show them on the site) but left the status as applied: offer to approve.
      var allChecked = boxes.every(function (b) { return b.cb.checked; });
      if ((out.status === "applied" || out.status === "interviewing") && (allChecked || out.show_on_site) &&
        window.confirm("Approve " + firstName(s.full_name) + " now? Press OK to approve (they can then be matched to bookings" +
          (out.show_on_site ? " and appear on the website" : "") + "), or Cancel to save without approving.")) out.status = "approved";
      if (out.status === "approved" && (!out.id_checked_at || !out.references_checked_at)) {
        if (!window.confirm("ID or references aren't ticked yet. Approve anyway?")) throw new Error("Not saved");
      }
      return out;
    }, "sitters");

    wrap.appendChild(h("h3", { text: "Manage" }));
    wrap.appendChild(form);
    wrap.appendChild(editSection("Edit their details: contact, address, areas, services", sitterForm(s, false)));
    wrap.appendChild(editSection(s.photo_path ? "Change photo" : "Add a photo", sitterPhotoForm(s)));
    wrap.appendChild(historyBox("sitter_applications", s.id));
    wrap.appendChild(deleteButton("Delete this sitter", "Delete " + s.full_name + "? Their bank details and check-ins are deleted too, and they're removed from their bookings.",
      "sitter_applications", "id", s.id, "sitters"));
    return wrap;
  }

  function messageDetail(m) {
    var wrap = h("div", null,
      h("h2", { id: "detail-title", text: m.full_name }),
      h("p", { class: "muted", text: fmtDateTime(m.created_at) }),
      contactButtons(m, "Hi " + firstName(m.full_name) + ", it's Fur Kids Home Sitters replying to your message."),
      facts([["Message", m.message], ["Email", m.email], ["Phone", m.phone], ["Came from", m.source]]));
    var cb = h("input", { type: "checkbox", checked: m.handled });
    var notes = h("textarea", { maxlength: "4000" }); notes.value = m.admin_notes || "";
    var row = saveRow();
    var form = h("form", { class: "edit-box" },
      h("div", { class: "field checks" }, h("label", null, cb, "Handled")),
      field("Your notes", notes),
      row.el);
    wireSave(form, row, "contact_messages", m.id, function () {
      return { handled: cb.checked, admin_notes: notes.value.trim() || null };
    }, "messages");
    wrap.appendChild(form);
    return wrap;
  }

  // ---------------------------------------------------------------- customers
  // Bookings are linked to a customer in the database (by email, then phone).
  function customerBookings(c) {
    return state.bookings.filter(function (b) { return b.customer_id === c.id; })
      .sort(function (a, b) { return a.start_date < b.start_date ? 1 : -1; });
  }
  function customerSpent(list) {
    return list.filter(function (b) { return (b.status === "paid" || b.status === "completed") && b.quoted_amount != null; })
      .reduce(function (t, b) { return t + Number(b.quoted_amount); }, 0);
  }
  // Every pet the customer has told us about, newest details first, one per name.
  function customerPets(list) {
    var seen = {}, out = [];
    list.forEach(function (b) {
      (Array.isArray(b.pets) ? b.pets : []).forEach(function (p) {
        var k = String(p.name || "").trim().toLowerCase();
        if (!k || seen[k]) return;
        seen[k] = true; out.push(p);
      });
    });
    return out;
  }
  function customerSearchText(c) {
    return customerPets(customerBookings(c)).map(function (p) { return p.name; }).join(" ");
  }
  function customerById(id) { return state.customers.filter(function (c) { return c.id === id; })[0]; }
  function customerLink(b) {
    var c = b.customer_id && customerById(b.customer_id);
    if (!c) return null;
    var n = customerBookings(c).length;
    return h("p", { class: "small" }, "Customer: ",
      h("a", { href: "#", onclick: function (e) { e.preventDefault(); openDetail("customers", c.id); } }, c.full_name),
      n > 1 ? " · " + n + " bookings in total" : " · first booking");
  }
  // Owner portal (/my/). Each customer can have one private link: tapping it
  // signs them in, no invite or password. It works until 60 days after their
  // last booking ends, and can be replaced or turned off here.
  function ownerLink(c) {
    return c && c.portal_link_key && c.portal_link_expires_at && new Date(c.portal_link_expires_at) > new Date()
      ? SITE + "/my/#k=" + c.portal_link_key : "";
  }
  function ownerLinkCall(c, fn, args, reopen) {
    return api("rpc/" + fn, { method: "POST", body: args }).then(function (rows) {
      var r = Array.isArray(rows) ? rows[0] : null;
      if (r) { c.portal_link_key = r.link_key; c.portal_link_expires_at = r.expires_at; c.portal_link_created_at = c.portal_link_created_at || new Date().toISOString(); }
      else { c.portal_link_key = null; c.portal_link_expires_at = null; c.portal_link_user_id = null; c.portal_link_created_at = null; }
      reopen();
    });
  }
  // c: customer; latest: their latest booking; b: the booking being viewed (optional); reopen(): redraw
  function ownerPortalBox(c, latest, b, reopen) {
    if (!c) return null;
    if (!("portal_link_key" in c)) return h("p", { class: "muted small", text: "Owner portal links: run the owner portal SQL file in the Supabase SQL Editor, then press Refresh." });
    var box = h("div", { class: "wa-box owner-link-box" }, h("h3", { text: "Owner portal link" }));
    var msg = h("span", { class: "save-msg", role: "status" });
    function fail(btn) { return function (err) { msg.className = "save-msg err"; msg.textContent = err.message; if (btn) btn.disabled = false; }; }
    var link = ownerLink(c);
    if (!link) {
      box.appendChild(h("p", { class: "small", text: c.portal_link_key
        ? "The link for " + firstName(c.full_name) + " has expired. Make a new one to send them."
        : "A private link for " + firstName(c.full_name) + ": tapping it opens their bookings, their sitter and every check-in. No password needed. Send it after they've paid." }));
      var make = h("button", { class: "btn-small btn-solid", type: "button" }, "Create owner portal link");
      make.addEventListener("click", function () {
        make.disabled = true; msg.className = "save-msg"; msg.textContent = "Creating...";
        ownerLinkCall(c, "owner_portal_link", { p_customer: c.id, p_new: false }, reopen).catch(fail(make));
      });
      box.appendChild(h("p", null, make, " ", msg));
    } else {
      // Making it again moves the end date out if a newer booking needs it.
      if (b && b.end_date && new Date(c.portal_link_expires_at) < new Date(b.end_date + "T00:00:00").getTime() + 59 * 86400000) {
        api("rpc/owner_portal_link", { method: "POST", body: { p_customer: c.id, p_new: false } }).then(function (rows) {
          if (rows && rows[0]) c.portal_link_expires_at = rows[0].expires_at;
        }).catch(function () {});
      }
      var field = h("input", { type: "text", readonly: true, value: link, "aria-label": "Owner portal link", onclick: function (e) { e.target.select(); } });
      box.appendChild(h("p", { class: "small" }, h("span", { class: "badge s-paid", text: "Link ready" }),
        " Works until " + fmtDate(c.portal_link_expires_at) + ". Anyone with this link can see " + firstName(c.full_name) + "'s bookings, so only send it to them."));
      box.appendChild(field);
      box.appendChild(h("div", { class: "contact-row" }, copyButton(function () { return link; })));
      var wa = waComposer({ audience: "owner", phone: c.phone ? "+" + c.phone : latest.phone, ok: c.whatsapp_ok !== false,
        to: firstName(c.full_name), pick: "owner_portal_link",
        vars: function () {
          var v = b ? bookingVars(b, sitterById(b.matched_sitter_application_id)) : { owner_name: firstName(c.full_name) };
          v.owner_portal_link = link; return v;
        } });
      if (wa) box.appendChild(wa);
      var renew = h("button", { class: "btn-small btn-ghost-dark", type: "button" }, "Make a new link");
      renew.addEventListener("click", function () {
        if (!window.confirm("Make a new link for " + c.full_name + "? The old link stops working straight away, so send them the new one.")) return;
        renew.disabled = true;
        ownerLinkCall(c, "owner_portal_link", { p_customer: c.id, p_new: true }, reopen).catch(fail(renew));
      });
      var off = h("button", { class: "btn-small btn-ghost-dark", type: "button" }, "Turn off link");
      off.addEventListener("click", function () {
        if (!window.confirm("Turn off the link for " + c.full_name + "? It stops working straight away.")) return;
        off.disabled = true;
        ownerLinkCall(c, "revoke_owner_portal_link", { p_customer: c.id }, reopen).catch(fail(off));
      });
      box.appendChild(h("p", { class: "contact-row" }, renew, off, msg));
    }
    // Email logins (invited in Supabase) still work too.
    if (c.user_id) {
      var unlink = h("button", { class: "btn-small btn-ghost-dark", type: "button" }, "Unlink email login");
      unlink.addEventListener("click", function () {
        if (!window.confirm("Unlink the email login from " + c.full_name + "? They won't see these bookings with it any more.")) return;
        unlink.disabled = true;
        patch("customers", c.id, { user_id: null, portal_linked_at: null }).then(function (row) { Object.assign(c, row); reopen(); }).catch(fail(unlink));
      });
      box.appendChild(h("p", { class: "small muted" }, "Also has an email and password login" +
        (c.portal_linked_at ? " (since " + fmtDate(c.portal_linked_at) + ")" : "") + ". ", unlink));
    }
    return box;
  }
  function customerDetail(c) {
    var list = customerBookings(c);
    var spent = customerSpent(list);
    var latest = list[0] || {};
    var pets = customerPets(list);
    var wrap = h("div", null,
      h("h2", { id: "detail-title", text: c.full_name }),
      h("p", { class: "muted", text: "Customer since " + fmtDate(c.created_at) + " · " + list.length + (list.length === 1 ? " booking" : " bookings") +
        (spent ? " · " + rand(spent) + " paid" : "") }),
      contactButtons({ full_name: c.full_name, phone: latest.phone || (c.phone ? "+" + c.phone : ""), email: c.email || latest.email,
        whatsapp_ok: c.whatsapp_ok }, "Hi " + firstName(c.full_name) + ", it's Fur Kids Home Sitters."),
      facts([["Email", c.email], ["Phone", c.phone ? "+" + c.phone : ""], ["Latest address", latest.street_address],
        ["Vet", [latest.vet_name, latest.vet_phone].filter(Boolean).join(", ")]]),
      ownerPortalBox(c, latest, null, function () { openDetail("customers", c.id); }));

    if (pets.length) {
      wrap.appendChild(h("h3", { text: "Pets" }));
      wrap.appendChild(petList({ pets: pets }));
    }

    wrap.appendChild(h("h3", { text: "History" }));
    if (!list.length) wrap.appendChild(h("p", { class: "muted", text: "No bookings linked yet." }));
    else wrap.appendChild(h("div", { class: "table-scroll" }, h("table", { class: "dist-table" },
      h("thead", null, h("tr", null, ["Dates", "Service", "Status", "Sitter", "Price", "Paid", "Check-ins"].map(function (t) { return h("th", { text: t }); }))),
      h("tbody", null, list.map(function (b) {
        var s = b.matched_sitter_application_id && sitterById(b.matched_sitter_application_id);
        return h("tr", null,
          h("td", null, h("a", { href: "#", onclick: function (e) { e.preventDefault(); openDetail("bookings", b.id); } }, fmtDate(b.start_date) + " to " + fmtDate(b.end_date))),
          h("td", { text: serviceName(b.service_code) }),
          h("td", null, h("span", { class: "badge s-" + b.status, text: b.status })),
          h("td", { text: s ? s.full_name : "" }),
          h("td", { text: b.quoted_amount != null ? rand(b.quoted_amount) : "" }),
          h("td", { text: b.paid_at ? fmtDate(b.paid_at) + (b.yoco_reference ? " (" + b.yoco_reference + ")" : "") : "" }),
          h("td", { text: String(checkinsFor(b.id).length || "") }));
      })))));

    var other = list.filter(function (b) { return String(b.email || "").toLowerCase() !== String(c.email || "").toLowerCase() || b.full_name !== c.full_name; });
    if (other.length) wrap.appendChild(h("p", { class: "muted small", text: "Some bookings used a different name or email (" +
      other.map(function (b) { return b.full_name + ", " + b.email; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join("; ") +
      "). They were linked by matching email or phone. Check this if it looks wrong." }));

    if (state.ratingsReady) {
      var cr = state.ratings.filter(function (x) { return x.customer_id === c.id; });
      wrap.appendChild(h("h3", { text: "Ratings from sitters" }));
      wrap.appendChild(h("p", { text: ratingLine(customerRating(c.id), "sitters") }));
      if (cr.length) wrap.appendChild(ratingsTable(cr.map(function (x) {
        var s = sitterById(x.sitter_application_id);
        return { id: x.id, tab: "ratings", rating: x.rating, who: s ? s.full_name : "", comment: x.comment, created_at: x.created_at, off: x.hidden };
      }), "Sitter"));
    }

    wrap.appendChild(h("h3", { text: "Details and notes" }));
    wrap.appendChild(customerForm(c, false));
    wrap.appendChild(historyBox("customers", c.id));
    wrap.appendChild(deleteButton("Delete this customer", "Delete the customer record for " + c.full_name +
      "? Their bookings are kept, but no longer linked to a customer.", "customers", "id", c.id, "customers"));
    return wrap;
  }

  // ---------------------------------------------------------------- reviews
  function starText(n) { return h("span", { class: "stars-text", "aria-label": n + " out of 5 stars", text: "★★★★★".slice(0, n) + "☆☆☆☆☆".slice(0, 5 - n) }); }
  function reviewDetail(r) {
    var b = state.bookings.filter(function (x) { return x.id === r.booking_request_id; })[0];
    var s = r.sitter_application_id && sitterById(r.sitter_application_id);
    var c = r.customer_id && customerById(r.customer_id);
    var wrap = h("div", null,
      h("h2", { id: "detail-title" }, starText(r.rating), " " + r.display_name),
      h("p", { class: "muted", text: "Received " + fmtDateTime(r.created_at) + (r.approved_at && r.status === "approved" ? " · On the website since " + fmtDate(r.approved_at) : "") }),
      r.comment ? h("blockquote", { class: "review-quote", text: r.comment }) : h("p", { class: "muted", text: "No written comment, only a star rating." }),
      facts([["Sitter", s ? s.full_name : ""], ["Booking", b ? serviceName(b.service_code) + ", " + fmtDate(b.start_date) + " to " + fmtDate(b.end_date) : ""],
        ["Customer", c ? c.full_name : (b ? b.full_name : "")],
        ["May show on website", r.publish_consent ? "Yes, the owner agreed" : "No. Keep it private and use it as feedback."]]),
      h("div", { class: "contact-row" },
        b ? h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { openDetail("bookings", b.id); } }, "Open booking") : null,
        c ? h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { openDetail("customers", c.id); } }, "Open customer") : null));
    var st = select([["pending", "To approve"], ["approved", "Approved: show on the website"], ["hidden", "Hidden"]], r.status);
    if (!r.publish_consent) st.querySelector('option[value="approved"]').disabled = true;
    var name = h("input", { type: "text", maxlength: "60", value: r.display_name });
    var stars = select(STAR_OPTIONS, String(r.rating));
    var notes = h("textarea", { maxlength: "2000" }); notes.value = r.admin_notes || "";
    var row = saveRow();
    var form = h("form", { class: "edit-box" },
      h("div", { class: "field-row" }, field("Status", st), field("Name shown", name, "Shorten it if the owner gave their full name.")),
      field("Stars", stars, "Change only to correct a mistake, for example when the owner tells you they tapped the wrong star. The change is kept in the history."),
      field("Your notes", notes, "Private. For example what you did about a low rating."),
      row.el);
    wireSave(form, row, "owner_reviews", r.id, function () {
      var n = name.value.trim();
      if (!n) throw new Error("The name shown can't be empty");
      var out = { status: st.value, display_name: n, admin_notes: notes.value.trim() || null, rating: Number(stars.value) };
      if (st.value === "approved" && r.status !== "approved") out.approved_at = new Date().toISOString();
      return out;
    }, "reviews");
    wrap.appendChild(h("h3", { text: "Manage" }));
    wrap.appendChild(form);
    wrap.appendChild(h("p", { class: "muted small", text: "Only approved reviews show on the home page. The sitter's star average counts every review that isn't hidden, and shows on their card once they have " + minRatings() + " or more. Don't edit what owners wrote: hide a review instead if it can't be shown." }));
    wrap.appendChild(historyBox("owner_reviews", r.id));
    wrap.appendChild(deleteButton("Delete this review", "Delete this review by " + r.display_name + "?", "owner_reviews", "id", r.id, "reviews"));
    return wrap;
  }

  // ---------------------------------------------------------------- ratings
  // Owners rate sitters (owner_reviews, above); sitters rate owners (customer_ratings).
  // An average is shown to others only from rate_settings.rating_min_count ratings.
  var STAR_OPTIONS = [["5", "5 stars"], ["4", "4 stars"], ["3", "3 stars"], ["2", "2 stars"], ["1", "1 star"]];
  function minRatings() { return (state.rates && state.rates.rating_min_count) || 3; }
  function ratingSummary(list) {
    var n = list.length;
    return { n: n, avg: n ? list.reduce(function (t, x) { return t + Number(x.rating); }, 0) / n : null };
  }
  function sitterRating(id) { return ratingSummary(state.reviews.filter(function (r) { return r.sitter_application_id === id && r.status !== "hidden"; })); }
  function customerRating(id) { return ratingSummary(state.ratings.filter(function (r) { return r.customer_id === id && !r.hidden; })); }
  function ratingLine(x, whoSees) {
    if (!x.n) return "No ratings yet";
    var t = x.avg.toFixed(1) + " out of 5 from " + x.n + (x.n === 1 ? " rating" : " ratings");
    return x.n < minRatings() ? t + " (" + whoSees + " see it from " + minRatings() + ")" : t;
  }
  function ratingDetail(r) {
    var b = state.bookings.filter(function (x) { return x.id === r.booking_request_id; })[0];
    var s = r.sitter_application_id && sitterById(r.sitter_application_id);
    var c = r.customer_id && customerById(r.customer_id);
    var wrap = h("div", null,
      h("h2", { id: "detail-title" }, starText(r.rating), " " + (c ? c.full_name : (b ? b.full_name : "Owner"))),
      h("p", { class: "muted", text: "Sitter's rating of the owner · " + fmtDateTime(r.created_at) + (r.updated_at && r.updated_at !== r.created_at ? " · changed " + fmtDateTime(r.updated_at) : "") }),
      r.comment ? h("blockquote", { class: "review-quote", text: r.comment }) : h("p", { class: "muted", text: "No comment, only stars." }),
      facts([["Rated by", s ? s.full_name : ""], ["Booking", b ? serviceName(b.service_code) + ", " + fmtDate(b.start_date) + " to " + fmtDate(b.end_date) : ""],
        ["Owner's average", c ? ratingLine(customerRating(c.id), "sitters") : ""]]),
      h("div", { class: "contact-row" },
        b ? h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { openDetail("bookings", b.id); } }, "Open booking") : null,
        c ? h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { openDetail("customers", c.id); } }, "Open customer") : null));
    var stars = select(STAR_OPTIONS, String(r.rating));
    var comment = area(r.comment, 1000);
    var hide = h("input", { type: "checkbox", checked: r.hidden });
    var notes = area(r.admin_notes, 2000);
    var row = saveRow();
    var form = h("form", { class: "edit-box" },
      field("Stars", stars),
      field("Sitter's comment", comment, "Only admins see this."),
      h("div", { class: "checks" }, h("label", null, hide, "Leave this rating out of the owner's average")),
      field("Your notes", notes, "Private."),
      row.el);
    wireSave(form, row, "customer_ratings", r.id, function () {
      return { rating: Number(stars.value), comment: comment.value.trim() || null, hidden: hide.checked, admin_notes: notes.value.trim() || null };
    }, "ratings");
    wrap.appendChild(h("h3", { text: "Manage" }));
    wrap.appendChild(form);
    wrap.appendChild(historyBox("customer_ratings", r.id));
    wrap.appendChild(deleteButton("Delete this rating", "Delete this rating?", "customer_ratings", "id", r.id, "ratings"));
    return wrap;
  }
  function ratingsTable(list, by) {
    if (!list.length) return h("p", { class: "muted", text: "No ratings yet." });
    return h("div", { class: "table-scroll" }, h("table", { class: "dist-table" },
      h("thead", null, h("tr", null, ["Stars", by, "Comment", "Date", ""].map(function (t) { return h("th", { text: t }); }))),
      h("tbody", null, list.map(function (x) {
        var who = x.who;
        return h("tr", { class: x.off ? "muted" : null },
          h("td", null, starText(x.rating)), h("td", { text: who || "" }),
          h("td", { text: (x.comment || "") + (x.off ? " (left out)" : "") }), h("td", { text: fmtDate(x.created_at) }),
          h("td", null, h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { openDetail(x.tab, x.id); } }, "Open")));
      }))));
  }

  // ---------------------------------------------------------------- sitter ID photos
  // Private (bucket sitter-ids, admins only). Opening them is written to the
  // history; after the checks they're deleted and only the dates are kept.
  function storageCall(method, path, body, type) {
    return ensureFresh().then(function (sess) {
      var hd = { apikey: KEY, Authorization: "Bearer " + sess.access_token };
      if (type) hd["Content-Type"] = type;
      if (method === "POST") hd["x-upsert"] = "false";
      return fetch(URL_ + "/storage/v1/object/" + path, { method: method, headers: hd, body: body });
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { var j = null; try { j = JSON.parse(t); } catch (e) { /* not json */ }
        throw new Error((j && (j.message || j.error)) || "Storage request failed (" + r.status + ")"); });
      return r;
    });
  }
  // The sitter's profile photo (shown to owners in the owner portal, and on
  // the Our sitters page when they're shown there). Sitters can also change
  // it themselves in the sitter portal.
  function sitterPhotoForm(s) {
    var file = h("input", { type: "file", accept: "image/*" });
    var preview = h("img", { class: "pet-preview", alt: "New photo", hidden: true });
    var note = h("span", { class: "hint" });
    var msg = h("p", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn-small btn-solid", type: "submit" }, "Save photo");
    file.addEventListener("change", function () { window.FKH_PHOTOS.check(file, note, preview); });
    var form = h("form", { class: "edit-box" },
      s.photo_path ? h("p", { class: "muted small", text: "Current photo is at the top of this page. Choosing a new one replaces it everywhere." }) : null,
      field("New photo", file, "A clear photo of their face. It's shrunk and the location data removed before upload."),
      note, preview,
      h("div", { class: "save-row" }, btn, msg));
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var f = file.files && file.files[0];
      if (!f) { msg.className = "save-msg err"; msg.textContent = "Choose a photo first."; return; }
      savedBy(btn, msg, function () {
        return window.FKH_PHOTOS.prepare(f).then(function (p) {
          if (!p || p.blob.size > 5 * 1024 * 1024) throw new Error("Use a JPEG, PNG, WebP or HEIC photo under 5 MB.");
          var path = "admin/" + s.id + "/" + Date.now().toString(36) + "." + p.ext;
          return storageCall("POST", "sitter-photos/" + path, p.blob, p.type).then(function () {
            return patch("sitter_applications", s.id, { photo_path: path });
          });
        }).then(function (row) {
          var old = s.photo_path;
          // Remove the old photo from storage (it isn't used anywhere else).
          if (old && old !== row.photo_path) storageCall("DELETE", "sitter-photos/" + old.split("/").map(encodeURIComponent).join("/")).catch(function () {});
          for (var i = 0; i < state.sitters.length; i++) if (state.sitters[i].id === s.id) state.sitters[i] = row;
          render(); openDetail("sitters", s.id, "Photo changed");
        });
      });
    });
    return form;
  }

  function idDocsBox(s) {
    var box = h("div", { class: "id-box" }, h("h3", { text: "ID document" }));
    var paths = [s.id_front_path, s.id_back_path].filter(Boolean);
    var msg = h("span", { class: "save-msg", role: "status" });
    if (paths.length) {
      if (s.criminal_check_at && s.id_checked_at) box.appendChild(h("p", { class: "form-status show error",
        text: "The ID and criminal checks are done. Please delete the ID photos now (the privacy policy says within 30 days)." }));
      else if (s.status === "rejected" || s.status === "spam") box.appendChild(h("p", { class: "form-status show error",
        text: "This application was not accepted. Please delete the ID photos (within 30 days of the decision)." }));
      var shown = h("div", { class: "id-docs" });
      var view = h("button", { class: "btn-small btn-ghost-dark", type: "button" }, "Show ID photos");
      view.addEventListener("click", function () {
        view.disabled = true; msg.className = "save-msg"; msg.textContent = "Opening...";
        api("rpc/log_id_view", { method: "POST", body: { p_sitter: s.id } }).then(function () {
          msg.textContent = "Opened. This is recorded in the history.";
          view.remove();
          [["Front", s.id_front_path], ["Back", s.id_back_path]].forEach(function (p) {
            if (!p[1]) return;
            var img = photo("sitter-ids", p[1], p[0] + " of ID for " + s.full_name, "id-doc");
            shown.appendChild(h("figure", null, img, h("figcaption", { text: p[0] })));
          });
        }).catch(function (err) { view.disabled = false; msg.className = "save-msg err"; msg.textContent = err.message; });
      });
      var del = h("button", { class: "btn-small btn-danger", type: "button" }, "Delete ID photos");
      del.addEventListener("click", function () {
        var warn = s.criminal_check_at && s.id_checked_at ? "" : "\n\nThe ID check or criminal check isn't ticked yet. Delete anyway?";
        if (!window.confirm("Delete the ID photos of " + s.full_name + "? This can't be undone: the photos are gone for good. The dates of the checks are kept." + warn)) return;
        savedBy(del, msg, function () {
          return storageCall("DELETE", "sitter-ids", JSON.stringify({ prefixes: paths }), "application/json")
            .then(function () { return patch("sitter_applications", s.id, { id_front_path: null, id_back_path: null, id_images_deleted_at: new Date().toISOString() }); })
            .then(function (row) {
              for (var i = 0; i < state.sitters.length; i++) if (state.sitters[i].id === s.id) state.sitters[i] = row;
              render(); openDetail("sitters", s.id, "ID photos deleted");
            });
        });
      });
      box.appendChild(h("p", { class: "muted small", text: "Private: only admins can open these. Use them for the ID check and the criminal record application, then delete them." }));
      box.appendChild(h("div", { class: "save-row" }, view, del, msg));
      box.appendChild(shown);
      return box;
    }
    box.appendChild(h("p", { class: "muted", text: s.id_images_deleted_at ? "ID photos deleted on " + fmtDate(s.id_images_deleted_at) + "." : "No ID photos uploaded." }));
    // The admin can add them, for example when meeting the sitter.
    var front = h("input", { type: "file", accept: "image/*" }), back = h("input", { type: "file", accept: "image/*" });
    var btn = h("button", { class: "btn-small btn-solid", type: "submit" }, "Upload ID photos");
    var form = h("form", { class: "edit-box" }, h("div", { class: "field-row" }, field("Front, or the ID page", front), field("Back (ID card only)", back)),
      h("div", { class: "save-row" }, btn, msg));
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var f = front.files[0], bk = back.files[0];
      if (!f) { msg.className = "save-msg err"; msg.textContent = "Choose the front first."; return; }
      var bad = [f, bk].filter(function (x) { return x && (!/^image\/(jpeg|png|webp|heic|heif)$/.test(x.type) || x.size > 5 * 1024 * 1024); });
      if (bad.length) { msg.className = "save-msg err"; msg.textContent = "Use a JPEG, PNG, WebP or HEIC photo under 5 MB."; return; }
      var folder = "admin/" + s.id + "/" + Date.now().toString(36) + "-";
      function up(file, name) {
        if (!file) return Promise.resolve(null);
        var ext = file.type.split("/")[1].replace("jpeg", "jpg");
        var path = folder + name + "." + ext;
        return storageCall("POST", "sitter-ids/" + path, file, file.type).then(function () { return path; });
      }
      savedBy(btn, msg, function () {
        return Promise.all([up(f, "id-front"), up(bk, "id-back")]).then(function (p) {
          return patch("sitter_applications", s.id, { id_front_path: p[0], id_back_path: p[1], id_images_deleted_at: null });
        }).then(function (row) {
          for (var i = 0; i < state.sitters.length; i++) if (state.sitters[i].id === s.id) state.sitters[i] = row;
          render(); openDetail("sitters", s.id, "ID photos uploaded");
        });
      });
    });
    box.appendChild(h("details", { class: "edit-section" }, h("summary", { text: "Upload ID photos" }), form));
    return box;
  }

  // ---------------------------------------------------------------- bank details
  var ACC_TYPES = { cheque: "Cheque or current", savings: "Savings", transmission: "Transmission" };
  function bankFacts(a) {
    return facts([["Bank", a.bank_name], ["Account holder", a.account_holder], ["Account number", a.account_number],
      ["Branch code", a.branch_code], ["Account type", ACC_TYPES[a.account_type] || a.account_type], ["Last changed", fmtDateTime(a.updated_at)]]);
  }
  function bankBadge(a) {
    if (!a) return h("span", { class: "badge owed", text: "No bank details" });
    return a.verified_at ? h("span", { class: "badge s-paid", text: "Bank details checked" })
      : h("span", { class: "badge s-new", text: "Bank details not checked" });
  }
  function setBankVerified(a, on) {
    return api("sitter_bank_accounts?sitter_application_id=eq." + encodeURIComponent(a.sitter_application_id),
      { method: "PATCH", body: { verified_at: on ? new Date().toISOString() : null }, prefer: "return=representation" })
      .then(function (rows) {
        if (!rows || !rows.length) throw new Error("Not saved. Is this login an admin?");
        state.banks[a.sitter_application_id] = rows[0];
      });
  }
  // Admin-only view of a sitter's bank details, with a "checked" switch.
  function bankBox(s) {
    var a = state.banks[s.id];
    var box = h("div", null, h("h3", null, "Bank details (private) ", bankBadge(a)));
    if (!a) {
      box.appendChild(h("p", { class: "muted small", text: s.user_id ? "Not added yet. The sitter adds them in the sitter portal, or you can add them here."
        : "The sitter adds these in the sitter portal once they have a login, or you can add them here." }));
      box.appendChild(editSection("Add bank details", bankForm(s, null)));
      return box;
    }
    box.appendChild(bankFacts(a));
    var msg = h("span", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn-small " + (a.verified_at ? "btn-ghost-dark" : "btn-solid"), type: "button" },
      a.verified_at ? "Mark as not checked" : "Mark as checked");
    btn.addEventListener("click", function () {
      savedBy(btn, msg, function () { return setBankVerified(a, !a.verified_at).then(function () { openDetail("sitters", s.id); }); });
    });
    box.appendChild(h("p", { class: "muted small", text: a.verified_at
      ? "Checked " + fmtDate(a.verified_at) + ". If the sitter changes these details, they show as not checked again."
      : "Confirm these with the sitter by phone before the first payout, in case someone else changed them." }));
    box.appendChild(h("div", { class: "save-row" }, btn, msg));
    box.appendChild(editSection("Edit bank details", bankForm(s, a)));
    box.appendChild(deleteButton("Delete bank details", "Delete " + s.full_name + "'s bank details?", "sitter_bank_accounts", "sitter_application_id", s.id, "sitters"));
    return box;
  }

  // ---------------------------------------------------------------- pay run
  // Payouts owed (owner has paid, payout set, not yet paid to the sitter).
  // "Due now" once the sitting has ended or is marked completed.
  function isDue(b) { return b.status === "completed" || b.end_date < today(); }
  function payRunView() {
    var wrap = h("div", { class: "rates payrun" });
    var owed = state.bookings.filter(payoutOwed);
    var due = owed.filter(isDue), later = owed.filter(function (b) { return !isDue(b); });
    var groups = {};
    due.forEach(function (b) {
      var id = b.matched_sitter_application_id || "none";
      (groups[id] = groups[id] || []).push(b);
    });
    var ids = Object.keys(groups);
    var total = due.reduce(function (t, b) { return t + Number(b.sitter_payout || 0); }, 0);
    var sum = function (list) { return list.reduce(function (t, b) { return t + Number(b.sitter_payout || 0); }, 0); };

    var head = h("div", { class: "edit-box" },
      h("h2", { class: "rates-h", text: "Pay run" }),
      h("p", null, due.length ? ["Due now: ", h("b", { text: rand(total) }), " to " + ids.length + (ids.length === 1 ? " sitter" : " sitters") +
        " for " + due.length + (due.length === 1 ? " booking." : " bookings.")] : "Nothing due right now."),
      later.length ? h("p", { class: "muted small", text: "Coming up: " + rand(sum(later)) + " for " + later.length +
        (later.length === 1 ? " booking that hasn't" : " bookings that haven't") + " finished yet." }) : null,
      state.banks === null ? h("p", { class: "muted small", text: "Bank details aren't set up in the database yet. Run the bank details SQL file, then press Refresh." }) : null,
      due.length ? h("div", { class: "save-row" },
        h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { exportPayRun(ids, groups); } }, "Export pay run (CSV)")) : null);
    wrap.appendChild(head);

    ids.forEach(function (id) { wrap.appendChild(payGroup(id, groups[id])); });

    var recent = state.bookings.filter(function (b) { return b.sitter_paid_at && b.sitter_payout != null; })
      .sort(function (a, b) { return a.sitter_paid_at < b.sitter_paid_at ? 1 : -1; }).slice(0, 30);
    if (recent.length) {
      wrap.appendChild(h("div", { class: "edit-box" }, h("h2", { class: "rates-h", text: "Recently paid" }),
        h("div", { class: "table-scroll" }, h("table", { class: "dist-table" },
          h("thead", null, h("tr", null, ["Paid on", "Sitter", "Booking", "Amount", "Reference"].map(function (t) { return h("th", { text: t }); }))),
          h("tbody", null, recent.map(function (b) {
            var s = sitterById(b.matched_sitter_application_id);
            return h("tr", null, h("td", { text: fmtDate(b.sitter_paid_at) }), h("td", { text: s ? s.full_name : "" }),
              h("td", { text: b.full_name + ", " + fmtDate(b.start_date) }), h("td", { text: rand(b.sitter_payout) }),
              h("td", { text: b.sitter_payout_reference || "" }));
          }))))));
    }
    return wrap;
  }
  function payReference(s) {
    var name = s ? String(s.full_name || "").trim().split(/\s+/)[0] : "Sitter";
    return ("FKH " + name + " " + today().slice(5).replace("-", "")).slice(0, 30);
  }
  function payGroup(id, list) {
    var s = sitterById(id), a = state.banks ? state.banks[id] : null;
    var amount = list.reduce(function (t, b) { return t + Number(b.sitter_payout || 0); }, 0);
    var date = h("input", { type: "date", value: today() });
    var ref = h("input", { type: "text", maxlength: "120", value: payReference(s) });
    var msg = h("span", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn-small btn-solid", type: "submit" }, "Mark " + rand(amount) + " as paid");
    var form = h("form", { class: "edit-box" },
      h("div", { class: "sitting-head" }, h("h2", { class: "rates-h", text: s ? s.full_name : "No sitter linked" }),
        h("strong", { class: "pay-total", text: rand(amount) })),
      state.banks ? h("p", null, bankBadge(a)) : null,
      a ? bankFacts(a) : null,
      h("div", { class: "table-scroll" }, h("table", { class: "dist-table" },
        h("thead", null, h("tr", null, ["Booking", "Service", "Dates", "Payout"].map(function (t) { return h("th", { text: t }); }))),
        h("tbody", null, list.map(function (b) {
          return h("tr", null, h("td", null, h("a", { href: "#", onclick: function (e) { e.preventDefault(); openDetail("bookings", b.id); } }, b.full_name)),
            h("td", { text: serviceName(b.service_code) }), h("td", { text: fmtDate(b.start_date) + " to " + fmtDate(b.end_date) }),
            h("td", { text: rand(b.sitter_payout) }));
        })))),
      h("div", { class: "field-row" }, field("Paid on (EFT)", date), field("EFT reference", ref, "Shows on the sitter's bank statement.")),
      h("div", { class: "save-row" }, btn, msg, payoutWa(s, amount, ref)));
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!date.value) { msg.className = "save-msg err"; msg.textContent = "Choose the date you paid"; return; }
      if (state.banks && (!a || !a.verified_at) &&
        !window.confirm((a ? "These bank details haven't been checked yet." : "This sitter has no bank details saved.") + " Mark as paid anyway?")) return;
      savedBy(btn, msg, function () {
        var body = { sitter_paid_at: dateToTs(date.value), sitter_payout_reference: ref.value.trim() || null };
        return Promise.all(list.map(function (b) { return patch("booking_requests", b.id, body); })).then(function (rows) {
          rows.forEach(function (u) { for (var i = 0; i < state.bookings.length; i++) if (state.bookings[i].id === u.id) state.bookings[i] = u; });
          render();
        });
      });
    });
    return form;
  }
  // One line per sitter: what a bank's bulk-payment import needs. Columns are
  // generic; adjust in a spreadsheet if your bank wants a specific layout.
  function exportPayRun(ids, groups) {
    var rows = [["Sitter", "Bank", "Branch code", "Account number", "Account type", "Account holder", "Amount", "Reference", "Bank details checked", "Bookings"]];
    ids.forEach(function (id) {
      var s = sitterById(id), a = state.banks ? state.banks[id] : null, list = groups[id];
      rows.push([s ? s.full_name : "", a ? a.bank_name : "", a ? a.branch_code : "", a ? a.account_number : "",
        a ? (ACC_TYPES[a.account_type] || a.account_type) : "", a ? a.account_holder : "",
        list.reduce(function (t, b) { return t + Number(b.sitter_payout || 0); }, 0).toFixed(2),
        payReference(s), a && a.verified_at ? "Yes" : "No", list.length]);
    });
    downloadCsv(rows, "fur-kids-pay-run-" + today() + ".csv");
  }

  // ---------------------------------------------------------------- statistics
  // Worked out in the browser from the data already loaded; nothing extra is stored.
  var statsRange = "12";
  function monthKey(d) { return String(d || "").slice(0, 7); }
  function monthLabel(k) { var p = k.split("-"); return new Date(+p[0], +p[1] - 1, 1).toLocaleDateString("en-ZA", { month: "short", year: "2-digit" }); }
  function isSold(b) { return b.status === "paid" || b.status === "completed"; }
  function soldMonth(b) { return monthKey(b.paid_at || b.start_date); }
  function statsView() {
    var wrap = h("div", { class: "rates stats" });
    var months = [], now = new Date();
    var n = statsRange === "all" ? 0 : Number(statsRange);
    var first = state.bookings.reduce(function (m, b) {
      [monthKey(b.created_at), isSold(b) ? soldMonth(b) : ""].forEach(function (k) { if (k && (!m || k < m)) m = k; });
      return m;
    }, "") || monthKey(now.toISOString());
    for (var i = 0; ; i++) {
      var d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      var k = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
      if (n ? i >= n : k < first) break;
      months.unshift(k);
      if (i > 120) break;
    }
    var from = months[0];
    var inRange = function (k) { return k && k >= from; };
    var reqs = state.bookings.filter(function (b) { return b.status !== "spam" && inRange(monthKey(b.created_at)); });
    var sold = state.bookings.filter(function (b) { return isSold(b) && inRange(soldMonth(b)); });
    var revenue = sold.reduce(function (t, b) { return t + Number(b.quoted_amount || 0); }, 0);
    var payouts = sold.reduce(function (t, b) { return t + Number(b.sitter_payout || 0); }, 0);
    // Commission only where both the price and the payout are filled in.
    var priced = sold.filter(function (b) { return b.quoted_amount != null && b.sitter_payout != null; });
    var commission = priced.reduce(function (t, b) { return t + Number(b.quoted_amount) - Number(b.sitter_payout); }, 0);
    var pricedRev = priced.reduce(function (t, b) { return t + Number(b.quoted_amount); }, 0);
    var paidReqs = reqs.filter(isSold).length;
    var custIds = {}; sold.forEach(function (b) { if (b.customer_id) custIds[b.customer_id] = (custIds[b.customer_id] || 0) + 1; });
    var custN = Object.keys(custIds).length, repeatN = Object.keys(custIds).filter(function (k) { return customerBookings({ id: k }).filter(isSold).length > 1; }).length;
    var pct = function (a, b) { return b ? Math.round(a / b * 100) + "%" : "–"; };

    var range = h("div", { class: "chips" }, [["3", "3 months"], ["6", "6 months"], ["12", "12 months"], ["all", "All time"]].map(function (r) {
      return h("button", { class: "chip", type: "button", "aria-pressed": String(statsRange === r[0]), onclick: function () { statsRange = r[0]; renderList(); } }, r[1]);
    }));
    wrap.appendChild(h("div", { class: "edit-box" }, h("h2", { class: "rates-h", text: "Statistics" }), range,
      h("p", { class: "muted small", text: "Revenue is the price quoted on bookings the owner has paid, counted in the month they paid (or the start date if no payment date was recorded). Commission is the price minus the sitter payout, on bookings where both are filled in." })));

    var tiles = [
      ["Booking requests", String(reqs.length), "excluding spam"],
      ["Paid bookings", String(sold.length), pct(paidReqs, reqs.length) + " of requests became paid"],
      ["Revenue", rand(revenue), sold.length ? "average " + rand(Math.round(revenue / sold.length)) + " a booking" : ""],
      ["Your commission", rand(commission), pricedRev ? pct(commission, pricedRev) + " of those bookings' price" : ""],
      ["Paid to sitters", rand(payouts), ""],
      ["Customers who paid", String(custN), custN ? repeatN + " booked more than once (" + pct(repeatN, custN) + ")" : ""]
    ];
    wrap.appendChild(h("div", { class: "tiles stat-tiles" }, tiles.map(function (t) {
      return h("div", { class: "tile" }, h("span", { class: "num", text: t[1] }), h("span", { class: "lbl", text: t[0] }), t[2] ? h("span", { class: "sub muted-sub", text: t[2] }) : null);
    })));

    // Month by month: one bar chart (revenue) plus the full table.
    var rows = months.map(function (k) {
      var rq = reqs.filter(function (b) { return monthKey(b.created_at) === k; }).length;
      var sd = sold.filter(function (b) { return soldMonth(b) === k; });
      var rev = sd.reduce(function (t, b) { return t + Number(b.quoted_amount || 0); }, 0);
      var po = sd.reduce(function (t, b) { return t + Number(b.sitter_payout || 0); }, 0);
      var com = sd.filter(function (b) { return b.quoted_amount != null && b.sitter_payout != null; })
        .reduce(function (t, b) { return t + Number(b.quoted_amount) - Number(b.sitter_payout); }, 0);
      return { k: k, req: rq, paid: sd.length, rev: rev, com: com, po: po };
    });
    var max = rows.reduce(function (m, r) { return Math.max(m, r.rev); }, 0);
    var chart = h("div", { class: "bar-chart", role: "img", "aria-label": "Revenue per month. The table below has the numbers." });
    rows.forEach(function (r) {
      var col = h("div", { class: "bar-col", tabindex: "0" });
      var bar = h("div", { class: "bar" }); bar.style.height = (max ? Math.max(r.rev ? 2 : 0, r.rev / max * 100) : 0) + "%";
      var tip = h("div", { class: "bar-tip" }, h("strong", { text: monthLabel(r.k) }), h("br"), "Revenue " + rand(r.rev), h("br"), r.paid + " paid · " + r.req + " requests");
      col.appendChild(h("div", { class: "bar-area" }, bar));
      col.appendChild(h("span", { class: "bar-label", text: monthLabel(r.k) }));
      col.appendChild(tip);
      chart.appendChild(col);
    });
    var tableRows = rows.slice().reverse();
    wrap.appendChild(h("div", { class: "edit-box" }, h("h2", { class: "rates-h", text: "Revenue per month" }),
      max ? chart : h("p", { class: "muted", text: "No paid bookings in this period yet." }),
      h("div", { class: "table-scroll" }, h("table", { class: "dist-table num-table" },
        h("thead", null, h("tr", null, ["Month", "Requests", "Paid", "Revenue", "Commission", "Paid to sitters"].map(function (t) { return h("th", { text: t }); }))),
        h("tbody", null, tableRows.map(function (r) {
          return h("tr", null, h("td", { text: monthLabel(r.k) }), h("td", { text: String(r.req) }), h("td", { text: String(r.paid) }),
            h("td", { text: rand(r.rev) }), h("td", { text: rand(r.com) }), h("td", { text: rand(r.po) }));
        }))))));

    // Funnel: where requests in this period are now.
    var order = [["new", "New"], ["contacted", "Contacted"], ["matched", "Sitter matched"], ["quoted", "Quoted"], ["paid", "Paid"], ["completed", "Completed"], ["cancelled", "Cancelled"]];
    var spam = state.bookings.filter(function (b) { return b.status === "spam" && inRange(monthKey(b.created_at)); }).length;
    wrap.appendChild(h("div", { class: "edit-box" }, h("h2", { class: "rates-h", text: "Where requests are now" }),
      h("div", { class: "table-scroll" }, h("table", { class: "dist-table num-table" },
        h("thead", null, h("tr", null, h("th", { text: "Status" }), h("th", { text: "Requests" }), h("th", { text: "Share" }))),
        h("tbody", null, order.map(function (o) {
          var c = reqs.filter(function (b) { return b.status === o[0]; }).length;
          return h("tr", null, h("td", { text: o[1] }), h("td", { text: String(c) }), h("td", { text: pct(c, reqs.length) }));
        })))),
      h("p", { class: "muted small", text: "Paid or completed: " + pct(paidReqs, reqs.length) + " of requests. " + (spam ? spam + " spam requests are left out." : "") })));

    function groupTable(title, keyFn, labelFn) {
      var g = {};
      reqs.forEach(function (b) { var k = keyFn(b) || "other"; (g[k] = g[k] || { req: 0, paid: 0, rev: 0 }).req++; });
      sold.forEach(function (b) { var k = keyFn(b) || "other"; g[k] = g[k] || { req: 0, paid: 0, rev: 0 }; g[k].paid++; g[k].rev += Number(b.quoted_amount || 0); });
      var keys = Object.keys(g).sort(function (a, b) { return g[b].rev - g[a].rev || g[b].req - g[a].req; });
      return h("div", { class: "edit-box" }, h("h2", { class: "rates-h", text: title }),
        keys.length ? h("div", { class: "table-scroll" }, h("table", { class: "dist-table num-table" },
          h("thead", null, h("tr", null, ["", "Requests", "Paid", "Conversion", "Revenue"].map(function (t) { return h("th", { text: t }); }))),
          h("tbody", null, keys.map(function (k) {
            var v = g[k];
            return h("tr", null, h("td", { text: labelFn(k) }), h("td", { text: String(v.req) }), h("td", { text: String(v.paid) }),
              h("td", { text: pct(v.paid, v.req) }), h("td", { text: rand(v.rev) }));
          })))) : h("p", { class: "muted", text: "Nothing in this period yet." }));
    }
    wrap.appendChild(groupTable("By service", function (b) { return b.service_code; }, serviceName));
    wrap.appendChild(groupTable("By town or city", function (b) { return bookingTown(b) || "other"; }, function (k) { return k === "other" ? "Town not known" : AR.townName(k); }));
    wrap.appendChild(groupTable("By suburb", function (b) { return b.suburb_slug || "other"; }, function (k) { return k === "other" ? "Typed areas" : suburbName(k); }));

    // Sitter activity in the period.
    var sitterRows = state.sitters.filter(function (s) { return s.status === "approved" || sold.some(function (b) { return b.matched_sitter_application_id === s.id; }); }).map(function (s) {
      var mine = sold.filter(function (b) { return b.matched_sitter_application_id === s.id; });
      var ci = state.checkins.filter(function (c) { return c.sitter_application_id === s.id && inRange(monthKey(c.created_at)); }).length;
      var rv = state.reviews.filter(function (r) { return r.sitter_application_id === s.id && r.status === "approved"; });
      return { s: s, n: mine.length, po: mine.reduce(function (t, b) { return t + Number(b.sitter_payout || 0); }, 0), ci: ci,
        rv: rv.length ? (rv.reduce(function (t, r) { return t + r.rating; }, 0) / rv.length).toFixed(1) + " (" + rv.length + ")" : "" };
    }).sort(function (a, b) { return b.n - a.n || b.po - a.po; });
    wrap.appendChild(h("div", { class: "edit-box" }, h("h2", { class: "rates-h", text: "Sitter activity" }),
      sitterRows.length ? h("div", { class: "table-scroll" }, h("table", { class: "dist-table num-table" },
        h("thead", null, h("tr", null, ["Sitter", "Paid bookings", "Payouts", "Check-ins", "Rating"].map(function (t) { return h("th", { text: t }); }))),
        h("tbody", null, sitterRows.map(function (r) {
          return h("tr", null, h("td", { text: r.s.full_name }), h("td", { text: String(r.n) }), h("td", { text: rand(r.po) }),
            h("td", { text: String(r.ci) }), h("td", { text: r.rv }));
        })))) : h("p", { class: "muted", text: "No approved sitters yet." })));
    return wrap;
  }

  // ---------------------------------------------------------------- rates
  // Prices, extras, sitter share and travel. Saved straight to the database;
  // the public services page reads them from there.
  function ratesView() {
    var wrap = h("div", { class: "rates" });
    if (!state.rates) {
      wrap.appendChild(h("div", { class: "panel" }, h("h2", { text: "Rates" }),
        h("p", { text: "The rates tables aren't in the database yet. Run the rates SQL file in the Supabase SQL Editor, then press Refresh." })));
      return wrap;
    }
    wrap.appendChild(settingsBox());
    wrap.appendChild(servicesBox());
    wrap.appendChild(extrasBox());
    return wrap;
  }
  function numIn(v, step, max) {
    return h("input", { type: "number", min: "0", max: max || null, step: step || "1", inputmode: "decimal", value: v == null ? "" : Number(v) });
  }
  function savedBy(btn, msg, work) {
    btn.disabled = true; msg.className = "save-msg"; msg.textContent = "Saving...";
    return Promise.resolve().then(work).then(function () {
      msg.className = "save-msg ok"; msg.textContent = "Saved";
    }).catch(function (err) {
      msg.className = "save-msg err"; msg.textContent = err.message;
    }).then(function () { btn.disabled = false; });
  }
  function pct(v, label) {
    var n = num(v, label);
    if (n == null || n > 100) throw new Error(label + " must be between 0 and 100");
    return n;
  }

  function settingsBox() {
    var r = state.rates;
    var share = numIn(100 - Number(r.commission_pct), "1", "100");
    var perKm = numIn(r.travel_per_km, "0.5"), freeKm = numIn(r.travel_free_km, "0.5");
    var round = h("input", { type: "checkbox", checked: r.travel_round_trip });
    var toSitter = h("input", { type: "checkbox", checked: r.travel_to_sitter });
    var cancel = numIn(r.cancellation_share_pct, "1", "100");
    var hasMin = r.rating_min_count !== undefined;
    var minR = hasMin ? numIn(r.rating_min_count, "1", "50") : null;
    var line = h("p", { class: "margin-line" });
    function upd() {
      var sh = Number(share.value), ex = state.serviceRows.filter(function (x) { return x.code === "house_sit"; })[0];
      line.textContent = "";
      if (share.value === "" || isNaN(sh)) return;
      append(line, ["Sitter keeps ", h("b", { text: sh + "%" }), ", you keep ", h("b", { text: (100 - sh) + "%" }),
        ex && ex.price != null ? ". On a " + rand(ex.price) + " house-sit night the sitter gets " + rand(Math.round(ex.price * sh / 100)) + "." : "."]);
      var km = 10, pk = Number(perKm.value) || 0, fk = Number(freeKm.value) || 0;
      append(line, [h("br"), "Travel example: a sitter " + km + " km away is charged " +
        rand(Math.round(Math.max(0, km - fk) * (round.checked ? 2 : 1) * pk)) + " per trip."]);
    }
    [share, perKm, freeKm, round].forEach(function (i) { i.addEventListener("input", upd); i.addEventListener("change", upd); });
    upd();
    var msg = h("span", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn-small btn-solid", type: "submit" }, "Save settings");
    var form = h("form", { class: "edit-box" },
      h("h2", { class: "rates-h", text: "Sitter share and travel" }),
      h("div", { class: "field-row" }, field("Sitter's share of the price (%)", share, "The rest is your commission."),
        field("Sitter's share of cancellation fees (%)", cancel)),
      line,
      h("div", { class: "field-row" }, field("Travel charge per km (R)", perKm, "On the distance from the sitter's home to the owner's house."),
        field("Free km", freeKm, "No travel charge for this many km.")),
      h("div", { class: "checks" },
        h("label", null, round, "Charge the drive there and back ", h("small", { text: "(per visit, or once per house sit)" })),
        h("label", null, toSitter, "Sitter keeps all of the travel charge ", h("small", { text: "(otherwise it's split like the price)" }))),
      hasMin ? h("h2", { class: "rates-h", text: "Ratings" }) : null,
      hasMin ? field("Ratings needed before an average is shown", minR, "For sitters on the website and for owners in the sitter portal. You always see every rating here.") : null,
      h("div", { class: "save-row" }, btn, msg));
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      savedBy(btn, msg, function () {
        var body = {
          commission_pct: 100 - pct(share.value, "Sitter's share"),
          cancellation_share_pct: pct(cancel.value, "Cancellation share"),
          travel_per_km: num(perKm.value, "Travel per km") || 0,
          travel_free_km: num(freeKm.value, "Free km") || 0,
          travel_round_trip: round.checked, travel_to_sitter: toSitter.checked
        };
        if (hasMin) {
          var m = Number(minR.value);
          if (!Number.isInteger(m) || m < 1 || m > 50) throw new Error("Ratings needed must be a whole number from 1 to 50");
          body.rating_min_count = m;
        }
        return patch("rate_settings", 1, body).then(function (row) { state.rates = row; });
      });
    });
    return form;
  }

  function servicesBox() {
    var rows = state.serviceRows.map(function (sv) {
      return { sv: sv, name: h("input", { type: "text", maxlength: "60", value: sv.name, "aria-label": "Name" }),
        price: numIn(sv.price, "5"), unit: h("input", { type: "text", maxlength: "80", value: sv.unit_label || "", "aria-label": "Unit" }),
        min: numIn(sv.guide_price_min, "5"), max: numIn(sv.guide_price_max, "5"),
        active: h("input", { type: "checkbox", checked: sv.active, "aria-label": "Offered" }) };
    });
    var table = h("table", { class: "dist-table rates-table" },
      h("thead", null, h("tr", null, ["Service", "Price (R)", "Charged", "Sitter gets", "Guide from", "Guide to", "Offered"].map(function (t) { return h("th", { text: t }); }))),
      h("tbody", null, rows.map(function (r) {
        var gets = h("td", { class: "muted" });
        function upd() { var sh = sitterSharePct(); gets.textContent = r.price.value !== "" && sh != null ? rand(Math.round(Number(r.price.value) * sh / 100)) : ""; }
        r.price.addEventListener("input", upd); upd();
        return h("tr", null, h("td", null, r.name), h("td", null, r.price), h("td", null, r.unit), gets,
          h("td", null, r.min), h("td", null, r.max), h("td", null, r.active));
      })));
    var msg = h("span", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn-small btn-solid", type: "submit" }, "Save prices");
    var form = h("form", { class: "edit-box" },
      h("h2", { class: "rates-h", text: "Service prices" }),
      h("p", { class: "muted small", text: "Prices include up to 2 pets from the same home. The website's Services page shows the price and the Charged text." }),
      h("div", { class: "table-scroll" }, table), h("div", { class: "save-row" }, btn, msg));
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      savedBy(btn, msg, function () {
        var jobs = rows.map(function (r) {
          var body = { name: r.name.value.trim(), price: num(r.price.value, "Price"), unit_label: r.unit.value.trim() || null,
            guide_price_min: num(r.min.value, "Guide from"), guide_price_max: num(r.max.value, "Guide to"), active: r.active.checked };
          if (!body.name) throw new Error("Every service needs a name");
          if (body.price == null) throw new Error("Every service needs a price");
          if (body.guide_price_min == null || body.guide_price_max == null || body.guide_price_max < body.guide_price_min)
            throw new Error(body.name + ": the guide range needs a from and a higher to");
          return { id: r.sv.id, body: body };
        });
        return Promise.all(jobs.map(function (j) { return patch("service_types", j.id, j.body); })).then(function (saved) {
          state.serviceRows = saved.sort(function (a, b) { return a.sort_order - b.sort_order || a.id - b.id; });
          state.services = {}; saved.forEach(function (x) { state.services[x.code] = x.name; });
        });
      });
    });
    return form;
  }

  var EXTRA_KINDS = [["fixed", "Rand amount"], ["percent", "Surcharge %"], ["free", "Free (included)"]];
  function extrasBox() {
    var tbody = h("tbody");
    var rows = [];
    function addRow(x) {
      var r = { x: x,
        name: h("input", { type: "text", maxlength: "120", value: x.name || "", "aria-label": "Extra" }),
        kind: select(EXTRA_KINDS, x.kind || "fixed"),
        amount: numIn(x.amount, "1"),
        unit: h("input", { type: "text", maxlength: "80", value: x.unit_label || "", "aria-label": "Unit", placeholder: "e.g. per pet, per visit" }),
        rule: h("input", { type: "text", maxlength: "400", value: x.rule || "", "aria-label": "Note" }),
        active: h("input", { type: "checkbox", checked: x.active !== false, "aria-label": "In use" }) };
      r.kind.setAttribute("aria-label", "Type");
      function upd() { r.amount.disabled = r.kind.value === "free"; }
      r.kind.addEventListener("change", upd); upd();
      rows.push(r);
      tbody.appendChild(h("tr", null, h("td", null, r.name), h("td", null, r.kind), h("td", null, r.amount),
        h("td", null, r.unit), h("td", null, r.rule), h("td", null, r.active)));
      return r;
    }
    state.extras.forEach(addRow);
    var table = h("table", { class: "dist-table rates-table" },
      h("thead", null, h("tr", null, ["Extra", "Type", "Amount", "Charged", "Note", "In use"].map(function (t) { return h("th", { text: t }); }))), tbody);
    var msg = h("span", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn-small btn-solid", type: "submit" }, "Save extras");
    var add = h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { addRow({ kind: "fixed", active: true }).name.focus(); } }, "Add an extra");
    var form = h("form", { class: "edit-box" },
      h("h2", { class: "rates-h", text: "Extras and surcharges" }),
      h("p", { class: "muted small", text: "Untick \"In use\" to hide an extra from the website without losing it. A surcharge % of 25 means 25% on top." }),
      h("div", { class: "table-scroll" }, table), h("div", { class: "save-row" }, btn, add, msg));
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      savedBy(btn, msg, function () {
        var jobs = rows.filter(function (r) { return r.x.id || r.name.value.trim(); }).map(function (r) {
          var body = { name: r.name.value.trim(), kind: r.kind.value,
            amount: r.kind.value === "free" ? 0 : num(r.amount.value, "Amount"),
            unit_label: r.unit.value.trim() || null, rule: r.rule.value.trim() || null, active: r.active.checked };
          if (!body.name) throw new Error("Every extra needs a name");
          if (body.amount == null) throw new Error(body.name + " needs an amount");
          if (body.kind === "percent" && body.amount > 100) throw new Error(body.name + ": a surcharge can't be over 100%");
          return { r: r, body: body };
        });
        var maxSort = state.extras.reduce(function (m, x) { return Math.max(m, x.sort_order || 0); }, 0);
        return Promise.all(jobs.map(function (j, i) {
          if (j.r.x.id) return patch("price_extras", j.r.x.id, j.body);
          j.body.code = (j.body.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "extra") + "_" + Date.now().toString(36) + i;
          j.body.sort_order = maxSort + 10 * (i + 1);
          return api("price_extras", { method: "POST", body: j.body, prefer: "return=representation" }).then(function (rs) { return rs[0]; });
        })).then(function (saved) {
          saved.forEach(function (x, i) { jobs[i].r.x = x; });
          state.extras = saved.sort(function (a, b) { return a.sort_order - b.sort_order || a.id - b.id; });
        });
      });
    });
    return form;
  }

  // ---------------------------------------------------------------- export
  // ---------------------------------------------------------------- add, edit, delete records
  // Every change is recorded in the audit log by the database (see the
  // History tab), and deletes can be restored from there.
  var SERVICE_CODES = ["house_sit", "drop_in_twice_daily", "drop_in_once"];
  var BANK_NAMES = ["Absa", "African Bank", "Bidvest Bank", "Capitec", "Discovery Bank", "FNB", "Investec", "Nedbank", "Standard Bank", "TymeBank"];
  function txt(v, max, attrs) { return h("input", Object.assign({ type: "text", maxlength: String(max || 120), value: v == null ? "" : v }, attrs || {})); }
  function area(v, max) { var t = h("textarea", { maxlength: String(max || 2000) }); t.value = v || ""; return t; }
  function checkGroup(options, selected) {
    selected = selected || [];
    var boxes = options.map(function (o) { return { v: o[0], cb: h("input", { type: "checkbox", checked: selected.indexOf(o[0]) !== -1 }), label: o[1] }; });
    return { el: h("div", { class: "checks checks-inline" }, boxes.map(function (b) { return h("label", null, b.cb, b.label); })),
      values: function () { return boxes.filter(function (b) { return b.cb.checked; }).map(function (b) { return b.v; }); } };
  }
  // Town select for list and calendar filters: "All towns", then towns grouped by district.
  function townSelect(value, onchange) {
    var sel = h("select", { class: "town-filter", "aria-label": "Town or city", onchange: function () { onchange(sel.value); } });
    AR.fillTownSelect(sel, value || "", { placeholder: "All towns" });
    return sel;
  }
  // Town, then suburb (only that town's suburbs), then "Other area" text.
  function suburbPicker(slug, other, townSlug) {
    var town = h("select");
    AR.fillTownSelect(town, townSlug || AR.townOf(slug) || "", { placeholder: "Choose the town or city" });
    var sel = h("select");
    function fillSubs(keep) {
      sel.textContent = "";
      sel.appendChild(h("option", { value: "" }, "Not listed / whole town (type below if needed)"));
      AR.suburbsOf(town.value).forEach(function (x) { sel.appendChild(h("option", { value: x.slug, selected: x.slug === keep }, x.name)); });
      // A suburb not in the list for this town (older data) stays selectable.
      if (keep && !sel.value) sel.appendChild(h("option", { value: keep, selected: true }, state.suburbs[keep] || keep));
    }
    fillSubs(slug);
    town.addEventListener("change", function () { fillSubs(""); });
    var oth = txt(other, 80, { placeholder: "Area, if not in the list" });
    return { town: town, sel: sel, other: oth };
  }
  function petTypeOptions() { return Object.keys(PET_TYPE).map(function (k) { return [k, PET_TYPE[k]]; }); }
  function serviceOptions() { return SERVICE_CODES.map(function (c) { return [c, serviceName(c)]; }); }
  function req(v, label) { v = String(v || "").trim(); if (!v) throw new Error(label + " is required"); return v; }
  function emailOk(v, label) { v = req(v, label).toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) throw new Error(label + " doesn't look right"); return v; }
  function phoneOk(v) { v = req(v, "Phone"); if (v.length < 9 || v.length > 20) throw new Error("Phone must be 9 to 20 characters"); return v; }
  function digitsPhone(v) {
    var d = String(v || "").replace(/\D/g, "");
    if (!d) return null;
    if (/^0\d{9}$/.test(d)) d = "27" + d.slice(1);
    if (d.length < 6 || d.length > 16) throw new Error("Phone number doesn't look right");
    return d;
  }
  function formMsg(form) { return form.querySelector(".save-msg"); }

  // Deletes a record after a clear warning. It stays restorable on the History tab.
  function deleteButton(label, warning, table, keyCol, id, listName) {
    var msg = h("span", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn-small btn-danger", type: "button" }, label);
    btn.addEventListener("click", function () {
      if (!window.confirm(warning + "\n\nYou can undo this from the History tab.")) return;
      savedBy(btn, msg, function () {
        return api(table + "?" + keyCol + "=eq." + encodeURIComponent(id), { method: "DELETE", prefer: "return=representation" }).then(function (rows) {
          if (!rows || !rows.length) throw new Error("Not deleted. Is this login an admin?");
          return loadAll().then(function () {
            var dlg = $("detail"); if (dlg.open) dlg.close();
            status("Deleted. To undo, open the History tab and press Restore.", "ok");
          });
        });
      });
    });
    return h("div", { class: "danger-zone" }, h("div", { class: "save-row" }, btn, msg));
  }
  function insertRow(table, body) {
    return api(table, { method: "POST", body: body, prefer: "return=representation" }).then(function (rows) {
      if (!rows || !rows.length) throw new Error("Not saved. Is this login an admin?");
      return rows[0];
    });
  }

  // ---------- Bookings
  function petsEditor(list) {
    var rows = [];
    var box = h("div", { class: "pets-edit" });
    var addBtn = h("button", { class: "btn-small btn-ghost-dark", type: "button" }, "Add a pet");
    function addRow(p) {
      p = p || {};
      var r = { keep: p, name: txt(p.name, 40, { "aria-label": "Pet name", placeholder: "Name" }),
        type: h("select", { "aria-label": "Type" }, petTypeOptions().map(function (o) { return h("option", { value: o[0], selected: o[0] === (p.type || "dog") }, o[1]); })),
        age: txt(p.age, 30, { "aria-label": "Age", placeholder: "Age" }) };
      r.el = h("div", { class: "pet-edit-row" }, r.name, r.type, r.age,
        h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () { rows.splice(rows.indexOf(r), 1); r.el.remove(); } }, "Remove"));
      rows.push(r); box.insertBefore(r.el, addBtn);
    }
    box.appendChild(addBtn);
    addBtn.addEventListener("click", function () { addRow(); });
    (list || []).forEach(addRow);
    return { el: box, values: function () {
      return rows.filter(function (r) { return r.name.value.trim(); }).map(function (r) {
        return Object.assign({}, r.keep, { name: r.name.value.trim(), type: r.type.value, age: r.age.value.trim() || undefined });
      });
    } };
  }
  function bookingForm(b, isNew) {
    var f = {
      name: txt(b.full_name, 120), email: txt(b.email, 160, { type: "email" }), phone: txt(b.phone, 20, { type: "tel" }),
      wa: h("input", { type: "checkbox", checked: b.whatsapp_ok !== false }),
      service: h("select", null, serviceOptions().map(function (o) { return h("option", { value: o[0], selected: o[0] === b.service_code }, o[1]); })),
      start: h("input", { type: "date", value: b.start_date || "" }), end: h("input", { type: "date", value: b.end_date || "" }),
      sub: suburbPicker(b.suburb_slug, b.area_other, b.town_slug), address: txt(b.street_address, 200),
      count: h("input", { type: "number", min: "1", max: "20", value: b.pet_count || 1 }),
      types: checkGroup(petTypeOptions(), b.pet_types), pets: petsEditor(b.pets),
      details: area(b.pet_details), notes: area(b.notes),
      vetName: txt(b.vet_name, 120), vetPhone: txt(b.vet_phone, 20, { type: "tel" }), vetAddress: txt(b.vet_address, 200),
      consent: h("input", { type: "checkbox", checked: !!isNew ? false : true })
    };
    var row = saveRow();
    var form = h("form", { class: "edit-box" },
      h("div", { class: "field-row" }, field("Owner's name", f.name), field("Email", f.email)),
      h("div", { class: "field-row" }, field("Phone", f.phone), h("div", { class: "field" }, h("span", { class: "label", text: "WhatsApp" }), h("label", null, f.wa, " Happy to use WhatsApp"))),
      h("div", { class: "field-row" }, field("Service", f.service), field("Number of pets", f.count)),
      h("div", { class: "field-row" }, field("From", f.start), field("To", f.end)),
      h("div", { class: "field-row" }, field("Town or city", f.sub.town), field("Suburb", f.sub.sel)),
      field("Other area", f.sub.other),
      field("Street address", f.address, "Changing it clears the map pin; the distance to sitters then uses the town and suburb."),
      h("div", { class: "field" }, h("span", { class: "label", text: "Pet types" }), f.types.el),
      h("div", { class: "field" }, h("span", { class: "label", text: "Pets" }), f.pets.el),
      field("Care notes", f.details), field("Other notes from the owner", f.notes),
      h("div", { class: "field-row" }, field("Vet", f.vetName), field("Vet phone", f.vetPhone)),
      field("Vet address", f.vetAddress),
      isNew ? h("div", { class: "checks" }, h("label", null, f.consent, " The owner agreed to the privacy policy (required)")) : null,
      row.el);
    function build() {
      var out = {
        full_name: req(f.name.value, "Owner's name"), email: emailOk(f.email.value, "Email"), phone: phoneOk(f.phone.value),
        whatsapp_ok: f.wa.checked, service_code: f.service.value,
        start_date: req(f.start.value, "From date"), end_date: req(f.end.value, "To date"),
        suburb_slug: f.sub.sel.value || null, area_other: f.sub.other.value.trim() || null,
        street_address: f.address.value.trim() || null,
        pet_count: Number(f.count.value) || 1, pet_types: f.types.values(), pets: f.pets.values(),
        pet_details: f.details.value.trim() || null, notes: f.notes.value.trim() || null,
        vet_name: f.vetName.value.trim() || null, vet_phone: f.vetPhone.value.trim() || null, vet_address: f.vetAddress.value.trim() || null
      };
      if (out.end_date < out.start_date) throw new Error("The end date is before the start date");
      if (state.areasReady) out.town_slug = f.sub.town.value || AR.townOf(out.suburb_slug) || null;
      if (!out.suburb_slug && !out.area_other && !out.town_slug) throw new Error("Choose a town or suburb, or type the area");
      // A whole-town booking still needs an area for the database: the town's name.
      if (!out.suburb_slug && !out.area_other) out.area_other = AR.shortTown(out.town_slug);
      if (out.pets.length > out.pet_count) out.pet_count = out.pets.length;
      if (!isNew && out.street_address !== (b.street_address || null)) { out.address_lat = null; out.address_lon = null; }
      if (isNew) { if (!f.consent.checked) throw new Error("Tick that the owner agreed to the privacy policy"); out.popia_consent = true; out.source = "admin"; }
      return out;
    }
    if (isNew) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        savedBy(row.btn, row.msg, function () {
          return insertRow("booking_requests", build()).then(function (nb) {
            return loadAll().then(function () { openDetail("bookings", nb.id, "Booking added"); });
          });
        });
      });
    } else wireSave(form, row, "booking_requests", b.id, build, "bookings");
    return form;
  }
  function editSection(title, content, open) {
    return h("details", { class: "edit-section", open: !!open }, h("summary", { text: title }), content);
  }

  // ---------- Customers
  function customerForm(c, isNew) {
    var f = { name: txt(c.full_name, 120), email: txt(c.email, 160, { type: "email" }), phone: txt(c.phone ? "+" + c.phone : "", 20, { type: "tel" }),
      wa: h("input", { type: "checkbox", checked: c.whatsapp_ok !== false }), notes: area(c.admin_notes, 4000) };
    var row = saveRow();
    var form = h("form", { class: "edit-box" },
      h("div", { class: "field-row" }, field("Name", f.name), field("Email", f.email)),
      h("div", { class: "field-row" }, field("Phone", f.phone), h("div", { class: "field" }, h("span", { class: "label", text: "WhatsApp" }), h("label", null, f.wa, " Happy to be contacted on WhatsApp"))),
      field("Your notes about this customer", f.notes, "Private. Preferences, how they like updates, anything to remember. Never store alarm or gate codes."),
      row.el);
    function build() {
      var email = f.email.value.trim() ? emailOk(f.email.value, "Email") : null;
      return { full_name: req(f.name.value, "Name"), email: email, phone: digitsPhone(f.phone.value), whatsapp_ok: f.wa.checked,
        admin_notes: f.notes.value.trim() || null };
    }
    if (isNew) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        savedBy(row.btn, row.msg, function () {
          return insertRow("customers", build()).then(function (nc) {
            return loadAll().then(function () { openDetail("customers", nc.id, "Customer added"); });
          });
        });
      });
    } else wireSave(form, row, "customers", c.id, build, "customers");
    return form;
  }

  // ---------- Sitters
  function sitterForm(s, isNew) {
    var f = { name: txt(s.full_name, 120), email: txt(s.email, 160, { type: "email" }), phone: txt(s.phone, 20, { type: "tel" }),
      wa: h("input", { type: "checkbox", checked: s.whatsapp_ok !== false }),
      home: suburbPicker(s.home_suburb_slug, s.area_other, s.home_town_slug), address: txt(s.street_address, 200),
      km: h("input", { type: "number", min: "1", max: "100", value: s.travel_km || "" }),
      transport: h("input", { type: "checkbox", checked: !!s.has_transport }),
      towns: checkGroup(AR.towns().map(function (t) { return [t.slug, t.name]; }), (s.towns_covered && s.towns_covered.length) ? s.towns_covered : sitterTowns(s)),
      covers: checkGroup(Object.keys(state.suburbs).sort(function (a, b) { return suburbName(a).localeCompare(suburbName(b)); })
        .map(function (k) { return [k, suburbName(k)]; }), s.suburbs_covered),
      rVisit: h("input", { type: "number", min: "0", max: "5000", step: "5", value: s.rate_visit_from != null ? s.rate_visit_from : "" }),
      rDay: h("input", { type: "number", min: "0", max: "5000", step: "5", value: s.rate_day_from != null ? s.rate_day_from : "" }),
      rNight: h("input", { type: "number", min: "0", max: "5000", step: "5", value: s.rate_night_from != null ? s.rate_night_from : "" }),
      services: checkGroup(serviceOptions(), s.services_offered), pets: checkGroup(petTypeOptions(), s.pet_types),
      avail: txt(s.availability, 300), exp: area(s.experience), about: area(s.about),
      consent: h("input", { type: "checkbox" }) };
    var row = saveRow();
    var form = h("form", { class: "edit-box" },
      h("div", { class: "field-row" }, field("Full name", f.name), field("Email", f.email)),
      h("div", { class: "field-row" }, field("Phone", f.phone), h("div", { class: "field" }, h("span", { class: "label", text: "Contact" }),
        h("label", null, f.wa, " Happy to use WhatsApp"), h("label", null, f.transport, " Has own transport"))),
      h("div", { class: "field-row" }, field("Home town or city", f.home.town), field("Home suburb", f.home.sel)),
      field("Other area", f.home.other),
      h("div", { class: "field-row" }, field("Home address (private)", f.address, "Changing it clears the map pin."), field("Will travel up to (km)", f.km)),
      state.areasReady ? h("div", { class: "field" }, h("span", { class: "label", text: "Towns covered (whole town, unless suburbs in that town are ticked below)" }), f.towns.el) : null,
      h("div", { class: "field" }, h("span", { class: "label", text: "Suburbs covered (optional: limits them to these suburbs in that town)" }), f.covers.el),
      state.areasReady ? h("div", { class: "field-row field-row-3" }, field("Preferred rate: single visit, from R", f.rVisit),
        field("Two visits a day, from R", f.rDay), field("House sit per night, from R", f.rNight)) : null,
      h("div", { class: "field" }, h("span", { class: "label", text: "Services" }), f.services.el),
      h("div", { class: "field" }, h("span", { class: "label", text: "Pets they look after" }), f.pets.el),
      field("Availability", f.avail), field("Experience", f.exp), field("About them", f.about),
      isNew ? h("div", { class: "checks" }, h("label", null, f.consent, " The sitter agreed to background checks and the privacy policy (required)")) : null,
      row.el);
    function build() {
      var out = { full_name: req(f.name.value, "Full name"), email: emailOk(f.email.value, "Email"), phone: phoneOk(f.phone.value),
        whatsapp_ok: f.wa.checked, has_transport: f.transport.checked,
        home_suburb_slug: f.home.sel.value || null, area_other: f.home.other.value.trim() || null,
        street_address: f.address.value.trim() || null, travel_km: f.km.value ? Number(f.km.value) : null,
        suburbs_covered: f.covers.values(), services_offered: f.services.values(), pet_types: f.pets.values(),
        availability: f.avail.value.trim() || null, experience: req(f.exp.value, "Experience"), about: f.about.value.trim() || null };
      if (state.areasReady) {
        out.home_town_slug = f.home.town.value || AR.townOf(out.home_suburb_slug) || null;
        out.towns_covered = f.towns.values();
        [["rate_visit_from", f.rVisit], ["rate_day_from", f.rDay], ["rate_night_from", f.rNight]].forEach(function (k) {
          var v = k[1].value === "" ? null : Number(k[1].value);
          if (v != null && (isNaN(v) || v < 0 || v > 5000)) throw new Error("Rates must be between R0 and R5,000");
          out[k[0]] = v;
        });
        if (!out.home_suburb_slug && !out.area_other && out.home_town_slug) out.area_other = AR.shortTown(out.home_town_slug);
      }
      if (!out.home_suburb_slug && !out.area_other) throw new Error("Choose a home town or suburb, or type the area");
      if (!out.suburbs_covered.length && !(out.towns_covered || []).length) throw new Error("Tick at least one town or suburb covered");
      if (!out.services_offered.length) throw new Error("Tick at least one service");
      if (out.travel_km != null && (out.travel_km < 1 || out.travel_km > 100)) throw new Error("Travel distance must be 1 to 100 km");
      if (!isNew && out.street_address !== (s.street_address || null)) { out.address_lat = null; out.address_lon = null; }
      if (isNew) {
        if (!f.consent.checked) throw new Error("Tick that the sitter agreed to checks and the privacy policy");
        out.consent_checks = true; out.popia_consent = true; out.source = "admin";
        delete out.address_lat; delete out.address_lon;
      }
      return out;
    }
    if (isNew) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        savedBy(row.btn, row.msg, function () {
          return insertRow("sitter_applications", build()).then(function (ns) {
            return loadAll().then(function () { openDetail("sitters", ns.id, "Sitter added. Tick their checks and approve them below."); });
          });
        });
      });
    } else wireSave(form, row, "sitter_applications", s.id, build, "sitters");
    return form;
  }

  // ---------- Bank details (admin)
  function bankForm(s, a) {
    a = a || {};
    var bank = h("input", { type: "text", maxlength: "60", value: a.bank_name || "", list: "bank-list" });
    var list = h("datalist", { id: "bank-list" }, BANK_NAMES.map(function (n) { return h("option", { value: n }); }));
    var holder = txt(a.account_holder || s.full_name, 100), num = txt(a.account_number, 16, { inputmode: "numeric" });
    var branch = txt(a.branch_code, 6, { inputmode: "numeric" });
    var type = h("select", null, Object.keys(ACC_TYPES).map(function (k) { return h("option", { value: k, selected: k === (a.account_type || "cheque") }, ACC_TYPES[k]); }));
    var msg = h("span", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn-small btn-solid", type: "submit" }, a.bank_name ? "Save bank details" : "Add bank details");
    var form = h("form", { class: "edit-box" }, list,
      h("div", { class: "field-row" }, field("Bank", bank), field("Account holder", holder)),
      h("div", { class: "field-row" }, field("Account number", num), field("Branch code", branch, "6 digits. Most banks use one universal code.")),
      field("Account type", type),
      h("p", { class: "muted small", text: "Saving marks them as not checked, so confirm them with the sitter before the next payout." }),
      h("div", { class: "save-row" }, btn, msg));
    bank.addEventListener("change", function () {
      var codes = { "Absa": "632005", "African Bank": "430000", "Bidvest Bank": "462005", "Capitec": "470010", "Discovery Bank": "679000",
        "FNB": "250655", "Investec": "580105", "Nedbank": "198765", "Standard Bank": "051001", "TymeBank": "678910" };
      if (codes[bank.value] && !branch.value) branch.value = codes[bank.value];
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      savedBy(btn, msg, function () {
        var body = { bank_name: req(bank.value, "Bank"), account_holder: req(holder.value, "Account holder"),
          account_number: num.value.replace(/\D/g, ""), branch_code: branch.value.replace(/\D/g, ""), account_type: type.value, verified_at: null };
        if (!/^\d{6,16}$/.test(body.account_number)) throw new Error("Account number must be 6 to 16 digits");
        if (!/^\d{6}$/.test(body.branch_code)) throw new Error("Branch code must be 6 digits");
        var call = a.bank_name
          ? api("sitter_bank_accounts?sitter_application_id=eq." + encodeURIComponent(s.id), { method: "PATCH", body: body, prefer: "return=representation" })
          : api("sitter_bank_accounts", { method: "POST", body: Object.assign({ sitter_application_id: s.id }, body), prefer: "return=representation" });
        return call.then(function (rows) {
          if (!rows || !rows.length) throw new Error("Not saved. Is this login an admin?");
          state.banks[s.id] = rows[0]; openDetail("sitters", s.id, "Bank details saved");
        });
      });
    });
    return form;
  }

  // ---------- New records (the "Add" button)
  function openNew(tab) {
    var body = $("detail-body"); body.textContent = "";
    if (tab === "bookings") body.appendChild(h("div", null, h("h2", { id: "detail-title", text: "New booking" }),
      h("p", { class: "muted", text: "For a booking made by phone or WhatsApp. It's linked to the customer by email or phone, like website bookings." }),
      bookingForm({ service_code: "house_sit", pet_count: 1, pet_types: [], pets: [] }, true)));
    else if (tab === "sitters") body.appendChild(h("div", null, h("h2", { id: "detail-title", text: "Add a sitter" }),
      h("p", { class: "muted", text: "For a sitter who applied another way. They start as Applied: tick their checks and approve them after saving." }),
      sitterForm({ suburbs_covered: [], towns_covered: [], services_offered: [], pet_types: [] }, true)));
    else if (tab === "customers") body.appendChild(h("div", null, h("h2", { id: "detail-title", text: "Add a customer" }),
      customerForm({ whatsapp_ok: true }, true)));
    else return;
    var dlg = $("detail");
    if (!dlg.open) { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
  }

  // ---------------------------------------------------------------- calendar
  // One view of booking requests by date and of each approved sitter's days:
  // available, booked on a sitting, or not available (days off they marked in
  // the sitter portal, or that an admin added). Tap a day for the details.
  var CAL_BOOKING_KEYS = [
    ["c-new", "New request", function (b) { return b.status === "new"; }],
    ["c-arr", "Being arranged", function (b) { return b.status === "contacted" || b.status === "matched" || b.status === "quoted"; }],
    ["c-paid", "Confirmed (paid)", function (b) { return b.status === "paid"; }],
    ["c-done", "Completed", function (b) { return b.status === "completed"; }],
    ["c-cancel", "Cancelled", function (b) { return b.status === "cancelled" || b.status === "spam"; }]
  ];
  var CAL_SITTER_KEYS = [["a-free", "Available"], ["a-booked", "Booked on a sitting"], ["a-off", "Not available"], ["a-clash", "Booked but marked not available"]];
  var CAL_STATUS = [["open", "Open and confirmed"], ["active", "Not yet completed"], ["all", "All, including cancelled"]]
    .concat(BOOKING_STATUSES.filter(function (s) { return s !== "spam"; }).map(function (s) { return [s, "Only " + s]; }));
  var cal = { month: "", from: "", to: "", sitter: "", customer: "", status: "open", service: "", town: "", bookings: true, sitters: true, view: "grid", day: "" };

  function dAdd(s, n) { var d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function dDay(s) { return (new Date(s + "T12:00:00Z").getUTCDay() + 6) % 7; } // Monday = 0
  function dLong(s) { return new Date(s + "T12:00:00Z").toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }); }
  function dShort(s) { return new Date(s + "T12:00:00Z").toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }); }
  function monthName(k) { var p = k.split("-"); return new Date(Date.UTC(+p[0], +p[1] - 1, 15)).toLocaleDateString("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" }); }
  function monthShift(k, n) { var p = k.split("-"); var d = new Date(Date.UTC(+p[0], +p[1] - 1 + n, 15)); return d.toISOString().slice(0, 7); }
  function rangeText(a, b) { return a === b ? fmtDate(a) : fmtDate(a) + " to " + fmtDate(b); }
  function covers(x, day) { return x.start_date <= day && x.end_date >= day; }
  function overlaps(x, a, b) { return x.start_date <= b && x.end_date >= a; }

  function upcomingDaysOff(sitterId) {
    var t = today();
    return state.unavail.filter(function (u) { return u.sitter_application_id === sitterId && u.end_date >= t; });
  }
  // Why a sitter may not suit a booking's dates (for the sitter picker), or "".
  function sitterBusyFor(sitterId, b) {
    if (state.unavail.some(function (u) { return u.sitter_application_id === sitterId && overlaps(u, b.start_date, b.end_date); })) return "marked NOT available on some of these days";
    if (state.bookings.some(function (x) {
      return x.id !== b.id && x.matched_sitter_application_id === sitterId && ["matched", "quoted", "paid"].indexOf(x.status) !== -1 && overlaps(x, b.start_date, b.end_date);
    })) return "already booked on another sitting then";
    return "";
  }

  function calRange() {
    if (cal.from && cal.to && cal.from <= cal.to) {
      var to = cal.to > dAdd(cal.from, 366) ? dAdd(cal.from, 366) : cal.to;
      return { from: cal.from, to: to, label: rangeText(cal.from, to), range: true };
    }
    var m = cal.month || today().slice(0, 7);
    var last = dAdd(monthShift(m, 1) + "-01", -1);
    return { from: m + "-01", to: last, label: monthName(m), range: false };
  }
  function custKey(b) { return b.customer_id ? "c:" + b.customer_id : "e:" + String(b.email || "").toLowerCase(); }
  function custName(b) { var c = b.customer_id && customerById(b.customer_id); return (c && c.full_name) || b.full_name || ""; }
  function bookingKey(b) { for (var i = 0; i < CAL_BOOKING_KEYS.length; i++) if (CAL_BOOKING_KEYS[i][2](b)) return CAL_BOOKING_KEYS[i]; return CAL_BOOKING_KEYS[1]; }

  function calBookings(r) {
    return state.bookings.filter(function (b) {
      if (!overlaps(b, r.from, r.to)) return false;
      if (b.status === "spam" && cal.status !== "spam") return false;
      if (cal.status === "open" && (b.status === "cancelled" || b.status === "spam")) return false;
      if (cal.status === "active" && ["completed", "cancelled", "spam"].indexOf(b.status) !== -1) return false;
      if (["open", "active", "all"].indexOf(cal.status) === -1 && b.status !== cal.status) return false;
      if (cal.service && b.service_code !== cal.service) return false;
      if (cal.sitter === "none" && b.matched_sitter_application_id) return false;
      if (cal.sitter && cal.sitter !== "none" && b.matched_sitter_application_id !== cal.sitter) return false;
      if (cal.customer && custKey(b) !== cal.customer) return false;
      if (cal.town && bookingTown(b) !== cal.town) return false;
      return true;
    }).sort(function (a, b) { return a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : (a.full_name || "").localeCompare(b.full_name || ""); });
  }
  function calSitters() {
    var list = approvedSitters();
    if (cal.sitter && cal.sitter !== "none") {
      var s = sitterById(cal.sitter);
      list = s ? [s] : [];
    }
    // A town chosen: sitters who live in it or cover it.
    if (cal.town) list = list.filter(function (s) { return sitterHomeTown(s) === cal.town || sitterTowns(s).indexOf(cal.town) !== -1; });
    return list.slice().sort(function (a, b) { return (a.full_name || "").localeCompare(b.full_name || ""); });
  }
  // Each sitter's state on one day: a-free, a-booked, a-off or a-clash.
  function sitterDay(s, day) {
    var off = state.unavail.filter(function (u) { return u.sitter_application_id === s.id && covers(u, day); });
    var jobs = state.bookings.filter(function (b) {
      return b.matched_sitter_application_id === s.id && ["matched", "quoted", "paid", "completed"].indexOf(b.status) !== -1 && covers(b, day);
    });
    return { s: s, off: off, jobs: jobs, key: off.length && jobs.length ? "a-clash" : off.length ? "a-off" : jobs.length ? "a-booked" : "a-free" };
  }

  function calSelect(label, value, options, onchange) {
    var sel = h("select", { onchange: function () { onchange(sel.value); cal.day = ""; renderList(); } },
      options.map(function (o) { return h("option", { value: o[0], selected: o[0] === value }, o[1]); }));
    return h("label", { class: "cal-filter" }, h("span", { text: label }), sel);
  }

  function calendarView() {
    var r = calRange();
    var wrap = h("div", { class: "rates cal" });
    var bookings = cal.bookings ? calBookings(r) : [];
    var sitters = cal.sitters ? calSitters() : [];

    // Month or dates
    var nav = h("div", { class: "cal-nav" },
      h("button", { class: "btn-small btn-ghost-dark", type: "button", "aria-label": "Previous month", onclick: function () {
        cal.month = monthShift(r.range ? r.from.slice(0, 7) : r.from.slice(0, 7), r.range ? 0 : -1); cal.from = cal.to = ""; cal.day = ""; renderList();
      } }, "‹"),
      h("h2", { class: "cal-title", text: r.label }),
      h("button", { class: "btn-small btn-ghost-dark", type: "button", "aria-label": "Next month", onclick: function () {
        cal.month = monthShift(r.from.slice(0, 7), r.range ? 0 : 1); cal.from = cal.to = ""; cal.day = ""; renderList();
      } }, "›"),
      h("button", { class: "btn-small btn-ghost-dark", type: "button", onclick: function () {
        cal.month = today().slice(0, 7); cal.from = cal.to = ""; cal.day = today(); renderList();
      } }, "Today"));

    var fromIn = h("input", { type: "date", value: cal.from, "aria-label": "From date" });
    var toIn = h("input", { type: "date", value: cal.to, "aria-label": "To date" });
    function applyDates() {
      cal.from = fromIn.value; cal.to = toIn.value || fromIn.value;
      if (cal.from && cal.to < cal.from) { var t = cal.from; cal.from = cal.to; cal.to = t; }
      cal.day = ""; renderList();
    }
    fromIn.addEventListener("change", function () { if (!toIn.value || toIn.value < fromIn.value) toIn.value = fromIn.value; applyDates(); });
    toIn.addEventListener("change", applyDates);

    var custs = {}, custList = [];
    state.bookings.forEach(function (b) { if (b.status === "spam") return; var k = custKey(b); if (!custs[k]) { custs[k] = 1; custList.push([k, custName(b)]); } });
    custList.sort(function (a, b) { return a[1].localeCompare(b[1]); });

    var filters = h("div", { class: "cal-filters" },
      h("label", { class: "cal-filter" }, h("span", { text: "From" }), fromIn),
      h("label", { class: "cal-filter" }, h("span", { text: "To" }), toIn),
      calSelect("Sitter", cal.sitter, [["", "All sitters"], ["none", "No sitter yet"]].concat(approvedSitters()
        .slice().sort(function (a, b) { return (a.full_name || "").localeCompare(b.full_name || ""); })
        .map(function (s) { return [s.id, s.full_name]; })), function (v) { cal.sitter = v; }),
      calSelect("Customer", cal.customer, [["", "All customers"]].concat(custList), function (v) { cal.customer = v; }),
      calSelect("Status", cal.status, CAL_STATUS, function (v) { cal.status = v; }),
      calSelect("Service", cal.service, [["", "All services"]].concat(state.serviceRows.map(function (s) { return [s.code, s.name]; })), function (v) { cal.service = v; }),
      h("label", { class: "cal-filter" }, h("span", { text: "Town" }), townSelect(cal.town, function (v) { cal.town = v; cal.day = ""; renderList(); })));

    var showRow = h("div", { class: "chips cal-show" },
      h("button", { class: "chip", type: "button", "aria-pressed": String(cal.bookings), onclick: function () { cal.bookings = !cal.bookings; renderList(); } }, "Booking requests"),
      h("button", { class: "chip", type: "button", "aria-pressed": String(cal.sitters), onclick: function () { cal.sitters = !cal.sitters; renderList(); } }, "Sitter availability"),
      h("span", { class: "grow" }),
      h("button", { class: "chip", type: "button", "aria-pressed": String(cal.view === "grid"), onclick: function () { cal.view = "grid"; renderList(); } }, "Calendar"),
      h("button", { class: "chip", type: "button", "aria-pressed": String(cal.view === "list"), onclick: function () { cal.view = "list"; renderList(); } }, "List"));

    var anyFilter = cal.from || cal.sitter || cal.customer || cal.status !== "open" || cal.service || cal.town;
    var top = h("div", { class: "edit-box" }, nav, filters, showRow,
      anyFilter ? h("p", { class: "small" }, h("a", { href: "#", onclick: function (e) {
        e.preventDefault(); cal.from = cal.to = cal.sitter = cal.customer = cal.service = cal.town = ""; cal.status = "open"; cal.day = ""; renderList();
      } }, "Clear filters")) : null,
      legend());
    wrap.appendChild(top);

    if (!state.unavailReady) {
      wrap.appendChild(h("p", { class: "form-status show info", text: "Sitters' days off aren't set up yet. Run run-in-supabase-sitter-availability.sql in Supabase, then run-in-supabase-audit-trail.sql again. Until then every sitter shows as available unless they're booked." }));
    }

    // Summary line
    var newN = bookings.filter(function (b) { return b.status === "new"; }).length;
    var noSitter = bookings.filter(function (b) { return !b.matched_sitter_application_id && ["cancelled", "spam", "completed"].indexOf(b.status) === -1; }).length;
    if (cal.bookings) {
      wrap.appendChild(h("p", { class: "cal-summary" },
        h("b", { text: bookings.length + (bookings.length === 1 ? " booking" : " bookings") }), " in this period",
        newN ? [" · ", h("b", { text: String(newN) }), " new"] : null,
        noSitter ? [" · ", h("b", { text: String(noSitter) }), " still need a sitter"] : null));
    }

    var days = [];
    for (var d = r.from; d <= r.to; d = dAdd(d, 1)) days.push(d);
    if (cal.day && (cal.day < r.from || cal.day > r.to)) cal.day = "";

    if (cal.view === "list") wrap.appendChild(calList(days, bookings, sitters));
    else {
      wrap.appendChild(calGrid(r, days, bookings, sitters));
      var panel = h("div", { id: "cal-day" });
      if (cal.day) panel.appendChild(dayPanel(cal.day, bookings, sitters));
      else panel.appendChild(h("p", { class: "muted small cal-hint", text: "Tap a day to see its bookings and which sitters are free." }));
      wrap.appendChild(panel);
    }
    return wrap;
  }

  function legend() {
    var box = h("div", { class: "cal-legend", "aria-label": "Colour key" });
    if (cal.bookings) box.appendChild(h("div", { class: "cal-legend-row" }, h("span", { class: "cal-legend-h", text: "Bookings" }),
      CAL_BOOKING_KEYS.filter(function (k) { return k[0] !== "c-cancel" || ["open", "active"].indexOf(cal.status) === -1; }).map(function (k) {
        return h("span", { class: "cal-key" }, h("span", { class: "cal-swatch " + k[0] }), k[1]);
      }), h("span", { class: "cal-key muted", text: "Name › = carries on from the day before" })));
    if (cal.sitters) box.appendChild(h("div", { class: "cal-legend-row" }, h("span", { class: "cal-legend-h", text: "Sitters" }),
      CAL_SITTER_KEYS.map(function (k) { return h("span", { class: "cal-key" }, h("span", { class: "cal-dot " + k[0] }), k[1]); })));
    return box;
  }

  function calGrid(r, days, bookings, sitters) {
    var start = dAdd(r.from, -dDay(r.from)), end = dAdd(r.to, 6 - dDay(r.to));
    var one = cal.sitter && cal.sitter !== "none" && sitters.length === 1 ? sitters[0] : null;
    var grid = h("div", { class: "cal-grid", role: "grid", "aria-label": "Calendar for " + r.label });
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach(function (w) { grid.appendChild(h("div", { class: "cal-wd", role: "columnheader", text: w })); });
    var t = today();
    for (var d = start; d <= end; d = dAdd(d, 1)) {
      (function (day) {
        var inRange = day >= r.from && day <= r.to;
        if (!inRange) { grid.appendChild(h("div", { class: "cal-cell out", "aria-hidden": "true" }, h("span", { class: "cal-num", text: String(+day.slice(8)) }))); return; }
        var list = bookings.filter(function (b) { return covers(b, day); });
        var sd = sitters.map(function (s) { return sitterDay(s, day); });
        var cls = "cal-cell" + (day === t ? " today" : "") + (day === cal.day ? " selected" : "") + (one ? " " + sd[0].key : "");
        var free = sd.filter(function (x) { return x.key === "a-free"; }).length;
        var off = sd.filter(function (x) { return x.key === "a-off" || x.key === "a-clash"; }).length;
        var label = dLong(day) + ": " + list.length + " bookings" + (cal.sitters ? ", " + free + " sitters available, " + off + " not available" : "");
        var cell = h("button", { class: cls, type: "button", role: "gridcell", "aria-label": label, "aria-pressed": String(day === cal.day), onclick: function () {
          cal.day = cal.day === day ? "" : day; renderList();
          var p = $("cal-day"); if (p && cal.day && p.scrollIntoView) p.scrollIntoView({ behavior: "smooth", block: "start" });
        } }, h("span", { class: "cal-num", text: String(+day.slice(8)) }));
        if (list.length) {
          var bars = h("span", { class: "cal-bars" });
          list.slice(0, 3).forEach(function (b) {
            var k = bookingKey(b);
            bars.appendChild(h("span", { class: "cal-bar " + k[0], title: custName(b) + " · " + serviceName(b.service_code) + " · " + k[1] },
              h("span", { class: "cal-bar-text", text: firstName(custName(b)) + (b.start_date === day ? "" : " ›") })));
          });
          if (list.length > 3) bars.appendChild(h("span", { class: "cal-more", text: "+" + (list.length - 3) }));
          cell.appendChild(bars);
        }
        if (cal.sitters && sitters.length) {
          if (one) cell.appendChild(h("span", { class: "cal-avail one" }, h("span", { class: "cal-dot " + sd[0].key }),
            h("span", { class: "cal-avail-text", text: { "a-free": "Free", "a-booked": "Booked", "a-off": "Off", "a-clash": "Clash" }[sd[0].key] })));
          else cell.appendChild(h("span", { class: "cal-avail" },
            h("span", { class: "cal-count" }, h("span", { class: "cal-dot a-free" }), String(free)),
            off ? h("span", { class: "cal-count" }, h("span", { class: "cal-dot a-off" }), String(off)) : null));
        }
        grid.appendChild(cell);
      })(d);
    }
    return h("div", { class: "cal-grid-wrap" }, grid);
  }

  function calList(days, bookings, sitters) {
    var box = h("div", { class: "cal-list" }), shown = 0;
    days.forEach(function (day) {
      var list = bookings.filter(function (b) { return covers(b, day); });
      var sd = sitters.map(function (s) { return sitterDay(s, day); });
      var offs = sd.filter(function (x) { return x.key === "a-off" || x.key === "a-clash"; });
      if (!list.length && !offs.length) return;
      shown++;
      box.appendChild(dayPanel(day, bookings, sitters, true));
    });
    if (!shown) box.appendChild(h("p", { class: "empty", text: "No bookings or days off in this period." }));
    else if (cal.sitters) box.appendChild(h("p", { class: "muted small", text: "Days with no bookings and nobody off are left out. All sitters are available on those days." }));
    return box;
  }

  function dayPanel(day, allBookings, sitters, compact) {
    var list = allBookings.filter(function (b) { return covers(b, day); });
    var sd = sitters.map(function (s) { return sitterDay(s, day); });
    var box = h("section", { class: "edit-box cal-day" + (compact ? " compact" : "") },
      h("h3", { class: "cal-day-h", text: compact ? dShort(day) : dLong(day) }));
    if (cal.bookings) {
      if (!compact) box.appendChild(h("h4", { text: "Bookings (" + list.length + ")" }));
      if (!list.length && !compact) box.appendChild(h("p", { class: "muted small", text: "No bookings on this day." }));
      list.forEach(function (b) {
        var k = bookingKey(b), s = b.matched_sitter_application_id && sitterById(b.matched_sitter_application_id);
        var when = b.start_date === day ? (b.end_date === day ? "This day only" : "Starts today, until " + fmtDate(b.end_date))
          : b.end_date === day ? "Last day" : "Day " + (nights(b.start_date, day) + 1) + " of " + (nights(b.start_date, b.end_date) + 1);
        box.appendChild(h("button", { class: "cal-booking " + k[0], type: "button", onclick: function () { openDetail("bookings", b.id); } },
          h("span", { class: "cal-swatch " + k[0] }),
          h("span", { class: "cal-booking-main" },
            h("b", { text: custName(b) }), " · " + serviceName(b.service_code) + " · " + suburbName(b.suburb_slug, b.area_other),
            h("span", { class: "cal-booking-sub", text: k[1] + " · " + (s ? "Sitter: " + s.full_name : "No sitter yet") + " · " + when }))));
      });
    }
    if (cal.sitters && sitters.length) {
      var groups = [["a-clash", "Booked but marked not available"], ["a-off", "Not available"], ["a-booked", "Booked"], ["a-free", "Available"]];
      groups.forEach(function (g) {
        var who = sd.filter(function (x) { return x.key === g[0]; });
        if (!who.length || (compact && g[0] === "a-free")) return;
        if (compact && g[0] === "a-booked") return;
        box.appendChild(h("h4", null, h("span", { class: "cal-dot " + g[0] }), " " + g[1] + " (" + who.length + ")"));
        if (g[0] === "a-free" || g[0] === "a-booked") {
          box.appendChild(h("p", { class: "cal-names" }, who.map(function (x, i) {
            return [i ? ", " : "", h("a", { href: "#", onclick: function (e) { e.preventDefault(); openDetail("sitters", x.s.id); } }, x.s.full_name),
              g[0] === "a-booked" ? " (" + x.jobs.map(custName).join(", ") + ")" : ""];
          })));
          return;
        }
        who.forEach(function (x) {
          x.off.forEach(function (u) {
            var msg = h("span", { class: "save-msg" });
            var del = h("button", { class: "btn-small btn-ghost-dark", type: "button" }, "Remove");
            del.addEventListener("click", function () {
              if (!window.confirm("Remove " + x.s.full_name + "'s days off (" + rangeText(u.start_date, u.end_date) + ")?")) return;
              del.disabled = true;
              api("sitter_unavailable_days?id=eq." + encodeURIComponent(u.id), { method: "DELETE" }).then(function () {
                state.unavail = state.unavail.filter(function (y) { return y.id !== u.id; }); renderList();
              }).catch(function (err) { del.disabled = false; msg.className = "save-msg err"; msg.textContent = err.message; });
            });
            box.appendChild(h("div", { class: "cal-off" },
              h("span", null, h("b", { text: x.s.full_name }), " · " + rangeText(u.start_date, u.end_date) + (u.note ? " · " + u.note : "") +
                (u.added_by === "admin" ? " · added by admin" : ""),
                g[0] === "a-clash" ? h("span", { class: "cal-booking-sub", text: "Also matched to: " + x.jobs.map(custName).join(", ") + ". Check with the sitter." }) : null),
              del, msg));
          });
        });
      });
    }
    if (!compact && state.unavailReady) box.appendChild(addDaysOffForm(day));
    return box;
  }

  function addDaysOffForm(day) {
    var d = h("details", { class: "edit-section cal-add" }, h("summary", { text: "Mark a sitter as not available" }));
    var sitterSel = h("select", { required: true }, [h("option", { value: "" }, "Choose a sitter")].concat(approvedSitters()
      .slice().sort(function (a, b) { return (a.full_name || "").localeCompare(b.full_name || ""); })
      .map(function (s) { return h("option", { value: s.id, selected: s.id === cal.sitter }, s.full_name); })));
    var from = h("input", { type: "date", value: day, required: true });
    var to = h("input", { type: "date", value: day, required: true });
    var note = h("input", { type: "text", maxlength: "200", placeholder: "e.g. on holiday" });
    var btn = h("button", { class: "btn-small btn-solid", type: "submit" }, "Save days off");
    var msg = h("span", { class: "save-msg", role: "status" });
    from.addEventListener("change", function () { if (!to.value || to.value < from.value) to.value = from.value; });
    var form = h("form", null, field("Sitter", sitterSel), h("div", { class: "cal-two" }, field("First day", from), field("Last day", to)),
      field("Note (optional)", note), h("div", { class: "save-row" }, btn, msg));
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      msg.className = "save-msg"; msg.textContent = "";
      if (!sitterSel.value || !from.value) { msg.className = "save-msg err"; msg.textContent = "Choose a sitter and the first day."; return; }
      var a = from.value, b = to.value || from.value;
      if (b < a) { var t = a; a = b; b = t; }
      btn.disabled = true;
      api("sitter_unavailable_days", { method: "POST", prefer: "return=representation",
        body: { sitter_application_id: sitterSel.value, start_date: a, end_date: b, note: note.value.trim() || null, added_by: "admin" } })
        .then(function (rows) { state.unavail = state.unavail.concat(rows || []); renderList(); })
        .catch(function (err) { btn.disabled = false; msg.className = "save-msg err"; msg.textContent = err.message; });
    });
    d.appendChild(form);
    return d;
  }

  // ---------------------------------------------------------------- history (audit log)
  var TABLE_LABELS = { customers: "Customer", booking_requests: "Booking", sitter_applications: "Sitter", sitter_bank_accounts: "Bank details",
    checkins: "Check-in", owner_reviews: "Review", payments: "Payment", contact_messages: "Message", profiles: "Login",
    rate_settings: "Rates", service_types: "Service", price_extras: "Price extra", message_templates: "WhatsApp message",
    customer_ratings: "Sitter's rating of owner", sitter_unavailable_days: "Sitter days off" };
  var TABLE_TABS = { customers: "customers", booking_requests: "bookings", sitter_applications: "sitters" };
  var FIELD_LABELS = { full_name: "Name", email: "Email", phone: "Phone", whatsapp_ok: "WhatsApp OK", street_address: "Address",
    address_lat: "Map pin (lat)", address_lon: "Map pin (lon)", suburb_slug: "Suburb", home_suburb_slug: "Home suburb", area_other: "Other area",
    town_slug: "Town", home_town_slug: "Home town", towns_covered: "Towns covered",
    rate_visit_from: "Preferred rate, visit (from)", rate_day_from: "Preferred rate, day (from)", rate_night_from: "Preferred rate, night (from)",
    pets: "Pets", pet_types: "Pet types", pet_count: "Number of pets", pet_details: "Care notes", notes: "Owner's notes", vet_name: "Vet",
    vet_phone: "Vet phone", vet_address: "Vet address", start_date: "From", end_date: "To", service_code: "Service", status: "Status",
    matched_sitter_application_id: "Sitter", quoted_amount: "Price quoted", yoco_reference: "Yoco reference", paid_at: "Owner paid on",
    sitter_payout: "Sitter payout", sitter_paid_at: "Sitter paid on", sitter_payout_reference: "EFT reference", admin_notes: "Admin notes",
    customer_id: "Customer", suburbs_covered: "Suburbs covered", services_offered: "Services", travel_km: "Travel km", has_transport: "Own transport",
    availability: "Availability", experience: "Experience", about: "About", id_checked_at: "ID checked", references_checked_at: "References checked",
    interviewed_at: "Interviewed", criminal_check_at: "Criminal check", show_on_site: "On the website", public_name: "Name shown",
    public_blurb: "Short intro", photo_path: "Photo", user_id: "Portal login", bank_name: "Bank", account_holder: "Account holder",
    account_number: "Account number", branch_code: "Branch code", account_type: "Account type", verified_at: "Bank details checked",
    sitter_application_id: "Sitter", commission_pct: "Your commission %", price: "Price", name: "Name", body: "Message", active: "Active",
    rating: "Stars", comment: "Comment", hidden: "Left out of average", display_name: "Name shown", rating_min_count: "Ratings needed",
    id_front_path: "ID photo (front)", id_back_path: "ID photo (back)", id_images_deleted_at: "ID photos deleted", id_documents: "ID photos", added_by: "Added by" };
  var ACTOR = { admin: "An admin", sitter: "A sitter", user: "A logged-in user", website: "Website form", system: "System (Supabase or payments)" };
  function fieldLabel(k) { return FIELD_LABELS[k] || cap(k.replace(/_/g, " ")); }
  function recordName(t, r) {
    if (!r) return "";
    if (t === "sitter_bank_accounts") { var s = sitterById(r.sitter_application_id); return (s ? s.full_name + ": " : "") + (r.bank_name || ""); }
    if (t === "sitter_unavailable_days") { var su = sitterById(r.sitter_application_id); return (su ? su.full_name + ": " : "") + fmtDate(r.start_date) + (r.end_date !== r.start_date ? " to " + fmtDate(r.end_date) : ""); }
    if (t === "checkins") { var b = state.bookings.filter(function (x) { return x.id === r.booking_request_id; })[0]; return b ? "for " + b.full_name : ""; }
    return r.full_name || r.display_name || r.name || r.code || r.key || "";
  }
  function showVal(k, v) {
    if (v == null || v === "") return "(empty)";
    if (k === "account_number") return "••••" + String(v).slice(-4);
    if (k === "id_front_path" || k === "id_back_path") return "photo stored";
    if (k === "matched_sitter_application_id" || k === "sitter_application_id") { var s = sitterById(v); return s ? s.full_name : "a sitter"; }
    if (k === "customer_id") { var c = customerById(v); return c ? c.full_name : "a customer"; }
    if (k === "suburb_slug" || k === "home_suburb_slug") return suburbName(v) || v;
    if (k === "town_slug" || k === "home_town_slug") return AR.townName(v) || v;
    if (k === "towns_covered" && Array.isArray(v)) return v.map(function (x) { return AR.shortTown(x); }).join(", ") || "(none)";
    if (k === "service_code") return serviceName(v);
    if (k === "suburbs_covered" && Array.isArray(v)) return v.map(function (x) { return suburbName(x) || x; }).join(", ") || "(none)";
    if (k === "services_offered" && Array.isArray(v)) return v.map(serviceName).join(", ") || "(none)";
    if (k === "pets" && Array.isArray(v)) return v.map(function (p) { return [p.name, PET_TYPE[p.type] || p.type, p.age].filter(Boolean).join(" "); }).join("; ") || "(none)";
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (/_at$/.test(k) && typeof v === "string") return fmtDateTime(v);
    if (Array.isArray(v)) return v.join(", ") || "(none)";
    if (typeof v === "object") return JSON.stringify(v);
    var t = String(v);
    return t.length > 160 ? t.slice(0, 157) + "..." : t;
  }
  function historyEntry(e, compact, after) {
    var row = e.new_row || e.old_row || {};
    var verb = { insert: "added", update: "changed", "delete": "deleted", restore: "restored", view: "viewed ID photos of" }[e.action];
    var name = recordName(e.table_name, row);
    var tab = TABLE_TABS[e.table_name];
    var exists = tab && state[tab].some(function (x) { return x.id === e.row_id; });
    var nameEl = name ? (exists && !compact ? h("a", { href: "#", onclick: function (ev) { ev.preventDefault(); openDetail(tab, e.row_id); } }, name) : h("strong", { text: name })) : null;
    var who = e.actor_email || ACTOR[e.actor_kind] || e.actor_kind;
    var item = h("li", { class: "hist hist-" + e.action },
      h("div", { class: "hist-head" },
        h("span", { class: "hist-when", text: fmtDateTime(e.at) }), " ",
        h("span", { class: "badge hist-badge", text: verb }), " ",
        compact ? null : [h("span", { text: (TABLE_LABELS[e.table_name] || e.table_name) + " " }), nameEl],
        h("span", { class: "muted", text: " by " + who })));
    if (e.action === "view") return item;
    if (e.action === "update" && e.changed) {
      item.appendChild(h("ul", { class: "hist-changes" }, e.changed.map(function (k) {
        return h("li", null, h("b", { text: fieldLabel(k) + ": " }), h("span", { class: "hist-old", text: showVal(k, e.old_row[k]) }), " → ",
          h("span", { text: showVal(k, e.new_row[k]) }));
      })));
    }
    if (e.action === "delete") {
      var msg = h("span", { class: "save-msg", role: "status" });
      var btn = h("button", { class: "btn-small btn-ghost-dark", type: "button" }, "Restore");
      btn.addEventListener("click", function () {
        savedBy(btn, msg, function () {
          return api("rpc/restore_deleted", { method: "POST", body: { p_audit_id: e.id } }).then(function (n) {
            return loadAll().then(function () {
              status(n ? "Restored " + n + (n === 1 ? " record." : " records.") : "Nothing to restore: it's already back.", "ok");
              if (after) after();
            });
          });
        });
      });
      item.appendChild(h("div", { class: "save-row" }, btn, msg));
    }
    return item;
  }
  function historyList(rows, compact, after) {
    if (!rows.length) return h("p", { class: "muted", text: "No changes recorded yet." });
    return h("ul", { class: "hist-list" }, rows.map(function (e) { return historyEntry(e, compact, after); }));
  }
  // History of one record, loaded when opened.
  function historyBox(table, id) {
    var body = h("div", null, h("p", { class: "muted", text: "Loading..." }));
    var d = h("details", { class: "edit-section" }, h("summary", { text: "Change history" }), body);
    var loaded = false;
    d.addEventListener("toggle", function () {
      if (!d.open || loaded) return; loaded = true;
      api("audit_log?select=*&table_name=eq." + table + "&row_id=eq." + encodeURIComponent(id) + "&order=at.desc&limit=200").then(function (rows) {
        body.textContent = ""; body.appendChild(historyList(rows, true));
      }).catch(function () { body.textContent = "The history isn't set up yet. Run the audit trail SQL file in Supabase."; });
    });
    return d;
  }
  var HIST_FILTERS = [["", "Everything"], ["customers", "Customers"], ["booking_requests", "Bookings"], ["sitter_applications", "Sitters"],
    ["sitter_bank_accounts", "Bank details"], ["sitter_unavailable_days", "Sitter days off"], ["ratings", "Ratings"], ["view", "ID photos viewed"], ["delete", "Deleted"], ["settings", "Settings"]];
  var histFilter = "";
  function historyView() {
    var wrap = h("div", { class: "rates" });
    var chips = h("div", { class: "chips" });
    var list = h("div", null, h("p", { class: "muted", text: "Loading..." }));
    HIST_FILTERS.forEach(function (f) {
      chips.appendChild(h("button", { class: "chip", type: "button", "aria-pressed": String(histFilter === f[0]), onclick: function () { histFilter = f[0]; renderList(); } }, f[1]));
    });
    wrap.appendChild(h("div", { class: "panel" }, h("h2", { class: "rates-h", text: "History" }),
      h("p", { text: "Every add, change and delete to customers, bookings, sitters, bank details and settings, with who did it and the old and new values. Nobody can edit or delete this history. Deleted records can be restored with everything deleted along with them." }),
      chips));
    wrap.appendChild(list);
    var q = "audit_log?select=*&order=at.desc&limit=300";
    if (histFilter === "delete") q += "&action=eq.delete";
    else if (histFilter === "view") q += "&action=eq.view";
    else if (histFilter === "ratings") q += "&table_name=in.(owner_reviews,customer_ratings)";
    else if (histFilter === "settings") q += "&table_name=in.(rate_settings,service_types,price_extras,message_templates,profiles)";
    else if (histFilter) q += "&table_name=eq." + histFilter;
    api(q).then(function (rows) {
      list.textContent = ""; list.appendChild(historyList(rows, false, renderList));
    }).catch(function () {
      list.textContent = "";
      list.appendChild(h("p", { class: "panel", text: "The history isn't set up yet. Run the audit trail SQL file in the Supabase SQL Editor, then press Refresh. Changes are recorded from then on." }));
    });
    return wrap;
  }

  // ---------------------------------------------------------------- WhatsApp messages
  // Ready-written messages (js/wa-templates.js, with the admin's own wording
  // from the WhatsApp tab). Buttons open WhatsApp with the text filled in;
  // nothing is ever sent automatically.
  var WA = window.FKH_WA;
  var AUDIENCES = [["owner", "To pet owners"], ["sitter", "To sitters"]];
  function templates(audience) {
    if (!WA) return [];
    return WA.merge(state.templateRows).filter(function (t) { return !audience || t.audience === audience; });
  }
  function sitterFirst(s) { return s ? firstName(s.full_name) : ""; }
  function portalLink() { return SITE + "/sitter/"; }
  function bookingVars(b, s) {
    var names = Array.isArray(b.pets) ? b.pets.map(function (p) { return p && p.name; }) : [];
    var reviewed = state.reviews.some(function (r) { return r.booking_request_id === b.id; });
    return {
      owner_name: firstName(b.full_name), pet_names: (WA && WA.list(names)) || (b.pet_count > 1 ? "your pets" : "your pet"), pet_types: pets(b.pet_types).toLowerCase(),
      pet_count: b.pet_count, service: serviceName(b.service_code).toLowerCase(),
      dates: fmtDate(b.start_date) + " to " + fmtDate(b.end_date), start_date: fmtDate(b.start_date), end_date: fmtDate(b.end_date),
      suburb: suburbName(b.suburb_slug, b.area_other), amount: rand(b.quoted_amount), payout: rand(b.sitter_payout),
      reference: b.sitter_payout_reference || "", sitter_name: sitterFirst(s),
      payment_link: b.pay_token && b.status !== "paid" && b.status !== "completed" ? SITE + "/pay/?t=" + b.pay_token : "",
      review_link: state.reviewsReady && b.review_token && !reviewed ? SITE + "/leave-a-review.html?t=" + b.review_token : "",
      portal_link: portalLink(), owner_portal_link: ownerLink(b.customer_id && customerById(b.customer_id))
    };
  }
  function sitterVars(s) { return { sitter_name: sitterFirst(s), portal_link: portalLink() }; }
  function suggestedOwnerTemplate(b) {
    if (b.status === "matched") return "sitter_assigned";
    if (b.status === "quoted") return "quote_payment";
    if (b.status === "paid") return b.start_date > today() ? "reminder_before" : "owner_portal_link";
    if (b.status === "completed") return "review_request";
    return "booking_received";
  }
  // A message fits when its opening line can be filled in completely.
  function usable(t, vars) {
    var first = String(t.body || "").split("\n").filter(function (l) { return l.trim(); })[0] || "";
    return !/\{([a-z_]+)\}/.test(first.replace(/\{([a-z_]+)\}/g, function (m, k) { return vars[k] == null || vars[k] === "" ? m : ""; }));
  }
  function copyButton(getText) {
    var btn = h("button", { class: "btn-small btn-ghost-dark", type: "button" }, "Copy text");
    btn.addEventListener("click", function () {
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(getText()).then(function () {
        btn.textContent = "Copied"; setTimeout(function () { btn.textContent = "Copy text"; }, 1500);
      });
    });
    return btn;
  }
  // o: { audience, phone, ok, to, vars(), pick }
  function waComposer(o) {
    if (!WA) return null;
    var vars = o.vars();
    var list = templates(o.audience).filter(function (t) { return t.active !== false && usable(t, vars); });
    if (!list.length) return null;
    var number = o.ok ? waNumber(o.phone) : "";
    var sel = h("select", { "aria-label": "Message" }, list.map(function (t) {
      return h("option", { value: t.code, selected: t.code === o.pick }, t.name);
    }));
    var text = h("textarea", { rows: "5", maxlength: "1500", "aria-label": "Message text" });
    var go = h("a", { class: "btn-small btn-wa", target: "_blank", rel: "noopener" }, "Open in WhatsApp to " + o.to);
    function link() { go.href = "https://wa.me/" + number + "?text=" + encodeURIComponent(text.value.trim()); }
    function fill() {
      var t = list.filter(function (x) { return x.code === sel.value; })[0] || list[0];
      text.value = WA.render(t.body, o.vars()); link();
    }
    sel.addEventListener("change", fill); text.addEventListener("input", link); fill();
    return h("div", { class: "wa-box" },
      h("div", { class: "field" }, h("label", { text: "Ready-written WhatsApp message" }), sel),
      text,
      h("p", { class: "small muted", text: "You can change the text before opening WhatsApp. Edit the standard wording on the WhatsApp tab." }),
      h("div", { class: "contact-row" },
        number ? go : h("span", { class: "small muted", text: o.ok ? "No WhatsApp number saved. " : "Prefers not to use WhatsApp. " }),
        copyButton(function () { return text.value; })));
  }
  // Pay run: tell the sitter their payout is on its way, with the EFT reference typed above.
  function payoutWa(s, amount, refInput) {
    if (!WA || !s) return null;
    var t = templates("sitter").filter(function (x) { return x.code === "payout_done" && x.active !== false; })[0];
    var n = waNumber(s.phone);
    if (!t || !n) return null;
    var a = h("a", { class: "btn-small btn-wa", target: "_blank", rel: "noopener" }, "Tell " + sitterFirst(s) + " on WhatsApp");
    function upd() {
      a.href = "https://wa.me/" + n + "?text=" + encodeURIComponent(WA.render(t.body,
        { sitter_name: sitterFirst(s), payout: rand(amount), reference: refInput.value.trim(), portal_link: portalLink() }));
    }
    refInput.addEventListener("input", upd); upd();
    return a;
  }

  // The WhatsApp tab: edit the standard wording.
  var SAMPLE = {
    owner_name: "Sarah", pet_names: "Bella and Milo", pet_types: "dogs", pet_count: 2, service: "house sitting",
    dates: "12 Dec 2026 to 19 Dec 2026", start_date: "12 Dec 2026", end_date: "19 Dec 2026", suburb: "Durbanville",
    amount: "R2 660", payout: "R1 862", reference: "FKH Thandi 1219", sitter_name: "Thandi",
    payment_link: "https://www.furkidshome.co.za/pay/?t=...", review_link: "https://www.furkidshome.co.za/leave-a-review.html?t=...",
    portal_link: "https://www.furkidshome.co.za/sitter/", owner_portal_link: "https://www.furkidshome.co.za/my/#k=..."
  };
  function templatesView() {
    var wrap = h("div", { class: "rates" });
    if (!WA) { wrap.appendChild(h("p", { class: "empty", text: "The message templates didn't load. Refresh the page." })); return wrap; }
    if (!state.templatesReady) {
      wrap.appendChild(h("div", { class: "panel" }, h("h2", { text: "WhatsApp messages" }),
        h("p", { text: "You can already use the built-in messages in each booking. To change the wording, run the WhatsApp SQL file in the Supabase SQL Editor, then press Refresh." })));
      return wrap;
    }
    wrap.appendChild(h("div", { class: "panel" },
      h("h2", { class: "rates-h", text: "WhatsApp messages" }),
      h("p", { text: "These messages appear in each booking, the pay run and the sitter portal. Pressing the button opens WhatsApp with the message ready; you check it and press send. Use these placeholders and they're filled in from the booking. A line whose placeholder has no value yet (such as a payment link) is left out." }),
      h("dl", { class: "facts placeholders" }, Object.keys(WA.PLACEHOLDERS).map(function (k) {
        return [h("dt", null, h("code", { text: "{" + k + "}" })), h("dd", { text: WA.PLACEHOLDERS[k] })];
      }))));
    AUDIENCES.forEach(function (a) {
      wrap.appendChild(h("h2", { class: "rates-h", text: a[1] }));
      templates(a[0]).forEach(function (t) { wrap.appendChild(templateBox(t)); });
      wrap.appendChild(templateBox({ code: "", audience: a[0], name: "", body: "", active: true, builtin: false, isNew: true }));
    });
    return wrap;
  }
  function isDefault(code) { return WA.DEFAULTS.some(function (d) { return d.code === code; }); }
  function templateBox(t) {
    var name = h("input", { type: "text", maxlength: "80", value: t.name });
    var body = h("textarea", { rows: "6", maxlength: "1500" }); body.value = t.body;
    var active = h("input", { type: "checkbox", checked: t.active !== false });
    var preview = h("p", { class: "wa-preview" });
    function upd() { preview.textContent = WA.render(body.value, SAMPLE) || "(empty)"; }
    body.addEventListener("input", upd); upd();
    var msg = h("span", { class: "save-msg", role: "status" });
    var btn = h("button", { class: "btn-small btn-solid", type: "submit" }, t.isNew ? "Add message" : "Save");
    var reset = null;
    if (!t.isNew && !t.builtin) {
      reset = h("button", { class: "btn-small btn-ghost-dark", type: "button" }, isDefault(t.code) ? "Back to the built-in wording" : "Delete");
      reset.addEventListener("click", function () {
        if (!isDefault(t.code) && !window.confirm("Delete the message \"" + t.name + "\"?")) return;
        savedBy(reset, msg, function () {
          return api("message_templates?code=eq." + encodeURIComponent(t.code), { method: "DELETE" }).then(function () {
            state.templateRows = state.templateRows.filter(function (r) { return r.code !== t.code; });
            renderList();
          });
        });
      });
    }
    var form = h(t.isNew ? "details" : "div", { class: "edit-box template-box" });
    var inner = h("form", null,
      h("div", { class: "field-row" }, field("Name", name), h("div", { class: "field" }, h("label", null, active, " Show this message"))),
      field("Message", body),
      h("p", { class: "small muted", text: "Example, with made-up details:" }), preview,
      h("div", { class: "save-row" }, btn, reset, msg));
    if (t.isNew) form.appendChild(h("summary", { text: "Add a new message" }));
    else form.appendChild(h("p", { class: "small muted" }, t.builtin ? "Built-in wording" : "Your wording"));
    form.appendChild(inner);
    inner.addEventListener("submit", function (e) {
      e.preventDefault();
      savedBy(btn, msg, function () {
        if (!name.value.trim()) throw new Error("Give the message a name");
        if (!body.value.trim()) throw new Error("Write the message");
        var row = {
          code: t.code || ("custom_" + Date.now().toString(36)), audience: t.audience, name: name.value.trim(),
          body: body.value.trim(), active: active.checked, sort_order: t.isNew ? 900 : (t.sort_order || 0)
        };
        return api("message_templates?on_conflict=code", { method: "POST", body: row,
          prefer: "resolution=merge-duplicates,return=representation" }).then(function (rows) {
          if (!rows || !rows.length) throw new Error("Not saved. Is this login an admin?");
          state.templateRows = state.templateRows.filter(function (r) { return r.code !== row.code; }).concat(rows);
          if (t.isNew || t.builtin) renderList();
        });
      });
    });
    return form;
  }

  function csvCell(v) {
    if (v == null) return "";
    if (Array.isArray(v)) v = v.map(function (x) { return x && typeof x === "object" ? JSON.stringify(x) : x; }).join("; ");
    else if (typeof v === "object") v = JSON.stringify(v);
    v = String(v);
    if (/^[=+\-@]/.test(v)) v = "'" + v; // stop spreadsheet formulas from visitor text
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function downloadCsv(rows, filename) {
    var csv = rows.map(function (r) { return r.map(csvCell).join(","); }).join("\r\n");
    var a = h("a", { href: URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" })), download: filename });
    document.body.appendChild(a); a.click(); a.remove();
  }
  function exportCsv() {
    var tab = state.tab, rows = state[tab];
    if (!rows || !rows.length) { status("Nothing to export yet.", "info"); return; }
    var cols = Object.keys(rows[0]);
    var name = { bookings: "booking-requests", sitters: "sitter-applications", messages: "contact-messages", customers: "customers", reviews: "owner-reviews" }[tab];
    downloadCsv([cols].concat(rows.map(function (r) { return cols.map(function (c) { return r[c]; }); })), "fur-kids-" + name + "-" + today() + ".csv");
  }

  start();
})();
