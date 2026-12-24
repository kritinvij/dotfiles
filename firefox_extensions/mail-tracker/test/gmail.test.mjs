// Content-script tests on a simulated Gmail page. Gmail's real markup changes; the class names here
// (aoO, bog, zA, a3s, gmail_quote) mirror what the script targets, so live checks still matter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "extension", "content", "gmail.js"), "utf8");
const BASE = "https://rs.example.workers.dev";
const OLD = `https://ci3.googleusercontent.com/meips/xyz#${BASE}/mtpx/oldoldoldold1.gif`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const compose = (n, body = "") => `
<div class="compose" id="c${n}">
  <div class="to"><span email="friend${n}@example.com">Friend</span><span email="me@gmail.com">Me</span></div>
  <input name="subjectbox" value="Hello ${n}">
  <div contenteditable="true" g_editable="true" role="textbox" id="body${n}">${body ||
    `Hi <a href="https://example.com/page${n}">link</a> <a href="mailto:x@y.z">mail</a>`}</div>
  <table><tr><td><div role="button" class="T-I aoO" id="send${n}">Send</div></td></tr></table>
</div>`;

async function setup(bodyHtml, settings = {}, { url = "https://mail.google.com/mail/u/0/#inbox", tracked = [], stats = {} } = {}) {
  const dom = new JSDOM(`<html><head><title>Inbox - me@gmail.com - Gmail</title></head><body>${bodyHtml}<table id="list"></table></body></html>`, {
    url,
    runScripts: "outside-only",
  });
  const w = dom.window;
  const sent = [];
  const msgListeners = [];
  const cfg = { baseUrl: BASE, trackByDefault: true, trackLinks: true, blockTrackers: true, ...settings };
  w.browser = {
    runtime: {
      sendMessage: async (m) => {
        sent.push(m);
        if (m.type === "getSettings") return cfg;
        if (m.type === "cachedList") return tracked;
        if (m.type === "recipientStats") return stats;
        return { ok: true };
      },
      onMessage: { addListener: (f) => msgListeners.push(f) },
    },
    storage: { onChanged: { addListener() {} } },
  };
  w.setInterval = () => 0;
  w.eval(SRC);
  await sleep(300);
  const $ = (s) => w.document.querySelector(s);
  const send = async (n = 1) => {
    $(`#send${n}`).dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
    $(`#send${n}`).dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await sleep(20);
    return sent.filter((m) => m.type === "register").at(-1)?.email;
  };
  const toBackground = (m) => msgListeners.forEach((f) => f(m));
  return { w, $, sent, send, toBackground };
}

test("compose: pixel, link rewrite, recipients, idempotent across mousedown+click", async () => {
  const quoted = `Hi <a href="https://example.com/page1">link</a> <a href="mailto:x@y.z">mail</a>
    <div class="gmail_quote"><span email="quoted@example.com">q</span><img src="${OLD}"></div>`;
  const { w, $, send } = await setup(compose(1, quoted) + compose(2));
  assert.ok(!$("#body1").innerHTML.includes("oldoldoldold1"), "quoted pixel from an earlier email removed");
  assert.equal(w.document.querySelectorAll(".rs-toggle").length, 2, "toggle in each compose");

  const r = await send(1);
  assert.ok($("#body1 img[src*='/mtpx/']") && !$("#body2 img[src*='/mtpx/']"), "pixels only in the sent compose");
  const px = [...w.document.querySelectorAll("#body1 img[src*='/mtpx/']")].map((i) => i.getAttribute("src"));
  assert.deepEqual(px, [`${BASE}/mtpx/${r.id}.gif`], "one pixel, once");
  assert.equal($("#body1").firstElementChild.getAttribute("src"), `${BASE}/mtpx/${r.id}.gif`, "start pixel is first");
  assert.equal($("#body1 a").getAttribute("href"), `${BASE}/mtc/${r.id}/0`);
  assert.ok($("#body1 a[href^=mailto]"), "mailto untouched");
  assert.deepEqual([...r.links], ["https://example.com/page1"]);
  assert.deepEqual([...r.recipients], ["friend1@example.com"], "self and quoted addresses excluded");
  assert.equal(r.subject, "Hello 1");
});

