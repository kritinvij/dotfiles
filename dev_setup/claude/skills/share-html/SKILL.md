---
name: share-html
description: Share an HTML file inside Google Workspace by bundling it (CSS, JS, images, fonts inlined) and deploying it as a domain-restricted Google Apps Script web app. Use when the user wants to share/publish/host an HTML page, report or dashboard internally, or types /share-html FILE.
---

# share-html

Publishes a local HTML file as a Google Apps Script web app that only signed-in
users of the corp Workspace domain can open. Re-sharing the same file updates the
same URL.

Scripts live next to this file: `${CLAUDE_PLUGIN_ROOT}/skills/share-html/`.

## Prerequisites (one-time, user does these)
- `npm install -g @google/clasp` (3.x or newer; otherwise the script falls back to `npx @google/clasp@3.4.1`)
- `clasp login` with the corp Google account (interactive: suggest `! clasp login`)
- Enable the Apps Script API: https://script.google.com/home/usersettings

## Steps
0. Check prerequisites first: `"${CLAUDE_PLUGIN_ROOT}/skills/share-html/share_html.sh" --check`
   It verifies python3, clasp, network, the clasp login and the Apps Script API, and exits 3 with a `fix:` line for anything missing. Relay each `fix:` to the user. Do not try to log in for them: `clasp login` is interactive, so suggest `! clasp login`. Every real run repeats these checks and publishes nothing if one fails.
1. Always dry-run first to check that every dependency bundles:
   `"${CLAUDE_PLUGIN_ROOT}/skills/share-html/share_html.sh" FILE.html --dry-run`
   - Fix or report any `error:` lines (missing local files, failed CDN fetches). The script refuses to publish an incomplete bundle.
   - Relay `warning:` lines: `fetch('data.json')`, ES-module imports, Workers and local iframes load at runtime and are NOT bundled. Suggest inlining JSON data into a `<script>` tag, or pre-bundling modules with esbuild/vite.
2. Confirm with the user before publishing (it's outward-facing), then run without `--dry-run`.
   Options: `--title "Name"`, `--access DOMAIN|MYSELF|ANYONE` (default DOMAIN), `--keep-remote` (leave CDN links and Google Fonts external instead of inlining; much smaller pages when fonts are involved), `--no-comments` (publish without inline comments). `--access ANYONE` is refused unless `--allow-public` is also passed; only add that when the user explicitly asks for a public page.
3. Return the printed URL. The script also sends an anonymous request to it and reports whether sign-in is required. Exit code 4 means it was published but that check failed (the page may be public): tell the user straight away and point them at Deploy > Manage deployments. Mention that the page renders inside Google's sandboxed iframe with a small banner.

## Inline comments (default on for DOMAIN and MYSELF pages)
Published pages include Google-Docs-style inline comments, like claude.ai artifacts:
- Select any text on the page → a 💬 Comment button appears → the comment anchors to a highlighted span and opens in a right side panel. Others reply in the thread; the first comment in a thread can be resolved/reopened. A 💬 FAB (bottom-right) opens the panel and shows the open-thread count.
- Comments persist across re-publishes via stored text anchors; if the anchored text is edited away, the thread shows as "orphaned" in the panel but stays readable.
- Commenters are identified by their Google account (the app runs as `USER_ACCESSING`), so each viewer sees a one-time Google OAuth consent screen on first open. Comments are stored in a Google Sheet ("share-html comments") created in the publisher's Drive and shared to the domain.
- Comments are automatically disabled for `--access ANYONE` (public pages have no viewer identity — the same rule Anthropic uses for public-link artifacts), or with `--no-comments`.

## When the Artifact tool is unavailable
A hook in this plugin watches for the Artifact tool being refused because the session has no claude.ai login. When that happens, do not retry Artifact, and do not ask whether to try this skill: run step 0 (`--check`) and step 1 (`--dry-run`) for the same HTML file back to back. Then reply once with the combined outcome:
- Relay every `fix:` line from the checks so the user can install what is missing. Never run `clasp login` for them; suggest `! clasp login`.
- If the dry run bundled, say the page is ready and ask for a single confirmation to publish (step 2). Do not bundle this ask into a longer question.
- If the bundle failed, fix or report the `error:`/`warning:` lines per step 1; publish only after the user resolves them and confirms.

The hook only suggests and drives the checks; it never publishes. Publishing always keeps the step-2 confirmation.

## Notes
- The URL's domain comes from the clasp login email. Set `SHARE_HTML_DOMAIN` only to override it.
- If a page's deployment was deleted in the Apps Script UI, the run notices, says so, and creates a new deployment (new URL).
- State per file lives in `~/.share-html/<name>-<hash>/` (`.clasp.json`, `deployment_id`). Delete that folder to start a fresh project/URL.
- Projects are Apps Script files in the user's own Google Drive; list them with `clasp list-scripts` or at https://script.google.com/home.
- Remove a page: `clasp delete-deployment <id>` (URL stops working) or `clasp delete-script` (project gone), run inside that page's state folder.
- Don't publish confidential data (learner/employee PII, unannounced roadmap) with `--access ANYONE`.
