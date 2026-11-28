/* Fur Kids Home Sitters - WhatsApp message templates.

   Used by the admin dashboard and the sitter portal. The admin can edit the
   wording on the WhatsApp tab (stored in public.message_templates); these
   built-in versions are used until then, or for any template not in the
   database.

   Placeholders in {curly braces} are filled in from the booking. A line whose
   placeholder has no value (for example no payment link yet) is left out.

   Nothing is sent automatically: the buttons open WhatsApp with the message
   ready, and you press send. */
(function () {
  "use strict";

  var DEFAULTS = [
    // To owners, from the admin
    { code: "booking_received", audience: "owner", name: "Booking request received", body:
      "Hi {owner_name}, thank you for your {service} request for {dates} in {suburb}. We're finding the right sitter for {pet_names} and will be back to you shortly.\n\nFur Kids Home Sitters" },
    { code: "sitter_assigned", audience: "owner", name: "Sitter found", body:
      "Hi {owner_name}, good news: {sitter_name} is available for your {service} from {dates}. {sitter_name} has been ID and reference checked.\n\nWould you like a quick meet-and-greet first? Just let us know.\n\nFur Kids Home Sitters" },
    { code: "quote_payment", audience: "owner", name: "Quote and payment link", body:
      "Hi {owner_name}, here is your quote for the {service} from {dates}: {amount}.\n\nYou can pay securely by card here: {payment_link}\n\nYour booking is confirmed once payment is received. Any questions, just reply here.\n\nFur Kids Home Sitters" },
    { code: "reminder_before", audience: "owner", name: "Reminder before the sit", body:
      "Hi {owner_name}, a reminder that {sitter_name} starts your {service} on {start_date}. Please leave food, leads, litter and the vet's details ready, and give {sitter_name} the keys and any gate or alarm codes in person.\n\nHave a great trip!\nFur Kids Home Sitters" },
    { code: "checkin_update", audience: "owner", name: "Check-in update", body:
<<<<<<< HEAD
      "Hi {owner_name}, {sitter_name} has just checked in with {pet_names}. All is well.\nYou can see every check-in, with the time, note and photo, on your private link: {owner_portal_link}\n\nFur Kids Home Sitters" },
    { code: "owner_portal_link", audience: "owner", name: "Owner portal link", body:
      "Hi {owner_name}, your booking is confirmed! Here is your own private Fur Kids link. Tap it to see your sitter's details and every check-in with photos, as it happens. No password needed:\n{owner_portal_link}\n\nPlease keep it to yourself. It works until a while after your sitting.\n\nFur Kids Home Sitters" },
=======
      "Hi {owner_name}, {sitter_name} has just checked in with {pet_names}. All is well. You can see every check-in, with the time, note and photo, when you sign in here: {owner_portal_link}\n\nFur Kids Home Sitters" },
    { code: "owner_portal_invite", audience: "owner", name: "Owner portal invite", body:
      "Hi {owner_name}, you now have your own Fur Kids Home login. We've sent you an email invite: open it and choose a password. Then you can see your bookings, your sitter's details and every check-in with photos, as it happens: {owner_portal_link}\n\nFur Kids Home Sitters" },
>>>>>>> 3d423c704158ac4e84b72f66ae141473bfb6338d
    { code: "review_request", audience: "owner", name: "Ask for a review", body:
      "Hi {owner_name}, thank you for choosing Fur Kids Home Sitters! We hope {pet_names} enjoyed their time with {sitter_name}. If you have a minute, please rate your sitting here. It helps other pet owners and your sitter: {review_link}" },
    // To sitters, from the admin
    { code: "sitter_job_offer", audience: "sitter", name: "Ask a sitter if they're free", body:
      "Hi {sitter_name}, are you available for a {service} in {suburb} from {dates}? {pet_count} pets: {pet_types}. You'd earn about {payout}. Please let me know as soon as you can." },
    { code: "sitter_confirmed", audience: "sitter", name: "Booking confirmed for the sitter", body:
      "Hi {sitter_name}, the {service} in {suburb} from {dates} is confirmed and paid. The address, pets, vet and owner's number are in your sitter portal: {portal_link}\n\nPlease check in at every visit. Thank you!" },
    { code: "sitter_invite", audience: "sitter", name: "Sitter portal invite", body:
      "Hi {sitter_name}, welcome to Fur Kids Home Sitters! We've sent you an email invite to the sitter portal. Open it to set your password, then add your bank details for payouts: {portal_link}" },
    { code: "payout_done", audience: "sitter", name: "Payout sent", body:
      "Hi {sitter_name}, we've paid {payout} into your account (reference {reference}). Thank you for looking after our fur kids!\n\nFur Kids Home Sitters" },
    // From the sitter to the owner (sitter portal)
    { code: "sitter_arrived", audience: "from_sitter", name: "I've arrived", body:
      "Hi {owner_name}, it's {sitter_name} from Fur Kids Home Sitters. I've arrived and {pet_names} are doing well. I'll send a photo shortly." },
    { code: "sitter_visit_done", audience: "from_sitter", name: "Visit done", body:
      "Hi {owner_name}, {sitter_name} here. Visit done: {pet_names} have been fed, watered and had some fun. Everything is locked up. See you next visit!" },
    { code: "sitter_running_late", audience: "from_sitter", name: "Running a bit late", body:
      "Hi {owner_name}, {sitter_name} here. I'm running about 20 minutes late for today's visit. Sorry about that, {pet_names} will be looked after shortly." }
  ];

  var PLACEHOLDERS = {
    owner_name: "Owner's first name", pet_names: "Pet names", pet_types: "Pet types", pet_count: "Number of pets",
    service: "Service", dates: "Dates", start_date: "Start date", end_date: "End date", suburb: "Suburb",
    amount: "Price quoted", payout: "Sitter payout", reference: "EFT reference", sitter_name: "Sitter's first name",
    payment_link: "Payment link", review_link: "Review link", portal_link: "Sitter portal link",
<<<<<<< HEAD
    owner_portal_link: "Owner's private portal link (made on the booking)"
=======
    owner_portal_link: "Owner portal link (where owners sign in)"
>>>>>>> 3d423c704158ac4e84b72f66ae141473bfb6338d
  };

  // Joins names: "Bella", "Bella and Milo", "Bella, Milo and Rex".
  function list(names) {
    names = names.filter(Boolean);
    if (names.length < 2) return names[0] || "";
    return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  // Fills placeholders. Lines with a placeholder that has no value are dropped,
  // so a missing payment link never leaves "{payment_link}" in a message.
  function render(body, vars) {
    return String(body || "").split("\n").map(function (line) {
      var missing = false;
      var out = line.replace(/\{([a-z_]+)\}/g, function (m, k) {
        var v = vars[k];
        if (v == null || v === "") { missing = true; return ""; }
        return String(v);
      });
      return missing ? null : out;
    }).filter(function (l) { return l !== null; }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  // Merges stored templates over the built-in ones (stored ones win, inactive ones are hidden).
  function merge(stored) {
    var byCode = {};
    DEFAULTS.forEach(function (t, i) { byCode[t.code] = Object.assign({ active: true, builtin: true, sort_order: i * 10 }, t); });
    (stored || []).forEach(function (t) { byCode[t.code] = Object.assign({}, byCode[t.code] || {}, t, { builtin: false }); });
    return Object.keys(byCode).map(function (k) { return byCode[k]; })
      .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });
  }

  window.FKH_WA = { DEFAULTS: DEFAULTS, PLACEHOLDERS: PLACEHOLDERS, render: render, merge: merge, list: list };
})();
