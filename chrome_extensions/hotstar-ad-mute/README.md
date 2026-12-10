# Hotstar Ad Mute

A Chrome extension (Manifest V3) that mutes the video on JioHotstar while an ad plays. It restores the previous mute state when the ad ends. It has no build step and no dependencies.

Matches `https://www.hotstar.com/*` and `https://www.jiohotstar.com/*`.

## Load unpacked

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked**.
4. Select the `hotstar-ad-mute` folder.
5. Reload any open Hotstar tab.

## How it works

`content.js` checks the page when the DOM changes and every 500 ms. It looks for ad signals. When an ad starts, it mutes each `<video>` and remembers its prior `muted` value. When the ad ends, it restores that value. If you change mute yourself during an ad, the script leaves your choice alone.

## Tweak the signals

All detection rules live in the `SIGNALS` object at the top of `content.js`:

- `textPatterns`: regexes for short text such as "Ad" or "Skip Ads". Only elements with text under `maxTextLength` (20) are checked.
- `attributeSubstrings`: substrings of `class` or `data-testid` (case-insensitive).
- `ariaLabelPattern`: regex for `aria-label`, checked only inside `playerSelector` containers.

Edit a value, then reload the extension at `chrome://extensions` and reload the Hotstar tab.

## Debug

Open DevTools on the Hotstar tab and set the console level to **Verbose**. `console.debug` lines start with `[hotstar-ad-mute]`. They show when an ad starts or ends and which signal matched.

## Caveat

The signals are unverified against the live site. The page structure may differ from what the defaults expect. Play an ad, inspect the ad label and player in DevTools, then adjust `SIGNALS` to match.
