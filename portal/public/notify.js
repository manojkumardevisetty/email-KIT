// Sounds and desktop notifications on every Workspace page: a soft chime and a notification when new mail arrives,
// a short "sent" sound. Notifications need the person's OK once; we ask with a small bar, never a surprise browser pop-up.
(() => {
  let ctx = null;
  const TONES = { mail: [880, 1174.66], sent: [587.33, 880], meet: [523.25, 659.25, 783.99], knock: [659.25, 659.25], hand: [783.99, 1046.5], alert: [440, 440] };
  window.GHSound = (kind) => {
    try {
      if (localStorage.getItem('gh-sounds') === 'off') return;
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume();
      (TONES[kind] || [600]).forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain(), at = ctx.currentTime + i * 0.12;
        o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.14, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
        o.connect(g).connect(ctx.destination); o.start(at); o.stop(at + 0.33);
      });
    } catch {}
  };
  // browsers only play sound after the first click/key on the page
  const unlock = () => { try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); ctx.resume(); } catch {} };
  addEventListener('pointerdown', unlock, { once: true }); addEventListener('keydown', unlock, { once: true });

  const can = () => 'Notification' in window && Notification.permission === 'granted';
  window.GHNotify = (title, body, url, tag) => {
    if (!can()) return false;
    try { const n = new Notification(title, { body, tag, icon: '/logo.svg', badge: '/logo.svg' }); n.onclick = () => { focus(); if (url) location.href = url; n.close(); }; return true; } catch { return false; }
  };

  // one-time bar: "Turn on desktop notifications"
  function askBar() {
    if (!('Notification' in window) || Notification.permission !== 'default') return;
    try { if (localStorage.getItem('gh-notify-asked')) return; } catch {}
    const bar = document.createElement('div'); bar.className = 'nbar'; bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>Get a sound and a desktop notification for new mail and meetings.</span>';
    const yes = document.createElement('button'); yes.className = 'btn btn--pri'; yes.textContent = 'Turn on';
    const no = document.createElement('button'); no.className = 'btn'; no.textContent = 'Not now';
    const done = () => { try { localStorage.setItem('gh-notify-asked', '1'); } catch {} bar.remove(); };
    yes.onclick = async () => { unlock(); try { await Notification.requestPermission(); } catch {} done(); if (can()) GHNotify('Notifications are on', 'You will hear a chime and see new mail here.'); };
    no.onclick = done; bar.append(yes, no); document.body.appendChild(bar);
  }
  // the bar's look is in style.css (.nbar): the page's security policy blocks styles added from script

  // new mail: poll the inbox lightly, also while the tab is in the background
  let seen = null, timer = 0;
  async function pulse() {
    if (wsUp) { clearTimeout(timer); timer = setTimeout(pulse, 60e3); return; }
    try {
      const r = await fetch('/api/w/mail/pulse', { credentials: 'same-origin', headers: { 'x-gh': '1' } }); if (!r.ok) return;
      const d = await r.json(); const ids = (d.latest || []).map((m) => m.id); window.GH?.setMailBadge?.(d.unread || 0);
      if (seen) {
        const fresh = (d.latest || []).filter((m) => m.unread && !seen.has(m.id) && m.id > Math.max(0, ...seen));
        if (fresh.length) {
          GHSound('mail');
          const m = fresh[0], more = fresh.length > 1 ? ` (+${fresh.length - 1} more)` : '';
          if (document.hidden || !location.pathname.startsWith('/mail')) GHNotify(m.from || 'New email', `${m.subject}${more}`, '/mail', 'gh-mail');
          dispatchEvent(new CustomEvent('gh:newmail', { detail: fresh }));
        }
      }
      seen = new Set([...(seen || []), ...ids]);
    } catch {} finally { clearTimeout(timer); timer = setTimeout(pulse, document.hidden ? 60e3 : 15e3); }
  }
  // read/unread/moved here or in another tab: check again now
  try { new BroadcastChannel('gh-mail').onmessage = () => dispatchEvent(new Event('gh:mailchanged')); } catch { /* old browser */ }
  addEventListener('gh:mailchanged', () => { clearTimeout(timer); timer = setTimeout(pulse, 400); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { clearTimeout(timer); timer = setTimeout(pulse, 200); } });
  // live connection: the server pushes new mail, counts and changes the moment they happen; the slow check above
  // only runs while it is down
  let ws = null, wsUp = false, wsTry = 0; window.GHLive = () => wsUp;
  function onNew(latest) {
    const ids = latest.map((m) => m.id);
    if (seen) {
      const fresh = latest.filter((m) => m.unread && !seen.has(m.id) && m.id > Math.max(0, ...seen));
      if (fresh.length) {
        GHSound('mail');
        const m = fresh[0], more = fresh.length > 1 ? ` (+${fresh.length - 1} more)` : '';
        if (document.hidden || !location.pathname.startsWith('/mail')) GHNotify(m.from || 'New email', `${m.subject}${more}`, '/mail', 'gh-mail');
        dispatchEvent(new CustomEvent('gh:newmail', { detail: fresh }));
      }
    }
    seen = new Set([...(seen || []), ...ids]);
  }
  function live() {
    if (!('WebSocket' in window)) return;
    try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`); } catch { return; }
    ws.onopen = () => { wsUp = true; wsTry = 0; };
    ws.onmessage = (e) => { let d; try { d = JSON.parse(e.data); } catch { return; }
      if (d.t === 'mail') { window.GH?.setMailBadge?.(d.unread || 0); seen = new Set([...(seen || []), ...(d.latest || []).map((m) => m.id)]); dispatchEvent(new CustomEvent('gh:mailstate', { detail: d })); }
      else if (d.t === 'alertmail' && d.items?.length) {   // the server alerts once, after the sorter has decided the tab
        GHSound('mail'); const m = d.items[0], more = d.items.length > 1 ? ` (+${d.items.length - 1} more)` : '';
        if (document.hidden || !location.pathname.startsWith('/mail')) GHNotify(m.from || 'New email', `${m.subject}${more}`, '/mail', 'gh-mail');
        dispatchEvent(new CustomEvent('gh:newmail', { detail: d.items })); }
      else if (d.t === 'chat') dispatchEvent(new CustomEvent('gh:chat', { detail: d }));
      else if (d.t === 'wa') {   // WhatsApp: a client message (sound + notification), or a colleague changed a conversation
        dispatchEvent(new CustomEvent('gh:wa', { detail: d }));
        const m = (d.items || [])[0]; if (m) { GHSound('chat'); if (document.hidden || !location.pathname.startsWith('/whatsapp')) GHNotify(`WhatsApp · ${m.name || '+' + m.wa}`, m.text || 'New message', `/whatsapp?c=${m.wa}`, 'gh-wa'); } }
      else if (d.t === 'tabmail' && d.items?.length) {   // new mail in a tab this person chose to be alerted for
        GHSound('mail'); const m = d.items[0], more = d.items.length > 1 ? ` (+${d.items.length - 1} more)` : '';
        GHNotify(m.from || 'New email', `${m.subject}${more}`, '/mail', 'gh-mail'); dispatchEvent(new CustomEvent('gh:newmail', { detail: d.items })); }
      else if (d.t === 'changed') dispatchEvent(new Event(d.what === 'chat' ? 'gh:chatchanged' : 'gh:mailchanged'));
    };
    ws.onclose = () => { wsUp = false; ws = null; setTimeout(live, Math.min(30_000, 1000 * 2 ** wsTry++)); };
  }
  const start = () => { setTimeout(askBar, 4000); pulse(); live(); };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start); else start();
})();
