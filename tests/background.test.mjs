// Tests background.js against a mocked chrome.* API that behaves like Chromium:
// storage.onChanged fires asynchronously, tab URLs are hidden on vivaldi:// pages,
// debugger.attach can fail. Run: node tests/background.test.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const L = () => {
  const fns = [];
  return { addListener: (f) => fns.push(f), fire: (...a) => Promise.all(fns.map((f) => f(...a))) };
};

const store = {};
let registered = [];
const icon = {}, disabled = new Set(), badge = {}, title = {}, injected = [], reloaded = [];
const attached = new Set(), emu = {}, unattachable = new Set();
let failSet = false;
const onChanged = L();
const fire = (ch) => setTimeout(() => onChanged.fire(ch, "sync"), 0);
const tabs = [
  { id: 1, url: "https://github.com/a" },
  { id: 2, url: "https://github.com/b" },
  { id: 3, url: undefined }, // vivaldi:// page: URL hidden without "tabs" permission
  { id: 4, url: "https://news.org/" },
  { id: 5, url: "https://github.com/z", discarded: true },
];

let ok = true;
const check = (cond, msg) => {
  console.log((cond ? "PASS " : "FAIL ") + msg);
  ok &&= !!cond;
};

globalThis.chrome = {
  storage: {
    onChanged,
    sync: {
      get: async (k) => (k === null ? { ...store } : { [k]: store[k] }),
      set: async (o) => {
        if (failSet) throw Error("MAX_ITEMS quota exceeded");
        const ch = {};
        for (const k in o) { ch[k] = { oldValue: store[k], newValue: o[k] }; store[k] = o[k]; }
        fire(ch);
      },
      remove: async (ks) => {
        const ch = {};
        for (const k of [].concat(ks)) { ch[k] = { oldValue: store[k] }; delete store[k]; }
        fire(ch);
      },
    },
  },
  scripting: {
    getRegisteredContentScripts: async (f) => registered.filter((s) => !f?.ids || f.ids.includes(s.id)),
    registerContentScripts: async (ss) => {
      for (const s of ss) {
        if (registered.some((r) => r.id === s.id)) throw Error("Duplicate script ID");
        registered.push(s);
      }
    },
    updateContentScripts: async (ss) => { for (const s of ss) registered = registered.map((r) => (r.id === s.id ? s : r)); },
    unregisterContentScripts: async ({ ids }) => { registered = registered.filter((r) => !ids.includes(r.id)); },
    executeScript: async ({ target, files }) =>
      injected.push(target.tabId + (target.frameIds ? "/f" + target.frameIds : target.allFrames ? "/all" : "") + ":" + files),
  },
  debugger: {
    attach: async ({ tabId }) => {
      if (unattachable.has(tabId)) throw Error("Cannot access a chrome:// URL");
      if (attached.has(tabId)) throw Error(`Another debugger is already attached to the tab with id: ${tabId}.`);
      attached.add(tabId);
    },
    detach: async ({ tabId }) => { if (!attached.delete(tabId)) throw Error(`Debugger is not attached to the tab with id: ${tabId}.`); },
    sendCommand: async ({ tabId }, method, p) => {
      if (!attached.has(tabId)) throw Error(`Debugger is not attached to the tab with id: ${tabId}.`);
      if (method === "Emulation.setEmulatedMedia") emu[tabId] = p.features[0]?.value ?? null;
    },
    onDetach: L(),
  },
  webNavigation: { onBeforeNavigate: L(), onCommitted: L(), onErrorOccurred: L() },
  tabs: {
    query: async () => tabs,
    get: async (id) => { const t = tabs.find((t) => t.id === id); if (!t) throw Error("No tab"); return t; },
    reload: async (id) => reloaded.push(id),
    onUpdated: L(),
    onRemoved: L(),
  },
  action: {
    setIcon: async ({ tabId, path }) => (icon[tabId] = path[16].match(/(sun|moon)/)[1]),
    setTitle: async ({ tabId, title: t }) => (title[tabId] = t),
    setBadgeText: async ({ tabId, text }) => (badge[tabId] = text),
    enable: async (id) => disabled.delete(id),
    disable: async (id) => disabled.add(id),
    onClicked: L(),
  },
  runtime: { onInstalled: L(), onStartup: L() },
};
console.error = console.warn = () => {}; // expected errors in the failure cases
eval(fs.readFileSync(path.join(ROOT, "background.js"), "utf8"));

