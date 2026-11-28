/* Fur Kids Home Sitters - live prices on the Services page.
   Reads prices, extras and the travel rate from the database (public.public_rates()),
   which the admin edits on the Rates screen. The page already shows the standard
   prices, so if the database can't be reached nothing changes. */
(function () {
  "use strict";
  var C = window.FKH_CONFIG || {};
  var URL_ = (C.supabaseUrl || "").replace(/\/+$/, "");
  var KEY = C.supabaseAnonKey || "";
  if (!URL_ || !KEY || URL_.indexOf("YOUR-") !== -1) return;

  function rand(n) {
    n = Number(n);
    return "R" + (n % 1 ? n.toFixed(2) : String(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  }
  function pct(n) { n = Number(n); return (n % 1 ? n.toFixed(1) : String(n)) + "%"; }
  function el(tag, text) { var e = document.createElement(tag); if (text != null) e.textContent = text; return e; }

  fetch(URL_ + "/rest/v1/rpc/public_rates", {
    method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: "{}"
  }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
    if (!d || !d.services) return;
    d.services.forEach(function (s) {
      if (s.price == null) return;
      document.querySelectorAll('[data-price="' + s.code + '"]').forEach(function (e) { e.textContent = rand(s.price); });
      if (s.unit_label) document.querySelectorAll('[data-unit="' + s.code + '"]').forEach(function (e) { e.textContent = s.unit_label; });
    });
    var body = document.getElementById("extras-body");
    if (body && d.extras && d.extras.length) {
      body.textContent = "";
      d.extras.forEach(function (x) {
        var amt = x.kind === "free" ? "Free" : x.kind === "percent" ? "+" + pct(x.amount) : rand(x.amount);
        if (x.kind !== "free" && x.unit_label) amt += " " + x.unit_label;
        var tr = el("tr"), name = el("td"), strong = el("strong", x.name);
        name.appendChild(strong);
        if (x.rule) { name.appendChild(el("br")); var sm = el("span", x.rule); sm.className = "muted small"; name.appendChild(sm); }
        tr.appendChild(name); tr.appendChild(el("td", amt));
        body.appendChild(tr);
      });
    }
    var line = document.getElementById("travel-line"), t = d.travel;
    if (line && t) {
      line.textContent = Number(t.per_km) > 0
        ? "Travel: " + rand(t.per_km) + " per km" + (Number(t.free_km) > 0 ? " after the first " + Number(t.free_km) + " km" : "") +
          " between your sitter's home and yours" + (t.round_trip ? ", for the drive there and back" : "") + "."
        : "No travel charge.";
    }
  }).catch(function () { /* keep the standard prices */ });
})();