test("toggle off after a blocked send undoes everything", async () => {
  const { $, sent, send } = await setup(compose(1), { honeypot: true });
  const r = await send(1);
  assert.ok($(`#body1 a[href="${BASE}/mtc/${r.id}/h"]`), "honeypot link added when enabled");
  $("#c1 .rs-toggle").click();
  await sleep(20);
  assert.ok(!$("#body1 img[src*='/mtpx/']"), "pixel removed");
  assert.ok(!$(`#body1 a[href*="/mtc/"]`), "tracked and honeypot links gone");
  assert.equal($("#body1 a").getAttribute("href"), "https://example.com/page1", "original link restored");
  assert.ok(sent.some((m) => m.type === "untrack" && m.id === r.id));
  const before = sent.filter((m) => m.type === "register").length;
  await send(1);
  assert.equal(sent.filter((m) => m.type === "register").length, before, "no register while off");
});

test("honeypot link is invisible and unreachable", async () => {
  const { $, send } = await setup(compose(1), { honeypot: true });
  const r = await send(1);
  const trap = $(`#body1 a[href="${BASE}/mtc/${r.id}/h"]`);
  assert.equal(trap.textContent, "\u200b");
  assert.equal(trap.getAttribute("aria-hidden"), "true");
  assert.equal(trap.tabIndex, -1);
  assert.match(trap.getAttribute("style"), /font-size:\s*0/);
});

test("UTM: added only for listed domains, never overrides existing tags", async () => {
  const body = `<a href="https://blog.mysite.com/post">a</a> <a href="https://other.com/x">b</a>
    <a href="https://mysite.com/?utm_source=keep">c</a>`;
  const { $, send } = await setup(compose(1, body), { utmEnabled: true, utmDomains: "mysite.com", utmSource: "news" });
  const r = await send(1);
  const [a, b, c] = r.links.map((l) => new URL(l));
  assert.equal(a.searchParams.get("utm_source"), "news");
  assert.equal(a.searchParams.get("utm_medium"), "email");
  assert.equal(a.searchParams.get("utm_campaign"), "hello-1");
  assert.equal(b.search, "", "other domains get no tags");
  assert.equal(c.searchParams.get("utm_source"), "keep");
  assert.equal(c.searchParams.get("utm_campaign"), null);
  $("#c1 .rs-toggle").click();
  await sleep(20);
  assert.equal($("#body1 a").getAttribute("href"), "https://blog.mysite.com/post", "undo restores the untagged URL");
});

test("UTM off by default", async () => {
  const { send } = await setup(compose(1, `<a href="https://mysite.com/">a</a>`), { utmDomains: "mysite.com" });
  const r = await send(1);
  assert.deepEqual([...r.links], ["https://mysite.com/"]);
});

test("self-only email is not tracked", async () => {
  const selfCompose = compose(1).replace('email="friend1@example.com"', 'email="me@gmail.com"');
  const { $, send } = await setup(selfCompose);
  assert.equal(await send(1), undefined);
  assert.ok(!$("#body1 img"));
});

test("account path is remembered for notification clicks", async () => {
  const { sent, send } = await setup(compose(1), {}, { url: "https://mail.google.com/mail/u/2/#inbox" });
  const r = await send(1);
  assert.ok(sent.some((m) => m.type === "rememberLocation" && m.id === r.id && m.patch.account === "/mail/u/2/"));
});

