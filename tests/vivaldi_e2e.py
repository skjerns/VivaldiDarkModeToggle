"""End-to-end test of the unpacked extension in Vivaldi's own binary.

Runs /opt/vivaldi/vivaldi-bin headless (--disable-vivaldi skips Vivaldi's UI,
which hangs in headless mode) with a throwaway profile and HOME, so the real
Vivaldi profile is never touched. The browser reports "prefers-color-scheme:
dark" (as with Vivaldi set to dark). Dark Reader is simulated with the darkreader
npm build (same dynamic-theme engine as the extension), loaded by the test page.

Needs: playwright (Python) and network access once to fetch darkreader.js.
Run: python tests/vivaldi_e2e.py
"""
import functools
import http.server
import os
import pathlib
import tempfile
import threading
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
VIVALDI = "/opt/vivaldi/vivaldi-bin"
EXT_ID = "amcbcjdnpioiompokhijkhadkdkmbbpl"
WORK = pathlib.Path(tempfile.mkdtemp(prefix="dmt-e2e-"))

PAGE = """<!DOCTYPE html><html><head>
<script>window.headDark = matchMedia('(prefers-color-scheme: dark)').matches;</script>
<style>body{background:#fff;color:#000} @media (prefers-color-scheme: dark){body{background:#123;color:#fff}}</style>
<script src="/darkreader.js"></script>
<script>DarkReader.enable({brightness: 100, contrast: 100, sepia: 0});</script>
</head><body><p>Test page</p></body></html>"""

STATE_JS = """() => ({
  headDark: window.headDark,
  liveDark: matchMedia('(prefers-color-scheme: dark)').matches,
  locked: !!document.querySelector('meta[name="darkreader-lock"]'),
  darkReader: document.documentElement.hasAttribute('data-darkreader-mode'),
})"""

ok = True


def check(cond, msg):
    global ok
    print(("PASS " if cond else "FAIL ") + msg)
    ok = ok and bool(cond)


def serve():
    site = WORK / "site"
    site.mkdir()
    (site / "page.html").write_text(PAGE)
    url = "https://unpkg.com/darkreader@4/darkreader.js"
    (site / "darkreader.js").write_bytes(urllib.request.urlopen(url, timeout=60).read())

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, format, *args):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(site)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv.server_port


def main():
    from playwright.sync_api import sync_playwright

    port = serve()
    A = f"http://127.0.0.1:{port}/page.html"   # site "127.0.0.1"
    B = f"http://localhost:{port}/page.html"   # site "localhost"
    home = WORK / "home"
    env: dict[str, str | float | bool] = {**os.environ, "HOME": str(home), "XDG_CONFIG_HOME": str(home / ".config"),
           "XDG_CACHE_HOME": str(home / ".cache"), "XDG_DATA_HOME": str(home / ".local/share"),
           "TMPDIR": str(WORK)}

    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            str(WORK / "profile"), headless=False, executable_path=VIVALDI, env=env,
            color_scheme="null",
            args=["--headless=new", "--disable-vivaldi", "--no-first-run", "--site-per-process",
                  "--blink-settings=preferredColorScheme=0",
                  f"--disable-extensions-except={ROOT}", f"--load-extension={ROOT}"])
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=10000)
        check(EXT_ID in sw.url, "extension loaded with the fixed ID")

        def state(page, url=None):
            if url:
                page.goto(url)
            else:
                page.reload()
            time.sleep(1.2)
            return page.evaluate(STATE_JS)

        def sync_set(obj):
            sw.evaluate(f"chrome.storage.sync.set({obj})")
            time.sleep(1.0)

        def click(page):
            # Same code path as a toolbar click, for the tab showing `page`.
            sw.evaluate("""async (url) => {
                const [tab] = (await chrome.tabs.query({})).filter(t => t.url === url);
                await toggle(tab);
            }""", page.url)
            time.sleep(1.5)
            return page.evaluate(STATE_JS)

        a, b = ctx.new_page(), ctx.new_page()

        # --- default dark
        s = state(a, A)
        check(s["headDark"] and s["darkReader"] and not s["locked"], f"default dark: page dark, Dark Reader on {s}")
        s = click(a)
        check(not s["headDark"] and not s["liveDark"] and s["locked"] and not s["darkReader"],
              f"click: site shown light, Dark Reader locked {s}")
        s = state(b, B)
        check(s["liveDark"] and s["darkReader"], f"other site still dark {s}")
        s = click(a)
        check(s["headDark"] and s["darkReader"] and not s["locked"], f"click again: dark again {s}")

        # --- default light
        sync_set("{default: 'light'}")
        reg = sw.evaluate("chrome.scripting.getRegisteredContentScripts()")
        check(len(reg) == 1 and reg[0]["matches"] == ["<all_urls>"],
              f"Chromium accepted the <all_urls> lock registration {reg}")
        s = state(b)
        check(not s["headDark"] and s["locked"] and not s["darkReader"], f"default light: unlisted site light {s}")
        s = state(a)
        check(not s["liveDark"] and s["locked"], f"default light: other unlisted site light {s}")
        s = click(a)
        check(s["headDark"] and s["darkReader"] and not s["locked"], f"click in light default: site dark {s}")
        reg = sw.evaluate("chrome.scripting.getRegisteredContentScripts()")
        check(reg and reg[0].get("excludeMatches") == ["*://127.0.0.1/*"], f"lock excludes the dark site {reg}")
        s = state(b)
        check(not s["liveDark"] and s["locked"], f"other site stays light {s}")

        # --- options page
        opt = ctx.new_page()
        opt.goto(f"chrome-extension://{EXT_ID}/options.html")
        time.sleep(0.5)
        check(opt.is_checked('input[value="light"]'), "options: default light is selected")
        check("127.0.0.1" in opt.inner_text("#active-list") and "Sites shown dark" in opt.inner_text("#active-title"),
              "options: dark list shows 127.0.0.1")
        opt.fill("#add-site", "https://localhost:8080/some/page")
        opt.click("#add button")
        time.sleep(1.0)
        check(sw.evaluate("chrome.storage.sync.get('dark:localhost')").get("dark:localhost") is True,
              "options: adding a URL stores its host in the dark list")
        s = state(b)
        check(s["headDark"] and s["darkReader"], f"site added on the options page is dark {s}")
        opt.fill("#add-site", "not a site!")
        opt.click("#add button")
        check(not opt.is_hidden("#add-error"), "options: invalid input shows an error")
        opt.click("#active-list li:has-text('localhost') button")
        time.sleep(1.0)
        check("localhost" not in opt.inner_text("#active-list"), "options: remove button removes the site")
        opt.click('label:has(input[value="dark"])')
        time.sleep(1.0)
        check(sw.evaluate("chrome.storage.sync.get('default')").get("default") == "dark", "options: default switched to dark")
        check("Sites shown light" in opt.inner_text("#active-title"), "options: light list is now the active one")
        s = state(b)
        check(s["headDark"] and s["darkReader"], f"default dark again: unlisted site dark {s}")
        reg = sw.evaluate("chrome.scripting.getRegisteredContentScripts()")
        check(reg == [], f"default dark with empty light list: no lock script {reg}")
        ctx.close()

    print("\nALL PASS" if ok else "\nSOME FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
