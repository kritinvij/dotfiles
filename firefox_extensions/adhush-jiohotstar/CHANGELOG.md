# Changelog

## 1.0.1 (2026-12-18)

### Changed
- Fast-forward through ads now targets 40x, up from 16x. If the browser rejects a rate, it falls back to lower rates and eases to 1x before the ad ends.
- Auto-unmute runs once per ad end or new load, then stops. It clicks the player's own volume button first, so the player's mute state stays in sync.
- Night mode and dialogue boost attach only after your first click or key press on the page. Before that the browser keeps the audio graph silent.

### Fixed
- The extension no longer interferes with the player's `m` (mute) and `f` (fullscreen) shortcuts. It leaves mute alone for 1.5 seconds after either key or a fullscreen change.
- A mute you make with `m` is no longer undone by auto-unmute.
- A new episode or movie no longer inherits a mute from the previous one.
- Removed the "user muted content" detection that wrongly paused auto-unmute after clicking Next Episode.

### Removed
- The extension no longer clicks Next Episode, Play Next or Watch Next. It clicked the always-present button repeatedly. Skip Intro, Skip Recap and Skip Credits still auto-click.

### Known issues
- After a page refresh with no click or key press, Firefox pauses any script-unmuted video. Content stays muted until you press a key or click unmute.
- Skip Intro can be clicked repeatedly while its button stays on the page.
