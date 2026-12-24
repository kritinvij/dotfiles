// Dashboard popup. Built with DOM APIs only (no innerHTML) because subjects and recipients are untrusted text.

const listEl = document.getElementById("list");
const statusEl = document.getElementById("status");
const filterEl = document.getElementById("filter");
const viewEl = document.getElementById("view");
let followUps = {};
let defaultFollowUp = 3;
let emails = [];

const LEVEL_LABEL = {
  "not-opened": "✓ Not read yet",
  opened: "✓✓ Read",
  "re-opened": "✓✓ Read again",
  engaged: "★ Engaged",
  replied: "↩ Replied",
};

document.getElementById("options").addEventListener("click", (e) => {
  e.preventDefault();
  browser.runtime.openOptionsPage();
});
filterEl.addEventListener("input", render);
viewEl.addEventListener("change", render);

const VIEWS = {
  all: () => true,
  awaiting: (e) => !e.replied_at,
  engaged: (e) => ["engaged", "replied"].includes(e.engagement?.level),
  unopened: (e) => !e.opens,
};

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function render() {
  const q = filterEl.value.trim().toLowerCase();
  const shown = emails.filter(
    (e) =>
      VIEWS[viewEl.value](e) && (!q || e.subject.toLowerCase().includes(q) || e.recipients.some((r) => r.includes(q))),
  );
  const opened = emails.filter((e) => e.opens > 0).length;
  document.getElementById("summary").textContent = emails.length
    ? `${opened}/${emails.length} read (${Math.round((100 * opened) / emails.length)}%)`
    : "";

  listEl.replaceChildren();
  statusEl.textContent = emails.length ? (shown.length ? "" : "No matches.") : "No tracked emails yet.";

  for (const e of shown) {
    const li = el("li", "email");
    li.title = "Click for the read and click timeline";
    li.addEventListener("click", (ev) => {
      if (ev.target.closest(".untrack, .timeline, .followup")) return;
      toggleTimeline(li, e.id);
    });
    li.append(el("div", "subject", e.subject || "(no subject)"));
    li.append(el("div", "meta", `To ${e.recipients.join(", ") || "unknown"} · sent ${ago(e.created_at)}`));

    const stats = el("div", "stats");
    const level = e.engagement?.level || "not-opened";
    stats.append(el("span", `level level-${level}`, LEVEL_LABEL[level]));
    if (e.opens) stats.append(el("span", "opened", `read ${e.opens}× · last ${ago(e.last_open)}`));
    if (e.clicks) stats.append(el("span", "", `${e.clicks} click${e.clicks > 1 ? "s" : ""}`));
    if (e.bot_events) {
      const b = el("span", "bots", `${e.bot_events} bot`);
      b.title = "Scanner clicks and automatic image loads, left out of the counts";
      stats.append(b);
    }

    if (!e.replied_at) stats.append(followUpPicker(e));

    const untrack = el("button", "untrack", "Stop tracking");
    untrack.title = "Deletes this email's tracking data. Its pixel and links then record nothing.";
    untrack.addEventListener("click", async () => {
      untrack.disabled = true;
      try {
        await browser.runtime.sendMessage({ type: "untrack", id: e.id });
        emails = emails.filter((x) => x.id !== e.id);
        render();
      } catch (err) {
        statusEl.textContent = err.message;
        untrack.disabled = false;
      }
    });
    stats.append(untrack);
    li.append(stats);
    listEl.append(li);
  }
}

