// ReadSignal selector probe. Paste into the Firefox console on mail.google.com.
// Read-only: it changes nothing and reports only counts and pass/fail, never subjects,
// addresses, or message text. The selectors and date parser mirror extension/content/gmail.js.
(() => {
  const SEND = 'div[role="button"].aoO, div[role="button"][data-tooltip^="Send"]';
  const BODY = 'div[contenteditable="true"][g_editable="true"], div[contenteditable="true"][role="textbox"]';
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  function parseGmailDate(raw) {
    if (!raw) return null;
    const s = raw.replace(/[\u202f\u00a0]/g, " ");
    let m = s.match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4}),?\s+(?:at\s+)?(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/);
    let mon, day, year, h, min, ap;
    if (m) [, mon, day, year, h, min, ap] = m;
    else if ((m = s.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4}),?\s+(?:at\s+)?(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/))) {
      [, day, mon, year, h, min, ap] = m;
    } else {
      const t = Date.parse(s);
      return Number.isFinite(t) ? t : null;
    }
    const month = MONTHS[mon.toLowerCase()];
    if (month === undefined) return null;
    let hour = Number(h);
    if (ap) hour = (hour % 12) + (/p/i.test(ap) ? 12 : 0);
    return new Date(Number(year), month, Number(day), hour, Number(min)).getTime();
  }

  function composeRootOf(el) {
    let root = null;
    for (let node = el, i = 0; node && node !== document.body && i < 40; i++, node = node.parentElement) {
      if (!node.querySelectorAll) continue;
      const bodies = node.querySelectorAll(BODY).length;
      if (bodies > 1 || (root && node.querySelector('.a3s:not([contenteditable="true"])'))) break;
      if (bodies === 1) {
        root = node;
        if (node.querySelector('input[name="subjectbox"]')) break;
      }
    }
    return root;
  }

  // Shape of a date title with letters and digits masked, so the format is visible but not the date.
  const shape = (s) => (s || "").replace(/[A-Za-z]/g, "a").replace(/\d/g, "9").replace(/[\u202f\u00a0]/g, "_");
  const all = (sel, root = document) => [...root.querySelectorAll(sel)];

  const sendButtons = all(SEND);
  const composes = sendButtons.map((b) => {
    const root = composeRootOf(b);
    return {
      rootFound: !!root,
      hasBody: !!root?.querySelector(BODY),
      hasSubject: !!root?.querySelector('input[name="subjectbox"]'),
      recipientChips: root
        ? all('[email], [data-hovercard-id*="@"]', root).filter((el) => !el.closest(BODY)).length
        : 0,
      sendButtonInTd: !!b.closest("td"),
    };
  });

  const rows = all("tr.zA");
  const rowDates = rows.map((r) => r.querySelector("td.xW [title], .xW [title]")?.getAttribute("title")).filter(Boolean);
  const gD = all("span.gD[email]");
  const g3 = gD.map((s) =>
    (s.closest('[role="listitem"], .adn, .kv, .gs') || s.parentElement)?.querySelector(".g3[title]")?.getAttribute("title"),
  );

  const report = {
    view: location.hash.split("/")[0] || "(none)",
    accountPath: /^\/mail\/u\/\d+\//.test(location.pathname),
    titleHasAddress: /[\w.+-]+@[\w-]+\.[\w.-]+/.test(document.title),
    compose: { sendButtons: sendButtons.length, bodies: all(BODY).length, details: composes },
    list: {
      rows: rows.length,
      rowsWithSubject: rows.filter((r) => r.querySelector("span.bog")).length,
      unreadRows: all("tr.zA.zE").length,
      rowsWithEmailAttr: rows.filter((r) => r.querySelector("[email]")).length,
      rowsWithDateTitle: rowDates.length,
      rowDatesParsed: rowDates.filter((t) => parseGmailDate(t)).length,
      rowDateShapes: [...new Set(rowDates.map(shape))].slice(0, 3),
    },
    thread: {
      subjectHeading: !!document.querySelector("h2.hP"),
      senderSpans: gD.length,
      senderHeaderMatch: {
        listitem: gD.filter((s) => s.closest('[role="listitem"]')).length,
        adn: gD.filter((s) => s.closest(".adn")).length,
        kv: gD.filter((s) => s.closest(".kv")).length,
        gs: gD.filter((s) => s.closest(".gs")).length,
      },
      senderDatesFound: g3.filter(Boolean).length,
      senderDatesParsed: g3.filter((t) => parseGmailDate(t)).length,
      senderDateShapes: [...new Set(g3.filter(Boolean).map(shape))].slice(0, 3),
      messageBodies: all(".a3s").length,
      proxiedImages: all(".a3s img").filter((i) => (i.getAttribute("src") || "").includes("googleusercontent.com") && i.src.includes("#")).length,
      imagesInBodies: all(".a3s img").length,
    },
  };
  const text = JSON.stringify(report, null, 2);
  console.log(text);
  try {
    copy(text); // Firefox console helper: puts the report on the clipboard
    console.log("ReadSignal probe: report copied to clipboard.");
  } catch {
    console.log("ReadSignal probe: copy the JSON above.");
  }
})();
