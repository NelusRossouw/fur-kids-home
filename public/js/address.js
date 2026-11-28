/* Address lookup (Geoapify autocomplete) for inputs marked data-address-lookup.

   As someone types, it suggests real addresses in Nelson Mandela Bay.
   - data-address-lookup="home": picking an address also fills the hidden
     address_lat / address_lon fields and sets the form's suburb list
     (suburb_slug or home_suburb_slug) to the matching suburb, or to
     "Somewhere else" + the area name.
   - data-address-lookup="plain": just fills in the address (e.g. the vet's).

   Switched off until GEOAPIFY_KEY is set in the hosting environment variables;
   until then these are normal text boxes. Addresses are private: they're saved
   only on the booking request, which only admins can read. */
(function () {
  "use strict";
  var C = window.FKH_CONFIG || {};
  var KEY = C.geoapifyKey || "";

  // Nelson Mandela Bay: Gqeberha, Kariega, Despatch and surrounds (lon1,lat1,lon2,lat2).
  var RECT = "25.25,-34.10,25.80,-33.65";
  var CENTRE = "25.57,-33.96";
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
      "&filter=rect:" + RECT + "&bias=proximity:" + CENTRE +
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
    var suburbSel = mode === "home" ? form.querySelector('select[name$="suburb_slug"]') : null;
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
    function matchSuburb(r) {
      var names = [r.suburb, r.district, r.neighbourhood, r.quarter].map(norm).filter(Boolean);
      var opts = Array.prototype.slice.call(suburbSel.options);
      for (var i = 0; i < names.length; i++) {
        if (ALIASES[names[i]]) return { slug: ALIASES[names[i]] };
        for (var j = 0; j < opts.length; j++) {
          if (opts[j].value && opts[j].value !== "other" && norm(opts[j].text) === names[i]) return { slug: opts[j].value };
        }
      }
      return { other: r.suburb || r.district || r.neighbourhood || r.city || "" };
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
      var m = matchSuburb(r);
      if (m.slug) {
        suburbSel.value = m.slug;
        note.textContent = "Suburb set to " + suburbSel.options[suburbSel.selectedIndex].text + ".";
      } else if (m.other) {
        suburbSel.value = "other";
        if (areaOther && !areaOther.value) areaOther.value = m.other.slice(0, 80);
        note.textContent = "That's outside our current suburbs, but please carry on: we're growing.";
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
