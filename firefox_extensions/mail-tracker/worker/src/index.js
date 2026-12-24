// ReadSignal backend: open pixel, tracked-link redirects, bot filtering, reply records, and an authed API.

const PIXEL = Uint8Array.from(
  atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
  (c) => c.charCodeAt(0),
);

// The sender's own compose window can load the pixel at send time; Gmail's undo-send delay
// means a real recipient can't open it this fast, so opens inside this window are ignored.
const DEFAULT_SELF_OPEN_GRACE_MS = 20_000;
// Security scanners follow links seconds after delivery; people rarely open and click this fast.
const DEFAULT_CLICK_TOO_FAST_MS = 30_000;
// Scanners click every link at once. Two different links inside this window flag the whole burst.
const CLICK_BURST_MS = 3_000;
// Gmail's proxy can fetch one view 2 to 3 times, so opens closer than this count as one session.
const OPEN_SESSION_GAP_MS = 10 * 60_000;
// Blanking the pixel in the sender's page doesn't stop Gmail's proxy from fetching it: the fetch
// lands 0.2 to 0.5 s after the extension reports the view. Opens this close to a report are the sender's.
const SELF_VIEW_BEFORE_MS = 5_000;
const SELF_VIEW_AFTER_MS = 15_000;
// The events table only allows 'open' and 'click', so a sender view is stored as a flagged open
// with this device value. It is a marker, never shown or counted.
const SELF_MARKER = "sender";

const ID_RE = /^[a-z0-9]{12,32}$/;
const MAX_LINKS = 200;

const BOT_UA =
  /bot|crawl|spider|slurp|preview|scan|curl|wget|python|go-http|java\/|okhttp|headless|phantom|barracuda|proofpoint|mimecast|safelinks|symantec|forcepoint/i;
// Clicks from cloud networks are usually link scanners. Not applied to opens: Gmail and Outlook
// fetch images from Google and Microsoft networks on behalf of real readers.
const DATACENTER_NET = /amazon|aws|azure|microsoft|google cloud|digitalocean|ovh|hetzner|linode|akamai|oracle|alibaba|tencent/i;
// Apple Mail Privacy Protection prefetches every image at delivery, read or not.
const APPLE_NET = /apple/i;

let testMode = false;

export default {
  async fetch(request, env) {
    testMode = env.TEST_MODE === "1";
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));

    try {
      let m;
      if ((request.method === "GET" || request.method === "HEAD") && (m = path.match(/^\/mtpx\/([a-z0-9]+)\.gif$/))) {
        return await handleOpen(env, m[1], request);
      }
      if ((request.method === "GET" || request.method === "HEAD") && (m = path.match(/^\/mtc\/([a-z0-9]+)\/(\d+|h)$/))) {
        return await handleClick(env, m[1], m[2], request);
      }
      if (path.startsWith("/api/")) {
        if (!(await authorized(request, env))) return cors(json({ error: "unauthorized" }, 401));
        return cors(await handleApi(env, request, url));
      }
      return new Response("Not found", { status: 404 });
    } catch (err) {
      console.error(err);
      return cors(json({ error: "internal" }, 500));
    }
  },
};

// ---------- Tracking endpoints ----------

async function handleOpen(env, id, request) {
  if (ID_RE.test(id)) {
    const email = await env.DB.prepare("SELECT created_at FROM emails WHERE id = ?").bind(id).first();
    const now = Date.now();
    const grace = Number(env.SELF_OPEN_GRACE_MS ?? DEFAULT_SELF_OPEN_GRACE_MS);
    if (email && now - email.created_at > grace) {
      let c = classifyOpen(request);
      if (!c.bot) {
        const mine = await env.DB.prepare(
          "SELECT 1 FROM events WHERE email_id = ? AND device = ? AND ts >= ? LIMIT 1",
        )
          .bind(id, SELF_MARKER, now - Number(env.SELF_VIEW_AFTER_MS ?? SELF_VIEW_AFTER_MS))
          .first();
        if (mine) c = { bot: 1, reason: "self-view" };
      }
      await env.DB.prepare(
        "INSERT INTO events (email_id, type, device, ts, bot, reason, net) VALUES (?, 'open', ?, ?, ?, ?, ?)",
      )
        .bind(id, deviceOf(request), now, c.bot, c.reason, netOf(request))
        .run();
    }
  }
  // Always return the image so a bad id never shows a broken-image icon to the recipient.
  return new Response(request.method === "HEAD" ? null : PIXEL, {
    headers: {
      "Content-Type": "image/gif",
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      Pragma: "no-cache",
      Expires: "0",
    },
  });
}

