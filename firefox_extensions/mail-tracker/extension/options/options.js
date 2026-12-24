const FIELDS = {
  baseUrl: "",
  token: "",
  trackByDefault: true,
  trackLinks: true,
  blockTrackers: true,
  notify: false,
  remindAfterHours: 48,
  honeypot: false,
  utmEnabled: false,
  utmDomains: "",
  utmSource: "email",
  utmMedium: "email",
  followUpDays: 3,
};
const msg = document.getElementById("msg");

function read(id) {
  const input = document.getElementById(id);
  if (input.type === "checkbox") return input.checked;
  if (input.type === "number") return Number(input.value) || 0;
  return input.value.trim();
}

const saveBtn = document.getElementById("save");
// Saving before stored values load would write unticked boxes for every option, so wait.
saveBtn.disabled = true;

(async () => {
  const s = { ...FIELDS, ...(await browser.storage.sync.get(Object.keys(FIELDS))) };
  for (const [id, v] of Object.entries(s)) {
    const input = document.getElementById(id);
    if (input.type === "checkbox") input.checked = v;
    else input.value = v;
  }
  saveBtn.disabled = false;
})();

saveBtn.addEventListener("click", async () => {
  const values = Object.fromEntries(Object.keys(FIELDS).map((k) => [k, read(k)]));
  values.baseUrl = values.baseUrl.replace(/\/+$/, "");

  if (values.baseUrl) {
    let origin;
    try {
      origin = new URL(values.baseUrl).origin;
      if (!origin.startsWith("https://")) throw new Error();
    } catch {
      msg.textContent = "Worker URL must start with https://";
      return;
    }
    // Custom domains aren't covered by the *.workers.dev host permission, so ask for them here.
    const granted = await browser.permissions.request({ origins: [`${origin}/*`] });
    if (!granted) {
      msg.textContent = "Permission for the Worker URL is needed.";
      return;
    }
  }

  await browser.storage.sync.set(values);
  msg.textContent = "Saved. Reload Gmail to apply.";
});
