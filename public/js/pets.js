/* Pet list on the booking form: one card per pet with name, type, age and an
   optional photo.

   It plugs into forms.js through form.fkhExtra:
   - collect():      adds pets (a list), pet_types and pet_count to the request
   - problems():     "every pet needs a name and type"
   - beforeInsert(): shrinks each photo in the browser (photos.js) and uploads
                     it to the private "pet-photos" storage bucket. Visitors can upload but
                     never read or list photos; only admins can view them.
                     A failed upload never blocks the request.
   - summaryLines(): the pets, for the WhatsApp / email fallback */
(function () {
  "use strict";
  var list = document.getElementById("pet-list");
  if (!list) return;
  var form = list.closest("form");
  var addBtn = document.getElementById("add-pet");
  var MAX_PETS = 10;
  var P = window.FKH_PHOTOS;
  var TYPES = [["dog", "Dog"], ["cat", "Cat"], ["bird", "Bird"], ["small_pet", "Rabbit or small pet"], ["fish", "Fish"], ["other", "Other"]];
  var counter = 0;

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }

  function field(labelText, input, req) {
    var f = el("div", { "class": "field" });
    var l = el("label", { "for": input.id });
    l.textContent = labelText;
    if (req) { l.appendChild(document.createTextNode(" ")); l.appendChild(el("span", { "class": "req" }, "*")); }
    f.appendChild(l); f.appendChild(input);
    return f;
  }

  function addPet() {
    if (list.children.length >= MAX_PETS) return;
    var n = ++counter;
    var card = el("div", { "class": "pet-card" });
    var head = el("div", { "class": "pet-head" });
    var title = el("h3", { "class": "pet-title" });
    var remove = el("button", { type: "button", "class": "pet-remove" }, "Remove");
    head.appendChild(title); head.appendChild(remove);
    card.appendChild(head);

    var name = el("input", { type: "text", id: "pet-name-" + n, maxlength: "60", autocomplete: "off" });
    var type = el("select", { id: "pet-type-" + n });
    type.appendChild(el("option", { value: "" }, "Choose"));
    TYPES.forEach(function (t) { type.appendChild(el("option", { value: t[0] }, t[1])); });
    var age = el("input", { type: "text", id: "pet-age-" + n, maxlength: "30", placeholder: "e.g. 4 years" });
    var photo = el("input", { type: "file", id: "pet-photo-" + n, accept: "image/jpeg,image/png,image/webp,image/heic,image/heif" });
    var preview = el("img", { "class": "pet-preview", alt: "" });
    preview.hidden = true;
    var photoNote = el("span", { "class": "hint pet-photo-note" });

    var row = el("div", { "class": "pet-grid" });
    row.appendChild(field("Name", name, true));
    row.appendChild(field("Type", type, true));
    row.appendChild(field("Age", age, false));
    card.appendChild(row);
    var pf = field("Photo (optional)", photo, false);
    pf.appendChild(photoNote);
    pf.appendChild(preview);
    card.appendChild(pf);

    photo.addEventListener("change", function () { P.check(photo, photoNote, preview); });
    remove.addEventListener("click", function () { card.remove(); renumber(); });

    card.fkh = { name: name, type: type, age: age, photo: photo };
    list.appendChild(card);
    renumber();
    return card;
  }

  function renumber() {
    var cards = list.querySelectorAll(".pet-card");
    cards.forEach(function (c, i) {
      c.querySelector(".pet-title").textContent = "Pet " + (i + 1);
      c.querySelector(".pet-remove").hidden = cards.length === 1;
    });
    addBtn.hidden = cards.length >= MAX_PETS;
  }

  function cards() { return Array.prototype.map.call(list.querySelectorAll(".pet-card"), function (c) { return c.fkh; }); }

  function pets() {
    return cards().map(function (p) {
      return { name: p.name.value.trim(), type: p.type.value, age: p.age.value.trim() || null };
    });
  }

  function typeLabel(v) { for (var i = 0; i < TYPES.length; i++) if (TYPES[i][0] === v) return TYPES[i][1]; return v; }

  form.fkhExtra = {
    collect: function () {
      var p = pets();
      var types = [];
      p.forEach(function (x) { if (x.type && types.indexOf(x.type) === -1) types.push(x.type); });
      return { pets: p, pet_types: types, pet_count: p.length || null };
    },
    problems: function () {
      var out = [];
      var p = pets();
      if (!p.length) out.push("Please add at least one pet.");
      if (p.some(function (x) { return !x.name; })) out.push("Please give each pet's name.");
      if (p.some(function (x) { return !x.type; })) out.push("Please choose each pet's type (dog, cat and so on).");
      return out;
    },
    summaryLines: function () {
      return pets().map(function (x, i) {
        return "Pet " + (i + 1) + ": " + [x.name, typeLabel(x.type), x.age].filter(Boolean).join(", ");
      });
    },
    beforeInsert: function (data, api) {
      var withPhotos = cards().map(function (c, i) { return { i: i, file: c.photo.files && c.photo.files[0] }; })
        .filter(function (x) { return x.file; });
      if (!withPhotos.length) return Promise.resolve();
      var folder = "requests/" + P.uuid();
      var done = 0;
      api.setLabel("Uploading photos…");
      return Promise.all(withPhotos.map(function (x) {
        return P.upload(api, "pet-photos", folder + "/pet-" + (x.i + 1), x.file).then(function (path) {
          if (path && data.pets[x.i]) data.pets[x.i].photo_path = path;
          api.setLabel("Uploading photos… " + (++done) + "/" + withPhotos.length);
        });
      }));
    },
    reset: function () { list.textContent = ""; addPet(); }
  };

  addBtn.addEventListener("click", function () {
    var c = addPet();
    if (c) c.fkh.name.focus();
  });
  addPet();
})();
