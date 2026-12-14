// Tells Dark Reader to stay off on this page, using its official opt-out:
// <meta name="darkreader-lock"> in <head>. Dark Reader checks for it on load and
// watches <head> for it, then removes its dynamic theme.
(() => {
  // SVG/XML documents have no <head>; XHTML pages do, and Dark Reader runs there.
  if (!(document instanceof HTMLDocument) && document.contentType !== "application/xhtml+xml") return;
  const add = () => {
    if (document.querySelector('meta[name="darkreader-lock"]')) return true;
    if (!document.head) return false;
    const meta = document.createElement("meta");
    meta.name = "darkreader-lock";
    document.head.appendChild(meta);
    return true;
  };
  if (add()) return;
  // At document_start <head> (or even <html>) may not exist yet: add the tag as
  // soon as it does. Give up at DOMContentLoaded if there still is no <head>.
  const observer = new MutationObserver(() => add() && observer.disconnect());
  observer.observe(document, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", () => observer.disconnect(), { once: true });
})();
