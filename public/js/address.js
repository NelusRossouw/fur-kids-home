/* Address lookup (Geoapify autocomplete) for inputs marked data-address-lookup.

   As someone types, it suggests real addresses in the provinces we serve
   (the Eastern Cape for now; see js/areas.js).
   - data-address-lookup="home": picking an address also fills the hidden
     address_lat / address_lon fields and sets the form's town and suburb
     lists to the matching town and suburb, or to "My suburb isn't listed"
     + the area name.
   - data-address-lookup="plain": just fills in the address (e.g. the vet's).

   Switched off until GEOAPIFY_KEY is set in the hosting environment variables;
   until then these are normal text boxes. Addresses are private: they're saved
   only on the booking request, which only admins can read. */
(function () {
  "use strict";
  var C = window.FKH_CONFIG || {};
  var KEY = C.geoapifyKey || "";

  // The box around the provinces we serve (lon1,lat1,lon2,lat2), from js/areas.js.
  var A = window.FKHAreas;
  function rect() { return (A && A.bbox()) || "22.70,-34.30,30.25,-30.00"; }
  var MIN_CHARS = 3, DELAY = 300;
  var cache = {};

  // Names Geoapify may use for our suburbs, mapped to the suburb list values.
  var ALIASES = { "walmer": "walmer", "walmer heights": "walmer", "walmer downs": "walmer",
    "summerstrand": "summerstrand", "mill park": "mill-park", "lovemore heights": "lovemore-heights",
    "lovemore park": "lovemore-heights", "sunridge park": "sunridge-park", "charlo": "charlo" };

  function norm(s) { return String(s || "").toLowerCase().replace(/[^a-z ]/g, "").trim(); }

  function fetchSuggestions(q) {
    if (cache[q]) return Promise.resolve(cache[q]);
    var url = "https://api.geoapify.com/v1/geocode/autocomplete?format=json&limit=5&lang=en" +
      "&filter=rect:" + rect() + "&bias=countrycode:za" +
      "&text=" + encodeURIComponent(q) + "&apiKey=" + encodeURIComponent(KEY);
    return fetch(url).then(function (r) { return r.ok ? r.json() : { results: [] }; })
      .catch(function () { return { results: [] }; })
      .then(function (j) { cache[q] = (j && j.results) || []; return cache[q]; });
  }

  function attach(input) {
    var mode = input.getAttribute("data-address-lookup");
    var form = input.form;
    var lat = mode === "home" ? form.querySelector('[name="address_lat"]') : null;
    var lon = mode === "home" ? form.querySelector('[name="address_lon"]') : null;
    var suburbSel = mode === "home" ? form.querySelector('select[data-area="suburb"]') : null;
    var areaOther = mode === "home" ? form.querySelector('[name="area_other"]') : null;

    function clearPoint() { if (lat) { lat.value = ""; lon.value = ""; lat.defaultValue = ""; lon.defaultValue = ""; } }
    form.addEventListener("reset", function () { setTimeout(function () { clearPoint(); note.textContent = ""; }, 0); close(); });

    var list = document.createElement("ul");
    list.id = input.id + "_list";
    list.className = "addr-list";
    list.setAttribute("role", "listbox");
    list.hidden = true;
    var note = document.createElement("p");
    note.className = "addr-note small muted";
    note.setAttribute("aria-live", "polite");
    input.insertAdjacentElement("afterend", list);
    list.insertAdjacentElement("afterend", note);
    if (!KEY) return;

    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-controls", list.id);
    input.setAttribute("autocomplete", "off");

    var results = [], active = -1, timer = null, seq = 0;

    function close() {
      list.hidden = true; list.textContent = ""; active = -1;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }
    function label(r) {
      return { line1: r.address_line1 || r.formatted || "",
               line2: (r.address_line2 || "").replace(/,?\s*South Africa$/, "") };
    }
    function render() {
      list.textContent = "";
      if (!results.length) { close(); return; }
      results.forEach(function (r, i) {
        var l = label(r);
        var li = document.createElement("li");
        li.id = list.id + "_" + i;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(i === active));
        var b = document.createElement("strong"); b.textContent = l.line1;
        var s = document.createElement("span"); s.textContent = l.line2;
        li.appendChild(b); li.appendChild(s);
        li.addEventListener("mousedown", function (e) { e.preventDefault(); pick(i); });
        list.appendChild(li);
      });
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      if (active >= 0) input.setAttribute("aria-activedescendant", list.id + "_" + active);
      else input.removeAttribute("aria-activedescendant");
    }
    function matchTown(r) {
      if (!A) return null;
      var names = [r.city, r.town, r.village, r.hamlet, r.municipality, r.county];
      for (var i = 0; i < names.length; i++) { var t = names[i] && A.findTown(names[i]); if (t) return t; }
      return null;
    }
    function matchSuburb(r, town) {
      var names = [r.suburb, r.district, r.neighbourhood, r.quarter].map(norm).filter(Boolean);
      var subs = town && A ? A.suburbsOf(town) : [];
      for (var i = 0; i < names.length; i++) {
        if (ALIASES[names[i]] && (!town || town === "gqeberha")) return { slug: ALIASES[names[i]] };
        for (var j = 0; j < subs.length; j++) {
          if (norm(subs[j].name) === names[i]) return { slug: subs[j].slug };
        }
      }
      return { other: r.suburb || r.district || r.neighbourhood || "" };
    }
    function pick(i) {
      var r = results[i];
      if (!r) return;
      var l = label(r);
      input.value = (l.line1 + (l.line2 ? ", " + l.line2 : "")).slice(0, 200);
      close();
      if (mode !== "home") return;
      lat.value = r.lat != null ? Number(r.lat).toFixed(6) : "";
      lon.value = r.lon != null ? Number(r.lon).toFixed(6) : "";
      var town = matchTown(r);
      var m = matchSuburb(r, town);
      if (town && form.fkhAreas) {
        form.fkhAreas.set(town, m.slug || null, m.other || "");
        var where = A.label(m.slug || null, null, town) || A.shortTown(town);
        note.textContent = m.slug ? "Area set to " + where + "." :
          "Town set to " + A.shortTown(town) + (m.other ? ". Check the suburb below." : ".");
      } else if (suburbSel) {
        if (areaOther && !areaOther.value && (m.other || r.city)) areaOther.value = (m.other || r.city).slice(0, 80);
        note.textContent = "We couldn't match that town to our list. Please choose your town or city below, or the nearest one.";
      }
    }

    input.addEventListener("input", function () {
      clearPoint(); note.textContent = "";
      clearTimeout(timer);
      var q = input.value.trim();
      if (q.length < MIN_CHARS) { seq++; close(); return; }
      timer = setTimeout(function () {
        var mine = ++seq;
        fetchSuggestions(q).then(function (rows) {
          if (mine !== seq) return; // a newer search has started
          results = rows; active = -1; render();
        });
      }, DELAY);
    });
    input.addEventListener("keydown", function (e) {
      if (list.hidden) return;
      if (e.key === "ArrowDown") { e.preventDefault(); active = (active + 1) % results.length; render(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); active = active <= 0 ? results.length - 1 : active - 1; render(); }
      else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(active); }
      else if (e.key === "Escape") { close(); }
    });
    input.addEventListener("blur", function () { setTimeout(close, 120); });
  }

  document.querySelectorAll("[data-address-lookup]").forEach(attach);
})();
