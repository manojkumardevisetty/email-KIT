// GlobalHostia Meet client (livekit-client UMD global: LivekitClient)
(() => {
  const LK = window.LivekitClient;
  const $ = (id) => document.getElementById(id);
  const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,62}$/;
  let room = null, code = '', recording = false, previewStream = null;

  fetch('/api/config').then((r) => r.json()).then((c) => { $('brand').textContent = c.brand; document.title = `Meet · ${c.brand}`; }).catch(() => {});
  const tick = () => { $('clock').textContent = new Date().toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }); };
  tick(); setInterval(tick, 30000);
  try { $('name').value = localStorage.getItem('gh-meet-name') || ''; $('email').value = localStorage.getItem('gh-meet-email') || ''; } catch {}

  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3500); };
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .then(async (r) => ({ ok: r.ok, ...(await r.json().catch(() => ({}))) }));

  async function openLobby(c) {
    code = c; $('roomLabel').textContent = c; $('joinCard').hidden = false;
    history.replaceState(null, '', `/${c}`);
    try {
      previewStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      $('preview').srcObject = previewStream; $('previewOff').hidden = true;
    } catch { $('previewOff').hidden = false; }
    $('name').focus();
  }
  $('camOn').onchange = (e) => { if (previewStream) previewStream.getVideoTracks().forEach((t) => (t.enabled = e.target.checked)); $('previewOff').hidden = e.target.checked; };
  $('new').onclick = async () => { const r = await post('/api/room', {}); if (r.room) openLobby(r.room); };
  $('codeForm').onsubmit = (e) => {
    e.preventDefault();
    const c = $('code').value.trim().toLowerCase().replace(/^.*\//, '');
    if (ROOM_RE.test(c)) openLobby(c); else toast('Enter a valid meeting code');
  };
  const initial = location.pathname.slice(1).toLowerCase();
  if (ROOM_RE.test(initial)) openLobby(initial);

  $('joinForm').onsubmit = async (e) => {
    e.preventDefault();
    $('joinErr').textContent = '';
    const name = $('name').value.trim(), email = $('email').value.trim();
    try { localStorage.setItem('gh-meet-name', name); localStorage.setItem('gh-meet-email', email); } catch {}
    const t = await post('/api/token', { room: code, name, email });
    if (!t.ok) { $('joinErr').textContent = t.error || 'Could not join. Try again.'; return; }
    if (previewStream) previewStream.getTracks().forEach((x) => x.stop());
    await join(t, $('camOn').checked, $('micOn').checked);
  };

  function tileFor(p, source) {
    const id = `t-${p.identity}-${source}`;
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id; el.className = 'tile' + (p === room.localParticipant ? ' is-local' : '') + (source === 'screen' ? ' is-screen' : '');
      el.innerHTML = `<div class="tile__avatar"></div><video autoplay playsinline></video><span class="tile__name"></span>`;
      el.querySelector('.tile__avatar').textContent = (p.name || p.identity).trim().charAt(0).toUpperCase();
      el.querySelector('.tile__name').textContent = (p.name || p.identity) + (source === 'screen' ? ' (screen)' : '');
      $('grid').appendChild(el);
    }
    return el;
  }
  function render() {
    if (!room) return;
    const all = [room.localParticipant, ...room.remoteParticipants.values()];
    const keep = new Set();
    for (const p of all) {
      const cam = p.getTrackPublication(LK.Track.Source.Camera);
      const el = tileFor(p, 'cam'); keep.add(el.id);
      const v = el.querySelector('video');
      if (cam?.track && !cam.isMuted) { cam.track.attach(v); v.hidden = false; } else v.hidden = true;
      el.classList.toggle('is-speaking', p.isSpeaking);
      const scr = p.getTrackPublication(LK.Track.Source.ScreenShare);
      if (scr?.track) { const s = tileFor(p, 'screen'); keep.add(s.id); scr.track.attach(s.querySelector('video')); }
    }
    [...$('grid').children].forEach((c) => { if (!keep.has(c.id)) c.remove(); });
    $('count').textContent = `${all.length} in call`;
  }

  async function join(t, cam, mic) {
    room = new LK.Room({ adaptiveStream: true, dynacast: true });
    const E = LK.RoomEvent;
    [E.ParticipantConnected, E.ParticipantDisconnected, E.TrackSubscribed, E.TrackUnsubscribed, E.LocalTrackPublished,
      E.LocalTrackUnpublished, E.TrackMuted, E.TrackUnmuted, E.ActiveSpeakersChanged].forEach((ev) => room.on(ev, render));
    room.on(E.RoomMetadataChanged, () => {});
    room.on(E.Disconnected, () => location.assign(`/${code}`));
    room.on(E.RecordingStatusChanged, (on) => { recording = on; $('recBadge').hidden = !on; $('rec').setAttribute('aria-pressed', String(on)); $('rec').title = on ? 'Stop recording' : 'Record and transcribe'; });
    try {
      await room.connect(t.url, t.token);
    } catch { $('joinErr').textContent = 'Could not connect to the meeting server.'; return; }
    $('lobby').hidden = true; $('call').hidden = false; $('callRoom').textContent = code;
    await room.localParticipant.setCameraEnabled(cam).catch(() => toast('Camera not available'));
    await room.localParticipant.setMicrophoneEnabled(mic).catch(() => toast('Microphone not available'));
    $('mic').setAttribute('aria-pressed', String(mic)); $('cam').setAttribute('aria-pressed', String(cam));
    recording = !!t.recording; $('recBadge').hidden = !recording;
    render();
  }

  $('mic').onclick = async () => { const on = !room.localParticipant.isMicrophoneEnabled; await room.localParticipant.setMicrophoneEnabled(on); $('mic').setAttribute('aria-pressed', String(on)); };
  $('cam').onclick = async () => { const on = !room.localParticipant.isCameraEnabled; await room.localParticipant.setCameraEnabled(on); $('cam').setAttribute('aria-pressed', String(on)); render(); };
  $('share').onclick = async () => {
    try { await room.localParticipant.setScreenShareEnabled(!room.localParticipant.isScreenShareEnabled); render(); }
    catch { toast('Screen sharing was not started'); }
  };
  $('rec').onclick = async () => {
    $('rec').disabled = true;
    const r = await post(recording ? '/api/record/stop' : '/api/record/start', { room: code });
    $('rec').disabled = false;
    if (!r.ok) return toast(r.error || 'Recording failed');
    toast(recording ? 'Recording stopped. The transcript and summary will be emailed shortly.' : 'Recording started. Everyone in the call can see this.');
  };
  $('copy').onclick = async () => {
    const link = `${location.origin}/${code}`;
    try { await navigator.clipboard.writeText(link); toast('Invite link copied'); } catch { prompt('Copy this link', link); }
  };
  $('leave').onclick = () => room && room.disconnect();
})();
