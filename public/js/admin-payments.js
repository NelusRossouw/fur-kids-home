/* Fur Kids Home Sitters - admin Payments panel (used by admin.js).

   Shown in each booking: the payment link (card via Yoco, or EFT with the
   booking's reference), the Zoho invoice, the payments received, and a
   "Mark paid by EFT" form. The Payment setup tab (setupView) connects Yoco and Zoho.

   Everything sensitive happens in the admin-payments edge function, which
   checks that the caller is an admin. Keys never reach the browser. */
(function () {
  "use strict";

  var statusCache = null; // what's set up, fetched once per page load

  function makeApi(ctx) {
    function fn(body) {
      return ctx.token().then(function (t) {
        return fetch(ctx.url + "/functions/v1/admin-payments", {
          method: "POST",
          headers: { apikey: ctx.key, Authorization: "Bearer " + t, "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (r.status === 404 && !j.error) throw new Error("The admin-payments function isn't deployed yet.");
          if (!r.ok) throw new Error(j.error || ("Request failed (" + r.status + ")"));
          return j;
        });
      });
    }
    return fn;
  }

  function getStatus(fn, force) {
    if (statusCache && !force) return statusCache;
    statusCache = fn({ action: "status" }).catch(function (e) { statusCache = null; throw e; });
    return statusCache;
  }

  // Records a manual payment straight on the booking. Used until the payments
  // SQL and the admin-payments function are set up (no Zoho, no payments row).
  function markPaidDirect(b, ctx, p) {
    var when = p.paid_on ? p.paid_on + "T12:00:00+02:00" : new Date().toISOString();
    var line = "Paid " + ctx.rand(p.amount) + " by " + (p.method === "eft" ? "EFT" : "other (cash, SnapScan...)") +
      " on " + (p.paid_on || ctx.today()) + (p.reference ? ", ref " + p.reference : "") + ".";
    var body = { status: "paid", paid_at: when, admin_notes: (b.admin_notes ? b.admin_notes + "\n" : "") + line };
    if (b.quoted_amount == null || b.quoted_amount === "") body.quoted_amount = p.amount;
    if ("payment_method" in b) body.payment_method = p.method;
    return ctx.patch("booking_requests", b.id, body).then(function () { return { direct: true }; });
  }
  function notDeployed(e) { return /isn't deployed|Failed to fetch|NetworkError|Load failed/i.test(String(e && e.message)); }

  function panel(b, ctx) {
    var h = ctx.h, fn = makeApi(ctx);
    // Before the payments SQL is run, bookings have no payment reference or pay link.
    var simple = !("payment_reference" in b);
    var paid = !!b.paid_at || b.status === "paid" || b.status === "completed";
    var price = b.quoted_amount == null || b.quoted_amount === "" ? null : Number(b.quoted_amount);
    var box = h("div", { class: "pay-panel" });
    var msg = h("p", { class: "save-msg", role: "status" });
    function say(text, kind) { msg.className = "save-msg" + (kind ? " " + kind : ""); msg.textContent = text || ""; }

    var siteUrl = ((window.FKH_SETTINGS || {}).siteUrl || location.origin).replace(/\/+$/, "");
    function link() { return siteUrl + "/pay/?t=" + b.pay_token; }

    box.appendChild(h("h3", { text: "Payment" }));
    box.appendChild(ctx.facts([
      ["Reference", simple ? null : b.payment_reference],
      ["Amount", price == null ? "Set the price quoted below first" : ctx.rand(price)],
      ["Paid", paid ? (ctx.fmtDate(b.paid_at) || "Yes") + (b.payment_method ? " by " + (b.payment_method === "eft" ? "EFT" : b.payment_method) : "") : "Not yet"],
      ["Invoice", b.zoho_invoice_number ? b.zoho_invoice_number + " (" + (b.invoice_status || "draft") + ")" +
        (b.invoice_sent_at ? ", emailed " + ctx.fmtDate(b.invoice_sent_at) : "") : null],
      ["Invoice problem", b.invoice_status === "error" ? b.invoice_error : null]
    ]));

    var setupNote = h("p", { class: "muted small" });
    box.appendChild(setupNote);
    if (simple) setupNote.textContent = "Payment links and invoices aren't set up yet. You can still record a payment you received below.";

    // ---- Payment link
    var linkOut = h("div", { class: "pay-link-out" });
    if (!paid && b.pay_token) {
      var sendBtn = h("button", { class: "btn-small btn-solid", type: "button", disabled: price == null }, "Send payment link");
      var copyBtn = h("button", { class: "btn-small btn-ghost-dark", type: "button" }, "Copy link");
      sendBtn.addEventListener("click", function () {
        if (price == null) { say("Save a price quoted to the owner first.", "err"); return; }
        sendBtn.disabled = true; say("Preparing the invoice and link...");
        fn({ action: "send_link", booking_id: b.id, email: true }).then(function (r) {
          if (r.link) siteUrl = r.link.replace(/\/pay\/\?t=.*$/, "");
          var parts = [];
          if (r.invoice && r.invoice.emailed) parts.push("Invoice " + r.invoice.invoice_number + " emailed to " + b.email + ".");
          else if (r.invoice) parts.push("Invoice " + r.invoice.invoice_number + " updated.");
          if (r.invoice_error) parts.push("Zoho problem: " + r.invoice_error);
          if (!r.zoho) parts.push("Zoho isn't connected, so no invoice was made.");
          if (!r.card && !r.eft) parts.push("Card and EFT aren't set up yet, so the page asks the owner to contact you.");
          say(parts.join(" ") || "Link ready.", r.invoice_error ? "err" : "ok");
          showLink(r);
          if (ctx.refresh) ctx.refresh(true);
        }).catch(function (e) { say(e.message, "err"); }).then(function () { sendBtn.disabled = false; });
      });
      copyBtn.addEventListener("click", function () { copy(link(), copyBtn); });
      box.appendChild(h("div", { class: "contact-row" }, sendBtn, copyBtn));
      box.appendChild(h("p", { class: "muted small",
        text: "\"Send payment link\" makes or updates the Zoho invoice and emails it, then gives you a WhatsApp message with the link. The owner can pay by card or EFT." }));
      box.appendChild(linkOut);
    }

    function showLink(r) {
      linkOut.textContent = "";
      var text = "Hi " + ctx.firstName(b.full_name) + ", your " + ctx.serviceName(b.service_code).toLowerCase() + " booking for " +
        ctx.fmtDate(b.start_date) + " is ready. The total is " + ctx.rand(r.amount) + ". You can pay securely by card or EFT here: " +
        r.link + " (EFT reference " + r.reference + "). Thank you!";
      var wa = b.whatsapp_ok !== false && ctx.waLink(b.phone, text);
      linkOut.appendChild(h("p", { class: "pay-link" }, h("a", { href: r.link, target: "_blank", rel: "noopener", text: r.link })));
      if (wa) linkOut.appendChild(h("p", { class: "contact-row" },
        h("a", { class: "btn-small btn-wa", href: wa, target: "_blank", rel: "noopener" }, "Send link on WhatsApp")));
    }

    box.appendChild(msg);

    // ---- Payments received / attempted
    var list = h("div", { class: "pay-list" });
    box.appendChild(list);
    ctx.api("payments?select=created_at,paid_at,method,provider,status,amount,reference,yoco_mode&booking_request_id=eq." +
      encodeURIComponent(b.id) + "&order=created_at.desc&limit=20").then(function (rows) {
      if (!rows || !rows.length) return;
      list.appendChild(h("h4", { text: "Payments" }));
      list.appendChild(h("table", { class: "dist-table" },
        h("thead", null, h("tr", null, h("th", { text: "Date" }), h("th", { text: "How" }), h("th", { text: "Amount" }), h("th", { text: "Status" }))),
        h("tbody", null, rows.map(function (p) {
          return h("tr", null,
            h("td", { text: ctx.fmtDateTime(p.paid_at || p.created_at) }),
            h("td", { text: (p.method === "card" ? "Card (Yoco" + (p.yoco_mode === "test" ? ", test" : "") + ")" : p.method === "eft" ? "EFT" : "Other") +
              (p.reference ? " · " + p.reference : "") }),
            h("td", { text: ctx.rand(p.amount) }),
            h("td", null, h("span", { class: "badge " + (p.status === "succeeded" ? "s-paid" : p.status === "pending" ? "" : "s-cancelled"),
              text: p.status === "pending" ? "started" : p.status })));
        }))));
    }).catch(function () { /* table not there yet */ });

    // ---- Mark paid by EFT
    if (!paid) {
      var amt = h("input", { type: "number", min: "0", step: "1", inputmode: "decimal", value: price == null ? "" : price });
      var date = h("input", { type: "date", value: ctx.today() });
      var ref = h("input", { type: "text", maxlength: "120", placeholder: "Optional, e.g. the name on your bank statement" });
      var how = h("select", null, h("option", { value: "eft" }, "EFT"), h("option", { value: "other" }, "Other (cash, SnapScan...)"));
      var markBtn = h("button", { class: "btn-small btn-solid", type: "submit" }, "Mark paid");
      var form = h("form", { class: "edit-box" },
        h("h4", { text: "Record a bank transfer" }),
        h("p", { class: "muted small", text: simple
          ? "When the owner's payment reaches your bank (or you're paid another way), record it here. The booking changes to paid, so the sitter sees the full details."
          : "When money with reference " + b.payment_reference + " reaches your bank, record it here. The booking changes to paid and Zoho records the payment." }),
        h("div", { class: "field-row" }, ctx.field("Amount received (R)", amt), ctx.field("Date received", date)),
        h("div", { class: "field-row" }, ctx.field("How", how), ctx.field("Bank reference or note", ref)),
        h("div", { class: "save-row" }, markBtn));
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var n = Number(amt.value);
        if (!n || n <= 0) { say("Enter the amount received.", "err"); return; }
        if (price != null && Math.abs(n - price) > 0.009 &&
            !window.confirm("That's different from the price quoted (" + ctx.rand(price) + "). Record " + ctx.rand(n) + " anyway?")) return;
        markBtn.disabled = true; say("Recording payment...");
        var p = { action: "mark_paid", booking_id: b.id, method: how.value, amount: n, paid_on: date.value, reference: ref.value.trim() };
        (simple ? markPaidDirect(b, ctx, p) : fn(p).catch(function (e1) {
          if (notDeployed(e1)) return markPaidDirect(b, ctx, p);
          throw e1;
        }))
          .then(function (r) {
            say(r.direct ? "Marked paid." : r.invoice_error ? "Marked paid. Zoho problem: " + r.invoice_error : "Marked paid.", r.invoice_error ? "err" : "ok");
            if (ctx.refresh) ctx.refresh();
          })
          .catch(function (e2) { say(e2.message, "err"); markBtn.disabled = false; });
      });
      box.appendChild(form);
    }

    if (!simple) getStatus(fn).then(function (st) {
      var m = missing(st);
      if (m.length) setupNote.textContent = "Not set up yet: " + m.join(", ") + ". See the Payment setup tab.";
    }).catch(function () { /* function not deployed yet */ });
    return box;
  }

  function missing(s) {
    var out = [];
    if (!s.yoco.key) out.push("card payments (Yoco)");
    if (!s.eft) out.push("EFT bank details");
    if (!s.zoho.connected) out.push("Zoho invoices");
    return out;
  }

  // The Payment setup tab: one place to connect Yoco and Zoho and check EFT.
  function setupView(ctx) {
    var h = ctx.h, fn = makeApi(ctx);
    var note = h("p", { class: "muted" });
    var body = h("div", null, h("p", { class: "muted", text: "Loading..." }));
    var panel = h("div", { class: "panel pay-setup-tab" },
      h("h2", { class: "rates-h", text: "Payment setup" }),
      h("p", { class: "muted", text: "Connect card payments (Yoco) and invoices (Zoho Invoice), and check the EFT bank details. You only do this once; each booking's Payment section then works by itself." }),
      note, body);

    function draw(s) {
      body.textContent = "";
      var m = missing(s);
      note.textContent = m.length ? "Not set up yet: " + m.join(", ") + "." : "Everything is set up.";

      // Yoco
      var yocoState = !s.yoco.key ? "Not set up. Add YOCO_SECRET_KEY in Supabase > Edge Functions > Secrets."
        : (s.yoco.mode === "test" ? "Test key added (no real money)." : "Live key added.") +
          (s.yoco.webhook ? " Automatic payment updates are on." : " Press Connect Yoco to turn on automatic payment updates.");
      var yBtn = h("button", { class: "btn-small btn-solid", type: "button", disabled: !s.yoco.key }, s.yoco.webhook ? "Reconnect Yoco" : "Connect Yoco");
      yBtn.addEventListener("click", function () {
        yBtn.disabled = true; yMsg.textContent = "Connecting...";
        fn({ action: "connect_yoco" }).then(function (r) {
          yMsg.className = "save-msg ok"; yMsg.textContent = "Connected (" + r.mode + "). Yoco will now tell us about card payments.";
          return getStatus(fn, true).then(draw);
        }).catch(function (e) { yMsg.className = "save-msg err"; yMsg.textContent = e.message; yBtn.disabled = false; });
      });
      var yMsg = h("span", { class: "save-msg" });
      body.appendChild(h("h4", { text: "Card payments (Yoco)" }));
      body.appendChild(h("p", { class: "small", text: yocoState }));
      body.appendChild(h("div", { class: "save-row" }, yBtn, yMsg));

      // Zoho
      body.appendChild(h("h4", { text: "Invoices (Zoho Invoice)" }));
      if (!s.zoho.configured) {
        body.appendChild(h("p", { class: "small", text: "Not set up. Add ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET and ZOHO_DC (" + s.zoho.dc + " now) in Supabase secrets, from a Self Client at api-console.zoho.com." }));
      } else {
        body.appendChild(h("p", { class: "small", text: s.zoho.connected
          ? "Connected to " + (s.zoho.org_name || "your organisation") + " (zoho." + s.zoho.dc + ")." + (s.zoho.tax ? " VAT is added (prices include VAT)." : " No VAT (not registered).")
          : "Almost there. In the Zoho Self Client, open Generate Code, paste all the scopes below, choose 10 minutes, then paste the code here. Each code works once, so make a new one for every try." }));
        var scopes = h("input", { type: "text", readonly: true, value: s.zoho.scopes });
        var code = h("input", { type: "text", placeholder: "1000.xxxxxxxx...", autocomplete: "off" });
        var orgIn = h("input", { type: "text", inputmode: "numeric", placeholder: "e.g. 949303302", autocomplete: "off", value: s.zoho.org_id || "" });
        var zBtn = h("button", { class: "btn-small btn-solid", type: "button" }, s.zoho.connected ? "Reconnect Zoho" : "Connect Zoho");
        var zMsg = h("span", { class: "save-msg" });
        zBtn.addEventListener("click", function () {
          if (!code.value.trim()) { zMsg.className = "save-msg err"; zMsg.textContent = "Paste the code first."; return; }
          zBtn.disabled = true; zMsg.className = "save-msg"; zMsg.textContent = "Connecting...";
          fn({ action: "connect_zoho", code: code.value.trim(), org_id: orgIn.value.replace(/\D/g, "") }).then(function (r) {
            zMsg.className = "save-msg ok"; zMsg.textContent = "Connected to " + (r.org_name || "Zoho") + ".";
            return getStatus(fn, true).then(draw);
          }).catch(function (e) { zMsg.className = "save-msg err"; zMsg.textContent = e.message; zBtn.disabled = false; });
        });
        body.appendChild(ctx.field("Scopes to paste in Zoho", scopes));
        body.appendChild(ctx.field("Zoho organisation ID", orgIn, "The number in the Zoho Invoice web address, after /app/. Makes sure invoices go to Fur Kids if your login has more than one business."));
        body.appendChild(ctx.field("Code from Zoho", code));
        body.appendChild(h("div", { class: "save-row" }, zBtn, zMsg));
      }

      // EFT
      body.appendChild(h("h4", { text: "Bank transfers (EFT)" }));
      body.appendChild(h("p", { class: "small", text: s.eft
        ? "Bank details are set, so owners see them on the payment page."
        : "Not set up. Add EFT_BANK, EFT_ACCOUNT_NAME, EFT_ACCOUNT_NUMBER, EFT_BRANCH_CODE and EFT_ACCOUNT_TYPE in Supabase secrets." }));
    }

    getStatus(fn, true).then(draw).catch(function (e) {
      body.textContent = "";
      note.textContent = "Payments aren't set up yet (" + e.message + ").";
      body.appendChild(h("p", { class: "small", text: "Deploy the pay, admin-payments and yoco-webhook functions and run the payments SQL. See the README." }));
    });
    return h("div", { class: "rates" }, panel);
  }

  function copy(text, btn) {
    if (!navigator.clipboard) { window.prompt("Copy this link:", text); return; }
    navigator.clipboard.writeText(text).then(function () {
      var t = btn.textContent; btn.textContent = "Copied"; setTimeout(function () { btn.textContent = t; }, 1500);
    });
  }

  window.FKHPayments = { panel: panel, setupView: setupView };
})();
