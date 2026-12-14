// Per-Site Dark Mode Switch
//
// This extension never darkens anything itself. Dark mode comes from:
//   1. Vivaldi telling sites "prefers-color-scheme: dark" (sites with a native dark theme)
//   2. Browser Force Dark Mode ("Force a dark theme on all websites" / #enable-force-dark)
//   3. Dark Reader
// For a site switched off here, it turns off all three:
//   1. via chrome.debugger: Emulation.setEmulatedMedia prefers-color-scheme=light
//   2. via chrome.debugger: Emulation.setAutoDarkModeOverride enabled=false
//   3. via <meta name="darkreader-lock"> (lock.js), Dark Reader's official opt-out
//
// Stored in chrome.storage.sync (synced by Vivaldi Sync): "light:<hostname>": true

const PREFIX = "light:";
const LOCK_ID = "dmt-lock";
const PROTOCOL = "1.3";
const LIGHT_MEDIA = { features: [{ name: "prefers-color-scheme", value: "light" }] };

const icons = (name) =>
  Object.fromEntries([16, 32, 48, 128].map((s) => [s, `icons/${name}-${s}.png`]));

function siteOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "http:" || u.protocol === "https:") return u.hostname || null;
    if (u.protocol === "file:") return "file://";
  } catch {}
  return null; // vivaldi://, chrome://, extension pages, or URL hidden from us
}

// Never let one odd synced key break the lock registration for all sites:
// accept only hosts that the URL parser keeps exactly as they are.
function matchPattern(site) {
  if (site === "file://") return "file:///*";
  if (!/^[a-z0-9.-]+$/i.test(site) && !/^\[[0-9a-f:.]+\]$/i.test(site)) return null;
  try {
    return new URL(`http://${site}/`).hostname === site.toLowerCase() ? `*://${site}/*` : null;
  } catch {
    return null;
  }
}

async function isLight(site) {
  if (!site) return false;
  const k = PREFIX + site;
  return (await chrome.storage.sync.get(k))[k] === true;
}

async function lightSites() {
  const all = await chrome.storage.sync.get(null);
  return new Set(
    Object.keys(all)
      .filter((k) => k.startsWith(PREFIX) && all[k] === true)
      .map((k) => k.slice(PREFIX.length)),
  );
}

// A prerendered page fires navigation events for a tab without being shown in it.
const isPrerender = (d) => d.documentLifecycle === "prerender";

// ---- Dark Reader lock: registered for switched-off sites so it runs at document_start

let lockQueue = Promise.resolve();
function syncLockScript() {
  lockQueue = lockQueue
    .then(async () => {
      const matches = [...(await lightSites())].map(matchPattern).filter(Boolean);
      const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [LOCK_ID] });
      if (!matches.length) {
        if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [LOCK_ID] });
        return;
      }
      const script = {
        id: LOCK_ID,
        js: ["lock.js"],
        matches,
        runAt: "document_start",
        allFrames: true, // Dark Reader runs in all frames too
        matchOriginAsFallback: true, // about:blank / srcdoc frames of these sites
        persistAcrossSessions: true,
      };
      if (existing.length) await chrome.scripting.updateContentScripts([script]);
      else await chrome.scripting.registerContentScripts([script]);
    })
    .catch((e) => console.error("Dark Mode Switch: could not register lock script", e));
  return lockQueue;
}

async function injectLock(tabId, frameIds) {
  const target = frameIds ? { tabId, frameIds } : { tabId, allFrames: true };
  try {
    await chrome.scripting.executeScript({ target, files: ["lock.js"] });
  } catch {} // page not scriptable or tab gone
}

// ---- Browser dark mode: per-tab prefers-color-scheme and Force Dark overrides via the debugger

async function setLight(tabId) {
  try {
    await chrome.debugger.attach({ tabId }, PROTOCOL);
  } catch (e) {
    // Chromium reports our own existing session as "Another debugger is already
    // attached"; other extensions or DevTools don't block attaching.
    if (!/already attached/i.test(e.message)) throw e;
  }
  await Promise.all([
    chrome.debugger.sendCommand({ tabId }, "Emulation.setEmulatedMedia", LIGHT_MEDIA),
    chrome.debugger.sendCommand({ tabId }, "Emulation.setAutoDarkModeOverride", { enabled: false }),
  ]);
}

