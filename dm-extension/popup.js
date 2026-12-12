const DEFAULT_SETTINGS = {
  showOverlays: true,
  interceptDownloads: true,
  minImageSize: 160,
  extensions: ["mp4", "mkv", "webm", "mp3", "m4a", "flac", "zip", "rar", "7z", "iso", "deb", "exe", "pdf"],
};

let settings = { ...DEFAULT_SETTINGS };

const toggleOverlay = document.getElementById("toggle-overlay");
const toggleIntercept = document.getElementById("toggle-intercept");
const minImg = document.getElementById("min-img");
const extInput = document.getElementById("ext-input");
const addBtn = document.getElementById("add-btn");
const chipsEl = document.getElementById("chips");

function save() {
  chrome.storage.local.set({ dmSettings: settings });
}

function render() {
  toggleOverlay.checked = settings.showOverlays;
  toggleIntercept.checked = settings.interceptDownloads;
  minImg.value = settings.minImageSize;

  chipsEl.innerHTML = "";
  for (const ext of settings.extensions) {
    const chip = document.createElement("div");
    chip.className = "chip";
    chip.innerHTML = `.${ext} <span data-ext="${ext}">&times;</span>`;
    chip.querySelector("span").addEventListener("click", () => {
      settings.extensions = settings.extensions.filter((e) => e !== ext);
      save();
      render();
    });
    chipsEl.appendChild(chip);
  }
}

addBtn.addEventListener("click", () => {
  const parts = extInput.value
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase().replace(/^\.+/, ""))
    .filter((s) => /^[a-z0-9]{1,8}$/.test(s));
  for (const p of parts) {
    if (!settings.extensions.includes(p)) settings.extensions.push(p);
  }
  extInput.value = "";
  save();
  render();
});

extInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") addBtn.click();
});

toggleOverlay.addEventListener("change", () => {
  settings.showOverlays = toggleOverlay.checked;
  save();
});
toggleIntercept.addEventListener("change", () => {
  settings.interceptDownloads = toggleIntercept.checked;
  save();
});
minImg.addEventListener("change", () => {
  settings.minImageSize = Math.max(32, parseInt(minImg.value || "160", 10));
  save();
});

chrome.storage.local.get(["dmSettings"], (res) => {
  settings = { ...DEFAULT_SETTINGS, ...(res.dmSettings || {}) };
  render();
});