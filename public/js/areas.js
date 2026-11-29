/* Service areas: province > town or city > suburb.

   window.FKH_AREAS (js/areas-data.js) is the built-in list. When Supabase is
   set up, the live provinces / towns / suburbs tables replace it, so new
   towns added in the database appear on the site without a code change.

   Used by the booking and sitter forms (area pickers), the Our sitters page,
   the portals and the admin. Exposes window.FKHAreas:
     ready                 Promise, resolves once the live list has loaded (or failed)
     town(slug), suburb(slug), province(code)
     townOf(suburbSlug)    the town slug a suburb belongs to
     towns(provinceCode?)  active towns, sorted by name
     suburbsOf(townSlug)   active suburbs in a town, sorted by name
     label(suburbSlug, areaOther, townSlug)  e.g. "Walmer, Gqeberha"
     covers(sitter, area)  does a sitter cover an area? (see below)
     bindPicker(form)      wires the province / town / suburb selects in a form
     fillTownSelect(sel, selected, opts)
*/
(function () {
  "use strict";
  var D = window.FKH_AREAS || { provinces: [], towns: [], suburbs: [] };
  var C = window.FKH_CONFIG || {};
  var idx = {};

  function cleanName(n) { return String(n || "").replace(/\s*\(.*\)\s*$/, ""); }
  function norm(s) { return String(s || "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim(); }

  function index() {
    idx = { p: {}, t: {}, s: {}, byTown: {}, names: {} };
    D.provinces.forEach(function (p) { idx.p[p.code] = p; });
    D.towns.forEach(function (t) {
      idx.t[t.slug] = t;
      idx.byTown[t.slug] = [];
      // "Makhanda (Grahamstown)" can be found as either name.
      idx.names[norm(t.name)] = t.slug;
      idx.names[norm(cleanName(t.name))] = t.slug;
      var m = /\(([^)]+)\)/.exec(t.name);
      if (m) idx.names[norm(m[1])] = t.slug;
    });
    // Older and other names that address lookups may still use.
    var old = { "port elizabeth": "gqeberha", "uitenhage": "kariega", "grahamstown": "makhanda",
      "king williams town": "qonce", "queenstown": "komani", "umtata": "mthatha", "elliot": "khowa",
      "gcuwa": "butterworth", "idutywa": "dutywa", "bizana": "mbizana", "jbay": "jeffreys-bay", "j bay": "jeffreys-bay",
      "nelson mandela bay": "gqeberha", "nelson mandela bay metropolitan municipality": "gqeberha",
      "buffalo city": "east-london", "buffalo city metropolitan municipality": "east-london" };
    Object.keys(old).forEach(function (k) { if (idx.t[old[k]] && !idx.names[k]) idx.names[k] = old[k]; });
    D.suburbs.forEach(function (s) {
      idx.s[s.slug] = s;
      if (idx.byTown[s.town]) idx.byTown[s.town].push(s);
    });
    Object.keys(idx.byTown).forEach(function (k) {
      idx.byTown[k].sort(function (a, b) { return a.name.localeCompare(b.name); });
    });
  }
  index();

  function isActiveProvince(code) { var p = idx.p[code]; return !p || p.active !== false; }
  function activeTowns(province) {
    return D.towns.filter(function (t) {
      return t.active !== false && isActiveProvince(t.province) && (!province || t.province === province);
    }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }
  function suburbsOf(town) {
    return (idx.byTown[town] || []).filter(function (s) { return s.active !== false; });
  }
  function townOf(suburb) { var s = idx.s[suburb]; return s ? s.town : null; }
  function townName(slug) { var t = idx.t[slug]; return t ? t.name : (slug || ""); }
  function shortTown(slug) { var t = idx.t[slug]; return t ? cleanName(t.name) : (slug || ""); }

  // "Walmer, Gqeberha"; a typed area as it was saved; or just the town.
  function label(suburbSlug, areaOther, townSlug) {
    if (suburbSlug) {
      var s = idx.s[suburbSlug];
      if (!s) return suburbSlug;
      return s.name + ", " + shortTown(s.town);
    }
    if (areaOther) return areaOther;
    return townSlug ? shortTown(townSlug) : "";
  }

  // A sitter covers an area when:
  //   - they ticked that suburb, or
  //   - they cover the whole town, and haven't narrowed that town down to
  //     particular suburbs (ticking suburbs in a town limits them to those).
  // area: { suburb_slug, town_slug }.  sitter: { suburbs_covered, towns_covered }
  function covers(sitter, area) {
    var subs = sitter.suburbs_covered || [], towns = sitter.towns_covered || [];
    var sub = area.suburb_slug || null;
    var town = area.town_slug || townOf(sub);
    if (sub && subs.indexOf(sub) !== -1) return true;
    if (!town || towns.indexOf(town) === -1) return false;
    if (!sub) return true;
    var narrowed = subs.some(function (x) { return townOf(x) === town; });
    return !narrowed;
  }

  // ---------- Form pickers ----------
  // <select data-area="province">  (no name: not saved, only filters the towns)
  // <select data-area="town" name="town_slug">
  // <select data-area="suburb" name="suburb_slug">  + <input name="area_other">
  function opt(value, text, selected) {
    var o = document.createElement("option");
    o.value = value; o.textContent = text;
    if (selected) o.selected = true;
    return o;
  }

  // Towns grouped by district. opts.placeholder, opts.province, opts.counts {slug: n}
  function fillTownSelect(sel, selected, opts) {
    opts = opts || {};
    var keep = selected != null ? selected : sel.value;
    sel.textContent = "";
    sel.appendChild(opt("", opts.placeholder || "Choose your town or city"));
    var groups = {}, order = [];
    activeTowns(opts.province).forEach(function (t) {
      if (opts.only && opts.only.indexOf(t.slug) === -1) return;
      var g = t.district || "Other";
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(t);
    });
    // Metros first (they're where most people are), then districts A to Z.
    var metros = ["Nelson Mandela Bay", "Buffalo City"];
    order.sort(function (a, b) {
      var ia = metros.indexOf(a), ib = metros.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 9 : ia) - (ib === -1 ? 9 : ib);
      return a.localeCompare(b);
    });
    order.forEach(function (g) {
      var og = document.createElement("optgroup");
      og.label = g;
      groups[g].forEach(function (t) {
        var n = opts.counts ? (opts.counts[t.slug] || 0) : null;
        og.appendChild(opt(t.slug, t.name + (n ? " (" + n + ")" : ""), t.slug === keep));
      });
      sel.appendChild(og);
    });
    if (keep && !sel.value && idx.t[keep]) sel.appendChild(opt(keep, idx.t[keep].name, true));
  }

  function fillSuburbSelect(sel, town, selected) {
    sel.textContent = "";
    var list = suburbsOf(town);
    sel.appendChild(opt("", town ? "Choose your suburb" : "Choose your town first"));
    list.forEach(function (s) { sel.appendChild(opt(s.slug, s.name, s.slug === selected)); });
    sel.appendChild(opt("other", "My suburb isn't listed (type it below)", selected === "other"));
    return list.length;
  }

  function closestField(el) { return el && (el.closest(".field") || el.parentNode); }

  function bindPicker(form) {
    var prov = form.querySelector('select[data-area="province"]');
    var town = form.querySelector('select[data-area="town"]');
    var sub = form.querySelector('select[data-area="suburb"]');
    var other = form.querySelector('[name="area_other"]');
    if (!town) return;
    var otherLabel = other && form.querySelector('label[for="' + other.id + '"]');
    var otherText = otherLabel ? otherLabel.innerHTML : "";

    function provinces() { return D.provinces.filter(function (p) { return p.active !== false; }); }
    function syncProvince() {
      if (!prov) return;
      var list = provinces(), keep = prov.value;
      prov.textContent = "";
      list.forEach(function (p) { prov.appendChild(opt(p.code, p.name, p.code === keep)); });
      if (!prov.value && list[0]) prov.value = list[0].code;
      // With one province there's nothing to choose: show it as a note instead.
      var f = closestField(prov);
      if (f) f.hidden = list.length < 2;
      var note = form.querySelector("[data-area-province-note]");
      if (note) note.textContent = list.length < 2 && list[0] ? "We cover towns across the " + list[0].name + "." : "";
    }
    function syncTowns(selected) {
      fillTownSelect(town, selected, { province: prov ? prov.value : null });
    }
    function syncSuburbs(selected) {
      if (!sub) return;
      var n = fillSuburbSelect(sub, town.value, selected);
      var f = closestField(sub);
      var none = !!town.value && n === 0;
      if (f) f.hidden = none;
      sub.required = !none;
      if (none) sub.value = "other";
      if (otherLabel) {
        otherLabel.innerHTML = none ? "Suburb or area <span class=\"muted small\">(optional)</span>" : otherText;
      }
    }

    syncProvince(); syncTowns(); syncSuburbs();
    if (prov) prov.addEventListener("change", function () { syncTowns(""); syncSuburbs(""); });
    town.addEventListener("change", function () {
      syncSuburbs("");
      form.dispatchEvent(new CustomEvent("fkh:town", { detail: { town: town.value } }));
    });
    form.addEventListener("reset", function () { setTimeout(function () { syncProvince(); syncTowns(""); syncSuburbs(""); }, 0); });

    form.fkhAreas = {
      // Used by the address lookup: set town and suburb from a picked address.
      set: function (townSlug, suburbSlug, areaText) {
        if (townSlug && idx.t[townSlug]) {
          if (prov && idx.t[townSlug].province) prov.value = idx.t[townSlug].province;
          syncTowns(townSlug); town.value = townSlug;
          syncSuburbs(suburbSlug || (sub && suburbsOf(townSlug).length ? "other" : ""));
          form.dispatchEvent(new CustomEvent("fkh:town", { detail: { town: townSlug } }));
        }
        if (!suburbSlug && areaText && other && !other.value) other.value = areaText.slice(0, 80);
      },
      refresh: function () { var t = town.value, s = sub ? sub.value : ""; syncProvince(); syncTowns(t); syncSuburbs(s); }
    };
    return form.fkhAreas;
  }

  // Preselect from ?town=gqeberha&area=walmer (links from the Our sitters page).
  function applyQuery(form) {
    var p = new URLSearchParams(location.search);
    var area = p.get("area"), t = p.get("town");
    if (area && idx.s[area]) t = idx.s[area].town;
    if (t && idx.t[t] && form.fkhAreas) form.fkhAreas.set(t, area && idx.s[area] ? area : null);
  }

  // ---------- Live list from Supabase ----------
  function headers() {
    var k = C.supabaseAnonKey || "";
    return k.indexOf("eyJ") === 0 ? { apikey: k, Authorization: "Bearer " + k } : { apikey: k };
  }
  function setData(d) {
    if (!d || !d.towns || !d.towns.length) return;
    D = { provinces: d.provinces && d.provinces.length ? d.provinces : D.provinces, towns: d.towns, suburbs: d.suburbs || [] };
    index();
  }
  function loadLive() {
    var url = (C.supabaseUrl || "").replace(/\/+$/, "");
    if (!url || !C.supabaseAnonKey || url.indexOf("YOUR-") !== -1) return Promise.resolve(false);
    function get(path) {
      return fetch(url + "/rest/v1/" + path, { headers: headers() }).then(function (r) {
        if (!r.ok) throw new Error(r.status); return r.json();
      });
    }
    return Promise.all([
      get("provinces?select=code,name,active&order=name"),
      get("towns?select=slug,name,province_code,district,active&order=name"),
      get("suburbs?select=slug,name,town_slug,active&order=name")
    ]).then(function (r) {
      setData({
        provinces: r[0],
        towns: r[1].map(function (t) { return { slug: t.slug, name: t.name, province: t.province_code, district: t.district, active: t.active }; }),
        suburbs: r[2].filter(function (s) { return s.town_slug; }).map(function (s) { return { slug: s.slug, name: s.name, town: s.town_slug, active: s.active }; })
      });
      return true;
    }).catch(function () { return false; }); // not migrated yet, or offline: keep the built-in list
  }

  var api = {
    data: function () { return D; },
    setData: setData,
    province: function (c) { return idx.p[c] || null; },
    town: function (s) { return idx.t[s] || null; },
    suburb: function (s) { return idx.s[s] || null; },
    townName: townName, shortTown: shortTown, townOf: townOf,
    findTown: function (name) { return idx.names[norm(name)] || null; },
    towns: activeTowns, suburbsOf: suburbsOf, label: label, covers: covers,
    bindPicker: bindPicker, fillTownSelect: fillTownSelect, fillSuburbSelect: fillSuburbSelect,
    norm: norm,
    // Bounding box (lon1,lat1,lon2,lat2) around the active provinces, for the address lookup.
    bbox: function () {
      var b = null;
      D.provinces.forEach(function (p) {
        var bb = p.bbox || (FKH_BBOX[p.code]);
        if (p.active === false || !bb) return;
        var v = bb.split(",").map(Number);
        b = b ? [Math.min(b[0], v[0]), Math.min(b[1], v[1]), Math.max(b[2], v[2]), Math.max(b[3], v[3])] : v;
      });
      return b ? b.join(",") : null;
    }
  };
  // Rough boxes around each province (lon1,lat1,lon2,lat2).
  var FKH_BBOX = {
    "eastern-cape": "22.70,-34.30,30.25,-30.00", "western-cape": "17.70,-34.90,24.30,-30.40",
    "northern-cape": "16.40,-32.90,25.60,-24.70", "free-state": "24.30,-30.70,29.80,-26.60",
    "kwazulu-natal": "28.80,-31.10,32.90,-26.80", "gauteng": "27.10,-26.95,28.95,-25.10",
    "north-west": "22.60,-28.00,28.30,-24.60", "mpumalanga": "28.10,-27.50,32.10,-24.40",
    "limpopo": "26.40,-25.30,31.90,-22.10"
  };

  window.FKHAreas = api;

  // Forms on this page: wire their pickers now (built-in list), then refresh
  // once the live list is in, keeping whatever the visitor already chose.
  var forms = Array.prototype.slice.call(document.querySelectorAll("form")).filter(function (f) {
    return f.querySelector('select[data-area="town"]');
  });
  forms.forEach(function (f) { bindPicker(f); applyQuery(f); });
  api.ready = (window.FKH_AREAS_NO_LIVE ? Promise.resolve(false) : loadLive()).then(function (ok) {
    if (ok) forms.forEach(function (f) { f.fkhAreas.refresh(); });
    document.dispatchEvent(new CustomEvent("fkh:areas", { detail: { live: ok } }));
    return ok;
  });
})();
