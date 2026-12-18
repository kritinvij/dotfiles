const personal = { name: "Google Chrome", profile: "Default", openInBackground: true };

const domain = (...names) =>
  new RegExp(`^https?://([^/]*\\.)?(${names.join("|").replace(/\./g, "\\.")})(/|$|\\?)`);

export default {
  options: {
    hideIcon: true,
    logRequests: false, // Turn on only while debugging; logs can include URLs.
  },
  defaultBrowser: {
    name: "Google Chrome",
    profile: "Profile 1",
    openInBackground: false,
  },
  handlers: [
    // Every link clicked inside WhatsApp (desktop app) opens in Firefox.
    {
      match: (url, { opener }) => opener?.bundleId === "net.whatsapp.WhatsApp",
      browser: { name: "Firefox", openInBackground: false },
    },
    {
      match: [
        domain("netflix.com"),
        domain("primevideo.com"),
        domain("airtelxstream.in"),
        /^https?:\/\/(www\.)?amazon\.[a-z.]+\/(gp\/video|Prime-Video)/i,
      ],
      browser: personal,
    },
    // Must stay after the streaming handler: Prime Video links on amazon.* go to Chrome first.
    {
      match: [
        domain(
          "amazon.com", "amazon.in", "amazon.co.uk", "amazon.ca", "amazon.de", "amzn.to", "a.co",
          "flipkart.com", "myntra.com", "ebay.com", "etsy.com", "walmart.com", "target.com",
          "bestbuy.com", "aliexpress.com", "nykaa.com", "meesho.com", "ajio.com",
          "facebook.com", "fb.com", "fb.me", "instagram.com",
          "youtube.com", "youtu.be", "youtube-nocookie.com",
          "vercel.app", "addons.mozilla.org", "hotstar.com", "jiohotstar.com"
        ),
      ],
      browser: { name: "Firefox", openInBackground: false },
    },
  ],
};
