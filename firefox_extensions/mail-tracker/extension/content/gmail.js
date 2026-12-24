// ReadSignal Gmail integration: adds a track toggle to compose, injects the pixel and rewrites
// links at send time, hides our pixel from the sender's own view, and blocks trackers in received mail.
(() => {
  "use strict";

  const PIXEL_MARK = "/mtpx/"; // must match the Worker route
  const CLICK_MARK = "/mtc/";

  let cfg = {
    baseUrl: "",
    trackByDefault: true,
    trackLinks: true,
    blockTrackers: true,
    honeypot: false,
    utmEnabled: false,
    utmDomains: "",
    utmSource: "email",
    utmMedium: "email",
  };
  const ready = browser.runtime
    .sendMessage({ type: "getSettings" })
    .then((s) => (cfg = { ...cfg, ...s }))
    .catch(() => {});

  // ---------- Image filtering (runs from document_start) ----------

  // Heuristic list: known open-tracking paths plus generic tiny-image beacons.
  const TRACKER_PATTERNS = [
    /list-manage\.com\/track\/open/i, // Mailchimp
    /\/wf\/open\?/i, // SendGrid
    /mailtrack\.io/i,
    /[/?&_.-](open|pixel|beacon|track(ing)?)[/?&_.=-]/i,
  ];

  function originalUrl(src) {
    // Gmail proxies images and appends the original URL after "#".
    const i = src.indexOf("#");
    return i >= 0 ? src.slice(i + 1) : src;
  }

  function isTiny(img) {
    const w = Number(img.getAttribute("width"));
    const h = Number(img.getAttribute("height"));
    const style = (img.getAttribute("style") || "").replace(/\s/g, "");
    return (w > 0 && w <= 2 && h > 0 && h <= 2) || /width:[01]px/.test(style) || /height:[01]px/.test(style);
  }

  function neuter(img, reason) {
    img.dataset.rsBlocked = reason;
    img.removeAttribute("srcset");
    img.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  }

  // Pixels this tab inserted for the email being sent. A WeakSet, not an attribute, so nothing leaks into sent HTML.
  const ownPixels = new WeakSet();

  function filterImage(img) {
    if (img.dataset.rsBlocked) return;
    const src = img.getAttribute("src") || "";
    if (!src || src.startsWith("data:")) return;

    if (img.closest('[contenteditable="true"]')) {
      // A reply quotes earlier tracked mail with its pixel; loading or resending it would log false opens.
      if (src.includes(PIXEL_MARK) && !ownPixels.has(img)) img.remove();
      // Our own pixel must keep its src, or the sent email loses it.
      return;
    }

    if (src.includes(PIXEL_MARK)) {
      // Read the id before neuter() replaces the src, or the badge can't find which email this is.
      const id = src.match(/\/mtpx\/([a-z0-9]+)\.gif/)?.[1];
      // Email ids are 20 characters. Some early test emails also carry a 21-character end marker with no record.
      const isEndMarker = id?.length === 21;
      neuter(img, "self"); // sender viewing their own sent mail: don't count as an open
      if (id && !isEndMarker) {
        reportSelfView(img, id);
        markOwnMessage(img, id);
      }
      return;
    }
    if (!cfg.blockTrackers) return;
    if (!img.closest(".a3s")) return; // only message bodies, never Gmail UI images
    const orig = originalUrl(src);
    if (TRACKER_PATTERNS.some((re) => re.test(orig)) && (isTiny(img) || /mailtrack|list-manage|\/wf\/open/i.test(orig))) {
      neuter(img, "tracker");
      markBlocked(img);
    }
  }

  const imgObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === "attributes" && m.target.tagName === "IMG") {
        filterImage(m.target);
        continue;
      }
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.tagName === "IMG") filterImage(n);
        else n.querySelectorAll?.("img").forEach(filterImage);
      }
    }
  });
  imgObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["src"],
  });
  // The observer only sees later changes; catch anything already in the page when the script starts.
  document.querySelectorAll("img").forEach(filterImage);

  // ---------- Badges in message view ----------

  function messageBody(el) {
    return el.closest(".a3s");
  }

  function badgeFor(body) {
    let badge = body.previousElementSibling;
    if (!badge || !badge.classList?.contains("rs-badge")) {
      badge = document.createElement("div");
      badge.className = "rs-badge";
      body.parentNode.insertBefore(badge, body);
    }
    return badge;
  }

  function markBlocked(img) {
    const body = messageBody(img);
    if (!body) return;
    const n = Number(body.dataset.rsTrackers || 0) + 1;
    body.dataset.rsTrackers = String(n);
    const badge = badgeFor(body);
    badge.classList.add("rs-badge-blocked");
    badge.textContent = `ReadSignal blocked ${n} tracker${n > 1 ? "s" : ""} in this email`;
  }

  // Blanking the pixel doesn't stop Gmail's proxy from fetching it, so tell the Worker this view is
  // yours. Skipped when the message is from someone else, so a recipient's view in this browser still counts.
  const selfViewSent = new Map();
  function reportSelfView(img, id) {
    const from = img.closest(".adn, [data-message-id]")?.querySelector("span.gD[email]")?.getAttribute("email");
    const me = ownAddress();
    if (from && me && from.toLowerCase() !== me) return;
    const now = Date.now();
    if (now - (selfViewSent.get(id) || 0) < 3000) return; // one report per render burst
    selfViewSent.set(id, now);
    browser.runtime.sendMessage({ type: "selfView", id }).catch(() => {});
  }

  async function markOwnMessage(img, id) {
    const body = messageBody(img);
    if (!body || body.dataset.rsStatus) return;
    body.dataset.rsStatus = "loading";
    // The sender is looking at this thread now, so its hash is the best link for notification clicks.
    if (/^#[\w-]+\/[A-Za-z0-9]+$/.test(location.hash)) {
      browser.runtime.sendMessage({ type: "rememberLocation", id, patch: { thread: location.hash } }).catch(() => {});
    }
    const badge = badgeFor(body);
    badge.textContent = "ReadSignal: loading status…";
    try {
      const d = await browser.runtime.sendMessage({ type: "detail", id });
      badge.classList.add(d.opens || d.clicks || d.replied_at ? "rs-badge-opened" : "rs-badge-unopened");
      badge.textContent = statusText(d);
    } catch (err) {
      badge.textContent = `ReadSignal: ${err.message}`;
    }
  }

  const LEVEL_TEXT = {
    "not-opened": "✓ Sent, not read yet",
    opened: "✓✓ Read",
    "re-opened": "✓✓ Read again",
    engaged: "✓✓ Engaged",
    replied: "↩ Replied",
  };

  function statusText(d) {
    const parts = [LEVEL_TEXT[d.engagement?.level] || LEVEL_TEXT["not-opened"]];
    if (d.opens) parts.push(`read ${d.opens}×, last ${fmt(d.last_open)}`);
    if (d.clicks) parts.push(`${d.clicks} click${d.clicks > 1 ? "s" : ""}`);
    if (d.replied_at) parts.push(`replied ${fmt(d.replied_at)}`);
    if (d.bot_events) parts.push(`${d.bot_events} bot hit${d.bot_events > 1 ? "s" : ""} ignored`);
    return parts.join(" · ");
  }

  function fmt(ts) {
    return new Date(ts).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  // ---------- Compose: toggle, pixel, link rewriting ----------

  const SEND_SELECTOR = 'div[role="button"].aoO, div[role="button"][data-tooltip^="Send"]';
  const BODY_SELECTOR = 'div[contenteditable="true"][g_editable="true"], div[contenteditable="true"][role="textbox"]';

  // Climb to this compose's container. Stop before an ancestor holds a second compose body
  // (another draft window) or a rendered message (the thread around an inline reply).
  function composeRootOf(el) {
    let root = null;
    for (let node = el, i = 0; node && node !== document.body && i < 40; i++, node = node.parentElement) {
      if (!node.querySelectorAll) continue;
      const bodies = node.querySelectorAll(BODY_SELECTOR).length;
      if (bodies > 1 || (root && node.querySelector('.a3s:not([contenteditable="true"])'))) break;
      if (bodies === 1) {
        root = node;
        if (node.querySelector('input[name="subjectbox"]')) break;
      }
    }
    return root;
  }

  function randomId() {
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 20);
  }

  function ownAddress() {
    const m = document.title.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
    return m ? m[0].toLowerCase() : "";
  }

  function recipientsOf(root) {
    const set = new Set();
    root.querySelectorAll('[email], [data-hovercard-id*="@"]').forEach((el) => {
      // Skip addresses inside the message text or quoted thread; only recipient chips count.
      if (el.closest(BODY_SELECTOR) || el.closest(".a3s, .gmail_quote")) return;
      set.add((el.getAttribute("email") || el.getAttribute("data-hovercard-id")).toLowerCase());
    });
    return [...set];
  }

  function trackingEnabled(root) {
    const state = root.dataset.rsTrack;
    return state === undefined ? cfg.trackByDefault : state === "on";
  }

  function addToggle(sendBtn) {
    const root = composeRootOf(sendBtn);
    if (!root || root.querySelector(".rs-toggle")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rs-toggle";
    const render = () => {
      const on = trackingEnabled(root);
      btn.textContent = on ? "◉ Tracking" : "○ Not tracking";
      btn.classList.toggle("rs-off", !on);
      btn.title = on ? "ReadSignal will track reads and clicks. Click to turn off." : "Click to track this email.";
    };
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const turningOff = trackingEnabled(root);
      root.dataset.rsTrack = turningOff ? "off" : "on";
      if (turningOff) undoTracking(root);
      render();
    });
    render();
    const anchor = sendBtn.closest("td") || sendBtn.parentElement;
    anchor.parentNode.insertBefore(btn, anchor.nextSibling);
  }

  // ---------- UTM and honeypot helpers ----------

  function slug(s) {
    return (s || "email").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "email";
  }

  // UTM tags reveal the subject to the linked site's analytics, so they're added only for domains you list.
  function withUtm(href, subject) {
    if (!cfg.utmEnabled) return href;
    const domains = String(cfg.utmDomains || "").split(/[\s,]+/).map((d) => d.trim().toLowerCase()).filter(Boolean);
    let u;
    try {
      u = new URL(href);
    } catch {
      return href;
    }
    const host = u.hostname.toLowerCase();
    if (!domains.some((d) => host === d || host.endsWith("." + d))) return href;
    if ([...u.searchParams.keys()].some((k) => k.startsWith("utm_"))) return href; // never override existing tags
    u.searchParams.set("utm_source", cfg.utmSource || "email");
    u.searchParams.set("utm_medium", cfg.utmMedium || "email");
    u.searchParams.set("utm_campaign", slug(subject));
    return u.toString();
  }

  // Gmail can stop a send (missing subject, attachment warning) after we injected; undo it all if tracking is then turned off.
  function undoTracking(root) {
    const id = root.dataset.rsId;
    if (!id) return;
    const body = root.querySelector(BODY_SELECTOR);
    const original = JSON.parse(root.dataset.rsOrigLinks || "[]");
    const base = cfg.baseUrl.replace(/\/+$/, "");
    const prefix = `${base}${CLICK_MARK}${id}/`;

    body?.querySelectorAll(`img[src*="${PIXEL_MARK}${id}"]`).forEach((img) => img.remove());
    body?.querySelectorAll(`a[href^="${prefix}h"]`).forEach((a) => a.remove());
    body?.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href");
      if (href.startsWith(prefix)) {
        const orig = original[Number(href.slice(prefix.length))];
        if (orig) a.setAttribute("href", orig);
      }
    });
    delete root.dataset.rsId;
    delete root.dataset.rsLinks;
    delete root.dataset.rsOrigLinks;
    browser.runtime.sendMessage({ type: "untrack", id }).catch(() => {});
  }

  function makePixel(src) {
    const img = document.createElement("img");
    ownPixels.add(img);
    img.alt = "";
    img.width = 1;
    img.height = 1;
    img.loading = "lazy"; // keeps the sender's own compose window from fetching it in most cases
    img.style.cssText = "width:1px;height:1px;border:0;";
    img.src = src;
    return img;
  }

  // Idempotent: may run on mousedown, click and keyboard send for the same message.
  function prepareSend(root) {
    if (!cfg.baseUrl || !trackingEnabled(root)) return;
    const body = root.querySelector(BODY_SELECTOR);
    if (!body) return;

    const me = ownAddress();
    const recipients = recipientsOf(root).filter((r) => r !== me);
    if (recipients.length === 0) return; // emails only to yourself aren't tracked

    const base = cfg.baseUrl.replace(/\/+$/, "");
    const id = (root.dataset.rsId ||= randomId());
    const subject = root.querySelector('input[name="subjectbox"]')?.value || "";
    const links = JSON.parse(root.dataset.rsLinks || "[]");
    const originals = JSON.parse(root.dataset.rsOrigLinks || "[]");

    if (cfg.trackLinks) {
      for (const a of body.querySelectorAll("a[href]")) {
        const href = a.getAttribute("href");
        if (!/^https?:\/\//i.test(href) || href.startsWith(base)) continue; // skip our own URLs
        originals.push(href);
        links.push(withUtm(href, subject));
        a.setAttribute("href", `${base}${CLICK_MARK}${id}/${links.length - 1}`);
      }
      root.dataset.rsLinks = JSON.stringify(links);
      root.dataset.rsOrigLinks = JSON.stringify(originals);
    }

    // Belt and braces for fix 1: drop any quoted pixel from an earlier email before sending.
    const pixelSrc = `${base}${PIXEL_MARK}${id}.gif`;
    body.querySelectorAll(`img[src*="${PIXEL_MARK}"]`).forEach((img) => {
      if (img.getAttribute("src") !== pixelSrc) img.remove();
    });

    // Pixel goes first: Gmail clips long emails, and a pixel past the clip would miss opens.
    if (!body.querySelector(`img[src="${pixelSrc}"]`)) body.prepend(makePixel(pixelSrc));

    // Honeypot: a zero-width link people can't see or reach, but scanners follow. Off by default
    // because some screen readers may still announce it.
    if (cfg.honeypot && !body.querySelector(`a[href="${base}${CLICK_MARK}${id}/h"]`)) {
      const trap = document.createElement("a");
      trap.href = `${base}${CLICK_MARK}${id}/h`;
      trap.textContent = "\u200b";
      trap.setAttribute("aria-hidden", "true");
      trap.tabIndex = -1;
      trap.style.cssText = "font-size:0;line-height:0;color:transparent;text-decoration:none;";
      body.appendChild(trap);
    }

    const account = location.pathname.match(/^\/mail\/u\/\d+\//)?.[0];
    if (account) browser.runtime.sendMessage({ type: "rememberLocation", id, patch: { account } }).catch(() => {});
    const payload = { id, subject, recipients, links };
    browser.runtime
      .sendMessage({ type: "register", email: payload })
      .catch((err) => console.warn("ReadSignal register failed:", err.message));
  }

  function onSendGesture(e) {
    const btn = e.target.closest?.(SEND_SELECTOR);
    if (!btn) return;
    const root = composeRootOf(btn);
    if (root) prepareSend(root);
  }

  document.addEventListener("mousedown", onSendGesture, true);
  document.addEventListener("click", onSendGesture, true);
  document.addEventListener(
    "keydown",
    (e) => {
      const keyboardSend = e.key === "Enter" && (e.ctrlKey || e.metaKey);
      const buttonActivate = (e.key === "Enter" || e.key === " ") && e.target.closest?.(SEND_SELECTOR);
      if (!keyboardSend && !buttonActivate) return;
      const root = composeRootOf(e.target);
      if (root) prepareSend(root);
    },
    true,
  );

  // ---------- Sent-list checkmarks ----------

  // Gmail list rows carry no message id, so rows are matched to tracked emails by subject plus a shared recipient.
  let trackedBySubject = null;

  function normSubject(s) {
    let t = (s || "").trim().toLowerCase().replace(/\s+/g, " ");
    while (/^(re|fwd?)\s*:\s*/.test(t)) t = t.replace(/^(re|fwd?)\s*:\s*/, "");
    return t;
  }

  async function refreshTracked() {
    if (!cfg.baseUrl) return;
    try {
      const list = (await browser.runtime.sendMessage({ type: "cachedList" })) || [];
      trackedBySubject = new Map();
      for (const e of list) {
        // The list is newest first, so the first match per subject is the latest send.
        const k = normSubject(e.subject);
        if (!trackedBySubject.has(k)) trackedBySubject.set(k, []);
        trackedBySubject.get(k).push(e);
      }
      paintRows();
      detectRepliesInRows();
      detectRepliesInThread();
    } catch (err) {
      console.warn("ReadSignal list failed:", err.message);
    }
  }

  // Short status chips for list rows; the full detail is in the hover title.
  function chipFor(e) {
    const level = e.engagement?.level || (e.opens > 0 ? "opened" : "not-opened");
    switch (level) {
      case "replied":
        return { level, text: "↩ Replied" };
      case "engaged":
        return { level, text: "★ Clicked" };
      case "re-opened":
      case "opened":
        return { level, text: e.opens > 1 ? `✓✓ Read ${e.opens}×` : "✓✓ Read" };
      default:
        return { level: "not-opened", text: "✓ Sent" };
    }
  }

  // Every list view (Sent, Inbox, All mail, labels, search) gets a chip on rows that match a
  // tracked email; in Inbox that's usually a thread the recipient replied to.
  function paintRows() {
    if (!trackedBySubject) return;
    document.querySelectorAll("tr.zA").forEach((row) => {
      const subjEl = row.querySelector("span.bog");
      if (!subjEl) return;
      const candidates = trackedBySubject.get(normSubject(subjEl.textContent)) || [];
      const rowEmails = new Set([...row.querySelectorAll("[email]")].map((x) => x.getAttribute("email").toLowerCase()));
      const match = candidates.find((e) => rowEmails.size === 0 || e.recipients.some((r) => rowEmails.has(r)));

      let chip = row.querySelector(".rs-chip");
      if (!match) {
        chip?.remove();
        return;
      }
      if (!chip) {
        chip = document.createElement("span");
        subjEl.parentNode.insertBefore(chip, subjEl);
      }
      const { level, text } = chipFor(match);
      const cls = `rs-chip rs-chip-${level}`;
      // Write only on change: this runs from a MutationObserver and must not retrigger itself.
      if (chip.className !== cls) chip.className = cls;
      if (chip.textContent !== text) chip.textContent = text;
      const title = statusText(match);
      if (chip.title !== title) chip.title = title;
    });
  }

  // ---------- Reply detection ----------

  // Gmail shows no message ids, so a reply is matched by subject, a sender who was a recipient,
  // and a message date after the tracked send. Dates come from Gmail's hover titles, so English
  // and day-first formats are parsed here; other locales fall back to Date.parse.
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const REPLY_SLACK_MS = 60_000; // Gmail dates are minute-precision

  function parseGmailDate(raw) {
    if (!raw) return null;
    const s = raw.replace(/[\u202f\u00a0]/g, " ");
    let m = s.match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4}),?\s+(?:at\s+)?(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/);
    let mon, day, year, h, min, ap;
    if (m) [, mon, day, year, h, min, ap] = m;
    else if ((m = s.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4}),?\s+(?:at\s+)?(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/))) {
      [, day, mon, year, h, min, ap] = m;
    } else {
      const t = Date.parse(s);
      return Number.isFinite(t) ? t : null;
    }
    const month = MONTHS[mon.toLowerCase()];
    if (month === undefined) return null;
    let hour = Number(h);
    if (ap) hour = (hour % 12) + (/p/i.test(ap) ? 12 : 0);
    return new Date(Number(year), month, Number(day), hour, Number(min)).getTime();
  }

  const reportedReplies = new Set();

  function reportReply(e, from, ts) {
    if (e.replied_at || reportedReplies.has(e.id)) return;
    reportedReplies.add(e.id);
    browser.runtime.sendMessage({ type: "reply", id: e.id, from, ts }).catch(() => reportedReplies.delete(e.id));
  }

  // Newest-first candidates: the reply belongs to the latest tracked send before it.
  function matchReply(candidates, from, ts) {
    return candidates.find((c) => c.recipients.includes(from) && ts > c.created_at + REPLY_SLACK_MS);
  }

  // Inbox rows: only unread ones, because your own messages never make a thread unread.
  function detectRepliesInRows() {
    if (!trackedBySubject || /^#sent\b/.test(location.hash)) return;
    const me = ownAddress();
    document.querySelectorAll("tr.zA.zE").forEach((row) => {
      const subjEl = row.querySelector("span.bog");
      const candidates = subjEl && trackedBySubject.get(normSubject(subjEl.textContent));
      if (!candidates) return;
      const ts = parseGmailDate(row.querySelector("td.xW [title], .xW [title]")?.getAttribute("title"));
      if (!ts) return;
      for (const el of row.querySelectorAll("[email]")) {
        const from = el.getAttribute("email").toLowerCase();
        if (from === me) continue;
        const e = matchReply(candidates, from, ts);
        if (e) {
          reportReply(e, from, ts);
          break;
        }
      }
    });
  }

  // Open thread: each message header has the sender's address and a dated title.
  function detectRepliesInThread() {
    const heading = document.querySelector("h2.hP");
    const candidates = heading && trackedBySubject?.get(normSubject(heading.textContent));
    if (!candidates) return;
    const me = ownAddress();
    document.querySelectorAll("span.gD[email]").forEach((span) => {
      const from = span.getAttribute("email").toLowerCase();
      if (from === me) return;
      const header = span.closest('[role="listitem"], .adn, .kv, .gs') || span.parentElement;
      const ts = parseGmailDate(header?.querySelector(".g3[title]")?.getAttribute("title"));
      const e = ts && matchReply(candidates, from, ts);
      if (e) reportReply(e, from, ts);
    });
  }

  // ---------- Recipient insights card ----------

  function median(values) {
    if (!values.length) return null;
    const a = [...values].sort((x, y) => x - y);
    const k = Math.floor(a.length / 2);
    return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2;
  }

  function duration(ms) {
    const mins = Math.max(1, Math.round(ms / 60_000));
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    if (h < 48) return mins % 60 ? `${h}h ${mins % 60}m` : `${h}h`;
    return `${Math.round(h / 24)} days`;
  }

  function hourLabel(h) {
    return new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric" });
  }

  function summarizeRecipient(history) {
    const solo = history.filter((h) => h.solo);
    const set = solo.length ? solo : history;
    const opened = set.filter((h) => h.first_open);
    const replied = set.filter((h) => h.replied_at);
    const hours = new Map();
    for (const h of opened) {
      const hr = new Date(h.first_open).getHours();
      hours.set(hr, (hours.get(hr) || 0) + 1);
    }
    // A "usual hour" needs at least two opens in it, or it's just one data point.
    let bestHour = null;
    let bestN = 1;
    for (const [hr, n] of hours) if (n > bestN) [bestHour, bestN] = [hr, n];
    return {
      total: history.length,
      sent: set.length,
      group: !solo.length && history.length > 0,
      opened: opened.length,
      replied: replied.length,
      toOpen: median(opened.map((h) => h.first_open - h.created_at)),
      toReply: median(replied.map((h) => h.replied_at - h.created_at)),
      bestHour,
    };
  }

  function cardLines(sum) {
    if (!sum.total) return ["No tracked emails to this address yet."];
    const kind = sum.group ? "group emails" : `email${sum.sent > 1 ? "s" : ""}`;
    const lines = [`Read ${sum.opened} of ${sum.sent} ${kind} (${Math.round((100 * sum.opened) / sum.sent)}%)`];
    if (sum.toOpen != null) lines.push(`Usually reads within ${duration(sum.toOpen)}`);
    lines.push(sum.replied ? `Replied to ${sum.replied}, typically in ${duration(sum.toReply)}` : "No replies yet");
    if (sum.bestHour != null) lines.push(`Most often reads around ${hourLabel(sum.bestHour)}`);
    if (sum.group) lines.push("Only group emails so far, so reads may be someone else's.");
    return lines;
  }

  let card = null;
  let cardShowTimer = 0;
  let cardHideTimer = 0;

  function hideCard() {
    clearTimeout(cardShowTimer);
    cardHideTimer = setTimeout(() => card?.remove(), 150);
  }

  async function showCard(chip, addr) {
    clearTimeout(cardHideTimer);
    let stats;
    try {
      stats = await browser.runtime.sendMessage({ type: "recipientStats", emails: [addr] });
    } catch {
      return; // not configured or offline: no card is better than an error over Gmail's UI
    }
    if (!chip.isConnected) return;
    card?.remove();
    card = document.createElement("div");
    card.className = "rs-card";
    card.setAttribute("role", "tooltip");
    const title = document.createElement("div");
    title.className = "rs-card-title";
    title.textContent = `ReadSignal · ${addr}`;
    card.append(title);
    for (const line of cardLines(summarizeRecipient(stats[addr] || []))) {
      const p = document.createElement("div");
      p.textContent = line;
      card.append(p);
    }
    card.addEventListener("mouseenter", () => clearTimeout(cardHideTimer));
    card.addEventListener("mouseleave", hideCard);
    document.body.append(card);
    // Above the chip, so it doesn't sit on top of Gmail's own contact hovercard below it.
    const r = chip.getBoundingClientRect();
    const top = r.top - card.offsetHeight - 8;
    card.style.top = `${Math.max(8, top < 8 ? r.bottom + 8 : top)}px`;
    card.style.left = `${Math.max(8, Math.min(r.left, innerWidth - card.offsetWidth - 8))}px`;
  }

  const CHIP_SELECTOR = '[email], [data-hovercard-id*="@"]';

  document.addEventListener(
    "mouseover",
    (e) => {
      const chip = e.target.closest?.(CHIP_SELECTOR);
      if (!chip || chip.closest(BODY_SELECTOR) || !composeRootOf(chip)) return;
      const addr = (chip.getAttribute("email") || chip.getAttribute("data-hovercard-id")).toLowerCase();
      if (addr === ownAddress()) return;
      clearTimeout(cardShowTimer);
      clearTimeout(cardHideTimer);
      cardShowTimer = setTimeout(() => showCard(chip, addr), 350);
    },
    true,
  );
  document.addEventListener(
    "mouseout",
    (e) => {
      if (e.target.closest?.(CHIP_SELECTOR)) hideCard();
    },
    true,
  );

  // ---------- Keyboard shortcut ----------

  let lastComposeRoot = null;
  document.addEventListener(
    "focusin",
    (e) => {
      const root = composeRootOf(e.target);
      if (root) lastComposeRoot = root;
    },
    true,
  );

  function toast(text) {
    const t = document.createElement("div");
    t.className = "rs-toast";
    t.setAttribute("role", "status");
    t.textContent = text;
    document.body.append(t);
    setTimeout(() => t.remove(), 2200);
  }

  browser.runtime.onMessage?.addListener((msg) => {
    if (msg?.type !== "toggleTracking") return;
    const root = lastComposeRoot?.isConnected
      ? lastComposeRoot
      : composeRootOf(document.querySelector(SEND_SELECTOR) || document.body);
    const btn = root?.querySelector(".rs-toggle");
    if (!btn) {
      toast("ReadSignal: open a compose window first");
      return;
    }
    btn.click();
    toast(trackingEnabled(root) ? "ReadSignal: tracking this email" : "ReadSignal: not tracking this email");
  });

  // Watch for new compose windows and list re-renders.
  ready.then(() => {
    let pending = false;
    const scan = () => {
      pending = false;
      document.querySelectorAll(SEND_SELECTOR).forEach(addToggle);
      paintRows();
      detectRepliesInRows();
      detectRepliesInThread();
    };
    new MutationObserver(() => {
      if (!pending) {
        pending = true;
        setTimeout(scan, 200);
      }
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });
    scan();

    refreshTracked();
    setInterval(refreshTracked, 60_000);
    window.addEventListener("hashchange", refreshTracked);
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    for (const [k, v] of Object.entries(changes)) if (k in cfg) cfg[k] = v.newValue;
  });
})();