async function clearLight(tabId) {
  // Detaching resets the overrides; clearing first is cheap insurance.
  // All calls fail harmlessly when we are not attached.
  try {
    await Promise.allSettled([
      chrome.debugger.sendCommand({ tabId }, "Emulation.setEmulatedMedia", { features: [] }),
      chrome.debugger.sendCommand({ tabId }, "Emulation.setAutoDarkModeOverride", {}),
    ]);
  } catch {}
  try {
    await chrome.debugger.detach({ tabId });
  } catch {}
}

// ---- Per-tab application, serialized per tab to avoid attach/detach races

const tabQueues = new Map();
const tabSite = new Map(); // tabId -> site the tab was last applied for

// setOnly: used when a navigation starts. Only switch light on early; switching
// off waits for the commit, so a download or cancelled navigation can't break
// the page that stays open.
function applyTab(tabId, url, { setOnly = false, light } = {}) {
  if (tabId == null || tabId < 0) return Promise.resolve();
  const run = async () => {
    const site = siteOf(url || "");
    const isLightSite = light ?? (await isLight(site));
    if (setOnly && !isLightSite) return;
    if (!setOnly) tabSite.set(tabId, site);
    let error = null;
    try {
      if (isLightSite) await setLight(tabId);
      else await clearLight(tabId);
    } catch (e) {
      error = e.message;
      console.warn("Dark Mode Switch: debugger failed for tab", tabId, e.message);
    }
    await updateIcon(tabId, site, isLightSite, error);
  };
  const next = (tabQueues.get(tabId) || Promise.resolve()).then(run, run);
  tabQueues.set(tabId, next);
  next.finally(() => tabQueues.get(tabId) === next && tabQueues.delete(tabId));
  return next;
}

async function updateIcon(tabId, site, light, error = null) {
  try {
    if (!site) {
      await chrome.action.setIcon({ tabId, path: icons("moon") });
      await chrome.action.setBadgeText({ tabId, text: "" });
      await chrome.action.setTitle({ tabId, title: "Dark mode switch: not available on this page" });
      await chrome.action.disable(tabId);
      return;
    }
    await chrome.action.enable(tabId);
    await chrome.action.setBadgeText({ tabId, text: error ? "!" : "" });
    await chrome.action.setIcon({ tabId, path: icons(light ? "sun" : "moon") });
    let title = light
      ? `Dark mode: off for ${site} (click to turn back on)`
      : `Dark mode: on for ${site} (click to turn off)`;
    if (error) title += `\nCould not switch the page's colour scheme: ${error}. Reload to retry.`;
    await chrome.action.setTitle({ tabId, title });
  } catch {} // tab closed
}

async function tabsOfSites(sites) {
  const tabs = await chrome.tabs.query({});
  return tabs.filter((t) => sites.has(siteOf(t.url || "")));
}

// ---- Toggle

let clickQueue = Promise.resolve();
chrome.action.onClicked.addListener((tab) => {
  clickQueue = clickQueue.then(() => toggle(tab)).catch(() => {});
});

async function toggle(tab) {
  const url = tab.url || tab.pendingUrl || "";
  const site = siteOf(url);
  if (!site) return;
  const k = PREFIX + site;
  try {
    if (await isLight(site)) await chrome.storage.sync.remove(k);
    else await chrome.storage.sync.set({ [k]: true });
  } catch (e) {
    // storage.sync limits: 512 entries, 120 writes per minute.
    console.error("Dark Mode Switch: could not save setting", e);
    await chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
    await chrome.action.setTitle({ tabId: tab.id, title: `Dark mode switch: could not save (${e.message})` });
    return;
  }
  // Make sure lock script and override match the new state, then reload so the
  // page starts fresh: Dark Reader only re-applies on a new load, and some sites
  // read the colour scheme only once. Other tabs of the site follow live
  // (storage.onChanged below).
  await syncLockScript();
  await applyTab(tab.id, url);
  await chrome.tabs.reload(tab.id);
}

