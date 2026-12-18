/* share-html comments — injected client.
 *
 * Adds Google-Docs-style inline comments to a published page: select text ->
 * 💬 -> the comment anchors to a highlighted span and opens in a right sidebar
 * with threaded replies and resolve. Talks to the page's own Apps Script
 * backend over google.script.run (the canonical HtmlService channel; it only
 * exists in HtmlService pages, so this file no-ops anywhere else).
 *
 * All styling uses the `shc-` prefix and an injected <style> block so it never
 * collides with the host page's CSS. No external dependencies.
 */
(function () {
  "use strict";

  if (typeof google === "undefined" || !google.script || !google.script.run) {
    return; // Not an HtmlService page (e.g. local preview) — stay inert.
  }

  var NS = "shc";
  var CTX = 32; // chars of surrounding text stored to re-locate an anchor.

  // ---------- state ----------
  var threadsById = {}; // anchorId -> { anchor, comments: [] }
  var order = []; // anchorIds in first-seen order
  var activeAnchorId = null;
  var panelOpen = false;

  // ---------- styles ----------
  function injectStyles() {
    var css =
      "." + NS + "-anchor{background:rgba(255,213,79,.45);border-bottom:2px solid rgba(255,170,0,.8);cursor:pointer;border-radius:2px}" +
      "." + NS + "-anchor." + NS + "-resolved{background:rgba(180,220,180,.35);border-bottom-color:rgba(90,160,90,.5)}" +
      "." + NS + "-anchor." + NS + "-active{background:rgba(255,183,77,.75);outline:2px solid rgba(255,140,0,.7)}" +
      "." + NS + "-anchor-flash{animation:" + NS + "flash 1.2s ease}" +
      "@keyframes " + NS + "flash{0%,100%{background:rgba(255,213,79,.45)}50%{background:rgba(255,140,0,.9)}}" +
      "#" + NS + "-selbtn{position:absolute;z-index:2147483000;transform:translate(-50%,-130%);background:#1a1a1a;color:#fff;border:none;border-radius:16px;padding:5px 11px;font:13px/1 system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.35);display:none}" +
      "#" + NS + "-selbtn:hover{background:#000}" +
      "#" + NS + "-fab{position:fixed;right:18px;bottom:18px;z-index:2147483001;background:#1a1a1a;color:#fff;border:none;border-radius:50%;width:44px;height:44px;font-size:19px;cursor:pointer;box-shadow:0 3px 10px rgba(0,0,0,.4)}" +
      "#" + NS + "-fab ." + NS + "-badge{position:absolute;top:-4px;right:-4px;background:#d93025;color:#fff;border-radius:10px;font:600 11px/1.6 system-ui;min-width:18px;padding:0 4px;text-align:center}" +
      "#" + NS + "-panel{position:fixed;top:0;right:0;height:100vh;width:340px;max-width:92vw;background:#fff;border-left:1px solid #ddd;box-shadow:-4px 0 18px rgba(0,0,0,.12);z-index:2147483002;display:flex;flex-direction:column;transform:translateX(105%);transition:transform .22s ease;font:14px/1.45 system-ui,sans-serif;color:#1a1a1a}" +
      "#" + NS + "-panel." + NS + "-open{transform:translateX(0)}" +
      "#" + NS + "-panel *{box-sizing:border-box}" +
      "#" + NS + "-head{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid #eee;font-weight:600}" +
      "#" + NS + "-head button{background:none;border:none;font-size:18px;cursor:pointer;color:#666}" +
      "#" + NS + "-list{flex:1;overflow-y:auto;padding:10px 12px}" +
      "." + NS + "-thread{border:1px solid #e6e6e6;border-radius:10px;padding:10px 12px;margin-bottom:10px;background:#fff}" +
      "." + NS + "-thread." + NS + "-active{border-color:rgba(255,140,0,.7);box-shadow:0 0 0 2px rgba(255,170,0,.25)}" +
      "." + NS + "-quote{font:12px/1.4 system-ui;color:#795200;background:rgba(255,213,79,.22);border-left:3px solid rgba(255,170,0,.8);padding:5px 8px;border-radius:4px;margin-bottom:8px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      "." + NS + "-orphan{font:11px system-ui;color:#b06000;background:#fdf3e0;border:1px dashed #e0b060;border-radius:4px;padding:2px 6px;display:inline-block;margin-bottom:6px}" +
      "." + NS + "-c{margin:8px 0}" +
      "." + NS + "-c." + NS + "-reply{margin-left:16px;padding-left:10px;border-left:2px solid #eee}" +
      "." + NS + "-meta{font:11px system-ui;color:#777;margin-bottom:2px}" +
      "." + NS + "-meta b{color:#444}" +
      "." + NS + "-body{white-space:pre-wrap;word-break:break-word}" +
      "." + NS + "-actions{margin-top:6px}" +
      "." + NS + "-actions button{font:11px system-ui;background:none;border:none;color:#1a73e8;cursor:pointer;padding:0;margin-right:10px}" +
      "." + NS + "-form{padding:10px 12px;border-top:1px solid #eee}" +
      "." + NS + "-form textarea{width:100%;min-height:54px;resize:vertical;border:1px solid #ccc;border-radius:8px;padding:8px;font:13px system-ui}" +
      "." + NS + "-form ." + NS + "-row{display:flex;justify-content:flex-end;gap:8px;margin-top:6px}" +
      "." + NS + "-btn{border:none;border-radius:7px;padding:7px 14px;font:13px system-ui;cursor:pointer}" +
      "." + NS + "-btn-primary{background:#1a73e8;color:#fff}" +
      "." + NS + "-btn-primary:disabled{background:#a8c7fa;cursor:default}" +
      "." + NS + "-btn-plain{background:#eee;color:#333}" +
      "." + NS + "-empty{color:#888;text-align:center;margin-top:40px;font:13px system-ui}" +
      "." + NS + "-err{color:#b3261e;font:12px system-ui;margin-top:6px}";
    var el = document.createElement("style");
    el.id = NS + "-styles";
    el.textContent = css;
    document.head.appendChild(el);
  }

  // ---------- helpers ----------
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function esc(s) { return s == null ? "" : String(s); }
  function uid() { return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function displayName(email) {
    if (!email) return "Unknown";
    var local = email.split("@")[0];
    return local.charAt(0).toUpperCase() + local.slice(1);
  }
  function relTime(iso) {
    var t = Date.parse(iso);
    if (isNaN(t)) return "";
    var s = Math.floor((Date.now() - t) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    return Math.floor(s / 86400) + "d ago";
  }

  // ---------- backend ----------
  function api(fn, args, cb) {
    google.script.run
      .withSuccessHandler(function (res) { cb(null, res); })
      .withFailureHandler(function (err) { cb(err || new Error("request failed")); })
    [fn].apply(null, args || []);
  }

  // ---------- anchor locate / wrap ----------
  function getContext(range) {
    var node = range.startContainer;
    var text = node.nodeType === 3 ? node.nodeValue : node.textContent || "";
    var off = range.startOffset;
    var prefix = text.slice(Math.max(0, off - CTX), off);
    var suffix = text.slice(off, off + CTX);
    return { prefix: prefix, suffix: suffix };
  }

  // Wrap the current selection in an anchor span. Returns the span or null.
  function wrapSelection(anchorId) {
    var sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    var range = sel.getRangeAt(0);
    var exact = sel.toString();
    if (!exact || !exact.trim()) return null;
    var ctx = getContext(range);
    var span = el("span", NS + "-anchor");
    span.setAttribute("data-" + NS + "-id", anchorId);
    try {
      range.surroundContents(span);
    } catch (e) {
      // Selection spans element boundaries; fall back to extract/insert.
      try {
        var frag = range.extractContents();
        span.appendChild(frag);
        range.insertNode(span);
      } catch (e2) { return null; }
    }
    sel.removeAllRanges();
    return { span: span, exact: exact, prefix: ctx.prefix, suffix: ctx.suffix };
  }

  // Re-locate a stored anchor by exact text + context; wrap it. Returns span or null.
  function relocate(anchor) {
    if (!anchor.exact) return null;
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var node;
    var needles = [anchor.exact];
    while ((node = walker.nextNode())) {
      var idx = node.nodeValue.indexOf(anchor.exact);
      if (idx === -1) continue;
      // Soft context check: prefix/suffix should roughly match if present.
      if (anchor.prefix) {
        var before = node.nodeValue.slice(Math.max(0, idx - CTX), idx);
        if (before && anchor.prefix.slice(-8) && before.slice(-8) !== anchor.prefix.slice(-8)) continue;
      }
      var range = document.createRange();
      range.setStart(node, idx);
      range.setEnd(node, idx + anchor.exact.length);
      var span = el("span", NS + "-anchor");
      span.setAttribute("data-" + NS + "-id", anchor.id);
      try {
        range.surroundContents(span);
      } catch (e) {
        try { var f = range.extractContents(); span.appendChild(f); range.insertNode(span); }
        catch (e2) { continue; }
      }
      return span;
    }
    return null;
  }

  function bindAnchorClicks() {
    document.body.addEventListener("click", function (e) {
      var t = e.target.closest ? e.target.closest("." + NS + "-anchor") : null;
      if (!t) return;
      var id = t.getAttribute("data-" + NS + "-id");
      if (id) { openPanel(); selectThread(id); }
    });
  }

  // ---------- selection button ----------
  var selBtn;
  function setupSelectionButton() {
    selBtn = el("button", null, "💬 Comment");
    selBtn.id = NS + "-selbtn";
    document.body.appendChild(selBtn);
    selBtn.addEventListener("mousedown", function (e) { e.preventDefault(); }); // keep selection
    selBtn.addEventListener("click", onSelBtnClick);
    document.addEventListener("mouseup", function () {
      setTimeout(maybeShowSelBtn, 10);
    });
    document.addEventListener("keyup", function (e) {
      if (e.key === "Escape") hideSelBtn();
    });
  }
  function maybeShowSelBtn() {
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) { hideSelBtn(); return; }
    // Don't offer to comment inside our own panel.
    var anchorNode = sel.anchorNode;
    if (anchorNode && anchorNode.parentElement && anchorNode.parentElement.closest("#" + NS + "-panel")) { hideSelBtn(); return; }
    var range = sel.getRangeAt(0);
    var rect = range.getBoundingClientRect();
    selBtn.style.left = (rect.left + rect.width / 2 + window.scrollX) + "px";
    selBtn.style.top = (rect.top + window.scrollY) + "px";
    selBtn.style.display = "block";
  }
  function hideSelBtn() { if (selBtn) selBtn.style.display = "none"; }

  function onSelBtnClick() {
    var anchorId = uid();
    var wrapped = wrapSelection(anchorId);
    hideSelBtn();
    if (!wrapped) return;
    threadsById[anchorId] = {
      anchor: { id: anchorId, exact: wrapped.exact, prefix: wrapped.prefix, suffix: wrapped.suffix, selector: "" },
      comments: []
    };
    order.push(anchorId);
    openPanel();
    selectThread(anchorId);
    focusComposer(anchorId);
  }

  // ---------- panel ----------
  var panel, list, composer, composerAnchorId, composerText, composerErr;
  function buildPanel() {
    panel = el("div"); panel.id = NS + "-panel";
    var head = el("div"); head.id = NS + "-head";
    head.appendChild(el("span", null, "Comments"));
    var close = el("button", null, "✕");
    close.setAttribute("aria-label", "Close comments");
    close.addEventListener("click", closePanel);
    head.appendChild(close);
    panel.appendChild(head);
    list = el("div"); list.id = NS + "-list";
    panel.appendChild(list);
    document.body.appendChild(panel);
  }
  function openPanel() { panelOpen = true; panel.classList.add(NS + "-open"); }
  function closePanel() {
    panelOpen = false; panel.classList.remove(NS + "-open");
    clearActiveAnchor();
  }

  function clearActiveAnchor() {
    activeAnchorId = null;
    var prev = document.querySelectorAll("." + NS + "-anchor." + NS + "-active");
    for (var i = 0; i < prev.length; i++) prev[i].classList.remove(NS + "-active");
  }

  function selectThread(anchorId) {
    clearActiveAnchor();
    activeAnchorId = anchorId;
    var span = document.querySelector("." + NS + "-anchor[data-" + NS + '-id="' + anchorId + '"]');
    if (span) span.classList.add(NS + "-active");
    renderList();
  }

  function flashAnchor(anchorId) {
    var span = document.querySelector("." + NS + "-anchor[data-" + NS + '-id="' + anchorId + '"]');
    if (!span) return;
    span.scrollIntoView({ behavior: "smooth", block: "center" });
    span.classList.remove(NS + "-anchor-flash");
    void span.offsetWidth; // restart animation
    span.classList.add(NS + "-anchor-flash");
  }

  function renderList() {
    list.innerHTML = "";
    if (order.length === 0) {
      list.appendChild(el("div", NS + "-empty", "No comments yet. Select any text on the page to leave one."));
      return;
    }
    for (var i = 0; i < order.length; i++) {
      list.appendChild(renderThread(order[i]));
    }
  }

  function renderThread(anchorId) {
    var thread = threadsById[anchorId];
    var box = el("div", NS + "-thread" + (anchorId === activeAnchorId ? " " + NS + "-active" : ""));
    var anchored = !!document.querySelector("." + NS + "-anchor[data-" + NS + '-id="' + anchorId + '"]');
    if (!anchored) box.appendChild(el("span", NS + "-orphan", "⚠ orphaned — text changed"));
    var quote = el("div", NS + "-quote", "“" + esc(thread.anchor.exact).slice(0, 90) + "”");
    quote.title = esc(thread.anchor.exact);
    quote.addEventListener("click", function () { flashAnchor(anchorId); });
    box.appendChild(quote);

    var resolved = thread.comments.length && thread.comments[0].resolved;
    for (var i = 0; i < thread.comments.length; i++) {
      box.appendChild(renderComment(thread.comments[i], i > 0));
    }
    if (resolved) box.appendChild(el("div", NS + "-meta", "✓ Resolved"));

    var actions = el("div", NS + "-actions");
    var reply = el("button", null, "Reply");
    reply.addEventListener("click", function () { focusComposer(anchorId); });
    actions.appendChild(reply);
    if (thread.comments.length) {
      var res = el("button", null, resolved ? "Reopen" : "Resolve");
      res.addEventListener("click", function () { toggleResolve(anchorId); });
      actions.appendChild(res);
    }
    box.appendChild(actions);

    if (composerAnchorId === anchorId) box.appendChild(buildComposer(anchorId));
    return box;
  }

  function renderComment(c, isReply) {
    var div = el("div", NS + "-c" + (isReply ? " " + NS + "-reply" : ""));
    var meta = el("div", NS + "-meta");
    meta.appendChild(el("b", null, displayName(c.author_email)));
    meta.appendChild(document.createTextNode(" · " + relTime(c.created_at)));
    div.appendChild(meta);
    div.appendChild(el("div", NS + "-body", esc(c.body)));
    return div;
  }

  // ---------- composer ----------
  function focusComposer(anchorId) {
    composerAnchorId = anchorId;
    renderList();
    var ta = list.querySelector("." + NS + "-thread ." + NS + "-form textarea");
    if (ta) ta.focus();
  }
  function buildComposer(anchorId) {
    var form = el("div", NS + "-form");
    var ta = el("textarea");
    ta.placeholder = threadsById[anchorId].comments.length ? "Write a reply…" : "Add a comment…";
    form.appendChild(ta);
    var err = el("div", NS + "-err"); err.style.display = "none";
    form.appendChild(err);
    var row = el("div", NS + "-row");
    var cancel = el("button", NS + "-btn " + NS + "-btn-plain", "Cancel");
    cancel.addEventListener("click", function () { composerAnchorId = null; renderList(); });
    var send = el("button", NS + "-btn " + NS + "-btn-primary", "Comment");
    send.addEventListener("click", function () {
      var body = ta.value.trim();
      if (!body) return;
      send.disabled = true; err.style.display = "none";
      submitComment(anchorId, body, function (e) {
        send.disabled = false;
        if (e) { err.textContent = "Couldn't post: " + (e.message || e); err.style.display = "block"; }
      });
    });
    row.appendChild(cancel); row.appendChild(send);
    form.appendChild(row);
    return form;
  }

  function submitComment(anchorId, body, done) {
    var thread = threadsById[anchorId];
    var parent = thread.comments.length ? thread.comments[0].comment_id : "";
    api("postComment", [{
      anchor_id: anchorId,
      exact: thread.anchor.exact,
      prefix: thread.anchor.prefix,
      suffix: thread.anchor.suffix,
      selector: thread.anchor.selector || "",
      parent_id: parent,
      body: body
    }], function (err, res) {
      if (err) { done(err); return; }
      var c = (res && res.comment) || null;
      if (c) {
        thread.comments.push(c);
        composerAnchorId = null;
        renderList();
        updateBadge();
      }
      done(null);
    });
  }

  function toggleResolve(anchorId) {
    var thread = threadsById[anchorId];
    if (!thread.comments.length) return;
    var first = thread.comments[0];
    var next = !first.resolved;
    api("resolveComment", [{ comment_id: first.comment_id, resolved: next }], function (err) {
      if (err) return;
      first.resolved = next;
      var span = document.querySelector("." + NS + "-anchor[data-" + NS + '-id="' + anchorId + '"]');
      if (span) span.classList.toggle(NS + "-resolved", next);
      renderList();
    });
  }

  // ---------- fab + badge ----------
  var fab;
  function buildFab() {
    fab = el("button", null, "💬");
    fab.id = NS + "-fab";
    fab.title = "Comments";
    fab.addEventListener("click", function () { panelOpen ? closePanel() : openPanel(); });
    document.body.appendChild(fab);
    updateBadge();
  }
  function updateBadge() {
    var open = 0;
    for (var i = 0; i < order.length; i++) {
      var t = threadsById[order[i]];
      if (t.comments.length && !t.comments[0].resolved) open++;
    }
    var old = fab.querySelector("." + NS + "-badge");
    if (old) old.remove();
    if (open > 0) fab.appendChild(el("span", NS + "-badge", String(open)));
  }

  // ---------- load existing ----------
  function loadComments() {
    api("getComments", [], function (err, res) {
      if (err || !res || !res.comments) return;
      var rows = res.comments;
      // Group by anchor, preserving first-seen order.
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        var aid = r.anchor_id;
        if (!threadsById[aid]) {
          threadsById[aid] = {
            anchor: { id: aid, exact: r.exact, prefix: r.prefix, suffix: r.suffix, selector: r.selector },
            comments: []
          };
          order.push(aid);
        }
        threadsById[aid].comments.push(r);
      }
      // Try to re-anchor each thread.
      for (var j = 0; j < order.length; j++) {
        var id = order[j];
        var span = relocate(threadsById[id].anchor);
        if (span && threadsById[id].comments.length && threadsById[id].comments[0].resolved) {
          span.classList.add(NS + "-resolved");
        }
      }
      renderList();
      updateBadge();
    });
  }

  // ---------- init ----------
  function init() {
    injectStyles();
    buildPanel();
    buildFab();
    setupSelectionButton();
    bindAnchorClicks();
    loadComments();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
