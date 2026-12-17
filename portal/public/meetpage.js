// Meet inside the workspace: the meeting page (meet.<domain>) runs in a frame here, so the rail and top bar stay and
// you never leave your account. /meet = start page, /meet/<code> = that meeting. Guests still use meet.<domain> directly.
(async () => {
  const { el, api } = GH; const page = GH.$('page');
  const me = await api('/api/me').catch(() => null);
  const base = String(me?.links?.meet || '').replace(/\/$/, '');
  if (!base) { page.append(el('div', 'panel empty-big', el('div', null, el('b', null, 'Meet is not available')))); return; }
  const code = location.pathname.replace(/\.html$/, '').replace(/^\/meet\/?/, '').replace(/[^a-z0-9-]/gi, '');
  const own = !location.hostname.endsWith(base.replace(/^https?:\/\/[^.]+\./, '.'));   // a company's own address (not app.<our domain>)
  const q = new URLSearchParams(location.search); if (own) q.set('via', location.hostname);
  const src = `${base}/${code}${q.toString() ? `?${q}` : ''}${location.hash}`;
  // inside the iPad/Mac app a meeting opens in the app's own call screen; the frame keeps the start page
  const inApp = !!(window.GH_APP && window.ReactNativeWebView);
  if (inApp && code) { try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'gh-meet', url: src })); } catch { /* ignore */ } }
  const f = el('iframe', 'meetframe'); f.src = inApp && code ? `${base}/` : src; f.title = 'Meeting'; f.referrerPolicy = 'origin';   // Meet sees which company address shows it (allowed for registered addresses)
  f.allow = `camera ${base}; microphone ${base}; display-capture ${base}; autoplay ${base}; fullscreen ${base}; picture-in-picture ${base}; clipboard-write ${base}; speaker-selection ${base}`;
  f.setAttribute('allowfullscreen', '');
  page.append(el('section', 'panel meetwrap', f));
  // keep the address bar on the meeting the frame is showing (so a refresh or a copied link opens the same one)
  addEventListener('message', (e) => { if (e.origin !== base || e.source !== f.contentWindow) return;
    const p = String(e.data?.ghMeetPath || ''); if (/^\/[a-z0-9-]*$/i.test(p)) history.replaceState(null, '', `/meet${p === '/' ? '' : p}`); });
})();