test("list chips: status by level, matched on subject and recipient", async () => {
  const now = Date.now();
  const tracked = [
    { id: "a1", subject: "Quarterly plan", recipients: ["boss@example.com"], opens: 2, clicks: 1, last_open: now, engagement: { level: "engaged" } },
    { id: "a2", subject: "Lunch?", recipients: ["pal@example.com"], opens: 0, clicks: 0, engagement: { level: "not-opened" } },
    { id: "a3", subject: "Notes", recipients: ["x@example.com"], opens: 3, clicks: 0, last_open: now, engagement: { level: "re-opened" }, bot_events: 2 },
    { id: "a6", subject: "Question", recipients: ["q@example.com"], opens: 1, clicks: 0, last_open: now, engagement: { level: "replied" }, replied_at: now },
  ];
  const { w, $ } = await setup("", {}, { url: "https://mail.google.com/mail/u/0/#sent", tracked });
  const row = (id, who, subj) => `<tr class="zA" id="${id}"><td><span email="${who}">x</span></td><td><span class="bog">${subj}</span></td></tr>`;
  $("#list").innerHTML =
    row("r1", "boss@example.com", "Re: Quarterly plan") + row("r2", "pal@example.com", "Lunch?") +
    row("r3", "stranger@example.com", "Lunch?") + row("r4", "x@example.com", "Notes") +
    row("r7", "q@example.com", "Question");
  await sleep(400);
  const chip = (id) => $(`#${id} .rs-chip`);
  assert.equal(chip("r1").textContent, "★ Clicked");
  assert.ok(chip("r1").classList.contains("rs-chip-engaged"));
  assert.equal(chip("r2").textContent, "✓ Sent");
  assert.ok(!chip("r3"), "same subject, other recipient: no chip");
  assert.equal(chip("r4").textContent, "✓✓ Read 3×");
  assert.match(chip("r4").title, /2 bot hits ignored/);
  assert.equal(chip("r7").textContent, "↩ Replied");
  w.close();
});

test("list chips also appear outside Sent, e.g. an Inbox thread the recipient replied to", async () => {
  const tracked = [{ id: "b1", subject: "Offer", recipients: ["lee@example.com"], opens: 1, engagement: { level: "replied" }, replied_at: Date.now() }];
  const { $ } = await setup("", {}, { url: "https://mail.google.com/mail/u/0/#inbox", tracked });
  $("#list").innerHTML = `<tr class="zA" id="i1"><td><span email="lee@example.com">Lee</span></td><td><span class="bog">Re: Offer</span></td></tr>`;
  await sleep(400);
  assert.equal($("#i1 .rs-chip").textContent, "↩ Replied");
});

test("sent message badge: status for the start pixel, nothing for the end marker", async () => {
  const detail = { opens: 2, clicks: 1, last_open: Date.now(), engagement: { level: "engaged" }, bot_events: 0 };
  const id = "abcdefabcdefabcdefab";
  const dom = `<div class="msg"><div class="a3s"><img src="https://ci3.googleusercontent.com/p#${BASE}/mtpx/${id}.gif">Hello
    <img src="https://ci3.googleusercontent.com/p#${BASE}/mtpx/${id}e.gif"></div></div>`;
  const { w, $, sent } = await setup("");
  w.browser.runtime.sendMessage = async (m) => (sent.push(m), m.type === "detail" ? detail : { ok: true });
  $("#list").insertAdjacentHTML("afterend", dom);
  await sleep(50);
  const imgs = [...$("body").ownerDocument.querySelectorAll(".a3s img")];
  assert.ok(imgs.every((i) => i.dataset.rsBlocked === "self"), "both pixels blocked so your view isn't an open");
  assert.deepEqual(sent.filter((m) => m.type === "detail").map((m) => m.id), [id], "only the real id is looked up");
  assert.match($(".rs-badge").textContent, /Engaged.*read 2×.*1 click/);
});

test("received mail: known tracker pixel blocked with a badge", async () => {
  const msg = `<div class="msg"><div class="a3s">Hello
    <img width="1" height="1" src="https://ci3.googleusercontent.com/p#https://x.list-manage.com/track/open.php?u=1">
    <img width="600" height="200" src="https://ci3.googleusercontent.com/p#https://cdn.example.com/banner.png"></div></div>`;
  const { $ } = await setup("");
  $("#list").insertAdjacentHTML("afterend", msg);
  await sleep(50);
  const imgs = [...$("body").ownerDocument.querySelectorAll(".a3s img")];
  assert.equal(imgs[0].dataset.rsBlocked, "tracker");
  assert.equal(imgs[1].dataset.rsBlocked, undefined, "normal images untouched");
  assert.match($(".rs-badge").textContent, /blocked 1 tracker/);
});

