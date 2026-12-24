// Background-script tests with a mocked WebExtension API and a fake Worker.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "extension", "background.js"), "utf8");

function area(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(keys) {
      const list = keys == null ? Object.keys(data) : typeof keys === "string" ? [keys] : keys;
      return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
    },
    async set(obj) {
      Object.assign(data, structuredClone(obj));
    },
  };
}

function load({ sync = {}, local = {}, routes = {}, tabs = [], existingAlarms = [] } = {}) {
  const calls = { notifications: [], cleared: [], tabsUpdate: [], tabsCreate: [], tabsSend: [], fetch: [] };
  const listeners = {};
  const browser = {
    storage: { sync: area({ baseUrl: "https://rs.example.workers.dev", token: "secret", notify: true, ...sync }), local: area(local) },
    runtime: {
      onMessage: { addListener: (f) => (listeners.message = f) },
      onInstalled: { addListener: () => {} },
      getURL: (p) => `moz-extension://x/${p}`,
      openOptionsPage: () => {},
    },
    alarms: {
      create: (name, o) => (calls.alarms = [...(calls.alarms || []), { name, ...o }]),
      get: async (name) => existingAlarms.find((a) => a.name === name),
      onAlarm: { addListener: (f) => (listeners.alarm = f) },
    },
    notifications: {
      create: async (id, opts) => calls.notifications.push({ id, ...opts }),
      clear: (id) => calls.cleared.push(id),
      onClicked: { addListener: (f) => (listeners.notifClick = f) },
    },
    tabs: {
      query: async () => tabs,
      update: async (id, p) => calls.tabsUpdate.push({ id, ...p }),
      create: async (p) => calls.tabsCreate.push(p),
      sendMessage: async (id, m) => calls.tabsSend.push({ id, ...m }),
    },
    windows: { update: async () => {} },
    commands: { onCommand: { addListener: (f) => (listeners.command = f) } },
  };
  const fetch = async (url, init = {}) => {
    calls.fetch.push({ url, init });
    const path = new URL(url).pathname + new URL(url).search;
    const key = Object.keys(routes).find((k) => path.startsWith(k));
    const body = typeof routes[key] === "function" ? routes[key](path, init) : routes[key];
    return { ok: !!key, status: key ? 200 : 404, json: async () => structuredClone(body) };
  };
  vm.runInNewContext(SRC, { browser, fetch, console, URL, setTimeout, structuredClone });
  const poll = () => listeners.alarm({ name: "poll" });
  return { browser, calls, listeners, poll };
}

const flush = () => new Promise((r) => setTimeout(r, 20));
const ago = (ms) => Date.now() - ms;

test("getSettings never hands the API token to the content script", async () => {
  const { listeners } = load();
  const s = await listeners.message({ type: "getSettings" });
  assert.equal(s.token, undefined);
  assert.equal(s.baseUrl, "https://rs.example.workers.dev");
  assert.equal(s.trackByDefault, true, "defaults filled in");
});

test("API calls carry the bearer token", async () => {
  const { listeners, calls } = load({ routes: { "/api/emails": [] } });
  await listeners.message({ type: "list" });
  assert.equal(calls.fetch[0].init.headers.Authorization, "Bearer secret");
});

test("first poll starts at the current tip without notifying", async () => {
  const { browser, calls, poll } = load({ routes: { "/api/events": { events: [{ id: 1 }], max_id: 9 }, "/api/emails": [] } });
  poll();
  await flush();
  assert.equal(browser.storage.local.data.lastEventId, 9);
  assert.equal(calls.notifications.length, 0);
});

