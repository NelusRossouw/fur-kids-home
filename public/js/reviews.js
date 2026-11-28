/* Fur Kids Home Sitters - approved owner reviews on the home page.
   Reads public.public_reviews(): only reviews an admin approved and the owner
   agreed to share. The section stays hidden until there is at least one. */
(function () {
  "use strict";
  var C = window.FKH_CONFIG || {};
  var URL_ = (C.supabaseUrl || "").replace(/\/+$/, "");
  var KEY = C.supabaseAnonKey || "";
  var box = document.getElementById("reviews-list"), section = document.getElementById("reviews-section");
  if (!box || !section || !URL_ || !KEY || URL_.indexOf("YOUR-") !== -1) return;
  var SERVICES = { house_sit: "House sit", drop_in_twice_daily: "Twice-daily visits", drop_in_once: "Single visit" };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function stars(n) {
    var s = el("span", "star-line"); s.setAttribute("aria-label", n + " out of 5 stars"); s.setAttribute("role", "img");
    s.textContent = "★★★★★".slice(0, n); s.appendChild(el("span", "off", "★★★★★".slice(0, 5 - n)));
    return s;
  }
  fetch(URL_ + "/rest/v1/rpc/public_reviews", { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: "{}" })
    .then(function (r) { return r.ok ? r.json() : []; })
    .then(function (list) {
      list = (list || []).filter(function (r) { return r.comment; });
      if (!list.length) return;
      var all = list.length, avg = list.reduce(function (t, r) { return t + r.rating; }, 0) / all;
      document.getElementById("reviews-summary").textContent = avg.toFixed(1) + " out of 5 from " + all + (all === 1 ? " review" : " reviews") + " on Fur Kids Home Sitters.";
      list.slice(0, 6).forEach(function (r) {
        var f = el("figure", "card review-card");
        f.appendChild(stars(r.rating));
        f.appendChild(el("blockquote", null, r.comment));
        var cap = el("figcaption");
        cap.appendChild(el("strong", null, r.display_name));
        cap.appendChild(document.createTextNode([r.suburb_name, SERVICES[r.service_code], r.sitter_name ? "with " + r.sitter_name : ""].filter(Boolean).map(function (x) { return " · " + x; }).join("")));
        f.appendChild(cap);
        box.appendChild(f);
      });
      section.hidden = false;
    }).catch(function () { /* no reviews shown */ });
})();