const DAY = 86400_000;

test("reply detected from an unread inbox row, not from read rows or old threads", async () => {
  const sentAt = new Date(2026, 11, 20, 9, 0).getTime();
  const tracked = [
    { id: "r1", subject: "Budget", recipients: ["boss@example.com"], created_at: sentAt, replied_at: null },
    { id: "r2", subject: "Old topic", recipients: ["pal@example.com"], created_at: sentAt, replied_at: null },
    { id: "r3", subject: "Read already", recipients: ["x@example.com"], created_at: sentAt, replied_at: null },
  ];
  const { $, sent } = await setup("", {}, { tracked });
  $("#list").innerHTML = `
    <tr class="zA zE"><td><span email="boss@example.com">Boss</span>, <span email="me@gmail.com">me</span></td>
      <td><span class="bog">Re: Budget</span></td><td class="xW"><span title="Mon, Dec 21, 2026, 10:04 AM">Dec 21</span></td></tr>
    <tr class="zA zE"><td><span email="pal@example.com">Pal</span></td>
      <td><span class="bog">Old topic</span></td><td class="xW"><span title="Fri, Dec 18, 2026, 8:00 AM">Dec 18</span></td></tr>
    <tr class="zA"><td><span email="x@example.com">X</span></td>
      <td><span class="bog">Read already</span></td><td class="xW"><span title="Mon, Dec 21, 2026, 11:00 AM">Dec 21</span></td></tr>`;
  await sleep(400);
  const replies = sent.filter((m) => m.type === "reply");
  assert.equal(replies.length, 1, "only the unread row dated after the send");
  assert.equal(replies[0].id, "r1");
  assert.equal(replies[0].from, "boss@example.com");
  assert.equal(replies[0].ts, new Date(2026, 11, 21, 10, 4).getTime(), "Gmail date parsed, including the narrow no-break space");
});

test("reply detected in an open thread; your own messages don't count", async () => {
  const sentAt = new Date(2026, 11, 20, 9, 0).getTime();
  const tracked = [{ id: "t1", subject: "Contract", recipients: ["lee@example.com"], created_at: sentAt, replied_at: null }];
  const thread = `<h2 class="hP">Contract</h2>
    <div role="listitem"><span class="gD" email="me@gmail.com">me</span><span class="g3" title="Sun, Dec 20, 2026, 9:00 AM"></span></div>
    <div role="listitem"><span class="gD" email="lee@example.com">Lee</span><span class="g3" title="20 Dec 2026, 15:30"></span></div>`;
  const { sent } = await setup(thread, {}, { tracked });
  await sleep(100);
  const replies = sent.filter((m) => m.type === "reply");
  assert.equal(replies.length, 1);
  assert.equal(replies[0].from, "lee@example.com");
  assert.equal(replies[0].ts, new Date(2026, 11, 20, 15, 30).getTime(), "day-first 24-hour format parsed");
});

test("already-replied emails are not reported again", async () => {
  const sentAt = new Date(2026, 11, 20, 9, 0).getTime();
  const tracked = [{ id: "t2", subject: "Done", recipients: ["lee@example.com"], created_at: sentAt, replied_at: sentAt + DAY }];
  const thread = `<h2 class="hP">Done</h2><div role="listitem"><span class="gD" email="lee@example.com">Lee</span>
    <span class="g3" title="Mon, Dec 21, 2026, 9:00 AM"></span></div>`;
  const { sent } = await setup(thread, {}, { tracked });
  await sleep(100);
  assert.equal(sent.filter((m) => m.type === "reply").length, 0);
});

