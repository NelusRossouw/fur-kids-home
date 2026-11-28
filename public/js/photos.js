/* Shared photo helpers for the website forms.

   FKH_PHOTOS.prepare(file): shrinks a photo in the browser to a JPEG of at most
   1600px (this also drops hidden location data from phone photos). If the
   browser can't read it (e.g. HEIC outside Safari) the original is used when
   it's under 5 MB.
   FKH_PHOTOS.upload(api, bucket, path, file): prepares and uploads one photo to
   a private Supabase storage bucket; resolves to the stored path, or null.

   It also wires up the sitter application's photos: each
   <input type="file" data-photo-upload="bucket" data-photo-field="column">
   is uploaded and its form gets the stored path in that column (default
   photo_path). */
(function () {
  "use strict";
  var MAX_BYTES = 5 * 1024 * 1024, MAX_SIDE = 1600;

  function prepare(file) {
    return new Promise(function (resolve) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () {
        var scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { resolve(b ? { blob: b, ext: "jpg", type: "image/jpeg" } : null); }, "image/jpeg", 0.85);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        var ext = (file.name.split(".").pop() || "").toLowerCase();
        var ok = file.size <= MAX_BYTES && /^(jpe?g|png|webp|heic|heif)$/.test(ext);
        resolve(ok ? { blob: file, ext: ext === "jpeg" ? "jpg" : ext, type: file.type || "image/" + ext } : null);
      };
      img.src = url;
    });
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16);
    });
  }

  // path is given without an extension; the right one is added.
  function upload(api, bucket, path, file) {
    return prepare(file).then(function (p) {
      if (!p || p.blob.size > MAX_BYTES) return null;
      var full = path + "." + p.ext;
      var h = api.headers();
      delete h["Prefer"];
      h["Content-Type"] = p.type;
      h["x-upsert"] = "false";
      return fetch(api.url + "/storage/v1/object/" + bucket + "/" + full, { method: "POST", headers: h, body: p.blob })
        .then(function (r) { return r.ok ? full : null; });
    }).catch(function () { return null; });
  }

  // Checks a chosen file and shows a preview. Returns false (and clears it) if unusable.
  function check(input, note, preview) {
    var f = input.files && input.files[0];
    note.textContent = "";
    if (preview) preview.hidden = true;
    if (!f) return true;
    if (!/^image\//.test(f.type) && !/\.(heic|heif)$/i.test(f.name)) { input.value = ""; note.textContent = "Please choose a photo."; return false; }
    if (f.size > 20 * 1024 * 1024) { input.value = ""; note.textContent = "That photo is too big. Please choose one under 20 MB."; return false; }
    if (preview) {
      try { preview.onerror = function () { preview.hidden = true; }; preview.src = URL.createObjectURL(f); preview.hidden = false; } catch (e) { /* no preview */ }
    }
    return true;
  }

  window.FKH_PHOTOS = { prepare: prepare, upload: upload, uuid: uuid, check: check };

  // Sitter application photos: each <input type="file" data-photo-upload="bucket">
  // is uploaded before the form is sent, and its path goes into the field named
  // by data-photo-field (default photo_path). All files of one application share
  // a folder.
  var byForm = [];
  document.querySelectorAll("input[type=file][data-photo-upload]").forEach(function (input) {
    var form = input.form, entry = byForm.filter(function (e) { return e.form === form; })[0];
    if (!entry) { entry = { form: form, inputs: [] }; byForm.push(entry); }
    entry.inputs.push(input);
    var note = document.getElementById(input.id + "_note");
    var preview = document.getElementById(input.id + "_preview");
    input.addEventListener("change", function () { check(input, note, preview); });
  });
  byForm.forEach(function (entry) {
    entry.form.fkhExtra = {
      beforeInsert: function (data, api) {
        var folder = "applications/" + uuid() + "/";
        return entry.inputs.reduce(function (chain, input) {
          return chain.then(function () {
            var f = input.files && input.files[0];
            if (!f) return;
            api.setLabel(input.getAttribute("data-photo-label") || "Uploading photo…");
            var fieldName = input.getAttribute("data-photo-field") || "photo_path";
            return upload(api, input.getAttribute("data-photo-upload"), folder + fieldName.replace(/_path$/, "").replace(/_/g, "-"), f)
              .then(function (path) { if (path) data[fieldName] = path; });
          });
        }, Promise.resolve());
      },
      summaryLines: function () {
        return entry.inputs.some(function (i) { return i.files && i.files[0]; }) ? ["Photos: I'll send my photos separately"] : [];
      },
      reset: function () {
        entry.inputs.forEach(function (input) {
          var note = document.getElementById(input.id + "_note"), preview = document.getElementById(input.id + "_preview");
          if (preview) preview.hidden = true; if (note) note.textContent = "";
        });
      }
    };
  });
})();