async function handleClick(env, id, idxRaw, request) {
  if (!ID_RE.test(id)) return new Response("Not found", { status: 404 });
  const email = await env.DB.prepare("SELECT links, created_at FROM emails WHERE id = ?").bind(id).first();
  if (!email) return new Response("Not found", { status: 404 });
  const now = Date.now();

  // Honeypot: an invisible link no person can see. Anything that follows it is a scanner,
  // and so is every click on this email within the surrounding burst.
  if (idxRaw === "h") {
    await env.DB.prepare(
      "INSERT INTO events (email_id, type, link_idx, device, ts, bot, reason, net) VALUES (?, 'click', -1, ?, ?, 1, 'honeypot', ?)",
    )
      .bind(id, deviceOf(request), now, netOf(request))
      .run();
    await env.DB.prepare(
      "UPDATE events SET bot = 1, reason = COALESCE(reason, 'honeypot-burst') WHERE email_id = ? AND ts BETWEEN ? AND ?",
    )
      .bind(id, now - 10_000, now + 10_000)
      .run();
    return new Response(null, { status: 204 });
  }

  // Targets come only from the stored list, so this endpoint can't be abused as an open redirect.
  const idx = Number(idxRaw);
  const target = JSON.parse(email.links)[idx];
  if (!target) return new Response("Not found", { status: 404 });

  const recent = await env.DB.prepare(
    "SELECT id, link_idx FROM events WHERE email_id = ? AND type = 'click' AND ts >= ?",
  )
    .bind(id, now - CLICK_BURST_MS)
    .all();
  const burst = recent.results.some((r) => r.link_idx !== idx);
  const c = classifyClick(request, email, now, burst, env);

  await env.DB.prepare(
    "INSERT INTO events (email_id, type, link_idx, device, ts, bot, reason, net) VALUES (?, 'click', ?, ?, ?, ?, ?, ?)",
  )
    .bind(id, idx, deviceOf(request), now, c.bot, c.reason, netOf(request))
    .run();
  if (burst) {
    await env.DB.prepare(
      "UPDATE events SET bot = 1, reason = COALESCE(reason, 'burst') WHERE email_id = ? AND type = 'click' AND ts >= ?",
    )
      .bind(id, now - CLICK_BURST_MS)
      .run();
  }
  return Response.redirect(target, 302);
}

function classifyOpen(request) {
  const ua = request.headers.get("User-Agent") || "";
  if (request.method === "HEAD") return { bot: 1, reason: "head-request" };
  if (BOT_UA.test(ua) && !/GoogleImageProxy/i.test(ua)) return { bot: 1, reason: "scanner-ua" };
  if (APPLE_NET.test(netOf(request) || "")) return { bot: 1, reason: "apple-mpp" };
  return { bot: 0, reason: null };
}

function classifyClick(request, email, now, burst, env) {
  const ua = request.headers.get("User-Agent") || "";
  const tooFast = Number(env.CLICK_TOO_FAST_MS ?? DEFAULT_CLICK_TOO_FAST_MS);
  if (request.method === "HEAD") return { bot: 1, reason: "head-request" };
  if (BOT_UA.test(ua)) return { bot: 1, reason: "scanner-ua" };
  if (burst) return { bot: 1, reason: "burst" };
  if (now - email.created_at < tooFast) return { bot: 1, reason: "too-fast" };
  if (DATACENTER_NET.test(netOf(request) || "")) return { bot: 1, reason: "datacenter" };
  return { bot: 0, reason: null };
}

// ---------- Engagement ----------

function openSessions(timestamps) {
  let count = 0;
  let prev = -Infinity;
  for (const ts of [...timestamps].sort((a, b) => a - b)) {
    if (ts - prev > OPEN_SESSION_GAP_MS) count++;
    prev = ts;
  }
  return count;
}

function summarize(email, events) {
  events = events.filter((e) => e.device !== SELF_MARKER);
  const own = events.filter((e) => e.reason === "self-view").length;
  const human = events.filter((e) => !e.bot);
  const openTs = human.filter((e) => e.type === "open").map((e) => e.ts);
  const opens = openSessions(openTs);
  const clicks = human.filter((e) => e.type === "click").length;

  // Ladder from weakest to strongest signal. Opens alone are the weakest because proxies and prefetch fake them;
  // a reply is the strongest because no bot sends one.
  let level = "not-opened";
  if (opens === 1) level = "opened";
  if (opens >= 2) level = "re-opened";
  if (clicks > 0) level = "engaged";
  if (email.replied_at) level = "replied";
  const score = { "not-opened": 0, opened: 25, "re-opened": 50, engaged: 75, replied: 100 }[level];

  return {
    opens,
    raw_opens: openTs.length,
    clicks,
    bot_events: events.length - human.length - own,
    self_views: own,
    first_open: openTs.length ? Math.min(...openTs) : null,
    last_open: openTs.length ? Math.max(...openTs) : null,
    engagement: { level, score },
    replied_at: email.replied_at ?? null,
    replied_from: email.replied_from ?? null,
  };
}