test("recipient card: solo history, open speed, reply rate, usual hour", async () => {
  const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const history = [
    { created_at: at(10, 8), first_open: at(10, 9), clicks: 0, replied_at: at(10, 11), solo: true },
    { created_at: at(12, 8), first_open: at(12, 9, 30), clicks: 1, replied_at: null, solo: true },
    { created_at: at(14, 8), first_open: at(14, 9, 10), clicks: 0, replied_at: at(14, 10), solo: true },
    { created_at: at(16, 8), first_open: null, clicks: 0, replied_at: null, solo: true },
    { created_at: at(18, 8), first_open: at(18, 20), clicks: 0, replied_at: null, solo: false },
  ];
  const { w, $ } = await setup(compose(1), {}, { stats: { "friend1@example.com": history } });
  $('#c1 [email="friend1@example.com"]').dispatchEvent(new w.MouseEvent("mouseover", { bubbles: true }));
  await sleep(450);
  const card = $(".rs-card");
  assert.ok(card, "card shown after hover delay");
  const text = card.textContent;
  assert.match(text, /Read 3 of 4 emails \(75%\)/, "group email left out when solo history exists");
  assert.match(text, /Usually reads within 1h 10m/, "median of 1h, 1h30m, 1h10m");
  assert.match(text, /Replied to 2, typically in 2h 30m/, "median of 3h and 2h");
  assert.match(text, /Most often reads around 9/);
  $('#c1 [email="friend1@example.com"]').dispatchEvent(new w.MouseEvent("mouseout", { bubbles: true }));
  await sleep(250);
  assert.ok(!$(".rs-card"), "card hides on mouse out");
});

test("recipient card: only group emails gets a warning; nothing for addresses in the body", async () => {
  const history = [{ created_at: 1, first_open: 3_600_001, clicks: 0, replied_at: null, solo: false }];
  const body = 'Hi <span email="friend1@example.com">quoted</span>';
  const { w, $ } = await setup(compose(1, body), {}, { stats: { "friend1@example.com": history } });
  $("#body1 [email]").dispatchEvent(new w.MouseEvent("mouseover", { bubbles: true }));
  await sleep(450);
  assert.ok(!$(".rs-card"), "addresses inside the message text get no card");
  $('#c1 .to [email="friend1@example.com"]').dispatchEvent(new w.MouseEvent("mouseover", { bubbles: true }));
  await sleep(450);
  assert.match($(".rs-card").textContent, /Read 1 of 1 group emails.*someone else's/);
});

test("recipient card: no history", async () => {
  const { w, $ } = await setup(compose(1), {}, { stats: {} });
  $('#c1 [email="friend1@example.com"]').dispatchEvent(new w.MouseEvent("mouseover", { bubbles: true }));
  await sleep(450);
  assert.match($(".rs-card").textContent, /No tracked emails to this address yet/);
});

test("shortcut toggles tracking on the last focused compose", async () => {
  const { w, $, toBackground } = await setup(compose(1) + compose(2));
  $("#body2").dispatchEvent(new w.FocusEvent("focusin", { bubbles: true }));
  toBackground({ type: "toggleTracking" });
  await sleep(20);
  assert.match($("#c2 .rs-toggle").textContent, /Not tracking/);
  assert.match($("#c1 .rs-toggle").textContent, /Tracking/, "the other compose is untouched");
  assert.match($(".rs-toast").textContent, /not tracking this email/);
});

test("self-view reported for your own message, not for one someone else sent you", async () => {
  const mine = "abcdefabcdefabcdefab";
  const theirs = "bcdefabcdefabcdefabc";
  const msg = (from, pid) => `<div class="adn"><span class="gD" email="${from}">X</span><div class="a3s">
    <img src="https://ci3.googleusercontent.com/p#${BASE}/mtpx/${pid}.gif">Hi</div></div>`;
  const { $, sent } = await setup("");
  $("#list").insertAdjacentHTML("afterend", msg("me@gmail.com", mine) + msg("friend@example.com", theirs));
  await sleep(50);
  assert.deepEqual(sent.filter((m) => m.type === "selfView").map((m) => m.id), [mine]);
});
