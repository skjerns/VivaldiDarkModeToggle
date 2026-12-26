# Per-Site Dark Mode Switch

This extension sets dark mode per site in Vivaldi and other Chromium browsers.
This extension does not make pages dark. It can only show a site light.

When Vivaldi uses dark mode, it sends `prefers-color-scheme: dark` to all sites.
You can also set **Force a dark theme on all websites** (or `#enable-force-dark`) to on in Vivaldi.
Click the toolbar icon to set both settings to off for the active site.
Click the toolbar icon again to set them to on.
You can also show all sites light by default and select the sites that stay dark (see [Default for New Sites](#default-for-new-sites)).

![Per-Site Dark Mode Switch example](Screencast_20261214_184719.webp)

## Toolbar Icon and Shortcut

The toolbar icon shows the dark-mode status of the active site:

- **Moon icon (`🌙`):** Dark mode is on for this site.
- **Sun icon (`☀️`):** Dark mode is off for this site. The site shows its light theme.
- The tooltip shows **(default)** if the site uses the default status.
- **`!` badge:** An error occurred. Put the pointer on the icon to read the error message.
  Load the page again to try again.

Press `Alt+Shift+D` to change dark mode for the active site.
To change this keyboard shortcut, open `vivaldi://extensions/shortcuts`.

## Default for New Sites

Right-click the toolbar icon and click **Options** to open the settings page.
On the settings page, select the default for sites that are not in a list:

- **Dark (default):** Vivaldi and Dark Reader make sites dark.
  A click on the toolbar icon adds the site to the list **Sites shown light**.
- **Light:** The extension shows all sites light.
  A click on the toolbar icon adds the site to the list **Sites shown dark**.

The settings page shows the list for the current default.
You can add sites (a host name or a URL) and remove sites.
The extension keeps the list for the other default, but that list has no effect.
When you change the default, open tabs change immediately.
Dark Reader starts again in a tab only when the tab loads again.
Click **Reload open tabs** to load all open tabs again.

With the **Light** default, the extension connects the debugger to all tabs with sites that are not in the list.

## Installation

1. Open `vivaldi://extensions` in Vivaldi.
2. Set **Developer mode** (top right) to on.
3. Click **Load unpacked** and select this extension folder.

To make the PNG icon files in `icons/` again, run `python3 tools/make_icons.py`.

## Operation

On a site that shows light, the extension connects to the tab through `chrome.debugger`.
It sends `Emulation.setEmulatedMedia` so that the tab uses `prefers-color-scheme: light`.
It also sends `Emulation.setAutoDarkModeOverride` (`enabled: false`) to set Force Dark Mode to off for that tab.
The site then shows its light theme.
When the tab opens a different site, the extension disconnects the debugger from the tab.

When you click the toolbar icon, the extension loads the active tab again.
This step is necessary because some sites read `prefers-color-scheme` only one time during page load.
Other open tabs of the same site change immediately.

## Synchronization

The extension stores the default and the two lists of sites in `chrome.storage.sync`.
Vivaldi Sync synchronizes this data as **Extension settings**.
Vivaldi Sync does not synchronize unpacked extensions, so you must install this folder on each computer.

The `key` field in `manifest.json` gives the extension the fixed ID `amcbcjdnpioiompokhijkhadkdkmbbpl` on all computers.
Because the ID is the same on all computers, Vivaldi Sync connects these settings across your computers.
You can store a maximum of 512 sites in the two lists together.
If the extension cannot store a change, the toolbar icon shows the `!` badge.

## Limitations

- When a tab first opens a site where dark mode is off, Chromium sets the light-mode overrides only when the navigation commits.
  CSS rules and later scripts read `light`.
  But an inline script at the top of the page can read `dark` if it reads the color scheme one time.
  Load the page again to show the light theme.
  Later page loads in that tab show the light theme immediately.
- Cross-origin iframes operate in a separate browser process, so they keep the global dark-mode setting of the browser.
- For local `file://` pages, open the extension details in `vivaldi://extensions` and set **Allow access to file URLs** to on.
- The extension does not change sites that select a theme without `prefers-color-scheme` (for example, sites with a separate dark-mode setting).
- Vivaldi does not show a debugger message bar.
  Google Chrome shows a `"started debugging this browser"` bar on sites where dark mode is off.
  If you click **Cancel** on that bar, Chrome stops the light-theme setting for that tab until the next navigation.
  **CAUTION:** The `--silent-debugger-extension-api` flag prevents this bar for all extensions in Chrome.
  Use this flag only if all extensions in Chrome are safe.
  To prevent the bar, start Chrome with `--silent-debugger-extension-api`.

## Dark Reader

If you also use the Dark Reader extension, this extension sets Dark Reader to off on the same sites.
The extension adds a content script (`lock.js`) for sites that show light.
This script puts `<meta name="darkreader-lock">` in the `<head>` element of the page and its iframes when a page starts to load.
`<meta name="darkreader-lock">` is the official opt-out tag for Dark Reader.
When Dark Reader finds this tag, it removes its dynamic theme and stays off on that page.

The `<meta name="darkreader-lock">` tag stops Dark Reader only in **Dynamic** mode (its default mode).
It does not stop Dark Reader in **Filter** modes.
When you set dark mode to on again, Dark Reader starts in other open tabs of that site only on their next load.

## Tests

- `node tests/background.test.mjs` tests `background.js` with a simulated `chrome` API.
- `python tests/vivaldi_e2e.py` loads the extension in Vivaldi (`/opt/vivaldi/vivaldi-bin`, headless, with a temporary profile) and tests both defaults and the settings page.
  This test needs Playwright for Python and downloads the Dark Reader script one time.
