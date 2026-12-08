/* Project Carter Meta Pixel: one pixel for the scorecards, contact and
   partner pages. Paste the dataset ID from Events Manager below and it is
   on for every page that loads this file. Blank = off, nothing loads.
   The pages it runs on also need the Meta-friendly CSP rule in vercel.json
   (the site-wide CSP blocks connect.facebook.net).
   Events: PageView on load, Lead after a form is accepted by the server,
   plus CompleteRegistration when a scorecard's details step is accepted.
   Never send names, emails or phone numbers through pcTrack. */
(function () {
  "use strict";
  var PC_PIXEL_ID = "1134666466156401";   // the old "42 haig st" dataset, reused for Project Carter from 8 Dec 2026 (Haig ads closed)

  window.pcTrack = function (evt, params) {
    try { if (window.fbq) window.fbq("track", evt, params || {}); } catch (_) {}
  };
  if (!PC_PIXEL_ID) return;

  !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version="2.0";n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");
  window.fbq("init", PC_PIXEL_ID);
  window.fbq("track", "PageView");
})();
