/* Fur Kids Home Sitters - the owner's review page (/leave-a-review.html?t=<link code>).
   The link code comes from the admin dashboard and is unique to one completed
   booking. Reviews arrive as "pending" and only show on the site once an
   admin approves them. */
(function () {
  "use strict";
  var C = window.FKH_CONFIG || {}, S = window.FKH_SETTINGS || {};
  var URL_ = (C.supabaseUrl || "").replace(/\/+$/, "");
  var KEY = C.supabaseAnonKey || "";
  var SERVICES = { house_sit: "house sit", drop_in_twice_daily: "twice-daily visits", drop_in_once: "visit" };
  var WORDS = { 1: "Poor", 2: "Not great", 3: "Good", 4: "Very good", 5: "Excellent" };
  function $(id) { return document.getElementById(id); }
  function status(msg, kind) { var s = $("rv-status"); s.className = "form-status" + (msg ? " show " + (kind || "info") : ""); s.textContent = msg || ""; }
  function rpc(name, args) {
    return fetch(URL_ + "/rest/v1/rpc/" + name, {
      method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args)
    }).then(function (r) {
      return r.text().then(function (t) {
        var j = t ? JSON.parse(t) : null;
        if (!r.ok) throw new Error((j && j.message) || "Something went wrong. Please try again.");
        return j;
      });
    });
  }
  var token = new URLSearchParams(location.search).get("t") || "";
  if (!URL_ || !KEY || URL_.indexOf("YOUR-") !== -1) { status("Reviews aren't available on this copy of the site.", "error"); return; }
  if (!/^[0-9a-f-]{36}$/i.test(token)) { status("This review link isn't complete. Please use the link we sent you, or contact us.", "error"); return; }

  status("Loading...", "info");
  rpc("review_info", { p_token: token }).then(function (info) {
    status("");
    if (!info) { status("We couldn't find this review link. Please use the link we sent you, or contact us.", "error"); return; }
    $("rv-title").textContent = "How was your " + (SERVICES[info.service_code] || "sitting") + (info.owner_first_name ? ", " + info.owner_first_name : "") + "?";
    if (info.sitter_name) $("rv-lead").textContent = "Thank you for trusting us with your fur kids. Tell us how " + info.sitter_name +
      " did. Your review helps other pet owners in your area, and it means a lot to your sitter.";
    if (info.already_reviewed) { status("Thank you, we already have your review for this sitting.", "ok"); return; }
    if (!info.completed) { status("You'll be able to leave a review here once your sitting is completed.", "info"); return; }
    $("rv-name").value = info.suggested_name || "";
    $("rv-form").hidden = false;
  }).catch(function (e) { status(e.message, "error"); });

  document.querySelectorAll("#rv-stars input").forEach(function (i) {
    i.addEventListener("change", function () { status(""); $("rv-star-text").textContent = i.value + (i.value === "1" ? " star: " : " stars: ") + WORDS[i.value]; });
  });

  $("rv-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var picked = document.querySelector("#rv-stars input:checked");
    var name = $("rv-name").value.trim();
    if (!picked) { status("Please tap a star rating.", "error"); return; }
    if (!name) { status("Please enter the name to show.", "error"); $("rv-name").focus(); return; }
    var btn = this.querySelector("button[type=submit]");
    btn.disabled = true; btn.textContent = "Sending..."; status("");
    rpc("submit_review", { p_token: token, p_rating: Number(picked.value), p_comment: $("rv-comment").value.trim() || null,
      p_display_name: name, p_publish_consent: $("rv-consent").checked })
      .then(function () {
        $("rv-form").hidden = true; $("rv-done").hidden = false;
        if (Number(picked.value) >= 4 && S.googleReviewUrl) $("rv-google").hidden = false;
        $("rv-done").scrollIntoView({ behavior: "smooth", block: "start" });
      })
      .catch(function (err) { status(err.message, "error"); btn.disabled = false; btn.textContent = "Send my review"; });
  });
})();
