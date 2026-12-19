try { var t = localStorage.getItem('gh-theme'); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
// Language: English, or Arabic (right to left). The person's choice is kept in Settings (all devices) and here for a
// fast start; with no choice yet, the browser's language decides. Arabic text comes from ar.js (loaded only then).
(function () {
  var l = ''; try { l = localStorage.getItem('gh-lang') || ''; } catch (e) {}
  if (!l) l = /^ar\b/i.test(navigator.language || '') ? 'ar' : 'en';
  window.GH_LANG = l;
  if (l !== 'ar') return;
  var root = document.documentElement; root.lang = 'ar'; root.dir = 'rtl';
  // dates and times in Arabic (Latin digits) wherever the page didn't name a language
  var LOC = 'ar-AE-u-nu-latn';
  ['toLocaleDateString', 'toLocaleTimeString', 'toLocaleString'].forEach(function (f) { var o = Date.prototype[f];
    Date.prototype[f] = function (loc, opt) { return o.call(this, (loc == null || (Array.isArray(loc) && !loc.length)) ? LOC : loc, opt); }; });
  // never translate what people wrote: emails, chat messages, names, file names, event titles, fields
  var SKIP = 'input,textarea,select,option,code,pre,[contenteditable],[data-notr],.read__b,.msg,.bub,.who,.sub,.pre,.bp,.bs,.bh b,.md,.ell b,.fname,.evt__t,.mrow__n,.recrow b,.frow b';
  var PAT = [[/^(\d+) selected$/, '$1 محدد'], [/^(\d+) unread$/, '$1 غير مقروء'], [/^(\d+) min$/, '$1 دقيقة'], [/^(\d+) people$/, '$1 أشخاص'], [/^(\d+) person$/, 'شخص واحد'],
    [/^(\d+) emails? (moved to|marked as) (.+)$/, '$1 رسالة'], [/^Good (morning|afternoon|evening), (.+)$/, function (m, a, n) { return (a === 'morning' ? 'صباح الخير' : 'مساء الخير') + '، ' + n; }],
    [/^(\d+) of (\d+)$/, '$1 من $2'], [/^Deleted on (.+)$/, 'يُحذف في $1'], [/^Move (\d+) emails? to$/, 'نقل $1 رسالة إلى']];
  var D = null, busy = false;
  function tr(s) {
    var k = s.trim(); if (!k || !/[A-Za-z]/.test(k)) return null;
    if (D[k]) return s.replace(k, D[k]);
    for (var i = 0; i < PAT.length; i++) if (PAT[i][0].test(k)) return s.replace(k, k.replace(PAT[i][0], PAT[i][1]));
    return null;
  }
  function walk(node) {
    if (node.nodeType === 3) { var p = node.parentElement; if (!p || p.closest(SKIP)) return; var v = tr(node.nodeValue); if (v != null && v !== node.nodeValue) node.nodeValue = v; return; }
    if (node.nodeType !== 1 || node.matches('script,style,iframe,svg')) return;
    if (!node.closest(SKIP)) for (var a of ['placeholder', 'title', 'aria-label']) { var x = node.getAttribute(a); if (x) { var y = tr(x); if (y != null) node.setAttribute(a, y); } }
    for (var c = node.firstChild; c; c = c.nextSibling) walk(c);
  }
  function start() {
    D = window.GH_AR || {}; if (document.title) { var tt = tr(document.title); if (tt) document.title = tt; }
    walk(document.body);
    new MutationObserver(function (ms) { if (busy) return; busy = true;
      try { ms.forEach(function (m) { if (m.type === 'characterData') walk(m.target); else m.addedNodes.forEach(walk); if (m.type === 'attributes') walk(m.target); }); } finally { busy = false; } })
      .observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label'] });
  }
  var s = document.createElement('script'); s.src = '/ar.js'; s.onload = function () { if (document.body) start(); else document.addEventListener('DOMContentLoaded', start); };
  document.head.appendChild(s);
})();

// Loading feedback everywhere: when you click a button or link (or press Enter in a form) and the page then talks to
// the server, the button shows a spinner and a thin bar runs along the top until the answer comes. Background refreshes
// (not started by a click) show nothing. Going to another page shows the bar straight away.
(function () {
  if (window.__ghLoad) return; window.__ghLoad = true;
  var css = '#ghbar{position:fixed;left:0;top:0;height:3px;width:100%;z-index:2147483000;pointer-events:none;opacity:0;transition:opacity .2s}' +
    '#ghbar.on{opacity:1}#ghbar::before{content:"";position:absolute;inset:0 auto 0 0;width:40%;background:var(--violet,#6d4cff);animation:ghbar 1.1s ease-in-out infinite}' +
    '@keyframes ghbar{0%{transform:translateX(-100%)}100%{transform:translateX(260%)}}' +
    '.gh-busy{pointer-events:none!important;cursor:progress!important}.gh-busy.gh-txt::after{content:"";display:inline-block;width:12px;height:12px;margin-inline-start:8px;vertical-align:-2px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:ghspin .7s linear infinite}' +
    '.gh-busy:not(.gh-txt){animation:ghpulse 1s ease-in-out infinite}@keyframes ghspin{to{transform:rotate(360deg)}}@keyframes ghpulse{50%{opacity:.45}}' +
    '@media (prefers-reduced-motion:reduce){#ghbar::before{animation:none;width:100%;opacity:.6}.gh-busy.gh-txt::after{animation-duration:2s}}';
  var st = document.createElement('style'); st.textContent = css; (document.head || document.documentElement).appendChild(st);
  var bar = null, n = 0, showT = 0, lastAct = 0, lastBtn = null, busyBtns = new Set();
  function barOn() { if (!bar) { bar = document.createElement('div'); bar.id = 'ghbar'; bar.setAttribute('aria-hidden', 'true'); document.body && document.body.appendChild(bar); } bar && bar.classList.add('on'); }
  function barOff() { bar && bar.classList.remove('on'); }
  function start() {
    n++; var b = lastBtn;
    if (b && document.contains(b) && !b.classList.contains('gh-busy')) {
      b.classList.add('gh-busy'); if ((b.textContent || '').trim()) b.classList.add('gh-txt'); b.setAttribute('aria-busy', 'true'); busyBtns.add(b);
    }
    clearTimeout(showT); showT = setTimeout(barOn, 150);   // quick answers (under 0.15 s) show only the button change
  }
  function done() {
    n = Math.max(0, n - 1); if (n) return;
    clearTimeout(showT); barOff();
    busyBtns.forEach(function (b) { b.classList.remove('gh-busy', 'gh-txt'); b.removeAttribute('aria-busy'); }); busyBtns.clear();
  }
  // remember what was just clicked (or the form's button when Enter is pressed)
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest && e.target.closest('button, a, [role=button], input[type=submit]'); if (!t) return;
    lastAct = Date.now(); lastBtn = t;
    // a link to another page of the workspace: show the bar while the next page loads
    if (t.tagName === 'A' && t.href && !t.target && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && t.origin === location.origin && !/^#/.test(t.getAttribute('href') || '') && t.pathname !== location.pathname) barOn();
  }, true);
  document.addEventListener('submit', function (e) { lastAct = Date.now(); lastBtn = (e.submitter || (e.target && e.target.querySelector('[type=submit]'))) || lastBtn; }, true);
  window.addEventListener('pageshow', barOff);
  var f0 = window.fetch; if (!f0) return;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var user = Date.now() - lastAct < 900 && !/\/pulse|\/live|\/presence|\/heartbeat/.test(url);   // started by a click, not a background refresh
    if (!user) return f0.apply(this, arguments);
    start();
    var p; try { p = f0.apply(this, arguments); } catch (err) { done(); throw err; }
    return p.then(function (r) { done(); return r; }, function (err) { done(); throw err; });
  };
})();
