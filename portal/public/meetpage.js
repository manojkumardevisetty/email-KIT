// Meet inside the workspace: the meeting page (meet.<domain>) runs in a frame here, so the rail and top bar stay and
// you never leave your account. /meet = start page, /meet/<code> = that meeting. Guests still use meet.<domain> directly.
(async () => {
  const { el, api } = GH; const page = GH.$('page');
  const me = await api('/api/me').catch(() => null);
  const base = String(me?.links?.meet || '').replace(/\/$/, '');
  if (!base) { page.append(el('div', 'panel empty-big', el('div', null, el('b', null, 'Meet is not available')))); return; }
  const code = location.pathname.replace(/\.html$/, '').replace(/^\/meet\/?/, '').replace(/[^a-z0-9-]/gi, '');
  const own = !location.hostname.endsWith(base.replace(/^https?:\/\/[^.]+\./, '.'));   // a company's own address (not app.<our domain>)
  const theme = () => document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const q = new URLSearchParams(location.search); if (own) q.set('via', location.hostname); q.set('theme', theme());
  const src = `${base}/${code}${q.toString() ? `?${q}` : ''}${location.hash}`;
  // inside the iPad/Mac app a meeting opens in the app's own call screen; the frame keeps the start page
  // the iPad/Mac app injects GH_APP before the page loads; its message channel is ReactNativeWebView
  const inApp = !!window.GH_APP;
  const toApp = (msg) => { try { (window.ReactNativeWebView || window.webkit?.messageHandlers?.ReactNativeWebView)?.postMessage(JSON.stringify(msg)); return true; } catch { return false; } };
  if (inApp && code) toApp({ type: 'gh-meet', url: src });
  const home = `${base}/?theme=${theme()}${own ? `&via=${encodeURIComponent(location.hostname)}` : ''}`;
  const f = el('iframe', 'meetframe'); f.src = inApp && code ? home : src;
  // keep Meet's light/dark in step with the workspace
  new MutationObserver(() => { try { f.contentWindow?.postMessage({ ghTheme: theme() }, '*'); } catch { /* frame not ready */ } }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  f.addEventListener('load', () => { try { f.contentWindow?.postMessage({ ghTheme: theme() }, '*'); } catch { /* ignore */ } }); f.title = 'Meeting'; f.referrerPolicy = 'origin';   // Meet sees which company address shows it (allowed for registered addresses)
  f.allow = `camera ${base}; microphone ${base}; display-capture ${base}; autoplay ${base}; fullscreen ${base}; picture-in-picture ${base}; clipboard-write ${base}; speaker-selection ${base}`;
  f.setAttribute('allowfullscreen', '');
  page.append(el('section', 'panel meetwrap', f));
  // keep the address bar on the meeting the frame is showing (so a refresh or a copied link opens the same one)
  // Meet asks this page for the person's sign-in (their account on this address) and to start a new meeting here
  addEventListener('message', async (e) => {
    if (e.origin !== base || e.source !== f.contentWindow || !e.data?.ghAsk) return;
    const reply = (value) => f.contentWindow.postMessage({ ghReply: e.data.id, value }, base);
    try {
      if (e.data.ghAsk === 'me') { reply(me?.user ? { name: me.user.name || '', email: me.user.email || '' } : null); return; }
      // Meet is about to open a meeting's lobby in the frame: in the app, the app's call screen takes it instead
      if (e.data.ghAsk === 'open') {
        const room = String(e.data.room || '').toLowerCase();
        if (!inApp || !/^[a-z0-9][a-z0-9-]{2,62}$/.test(room)) return reply(false);
        const u = new URL(`${base}/${room}`); if (own) u.searchParams.set('via', location.hostname);
        return reply(toApp({ type: 'gh-meet', url: String(u) }));
      }
      if (e.data.ghAsk === 'ticket') {
        const r = await fetch(`/api/w/meet/ticket?room=${encodeURIComponent(String(e.data.room || '*'))}`, { credentials: 'same-origin' });
        reply(r.ok ? (await r.json()).ticket || '' : '');
      } else if (e.data.ghAsk === 'new') {
        const r = await fetch('/api/w/meet/new', { method: 'POST', credentials: 'same-origin', headers: { 'x-gh': '1' } }); const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.url) return reply(false);
        const u = new URL(j.url); if (own) u.searchParams.set('via', location.hostname);
        // iPad / Mac app: the call runs in the app's own call screen (the embedded web view has no camera, microphone or call connection there)
        if (inApp) { reply(toApp({ type: 'gh-meet', url: String(u), hostKey: j.hostKey || '' })); f.src = home; return; }
        reply(true); f.src = `${u}#host=${encodeURIComponent(j.hostKey || '')}`; history.replaceState(null, '', `/meet${u.pathname}`);
      }
    } catch { reply(null); }
  });
  addEventListener('message', (e) => { if (e.origin !== base || e.source !== f.contentWindow) return;
    const p = String(e.data?.ghMeetPath || ''); if (/^\/[a-z0-9-]*$/i.test(p)) history.replaceState(null, '', `/meet${p === '/' ? '' : p}`); });
})();
