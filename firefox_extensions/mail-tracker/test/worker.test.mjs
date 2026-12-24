// Worker API tests: runs `wrangler dev` against a throwaway local D1 database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORKER = join(ROOT, "worker");
const WRANGLER = join(ROOT, "node_modules", ".bin", "wrangler");
const PORT = 8800 + Math.floor(Math.random() * 100);
const B = `http://127.0.0.1:${PORT}`;
const TOKEN = "testtoken";
const GRACE = 300;
const TOO_FAST = 1500;
const AUTH = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };
const BROWSER_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15";

let proc;
let persist;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id = (n) => `test${String(n).padStart(8, "0")}`;

const api = async (path, init = {}) => {
  const res = await fetch(B + path, { ...init, headers: { ...AUTH, ...(init.headers || {}) } });
  return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? await res.json() : null };
};
const register = (email) => api("/api/emails", { method: "POST", body: JSON.stringify(email) });
const open = (eid, headers = {}) => fetch(`${B}/mtpx/${eid}.gif`, { headers: { "User-Agent": "GoogleImageProxy", ...headers } });
const click = (eid, idx, headers = {}, method = "GET") =>
  fetch(`${B}/mtc/${eid}/${idx}`, { method, redirect: "manual", headers: { "User-Agent": BROWSER_UA, ...headers } });
const detail = async (eid) => (await api(`/api/emails/${eid}`)).body;

before(async () => {
  persist = mkdtempSync(join(tmpdir(), "readsignal-d1-"));
  execFileSync(WRANGLER, ["d1", "execute", "readsignal", "--local", "--persist-to", persist, "--file", "schema.sql"], {
    cwd: WORKER,
    stdio: "ignore",
  });
  proc = spawn(
    WRANGLER,
    ["dev", "--local", "--port", String(PORT), "--persist-to", persist,
      "--var", `API_TOKEN:${TOKEN}`, "--var", `SELF_OPEN_GRACE_MS:${GRACE}`,
      "--var", `CLICK_TOO_FAST_MS:${TOO_FAST}`, "--var", "TEST_MODE:1", "--var", "SELF_VIEW_AFTER_MS:1000", "--var", "SELF_VIEW_BEFORE_MS:500"],
    { cwd: WORKER, stdio: "ignore" },
  );
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(B + "/");
      return;
    } catch {
      await sleep(500);
    }
  }
  throw new Error("wrangler dev did not start");
});

after(() => {
  proc?.kill();
  if (persist) rmSync(persist, { recursive: true, force: true });
});

test("API rejects a missing or wrong token", async () => {
  assert.equal((await fetch(`${B}/api/emails`)).status, 401);
  assert.equal((await fetch(`${B}/api/emails`, { headers: { Authorization: "Bearer nope" } })).status, 401);
});

test("register rejects non-http links and bad ids", async () => {
  assert.equal((await register({ id: id(1), links: ["javascript:alert(1)"] })).status, 400);
  assert.equal((await register({ id: "BAD!", links: [] })).status, 400);
});

test("opens: grace window, session merging, Apple prefetch, HEAD", async () => {
  await register({ id: id(2), subject: "Opens", recipients: ["a@example.com"], links: [] });
  await open(id(2)); // inside the grace window: the sender's own compose
  let d = await detail(id(2));
  assert.equal(d.raw_opens, 0, "open inside grace window is ignored");

  await sleep(GRACE + 100);
  await open(id(2));
  await open(id(2)); // proxy refetch of the same view
  await open(id(2), { "X-Test-Net": "Apple Inc." });
  await fetch(`${B}/mtpx/${id(2)}.gif`, { method: "HEAD" });
  d = await detail(id(2));
  assert.equal(d.raw_opens, 2, "two human proxy hits recorded");
  assert.equal(d.opens, 1, "hits within 10 minutes merge into one session");
  assert.equal(d.bot_events, 2, "Apple prefetch and HEAD are flagged");
  assert.deepEqual(d.events.filter((e) => e.bot).map((e) => e.reason).sort(), ["apple-mpp", "head-request"]);
  assert.equal(d.engagement.level, "opened");
});

