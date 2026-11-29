/* Sitter application: "Which towns can you cover?" and the optional
   "Only certain suburbs?" lists, built from the service areas (js/areas.js).

   Towns are grouped by district in fold-outs; the sitter's own district opens
   and their own town is ticked when they choose it. Suburbs show only for the
   towns they tick that have suburbs listed. The checkboxes are named
   towns_covered and suburbs_covered, so js/forms.js sends them as arrays. */
(function () {
  "use strict";
  var A = window.FKHAreas;
  var form = document.querySelector('form[data-table="sitter_applications"]');
  if (!A || !form) return;
  var townBox = document.getElementById("towns_covered_box");
  var subField = document.getElementById("suburbs_covered_field");
  var subBox = document.getElementById("suburbs_covered_box");
  var homeTown = form.querySelector('select[data-area="town"]');
  if (!townBox) return;

  function checked(name) {
    return Array.prototype.slice.call(form.querySelectorAll('input[name="' + name + '"]:checked')).map(function (i) { return i.value; });
  }
  function box(name, value, text, on, label) {
    var l = document.createElement("label");
    l.className = "option compact";
    var i = document.createElement("input");
    i.type = "checkbox"; i.name = name; i.value = value; i.checked = !!on;
    i.setAttribute("data-type", "array"); i.setAttribute("data-label", label);
    l.appendChild(i); l.appendChild(document.createTextNode(" " + text));
    return l;
  }
  function group(title, open) {
    var d = document.createElement("details");
    if (open) d.open = true;
    var s = document.createElement("summary");
    s.appendChild(document.createTextNode(title + " "));
    var n = document.createElement("span"); n.className = "muted small";
    s.appendChild(n);
    d.appendChild(s);
    var o = document.createElement("div"); o.className = "options cols-2";
    d.appendChild(o);
    return { el: d, list: o, count: n };
  }
  function counts() {
    townBox.querySelectorAll("details").forEach(function (d) {
      var n = d.querySelectorAll("input:checked").length;
      d.querySelector("summary .muted").textContent = n ? "(" + n + " ticked)" : "";
    });
  }

  function renderTowns() {
    var keep = checked("towns_covered");
    var home = homeTown.value;
    var homeDistrict = home && A.town(home) ? A.town(home).district : null;
    townBox.textContent = "";
    var groups = {}, order = [];
    A.towns().forEach(function (t) {
      var g = t.district || "Other";
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(t);
    });
    order.sort(function (a, b) {
      if (a === homeDistrict) return -1;
      if (b === homeDistrict) return 1;
      return a.localeCompare(b);
    });
    order.forEach(function (g) {
      var gr = group(g, g === homeDistrict);
      groups[g].forEach(function (t) {
        gr.list.appendChild(box("towns_covered", t.slug, t.name, keep.indexOf(t.slug) !== -1, "Towns covered"));
      });
      townBox.appendChild(gr.el);
    });
    counts();
    renderSuburbs();
  }

  function renderSuburbs() {
    if (!subBox) return;
    var keep = checked("suburbs_covered");
    subBox.textContent = "";
    var towns = checked("towns_covered").filter(function (t) { return A.suburbsOf(t).length; });
    towns.forEach(function (t) {
      var gr = group(A.shortTown(t), t === homeTown.value);
      A.suburbsOf(t).forEach(function (s) {
        gr.list.appendChild(box("suburbs_covered", s.slug, s.name, keep.indexOf(s.slug) !== -1, "Suburbs covered"));
      });
      var n = gr.list.querySelectorAll("input:checked").length;
      gr.count.textContent = n ? "(" + n + " ticked)" : "(whole town)";
      subBox.appendChild(gr.el);
    });
    if (subField) subField.hidden = !towns.length;
  }

  townBox.addEventListener("change", function () { counts(); renderSuburbs(); });
  if (subBox) subBox.addEventListener("change", function (e) {
    var d = e.target.closest("details");
    if (!d) return;
    var n = d.querySelectorAll("input:checked").length;
    d.querySelector("summary .muted").textContent = n ? "(" + n + " ticked)" : "(whole town)";
  });
  // Choosing (or changing) your home town ticks it and opens its district.
  form.addEventListener("fkh:town", function (e) {
    var t = e.detail && e.detail.town;
    renderTowns();
    if (t) {
      var i = townBox.querySelector('input[value="' + CSS.escape(t) + '"]');
      if (i && !i.checked) { i.checked = true; counts(); renderSuburbs(); }
    }
  });
  form.addEventListener("reset", function () { setTimeout(renderTowns, 0); });
  document.addEventListener("fkh:areas", renderTowns);
  renderTowns();
})();