const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const nav = {
  before: (tabId, url, extra = {}) => chrome.webNavigation.onBeforeNavigate.fire({ tabId, frameId: 0, url, ...extra }),
  commit: (tabId, url, extra = {}) => chrome.webNavigation.onCommitted.fire({ tabId, frameId: 0, url, ...extra }),
};
const click = async (tab) => { chrome.action.onClicked.fire(tab); await tick(100); };

// ===== Default: dark (nothing stored) =====
store["dark:kept.example"] = true; // dark-list entries must survive an update
await chrome.runtime.onInstalled.fire({ reason: "update" }); await tick();
check(store["dark:kept.example"] === true, "update keeps dark: keys");
check(icon[1] === "moon" && icon[4] === "moon" && disabled.has(3) && attached.size === 0,
  "default dark: moon icons, vivaldi:// disabled, nothing attached");
check(registered.length === 0, "default dark, empty light list: no lock script");

await click(tabs[0]);
check(store["light:github.com"] === true, "click -> light:github.com");
check(attached.has(1) && attached.has(2) && emu[1] === "light" && emu[2] === "light", "both open github tabs light");
check(!attached.has(5) && icon[5] === "sun", "hibernated github tab: not attached, sun icon");
check(injected.includes("2/all:lock.js"), "lock injected into the other github tab");
check(JSON.stringify(reloaded) === "[1]", "clicked tab reloaded");
let r = registered[0];
check(r?.matches.join() === "*://github.com/*" && r.excludeMatches.length === 0 && r.allFrames && r.matchOriginAsFallback,
  "lock registered for github only");
check(icon[1] === "sun" && !/\(default\)/.test(title[1]) && /\(default\)/.test(title[4]), "github sun (exception), news moon (default)");

await nav.before(1, "https://news.org/pre", { documentLifecycle: "prerender" });
await nav.commit(1, "https://news.org/pre", { documentLifecycle: "prerender" }); await tick();
check(attached.has(1) && emu[1] === "light", "prerender ignored");

await nav.before(1, "https://cdn.other.org/file.zip"); await tick();
check(attached.has(1), "navigation start to a dark site doesn't clear early");
await chrome.webNavigation.onErrorOccurred.fire({ tabId: 1, frameId: 0, url: "https://cdn.other.org/file.zip" }); await tick();
check(attached.has(1) && icon[1] === "sun", "aborted navigation: stays light");

tabs[1].url = "https://news.org/x";
await nav.before(2, tabs[1].url); await nav.commit(2, tabs[1].url); await tick();
check(!attached.has(2) && emu[2] === null && icon[2] === "moon", "committed navigation to dark site: detached");
await nav.before(2, "https://github.com/c"); await tick();
check(attached.has(2) && emu[2] === "light", "navigation to light site: set before commit");
tabs[1].url = "https://github.com/c"; await nav.commit(2, tabs[1].url); await tick();
check(attached.has(2) && icon[2] === "sun", "commit keeps light");

await chrome.webNavigation.onCommitted.fire({ tabId: 1, frameId: 7, url: "https://widgets.example/" }); await tick();
check(injected.includes("1/f7:lock.js"), "cross-site subframe of light page locked");
await chrome.webNavigation.onCommitted.fire({ tabId: 4, frameId: 3, url: "https://widgets.example/" }); await tick();
check(!injected.includes("4/f3:lock.js"), "subframe of dark page left alone");

tabs[1].url = undefined; await chrome.tabs.onUpdated.fire(2, { status: "loading" }, tabs[1]); await tick();
check(!attached.has(2) && disabled.has(2), "to vivaldi://: cleared, disabled");
tabs[1].url = "https://github.com/c"; await chrome.tabs.onUpdated.fire(2, { url: tabs[1].url }, tabs[1]); await tick();
check(attached.has(2) && !disabled.has(2), "back to github via onUpdated: light");
attached.delete(2); await chrome.tabs.onUpdated.fire(2, { url: "https://github.com/c#x" }, { ...tabs[1], url: "https://github.com/c#x" }); await tick();
check(!attached.has(2), "same-site #hash update doesn't re-attach");
attached.add(2);

