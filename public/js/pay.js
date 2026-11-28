/* Owner payment page: /pay/?t=<code from the payment link>
   Talks to the "pay" edge function. Shows the booking, a card button
   (Yoco hosted checkout) and EFT details with the booking reference. */
(function () {
  "use strict";
  var cfg = window.FKH_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(location.search);
  var token = params.get("t") || "";
  var result = params.get("r");
  var polls = 0;

  function rand(n) {
    return "R" + Number(n).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtDate(d) {
    return new Date(d + "T12:00:00").toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" });
  }
  function status(msg, kind) {
    var el = $("pay-status");
    el.textContent = msg || "";
    el.className = "form-status" + (msg ? " show " + (kind || "info") : "");
  }
  function call(action) {
    if (!cfg.supabaseUrl) return Promise.reject(new Error("Online payment isn't available right now. Please contact us."));
    return fetch(cfg.supabaseUrl.replace(/\/+$/, "") + "/functions/v1/pay", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: cfg.supabaseAnonKey || "" },
      body: JSON.stringify({ action: action, t: token })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || "Something went wrong. Please try again.");
        return j;
      });
    });
  }
  function setText(id, v) { var el = $(id); if (el) el.textContent = v == null ? "" : v; }

  function render(d) {
    $("pay-body").hidden = false;
    setText("pay-title", d.paid ? "Thank you, " + d.first_name + "!" : "Hi " + d.first_name + ", here's your booking");
    setText("pay-service", d.service);
    setText("pay-dates", d.start_date === d.end_date ? fmtDate(d.start_date) : fmtDate(d.start_date) + " to " + fmtDate(d.end_date));
    setText("pay-area", d.area); $("pay-area-row").hidden = !d.area;
    setText("pay-ref", d.reference);
    if (d.invoice_number) { setText("pay-inv", d.invoice_number); $("pay-inv-row").hidden = false; }
    setText("pay-amount", d.amount == null ? "To be confirmed" : rand(d.amount));
    Array.prototype.forEach.call(document.querySelectorAll("[data-amount]"), function (el) { el.textContent = d.amount == null ? "" : rand(d.amount); });

    var opts = $("pay-options");
    $("pay-card").hidden = !d.card;
    $("pay-test").hidden = !d.test_mode;
    $("pay-eft").hidden = !d.eft;
    if (d.eft) {
      setText("eft-bank", d.eft.bank); setText("eft-name", d.eft.account_name); setText("eft-number", d.eft.account_number);
      setText("eft-branch", d.eft.branch_code); $("eft-branch-row").hidden = !d.eft.branch_code;
      setText("eft-type", d.eft.account_type); $("eft-type-row").hidden = !d.eft.account_type;
      setText("eft-ref", d.reference);
    }
    opts.classList.toggle("two", !!(d.card && d.eft));

    if (d.paid) {
      setText("pay-lead", "Your booking is paid and confirmed. We'll be in touch with your sitter's details before the first visit.");
      status("Payment received. Thank you!", "ok");
      opts.hidden = true;
      return;
    }
    if (d.cancelled) {
      setText("pay-lead", "This booking was cancelled, so there's nothing to pay. Please contact us if that's not right.");
      opts.hidden = true;
      return;
    }
    if (d.amount == null) {
      setText("pay-lead", "We're still confirming your price and sitter. We'll send you this link again once it's ready.");
      opts.hidden = true;
      return;
    }
    $("pay-none").hidden = d.card || d.eft;
    setText("pay-lead", "Choose how you'd like to pay. Your booking is confirmed once payment is received.");

    if (result === "success") {
      status("Thank you! We're confirming your card payment with Yoco...", "info");
      if (polls++ < 10) setTimeout(load, 3000);
      else status("Your payment is still being confirmed. You'll get an email once it's through, so there's no need to pay again.", "info");
    } else if (result === "cancelled") {
      status("The card payment was cancelled. You can try again, or pay by EFT.", "info");
    } else if (result === "failed") {
      status("The card payment didn't go through, and you haven't been charged. Please try again or pay by EFT.", "error");
    }
  }

  function load() {
    return call("info").then(render).catch(function (e) {
      setText("pay-lead", "");
      status(e.message, "error");
    });
  }

  function init() {
    if (!/^[a-f0-9]{32}$/.test(token)) {
      setText("pay-lead", "");
      status("This payment link isn't complete. Please open the link we sent you again, or contact us.", "error");
      return;
    }
    $("pay-card-btn").addEventListener("click", function () {
      var btn = this;
      btn.disabled = true;
      status("Opening Yoco's secure checkout...", "info");
      call("card").then(function (j) { location.href = j.url; }).catch(function (e) {
        btn.disabled = false;
        status(e.message, "error");
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-copy]"), function (b) {
      b.addEventListener("click", function () {
        var text = $(b.getAttribute("data-copy")).textContent;
        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(text).then(function () {
          b.textContent = "Copied"; setTimeout(function () { b.textContent = "Copy"; }, 1500);
        });
      });
    });
    load();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
