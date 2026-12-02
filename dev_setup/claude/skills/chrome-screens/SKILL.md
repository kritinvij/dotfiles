---
name: chrome-screens
description: See what the user has open in Chrome by reading tabs through osascript. Use when the user asks you to look at their screen, a page, a tab, or a Chrome window, or when a task needs the text of a page they already have open. Reads only the <work-email> Chrome profile.
---

# Chrome screens

This skill reads the user's open Chrome tabs through `osascript`. It returns tab titles, URLs, and page text, not pixels. It needs no confirmation because it only reads.

## Setup, done once by the user

1. Chrome > View > Developer > Allow JavaScript from Apple Events.
2. System Settings > Privacy & Security > Automation lets the terminal app control Google Chrome.

## Profile rule

Only read the <work-email> profile. AppleScript windows have no profile property, so the code can't filter by profile. Find that profile's windows by a tab whose title contains <work-email>, such as Gmail. Never read, print, or act on any other window's tabs.

## Commands

List titles and URLs from the <work-email> window only. The loop checks each window's tab titles for the address and returns tabs only from the matching window:

```bash
osascript -e 'tell application "Google Chrome"
  repeat with w in windows
    if (count of (tabs of w whose title contains "<work-email>")) > 0 then return {title, URL} of every tab of w
  end repeat
end tell'
```

Read page text from one tab in that window with `execute javascript`. Match the tab by URL, not by index, because indexes shift:

```bash
osascript -e 'tell application "Google Chrome"
  repeat with w in windows
    if (count of (tabs of w whose title contains "<work-email>")) > 0 then return execute (first tab of w whose URL contains "<fragment>") javascript "document.body.innerText"
  end repeat
end tell'
```

Prefer `innerText` over screenshots. A page that loads late may return empty text, so wait a few seconds and read again.

## Limits

- Pixel screenshots need Screen Recording permission for the terminal app. This is not verified.
- Text inside iframes, canvases, and shadow DOM may not appear in `document.body.innerText`.
- Page text can hold learner or employee data. Quote the minimum, and never paste names, emails, or IDs into a ticket, chat, or document.