// ---------- API ----------

async function handleApi(env, request, url) {
  const path = url.pathname;
  let m;

  if (request.method === "POST" && path === "/api/emails") {
    const body = await request.json();
    const id = String(body.id || "");
    if (!ID_RE.test(id)) return json({ error: "bad id" }, 400);
    const links = (Array.isArray(body.links) ? body.links : []).slice(0, MAX_LINKS).map(String);
    if (!links.every(isHttpUrl)) return json({ error: "links must be http(s)" }, 400);
    const recipients = (Array.isArray(body.recipients) ? body.recipients : []).slice(0, 100).map(String);
    const subject = String(body.subject || "").slice(0, 500);
    // Upsert: the extension re-registers if the user adds links after the first send attempt.
    // created_at is kept from the first insert so the self-open grace window doesn't move.
    await env.DB.prepare(
      `INSERT INTO emails (id, subject, recipients, links, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET subject = excluded.subject, recipients = excluded.recipients, links = excluded.links`,
    )
      .bind(id, subject, JSON.stringify(recipients), JSON.stringify(links), Date.now())
      .run();
    return json({ ok: true });
  }

  if (request.method === "GET" && path === "/api/emails") {
    const limit = clampInt(url.searchParams.get("limit"), 1, 500, 100);
    const { results: emails } = await env.DB.prepare(
      `SELECT id, subject, recipients, created_at, replied_at, replied_from
         FROM emails ORDER BY created_at DESC LIMIT ?`,
    )
      .bind(limit)
      .all();
    const recent = `SELECT id FROM emails ORDER BY created_at DESC LIMIT ?`;
    const { results: events } = await env.DB.prepare(
      `SELECT email_id, type, ts, bot, device, reason FROM events WHERE email_id IN (${recent})`,
    )
      .bind(limit)
      .all();
    const evBy = events.reduce((m, r) => m.set(r.email_id, [...(m.get(r.email_id) || []), r]), new Map());
    return json(
      emails.map((e) => ({
        id: e.id,
        subject: e.subject,
        recipients: JSON.parse(e.recipients),
        created_at: e.created_at,
        ...summarize(e, evBy.get(e.id) || []),
      })),
    );
  }

  if (request.method === "GET" && (m = path.match(/^\/api\/emails\/([a-z0-9]+)$/))) {
    const email = await env.DB.prepare("SELECT * FROM emails WHERE id = ?").bind(m[1]).first();
    if (!email) return json({ error: "not found" }, 404);
    const { results: events } = await env.DB.prepare(
      "SELECT type, link_idx, device, ts, bot, reason, net FROM events WHERE email_id = ? AND COALESCE(device, '') <> ? ORDER BY ts",
    )
      .bind(m[1], SELF_MARKER)
      .all();
    return json({
      id: email.id,
      subject: email.subject,
      recipients: JSON.parse(email.recipients),
      links: JSON.parse(email.links),
      created_at: email.created_at,
      events,
      ...summarize(email, events),
    });
  }

  // The content script reports a reply it saw in Gmail. Keep the earliest one.
  if (request.method === "POST" && (m = path.match(/^\/api\/emails\/([a-z0-9]+)\/reply$/))) {
    const body = await request.json();
    const ts = Math.round(Number(body.ts));
    if (!Number.isFinite(ts) || ts <= 0) return json({ error: "bad ts" }, 400);
    const from = String(body.from || "").toLowerCase().slice(0, 320);
    const res = await env.DB.prepare(
      `UPDATE emails SET replied_at = ?, replied_from = ?
        WHERE id = ? AND ? >= created_at AND (replied_at IS NULL OR replied_at > ?)`,
    )
      .bind(ts, from, m[1], ts, ts)
      .run();
    return json({ ok: true, updated: res.meta.changes });
  }

  // The sender's Gmail is showing this email. Opens just before or after are the sender's own.
  if (request.method === "POST" && (m = path.match(/^\/api\/emails\/([a-z0-9]+)\/self-view$/))) {
    const now = Date.now();
    const res = await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO events (email_id, type, device, ts, bot, reason) SELECT id, 'open', ?, ?, 1, 'self-marker' FROM emails WHERE id = ?",
      ).bind(SELF_MARKER, now, m[1]),
      env.DB.prepare(
        "UPDATE events SET bot = 1, reason = 'self-view' WHERE email_id = ? AND type = 'open' AND bot = 0 AND ts >= ?",
      ).bind(m[1], now - Number(env.SELF_VIEW_BEFORE_MS ?? SELF_VIEW_BEFORE_MS)),
    ]);
    return json({ ok: true, reclassified: res[1].meta.changes });
  }

  // History per recipient, for the compose insights card. Raw per-email facts; the extension
  // summarizes them in the sender's time zone.
  if (request.method === "GET" && path === "/api/recipients") {
    const addrs = (url.searchParams.get("emails") || "")
      .split(",")
      .map((a) => a.trim().toLowerCase())
      .filter((a) => a.includes("@"))
      .slice(0, 20);
    const out = {};
    for (const addr of addrs) {
      const pick = `SELECT e.id FROM emails e WHERE EXISTS (SELECT 1 FROM json_each(e.recipients) WHERE value = ?)
                     ORDER BY e.created_at DESC LIMIT 20`;
      const [{ results: emails }, { results: events }] = await env.DB.batch([
        env.DB.prepare(
          `SELECT id, created_at, replied_at, json_array_length(recipients) AS n FROM emails
            WHERE id IN (${pick}) ORDER BY created_at DESC`,
        ).bind(addr),
        env.DB.prepare(`SELECT email_id, type, ts FROM events WHERE bot = 0 AND email_id IN (${pick})`).bind(addr),
      ]);
      out[addr] = emails.map((e) => {
        const mine = events.filter((ev) => ev.email_id === e.id);
        const opens = mine.filter((ev) => ev.type === "open").map((ev) => ev.ts);
        return {
          created_at: e.created_at,
          first_open: opens.length ? Math.min(...opens) : null,
          clicks: mine.filter((ev) => ev.type === "click").length,
          replied_at: e.replied_at,
          // Opens on group emails can't be tied to one person, so the card weighs solo emails first.
          solo: e.n === 1,
        };
      });
    }
    return json(out);
  }

  if (request.method === "DELETE" && (m = path.match(/^\/api\/emails\/([a-z0-9]+)$/))) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM events WHERE email_id = ?").bind(m[1]),
      env.DB.prepare("DELETE FROM emails WHERE id = ?").bind(m[1]),
    ]);
    return json({ ok: true });
  }

  if (request.method === "GET" && path === "/api/events") {
    const sinceId = clampInt(url.searchParams.get("since_id"), 0, Number.MAX_SAFE_INTEGER, 0);
    const { results } = await env.DB.prepare(
      `SELECT ev.id, ev.email_id, ev.type, ev.link_idx, ev.device, ev.ts, ev.bot, ev.reason, e.subject
         FROM events ev JOIN emails e ON e.id = ev.email_id
        WHERE ev.id > ? AND COALESCE(ev.device, '') <> ? ORDER BY ev.id LIMIT 200`,
    )
      .bind(sinceId, SELF_MARKER)
      .all();
    const max = await env.DB.prepare("SELECT COALESCE(MAX(id), 0) AS max_id FROM events").first();
    return json({ events: results, max_id: max.max_id });
  }

  return json({ error: "not found" }, 404);
}

