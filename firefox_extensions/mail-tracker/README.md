# ReadSignal

Firefox extension plus a Cloudflare Worker that tracks opens and link clicks on mail you send from personal Gmail.

## Features

| Feature | How it works |
|---|---|
| Open tracking | A 1x1 image from your Worker goes at the top of the email at send time, so Gmail's clipping of long emails can't hide it. |
| Link click tracking | Links are rewritten to `/mtc/<id>/<n>` and redirect to the original URL. |
| Per-email toggle | A "Tracking" button sits next to Send. Turning it off removes anything already injected. |
| Quoted-pixel cleanup | Replies drop the quoted pixel of earlier tracked mail, so old emails don't get false opens. |
| No signature | Nothing visible is added to the email. |
| Self-send skip | Emails sent only to yourself aren't tracked. |
| Self-open filter | Your own views of sent mail are blocked, plus a 20 s server-side grace window. |
| Notifications | Off by default. When on, the background checks every minute and alerts on new human opens and clicks. |
| Unopened reminder | Notifies once if an email is still unopened after N hours (default 48). |
| Status in Gmail | List rows (Sent, Inbox, labels, search) get a chip: ✓ Sent, ✓✓ Read, ★ Clicked, ↩ Replied. Opening your sent email shows a badge with counts and times. |
| Dashboard | The toolbar popup lists tracked emails, open rate, filter, and "Stop tracking". |
| Per-email timeline | Click an email in the popup to see each open and click, and per-link click totals. |
| Tracker blocking | Tracking pixels in mail you receive are blocked, with a badge showing the count. |
| Bot filtering | Scanner clicks (bot user agents, cloud networks, clicks within 30 s of send, several links in 3 s) and Apple Mail prefetch opens are flagged and left out of counts and alerts. |
| Honeypot link | Optional invisible link. Anything that follows it, and any click around it, is a scanner. Off by default. |
| Engagement level | Each email is ranked: not opened, opened, re-opened, engaged (a human click), replied. |
| UTM tags | Optional `utm_source`, `utm_medium`, `utm_campaign` on tracked links, only for domains you list. |
| Click-to-open alerts | Clicking a notification opens that email's thread in Gmail. |
| Recipient insights | Hover a recipient in compose: open rate, usual time to open, reply rate, and the hour they usually open. Uses one-to-one emails first. |
| Reply detection | Unread inbox rows and open threads are checked for a reply from a recipient after the send. The email becomes "↩ Replied", the top engagement level. |
| Follow-up reminders | A notification if no reply arrives after N days (default 3). Change or mute it per email in the popup. |
| Popup filters | All, awaiting reply, engaged or replied, not opened. |
| Keyboard shortcut | Alt+Shift+T turns tracking on or off for the email you're writing. |
| Dark mode | Popup, settings, and the insights card follow the system theme. |

## Known limits

1. Gmail fetches images through its proxy, so the device type is usually `gmail-proxy`, not mobile or desktop.
2. Gmail caches images, so repeat opens by the same reader may not all be counted.
3. Apple Mail Privacy Protection and corporate link scanners can create false opens and clicks.
4. Readers who block images are never counted as opened.
5. Sent-list rows carry no message id, so checkmarks match on subject plus a shared recipient. Two tracked emails with the same subject to the same person show the newest one. Only the latest 200 tracked emails are matched.
6. Gmail's DOM changes without notice. The selectors are in `extension/content/gmail.js` (`SEND_SELECTOR`, `BODY_SELECTOR`).
7. Tracker blocking is heuristic (known paths plus tiny images), so it misses some trackers.
8. Read time and scroll depth are probably not measurable: Gmail's proxy is reported to fetch every image when an email opens. Each email carries an end marker image after your text so this can be tested (see `TESTING.md`); the Worker answers it but doesn't record it yet.
9. Bot rules are heuristics. A person behind a cloud VPN can be flagged; a careful scanner can pass.
10. Gmail proxy opens can't be split by recipient: one email body goes to everyone on it.
11. Reply detection reads Gmail's list and thread markup and its English or day-first date titles. Replies read only on your phone are missed until you open that thread on desktop.

## Setup (about 15 minutes)

### 1. Deploy the Worker

```sh
cd worker
npx wrangler login
npx wrangler d1 create readsignal          # paste the printed database_id into wrangler.toml
npx wrangler d1 execute readsignal --remote --file schema.sql   # upgrading? run the migrations/ files newer than your version instead
openssl rand -hex 32                       # copy this value as your token
npx wrangler secret put API_TOKEN          # paste the token
npx wrangler deploy                        # note the https://readsignal.<you>.workers.dev URL
```

### 2. Load the extension

1. Open `about:debugging#/runtime/this-firefox` and click **Load Temporary Add-on**.
2. Pick `extension/manifest.json`. The settings page opens.
3. Enter the Worker URL and token, then click **Save**.
4. Reload Gmail.

A temporary add-on disappears when Firefox restarts. To keep it, sign it as an unlisted add-on: `npx web-ext sign --channel unlisted` with AMO API keys.

### Tests

See `TESTING.md`: `npm test` runs 47 automated tests, and a 10-minute checklist covers live Gmail.

### Local Worker testing

```sh
cd worker
printf 'API_TOKEN=localtest\n' > .dev.vars
npx wrangler d1 execute readsignal --local --file schema.sql
npx wrangler dev --local
```

## API

All `/api/*` routes need `Authorization: Bearer <API_TOKEN>`.

| Route | Purpose |
|---|---|
| `GET /mtpx/<id>.gif` | Pixel. Records an open. |
| `GET /mtc/<id>/<n>` | Records a click and redirects to stored link `n`. |
| `POST /api/emails` | Registers or updates `{id, subject, recipients, links}`. |
| `GET /api/emails` | Lists emails with open and click counts. |
| `GET /api/emails/<id>` | Gets one email with its events. |
| `DELETE /api/emails/<id>` | Deletes an email and its events. |
| `GET /api/events?since_id=N` | Lists new events, used for notifications. |
| `GET /mtc/<id>/h` | Honeypot link. Flags nearby clicks as bots. |
| `POST /api/emails/<id>/reply` | Records a reply `{ts, from}`. The earliest one wins. |
| `GET /api/recipients?emails=a,b` | Per-recipient history for the insights card. |

## Privacy

No IP addresses are stored, only the network owner name (for example "Google LLC") for bot filtering. Recipients are stored only for the dashboard. Tracking people without consent may be unlawful under GDPR and ePrivacy rules where they live. Use this only on personal mail, not on Coursera accounts.
