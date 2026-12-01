/* Shared behaviour: mobile menu, WhatsApp and email links, footer year. */
(function () {
  var S = window.FKH_SETTINGS || {};

  // Login emails (invites and password resets) open the site's home page when
  // Supabase sends people to the Site URL. Pass them on to the owner portal,
  // which signs them in (and hands sitters on to the sitter portal).
  if (/(^#|&)(access_token|error_description)=/.test(location.hash) && location.pathname.indexOf("/my/") !== 0) {
    location.replace("/my/" + location.hash);
    return;
  }

  // Mobile menu
  var toggle = document.querySelector(".nav-toggle");
  var nav = document.getElementById("site-nav");
  if (toggle && nav) {
    toggle.addEventListener("click", function () {
      var open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && nav.classList.contains("open")) {
        nav.classList.remove("open");
        toggle.setAttribute("aria-expanded", "false");
        toggle.focus();
      }
    });
  }

  // "27799439793" -> "079 943 9793" (how South Africans write a cell number).
  function localNumber(n) {
    var m = /^27(\d{2})(\d{3})(\d{4})$/.exec(n);
    return m ? "0" + m[1] + " " + m[2] + " " + m[3] : "+" + n;
  }

  // WhatsApp links: <a data-wa="Optional prefilled message">
  function waHref(text) {
    var msg = text || "Hi Fur Kids Home Sitters!";
    if (S.whatsappNumber) {
      return "https://wa.me/" + S.whatsappNumber + "?text=" + encodeURIComponent(msg);
    }
    return "mailto:" + (S.email || "") + "?subject=" + encodeURIComponent("Enquiry from the website") +
      "&body=" + encodeURIComponent(msg);
  }
  document.querySelectorAll("[data-wa]").forEach(function (a) {
    a.setAttribute("href", waHref(a.getAttribute("data-wa")));
    if (S.whatsappNumber) { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener"); }
    else {
      // No number yet: relabel so nobody expects WhatsApp to open.
      var label = a.querySelector("[data-wa-label]");
      if (label) label.textContent = "Email us";
      if (a.classList.contains("wa-float")) a.classList.add("hidden");
    }
  });
  document.querySelectorAll("[data-wa-number]").forEach(function (el) {
    el.textContent = S.whatsappNumber ? localNumber(S.whatsappNumber) : "Coming soon";
  });

  // Email links: <a data-email="email|bookingsEmail|sittersEmail">
  document.querySelectorAll("[data-email]").forEach(function (a) {
    var addr = S[a.getAttribute("data-email") || "email"] || S.email;
    a.setAttribute("href", "mailto:" + addr);
    if (!a.textContent.trim()) a.textContent = addr;
  });
  document.querySelectorAll("[data-social]").forEach(function (a) {
    var url = S[a.getAttribute("data-social") + "Url"];
    if (url) a.setAttribute("href", url);
  });

  // Google review: links get the review URL, and anything marked
  // data-review-only stays hidden until googleReviewUrl is set.
  if (S.googleReviewUrl) {
    document.querySelectorAll("[data-review]").forEach(function (a) { a.setAttribute("href", S.googleReviewUrl); });
    document.querySelectorAll("[data-review-only]").forEach(function (el) { el.hidden = false; });
    document.querySelectorAll("[data-review-missing]").forEach(function (el) { el.hidden = true; });
  }

  var y = document.getElementById("year");
  if (y) y.textContent = new Date().getFullYear();

  // Book page: preselect service from ?service=house_sit
  var params = new URLSearchParams(location.search);
  var svc = params.get("service");
  if (svc) {
    var radio = document.querySelector('input[name="service_code"][value="' + CSS.escape(svc) + '"]');
    if (radio) radio.checked = true;
  }
  // The town and suburb from ?town=...&area=... are set by js/areas.js.
})();