// ---------- Helpers ----------

async function authorized(request, env) {
  const header = request.headers.get("Authorization") || "";
  const given = new TextEncoder().encode(header.replace(/^Bearer\s+/i, ""));
  const expected = new TextEncoder().encode(env.API_TOKEN || "");
  if (!env.API_TOKEN || given.byteLength !== expected.byteLength) return false;
  return crypto.subtle.timingSafeEqual(given, expected);
}

// Gmail fetches images through its proxy, so most opens report "gmail-proxy", not the real device.
function deviceOf(request) {
  const ua = request.headers.get("User-Agent") || "";
  if (/GoogleImageProxy/i.test(ua)) return "gmail-proxy";
  if (/Mobi|Android|iPhone|iPad/i.test(ua)) return "mobile";
  return "desktop";
}

// The network owner (e.g. "Google LLC"), from Cloudflare. Tests fake it with an X-Test-Net header,
// honored only when the TEST_MODE var is "1", so production can't be spoofed.
function netOf(request) {
  if (testMode && request.headers.has("X-Test-Net")) return request.headers.get("X-Test-Net");
  return request.cf?.asOrganization || null;
}


function isHttpUrl(s) {
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function clampInt(v, min, max, dflt) {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

// The API is token-protected, so a wildcard origin is safe and avoids pinning the extension's moz-extension id.
function cors(res) {
  const h = new Headers(res.headers);
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  h.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  return new Response(res.body, { status: res.status, headers: h });
}
