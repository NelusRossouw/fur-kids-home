/* "Our sitters" page: lists approved sitters who agreed to be shown, by suburb.

   Calls the read-only database function public.public_sitters(), which returns
   only public columns (display name, short blurb, areas, services, pets and which
   vetting checks are done). No contact details ever reach the browser.
   All values are shown with textContent, never as HTML. */
(function () {
  "use strict";
  var C = window.FKH_CONFIG || {};
  var url = (C.supabaseUrl || "").replace(/\/+$/, "");
  var key = C.supabaseAnonKey || "";

  var AREAS = { "walmer": "Walmer", "summerstrand": "Summerstrand", "mill-park": "Mill Park",
    "lovemore-heights": "Lovemore Heights", "sunridge-park": "Sunridge Park", "charlo": "Charlo" };
  var SERVICES = { house_sit: "House sitting", drop_in_twice_daily: "Twice-daily visits", drop_in_once: "Single visits" };
  var PETS = { dog: "Dogs", cat: "Cats", bird: "Birds", small_pet: "Small pets", fish: "Fish", other: "Other pets" };

  var list = document.getElementById("sitter-list");
  var empty = document.getElementById("sitter-empty");
  var count = document.getElementById("sitter-count");
  var chips = document.querySelectorAll(".area-chip");
  var sitters = [];
  var area = new URLSearchParams(location.search).get("area") || "";
  if (!AREAS[area]) area = "";

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function names(arr, map) { return (arr || []).map(function (x) { return map[x] || x; }); }

  // Sitter photos are in a private bucket. The database only lets visitors
  // fetch the photo of an approved sitter who is shown on the website.
  function headers() {
    return key.indexOf("eyJ") === 0 ? { apikey: key, Authorization: "Bearer " + key } : { apikey: key };
  }
  function loadPhoto(path, avatar, name) {
    fetch(url + "/storage/v1/object/authenticated/sitter-photos/" + path.split("/").map(encodeURIComponent).join("/"), { headers: headers() })
      .then(function (r) { return r.ok ? r.blob() : null; })
      .then(function (b) {
        if (!b || !/^image\//.test(b.type)) return;
        var img = document.createElement("img");
        img.alt = "Photo of " + name;
        img.src = URL.createObjectURL(b);
        avatar.textContent = "";
        avatar.appendChild(img);
      }).catch(function () { /* keep the initial */ });
  }

  function card(s) {
    var c = el("article", "card sitter-card");
    var top = el("div", "sitter-top");
    var avatar = el("span", "sitter-avatar", (s.public_name || "?").charAt(0).toUpperCase());
    top.appendChild(avatar);
    if (s.photo_path) loadPhoto(s.photo_path, avatar, s.public_name);
    var who = el("div");
    who.appendChild(el("h3", null, s.public_name));
    if (s.home_suburb_slug) who.appendChild(el("p", "muted small", "Lives in " + (AREAS[s.home_suburb_slug] || s.home_suburb_slug)));
    if (s.review_count) {
      var rt = el("p", "small sitter-rating");
      rt.appendChild(el("span", "star-line", "★"));
      rt.appendChild(document.createTextNode(" " + Number(s.rating_avg).toFixed(1) + " from " + s.review_count + (s.review_count === 1 ? " review" : " reviews")));
      who.appendChild(rt);
    }
    top.appendChild(who);
    c.appendChild(top);
    if (s.blurb) c.appendChild(el("p", "sitter-blurb", s.blurb));

    var dl = el("dl", "sitter-facts");
    [["Areas", names(s.suburbs_covered, AREAS).join(", ")],
     ["Services", names(s.services_offered, SERVICES).join(", ")],
     ["Pets", names(s.pet_types, PETS).join(", ")]].forEach(function (p) {
      if (!p[1]) return;
      dl.appendChild(el("dt", null, p[0])); dl.appendChild(el("dd", null, p[1]));
    });
    c.appendChild(dl);

    var checks = el("ul", "sitter-checks");
    [[s.id_checked, "ID checked"], [s.references_checked, "References checked"],
     [s.interviewed, "Interviewed"], [s.criminal_checked, "Criminal record check"],
     [s.has_transport, "Own transport"]].forEach(function (k) {
      if (k[0]) checks.appendChild(el("li", null, k[1]));
    });
    if (checks.children.length) c.appendChild(checks);

    var a = el("a", "btn btn-primary btn-block", "Request " + s.public_name.split(" ")[0]);
    a.href = "/book.html" + (area ? "?area=" + encodeURIComponent(area) : "");
    c.appendChild(a);
    return c;
  }

  function render() {
    chips.forEach(function (ch) { ch.setAttribute("aria-pressed", String(ch.getAttribute("data-area") === area)); });
    var shown = sitters.filter(function (s) { return !area || (s.suburbs_covered || []).indexOf(area) !== -1; });
    list.textContent = "";
    shown.forEach(function (s) { list.appendChild(card(s)); });
    var where = area ? AREAS[area] : "Gqeberha";
    count.textContent = shown.length ? shown.length + (shown.length === 1 ? " sitter" : " sitters") + " in " + where : "";
    empty.hidden = !!shown.length;
    document.getElementById("sitter-empty-title").textContent = "We're vetting new sitters for " + where;
    document.getElementById("sitter-empty-book").href = "/book.html" + (area ? "?area=" + encodeURIComponent(area) : "");
  }

  chips.forEach(function (ch) {
    ch.addEventListener("click", function () {
      area = ch.getAttribute("data-area");
      var u = new URL(location.href);
      if (area) u.searchParams.set("area", area); else u.searchParams.delete("area");
      history.replaceState(null, "", u);
      render();
    });
  });

  if (!url || !key || url.indexOf("YOUR-") !== -1) { render(); return; }
  count.textContent = "Loading sitters...";
  fetch(url + "/rest/v1/rpc/public_sitters", {
    method: "POST",
    // Publishable keys (sb_publishable_...) go in the apikey header only; older JWT anon keys also as Bearer.
    headers: Object.assign(headers(), { "Content-Type": "application/json" }),
    body: "{}"
  }).then(function (r) { return r.ok ? r.json() : []; })
    .catch(function () { return []; })
    .then(function (rows) { sitters = Array.isArray(rows) ? rows : []; render(); });
})();