test("poll: skips bots, merges proxy refetches, holds back unsettled events", async () => {
  const events = [
    { id: 11, email_id: "e1", type: "open", ts: ago(120_000), bot: 0, subject: "Plan" },
    { id: 12, email_id: "e1", type: "open", ts: ago(119_000), bot: 0, subject: "Plan" }, // proxy refetch
    { id: 13, email_id: "e2", type: "click", ts: ago(100_000), bot: 1, subject: "Spam scan" },
    { id: 14, email_id: "e3", type: "click", ts: ago(90_000), bot: 0, subject: "Deal" },
    { id: 15, email_id: "e4", type: "click", ts: ago(2_000), bot: 0, subject: "Too fresh" },
  ];
  const { browser, calls, poll } = load({
    local: { lastEventId: 10 },
    routes: { "/api/events": { events, max_id: 15 }, "/api/emails": [] },
  });
  poll();
  await flush();
  assert.deepEqual(calls.notifications.map((n) => n.id), ["rs|e1|ev11", "rs|e3|ev14"]);
  assert.equal(calls.notifications[0].title, "Email opened");
  assert.equal(calls.notifications[1].title, "Link clicked");
  assert.equal(browser.storage.local.data.lastEventId, 14, "event 15 is left for the next poll");
});

test("unopened reminder fires once inside its window", async () => {
  const emails = [
    { id: "old1", subject: "Waiting", opens: 0, created_at: ago(49 * 3600_000) },
    { id: "seen", subject: "Seen", opens: 1, created_at: ago(49 * 3600_000) },
    { id: "ancient", subject: "Ancient", opens: 0, created_at: ago(30 * 86400_000) },
  ];
  const { calls, poll } = load({
    local: { lastEventId: 0 },
    routes: { "/api/events": { events: [], max_id: 0 }, "/api/emails": emails },
  });
  poll();
  await flush();
  poll();
  await flush();
  assert.deepEqual(calls.notifications.map((n) => n.id), ["rs|old1|remind"]);
});

test("notification click opens the remembered thread in an existing Gmail tab", async () => {
  const { listeners, calls } = load({
    local: { locations: { e1: { account: "/mail/u/1/", thread: "#sent/FMfcgzABC" } } },
    tabs: [{ id: 7, windowId: 1 }],
  });
  listeners.notifClick("rs|e1|ev11");
  await flush();
  assert.deepEqual(calls.tabsUpdate, [{ id: 7, url: "https://mail.google.com/mail/u/1/#sent/FMfcgzABC", active: true }]);
  assert.deepEqual(calls.cleared, ["rs|e1|ev11"]);
});

test("notification click falls back to a Sent search and opens a new tab", async () => {
  const { listeners, calls } = load({ local: { emailCache: [{ id: "e9", subject: 'Q3 "final" plan' }] } });
  listeners.notifClick("rs|e9|remind");
  await flush();
  const url = new URL(calls.tabsCreate[0].url);
  assert.equal(url.pathname, "/mail/u/0/");
  assert.equal(decodeURIComponent(url.hash), '#search/in:sent subject:"Q3 final plan"');
});

