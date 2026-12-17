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
