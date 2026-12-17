"use strict";

const form = document.getElementById("settings");

browser.storage.local.get(HAM_DEFAULTS).then((settings) => {
  for (const [key, value] of Object.entries(settings)) {
    const box = form.elements[key];
    if (box) box.checked = value;
  }
});

form.addEventListener("change", (event) => {
  const box = event.target;
  if (box.name) browser.storage.local.set({ [box.name]: box.checked });
});
