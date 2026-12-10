// Mutes <video> while an ad plays and restores the prior mute state afterwards.
(() => {
  "use strict";

  // SIGNALS: tune these when ad detection misses or false-positives.
  // Unverified against the live site. Inspect an ad in DevTools to confirm.
  const SIGNALS = {
    // (a) Text rules. Only elements with textContent shorter than maxTextLength are checked.
    maxTextLength: 20,
    textPatterns: [
      /^Ad$/i,
      /^Ad\s*\d+\s*(of|\/)\s*\d+$/i,
      /^Ad\s*[·:•-]\s*\d+s?$/i,
      /^Skip Ads?$/i,
    ],
    // (b) Substrings of class or data-testid, matched case-insensitively.
    attributeSubstrings: ["ad-countdown", "ad-label", "ad-badge", "adBreak", "ad-break"],
    // (c) aria-label rule, checked only inside player containers.
    ariaLabelPattern: /\bad\b/i,
    playerSelector: '[class*="player" i], [data-testid*="player" i]',
  };

  const TAG = "[hotstar-ad-mute]";
  const DEBOUNCE_MS = 200;
  const POLL_MS = 500;

  let adActive = false;
  let activeSignal = null;
  // video -> { prior, expected, userChanged }. Holds state only for the current ad.
  const tracked = new Map();
  const hooked = new WeakSet();

  function isVisible(el) {
    return el.getClientRects().length > 0;
  }

  // Returns a description of the first matching signal, or null.
  function findAdSignal() {
    for (const el of document.querySelectorAll("body *")) {
      const text = (el.textContent || "").trim();
      if (text.length > 0 && text.length < SIGNALS.maxTextLength) {
        const pattern = SIGNALS.textPatterns.find((re) => re.test(text));
        if (pattern && isVisible(el)) return `text ${pattern}: "${text}"`;
      }

      const attrs = `${el.getAttribute("class") || ""} ${el.getAttribute("data-testid") || ""}`.toLowerCase();
      const hit = SIGNALS.attributeSubstrings.find((s) => attrs.includes(s.toLowerCase()));
      if (hit && isVisible(el)) return `attribute contains "${hit}"`;
    }

    for (const player of document.querySelectorAll(SIGNALS.playerSelector)) {
      for (const el of [player, ...player.querySelectorAll("[aria-label]")]) {
        const label = el.getAttribute("aria-label") || "";
        if (SIGNALS.ariaLabelPattern.test(label) && isVisible(el)) {
          return `aria-label: "${label}"`;
        }
      }
    }
    return null;
  }

  // A mute change we did not make means the user acted. Respect it for this ad.
  function syncUserChange(video, state) {
    if (video.muted !== state.expected) {
      state.userChanged = true;
      state.expected = video.muted;
      console.debug(TAG, "user changed mute during ad, leaving it alone");
    }
  }

  function hookVideo(video) {
    if (hooked.has(video)) return;
    hooked.add(video);
    video.addEventListener("volumechange", () => {
      const state = tracked.get(video);
      if (state) syncUserChange(video, state);
    });
  }

  function muteAll() {
    for (const video of document.querySelectorAll("video")) {
      hookVideo(video);
      let state = tracked.get(video);
      if (!state) {
        state = { prior: video.muted, expected: video.muted, userChanged: false };
        tracked.set(video, state);
      } else {
        syncUserChange(video, state);
      }
      // Skip if already muted or the user changed mute; this prevents re-mute loops.
      if (state.userChanged || video.muted) continue;
      state.expected = true;
      video.muted = true;
    }
  }

  function restoreAll() {
    for (const [video, state] of tracked) {
      syncUserChange(video, state);
      if (state.userChanged) {
        console.debug(TAG, "ad ended, keeping user's mute choice");
        continue;
      }
      state.expected = state.prior;
      video.muted = state.prior;
      console.debug(TAG, "ad ended, restored muted =", state.prior);
    }
    tracked.clear();
  }

  function check() {
    const signal = findAdSignal();
    if (signal !== null && !adActive) {
      adActive = true;
      activeSignal = signal;
      console.debug(TAG, "ad started, matched", signal);
    } else if (signal === null && adActive) {
      adActive = false;
      console.debug(TAG, "ad ended, last match was", activeSignal);
      restoreAll();
    }
    if (adActive) muteAll();
  }

  // Coalesces bursts of calls into one check per DEBOUNCE_MS, so a busy DOM cannot starve it.
  let pending = null;
  function scheduleCheck() {
    if (pending !== null) return;
    pending = setTimeout(() => {
      pending = null;
      check();
    }, DEBOUNCE_MS);
  }

  new MutationObserver(scheduleCheck).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["class"],
  });
  setInterval(scheduleCheck, POLL_MS);
  scheduleCheck();
})();