// Per-email follow-up reminder: "default" uses the setting, 0 turns it off.
function followUpPicker(e) {
  const sel = el("select", "followup");
  sel.title = "Remind me if there's no reply";
  const current = e.id in followUps ? String(followUps[e.id]) : "default";
  for (const [value, label] of [
    ["default", `Follow up: ${defaultFollowUp ? `${defaultFollowUp}d` : "off"}`],
    ["1", "Follow up: 1d"],
    ["3", "Follow up: 3d"],
    ["7", "Follow up: 7d"],
    ["0", "Follow up: off"],
  ]) {
    const o = el("option", "", label);
    o.value = value;
    o.selected = value === current;
    sel.append(o);
  }
  sel.addEventListener("click", (ev) => ev.stopPropagation());
  sel.addEventListener("change", async () => {
    // "default" drops the override, so a later change to the setting still applies to this email.
    const days = sel.value === "default" ? null : Number(sel.value);
    await browser.runtime.sendMessage({ type: "setFollowUp", id: e.id, days });
    if (days == null) delete followUps[e.id];
    else followUps[e.id] = days;
  });
  return sel;
}

function when(ts) {
  return new Date(ts).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

async function toggleTimeline(li, id) {
  const open = li.querySelector(".timeline");
  if (open) {
    open.remove();
    return;
  }
  const box = el("div", "timeline", "Loading…");
  li.append(box);
  try {
    const d = await browser.runtime.sendMessage({ type: "detail", id });
    box.replaceChildren();

    // Per-link totals first, so the most-clicked link is visible without reading the whole log.
    const clicksByLink = new Map();
    for (const ev of d.events) {
      if (ev.type === "click" && !ev.bot && ev.link_idx >= 0) clicksByLink.set(ev.link_idx, (clicksByLink.get(ev.link_idx) || 0) + 1);
    }
    if (clicksByLink.size) {
      box.append(el("h4", "", "Links clicked"));
      const ol = el("ol");
      [...clicksByLink.entries()]
        .sort((a, b) => b[1] - a[1])
        .forEach(([idx, n]) => {
          const item = el("li");
          item.append(el("span", "url", d.links[idx] || `link ${idx}`), el("span", "when", ` · ${n}×`));
          ol.append(item);
        });
      box.append(ol);
    }

    if (d.replied_at) box.append(el("div", "opened", `↩ Replied ${when(d.replied_at)}${d.replied_from ? ` by ${d.replied_from}` : ""}`));
    box.append(el("h4", "", "Timeline"));
    if (!d.events.length) {
      box.append(el("div", "when", `Sent ${when(d.created_at)}. Not read or clicked yet.`));
      return;
    }
    const ol = el("ol");
    ol.reversed = true;
    for (const ev of [...d.events].reverse()) {
      const item = el("li", ev.bot ? "bot-event" : "");
      if (ev.type === "open") {
        item.append(el("span", "", "Read"), el("span", "when", ` · ${when(ev.ts)} · ${ev.device || "unknown"}`));
      } else {
        const target = ev.link_idx === -1 ? "trap link" : d.links[ev.link_idx] || `link ${ev.link_idx}`;
        item.append(el("span", "", "Clicked "), el("span", "url", target), el("span", "when", ` · ${when(ev.ts)}`));
      }
      if (ev.reason === "self-view") item.append(el("span", "bots", " · your own view, not counted"));
      else if (ev.bot) item.append(el("span", "bots", ` · bot (${ev.reason || "flagged"})`));
      ol.append(item);
    }
    box.append(ol, el("div", "when", `Sent ${when(d.created_at)}`));
    const openLink = el("a", "url", "Open in Gmail");
    openLink.href = "#";
    openLink.addEventListener("click", (ev) => {
      ev.preventDefault();
      browser.runtime.sendMessage({ type: "openEmail", id });
    });
    box.append(openLink);
  } catch (err) {
    box.textContent = err.message;
  }
}

(async () => {
  try {
    ({ followUps, defaultDays: defaultFollowUp } = await browser.runtime.sendMessage({ type: "getFollowUps" }));
  } catch {
    // Keep defaults; the list still renders.
  }
  const { emailCache } = await browser.storage.local.get("emailCache");
  if (emailCache) {
    emails = emailCache;
    render();
  }
  statusEl.textContent = emailCache ? "" : "Loading…";
  try {
    emails = await browser.runtime.sendMessage({ type: "list" });
    render();
  } catch (err) {
    statusEl.textContent = err.message;
  }
})();
