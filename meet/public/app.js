// GlobalHostia Meet client (livekit-client UMD global: LivekitClient).
// Start -> pre-join (devices, preview, mic level) -> waiting room or straight in (host) -> call with chat, people, hands, reactions, shared notes.
(() => {
  const LK = window.LivekitClient;
  const $ = (id) => document.getElementById(id);
  const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,62}$/;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const S = { code: '', hostKey: '', isHost: false, room: null, recording: false, notesOn: true, stream: null, audioCtx: null,
    meterRaf: 0, waitId: '', pollT: 0, hostT: 0, timerT: 0, started: 0, hands: new Map(), unread: 0, tab: 'chat', notesT: 0,
    dev: { audioinput: '', audiooutput: '', videoinput: '' }, micOn: true, camOn: true };
  const store = { get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

  // ---------- basics ----------
  function loadBrand(room) {
    fetch(`/api/config${room ? `?room=${room}` : ''}`).then((r) => r.json()).then((c) => {
      $('brand').textContent = c.brand; document.title = `Meet · ${c.brand}`;
      const b = c.company;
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
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3600); };
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .then(async (r) => ({ ok: r.ok, status: r.status, ...(await r.json().catch(() => ({}))) }));
  const COLORS = ['#3b6ff0', '#14a89c', '#e8475d', '#8a5cf0', '#f28a26', '#2492e6', '#c5386f', '#2fb35a'];
  const colorFor = (s) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
  const initials = (n) => (n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const svgUse = (id) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#${id}`); s.appendChild(u); return s; };
  const show = (id) => ['start', 'lobby', 'call'].forEach((x) => ($(x).hidden = x !== id));
  const copyLink = async () => {
    const link = `${location.origin}/${S.code}`;
    try { await navigator.clipboard.writeText(link); toast('Invite link copied'); } catch { toast(link); }
  };

  // ---------- start ----------
  $('new').onclick = async () => {
    $('new').disabled = true;
    const r = await post('/api/room', {});
    $('new').disabled = false;
    if (!r.room) return toast(r.error || 'Could not create a meeting. Try again.');
    store.set(`gh-host-${r.room}`, r.hostKey);
    openLobby(r.room);
  };
  $('codeForm').onsubmit = (e) => {
    e.preventDefault();
    const c = $('code').value.trim().toLowerCase().replace(/^.*\//, '');
    if (ROOM_RE.test(c)) openLobby(c); else toast('Enter a valid meeting code, like abc-defg-hij');
  };

  // ---------- pre-join ----------
  async function openLobby(code) {
    S.code = code; S.hostKey = store.get(`gh-host-${code}`); S.isHost = !!S.hostKey;
    history.replaceState(null, '', `/${code}`);
    $('roomLabel').textContent = code; $('roomTitle').textContent = S.isHost ? 'Your meeting' : 'Join the meeting';
    $('notesToggle').hidden = !S.isHost; $('joinBtn').textContent = S.isHost ? 'Start meeting' : 'Join now';
    $('previewAv').textContent = initials($('name').value);
    loadBrand(code);
    show('lobby');
    await startPreview();
    await listDevices();
    if (!$('name').value) $('name').focus();
  }
  $('name').oninput = () => { $('previewAv').textContent = initials($('name').value); };
  $('copy2').onclick = copyLink;
  $('notesToggle').onclick = () => { S.notesOn = !S.notesOn; $('notesToggle').setAttribute('aria-pressed', String(S.notesOn)); };

  function stopPreview() {
    if (S.stream) S.stream.getTracks().forEach((t) => t.stop());
    S.stream = null; cancelAnimationFrame(S.meterRaf);
    if (S.audioCtx) { S.audioCtx.close().catch(() => {}); S.audioCtx = null; }
  }
  async function startPreview() {
    stopPreview();
    const want = {
      video: S.camOn ? (S.dev.videoinput ? { deviceId: { exact: S.dev.videoinput } } : true) : false,
      audio: S.micOn ? (S.dev.audioinput ? { deviceId: { exact: S.dev.audioinput } } : true) : false
    };
    if (!want.video && !want.audio) return paintPreview();
    try { S.stream = await navigator.mediaDevices.getUserMedia(want); }
    catch { S.stream = null; $('previewState').textContent = 'Allow camera and microphone in your browser'; }
    paintPreview();
    const a = S.stream && S.stream.getAudioTracks()[0];
    if (a && window.AudioContext) {
      S.audioCtx = new AudioContext();
      const an = S.audioCtx.createAnalyser(); an.fftSize = 512;
      S.audioCtx.createMediaStreamSource(new MediaStream([a])).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const loop = () => { an.getByteTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128));
        $('meter').style.width = `${Math.min(100, (m / 64) * 100)}%`; S.meterRaf = requestAnimationFrame(loop); };
      loop();
    } else $('meter').style.width = '0';
  }
  function paintPreview() {
    const v = S.stream && S.stream.getVideoTracks()[0];
    $('preview').srcObject = v ? new MediaStream([v]) : null;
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
  }
  $('dMic').onchange = (e) => { S.dev.audioinput = e.target.value; if (!S.room) startPreview(); else S.room.switchActiveDevice('audioinput', e.target.value).catch(() => {}); };
  $('dCam').onchange = (e) => { S.dev.videoinput = e.target.value; if (!S.room) startPreview(); else S.room.switchActiveDevice('videoinput', e.target.value).catch(() => {}); };
  $('dSpk').onchange = (e) => { S.dev.audiooutput = e.target.value; };
  $('pMic').onclick = () => { S.micOn = !S.micOn; startPreview(); };
  $('pCam').onclick = () => { S.camOn = !S.camOn; startPreview(); };

  $('joinForm').onsubmit = async (e) => {
    e.preventDefault();
    $('joinErr').textContent = '';
    const name = $('name').value.trim(), email = $('email').value.trim();
    store.set('gh-meet-name', name); store.set('gh-meet-email', email);
    $('joinBtn').disabled = true;
    const t = await post('/api/token', { room: S.code, name, email, hostKey: S.hostKey });
    $('joinBtn').disabled = false;
    if (!t.ok) { $('joinErr').textContent = t.error || 'Could not join. Try again.'; return; }
    if (t.hostKey) { S.hostKey = t.hostKey; S.isHost = true; store.set(`gh-host-${S.code}`, t.hostKey); }
    if (t.waiting) return waitForHost(t.id);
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

  // ---------- call ----------
  async function join(t) {
    stopPreview();
    const room = new LK.Room({ adaptiveStream: true, dynacast: true,
      audioCaptureDefaults: S.dev.audioinput ? { deviceId: S.dev.audioinput } : undefined,
      videoCaptureDefaults: S.dev.videoinput ? { deviceId: S.dev.videoinput } : undefined,
      audioOutput: S.dev.audiooutput ? { deviceId: S.dev.audiooutput } : undefined });
    S.room = room;
    const E = LK.RoomEvent;
    [E.ParticipantConnected, E.ParticipantDisconnected, E.TrackSubscribed, E.TrackUnsubscribed, E.LocalTrackPublished,
      E.LocalTrackUnpublished, E.TrackMuted, E.TrackUnmuted, E.ActiveSpeakersChanged].forEach((ev) => room.on(ev, render));
    room.on(E.ParticipantConnected, (p) => { toast(`${p.name || 'Someone'} joined`); shareStateWith(p); });
    room.on(E.ParticipantDisconnected, (p) => { S.hands.delete(p.identity); render(); });
    room.on(E.Disconnected, () => location.assign(`/${S.code}`));
    room.on(E.RecordingStatusChanged, setRecording);
    room.on(E.DataReceived, onData);
    try { await room.connect(t.url, t.token); }
    catch { $('joinErr').textContent = 'Could not connect to the meeting server. Check your connection and try again.'; S.room = null; return; }
    show('call'); loadBrand(S.code);
    if (window.matchMedia('(max-width: 900px)').matches) $('call').classList.add('no-side');
    await room.localParticipant.setCameraEnabled(S.camOn).catch(() => toast('Camera not available'));
    await room.localParticipant.setMicrophoneEnabled(S.micOn).catch(() => toast('Microphone not available'));
    setPressed('mic', S.micOn); setPressed('cam', S.camOn);
    $('rec').hidden = !S.isHost; $('openRow').hidden = !S.isHost;
    S.started = Date.now(); S.timerT = setInterval(() => {
      const s = Math.floor((Date.now() - S.started) / 1000), h = Math.floor(s / 3600);
      $('timer').textContent = `${h ? h + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    }, 1000);
    setRecording(!!t.recording || room.isRecording);
    if (S.isHost) { hostPoll(); if (S.notesOn && !S.recording) toggleRecording(); }
    render();
  }
  const setPressed = (id, on) => $(id).setAttribute('aria-pressed', String(!!on));
  function setRecording(on) {
    S.recording = !!on; $('recBadge').hidden = !on; setPressed('rec', on);
    $('rec').title = on ? 'Stop recording' : 'Record and take notes';
    $('assistText').textContent = on
      ? 'Recording. After the call the assistant writes the transcript, decisions and action items, and emails them to everyone who gave an email.'
      : 'Turn on recording to have the assistant write the transcript, decisions and action items. Everyone who gave an email gets them after the call.';
  }

  function tile(id, p, screen) {
    let t = document.getElementById(id);
    if (t) return t;
    t = el('div', 'tile' + (p === S.room.localParticipant && !screen ? ' is-local' : '') + (screen ? ' is-screen' : '')); t.id = id;
    const av = el('div', 'tile__av'); const a = el('span', null, initials(p.name || p.identity)); a.style.background = colorFor(p.identity); av.appendChild(a);
    const v = el('video'); v.autoplay = true; v.playsInline = true; if (p === S.room.localParticipant) v.muted = true;
    const nm = el('span', 'tile__name');
    t.append(av, v, nm); $('grid').appendChild(t);
    return t;
  }
  function render() {
    const room = S.room; if (!room) return;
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
      const nm = t.querySelector('.tile__name'); nm.replaceChildren();
      if (!p.isMicrophoneEnabled) nm.appendChild(svgUse('i-mic'));
      nm.append(me ? 'You' : (p.name || 'Guest'));
      t.classList.toggle('is-speaking', p.isSpeaking);
      let hb = t.querySelector('.tile__hand');
      if (S.hands.get(p.identity)) { if (!hb) { hb = el('span', 'tile__hand'); hb.append(svgUse('i-hand'), 'Hand raised'); t.appendChild(hb); } } else if (hb) hb.remove();
    }
    [...$('grid').children].forEach((c) => { if (!keep.has(c.id)) c.remove(); });
    $('count').textContent = `${all.length} in call`;
    renderPeople(all);
  }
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
    if (list.length > before) toast(`${list[list.length - 1].name} is waiting to join`);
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
    else if (topic === 'hand' && p) { S.hands.set(p.identity, !!m.up); render(); if (m.up) toast(`${name} raised a hand`); }
    else if (topic === 'react' && typeof m.e === 'string') floatReaction(m.e, name);
    else if (topic === 'notes' && typeof m.text === 'string' && document.activeElement !== $('notes')) $('notes').value = m.text.slice(0, 8000);
  }
  function shareStateWith(p) {
    if (S.hands.get(S.room.localParticipant.identity)) send('hand', { up: true }, [p.identity]);
    if (S.isHost && $('notes').value) send('notes', { text: $('notes').value }, [p.identity]);
  }
  function addMsg(who, text, me) {
    const box = $('msgs'); box.querySelector('.empty')?.remove();
    const m = el('div', 'msg' + (me ? ' me' : '')); m.append(el('b', null, me ? 'You' : who), el('p', null, text));
    box.appendChild(m); box.scrollTop = box.scrollHeight;
    if (!me && ($('call').classList.contains('no-side') || S.tab !== 'chat')) { S.unread++; $('unread').hidden = false; }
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
  $('mic').onclick = async () => { const on = !S.room.localParticipant.isMicrophoneEnabled; await S.room.localParticipant.setMicrophoneEnabled(on).catch(() => toast('Microphone not available')); setPressed('mic', on); render(); };
  $('cam').onclick = async () => { const on = !S.room.localParticipant.isCameraEnabled; await S.room.localParticipant.setCameraEnabled(on).catch(() => toast('Camera not available')); setPressed('cam', on); render(); };
  $('share').onclick = async () => {
    const on = !S.room.localParticipant.isScreenShareEnabled;
    try { await S.room.localParticipant.setScreenShareEnabled(on); setPressed('share', on); render(); } catch { toast('Screen sharing was not started'); }
  };
  async function toggleRecording() {
    $('rec').disabled = true;
    const r = await post(S.recording ? '/api/record/stop' : '/api/record/start', { room: S.code, hostKey: S.hostKey, title: `Meeting ${S.code}` });
    $('rec').disabled = false;
    if (!r.ok) return toast(r.error || 'Recording failed');
    const stopping = S.recording;
    toast(stopping ? 'Saving the recording…' : 'Recording started. Everyone sees the recording sign.');
    if (stopping) (async () => { for (let i = 0; i < 70; i++) { await new Promise((ok) => setTimeout(ok, 3000));
      const st = await fetch(`/api/record/status/${encodeURIComponent(S.code)}`).then((x) => x.json()).catch(() => ({}));
      if (st.status === 'saved') return toast('Recording saved. The transcript and summary will be emailed shortly, and it is in Recordings.');
      if (st.status === 'failed') return toast(`The recording could not be saved: ${st.error || 'unknown error'}`); } })();
  }
  $('rec').onclick = toggleRecording;
  $('copy').onclick = copyLink;
  $('panelBtn').onclick = () => {
    const c = $('call'); c.classList.toggle('no-side'); const open = !c.classList.contains('no-side'); setPressed('panelBtn', open);
    if (open && S.tab === 'chat') { S.unread = 0; $('unread').hidden = true; }
  };
  $('closeSide').onclick = () => { $('call').classList.add('no-side'); setPressed('panelBtn', false); };
  document.querySelectorAll('.tab[data-tab]').forEach((b) => (b.onclick = () => {
    S.tab = b.dataset.tab;
    document.querySelectorAll('.tab[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    document.querySelectorAll('.pane').forEach((p) => (p.hidden = p.dataset.pane !== S.tab));
    if (S.tab === 'chat') { S.unread = 0; $('unread').hidden = true; }
  }));
  $('leave').onclick = () => {
    clearInterval(S.timerT); clearTimeout(S.hostT);
    if (S.isHost && S.recording) post('/api/record/stop', { room: S.code, hostKey: S.hostKey });
    S.room ? S.room.disconnect() : location.assign(`/${S.code}`);
  };
  document.addEventListener('keydown', (e) => {
    if (!S.room || !(e.ctrlKey || e.metaKey)) return;
    if (e.key === 'd') { e.preventDefault(); $('mic').click(); } else if (e.key === 'e') { e.preventDefault(); $('cam').click(); }
  });

  // ---------- route ----------
  const initial = location.pathname.slice(1).toLowerCase();
  if (ROOM_RE.test(initial)) openLobby(initial); else show('start');
})();