test("pixel always returns a no-cache GIF, even for unknown ids", async () => {
  const res = await open("zzzzzzzzzzzzzz");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/gif");
  assert.match(res.headers.get("cache-control"), /no-store/);
});

test("clicks: too-fast, scanner UA, datacenter, then a human click", async () => {
  await register({ id: id(3), subject: "Clicks", recipients: ["b@example.com"], links: ["https://example.com/a"] });
  const fast = await click(id(3), 0);
  assert.equal(fast.status, 302);
  assert.equal(fast.headers.get("location"), "https://example.com/a");

  await sleep(TOO_FAST + 100);
  await click(id(3), 0, { "User-Agent": "Mozilla/5.0 (compatible; Barracuda Sentinel)" });
  await sleep(3100); // step out of the burst window between clicks
  await click(id(3), 0, { "X-Test-Net": "Amazon.com, Inc." });
  await sleep(3100);
  await click(id(3), 0);
  const d = await detail(id(3));
  assert.deepEqual(d.events.map((e) => e.reason), ["too-fast", "scanner-ua", "datacenter", null]);
  assert.equal(d.clicks, 1);
  assert.equal(d.engagement.level, "engaged");
});

test("click on an unknown link index is 404 (no open redirect)", async () => {
  await register({ id: id(4), links: ["https://example.com/"] });
  assert.equal((await click(id(4), 7)).status, 404);
  assert.equal((await click("nosuchemail0001", 0)).status, 404);
});

test("burst: two different links within 3 s are both flagged", async () => {
  await register({ id: id(5), recipients: ["c@example.com"], links: ["https://example.com/1", "https://example.com/2"] });
  await sleep(TOO_FAST + 100);
  await click(id(5), 0);
  await click(id(5), 1);
  const d = await detail(id(5));
  assert.equal(d.events.length, 2);
  assert.ok(d.events.every((e) => e.bot === 1), "both burst clicks flagged");
  assert.equal(d.clicks, 0);
});

test("honeypot click flags itself and nearby clicks", async () => {
  await register({ id: id(6), recipients: ["d@example.com"], links: ["https://example.com/x"] });
  await sleep(TOO_FAST + 100);
  await click(id(6), 0);
  const trap = await click(id(6), "h");
  assert.equal(trap.status, 204);
  const d = await detail(id(6));
  assert.equal(d.clicks, 0, "the earlier click is reclassified as a bot");
  assert.ok(d.events.some((e) => e.reason === "honeypot"));
});

test("list returns summaries; events feed carries bot flags", async () => {
  const list = (await api("/api/emails?limit=50")).body;
  const e3 = list.find((e) => e.id === id(3));
  assert.equal(e3.engagement.level, "engaged");
  assert.equal(e3.engagement.score, 75);
  assert.equal(e3.clicks, 1);
  assert.equal(e3.read, undefined, "no read-more stats any more");
  const feed = (await api("/api/events?since_id=0")).body;
  assert.ok(feed.max_id >= feed.events.length);
  assert.ok(feed.events.some((e) => e.bot === 1) && feed.events.some((e) => e.bot === 0));
});
test("delete removes the email and its events", async () => {
  await api(`/api/emails/${id(3)}`, { method: "DELETE" });
  assert.equal((await api(`/api/emails/${id(3)}`)).status, 404);
  const feed = (await api("/api/events?since_id=0")).body;
  assert.ok(!feed.events.some((e) => e.email_id === id(3)));
});

test("read-more routes are gone", async () => {
  await register({ id: id(12), recipients: ["j@example.com"], links: [], readMore: { html: "<p>x</p>", words: 1 } });
  assert.equal((await fetch(`${B}/r/${id(12)}`)).status, 404);
  assert.equal((await fetch(`${B}/r/${id(12)}/b`, { method: "POST", body: "{}" })).status, 404);
});

