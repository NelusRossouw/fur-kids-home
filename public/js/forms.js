/* Sends the website forms straight into Supabase through its REST API.

   - Each form has data-table="<table name>" (see supabase/schema.sql).
   - Field types come from data-type on the input: "array" (checkbox group),
     "bool" (single checkbox) or "int". Everything else is sent as text.
   - The anon key can only INSERT into the three intake tables. It cannot read
     anything back, so the request uses "Prefer: return=minimal".
   - If Supabase isn't configured yet (no js/config.js), the form instead offers
     to send the same details by WhatsApp or email, so no request is lost. */
(function () {
  var C = window.FKH_CONFIG || {};
  var S = window.FKH_SETTINGS || {};
  var configured = !!(C.supabaseUrl && C.supabaseAnonKey && C.supabaseUrl.indexOf("YOUR-") === -1);

  function sourceTag() {
    var p = new URLSearchParams(location.search);
    var utm = p.get("utm_source");
    if (utm) return utm.slice(0, 60);
    try {
      if (document.referrer) {
        var host = new URL(document.referrer).hostname;
        if (host && host !== location.hostname) return host.slice(0, 60);
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  function collect(form) {
    var data = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name || el.disabled || el.closest(".hp")) return;
      var type = el.getAttribute("data-type");
      if (type === "array") {
        if (!data[el.name]) data[el.name] = [];
        if (el.checked) data[el.name].push(el.value);
      } else if (type === "bool") {
        data[el.name] = !!el.checked;
      } else if (el.type === "radio") {
        if (el.checked) data[el.name] = el.value;
        else if (!(el.name in data)) data[el.name] = null;
      } else if (type === "float") {
        var f = parseFloat(el.value);
        data[el.name] = isNaN(f) ? null : f;
      } else if (type === "int") {
        var n = parseInt(el.value, 10);
        data[el.name] = isNaN(n) ? null : n;
      } else {
        var v = (el.value || "").trim();
        // "Somewhere else" in a suburb list is stored as no suburb plus the area_other text.
        if (/_slug$/.test(el.name) && v === "other") v = "";
        data[el.name] = v === "" ? null : v;
      }
    });
    // No suburb picked (not listed, or a town without suburbs): save the area
    // with its town, e.g. "Wavecrest, Jeffreys Bay" or just "Graaff-Reinet", so
    // it reads well everywhere the booking is shown.
    var town = form.querySelector('select[data-area="town"]');
    var sub = form.querySelector('select[data-area="suburb"]');
    if (town && town.value && window.FKHAreas && (!sub || !data[sub.name])) {
      var tn = window.FKHAreas.shortTown(town.value);
      var typed = data.area_other || "";
      data.area_other = (typed && typed.toLowerCase().indexOf(tn.toLowerCase()) === -1 ? typed + ", " + tn : (typed || tn)).slice(0, 80);
    }
    data.source = sourceTag();
    return data;
  }

  // Human-readable value for the WhatsApp/email summary (labels, not codes).
  function displayValue(form, name, raw) {
    var els = form.querySelectorAll('[name="' + name + '"]');
    if (!els.length) return raw;
    var first = els[0];
    if (first.tagName === "SELECT") {
      return first.value && first.value !== "other" ? first.options[first.selectedIndex].text : raw;
    }
    if (first.type === "checkbox" && first.getAttribute("data-type") === "array" || first.type === "radio") {
      var out = [];
      els.forEach(function (el) {
        if (!el.checked) return;
        var lab = el.closest("label");
        var strong = lab && lab.querySelector("strong");
        out.push(((strong || lab) ? (strong || lab).textContent : el.value).trim());
      });
      return out.length ? out : raw;
    }
    return raw;
  }

  function summary(form, data) {
    var lines = [form.getAttribute("data-summary-title") || "Website form"];
    var seen = {};
    Array.prototype.forEach.call(form.querySelectorAll("[data-label]"), function (el) {
      var name = el.name;
      if (!name || seen[name]) return;
      seen[name] = true;
      var key = el.getAttribute("data-label");
      var val = displayValue(form, name, data[name]);
      if (val === null || val === undefined || (Array.isArray(val) && !val.length)) return;
      if (Array.isArray(val)) val = val.join(", ");
      if (val === true) val = "Yes";
      if (val === false) val = "No";
      lines.push(key + ": " + val);
    });
    if (form.fkhExtra && form.fkhExtra.summaryLines) lines = lines.concat(form.fkhExtra.summaryLines());
    return lines.join("\n");
  }

  function showStatus(form, kind, html) {
    var box = form.querySelector(".form-status");
    box.className = "form-status show " + kind;
    box.innerHTML = html;
    box.setAttribute("role", kind === "error" ? "alert" : "status");
    box.focus && box.focus();
  }

  function validate(form, data) {
    var problems = form.fkhExtra && form.fkhExtra.problems ? form.fkhExtra.problems() : [];
    form.querySelectorAll("[data-required-group]").forEach(function (group) {
      var name = group.getAttribute("data-required-group");
      if (!data[name] || !data[name].length) problems.push(group.getAttribute("data-required-message"));
    });
    form.querySelectorAll("select[name$='_slug']").forEach(function (sel) {
      if (sel.value === "other" && !data.area_other) problems.push("Please tell us which area you're in.");
    });
    if (data.start_date && data.end_date && data.end_date < data.start_date) {
      problems.push("The end date can't be before the start date.");
    }
    if (data.start_date) {
      var today = new Date(); today.setHours(0, 0, 0, 0);
      if (new Date(data.start_date + "T00:00:00") < today) problems.push("The start date is in the past.");
    }
    return problems;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fallback(form, data) {
    var text = summary(form, data);
    var wa = S.whatsappNumber ? "https://wa.me/" + S.whatsappNumber + "?text=" + encodeURIComponent(text) : null;
    var mailTo = S[form.getAttribute("data-email") || "email"] || S.email;
    var mail = "mailto:" + mailTo + "?subject=" + encodeURIComponent(form.getAttribute("data-summary-title") || "Website form") +
      "&body=" + encodeURIComponent(text);
    var html = "<p><strong>Almost there.</strong> Our online form isn't switched on yet, so please send us these details " +
      (wa ? "on WhatsApp or by email" : "by email") + ". Everything is filled in for you.</p><div class=\"btn-row\">" +
      (wa ? '<a class="btn btn-whatsapp" target="_blank" rel="noopener" href="' + escapeHtml(wa) + '">Send on WhatsApp</a>' : "") +
      '<a class="btn btn-blue" href="' + escapeHtml(mail) + '">Send by email</a></div>';
    showStatus(form, "info", html);
  }

  function success(form) {
    var done = document.getElementById(form.getAttribute("data-success"));
    form.reset();
    if (form.fkhExtra && form.fkhExtra.reset) form.fkhExtra.reset();
    if (done) {
      form.hidden = true;
      done.hidden = false;
      done.scrollIntoView({ behavior: "smooth", block: "start" });
      var h = done.querySelector("h2, h3");
      if (h) { h.setAttribute("tabindex", "-1"); h.focus(); }
    } else {
      showStatus(form, "info", "<p>Thank you! We'll be in touch soon.</p>");
    }
  }

  // New "sb_publishable_..." keys go in the apikey header only. Older JWT
  // anon keys (they start with "eyJ") also go in the Authorization header.
  function authHeaders() {
    var h = { "apikey": C.supabaseAnonKey, "Content-Type": "application/json", "Prefer": "return=minimal" };
    if (C.supabaseAnonKey.indexOf("eyJ") === 0) h["Authorization"] = "Bearer " + C.supabaseAnonKey;
    return h;
  }

  document.querySelectorAll("form[data-table]").forEach(function (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      // Honeypot: bots fill the hidden field, people don't.
      var hp = form.querySelector(".hp input");
      if (hp && hp.value) { success(form); return; }

      var data = collect(form);
      // Extra parts of a form (e.g. the pet list on the booking form) add their own fields.
      if (form.fkhExtra && form.fkhExtra.collect) {
        var extra = form.fkhExtra.collect();
        Object.keys(extra).forEach(function (k) { data[k] = extra[k]; });
      }
      var problems = validate(form, data);
      if (problems.length) {
        showStatus(form, "error", "<p><strong>Please check:</strong></p><ul>" +
          problems.map(function (p) { return "<li>" + escapeHtml(p) + "</li>"; }).join("") + "</ul>");
        return;
      }
      if (!configured) { fallback(form, data); return; }

      var btn = form.querySelector('button[type="submit"]');
      var label = btn.textContent;
      btn.disabled = true; btn.textContent = "Sending…";

      // Upload any photos first (they're optional: a failed upload never blocks the request).
      var before = form.fkhExtra && form.fkhExtra.beforeInsert
        ? form.fkhExtra.beforeInsert(data, { url: C.supabaseUrl.replace(/\/$/, ""), headers: authHeaders, setLabel: function (t) { btn.textContent = t; } })
        : Promise.resolve();
      before.catch(function () {}).then(function () {
        btn.textContent = "Sending…";
        return fetch(C.supabaseUrl.replace(/\/$/, "") + "/rest/v1/" + form.getAttribute("data-table"), {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify(data)
        });
      }).then(function (res) {
        if (!res.ok) return res.text().then(function (t) { throw new Error(t || res.statusText); });
        success(form);
      }).catch(function (err) {
        if (window.console) console.error("Form submit failed", err);
        fallback(form, data);
        var box = form.querySelector(".form-status");
        box.insertAdjacentHTML("afterbegin", "<p>Sorry, something went wrong sending the form.</p>");
      }).finally(function () {
        btn.disabled = false; btn.textContent = label;
      });
    });
  });
})();
