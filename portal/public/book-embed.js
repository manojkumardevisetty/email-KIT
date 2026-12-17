/*! GlobalHostia Workspace booking embed. Usage:
 *  Inline calendar:  <div data-gh-book="https://app.globalhostia.com/book/your-name"></div>
 *  Popup button:     <button data-gh-book-button="https://app.globalhostia.com/book/your-name">Book a meeting</button>
 *  <script src="https://app.globalhostia.com/book-embed.js" async></script>
 *  Listen for bookings: window.addEventListener('gh:booked', (e) => console.log(e.detail));
 */
(function () {
  if (window.__ghBookEmbed) return; window.__ghBookEmbed = 1;
  var frames = [];
  function src(url, pop) { var u = new URL(url, location.href); u.searchParams.set('embed', '1'); if (pop) u.searchParams.set('popup', '1'); return u.toString(); }
  function frame(url, h, pop) {
    var f = document.createElement('iframe');
    f.src = src(url, pop); f.title = 'Book a meeting'; f.loading = 'lazy'; f.allow = 'clipboard-write';
    f.style.cssText = 'width:100%;border:0;display:block;min-height:' + (h || 640) + 'px;background:transparent;color-scheme:normal';
    frames.push(f); return f;
  }
  function inline(el) { if (el.__gh) return; el.__gh = 1; el.appendChild(frame(el.getAttribute('data-gh-book'), el.getAttribute('data-gh-height'))); }
  function popup(url) {
    var w = document.createElement('div');
    w.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px';
    var box = document.createElement('div');
    box.style.cssText = 'position:relative;width:min(1100px,100%);height:min(820px,100%);border-radius:18px;overflow:hidden;background:#fff;box-shadow:0 30px 80px rgba(0,0,0,.35)';
    var x = document.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.textContent = '\u2715';
    x.style.cssText = 'position:absolute;top:10px;right:10px;z-index:2;width:36px;height:36px;border-radius:50%;border:1px solid #e5e5e5;background:#fff;color:#0a0a0a;font:16px system-ui;cursor:pointer';
    var f = frame(url, 0, 1); f.style.height = '100%'; f.style.minHeight = '0'; f.setAttribute('data-gh-fixed', '1');
    function close() { w.remove(); document.removeEventListener('keydown', esc); }
    function esc(e) { if (e.key === 'Escape') close(); }
    x.onclick = close; w.onclick = function (e) { if (e.target === w) close(); }; document.addEventListener('keydown', esc);
    box.appendChild(x); box.appendChild(f); w.appendChild(box); document.body.appendChild(w);
  }
  function scan() {
    document.querySelectorAll('[data-gh-book]').forEach(inline);
    document.querySelectorAll('[data-gh-book-button]').forEach(function (b) { if (b.__gh) return; b.__gh = 1; b.addEventListener('click', function (e) { e.preventDefault(); popup(b.getAttribute('data-gh-book-button')); }); });
  }
  window.addEventListener('message', function (e) {
    var d = e.data; if (!d || d.ghBook !== 1) return;
    frames.forEach(function (f) {
      if (f.contentWindow !== e.source) return;
      if (d.type === 'height' && !f.hasAttribute('data-gh-fixed')) f.style.height = Math.max(420, d.height) + 'px';
      if (d.type === 'booked') window.dispatchEvent(new CustomEvent('gh:booked', { detail: { slug: d.slug, start: d.start, minutes: d.minutes, meet: d.meet } }));
    });
  });
  window.GHBook = { open: popup, scan: scan };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan); else scan();
})();