test("end marker pixel returns a GIF but records nothing", async () => {
  await register({ id: "endmarker0000000000a", recipients: ["k@example.com"], links: [] });
  await sleep(GRACE + 100);
  const res = await open("endmarker0000000000ae");
  assert.equal(res.headers.get("content-type"), "image/gif");
  assert.equal((await detail("endmarker0000000000a")).raw_opens, 0);
});
test("reply: recorded once, earliest wins, ignored if before the send", async () => {
  await register({ id: id(9), subject: "Reply me", recipients: ["g@example.com"], links: [] });
  const created = (await detail(id(9))).created_at;
  let r = await api(`/api/emails/${id(9)}/reply`, { method: "POST", body: JSON.stringify({ ts: created - 5000, from: "g@example.com" }) });
  assert.equal(r.body.updated, 0, "a reply dated before the send is rejected");
  r = await api(`/api/emails/${id(9)}/reply`, { method: "POST", body: JSON.stringify({ ts: created + 90_000, from: "G@Example.com" }) });
  assert.equal(r.body.updated, 1);
  r = await api(`/api/emails/${id(9)}/reply`, { method: "POST", body: JSON.stringify({ ts: created + 50_000, from: "g@example.com" }) });
  assert.equal(r.body.updated, 1, "an earlier reply replaces a later one");
  r = await api(`/api/emails/${id(9)}/reply`, { method: "POST", body: JSON.stringify({ ts: created + 99_000, from: "g@example.com" }) });
  assert.equal(r.body.updated, 0, "a later reply doesn't overwrite");
  const d = await detail(id(9));
  assert.equal(d.replied_at, created + 50_000);
  assert.equal(d.replied_from, "g@example.com");
  assert.equal(d.engagement.level, "replied");
  assert.equal(d.engagement.score, 100);
  assert.equal((await api(`/api/emails/${id(9)}/reply`, { method: "POST", body: JSON.stringify({ ts: "x" }) })).status, 400);
});

test("recipients: per-address history with solo flag and human opens only", async () => {
  await register({ id: id(10), recipients: ["h@example.com"], links: [] });
  await register({ id: id(11), recipients: ["h@example.com", "i@example.com"], links: [] });
  await sleep(GRACE + 100);
  await open(id(10));
  await open(id(11), { "X-Test-Net": "Apple Inc." }); // prefetch: must not count
  const res = (await api("/api/recipients?emails=H@example.com,nobody@example.com,notanemail")).body;
  assert.deepEqual(Object.keys(res).sort(), ["h@example.com", "nobody@example.com"]);
  assert.equal(res["nobody@example.com"].length, 0);
  const h = res["h@example.com"];
  assert.equal(h.length, 2);
  const solo = h.find((x) => x.solo);
  const group = h.find((x) => !x.solo);
  assert.ok(solo.first_open > 0, "solo email open counted");
  assert.equal(group.first_open, null, "bot open on the group email ignored");
  assert.ok(h[0].created_at >= h[1].created_at, "newest first");
});

test("self-view: opens right after or just before your own view aren't reads", async () => {
  await register({ id: id(50), subject: "Self", recipients: ["a@example.com"], links: [] });
  await sleep(GRACE + 50);
  const selfView = () => api(`/api/emails/${id(50)}/self-view`, { method: "POST" });

  await selfView();
  await open(id(50)); // proxy fetch caused by your own view, arriving after the report
  let d = await detail(id(50));
  assert.equal(d.opens, 0, "open after the report is yours");
  assert.equal(d.self_views, 1);
  assert.equal(d.bot_events, 0, "your views aren't counted as bot hits");
  assert.ok(d.events.every((e) => e.device !== "sender"), "the marker itself is hidden");

  await sleep(1100); // past the window: a later open is the recipient's
  await open(id(50));
  d = await detail(id(50));
  assert.equal(d.opens, 1, "recipient open still counts");

  await sleep(600); // keep that open outside the before-window
  await open(id(50));
  assert.equal((await selfView()).body.reclassified, 1, "report arriving after the fetch flags it");
  d = await detail(id(50));
  assert.equal(d.raw_opens, 1, "the earlier recipient open is untouched");
  assert.equal(d.self_views, 2);

  const feed = (await api("/api/events?since_id=0")).body.events.filter((e) => e.email_id === id(50));
  assert.ok(feed.every((e) => e.reason !== "self-marker"), "events feed hides markers");
  assert.equal((await api(`/api/emails/${id(99)}/self-view`, { method: "POST" })).status, 200, "unknown id is harmless");
});
