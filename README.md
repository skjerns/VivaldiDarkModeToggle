# Per-Site Dark Mode Switch

This extension sets dark mode to off per site in Vivaldi and other Chromium browsers.
This extension does not make pages dark.

Two sources make pages dark in Vivaldi:

1. **Vivaldi color-scheme setting:** When Vivaldi uses dark mode, it sends `prefers-color-scheme: dark` to all sites.
   Sites that have a dark theme then show that dark theme.
2. **Dark Reader:** The Dark Reader extension makes all other sites dark.

Click the toolbar icon to set both sources to off for the active site.
Click the toolbar icon again to set both sources to on.

## Toolbar Icon and Shortcut

The toolbar icon shows the dark-mode status of the active site:

- **Moon icon (`🌙`):** Dark mode is on for this site. This is the default status.
- **Sun icon (`☀️`):** Dark mode is off for this site. The site shows its light theme.
- **`!` badge:** An error occurred. Put the pointer on the icon to read the error message.
  For example, Vivaldi disconnects the debugger if you click **Cancel** on the debugger message bar.
  Load the page again to try again.

Press `Alt+Shift+D` to change dark mode for the active site.
To change this keyboard shortcut, open `vivaldi://extensions/shortcuts`.

## Operation

- **Vivaldi color-scheme setting:** On a site where dark mode is off, the extension connects to the tab through `chrome.debugger`.
  It sends `Emulation.setEmulatedMedia` so that the tab uses `prefers-color-scheme: light`.
  The site then shows its light theme.
  When the tab opens a different site, the extension disconnects the debugger from the tab.
- **Dark Reader:** The extension adds a content script (`lock.js`) for sites where dark mode is off.
  This script puts `<meta name="darkreader-lock">` in the `<head>` element of the page when a page starts to load.
  The script also puts this tag in all iframes on the page.
  `<meta name="darkreader-lock">` is the official opt-out tag for Dark Reader.
  When Dark Reader finds this tag, it removes its dynamic theme and stays off on that page.
- **Tab reload:** When you click the toolbar icon, the extension loads the active tab again.
  This step is necessary because some sites read `prefers-color-scheme` only one time during page load.
  Other open tabs of the same site change immediately.
  But when you set dark mode to on again, Dark Reader starts in those tabs only on the next load.

## Installation

1. Open `vivaldi://extensions` in Vivaldi.
2. Set **Developer mode** (top right) to on.
3. Click **Load unpacked** and select this extension folder.

## How to Prevent the Debugger Message Bar

When a tab opens a site where dark mode is off, Vivaldi shows a `"started debugging this browser"` bar.
If you click **Cancel** on this bar, Vivaldi stops the `prefers-color-scheme: light` setting for that tab until the next navigation.

To prevent this bar, start Vivaldi with the `--silent-debugger-extension-api` flag.

> **CAUTION:** The `--silent-debugger-extension-api` flag prevents the debugger message bar for **all** extensions that use `chrome.debugger`.
> Use this flag only if all extensions in Vivaldi are safe.

On Linux, do these steps:

1. Copy the Vivaldi desktop file to your local applications folder:
   ```sh
   mkdir -p ~/.local/share/applications
   cp /usr/share/applications/vivaldi-stable.desktop ~/.local/share/applications/
   ```
2. Add `--silent-debugger-extension-api` to each `Exec=` line in that file:
   ```sh
   sed -i 's|^Exec=/usr/bin/vivaldi-stable|Exec=/usr/bin/vivaldi-stable --silent-debugger-extension-api|' \
     ~/.local/share/applications/vivaldi-stable.desktop
   ```
3. Close all Vivaldi windows.
4. Start Vivaldi again.

## Synchronization

The extension stores the list of sites in `chrome.storage.sync`.
Vivaldi Sync synchronizes this data as **Extension settings**.
Vivaldi Sync does not synchronize unpacked extensions, so you must install this folder on each computer.

The `key` field in `manifest.json` gives the extension the fixed ID `amcbcjdnpioiompokhijkhadkdkmbbpl` on all computers.
Because the ID is the same on all computers, Vivaldi Sync connects these settings across your computers.
You can store a maximum of 512 sites.
If the extension cannot store a change, the toolbar icon shows the `!` badge.

## Limitations

- The `<meta name="darkreader-lock">` tag stops Dark Reader only in **Dynamic** mode (its default mode).
  It does not stop Dark Reader in **Filter** modes.
- When a tab first opens a site where dark mode is off, Chromium sets `prefers-color-scheme: light` only when the navigation commits.
  CSS rules and later scripts read `light`.
  But an inline script at the top of the page can read `dark` if it reads the color scheme one time.
  Load the page again to show the light theme.
  Later page loads in that tab show the light theme immediately.
- For local `file://` pages, open the extension details in `vivaldi://extensions` and set **Allow access to file URLs** to on.
- The extension does not change sites that select a theme without `prefers-color-scheme` (for example, sites with a separate dark-mode setting).

Use `python3 tools/make_icons.py` to make the PNG icon files in `icons/`.