attached.delete(1); await chrome.debugger.onDetach.fire({ tabId: 1 }, "canceled_by_user"); await tick();
check(badge[1] === "!" && /detached/.test(title[1]), "detach by user: ! badge");
await nav.before(1, "https://github.com/n"); await nav.commit(1, "https://github.com/n"); await tick();
check(attached.has(1) && badge[1] === "", "next navigation re-attaches, badge cleared");

unattachable.add(4); store["light:news.org"] = true;
chrome.storage.onChanged.fire({ "light:news.org": { newValue: true } }, "sync"); await tick();
check(badge[4] === "!" && /Could not switch/.test(title[4]), "attach failure: ! badge");
delete store["light:news.org"]; unattachable.delete(4);
chrome.storage.onChanged.fire({ "light:news.org": {} }, "sync"); await tick();

injected.length = 0; reloaded.length = 0;
await click(tabs[0]);
check(!("light:github.com" in store) && registered.length === 0, "click again: key removed, lock unregistered");
check(!attached.has(1) && !attached.has(2) && JSON.stringify(reloaded) === "[1]" && injected.length === 0, "github dark again, clicked tab reloaded");

reloaded.length = 0;
chrome.action.onClicked.fire(tabs[0]); chrome.action.onClicked.fire(tabs[0]); await tick(150);
check(!("light:github.com" in store) && !attached.has(1) && reloaded.length === 2, "double click serialized");

await chrome.storage.sync.set({ "light:news.org": true }); await tick();
check(attached.has(4) && injected.includes("4/all:lock.js") && reloaded.length === 2, "remote change applied live, no reload");
await chrome.storage.sync.set({ "light:999.999.999.999": true, "light:bad host!": true }); await tick();
check(registered[0]?.matches.join() === "*://news.org/*", "invalid synced hosts skipped");

failSet = true; await click(tabs[0]);
check(badge[1] === "!" && !("light:github.com" in store), "quota error: ! badge");
failSet = false;

// ===== Default: light =====
for (const k of Object.keys(store)) delete store[k];
store["light:kept.org"] = true;
injected.length = 0; reloaded.length = 0;
await chrome.storage.sync.set({ default: "light" }); await tick(120);
check(attached.has(1) && attached.has(2) && attached.has(4), "default light: all open sites light");
check(!attached.has(5) && !attached.has(3), "default light: hibernated and vivaldi:// tabs untouched");
r = registered[0];
check(r?.matches.join() === "<all_urls>" && r.excludeMatches.length === 0, "lock registered for <all_urls>");
check(injected.includes("4/all:lock.js") && icon[4] === "sun" && /\(default\)/.test(title[4]), "lock injected, sun (default)");
check(icon[5] === "sun", "hibernated tab icon updated");

reloaded.length = 0;
await click(tabs[0]);
check(store["dark:github.com"] === true && !("light:github.com" in store), "click -> dark:github.com");
check(!attached.has(1) && !attached.has(2), "github tabs dark (detached)");
check(registered[0]?.excludeMatches.join() === "*://github.com/*" && registered[0].matches.join() === "<all_urls>", "lock excludes github");
check(icon[1] === "moon" && !/\(default\)/.test(title[1]) && JSON.stringify(reloaded) === "[1]", "github moon (exception), reloaded");
check(attached.has(4), "other sites stay light");
await nav.before(4, "https://brand-new.example/"); await tick();
check(attached.has(4) && emu[4] === "light", "a never-seen site is light");

await click(tabs[0]);
check(!("dark:github.com" in store) && attached.has(1) && registered[0]?.excludeMatches.length === 0, "click again: github light (default)");

await chrome.storage.sync.set({ "dark:github.com": true }); await tick();
await chrome.storage.sync.set({ default: "dark" }); await tick(120);
check(!attached.has(1) && !attached.has(4), "back to default dark: unlisted tabs detached");
check(registered[0]?.matches.join() === "*://kept.org/*" && registered[0].excludeMatches.length === 0 && store["dark:github.com"],
  "light list active again (excludeMatches cleared), dark list kept");

attached.clear(); registered = [];
await chrome.runtime.onStartup.fire(); await tick();
check(registered[0]?.matches.join() === "*://kept.org/*" && attached.size === 0, "startup: lock re-registered");

console.log(ok ? "\nALL PASS" : "\nSOME FAILED");
process.exit(ok ? 0 : 1);