// Fires for local clicks and for changes synced from other devices.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "sync") return;
  const keys = Object.keys(changes).filter((k) => k.startsWith(PREFIX));
  if (!keys.length) return;
  await syncLockScript();
  const sites = new Set(keys.map((k) => k.slice(PREFIX.length)));
  for (const tab of await tabsOfSites(sites)) {
    const site = siteOf(tab.url);
    if (tab.discarded) {
      updateIcon(tab.id, site, await isLight(site)); // don't wake hibernated tabs
      continue;
    }
    applyTab(tab.id, tab.url); // reads the current state, not this event's snapshot
    if (changes[PREFIX + site]?.newValue === true) injectLock(tab.id);
  }
});

// ---- Navigation

chrome.webNavigation.onBeforeNavigate.addListener((d) => {
  if (d.frameId === 0 && !isPrerender(d)) applyTab(d.tabId, d.url, { setOnly: true });
});

chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (isPrerender(d)) return;
  if (d.frameId === 0) {
    await applyTab(d.tabId, d.url);
    // Pages restored from the back/forward cache don't run document_start
    // scripts; the lock is idempotent, so just make sure it's there.
    if (await isLight(siteOf(d.url))) injectLock(d.tabId);
    return;
  }
  // A subframe of a switched-off page: lock Dark Reader there too, even when the
  // frame comes from another site (the registered script only matches by the
  // frame's own URL).
  try {
    const tab = await chrome.tabs.get(d.tabId);
    if (await isLight(siteOf(tab.url || ""))) injectLock(d.tabId, [d.frameId]);
  } catch {}
});

// Download, 204, cancelled navigation: re-sync with the page that stayed.
chrome.webNavigation.onErrorOccurred.addListener(async (d) => {
  if (d.frameId !== 0 || isPrerender(d)) return;
  try {
    const tab = await chrome.tabs.get(d.tabId);
    applyTab(d.tabId, tab.url);
  } catch {}
});

// Covers what webNavigation doesn't report: vivaldi:// pages (their URL is hidden
// from us, so the button gets disabled there) and activated prerenders. Only
// reacts when the tab's site actually changed, so in-page navigation (#hash,
// pushState) and a "loading" event before commit don't undo anything.
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (!info.url && info.status !== "loading") return;
  const site = siteOf(tab.url || "");
  if (!tab.url || (info.url && site !== tabSite.get(tabId))) applyTab(tabId, tab.url);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabQueues.delete(tabId);
  tabSite.delete(tabId);
});

// E.g. "Cancel" on the debugging infobar, or DevTools taking over: the override is
// gone until the next navigation. Say so on the icon.
chrome.debugger.onDetach.addListener(async ({ tabId }, reason) => {
  if (tabId == null || reason === "target_closed") return;
  try {
    const tab = await chrome.tabs.get(tabId);
    const site = siteOf(tab.url || "");
    if (await isLight(site)) updateIcon(tabId, site, true, `debugger detached (${reason})`);
  } catch {}
});

// ---- Install / startup

async function applyAllTabs({ inject }) {
  const sites = await lightSites();
  for (const tab of await chrome.tabs.query({})) {
    const site = siteOf(tab.url || "");
    const light = sites.has(site);
    if (tab.discarded) {
      // Hibernated tab: don't wake it or attach to it; it's handled when it loads.
      updateIcon(tab.id, site, light);
      continue;
    }
    applyTab(tab.id, tab.url, { light });
    if (inject && light) injectLock(tab.id);
  }
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== "install" && reason !== "update") return; // browser update: onStartup handles it
  // Clean up after v1 (own invert filter): old keys and registered scripts.
  const all = await chrome.storage.sync.get(null);
  const old = Object.keys(all).filter((k) => k.startsWith("dark:"));
  if (old.length) await chrome.storage.sync.remove(old);
  const stale = (await chrome.scripting.getRegisteredContentScripts()).filter((s) => s.id !== LOCK_ID);
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale.map((s) => s.id) });

  await syncLockScript();
  await applyAllTabs({ inject: true });
});

chrome.runtime.onStartup.addListener(async () => {
  await syncLockScript();
  await applyAllTabs({ inject: true });
});
