// AdHush for JioHotstar: mutes, skips and fast-forwards ads, auto-skips intros and recaps,
// and adds night mode and a dialogue booster. Settings come from the popup.
(() => {
  "use strict";

  // SIGNALS: tune these when detection misses or false-positives.
  // Unverified against the live site. Inspect the player in DevTools to confirm.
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
    // (b2) Exact data-testid values. Seen live on jiohotstar.com 2026-12: ad overlay with "1 of 4 · 00:04", no "Ad" text.
    adTestIds: ["ad-info", "ad-head", "ad-details"],
    // (c) aria-label rule, checked only inside player containers.
    ariaLabelPattern: /\bad\b/i,
    playerSelector: '[class*="player" i], [data-testid*="player" i]',
    // The player's own unmute button. Seen live on hotstar.com 2026-12: data-testid "volume", aria-label "Unmute" while muted.
    unmuteButtonSelector: 'button[data-testid="volume"][aria-label="Unmute"]',
    // Buttons the extension clicks. Binge buttons must sit inside a player container.
    // Next Episode is never clicked: it is always laid out in the player, and the user starts episodes.
    skipAdPattern: /^Skip Ads?$/i,
    bingePattern: /^(Skip Intro|Skip Recap|Skip Credits)$/i,
  };

  const TAG = "[adhush]";
  const THROTTLE_MS = 200;
  const POLL_MS = 500;
  const CLICK_COOLDOWN_MS = 1500;
  // Fallback rates, highest first. Browsers may cap playbackRate below 40, so a rejected rate drops the cap.
  const FAST_RATES = [40, 16, 8, 4];
  let rateCap = FAST_RATES[0];
  // Fast-forward keeps at least this many real seconds of ad left, so it slows to 1x before the end.
  const EASE_OUT_S = 0.5;
  // Longer videos are treated as the show, never fast-forwarded.
  const MAX_AD_S = 180;
  // How long after an ad ends the extension keeps resuming a paused show.
  const RESUME_WINDOW_MS = 6000;
  // An ad counts as frozen when it sits this close to its end without moving for STALL_MS.
  const STALL_TAIL_S = 0.5;
  const STALL_MS = 1000;
  const SILENCE_LIMIT_MS = 4000;
  // A mute within this long after a click or key press counts as the user's choice.
  const GESTURE_WINDOW_MS = 1000;
  // Ad labels blink between ads in a pod, so content must be ad-free this long before unmuting.
  const AD_QUIET_MS = 1500;

  const settings = { ...HAM_DEFAULTS };

  let adActive = false;
  let activeSignal = null;
  let lastAdSeenAt = -Infinity;
  let lastGestureAt = -Infinity;
  let adEndedAt = -Infinity;
  // video -> { prior, expected, userChanged, priorRate, fastRate }. Holds state only for the current ad.
  const tracked = new Map();
  const hooked = new WeakSet();
  // Auto-unmute attempts per video since content last started (ad end or new load).
  // The player can re-mute a fresh title, so a few retries are allowed. They stop after
  // UNMUTE_WINDOW_MS or an m key press, so a later mute with m is never undone.
  // One try only: the player or Firefox may undo the unmute, and more tries only loop.
  const MAX_UNMUTE_TRIES = 1;
  const UNMUTE_WINDOW_MS = 15000;
  let unmuteTries = new WeakMap();
  let contentStartAt = 0;
  let muteKeyPressed = false;
  // Videos where Firefox paused playback after a script unmute (autoplay policy).
  let unmuteBlocked = new WeakSet();

  for (const type of ["pointerdown", "keydown"]) {
    document.addEventListener(type, () => { lastGestureAt = performance.now(); }, { capture: true });
  }

  // The player's own m (mute) and f (fullscreen) shortcuts re-render the player and can flip mute.
  // For a moment after them the extension leaves mute alone, so it never fights the user.
  const HANDS_OFF_MS = 1500;
  let handsOffUntil = -Infinity;
  const handsOff = () => performance.now() < handsOffUntil;
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "m" || e.key === "M") muteKeyPressed = true;
    if (e.key === "m" || e.key === "M" || e.key === "f" || e.key === "F") {
      handsOffUntil = performance.now() + HANDS_OFF_MS;
    }
  }, { capture: true });
  document.addEventListener("fullscreenchange", () => {
    handsOffUntil = performance.now() + HANDS_OFF_MS;
  });

  // True once the user has clicked or pressed a key on this page load.
  function hasUserActivation() {
    return navigator.userActivation ? navigator.userActivation.hasBeenActive : lastGestureAt > -Infinity;
  }

  function isVisible(el) {
    return el.getClientRects().length > 0;
  }

  // ---------- UI helpers ----------

  function toast(message) {
    const host = document.fullscreenElement || document.body;
    if (!host) return;
    const el = document.createElement("div");
    el.textContent = message;
    Object.assign(el.style, {
      position: "fixed", bottom: "24px", left: "50%", transform: "translateX(-50%)",
      zIndex: "2147483647", background: "rgba(0,0,0,.85)", color: "#fff",
      padding: "8px 14px", borderRadius: "6px", font: "14px system-ui, sans-serif",
      pointerEvents: "none",
    });
    host.appendChild(el);
    setTimeout(() => el.remove(), 5000);
  }

  // Returns the clickable ancestor of the first visible short-text element matching pattern.
  function findButton(pattern, insidePlayer) {
    for (const el of document.querySelectorAll('button, [role="button"], a, div, span')) {
      const text = (el.textContent || "").trim();
      if (!text || text.length >= SIGNALS.maxTextLength || !pattern.test(text)) continue;
      if (!isVisible(el)) continue;
      if (insidePlayer && !el.closest(SIGNALS.playerSelector)) continue;
      return el.closest('button, [role="button"], a') || el;
    }
    return null;
  }

  // One global cooldown stops double clicks while the player animates the button away.
  let lastClick = -Infinity;
  function clickOnce(el, why) {
    const now = performance.now();
    if (now - lastClick < CLICK_COOLDOWN_MS) return;
    lastClick = now;
    console.debug(TAG, "clicking", why);
    el.click();
  }

  // ---------- Ads ----------

  // Returns a description of the first matching signal, or null.
  function findAdSignal() {
    for (const id of SIGNALS.adTestIds) {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (el && isVisible(el)) return `data-testid "${id}"`;
    }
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

  // A mute change right after a click or key press is the user's; respect it for this ad.
  // Any other change is the player resetting mute on a new ad, so the next check re-mutes.
  function syncUserChange(video, state) {
    if (video.muted === state.expected || state.userChanged) return;
    if (performance.now() - lastGestureAt < GESTURE_WINDOW_MS) {
      state.userChanged = true;
      state.expected = video.muted;
      console.debug(TAG, "user changed mute during ad, leaving it alone");
    } else {
      console.debug(TAG, "player changed mute during ad, re-muting");
    }
  }

  function hookVideo(video) {
    if (hooked.has(video)) return;
    hooked.add(video);
    video.addEventListener("volumechange", () => {
      const state = tracked.get(video);
      if (state) syncUserChange(video, state);
      if (adActive) return;
      if (!video.muted) unmuteBlocked.delete(video);
    });
    // A new episode or movie must start audible, so a mute from the last title never carries over.
    for (const type of ["loadstart", "emptied"]) {
      video.addEventListener(type, () => {
        unmuteTries.delete(video);
        contentStartAt = performance.now();
        muteKeyPressed = false;
        unmuteBlocked.delete(video);
        scheduleCheck();
      });
    }
    video.addEventListener("playing", scheduleCheck);
    // timeupdate fires about every 250 ms, finer than the main loop, so the ease-out stays on time.
    video.addEventListener("timeupdate", () => {
      const state = tracked.get(video);
      if (adActive && settings.adFastForward && state) fastForward(video, state);
    });
  }

  // Unmutes playing content the player started muted, unless the user muted it.
  function applyAutoUnmute() {
    if (performance.now() - lastAdSeenAt < AD_QUIET_MS || handsOff()) return;
    if (muteKeyPressed || performance.now() - contentStartAt > UNMUTE_WINDOW_MS) return;
    for (const video of document.querySelectorAll("video")) {
      hookVideo(video);
      if (video.paused || !video.muted || (unmuteTries.get(video) || 0) >= MAX_UNMUTE_TRIES || unmuteBlocked.has(video)) continue;
      console.debug(TAG, "content playing muted, unmuting");
      // The player's own button keeps its icon and internal mute state in step with the video.
      const unmuteBtn = document.querySelector(SIGNALS.unmuteButtonSelector);
      if (unmuteBtn) unmuteBtn.click();
      else video.muted = false;
      unmuteTries.set(video, (unmuteTries.get(video) || 0) + 1);
      // Firefox may pause media that a script unmutes without a user gesture.
      setTimeout(() => {
        if (!video.paused) return;
        unmuteBlocked.add(video);
        video.muted = true;
        video.play().catch(() => {});
        toast("Firefox blocked auto-unmute. Click the video once to allow it.");
      }, 300);
    }
  }

  // Raises playbackRate instead of seeking, so the player never sees a seek past the ad.
  function fastForward(video, state) {
    // Live streams cannot run ahead of the live edge, so speeding them only stalls.
    if (!Number.isFinite(video.duration)) {
      if (!state.loggedNoDuration) {
        state.loggedNoDuration = true;
        console.debug(TAG, "fast-forward skipped, duration =", video.duration, "src =", video.currentSrc);
      }
      return;
    }
    // Ease toward 1x near the end. At 16x Firefox stalls a few frames short of `ended`,
    // and the player never hands back to the show (seen live: t=14.917 of 15.0, fully buffered).
    const remaining = video.duration - video.currentTime;
    // The show's own video waits beside the ad; only a short, playing video is the ad.
    if (video.paused || video.duration > MAX_AD_S) return;
    const want = Math.floor(Math.max(1, Math.min(rateCap, remaining / EASE_OUT_S)));
    if (state.fastRate === want && video.playbackRate === want) return;
    for (const rate of [want, ...FAST_RATES.filter((r) => r < want)]) {
      try {
        video.playbackRate = rate;
        state.fastRate = rate;
        console.debug(TAG, "fast-forward rate", rate, "remaining =", remaining.toFixed(2));
        return;
      } catch {
        // Browser rejected this rate; remember it as too high and try the next lower one.
        rateCap = Math.min(rateCap, rate - 1);
      }
    }
  }

  // An ad frozen a few frames before its end never fires `ended`, and the player waits forever.
  // First nudge currentTime to the end; if still stuck, send the `ended` event the player waits for.
  function unstickAdEnd(video, state) {
    const remaining = video.duration - video.currentTime;
    if (video.paused || video.ended || video.duration > MAX_AD_S || !(remaining < STALL_TAIL_S)) {
      state.stallSince = null;
      state.stallStep = 0;
      return;
    }
    const now = performance.now();
    if (state.stallT !== video.currentTime || state.stallSince === null) {
      state.stallT = video.currentTime;
      state.stallSince = now;
      return;
    }
    if (now - state.stallSince < STALL_MS) return;
    state.stallSince = now;
    state.stallStep = (state.stallStep || 0) + 1;
    if (state.stallStep === 1) {
      console.debug(TAG, "ad frozen at", video.currentTime.toFixed(3), "of", video.duration.toFixed(3), "- nudging to end");
      video.currentTime = video.duration;
    } else if (state.stallStep === 2) {
      console.debug(TAG, "ad still frozen, sending ended event");
      video.dispatchEvent(new Event("ended"));
    }
  }

  function applyAdState() {
    for (const video of document.querySelectorAll("video")) {
      hookVideo(video);
      let state = tracked.get(video);
      if (!state) {
        state = {
          prior: video.muted, expected: video.muted, userChanged: false,
          priorRate: video.playbackRate, fastRate: null,
        };
        tracked.set(video, state);
      } else {
        syncUserChange(video, state);
      }
      if (settings.adFastForward) fastForward(video, state);
      unstickAdEnd(video, state);
      // Skip if already muted or the user changed mute; this prevents re-mute loops.
      if (!settings.adMute || state.userChanged || video.muted || handsOff()) continue;
      state.expected = true;
      video.muted = true;
    }

    if (settings.adSkip) {
      const skip = findButton(SIGNALS.skipAdPattern, false);
      if (skip) clickOnce(skip, "Skip Ad");
    }
  }

  function restoreAll() {
    for (const [video, state] of tracked) {
      if (state.fastRate !== null && video.playbackRate === state.fastRate) {
        video.playbackRate = state.priorRate;
      }
      if (settings.autoUnmute) {
        // Unmuting a paused video can make Firefox refuse audible play(); applyAutoUnmute
        // unmutes it once it is playing. Every switch back to content unmutes regardless of the user.
        if (!video.paused) video.muted = false;
        console.debug(TAG, "ad ended, unmute", video.paused ? "deferred until playing" : "now");
      } else {
        video.muted = state.prior;
        console.debug(TAG, "ad ended, restored muted =", state.prior);
      }
    }
    tracked.clear();
    resetUserMute();
    adEndedAt = performance.now();
  }

  // The player sometimes leaves the show paused after an ad. Resume it for a short window,
  // unless the user clicked or pressed a key since the ad ended (that may be their pause).
  function applyResume() {
    const now = performance.now();
    if (now - adEndedAt > RESUME_WINDOW_MS || lastGestureAt > adEndedAt) return;
    for (const video of document.querySelectorAll("video")) {
      if (!video.paused || video.ended || video.readyState < 2) continue;
      // The finished ad video is short; only resume the show's video.
      if (Number.isFinite(video.duration) && video.duration <= MAX_AD_S) continue;
      console.debug(TAG, "show paused after ad, resuming");
      video.play().catch((err) => {
        if (err.name !== "NotAllowedError") return;
        // Firefox blocks audible autoplay; muted play is always allowed, auto-unmute follows.
        video.muted = true;
        video.play().catch(() => {});
      });
    }
  }

  // A manual mute holds only until the next ad/content switch.
  function resetUserMute() {
    unmuteTries = new WeakMap();
    contentStartAt = performance.now();
    muteKeyPressed = false;
    unmuteBlocked = new WeakSet();
  }

  // ---------- Binge mode ----------

  function applyBinge() {
    const button = findButton(SIGNALS.bingePattern, true);
    if (button) clickOnce(button, `binge: "${button.textContent.trim()}"`);
  }

  // ---------- Night mode and dialogue booster ----------

  let audioCtx = null;
  // video -> audio graph. A video can be captured by Web Audio only once, so graphs live forever.
  const graphs = new WeakMap();
  const graphList = new Set();
  let warnedSilence = false;

  function ensureAudioContext() {
    if (!audioCtx) {
      audioCtx = new AudioContext();
      // Autoplay rules keep the context suspended until a user gesture on the page.
      const resume = () => {
        if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      };
      for (const type of ["pointerdown", "keydown"]) {
        document.addEventListener(type, resume, { capture: true });
      }
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function buildGraph(video) {
    const ctx = ensureAudioContext();
    const g = {
      video,
      source: ctx.createMediaElementSource(video),
      analyser: ctx.createAnalyser(),
      // Dialogue: trim low rumble, lift the 1-4 kHz speech band.
      lowShelf: ctx.createBiquadFilter(),
      presence: ctx.createBiquadFilter(),
      // Night: squash loud peaks, then lift everything so quiet speech gets louder.
      compressor: ctx.createDynamicsCompressor(),
      makeup: ctx.createGain(),
      // Safety limiter keeps the boosts from clipping.
      limiter: ctx.createDynamicsCompressor(),
      silentMs: 0,
      lastSample: performance.now(),
    };
    g.lowShelf.type = "lowshelf";
    g.lowShelf.frequency.value = 200;
    g.lowShelf.gain.value = -4;
    g.presence.type = "peaking";
    g.presence.frequency.value = 2500;
    g.presence.Q.value = 0.9;
    g.presence.gain.value = 6;
    g.compressor.threshold.value = -32;
    g.compressor.knee.value = 20;
    g.compressor.ratio.value = 8;
    g.compressor.attack.value = 0.005;
    g.compressor.release.value = 0.3;
    g.makeup.gain.value = 1.8;
    g.limiter.threshold.value = -2;
    g.limiter.knee.value = 0;
    g.limiter.ratio.value = 20;
    g.limiter.attack.value = 0.001;
    g.limiter.release.value = 0.1;
    g.analyser.fftSize = 2048;
    graphs.set(video, g);
    graphList.add(g);
    console.debug(TAG, "audio graph attached");
    return g;
  }

  function wireGraph(g) {
    for (const node of [g.source, g.lowShelf, g.presence, g.compressor, g.makeup, g.limiter]) {
      node.disconnect();
    }
    g.source.connect(g.analyser);
    let tail = g.source;
    if (settings.dialogueBoost) {
      tail.connect(g.lowShelf);
      g.lowShelf.connect(g.presence);
      tail = g.presence;
    }
    if (settings.nightMode) {
      tail.connect(g.compressor);
      g.compressor.connect(g.makeup);
      tail = g.makeup;
    }
    if (tail !== g.source) {
      tail.connect(g.limiter);
      tail = g.limiter;
    }
    tail.connect(audioCtx.destination);
  }

  function rewireAllGraphs() {
    for (const g of graphList) {
      if (g.video.isConnected) wireGraph(g);
      else graphList.delete(g);
    }
  }

  // DRM-protected or cross-origin media reaches Web Audio as silence, so warn instead of failing quietly.
  function checkSilence(g) {
    const now = performance.now();
    const elapsed = now - g.lastSample;
    g.lastSample = now;
    const v = g.video;
    if (v.paused || v.muted || v.volume === 0 || adActive) {
      g.silentMs = 0;
      return;
    }
    const samples = new Float32Array(g.analyser.fftSize);
    g.analyser.getFloatTimeDomainData(samples);
    const silent = samples.every((s) => s === 0);
    g.silentMs = silent ? g.silentMs + elapsed : 0;
    if (g.silentMs < SILENCE_LIMIT_MS || warnedSilence) return;
    warnedSilence = true;
    if (audioCtx.state !== "running") {
      toast("Click the video once to start night mode / dialogue booster.");
      warnedSilence = false;
      g.silentMs = 0;
    } else {
      console.warn(TAG, "audio graph is silent, likely DRM-protected video");
      toast("Audio modes can't process this video (likely DRM). Turn them off and reload.");
    }
  }

  function applyAudio() {
    const wanted = settings.nightMode || settings.dialogueBoost;
    // Capturing a video routes its sound through the AudioContext for good. Before any click or key
    // press the context stays suspended, so the show would play silent. Wait for the first gesture.
    if (wanted && hasUserActivation()) {
      for (const video of document.querySelectorAll("video")) {
        // Wait for playback: by then the user has clicked play, so the context may start.
        if (graphs.has(video) || video.paused || adActive) continue;
        // Never capture an ad's video: a captured video froze just before `ended` in testing.
        // NaN means the show's video has not loaded yet; Infinity (live) is allowed.
        if (Number.isNaN(video.duration) || video.duration <= MAX_AD_S) continue;
        try {
          wireGraph(buildGraph(video));
        } catch (err) {
          console.warn(TAG, "could not attach audio graph", err);
        }
      }
    }
    for (const g of graphList) {
      if (wanted) checkSilence(g);
    }
  }

  // ---------- Main loop ----------

  function check() {
    const signal = findAdSignal();
    if (signal !== null) lastAdSeenAt = performance.now();
    if (signal !== null && !adActive) {
      adActive = true;
      activeSignal = signal;
      resetUserMute();
      console.debug(TAG, "ad started, matched", signal);
    } else if (signal === null && adActive) {
      adActive = false;
      console.debug(TAG, "ad ended, last match was", activeSignal);
      restoreAll();
    }
    if (adActive) applyAdState();
    else {
      if (settings.resumeAfterAd) applyResume();
      if (settings.autoUnmute) applyAutoUnmute();
      if (settings.binge) applyBinge();
    }
    applyAudio();
  }

  // Leading-edge throttle: the first mutation after a quiet spell runs at once, so ads mute
  // within a frame; later bursts coalesce into one check per THROTTLE_MS.
  let pending = null;
  let lastRun = -Infinity;
  function scheduleCheck() {
    if (pending !== null) return;
    const wait = Math.max(0, lastRun + THROTTLE_MS - performance.now());
    pending = setTimeout(() => {
      pending = null;
      lastRun = performance.now();
      check();
    }, wait);
  }

  browser.storage.local.get(HAM_DEFAULTS).then((stored) => {
    Object.assign(settings, stored);
    scheduleCheck();
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (key in settings) settings[key] = newValue;
    }
    if (audioCtx) rewireAllGraphs();
    scheduleCheck();
  });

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