test("locations store ignores a malformed account path", async () => {
  const { listeners, calls } = load({ local: { locations: { e1: { account: "/evil/" } } } });
  await listeners.message({ type: "openEmail", id: "e1" });
  assert.match(calls.tabsCreate[0].url, /^https:\/\/mail\.google\.com\/mail\/u\/0\/#search\//);
});

test("follow-up: nudges once after N days with no reply, honoring per-email overrides", async () => {
  const D = 86400_000;
  const emailCache = [
    { id: "f1", subject: "Proposal", created_at: ago(3.5 * D), replied_at: null, opens: 1 },
    { id: "f2", subject: "Answered", created_at: ago(3.5 * D), replied_at: ago(D), opens: 1 },
    { id: "f3", subject: "Muted", created_at: ago(3.5 * D), replied_at: null, opens: 1 },
    { id: "f4", subject: "Custom 1d", created_at: ago(1.2 * D), replied_at: null, opens: 1 },
    { id: "f5", subject: "Too old", created_at: ago(20 * D), replied_at: null, opens: 1 },
    { id: "f6", subject: "Too new", created_at: ago(1 * D), replied_at: null, opens: 1 },
  ];
  const { calls, poll } = load({
    local: { lastEventId: 0, emailCache, followUps: { f3: 0, f4: 1 } },
    routes: { "/api/events": { events: [], max_id: 0 }, "/api/emails": emailCache },
  });
  poll();
  await flush();
  poll();
  await flush();
  const ids = calls.notifications.map((n) => n.id).sort();
  assert.deepEqual(ids, ["rs|f1|followup", "rs|f4|followup"]);
  assert.equal(calls.notifications.find((n) => n.id === "rs|f4|followup").title, "No reply after 1 day");
});

test("setFollowUp: a number overrides, null returns to the default", async () => {
  const { listeners, browser } = load();
  await listeners.message({ type: "setFollowUp", id: "e1", days: 7 });
  assert.equal(browser.storage.local.data.followUps.e1, 7);
  await listeners.message({ type: "setFollowUp", id: "e1", days: null });
  assert.equal("e1" in browser.storage.local.data.followUps, false);
  const r = await listeners.message({ type: "getFollowUps" });
  assert.equal(r.defaultDays, 3);
});

test("recipientStats caches per address for 5 minutes", async () => {
  let hits = 0;
  const { listeners, calls } = load({
    routes: { "/api/recipients": (path) => (hits++, { "a@x.com": [{ created_at: 1 }] }) },
  });
  const r1 = await listeners.message({ type: "recipientStats", emails: ["A@x.com"] });
  const r2 = await listeners.message({ type: "recipientStats", emails: ["a@x.com"] });
  assert.equal(hits, 1, "second lookup served from cache");
  assert.equal(r1["a@x.com"].length, 1);
  assert.deepEqual(r2, r1);
  assert.match(calls.fetch[0].url, /emails=a%40x\.com/);
});

test("reply report posts to the Worker and refreshes the list", async () => {
  const { listeners, calls } = load({ routes: { "/api/emails/e1/reply": { ok: true, updated: 1 }, "/api/emails": [] } });
  await listeners.message({ type: "reply", id: "e1", ts: 123, from: "b@x.com" });
  const post = calls.fetch.find((f) => f.url.endsWith("/api/emails/e1/reply"));
  assert.equal(post.init.method, "POST");
  assert.deepEqual(JSON.parse(post.init.body), { ts: 123, from: "b@x.com" });
  assert.ok(calls.fetch.some((f) => f.url.includes("/api/emails?limit=")), "list refreshed after a new reply");
});

test("shortcut is relayed only to an active Gmail tab", async () => {
  const gmail = load({ tabs: [{ id: 3, url: "https://mail.google.com/mail/u/0/#inbox" }] });
  await gmail.listeners.command("toggle-tracking");
  assert.deepEqual(gmail.calls.tabsSend, [{ id: 3, type: "toggleTracking" }]);
  const other = load({ tabs: [{ id: 4, url: "https://example.com/" }] });
  await other.listeners.command("toggle-tracking");
  assert.equal(other.calls.tabsSend.length, 0);
});

test("waking the background doesn't reset an existing poll alarm", async () => {
  const fresh = load();
  await flush();
  assert.deepEqual(fresh.calls.alarms, [{ name: "poll", periodInMinutes: 1 }], "created on first start");
  const woken = load({ existingAlarms: [{ name: "poll", periodInMinutes: 1 }] });
  await flush();
  assert.equal(woken.calls.alarms, undefined, "left alone when it already exists");
});

test("notifications are off by default", async () => {
  const events = [{ id: 11, email_id: "e1", type: "open", ts: ago(120_000), bot: 0, subject: "Plan" }];
  const { calls, poll, browser } = load({ local: { lastEventId: 10 }, routes: { "/api/events": { events, max_id: 11 }, "/api/emails": [] } });
  delete browser.storage.sync.data.notify;
  poll();
  await flush();
  assert.equal(calls.notifications.length, 0);
  assert.equal(browser.storage.local.data.lastEventId, 11, "events are still consumed");
});
