// GlobalHostia Meet client (livekit-client UMD global: LivekitClient).
// Start -> pre-join (devices, preview, mic level) -> waiting room or straight in (host) -> call with chat, people, hands, reactions, shared notes.
(() => {
  const LK = window.LivekitClient;
  const $ = (id) => document.getElementById(id);
  // shown inside a company's own web address: keep ?via=<that address> on reloads so Meet stays allowed in its frame
  const VIA = new URLSearchParams(location.search).get('via') || '';
  const withVia = (u) => (VIA && u.startsWith('/') ? `${u}${u.includes('?') ? '&' : '?'}via=${encodeURIComponent(VIA)}` : u);
  window.GHMeetVia = withVia;
  // the link people get: the company's own address when Meet is shown there (guests are sent on to the meeting page)
  const shareUrl = (code) => (VIA ? `https://${VIA}/meet/${code}` : `${location.origin}/${code}`);
  window.GHMeetShare = shareUrl;
  // shown inside the workspace page: ask that page (it holds the person's own sign-in on that address) instead of a sign-in of our own
  const FRAMED = window.parent !== window && !window.ReactNativeWebView;
  // inside the workspace: follow its light/dark setting (sent on load in ?theme= and on every change)
  if (FRAMED) addEventListener('message', (e) => { if (e.source === window.parent && (e.data?.ghTheme === 'dark' || e.data?.ghTheme === 'light')) document.documentElement.dataset.theme = e.data.ghTheme; });
  const askParent = (ask, data = {}) => new Promise((done) => {
    if (!FRAMED) return done(null);
    const id = Math.random().toString(36).slice(2);
    const on = (e) => { if (e.source === window.parent && e.data && e.data.ghReply === id) { removeEventListener('message', on); done(e.data.value ?? null); } };
    addEventListener('message', on); try { window.parent.postMessage({ ghAsk: ask, id, ...data }, '*'); } catch { done(null); }
    setTimeout(() => { removeEventListener('message', on); done(null); }, 5000);
  });
  const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,62}$/;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const S = { code: '', hostKey: '', isHost: false, room: null, recording: false, notesRun: false, notesOn: false, recOn: false, stream: null, audioCtx: null,
    meterRaf: 0, waitId: '', pollT: 0, hostT: 0, timerT: 0, started: 0, hands: new Map(), unread: 0, tab: 'chat', notesT: 0,
    dev: { audioinput: '', audiooutput: '', videoinput: '' }, micOn: true, camOn: true };
  const store = { get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

  // ---------- basics ----------
  function loadBrand(room) {
    return fetch(`/api/config${room ? `?room=${room}` : ''}`).then((r) => r.json()).then((c) => {
      S.retired = !!c.retired;
      $('brand').textContent = c.brand; document.title = `Meet · ${c.brand}`; if (c.home) { S.home = c.home; setTimeout(() => window.__ghTools?.account?.(), 0); }
      if (c.retired) {   // a replaced personal link: say so straight away instead of offering to join
        $('roomTitle').textContent = 'This meeting link is no longer in use';
        $('roomLabel').closest('.sub').textContent = 'Ask the person who invited you for their new link.';
        $('lobby').classList.add('is-retired');   // no camera or device settings either
        const f = $('joinForm'); f.classList.add('is-retired'); f.querySelector('.eyebrow').textContent = 'Link not in use';
        for (const el of f.children) if (el.id !== 'roomTitle' && !el.classList.contains('sub') && !el.classList.contains('eyebrow')) el.hidden = true;
      }
      const b = c.company; window.__ghBrand = b || null;
      if (b?.logo) { const img = document.querySelector('.brand__mark img'); img.src = b.logo; img.parentElement.classList.add('has-logo'); }
      if (/^#[0-9a-f]{6}$/i.test(b?.color || '')) {
        const mix = (hex, to, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) + (parseInt(to.slice(i, i + 2), 16) - parseInt(hex.slice(i, i + 2), 16)) * t).toString(16).padStart(2, '0')).join('');
        const st = document.documentElement.style;
        st.setProperty('--violet', b.color); st.setProperty('--violet-2', mix(b.color, '#ffffff', .25));
        if (document.documentElement.dataset.theme !== 'dark') { st.setProperty('--soft', mix(b.color, '#ffffff', .9)); st.setProperty('--soft-ink', mix(b.color, '#000000', .15)); }
      }
    }).catch(() => {});
  }
  loadBrand('');
  const tick = () => { $('clock').textContent = new Date().toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }); };
  tick(); setInterval(tick, 30000);
  $('theme').onclick = () => { const r = document.documentElement, t = r.dataset.theme === 'dark' ? 'light' : 'dark'; r.dataset.theme = t; store.set('gh-theme', t); };
  $('name').value = store.get('gh-meet-name'); $('email').value = store.get('gh-meet-email');
  // inside the workspace: you are the person signed in there, not whoever last typed a name in this browser
  if (FRAMED) askParent('me').then((u) => { if (!u?.email) return; $('name').value = u.name || $('name').value; $('email').value = u.email; store.set('gh-meet-name', $('name').value); store.set('gh-meet-email', u.email); $('email').dispatchEvent(new Event('input')); });
  const toast = (msg, ms = 3600) => { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); };
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .then(async (r) => ({ ok: r.ok, status: r.status, ...(await r.json().catch(() => ({}))) }));
  const COLORS = ['#3b6ff0', '#14a89c', '#e8475d', '#8a5cf0', '#f28a26', '#2492e6', '#c5386f', '#2fb35a'];
  const colorFor = (s) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
  const initials = (n) => (n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const svgUse = (id) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#${id}`); s.appendChild(u); return s; };
  const show = (id) => { ['start', 'lobby', 'call', 'ended'].forEach((x) => ($(x).hidden = x !== id)); document.body.classList.toggle('incall', id === 'call');
    // pinch-zoom stays available everywhere except the live call screen (where it would knock the layout off)
    const vp = document.querySelector('meta[name=viewport]'); if (vp) vp.content = `width=device-width, initial-scale=1, viewport-fit=cover${id === 'call' ? ', maximum-scale=1, user-scalable=no' : ''}`; try { window.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'view', view: id, back: true, min: true })); } catch {} };
  // short sounds: someone joins, someone leaves, you are in, the meeting ended
  let actx = null;
  const chime = (kind) => {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume();
      const notes = { join: [523.25, 659.25], leave: [659.25, 440], self: [523.25, 659.25, 783.99], end: [783.99, 587.33, 392], knock: [659.25, 880, 659.25, 880], hand: [783.99, 1046.5], host: [392, 523.25, 659.25, 783.99] }[kind] || [600];
      notes.forEach((f, i) => {
        const o = actx.createOscillator(), g = actx.createGain(), at = actx.currentTime + i * 0.13;
        o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.16, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
        o.connect(g).connect(actx.destination); o.start(at); o.stop(at + 0.35);
      });
    } catch {}
  };
  // desktop notification when the call is in another tab or window (asked for when you join)
  const notify = (title, body, tag) => { try { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') { const n = new Notification(title, { body, tag, icon: '/logo.svg' }); n.onclick = () => { focus(); n.close(); }; } } catch {} toApp({ type: 'notify', title, body }); };
  const hostOf = (p) => { try { return !!JSON.parse(p.metadata || '{}').host; } catch { return false; } };
  const toApp = (msg) => { try { window.ReactNativeWebView?.postMessage(JSON.stringify(msg)); } catch {} };
  if (window.ReactNativeWebView) document.body.classList.add('inapp');
  // the invite text people paste into WhatsApp or email, like Google Meet's
  const inviteText = () => { const who = ($('name').value || store.get('gh-meet-name') || '').trim();
    return `${who ? `${who} has invited you` : 'You are invited'} to join a video meeting on ${$('brand').textContent || 'GlobalHostia Workspace'}.\n\nJoin the meeting: ${shareUrl(S.code)}`; };
  const copyLink = async () => {
    const text = inviteText();
    try { await navigator.clipboard.writeText(text); toast('Invitation copied'); } catch { toast(shareUrl(S.code)); }
  };

  // ---------- start ----------
  // meetings are for GlobalHostia Workspace subscribers: "New meeting" signs in on the Home app, which creates it
  $('new').onclick = async () => {
    $('new').disabled = true;
    // inside the workspace (web or the iPad/Mac app) the page makes the meeting: the app opens its own call screen,
    // a browser opens it in this frame. Never make it here first, or the app would get a lobby without camera or mic.
    if (FRAMED) { const ok = await askParent('new'); if (ok) { $('new').disabled = false; return; } }
    const tk = await ticketFor('*');
    const r = tk ? await post('/api/room', { ticket: tk }) : { error: '' };
    $('new').disabled = false;
    if (r.room) { store.set(`gh-host-${r.room}`, r.hostKey); return openLobby(r.room); }
    if (VIA) { if (await askParent('new')) return; toast('Could not start a meeting. Check you are signed in to the workspace, then try again.'); return; }
    if (S.home) { const u = `${S.home.replace(/\/$/, '')}/meet/new`; try { if (window.top !== window) { window.top.location.href = u; return; } } catch { /* fall through */ } location.href = u; return; }
    toast(r.error || 'Sign in to your GlobalHostia Workspace to start a meeting.');
  };
  // a signed-in subscriber gets a short-lived ticket from the Home app (same site, session cookie) to host
  async function ticketFor(room) {
    if (FRAMED) { const t = await askParent('ticket', { room }); if (t) return t; }
    const injected = store.get(`gh-meet-ticket-${room}`) || store.get('gh-meet-ticket-*');   // the phone app puts one here
    if (injected) return injected;
    if (!S.home) await new Promise((r) => setTimeout(r, 400));
    if (!S.home) return '';
    try {
      const r = await fetch(`${S.home.replace(/\/$/, '')}/api/w/meet/ticket?room=${encodeURIComponent(room)}`, { credentials: 'include', signal: AbortSignal.timeout?.(4000) });
      if (!r.ok) return ''; return (await r.json()).ticket || '';
    } catch { return ''; }
  }
  $('codeForm').onsubmit = (e) => {
    e.preventDefault();
    const c = $('code').value.trim().toLowerCase().replace(/^.*\//, '');
    if (ROOM_RE.test(c)) openLobby(c); else toast('Enter a valid meeting code, like abc-defg-hij');
  };

  // ---------- pre-join ----------
  async function openLobby(code, here = false) {
    // inside the iPad/Mac app a meeting runs in the app's call screen: the page hands it over (true) or says go on (false)
    if (FRAMED && !here && await askParent('open', { room: code }) === true) return;
    try { const last = JSON.parse(sessionStorage.getItem(`gh-meet-last-${String(code || '').toLowerCase()}`) || 'null'); if (last) { S.micOn = !!last.mic; S.camOn = !!last.cam; sessionStorage.removeItem(`gh-meet-last-${String(code || '').toLowerCase()}`); } } catch { /* nothing saved */ }
    S.code = code; S.hostKey = store.get(`gh-host-${code}`); S.isHost = !!S.hostKey;
    // recording is off unless the host turns it on; a scheduled meeting link with ?rec=1 starts with it on
    const wantRec = new URLSearchParams(location.search).get('rec') === '1';
    // both are off unless the host turns them on; a scheduled link can ask for them (?rec=1 record, ?notes=1 AI notes)
    const qs = new URLSearchParams(location.search), wantNotes = qs.get('notes') === '1';
    S.recOn = wantRec; S.notesOn = wantNotes;   // only a host can start them (checked again after joining)
    $('recToggle').setAttribute('aria-pressed', String(S.recOn)); $('notesToggle').setAttribute('aria-pressed', String(S.notesOn));
    history.replaceState(null, '', withVia(`/${code}${wantRec || wantNotes ? '?' + [wantRec ? 'rec=1' : '', wantNotes ? 'notes=1' : ''].filter(Boolean).join('&') : ''}`));
    $('roomLabel').textContent = code; $('roomTitle').textContent = S.isHost ? 'Your meeting' : 'Join the meeting';
    $('notesToggle').hidden = !S.isHost; $('recToggle').hidden = !S.isHost; $('joinBtn').textContent = S.isHost ? 'Start meeting' : 'Join now';
    $('previewAv').textContent = initials($('name').value);
    $('lobCode').textContent = code; joinAs();
    if (!$('name').value.trim()) $('joinForm').classList.add('edit');
    S.retired = false; const cfg = loadBrand(code);
    show('lobby');
    await cfg?.catch(() => {});
    if (S.retired) return;   // a link no longer in use: never ask for the camera or microphone
    await startPreview();
    await listDevices();
    if (!$('name').value) $('name').focus();
  }
  $('name').oninput = () => { $('previewAv').textContent = initials($('name').value); joinAs(); };
  $('email').oninput = () => joinAs();
  // phones: "Joining as <name> · Change" under the Join button (the name and email fields open on Change)
  function joinAs() {
    const n = $('name').value.trim(), e = $('email').value.trim();
    $('previewName').textContent = n;
    const p = $('joinAs'); p.replaceChildren();
    if (!n) return;
    p.append('Joining as ', Object.assign(document.createElement('b'), { textContent: n }), e ? ` · ${e}` : '', ' ');
    const c = document.createElement('button'); c.type = 'button'; c.className = 'linkbtn'; c.textContent = '(Change)';
    c.onclick = () => { $('joinForm').classList.add('edit'); $('name').focus(); }; p.append(c);
  }
  // back: inside the app it closes the call screen; on the web it goes to the start page
  $('lobBack').onclick = () => { stopPreview(); if (window.ReactNativeWebView) toApp({ type: 'close' }); else { history.replaceState(null, '', withVia('/')); show('start'); } };
  $('lobSet').onclick = () => $('pSet').click();
  $('copy2').onclick = copyLink;
  $('notesToggle').onclick = () => { S.notesOn = !S.notesOn; $('notesToggle').setAttribute('aria-pressed', String(S.notesOn)); };
  $('recToggle').onclick = () => { S.recOn = !S.recOn; $('recToggle').setAttribute('aria-pressed', String(S.recOn)); };

  function stopPreview() {
    if (S.stream) S.stream.getTracks().forEach((t) => t.stop());
    S.stream = null; cancelAnimationFrame(S.meterRaf);
    if (S.previewTrack) { S.previewTrack.stopProcessor?.().catch(() => {}); S.previewTrack = null; S.proc = null; }
    if (S.audioCtx) { S.audioCtx.close().catch(() => {}); S.audioCtx = null; }
  }
  async function startPreview() {
    stopPreview();
    const want = {
      video: S.camOn ? (S.dev.videoinput ? { deviceId: { exact: S.dev.videoinput } } : true) : false,
      audio: S.micOn ? (S.dev.audioinput ? { deviceId: { exact: S.dev.audioinput } } : true) : false
    };
    S.previewTried = !!want.video;
    if (!want.video && !want.audio) return paintPreview();
    try { S.stream = await navigator.mediaDevices.getUserMedia(want); }
    catch {
      // the chosen microphone or camera is gone (unplugged, or a new id after permission): fall back to the default one
      try { S.stream = await navigator.mediaDevices.getUserMedia({ video: want.video && true, audio: want.audio && true }); S.dev.audioinput = ''; S.dev.videoinput = ''; }
      catch { S.stream = null; $('previewState').textContent = 'Allow camera and microphone in your browser'; }
    }
    paintPreview();
    startMeter(S.stream && S.stream.getAudioTracks()[0]);
  }
  // microphone level bar under the preview
  function startMeter(a) {
    cancelAnimationFrame(S.meterRaf); if (S.audioCtx) { S.audioCtx.close().catch(() => {}); S.audioCtx = null; }
    if (a && window.AudioContext) {
      S.audioCtx = new AudioContext();
      const an = S.audioCtx.createAnalyser(); an.fftSize = 512;
      S.audioCtx.createMediaStreamSource(new MediaStream([a])).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const loop = () => { an.getByteTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128));
        $('meter').style.width = `${Math.min(100, (m / 64) * 100)}%`; if ($('meter2')) $('meter2').style.width = $('meter').style.width; S.meterRaf = requestAnimationFrame(loop); };
      loop();
    } else $('meter').style.width = '0';
  }
  const want0 = (s) => s.previewTried;
  function paintPreview(user) {
    const v = S.stream && S.stream.getVideoTracks()[0];
    $('preview').srcObject = v ? new MediaStream([v]) : null; if (v) $('preview').play?.().catch(() => {});
    if (S.previewTrack) { S.previewTrack.stopProcessor?.().catch(() => {}); S.previewTrack = null; }
    const want = v && S.bg && S.bg.mode !== 'none' && fxOk() ? savedBg() : null;
    if (want) {
      (async () => {
        let lt;
        try {
          if (want.mode === 'image' && !want.image && want.make) want.image = want.make();
          lt = new LK.LocalVideoTrack(v, undefined, true); S.previewTrack = lt;
          if (user) toast('Applying background…', 2000);
          await within(lt.setProcessor(await within(ensureProc(want))));
          if (!lt.processor?.processedTrack) throw new Error('no processed track');
          if (!(await frames(lt.processor.processedTrack))) throw new Error('no frames');
          if (S.previewTrack === lt) { const pv = $('preview'); pv.srcObject = new MediaStream([lt.processor.processedTrack]); pv.play?.().catch(() => {}); }   // iPhone: a new srcObject needs play()
        } catch (e) { fxFail('preview', e); if (lt && S.previewTrack === lt) bgFailed(); }
      })();
    }
    if (!v && S.camOn && want0(S)) S.camOn = false;   // no picture in the preview: join with the camera off, as the lobby shows
    $('previewOff').hidden = !!v;
    $('previewState').textContent = v ? 'Camera preview' : (S.camOn ? 'No camera found' : 'Camera off');
    $('pMic').setAttribute('aria-pressed', String(S.micOn)); $('pCam').setAttribute('aria-pressed', String(S.camOn));
  }
  async function listDevices() {
    let list = [];
    try { list = await navigator.mediaDevices.enumerateDevices(); } catch {}
    const fill = (sel, kind, none) => {
      const items = list.filter((d) => d.kind === kind);
      sel.replaceChildren(...(items.length ? items : [{ deviceId: '', label: none }]).map((d, i) => {
        const o = el('option', null, d.label || `${none.replace('No ', '')} ${i + 1}`); o.value = d.deviceId; return o; }));
      if (S.dev[kind]) sel.value = S.dev[kind];
      sel.disabled = !items.length;
    };
    fill($('dMic'), 'audioinput', 'No microphone'); fill($('dSpk'), 'audiooutput', 'Default speaker'); fill($('dCam'), 'videoinput', 'No camera');
    audioRow();
  }
  // "mic · speaker" summary above Join
  function audioRow() {
    const lab = (sel) => (sel.selectedOptions[0]?.textContent || '').replace(/^Default - /, '').replace(/\s*\(.*\)$/, '').slice(0, 26);
    $('audioMic').textContent = S.micOn ? (lab($('dMic')) || 'Microphone') : 'Mic off';
    $('audioSpk').textContent = canPickSpeaker ? (lab($('dSpk')) || 'Speaker') : 'Phone speaker';
  }
  $('audioRow').onclick = () => $('pSet').click();
  $('dMic').onchange = (e) => { S.dev.audioinput = e.target.value; audioRow(); if (!S.room) startPreview(); else S.room.switchActiveDevice('audioinput', e.target.value).then(() => toast('Microphone changed')).catch(() => toast('Could not use that microphone')); };
  $('dCam').onchange = (e) => { S.dev.videoinput = e.target.value; if (!S.room) startPreview(); else S.room.switchActiveDevice('videoinput', e.target.value).catch(() => {}); };
  $('dSpk').onchange = (e) => {
    S.dev.audiooutput = e.target.value; audioRow();
    if (S.room) S.room.switchActiveDevice('audiooutput', e.target.value).catch(() => {});
    $('audioSink').querySelectorAll('audio').forEach((a) => a.setSinkId?.(e.target.value).catch(() => {}));
  };
  // a short two-note chime on the chosen speaker, so people can check they will hear the meeting
  $('spkTest').onclick = async (e) => {
    e.preventDefault(); const b = e.currentTarget; b.disabled = true; b.textContent = 'Playing…';
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)(); const dest = ctx.createMediaStreamDestination();
      [[660, 0], [880, 0.22]].forEach(([f, t]) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.35); o.connect(g).connect(dest); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.4); });
      const a = new Audio(); a.srcObject = dest.stream; if (a.setSinkId && $('dSpk').value) await a.setSinkId($('dSpk').value).catch(() => {});
      await a.play(); setTimeout(() => { a.pause(); ctx.close(); }, 800);
    } catch { /* no audio output */ }
    setTimeout(() => { b.disabled = false; b.textContent = 'Test'; }, 800);
  };
  // phones and Safari pick the speaker themselves (no setSinkId): hide that picker there
  const canPickSpeaker = 'setSinkId' in HTMLMediaElement.prototype;
  if (!canPickSpeaker) { $('dSpk').closest('.dev').hidden = true; $('spkNote').hidden = false; }
  try { navigator.mediaDevices?.addEventListener?.('devicechange', () => listDevices()); } catch {}
  function soundBar(on) { const b = $('soundOn'); if (b) b.hidden = !on; }
  $('soundOn').onclick = () => { S.room?.startAudio().then(() => soundBar(!S.room?.canPlaybackAudio)).catch(() => {}); $('audioSink').querySelectorAll('audio').forEach((a) => a.play?.().catch(() => {})); };
  $('pMic').onclick = async () => {
    S.micOn = !S.micOn; $('pMic').setAttribute('aria-pressed', String(S.micOn)); audioRow();
    if (!S.stream) return startPreview();
    if (!S.micOn) { S.stream.getAudioTracks().forEach((t) => { t.stop(); S.stream.removeTrack(t); }); startMeter(null); return; }
    try {
      const a = (await navigator.mediaDevices.getUserMedia({ audio: S.dev.audioinput ? { deviceId: { exact: S.dev.audioinput } } : true })).getAudioTracks()[0];
      if (a) { S.stream.addTrack(a); startMeter(a); }
    } catch { toast('Microphone not available'); }
  };
  $('devDone').onclick = () => { $('lobby').classList.remove('show-dev'); $('pSet').setAttribute('aria-expanded', 'false'); };
  $('pSet').onclick = () => { const on = !$('lobby').classList.contains('show-dev'); $('lobby').classList.toggle('show-dev', on); $('pSet').setAttribute('aria-expanded', String(on)); if (on) listDevices(); };
  $('pCam').onclick = () => { S.camOn = !S.camOn; startPreview(); };

  $('joinForm').onsubmit = async (e) => {
    e.preventDefault();
    $('joinErr').textContent = '';
    const name = $('name').value.trim(), email = $('email').value.trim();
    store.set('gh-meet-name', name); store.set('gh-meet-email', email);
    try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); } catch {}
    $('joinBtn').disabled = true;
    const ticket = S.hostKey ? '' : await ticketFor(S.code);
    const account = await (window.__ghTools?.account?.() || Promise.resolve('')).catch(() => '');
    const t = await post('/api/token', { room: S.code, name, email, account, hostKey: S.hostKey, ticket });
    $('joinBtn').disabled = false;
    if (!t.ok) { $('joinErr').textContent = t.error || 'Could not join. Try again.'; return; }
    if (t.hostKey) { S.hostKey = t.hostKey; S.isHost = true; store.set(`gh-host-${S.code}`, t.hostKey); }
    if (t.waiting) { $('wait').querySelector('h2').textContent = t.noHost ? 'Waiting for the meeting to start' : 'Waiting for the host';
      $('wait').querySelector('.sub').textContent = t.noHost ? 'The organiser has not started this meeting yet. You will be let in once they join.' : 'The host will let you in shortly. Your camera and sound stay ready.';
      return waitForHost(t.id); }
    join(t);
  };

  function waitForHost(id) {
    S.waitId = id; $('joinForm').hidden = true; $('wait').hidden = false;
    const poll = async () => {
      const r = await fetch(`/api/lobby/${S.code}/${id}`).then((x) => x.json()).catch(() => ({ status: 'waiting' }));
      if (r.status === 'admitted') { S.waitId = ''; $('wait').hidden = true; $('joinForm').hidden = false; return join(r); }
      if (r.status === 'denied' || r.status === 'gone') {
        S.waitId = ''; $('wait').hidden = true; $('joinForm').hidden = false;
        $('joinErr').textContent = r.status === 'denied' ? 'The host did not let you in.' : 'Your request expired. Ask to join again.';
        return;
      }
      S.pollT = setTimeout(poll, 2000);
    };
    poll();
  }
  $('cancelWait').onclick = () => {
    clearTimeout(S.pollT);
    if (S.waitId) fetch(`/api/lobby/${S.code}/${S.waitId}`, { method: 'DELETE' }).catch(() => {});
    S.waitId = ''; $('wait').hidden = true; $('joinForm').hidden = false;
  };


  // ---------- background: blur or an image (runs on this device; nothing is uploaded) ----------
  const BG = (() => { try { return JSON.parse(store.get('gh-meet-bg') || '{}'); } catch { return {}; } })();
  S.bg = { mode: BG.mode || 'none', id: BG.id || 'none', image: BG.image || '' };
  S.proc = null; S.previewTrack = null;
  // iPhone/iPad (Safari and in-app browsers): the person mask comes out misaligned, so effects stay off there for now
  const IOS_WEBKIT = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const fxOk = () => !IOS_WEBKIT && !!(window.GHEffects && window.GHEffects.supported());
  // background effect failed on this device: say so on screen (it used to fail silently) and log it on the server
  const fxFail = (where, e) => {
    console.warn('background', where, e);
    try { fetch('/api/clientlog', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ where, msg: String(e?.stack || e?.message || e).slice(0, 400) }) }); } catch {}
  };
  // a processor that never starts (no error, no picture) counts as failed after 12 s
  const within = (p, ms = 12000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`timed out after ${ms / 1000}s`)), ms))]);
  function paintBg(draw) { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const x = c.getContext('2d'); draw(x, c); return c.toDataURL('image/jpeg', 0.88); }
  const grad = (x, stops, x0 = 0, y0 = 0, x1 = 1280, y1 = 720) => { const g = x.createLinearGradient(x0, y0, x1, y1); stops.forEach(([o, col]) => g.addColorStop(o, col)); return g; };
  function presets() {
    const brand = window.__ghBrand || null, color = /^#[0-9a-f]{6}$/i.test(brand?.color || '') ? brand.color : '#5b34d0';
    const list = [
      { id: 'none', label: 'No effect', mode: 'none' },
      { id: 'blur', label: 'Blur', mode: 'blur', radius: 14 },
      { id: 'blur2', label: 'Strong blur', mode: 'blur', radius: 32 },
      { id: 'banner', label: brand?.name ? `${brand.name} banner` : 'Company banner', mode: 'image', make: () => paintBg((x) => {
        x.fillStyle = grad(x, [[0, color], [1, '#14112a']]); x.fillRect(0, 0, 1280, 720);
        x.globalAlpha = 0.14; x.fillStyle = '#fff'; for (let i = 0; i < 9; i++) { x.beginPath(); x.arc(1280 - i * 40, -60 + i * 30, 260 + i * 40, 0, Math.PI * 2); x.fill(); } x.globalAlpha = 1;
        x.fillStyle = 'rgba(255,255,255,.92)'; x.font = '700 54px Inter, system-ui, sans-serif'; x.textAlign = 'right';
        x.fillText(brand?.name || 'GlobalHostia Workspace', 1220, 110); x.font = '500 26px Inter, system-ui, sans-serif'; x.fillStyle = 'rgba(255,255,255,.7)'; x.fillText('Workspace Meet', 1220, 152); }) },
      { id: 'gh', label: 'GlobalHostia', mode: 'image', make: () => paintBg((x) => {
        x.fillStyle = grad(x, [[0, '#E8508A'], [0.6, '#A3205A'], [1, '#3b0d24']]); x.fillRect(0, 0, 1280, 720);
        x.fillStyle = 'rgba(255,212,0,.9)'; x.beginPath(); x.moveTo(980, 0); x.lineTo(1280, 0); x.lineTo(1280, 300); x.closePath(); x.fill();
        x.fillStyle = 'rgba(255,255,255,.9)'; x.font = '700 44px Inter, system-ui, sans-serif'; x.textAlign = 'left'; x.fillText('GlobalHostia', 60, 660); }) },
      { id: 'office', label: 'Office', mode: 'image', make: () => paintBg((x) => {
        x.fillStyle = grad(x, [[0, '#e9e4da'], [1, '#c9c0b0']], 0, 0, 0, 720); x.fillRect(0, 0, 1280, 720);
        x.fillStyle = '#b9ad98'; x.fillRect(0, 520, 1280, 200); x.fillStyle = 'rgba(255,255,255,.55)';
        for (let i = 0; i < 4; i++) x.fillRect(90 + i * 300, 80, 220, 330); x.fillStyle = '#6f8f5a'; x.beginPath(); x.ellipse(1150, 470, 70, 120, 0, 0, Math.PI * 2); x.fill(); x.fillStyle = '#8a6d4c'; x.fillRect(1120, 520, 60, 120); }) },
      { id: 'night', label: 'Night', mode: 'image', make: () => paintBg((x) => {
        x.fillStyle = grad(x, [[0, '#0b1026'], [1, '#2b1b4f']], 0, 0, 0, 720); x.fillRect(0, 0, 1280, 720);
        for (let i = 0; i < 60; i++) { x.fillStyle = `rgba(255,255,255,${(i % 5) / 6 + 0.1})`; x.fillRect((i * 211) % 1280, (i * 97) % 420, 2, 2); }
        x.fillStyle = '#05070f'; for (let i = 0; i < 16; i++) { const w = 50 + (i * 37) % 70, h = 120 + (i * 53) % 260; x.fillRect(i * 82, 720 - h, w, h); } }) },
    ];
    if (S.bg.id === 'upload' && S.bg.image) list.push({ id: 'upload', label: 'Your image', mode: 'image', image: S.bg.image });
    return list;
  }
  async function ensureProc(opt) {
    const mode = opt.mode === 'blur' ? { mode: 'background-blur', blurRadius: opt.radius || 10 } : opt.mode === 'image' ? { mode: 'virtual-background', imagePath: opt.image } : { mode: 'disabled' };
    if (!S.proc) S.proc = window.GHEffects.create(mode); else await S.proc.switchTo(mode);
    return S.proc;
  }
  // an effect that "works" but never produces a picture (some phones and in-app browsers): check, undo, and say so
  const FX_FAIL = 'Background effects did not start on this device. Try Chrome or Edge on a computer, or an Android phone.';
  function frames(track, ms = 5000) {
    return new Promise((ok) => {
      if (!track) return ok(false);
      const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.srcObject = new MediaStream([track]); v.play().catch(() => {});
      const t0 = Date.now(); const tick = () => { if (v.videoWidth > 0 && v.currentTime > 0) { v.srcObject = null; ok(true); } else if (Date.now() - t0 > ms) { v.srcObject = null; ok(false); } else setTimeout(tick, 250); }; tick();
    });
  }
  async function applyBg(opt, save = true) {
    if (opt.mode === 'image' && !opt.image && opt.make) opt.image = opt.make();
    S.bg = { mode: opt.mode, id: opt.id, image: opt.mode === 'image' ? opt.image : '' };
    if (save) store.set('gh-meet-bg', JSON.stringify(S.bg.id === 'upload' || S.bg.mode !== 'image' ? S.bg : { ...S.bg, image: '' }));
    if (opt.mode !== 'none' && !fxOk()) { toast(IOS_WEBKIT ? 'Background effects are not available on iPhone and iPad yet. They work on a computer and on Android.' : 'Background effects are not supported in this browser'); return; }
    try {
      if (S.room) {
        const pub = S.room.localParticipant.getTrackPublication(LK.Track.Source.Camera), track = pub && pub.track;
        if (track) { if (opt.mode === 'none') { if (track.getProcessor && track.getProcessor()) await track.stopProcessor(); } else {
          if (save) toast('Applying background…', 2000);
          const p = await within(ensureProc(opt)); if (track.getProcessor?.() !== p) await within(track.setProcessor(p));
          if (!(await frames(p.processedTrack))) { await track.stopProcessor().catch(() => {}); throw new Error('no frames'); } } }
        else if (opt.mode !== 'none') toast('Turn on your camera to use a background');
      } else paintPreview(true);
    } catch (e) { fxFail('call', e); bgFailed(); }
    markBg();
  }
  function bgFailed() { S.bg = { mode: 'none', id: 'none', image: '' }; store.set('gh-meet-bg', JSON.stringify(S.bg)); markBg(); toast(FX_FAIL, 6000); if (!S.room) paintPreview(); }
  function markBg() { document.querySelectorAll('.bgopt').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === S.bg.id))); ['pBg', 'bg'].forEach((id) => $(id) && $(id).setAttribute('aria-pressed', String(S.bg.mode !== 'none'))); }
  function openBg() {
    const g = $('bgGrid'); g.replaceChildren();
    for (const o of presets()) {
      const b = el('button', `bgopt${o.mode === 'none' ? ' bgopt--plain' : o.mode === 'blur' ? ' bgopt--blur' : ''}`); b.type = 'button'; b.dataset.id = o.id;
      b.setAttribute('aria-label', o.label); b.append(el('span', null, o.label));
      if (o.mode === 'image') { if (!o.image && o.make) o.image = o.make(); b.style.backgroundImage = `url("${o.image}")`; }
      b.onclick = () => applyBg(o); g.append(b);
    }
    $('bgNote').textContent = fxOk() ? 'Only your camera picture changes. The effect runs on this device.' : (IOS_WEBKIT ? 'Background effects are not available on iPhone and iPad yet. They work on a computer and on Android.' : 'This browser cannot change the background. Try Chrome or Edge on a computer.');
    markBg(); $('bgSheet').hidden = false; $('bgClose').focus();
  }
  $('pBg').onclick = openBg; $('bg').onclick = openBg;
  $('bgClose').onclick = () => { $('bgSheet').hidden = true; };
  $('bgSheet').onclick = (e) => { if (e.target === $('bgSheet')) $('bgSheet').hidden = true; };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('bgSheet').hidden) $('bgSheet').hidden = true; });
  $('bgFile').onchange = (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    if (f.size > 8 * 1024 * 1024) return toast('Pick an image under 8 MB');
    const img = new Image(); img.onload = () => {
      const data = paintBg((x) => { const r = Math.max(1280 / img.width, 720 / img.height), w = img.width * r, h = img.height * r; x.drawImage(img, (1280 - w) / 2, (720 - h) / 2, w, h); });
      URL.revokeObjectURL(img.src); applyBg({ id: 'upload', label: 'Your image', mode: 'image', image: data }); openBg();
    };
    img.onerror = () => toast('That image could not be opened'); img.src = URL.createObjectURL(f); e.target.value = '';
  };
  /** Restore the saved choice (images other than uploads are drawn again on this device). */
  function savedBg() { if (S.bg.mode === 'none' || !fxOk()) return null;   // a background saved earlier is not used where effects are off (iPhone/iPad)
    const o = presets().find((p) => p.id === S.bg.id); return o ? { ...o, image: S.bg.id === 'upload' ? S.bg.image : o.image } : null; }

  // ---------- call ----------
  async function join(t) {
    stopPreview();
    // quality: clean 48 kHz voice (echo cancellation, noise suppression, voice isolation where the browser has it,
    // redundant audio against packet loss), 720p camera with simulcast, sharp 1080p screen sharing
    const P = LK.VideoPresets, SP = LK.ScreenSharePresets, AP = LK.AudioPresets;
    // sharper video: pick the layer for the real screen pixels (phones are 2-3x), 30 fps, higher top bitrate,
    // hardware H.264 on iPhone/iPad/Safari (VP9 is software there and drops resolution when the phone is busy)
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent));
    const HD = { maxBitrate: 2_500_000, maxFramerate: 30 };
    // opt-in Full HD camera (~4.5 Mbps top layer) and music mode (stereo Opus 128 kbps, no noise suppression or auto gain)
    const fhd = store.get('gh-cam-q') === '1080', music = S.noise === 'music';
    const room = new LK.Room({ adaptiveStream: { pixelDensity: 'screen' }, dynacast: true,
      audioCaptureDefaults: { ...(window.__ghNoise?.() || { echoCancellation: true, noiseSuppression: true, autoGainControl: true, voiceIsolation: true }), channelCount: music ? 2 : 1, sampleRate: 48000, ...(S.dev.audioinput ? { deviceId: S.dev.audioinput } : {}) },
      videoCaptureDefaults: { resolution: { ...(fhd ? P.h1080 : P.h720).resolution, frameRate: 30 }, ...(S.facing && !S.dev.videoinput && window.matchMedia('(pointer: coarse)').matches ? { facingMode: S.facing } : {}), ...(S.dev.videoinput ? { deviceId: S.dev.videoinput } : {}) },
      publishDefaults: { audioPreset: music ? { maxBitrate: 128_000 } : AP.speech ? { maxBitrate: 64_000 } : undefined, dtx: !music, red: !music, forceStereo: music, simulcast: true,
        videoEncoding: fhd ? { maxBitrate: 4_500_000, maxFramerate: 30 } : HD, videoSimulcastLayers: fhd ? [P.h360, P.h720] : [P.h180, P.h540 || P.h360], videoCodec: apple ? 'h264' : 'vp9', backupCodec: true,
        // shared screens: one full-resolution layer (no blurry small copies), enough bits for text and charts
        screenShareEncoding: { maxBitrate: 4_500_000, maxFramerate: 12, priority: 'high' }, screenShareSimulcastLayers: [], degradationPreference: 'maintain-resolution' },
      audioOutput: S.dev.audiooutput ? { deviceId: S.dev.audiooutput } : undefined });
    S.room = room;
    const E = LK.RoomEvent;
    [E.ParticipantConnected, E.ParticipantDisconnected, E.TrackSubscribed, E.TrackUnsubscribed, E.LocalTrackPublished,
      E.LocalTrackUnpublished, E.TrackMuted, E.TrackUnmuted, E.ActiveSpeakersChanged].forEach((ev) => room.on(ev, render));
    room.on(E.ParticipantConnected, (p) => { const h = hostOf(p); toast(`${p.name || 'Someone'} joined${h ? ' (host)' : ''}`); chime(h ? 'host' : 'join'); notify(`${p.name || 'Someone'} joined the call`, `Meeting ${S.code}`, 'gh-join'); shareStateWith(p); });
    // the leave sound waits a moment: when the host ends the meeting everyone drops at once, and only the end sound should play
    room.on(E.ParticipantDisconnected, (p) => { S.hands.delete(p.identity); toast(`${p.name || 'Someone'} left${hostOf(p) ? ' — the host left the call' : ''}`); clearTimeout(S.leaveT); S.leaveT = setTimeout(() => S.room && chime('leave'), 400); render(); });
    room.on(E.Disconnected, (reason) => {
      clearInterval(S.timerT); clearTimeout(S.hostT);
      const byHost = reason === LK.DisconnectReason?.ROOM_DELETED || S.endedByMe;
      try { sessionStorage.setItem(`gh-meet-last-${S.code}`, JSON.stringify({ mic: !!S.micOn, cam: !!S.camOn })); } catch { /* private mode */ }
      try { S.stream?.getTracks().forEach((x) => x.stop()); room.localParticipant.getTrackPublications?.().forEach((pub) => pub.track?.stop()); } catch {}
      S.room = null; clearTimeout(S.leaveT); clearTimeout(toast.t); $('toast').hidden = true; closeMore(); $('unread2').hidden = true; chime(byHost ? 'end' : 'leave'); soundBar(false); $('audioSink').replaceChildren(); $('lobbyDevices').appendChild($('devices'));
      const removed = reason === LK.DisconnectReason?.PARTICIPANT_REMOVED;
      $('endedTitle').textContent = S.endedByMe ? 'You ended the meeting for everyone' : byHost ? 'The host ended the meeting' : removed ? 'The host removed you from the meeting' : S.leftByMe ? 'You left the meeting' : 'You were disconnected';
      $('endedSub').textContent = byHost ? 'Everyone has left the call. If it was recorded, notes arrive by email shortly.' : removed ? 'Contact the host if you think this was a mistake.' : 'Thanks for joining.';
      $('rejoin').hidden = byHost || removed; show('ended');
      toApp({ type: 'left', ended: byHost });
    });
    // everyone's voice: each remote audio track plays through its own hidden <audio> (on the chosen speaker)
    const sink = $('audioSink');
    room.on(E.TrackSubscribed, (track) => {
      if (track.kind !== 'audio') return;
      const a = track.attach(); a.autoplay = true; a.playsInline = true; a.setAttribute('playsinline', '');
      if (S.dev.audiooutput && a.setSinkId) a.setSinkId(S.dev.audiooutput).catch(() => {});
      sink.appendChild(a); a.play?.().catch(() => soundBar(true));
    });
    room.on(E.TrackUnsubscribed, (track) => { if (track.kind === 'audio') track.detach().forEach((x) => x.remove()); });
    room.on(E.AudioPlaybackStatusChanged, () => soundBar(!room.canPlaybackAudio));
    room.on(E.MediaDevicesChanged, listDevices);
    room.on(E.LocalTrackUnpublished, () => render());
    room.on(E.TrackMuted, (pub, p) => {
      if (p !== room.localParticipant || pub.source !== LK.Track.Source.Camera || $('cam').getAttribute('aria-pressed') !== 'true' || document.hidden) return;
      setTimeout(() => { if (S.room === room && pub.isMuted && $('cam').getAttribute('aria-pressed') === 'true') pub.track?.restartTrack?.({ facingMode: S.facing }).then(() => pub.unmute?.()).then(render).catch(() => {}); }, 700);
    });
    room.on(E.ActiveSpeakersChanged, (sp) => {
      const r = (sp || []).find((x) => x !== room.localParticipant); if (!r) return;
      const id = `c-${r.identity}`, now = Date.now();
      if (id !== S.speakerId && now - (S.speakerAt || 0) > 1500) { S.speakerId = id; S.speakerAt = now; render(); }
      else if (id === S.speakerId) S.speakerAt = now;
    });
    room.on(E.RecordingStatusChanged, (on) => { if (!on) { setRecording(false); setNotes(false); } });
    room.on(E.DataReceived, onData);
    try { await room.connect(t.url, t.token); }
    catch { $('joinErr').textContent = 'Could not connect to the meeting server. Check your connection and try again.'; S.room = null; return; }
    show('call'); loadBrand(S.code);
    // get the background-effect files ready while the call settles, so choosing a blur is instant
    (window.requestIdleCallback || ((f) => setTimeout(f, 2500)))(() => { try { if (fxOk()) window.GHEffects?.warm?.(); } catch {} });
    room.startAudio().then(() => soundBar(!room.canPlaybackAudio)).catch(() => soundBar(true));
    $('setPane').appendChild($('devices'));               // microphone, speaker and camera can be changed during the call too
    if (window.matchMedia('(max-width: 900px)').matches) $('call').classList.add('no-side');
    await room.localParticipant.setCameraEnabled(S.camOn).catch(() => toast('Camera not available'));
    { const b = savedBg(); if (b && S.camOn) setTimeout(() => applyBg(b, false), 300); }
    await room.localParticipant.setMicrophoneEnabled(S.micOn).catch(() => toast('Microphone not available'));
    setPressed('mic', S.micOn); setPressed('cam', S.camOn);
    $('rec').hidden = !S.isHost; $('notesBtn').hidden = !S.isHost; $('openRow').hidden = !S.isHost;
    S.started = Date.now(); S.timerT = setInterval(() => {
      const s = Math.floor((Date.now() - S.started) / 1000), h = Math.floor(s / 3600);
      $('timer').textContent = `${h ? h + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    }, 1000);
    setRecording(!!t.recording); setNotes(!!t.notes);
    if (S.isHost) { hostPoll(); if (S.recOn && !S.recording) toggleRecording(); if (S.notesOn && !S.notesRun) toggleNotes(); }
    render(); window.__ghTools?.joined();
  }
  const setPressed = (id, on) => $(id).setAttribute('aria-pressed', String(!!on));
  // the host tells everyone which of the two is running, so each person's badges are right
  const tellRec = () => { if (S.isHost && S.room) send('rec', { video: S.recording, notes: S.notesRun }); };
  function setRecording(on) {
    S.recording = !!on; $('recBadge').hidden = !on; setPressed('rec', on);
    $('rec').title = on ? 'Stop recording' : 'Record the meeting';
  }
  function setNotes(on) {
    S.notesRun = !!on; $('notesBadge').hidden = !on; setPressed('notesBtn', on);
    $('notesBtn').title = on ? 'Stop AI notes' : 'AI notes';
    $('assistText').textContent = on
      ? 'AI notes are on. After the call the assistant writes the transcript, decisions and action items, and emails them to everyone who gave an email.'
      : 'Turn on AI notes to have the assistant write the transcript, decisions and action items. Everyone who gave an email gets them after the call. Recording the video is a separate switch.';
    window.__ghTools?.paint?.();
  }

  function tile(id, p, screen) {
    let t = document.getElementById(id);
    if (t) return t;
    t = el('div', 'tile' + (p === S.room.localParticipant && !screen ? ' is-local' : '') + (screen ? ' is-screen' : '')); t.id = id;
    const av = el('div', 'tile__av'); const a = el('span', null, initials(p.name || p.identity)); a.style.background = colorFor(p.identity); av.appendChild(a);
    const v = el('video'); v.autoplay = true; v.playsInline = true; if (p === S.room.localParticipant) v.muted = true;
    const nm = el('span', 'tile__name');
    const acts = el('div', 'tile__acts');
    const pinB = el('button', 'tile__act tile__pin'); pinB.type = 'button'; pinB.title = 'Pin to the main screen'; pinB.setAttribute('aria-label', 'Pin'); pinB.append(svgUse('i-pin'));
    const fsB = el('button', 'tile__act'); fsB.type = 'button'; fsB.title = 'Full screen (double-click)'; fsB.setAttribute('aria-label', 'Full screen'); fsB.append(svgUse('i-full'));
    pinB.onclick = (e) => { e.stopPropagation(); togglePin(id); }; fsB.onclick = (e) => { e.stopPropagation(); fullTile(t); };
    acts.append(pinB, fsB);
    t.append(av, v, nm, acts); $('grid').appendChild(t);
    // one tap or click pins / unpins; two quick ones open full screen (works the same with a mouse and a finger)
    let last = 0, timer = 0;
    t.addEventListener('pointerup', (e) => {
      if (e.target.closest('button') || document.body.classList.contains('mini')) return;
      const now = Date.now();
      if (now - last < 320) { clearTimeout(timer); last = 0; fullTile(t); return; }
      last = now; clearTimeout(timer); timer = setTimeout(() => togglePin(id), 330);
    });
    return t;
  }
  function togglePin(id) {
    S.pin = S.pin === id ? '' : id; render();
    toast(S.pin ? 'Pinned to the main screen. Tap again to unpin.' : 'Unpinned', 1800);
  }
  // full screen for one tile: the browser's full screen, or the iPhone's own video player
  function fullTile(t) {
    const v = t.querySelector('video:not([hidden])');
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
    if (t.requestFullscreen) t.requestFullscreen({ navigationUI: 'hide' }).then(() => { try { screen.orientation?.lock?.('landscape').catch(() => {}); } catch {} }).catch(() => v?.webkitEnterFullscreen?.());
    else if (v?.webkitEnterFullscreen) v.webkitEnterFullscreen();
  }
  document.addEventListener('fullscreenchange', () => { document.body.classList.toggle('tile-fs', !!document.fullscreenElement && document.fullscreenElement.classList?.contains('tile')); });
  function render() {
    const room = S.room; if (!room) return;
    // remember where every tile is, so the layout change can glide instead of jumping (tools.js finishes the move)
    S.rects = new Map([...$('grid').children].map((c) => [c.id, c.getBoundingClientRect()]));
    const all = [room.localParticipant, ...room.remoteParticipants.values()];
    const keep = new Set();
    for (const p of all) {
      const me = p === room.localParticipant;
      const scr = p.getTrackPublication(LK.Track.Source.ScreenShare);
      if (scr?.track) { const s = tile(`s-${p.identity}`, p, true); keep.add(s.id); scr.track.attach(s.querySelector('video'));
        s.querySelector('.tile__name').textContent = `${me ? 'You are' : (p.name || 'Someone') + ' is'} presenting`; }
      const t = tile(`c-${p.identity}`, p, false); keep.add(t.id);
      const cam = p.getTrackPublication(LK.Track.Source.Camera), v = t.querySelector('video');
      if (cam?.track && !cam.isMuted) { cam.track.attach(v); v.hidden = false; } else v.hidden = true;
      t.classList.toggle('is-back', me && S.facing === 'environment');
      const nm = t.querySelector('.tile__name'); nm.replaceChildren();
      if (!p.isMicrophoneEnabled) nm.appendChild(svgUse('i-mic'));
      nm.append(me ? 'You' : (p.name || 'Guest'));
      t.classList.toggle('is-speaking', p.isSpeaking);
      let hb = t.querySelector('.tile__hand');
      if (S.hands.get(p.identity)) { if (!hb) { hb = el('span', 'tile__hand'); hb.append(svgUse('i-hand'), 'Hand raised'); t.appendChild(hb); } } else if (hb) hb.remove();
    }
    [...$('grid').children].forEach((c) => { if (!keep.has(c.id) && !c.classList.contains('stay')) c.remove(); });
    $('count').textContent = all.length === 1 ? "You're the only one here" : `${all.length} in call`;
    // layout like Google Meet on phones: alone → invite card + small self view; one other → them full screen + you small
    const g = $('grid'), n = [...g.children].filter((c) => !c.classList.contains('stay')).length;   // not the resize handle g.dataset.n = String(Math.min(n, 5));
    g.classList.toggle('grid--alone', all.length === 1); g.classList.toggle('grid--pair', all.length === 2 && n === 2);
    $('alone').hidden = all.length !== 1; $('aloneLink').textContent = shareUrl(S.code).replace(/^https?:\/\//, '');
    // the "main" video: the one that floats (picture in picture) and the one the app's mini window shows
    const kids = [...g.children].filter((c) => c.classList.contains('tile'));
    if (S.pin && !kids.some((c) => c.id === S.pin)) S.pin = '';
    const byId = (id) => kids.find((c) => c.id === id);
    const remoteScreen = kids.find((c) => c.classList.contains('is-screen') && c.id !== `s-${room.localParticipant.identity}`);
    const myScreen = byId(`s-${room.localParticipant.identity}`);
    const main = (S.pin && byId(S.pin)) || remoteScreen || (S.speakerId && byId(S.speakerId)) || myScreen
      || kids.find((c) => !c.classList.contains('is-local') && !c.querySelector('video').hidden)
      || kids.find((c) => !c.classList.contains('is-local')) || g.firstElementChild;
    g.dataset.screen = remoteScreen || myScreen ? '1' : ''; g.dataset.pinned = S.pin ? '1' : '';
    kids.forEach((c) => c.classList.toggle('is-pinned', c.id === S.pin));
    [...g.children].forEach((c) => c.classList.toggle('is-main', c === main));
    renderPeople(all);
    window.__ghTools?.afterRender(all);
  }
  // picture in picture: keep watching the call over other apps and tabs
  const pipVideo = () => { const m = document.querySelector('#grid .is-main video:not([hidden])') || document.querySelector('#grid video:not([hidden])'); return m; };
  const pipOK = !!(document.pictureInPictureEnabled || HTMLVideoElement.prototype.webkitSetPresentationMode);
  async function pip(on) {
    try {
      if (document.pictureInPictureElement) { if (on !== true) await document.exitPictureInPicture(); return; }
      const v = pipVideo(); if (!v || on === false) return;
      if (v.requestPictureInPicture && document.pictureInPictureEnabled) await v.requestPictureInPicture();
      else if (v.webkitSetPresentationMode) v.webkitSetPresentationMode(v.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture');
    } catch { if (on === undefined) toast('Floating video is not available here'); }
  }
  if (pipOK) { $('pip').hidden = false; $('pip').onclick = () => pip(); }
  try { navigator.mediaSession?.setActionHandler?.('enterpictureinpicture', () => pip(true)); } catch {}
  document.addEventListener('visibilitychange', () => { if (S.room && document.hidden) pip(true); });
  // the phone app shrinks the call to a small window while you use other screens
  window.ghPip = () => pip(true);
  window.ghMini = (on) => { document.body.classList.toggle('mini', !!on); return true; };
  function renderPeople(all) {
    const box = $('people'); box.replaceChildren();
    for (const p of all) {
      const me = p === S.room.localParticipant;
      let host = false; try { host = JSON.parse(p.metadata || '{}').host; } catch {}
      const row = el('div', 'person');
      const av = el('span', 'av', initials(p.name || p.identity)); av.style.background = colorFor(p.identity);
      const nm = el('span', 'nm', `${p.name || 'Guest'}${me ? ' (you)' : ''}`); if (host) nm.appendChild(el('small', null, 'Host'));
      row.append(av, nm);
      if (S.hands.get(p.identity)) { const h = svgUse('i-hand'); h.classList.add('hand'); row.appendChild(h); }
      if (!p.isMicrophoneEnabled) row.appendChild(svgUse('i-mic'));
      box.appendChild(row);
    }
  }

  // host: waiting room
  async function hostAction(action, extra = {}) {
    const r = await post(`/api/host/${S.code}`, { hostKey: S.hostKey, action, ...extra });
    if (!r.ok) return;
    $('openRoom').checked = !!r.open;
    const list = r.waiting || [];
    $('waitingBox').hidden = !list.length;
    $('waitN').hidden = !list.length; $('waitN').textContent = String(list.length);
    const box = $('waitingList'); const before = box.childElementCount; box.replaceChildren();
    for (const w of list) {
      const row = el('div', 'wrow'); row.appendChild(el('span', null, w.name));
      const yes = el('button', 'btn btn--primary', 'Let in'); yes.type = 'button'; yes.onclick = () => hostAction('admit', { id: w.id });
      const no = el('button', 'btn', 'Deny'); no.type = 'button'; no.onclick = () => hostAction('deny', { id: w.id });
      row.append(yes, no); box.appendChild(row);
    }
    // a clear card on the call (not just a badge) until the host answers; sound + notification for each new person
    const known = S.knownWait || (S.knownWait = new Set()); const fresh = list.filter((w) => !known.has(w.id)); list.forEach((w) => known.add(w.id));
    if (fresh.length) { chime('knock'); notify(`${fresh[0].name} is waiting to join`, 'Open the call to let them in', 'gh-knock'); }
    const k = $('knock'), w0 = list[0]; k.hidden = !w0;
    if (w0) {
      $('knockT').textContent = w0.name; $('knockAv').textContent = initials(w0.name); $('knockAv').style.background = colorFor(w0.name);
      $('knockS').textContent = list.length > 1 ? `and ${list.length - 1} more want to join` : 'wants to join this call';
      $('knockYes').onclick = () => hostAction('admit', { id: w0.id }); $('knockNo').onclick = () => hostAction('deny', { id: w0.id });
      $('knockAll').hidden = list.length < 2; $('knockAll').textContent = `Let all ${list.length} in`; $('knockAll').onclick = () => hostAction('admitAll');
    }
  }
  function hostPoll() { clearTimeout(S.hostT); hostAction('list').finally(() => { S.hostT = setTimeout(hostPoll, 3000); }); }
  $('admitAll').onclick = () => hostAction('admitAll');
  $('openRoom').onchange = (e) => hostAction('open', { open: e.target.checked });

  // data: chat, hands, reactions, notes
  const send = (topic, obj, to) => S.room?.localParticipant.publishData(enc.encode(JSON.stringify(obj)), { reliable: true, topic, destinationIdentities: to }).catch(() => {});
  function onData(payload, p, _kind, topic) {
    let m; try { m = JSON.parse(dec.decode(payload)); } catch { return; }
    const name = p?.name || 'Guest';
    if (topic === 'chat' && typeof m.text === 'string') addMsg(name, m.text.slice(0, 1000), false);
    else if (topic === 'hand' && p) { S.hands.set(p.identity, !!m.up); render(); if (m.up) { toast(`${name} raised a hand`); chime('hand'); notify(`${name} raised a hand`, `Meeting ${S.code}`, 'gh-hand'); } }
    else if (topic === 'react' && typeof m.e === 'string') floatReaction(m.e, name);
    else if (topic === 'notes' && typeof m.text === 'string' && document.activeElement !== $('notes')) $('notes').value = m.text.slice(0, 8000);
    else if (topic === 'rec' && p && hostOf(p) && !S.isHost) { setRecording(!!m.video); setNotes(!!m.notes); }
    else if (topic === 'host' && !p && typeof m.hostKey === 'string') becomeHost(m.hostKey);   // sent by the meet server only
    else window.__ghTools?.onData(topic, m, p);   // timer, polls, Q&A, host controls (tools.js)
  }
  // another host handed the meeting over: this person now has the host controls
  function becomeHost(k) {
    if (S.isHost || !/^[\w-]{8,}$/.test(k)) return;
    S.hostKey = k; S.isHost = true; store.set(`gh-host-${S.code}`, k);
    $('rec').hidden = false; $('notesBtn').hidden = false; $('openRow').hidden = false; hostPoll(); render(); window.__ghTools?.joined();
    toast('You are now a host: you can admit people, record and end the meeting.', 6000); chime('host');
  }
  function shareStateWith(p) {
    if (S.hands.get(S.room.localParticipant.identity)) send('hand', { up: true }, [p.identity]);
    if (S.isHost && $('notes').value) send('notes', { text: $('notes').value }, [p.identity]);
    if (S.isHost && (S.recording || S.notesRun)) send('rec', { video: S.recording, notes: S.notesRun }, [p.identity]);
    window.__ghTools?.shareWith(p);
  }
  function addMsg(who, text, me) {
    const box = $('msgs'); box.querySelector('.empty')?.remove();
    const m = el('div', 'msg' + (me ? ' me' : '')); m.append(el('b', null, me ? 'You' : who), el('p', null, text));
    box.appendChild(m); box.scrollTop = box.scrollHeight;
    if (!me && ($('call').classList.contains('no-side') || S.tab !== 'chat')) { S.unread++; $('unread').hidden = false; $('unread2').hidden = false; }
  }
  $('chatForm').onsubmit = (e) => {
    e.preventDefault(); const text = $('chatIn').value.trim(); if (!text) return;
    send('chat', { text }); addMsg('You', text, true); $('chatIn').value = '';
  };
  $('notes').oninput = () => { clearTimeout(S.notesT); S.notesT = setTimeout(() => send('notes', { text: $('notes').value }), 500); };
  $('hand').onclick = () => {
    const id = S.room.localParticipant.identity, up = !S.hands.get(id);
    S.hands.set(id, up); setPressed('hand', up); send('hand', { up }); render();
  };
  const EMOJI = ['👍', '👏', '😂', '❤️', '🎉', '🙏'];
  $('reactMenu').replaceChildren(...EMOJI.map((e) => { const b = el('button', null, e); b.type = 'button'; b.setAttribute('aria-label', `React ${e}`);
    b.onclick = () => { send('react', { e }); floatReaction(e, 'You'); closeReact(); }; return b; }));
  { const row = el('div', 'moresheet__react'); row.replaceChildren(...EMOJI.map((e) => { const b = el('button', null, e); b.type = 'button'; b.setAttribute('aria-label', `React ${e}`);
      b.onclick = () => { send('react', { e }); floatReaction(e, 'You'); closeMore(); }; return b; })); row.hidden = true; row.id = 'moreReact';
    document.querySelector('[data-more="react"]').after(row); }
  const closeReact = () => { $('reactMenu').hidden = true; $('reactBtn').setAttribute('aria-expanded', 'false'); };
  $('reactBtn').onclick = (e) => {
    e.stopPropagation(); const m = $('reactMenu');
    if (!m.hidden) return closeReact();
    if (m.parentNode !== document.body) document.body.appendChild(m);   // the dock's transform/blur would trap a fixed menu inside its scroll area
    const r = $('reactBtn').getBoundingClientRect(); m.hidden = false;
    m.style.left = `${Math.max(8, r.left + r.width / 2 - m.offsetWidth / 2)}px`; m.style.top = `${r.top - m.offsetHeight - 10}px`;
    $('reactBtn').setAttribute('aria-expanded', 'true');
  };
  document.addEventListener('click', (e) => { if (!$('reactMenu').contains(e.target)) closeReact(); });
  function floatReaction(e, who) {
    if (!EMOJI.includes(e)) return;
    const f = el('div', 'float', e); f.appendChild(el('small', null, who)); f.style.left = `${15 + Math.random() * 70}%`;
    $('reactions').appendChild(f); setTimeout(() => f.remove(), 2700);
  }

  // controls
  $('mic').onclick = async () => { const on = !S.room.localParticipant.isMicrophoneEnabled; await S.room.localParticipant.setMicrophoneEnabled(on).then(() => { S.micOn = on; }).catch(() => toast('Microphone not available')); setPressed('mic', on); render(); };
  $('cam').onclick = async () => { const on = !S.room.localParticipant.isCameraEnabled; await S.room.localParticipant.setCameraEnabled(on).then(() => { S.camOn = on; }).catch(() => toast('Camera not available')); setPressed('cam', on); if (on) { const b = savedBg(); if (b) applyBg(b, false); } render(); };
  $('share').onclick = async () => {
    const on = !S.room.localParticipant.isScreenShareEnabled;
    try { await S.room.localParticipant.setScreenShareEnabled(on, { audio: true, contentHint: 'detail', resolution: { width: 1920, height: 1080, frameRate: 12 } }); setPressed('share', on); render(); } catch { toast('Screen sharing was not started'); }
  };
  async function toggleRecording() {
    if ($('rec').disabled) return;
    const stopping = S.recording;
    // answer the click at once: show the new state while the recorder starts or stops (a few seconds), undo if it fails
    $('rec').disabled = true; setRecording(!stopping);
    toast(stopping ? 'Stopping the recording…' : 'Starting the recording…', 2500);
    const r = await post(stopping ? '/api/record/stop' : '/api/record/start', { room: S.code, hostKey: S.hostKey, title: `Meeting ${S.code}` });
    $('rec').disabled = false;
    if (!r.ok) { setRecording(stopping); return toast(r.error || 'Recording failed'); }
    tellRec();
    toast(stopping ? 'Saving the recording…' : 'Recording started. Everyone sees the REC sign.');
    if (stopping) (async () => { for (let i = 0; i < 70; i++) { await new Promise((ok) => setTimeout(ok, 3000));
      const st = await fetch(`/api/record/status/${encodeURIComponent(S.code)}`).then((x) => x.json()).catch(() => ({}));
      if (st.status === 'saved') return toast('Recording saved. It is in Recordings for 7 days, then deleted automatically.', 7000);
      if (st.status === 'failed') return toast(`The recording could not be saved: ${st.error || 'unknown error'}`); } })();
  }
  async function toggleNotes() {
    if ($('notesBtn').disabled) return;
    const stopping = S.notesRun;
    $('notesBtn').disabled = true; setNotes(!stopping);
    toast(stopping ? 'Stopping AI notes…' : 'Starting AI notes…', 2500);
    const r = await post(stopping ? '/api/record/stop' : '/api/record/start', { room: S.code, hostKey: S.hostKey, title: `Meeting ${S.code}`, kind: 'notes' });
    $('notesBtn').disabled = false;
    if (!r.ok) { setNotes(stopping); return toast(r.error || 'AI notes could not start'); }
    tellRec();
    toast(stopping ? 'AI notes stopped. The transcript and summary will be emailed shortly.' : 'AI notes are on. Everyone sees the AI notes sign.', 4000);
  }
  $('notesBtn').onclick = toggleNotes;
  $('rec').onclick = toggleRecording;
  $('copy').onclick = copyLink;
  $('panelBtn').onclick = () => {
    const c = $('call'); c.classList.toggle('no-side'); const open = !c.classList.contains('no-side'); setPressed('panelBtn', open);
    if (open && S.tab === 'chat') { S.unread = 0; $('unread').hidden = true; $('unread2').hidden = true; }
  };
  $('closeSide').onclick = () => { $('call').classList.add('no-side'); setPressed('panelBtn', false); };
  document.querySelectorAll('.tab[data-tab]').forEach((b) => (b.onclick = () => {
    S.tab = b.dataset.tab;
    document.querySelectorAll('.tab[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    document.querySelectorAll('.pane').forEach((p) => (p.hidden = p.dataset.pane !== S.tab));
    if (S.tab === 'chat') { S.unread = 0; $('unread').hidden = true; $('unread2').hidden = true; }
  }));
  const leaveNow = () => {
    clearInterval(S.timerT); clearTimeout(S.hostT); S.leftByMe = true;
    if (S.isHost && S.recording) post('/api/record/stop', { room: S.code, hostKey: S.hostKey });
    S.room ? S.room.disconnect() : location.assign(withVia(`/${S.code}`));
  };
  $('leave').onclick = () => {
    if (!(S.isHost && S.room && S.room.remoteParticipants.size)) return leaveNow();
    // offer a hand-over when nobody else in the call is a host yet
    const others = [...S.room.remoteParticipants.values()], hostThere = others.some(hostOf);
    $('handTo').replaceChildren(...others.filter((p) => !hostOf(p)).map((p) => { const o = document.createElement('option'); o.value = p.identity; o.textContent = p.name || 'Guest'; return o; }));
    $('handRow').hidden = hostThere || !$('handTo').options.length;
    $('leaveSheet').hidden = false;
  };
  $('handLeave').onclick = async () => {
    const who = $('handTo').value; if (!who) return;
    $('handLeave').disabled = true;
    const r = await post(`/api/host/${S.code}`, { hostKey: S.hostKey, action: 'makeHost', identity: who });
    $('handLeave').disabled = false;
    if (!r.ok) return toast(r.error || 'Could not hand over. Try again.');
    $('leaveSheet').hidden = true; leaveNow();
  };
  $('justLeave').onclick = () => { $('leaveSheet').hidden = true; leaveNow(); };
  $('stayIn').onclick = () => { $('leaveSheet').hidden = true; };
  $('leaveSheet').onclick = (e) => { if (e.target === $('leaveSheet')) $('leaveSheet').hidden = true; };
  $('endAll').onclick = async () => {
    $('endAll').disabled = true; S.endedByMe = true;
    try { await post(`/api/host/${S.code}`, { hostKey: S.hostKey, action: 'end' }); } catch {}
    $('leaveSheet').hidden = true; if (S.room) S.room.disconnect();
  };
  $('rejoin').onclick = () => location.assign(withVia(`/${S.code}`));   // the lobby starts with the mic/camera you left with (saved above)
  $('aloneCopy').onclick = copyLink;
  $('aloneShare').onclick = async () => { const url = shareUrl(S.code); if (navigator.share) { try { await navigator.share({ title: 'Join my meeting', text: inviteText().replace(url, '').trim(), url }); return; } catch {} } copyLink(); };
  document.addEventListener('keydown', (e) => {
    if (!S.room || !(e.ctrlKey || e.metaKey)) return;
    if (e.key === 'd') { e.preventDefault(); $('mic').click(); } else if (e.key === 'e') { e.preventDefault(); $('cam').click(); }
  });

  // ---------- route ----------
  // ---------- phones: "More" sheet (Google Meet style), front/back camera, noise cancellation ----------
  const closeMore = () => { $('moreSheet').hidden = true; $('moreBtn').setAttribute('aria-expanded', 'false'); $('moreReact').hidden = true; };
  function openTab(tab) { const c = $('call'); c.classList.remove('no-side'); setPressed('panelBtn', true); document.querySelector(`.tab[data-tab="${tab}"]`)?.click(); }
  $('moreBtn').onclick = () => {
    const sh = $('moreSheet');
    sh.querySelector('[data-more="rec"]').hidden = !S.isHost; $('moreRecT').textContent = S.recording ? 'Stop recording' : 'Record the meeting';
    sh.querySelector('[data-more="notes"]').hidden = !S.isHost; $('moreNotesT').textContent = S.notesRun ? 'Stop AI notes' : 'Start AI notes';
    sh.querySelector('[data-more="pip"]').hidden = $('pip').hidden;
    $('moreHandT').textContent = S.hands.get(S.room?.localParticipant.identity) ? 'Lower hand' : 'Raise hand';
    $('moreUnread').hidden = !S.unread; $('moreUnread').textContent = String(S.unread || '');
    sh.hidden = false; $('moreBtn').setAttribute('aria-expanded', 'true');
  };
  $('moreSheet').onclick = (e) => {
    if (e.target === $('moreSheet')) return closeMore();
    const b = e.target.closest('[data-more]'); if (!b) return;
    const k = b.dataset.more;
    if (k === 'react') { $('moreReact').hidden = !$('moreReact').hidden; return; }
    closeMore();
    if (k === 'chat' || k === 'people' || k === 'settings') openTab(k);
    else if (k === 'hand') $('hand').click();
    else if (k === 'rec') $('rec').click();
    else if (k === 'notes') $('notesBtn').click();
    else if (k === 'pip') $('pip').click();
    else if (k === 'copy') copyLink();
    else if (k === 'share') { if (navigator.mediaDevices?.getDisplayMedia && !touch) $('share').click(); else toast('Screen sharing works from a computer: open this meeting at ' + location.host + ' on your laptop. Everyone here still sees it.', 6000); }
  };
  // front / back camera on phones and tablets
  S.facing = 'user';
  const touch = window.matchMedia('(pointer: coarse)').matches;
  $('flip').hidden = !touch; $('topFlip').hidden = !touch; $('topFlip').onclick = () => $('flip').click();
  // top bar on phones: microphone / speaker / noise choices, and (inside the app) shrink the call to a small window
  $('topAudio').onclick = () => openTab('settings');
  if (window.ReactNativeWebView) { $('topMin').hidden = false; $('topMin').onclick = () => toApp({ type: 'minimize' }); }
  $('flip').onclick = async () => {
    if (!S.room) return;
    S.facing = S.facing === 'user' ? 'environment' : 'user';
    const pub = S.room.localParticipant.getTrackPublication(LK.Track.Source.Camera);
    try {
      if (pub?.track && !pub.isMuted) await pub.track.restartTrack({ facingMode: S.facing, resolution: (store.get('gh-cam-q') === '1080' ? LK.VideoPresets.h1080 : LK.VideoPresets.h720).resolution });
      else { await S.room.localParticipant.setCameraEnabled(true, { facingMode: S.facing }); setPressed('cam', true); S.camOn = true; }
      S.dev.videoinput = ''; toast(S.facing === 'user' ? 'Front camera' : 'Back camera', 1500);
    } catch { S.facing = S.facing === 'user' ? 'environment' : 'user'; toast('Could not switch the camera'); }
    render();
  };
  // noise cancellation: strong = the browser's voice isolation + noise suppression, standard = noise suppression, off = raw (music)
  const NOISE = { strong: { noiseSuppression: true, echoCancellation: true, autoGainControl: true, voiceIsolation: true },
    standard: { noiseSuppression: true, echoCancellation: true, autoGainControl: true, voiceIsolation: false },
    off: { noiseSuppression: false, echoCancellation: true, autoGainControl: false, voiceIsolation: false },
    music: { noiseSuppression: false, echoCancellation: true, autoGainControl: false, voiceIsolation: false } };
  S.noise = NOISE[store.get('gh-noise')] ? store.get('gh-noise') : 'strong';
  $('dNoise').value = S.noise;
  $('dNoise').onchange = async (e) => {
    S.noise = e.target.value; store.set('gh-noise', S.noise);
    const pub = S.room?.localParticipant.getTrackPublication(LK.Track.Source.Microphone);
    if (S.room && ((S.noise === 'music') !== (pub?.track?.mediaStreamTrack?.getSettings?.().channelCount === 2))) toast('Music mode changes fully from your next call', 2500);
    if (pub?.track) { try { await pub.track.restartTrack({ ...NOISE[S.noise], channelCount: S.noise === 'music' ? 2 : 1, sampleRate: 48000, ...(S.dev.audioinput ? { deviceId: S.dev.audioinput } : {}) }); toast('Noise cancellation updated', 1500); } catch { toast('Could not change noise cancellation on this device'); } }
  };
  window.__ghNoise = () => NOISE[S.noise];
  $('dCamQ').value = store.get('gh-cam-q') === '1080' ? '1080' : '720';
  $('dCamQ').onchange = async (e) => {
    store.set('gh-cam-q', e.target.value);
    const pub = S.room?.localParticipant.getTrackPublication(LK.Track.Source.Camera);
    if (pub?.track && !pub.isMuted) { try { await pub.track.restartTrack({ resolution: (e.target.value === '1080' ? LK.VideoPresets.h1080 : LK.VideoPresets.h720).resolution, ...(S.dev.videoinput ? { deviceId: S.dev.videoinput } : {}) }); } catch { /* keeps the current camera */ } toast('Camera quality changes fully from your next call', 2500); }
  };
  // what tools.js (timer, polls, Q&A, layouts, host controls, signed-in home) uses
  window.__ghMeet = { S, $, el, svgUse, send, toast, chime, post, store, render, hostAction, copyLink, inviteText, setPressed, openTab, initials, colorFor, hostOf, show, openLobby, ticketFor, closeMore, pip, LK };
  if (window.parent !== window) document.body.classList.add('framed');   // inside the workspace page: it has its own top bar
  if (window.parent !== window) { const tell = () => { try { window.parent.postMessage({ ghMeetPath: location.pathname }, '*'); } catch { /* not framed by the workspace */ } };
    for (const k of ['pushState', 'replaceState']) { const o = history[k].bind(history); history[k] = (...a) => { const r = o(...a); tell(); return r; }; } tell(); }
  const initial = location.pathname.slice(1).toLowerCase();
  { const h = /[#&]host=([\w-]{10,80})/.exec(location.hash); if (h && ROOM_RE.test(initial)) { store.set(`gh-host-${initial}`, h[1]); history.replaceState(null, '', `/${initial}${location.search}`); } }
  if (ROOM_RE.test(initial)) openLobby(initial); else show('start');
})();
