// Settings page. Writes chrome.storage.sync directly; background.js reacts to
// storage.onChanged, exactly as for clicks and for changes from other devices.

const MAX_ITEMS = chrome.storage.sync.MAX_ITEMS ?? 512;
const $ = (id) => document.getElementById(id);

const LISTS = {
  light: { prefix: "light:", title: "Sites shown light" },
  dark: { prefix: "dark:", title: "Sites shown dark" },
};

// Same host rules as matchPattern() in background.js.
function siteFromInput(value) {
  const v = value.trim();
  if (!v) return null;
  if (/^file:/i.test(v)) return "file://";
  try {
    const host = new URL(v.includes("://") ? v : `http://${v}`).hostname;
    return /^[a-z0-9.-]+$/i.test(host) || /^\[[0-9a-f:.]+\]$/i.test(host) ? host : null;
  } catch {
    return null;
  }
}

function sitesWith(all, prefix) {
  return Object.keys(all)
    .filter((k) => k.startsWith(prefix) && all[k] === true)
    .map((k) => k.slice(prefix.length))
    .sort();
}

function renderList(listEl, emptyEl, sites, prefix) {
  listEl.replaceChildren(
    ...sites.map((site) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = site;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.addEventListener("click", () => chrome.storage.sync.remove(prefix + site));
      li.append(name, remove);
      return li;
    }),
  );
  emptyEl.hidden = sites.length > 0;
}

let activePrefix = "light:";

async function render() {
  const all = await chrome.storage.sync.get(null);
  const defaultLight = all.default === "light";
  const active = defaultLight ? LISTS.dark : LISTS.light;
  const inactive = defaultLight ? LISTS.light : LISTS.dark;
  activePrefix = active.prefix;

  for (const radio of document.querySelectorAll('input[name="default"]')) {
    radio.checked = radio.value === (defaultLight ? "light" : "dark");
  }
  const activeSites = sitesWith(all, active.prefix);
  const inactiveSites = sitesWith(all, inactive.prefix);
  $("active-title").textContent = `${active.title} (${activeSites.length})`;
  $("inactive-title").textContent = `${inactive.title}, used when the default is ${defaultLight ? "dark" : "light"} (${inactiveSites.length})`;
  renderList($("active-list"), $("active-empty"), activeSites, active.prefix);
  renderList($("inactive-list"), $("inactive-empty"), inactiveSites, inactive.prefix);
  $("usage").textContent = `${Object.keys(all).length} of ${MAX_ITEMS} sync entries used. Settings sync with Vivaldi Sync.`;
}

function showError(message) {
  $("add-error").textContent = message;
  $("add-error").hidden = !message;
}

for (const radio of document.querySelectorAll('input[name="default"]')) {
  radio.addEventListener("change", () => chrome.storage.sync.set({ default: radio.value }));
}

$("add").addEventListener("submit", async (e) => {
  e.preventDefault();
  const site = siteFromInput($("add-site").value);
  if (!site) return showError("This is not a valid site. Enter a host name, for example example.com.");
  try {
    await chrome.storage.sync.set({ [activePrefix + site]: true });
    $("add-site").value = "";
    showError("");
  } catch (err) {
    showError(`Could not save: ${err.message}`);
  }
});

$("reload").addEventListener("click", async () => {
  for (const tab of await chrome.tabs.query({})) {
    if (!tab.discarded && /^(https?|file):/.test(tab.url || "")) chrome.tabs.reload(tab.id);
  }
});

chrome.storage.onChanged.addListener((_changes, area) => area === "sync" && render());
render();
