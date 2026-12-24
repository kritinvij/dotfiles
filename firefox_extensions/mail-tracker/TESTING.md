# Testing ReadSignal

## Automated (about 20 seconds)

```sh
npm install        # once
npm test           # Worker API, simulated Gmail, background script: 47 tests
npm run lint       # Mozilla's extension linter
```

The Gmail suite runs on a fake page built from the class names the script targets. It proves the logic, not that Gmail still uses those names. The live checklist below covers that.

## Live Gmail checklist (about 15 minutes)

You need the Worker deployed, the extension loaded, and a second address you can read (call it B). Open the popup between steps to watch the counts.

| # | Do this | Expect |
|---|---|---|
| 1 | Open a new compose window. | A "◉ Tracking" button sits right of Send. |
| 2 | Write to B with subject "RS test 1", add a link, then send. | The popup lists "RS test 1" as "✓ Not opened". |
| 3 | Open Sent and view the message. | Badge above the body: "✓ Sent, not opened yet". The count does **not** go up: your own view is filtered. |
| 4 | Go back to the Sent list. | The "RS test 1" row shows a grey "✓ Sent" chip. |
| 5 | Open the email as B in another browser or your phone, wait 1 minute, reload Sent. | The row's chip turns green: "✓✓ Read". |
| 6 | (Only with notifications on in Settings.) Click the "Email opened" alert. | Gmail jumps to the thread, or to a Sent search for it. |
| 7 | As B, click the link. | It lands on the right page. Within 1 minute the chip and popup show "★ Clicked" / "★ Engaged". |
| 8 | Click the email in the popup. | The timeline lists the open and the click, with the link URL. |
| 9 | Start an email to B, click Send with an empty subject so Gmail asks to confirm, cancel, then toggle "○ Not tracking" and send. | B's copy has no tracked links, and View original shows no `/mtpx/` image. |
| 10 | Reply to "RS test 1" as yourself. | In the reply's View original, the only `/mtpx/` image has a new id. "RS test 1" gets no extra open. |
| 11 | Open a marketing email in your inbox. | A red "ReadSignal blocked N trackers" badge, if it had a known tracker. |
| 12 | As B, reply to "RS test 1". Look at your inbox while the reply is unread. | Within 1 minute the chip says "↩ Replied", in Inbox and Sent. |
| 13 | New compose, add B, hover B's chip for half a second. | A card above the chip: "Read 1 of 2 emails", usual open time, "Replied to 1". |
| 14 | In a compose window, press Alt+Shift+T. | The toggle flips and a toast says which state it's in. |
| 15 | In the popup, set an email to "Follow up: 1d". | 24 to 96 hours later, if B hasn't replied, a "No reply after 1 day" notification. |

If step 1 or 4 fails, Gmail's markup has changed. Update `SEND_SELECTOR`, `BODY_SELECTOR`, or the `tr.zA` / `span.bog` selectors in `extension/content/gmail.js`, then add the new markup to `test/gmail.test.mjs`.
