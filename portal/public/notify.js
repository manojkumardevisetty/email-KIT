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
  const css = document.createElement('style');
  css.textContent = '.nbar{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:900;display:flex;align-items:center;gap:10px;flex-wrap:wrap;max-width:calc(100vw - 32px);padding:10px 12px 10px 16px;border-radius:14px;background:var(--panel,#fff);color:var(--ink,#111);border:1px solid var(--line,#e5e5ea);box-shadow:0 12px 36px rgba(0,0,0,.18);font-size:13.5px;animation:nbar .3s ease both}.nbar span{flex:1;min-width:180px}@keyframes nbar{from{opacity:0;transform:translate(-50%,10px)}}';
  document.head.appendChild(css);

  // new mail: poll the inbox lightly, also while the tab is in the background
  let seen = null, timer = 0;
  async function pulse() {
    try {
      const r = await fetch('/api/w/mail/pulse', { credentials: 'same-origin', headers: { 'x-gh': '1' } }); if (!r.ok) return;
      const d = await r.json(); const ids = (d.latest || []).map((m) => m.id);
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
    } catch {} finally { clearTimeout(timer); timer = setTimeout(pulse, document.hidden ? 60e3 : 30e3); }
  }
  const start = () => { setTimeout(askBar, 4000); pulse(); };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start); else start();
})();
