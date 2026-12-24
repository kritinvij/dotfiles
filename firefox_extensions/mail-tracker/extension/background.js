// ReadSignal background: talks to the Worker, polls for new opens/clicks, and fires notifications.

const DEFAULTS = {
  baseUrl: "",
  token: "",
  trackByDefault: true,
  trackLinks: true,
  blockTrackers: true,
  notify: false,
  remindAfterHours: 48,
  honeypot: false,
  utmEnabled: false,
  utmDomains: "",
  utmSource: "email",
  utmMedium: "email",
  followUpDays: 3,
};

const POLL_MINUTES = 1;
const SETTLE_MS = 15_000;

async function settings() {
  return { ...DEFAULTS, ...(await browser.storage.sync.get(Object.keys(DEFAULTS))) };
}

async function api(path, init = {}) {
  const s = await settings();
  if (!s.baseUrl || !s.token) throw new Error("ReadSignal is not configured. Open the extension options.");
  const res = await fetch(s.baseUrl.replace(/\/+$/, "") + path, {
    ...init,
    headers: { Authorization: `Bearer ${s.token}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`API ${path} failed: ${res.status}`);
  return res.json();
}

async function listEmails() {
  const emails = await api("/api/emails?limit=200");
  await browser.storage.local.set({ emailCache: emails, emailCacheAt: Date.now() });
  return emails;
}

async function poll() {
  const s = await settings();
  if (!s.baseUrl || !s.token) return;

  const { lastEventId } = await browser.storage.local.get("lastEventId");
  const data = await api(`/api/events?since_id=${lastEventId ?? 0}`);

  // First run: start from the current tip so installing doesn't replay the whole history.
  if (lastEventId === undefined) {
    await browser.storage.local.set({ lastEventId: data.max_id });
    return;
  }

  // Hold back the newest few seconds: burst and honeypot checks can flag a click as a bot
  // just after it lands, and the alert should wait for that verdict.
  const settled = [];
  for (const ev of data.events) {
    if (Date.now() - ev.ts < SETTLE_MS) break;
    settled.push(ev);
  }

  if (s.notify) {
    const { lastOpenNotified = {} } = await browser.storage.local.get("lastOpenNotified");
    for (const ev of settled) {
      if (ev.bot) continue; // scanner and prefetch hits aren't news
      // Gmail's proxy can fetch one view several times; one alert per email per 10 minutes.
      if (ev.type === "open") {
        if (ev.ts - (lastOpenNotified[ev.email_id] || 0) < 10 * 60_000) continue;
        lastOpenNotified[ev.email_id] = ev.ts;
      }
      await browser.notifications.create(`rs|${ev.email_id}|ev${ev.id}`, {
        type: "basic",
        iconUrl: browser.runtime.getURL("icons/icon.svg"),
        title: ev.type === "open" ? "Email opened" : "Link clicked",
        message: ev.subject || "(no subject)",
      });
    }
    const keep = Object.entries(lastOpenNotified).sort((x, y) => y[1] - x[1]).slice(0, 500);
    await browser.storage.local.set({ lastOpenNotified: Object.fromEntries(keep) });
  }
  const newest = settled.length ? settled[settled.length - 1].id : lastEventId;
  await browser.storage.local.set({ lastEventId: newest });

  await remindUnopened(s);
  await remindNoReply(s);
}

// Follow-up nudges: no reply N days after sending. Per-email overrides (0 = off) live in storage.local.
async function remindNoReply(s) {
  if (!s.notify) return;
  const { emailCache = [], followUps = {}, followedUp = [] } = await browser.storage.local.get([
    "emailCache",
    "followUps",
    "followedUp",
  ]);
  const done = new Set(followedUp);
  const now = Date.now();
  for (const e of emailCache) {
    const days = e.id in followUps ? followUps[e.id] : s.followUpDays;
    if (!days || e.replied_at || done.has(e.id)) continue;
    const due = e.created_at + days * 86400_000;
    // A 3-day window after the due time, so a long-closed browser doesn't dump old nudges at once.
    if (now < due || now > due + 3 * 86400_000) continue;
    done.add(e.id);
    await browser.notifications.create(`rs|${e.id}|followup`, {
      type: "basic",
      iconUrl: browser.runtime.getURL("icons/icon.svg"),
      title: `No reply after ${days} day${days > 1 ? "s" : ""}`,
      message: `${e.subject || "(no subject)"}. Click to open the thread.`,
    });
  }
  await browser.storage.local.set({ followedUp: [...done].slice(-1000) });
}

// Recipient history changes slowly; a 5-minute cache keeps hover cards instant.
const recipientCache = new Map();
const RECIPIENT_TTL_MS = 5 * 60_000;

async function recipientStats(addrs) {
  const now = Date.now();
  const want = [...new Set(addrs.map((a) => String(a).toLowerCase()))].slice(0, 20);
  const missing = want.filter((a) => !(recipientCache.get(a)?.at > now - RECIPIENT_TTL_MS));
  if (missing.length) {
    const data = await api(`/api/recipients?emails=${encodeURIComponent(missing.join(","))}`);
    for (const a of missing) recipientCache.set(a, { at: now, history: data[a] || [] });
  }
  return Object.fromEntries(want.map((a) => [a, recipientCache.get(a).history]));
}

async function remindUnopened(s) {
  if (!s.notify || !s.remindAfterHours) return;
  const emails = await listEmails();
  const cutoff = Date.now() - s.remindAfterHours * 3600_000;
  const { reminded = [] } = await browser.storage.local.get("reminded");
  const remindedSet = new Set(reminded);

  for (const e of emails) {
    // Only remind inside a one-day window past the cutoff, so old mail doesn't trigger a burst of alerts.
    if (e.opens === 0 && e.created_at < cutoff && e.created_at > cutoff - 86400_000 && !remindedSet.has(e.id)) {
      remindedSet.add(e.id);
      await browser.notifications.create(`rs|${e.id}|remind`, {
        type: "basic",
        iconUrl: browser.runtime.getURL("icons/icon.svg"),
        title: `Not opened after ${s.remindAfterHours}h`,
        message: e.subject || "(no subject)",
      });
    }
  }
  // Keep the list bounded; ids older than the window can't be reminded again anyway.
  await browser.storage.local.set({ reminded: [...remindedSet].slice(-1000) });
}

// Gmail URLs carry no email id, so the content script records where each tracked email lives:
// the account path at send time and the thread hash once the sender views it.
async function rememberLocation(id, patch) {
  const { locations = {} } = await browser.storage.local.get("locations");
  locations[id] = { ...locations[id], ...patch };
  const ids = Object.keys(locations);
  for (const old of ids.slice(0, Math.max(0, ids.length - 1000))) delete locations[old];
  await browser.storage.local.set({ locations });
}

function gmailUrlFor(id, subject, loc = {}) {
  const account = /^\/mail\/u\/\d+\/$/.test(loc.account || "") ? loc.account : "/mail/u/0/";
  if (loc.thread) return `https://mail.google.com${account}${loc.thread}`;
  // Fallback: a Sent search for the exact subject usually lands on the right thread.
  const q = subject ? `in:sent subject:"${subject.replace(/"/g, "")}"` : "in:sent";
  return `https://mail.google.com${account}#search/${encodeURIComponent(q)}`;
}

async function openEmail(id) {
  const { emailCache = [], locations = {} } = await browser.storage.local.get(["emailCache", "locations"]);
  const subject = emailCache.find((e) => e.id === id)?.subject || "";
  const url = gmailUrlFor(id, subject, locations[id]);
  // Reuse an open Gmail tab so a click doesn't pile up new tabs.
  const [tab] = await browser.tabs.query({ url: "https://mail.google.com/*" });
  if (tab) {
    await browser.tabs.update(tab.id, { url, active: true });
    await browser.windows.update(tab.windowId, { focused: true });
  } else {
    await browser.tabs.create({ url });
  }
}

browser.notifications.onClicked.addListener((notificationId) => {
  const [prefix, id] = notificationId.split("|");
  if (prefix === "rs" && id) openEmail(id).catch((err) => console.warn("ReadSignal open:", err.message));
  browser.notifications.clear(notificationId);
});

browser.runtime.onMessage.addListener(async (msg) => {
  switch (msg?.type) {
    case "getSettings": {
      // The Gmail content script never needs the API token, so it isn't handed out.
      const { token, ...rest } = await settings();
      return rest;
    }
    case "register":
      return api("/api/emails", { method: "POST", body: JSON.stringify(msg.email) });
    case "list":
      return listEmails();
    case "cachedList": {
      // Every open Gmail tab asks each minute; the poll already refreshes this cache, so reuse it.
      const { emailCache, emailCacheAt = 0 } = await browser.storage.local.get(["emailCache", "emailCacheAt"]);
      return emailCache && Date.now() - emailCacheAt < 60_000 ? emailCache : listEmails();
    }
    case "detail":
      return api(`/api/emails/${encodeURIComponent(msg.id)}`);
    case "selfView":
      return api(`/api/emails/${encodeURIComponent(msg.id)}/self-view`, { method: "POST" });
    case "reply": {
      const res = await api(`/api/emails/${encodeURIComponent(msg.id)}/reply`, {
        method: "POST",
        body: JSON.stringify({ ts: msg.ts, from: msg.from }),
      });
      // Refresh so the popup, ticks, and follow-up check see the reply right away.
      if (res.updated) {
        recipientCache.clear();
        await listEmails();
      }
      return res;
    }
    case "recipientStats":
      return recipientStats(msg.emails || []);
    case "setFollowUp": {
      const { followUps = {} } = await browser.storage.local.get("followUps");
      if (msg.days == null) delete followUps[msg.id];
      else followUps[msg.id] = Math.max(0, Number(msg.days) || 0);
      await browser.storage.local.set({ followUps });
      return followUps[msg.id] ?? null;
    }
    case "getFollowUps": {
      const { followUps = {} } = await browser.storage.local.get("followUps");
      return { followUps, defaultDays: (await settings()).followUpDays };
    }
    case "rememberLocation":
      return rememberLocation(msg.id, msg.patch);
    case "openEmail":
      return openEmail(msg.id);
    case "untrack":
      return api(`/api/emails/${encodeURIComponent(msg.id)}`, { method: "DELETE" });
    default:
      return undefined;
  }
});

// Keyboard shortcut: forward to the active Gmail tab, which toggles tracking on the focused compose.
browser.commands?.onCommand.addListener(async (command) => {
  if (command !== "toggle-tracking") return;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.url?.startsWith("https://mail.google.com/")) {
    browser.tabs.sendMessage(tab.id, { type: "toggleTracking" }).catch(() => {});
  }
});

// Firefox suspends idle background pages and reruns this file on every wake-up (each Gmail tab
// message wakes it). Re-creating the alarm each time reset its countdown so it never fired;
// create it only when it's missing.
browser.alarms.get("poll").then((existing) => {
  if (!existing) browser.alarms.create("poll", { periodInMinutes: POLL_MINUTES });
});
browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "poll") poll().catch((err) => console.warn("ReadSignal poll:", err.message));
});

browser.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") browser.runtime.openOptionsPage();
});
