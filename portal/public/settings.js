// Settings: profile, look, password and security, phone and desktop setup (mail, calendar, contacts), notifications.
(async () => {
  const { el, ico, btn, api, toast } = GH;
  const page = GH.$('page');
  let me; try { me = await GH.ready; } catch { return; }
  const box = el('div', 'set'); page.append(el('div', 'toolbar panel', el('h2', null, 'Settings')), box);
  const card = (icon, title, ...kids) => el('section', 'panel setc', el('h2', null, ico(icon), title), ...kids);
  const copyRow = (v) => el('div', 'code2', el('span', null, v), btn('iconbtn', 'copy', null, () => navigator.clipboard?.writeText(v).then(() => toast('Copied'), () => toast('Select and copy')), 'Copy'));
  // look
  const seg = el('div', 'seg'); const cur = (() => { try { return localStorage.getItem('gh-theme') || 'system'; } catch { return 'system'; } })();
  for (const [k, l] of [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match device']]) {
    const b = btn(k === cur ? 'on' : '', null, l, () => { seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      try { k === 'system' ? localStorage.removeItem('gh-theme') : localStorage.setItem('gh-theme', k); } catch {}
      document.documentElement.dataset.theme = k === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : k; });
    seg.append(b); }
  const base = new URL(me.links.meet || location.origin).hostname.replace(/^meet\./, '');
  const dav = `https://workspace.${base}/remote.php/dav`;
  const acc = el('a', 'btn btn--pri', ico('lock'), 'Change password'); acc.href = me.links.account; acc.target = '_blank'; acc.rel = 'noopener';
  const sec = el('a', 'btn', ico('user'), 'Two-step sign-in and devices'); sec.href = me.links.account; sec.target = '_blank'; sec.rel = 'noopener';
  const app = el('a', 'btn', ico('lock'), 'Create an app password'); app.href = `${String(me.links.classicSettings || '').replace(/\/user$/, '')}/user/security`; app.target = '_blank'; app.rel = 'noopener';
  box.append(el('div', 'setg',
    card('user', 'Profile', el('div', 'from', GH.av(me.user.name, me.user.email, 48), el('div', null, el('b', null, me.user.name), el('div', 'small dim', me.user.email), el('div', 'small dim', me.brand?.name ? `${me.brand.name} · ${me.user.role === 'user' ? 'Member' : me.user.role === 'admin' ? 'Company admin' : 'GlobalHostia staff'}` : '')))),
    card('moon', 'Appearance', seg, el('div', 'small dim', 'Dark mode is true black. Your company sets the logo and colour.')),
    card('lock', 'Password and security', el('div', 'small dim', 'One password for mail, meetings, calendar and files.'), el('div', 'top__r', acc, sec)),
    card('mail', 'Mail on your phone or Outlook', el('div', 'small dim', 'Use these settings in iPhone Mail, Android, Outlook or Thunderbird. Sign in with your work email and password.'),
      el('div', 'small', el('b', null, 'Incoming (IMAP)')), copyRow(`mx.${base} · port 993 · SSL`), el('div', 'small', el('b', null, 'Outgoing (SMTP)')), copyRow(`mx.${base} · port 587 · STARTTLS (or 465 · SSL)`), copyRow(me.user.email)),
    card('cal', 'Calendar and contacts on your phone', el('div', 'small dim', 'Add a CalDAV / CardDAV account (iPhone: Settings → Calendar → Accounts; Android: DAVx⁵). Use an app password, not your normal password.'),
      copyRow(dav), copyRow(me.user.id), app),
    card('bell', 'Reminders and invitations', el('div', 'small dim', 'Meeting invitations and reminders are sent to your email. To get them as phone alerts too, open any event and choose "Add to Google / Outlook / Apple".'),
      (() => { const a = el('a', 'btn', ico('cal'), 'Open Calendar'); a.href = '/calendar'; return a; })())
  ));
  // email signature
  (async () => {
    let st; try { st = await api('/api/w/mail/settings'); } catch { return; }
    const ed = GHSig(st.personal, { label: 'Your email signature' });
    const on = el('input'); on.type = 'checkbox'; on.className = 'switch'; on.checked = st.sigOn;
    const save = btn('btn btn--pri', 'check', 'Save signature', async () => { save.disabled = true;
      try { st = await api('/api/w/mail/settings', { method: 'POST', body: { signature: ed.html(), sigOn: on.checked } }); toast('Signature saved'); note(); } catch (e) { toast(e.message); } save.disabled = false; });
    const info = el('div', 'small dim');
    const note = () => { info.textContent = st.companyMode === 'always' && st.company ? 'Your company adds its own signature below yours on every email.' : st.company ? 'If you leave yours empty, your company signature is used.' : 'Added to new emails, replies and forwards. You can still edit it in each email.'; };
    note();
    box.firstChild.append(card('pen', 'Email signature', el('label', 'sharerow', el('div', null, el('b', null, 'Add my signature to emails')), on), ed.el, info, save));
  })();
  // out-of-office auto-reply
  (async () => {
    let st; try { st = await api('/api/w/mail/ooo'); } catch { return; }
    if (!st.connected) return;
    const on = el('input'); on.type = 'checkbox'; on.className = 'switch'; on.checked = st.enabled;
    const d = (v) => (v ? String(v).slice(0, 10) : '');
    const from = el('input'); from.type = 'date'; from.value = d(st.start) || new Date().toISOString().slice(0, 10);
    const until = el('input'); until.type = 'date'; until.value = d(st.end);
    const subj = el('input'); subj.value = st.subject; subj.maxLength = 200;
    const msg = el('textarea'); msg.rows = 5; msg.value = st.message || `Hello,\n\nThank you for your email. I am out of the office until {date} with limited access to email. For urgent matters, please contact …\n\nBest regards,\n${me.user.name}`;
    const save = btn('btn btn--pri', 'check', 'Save', async () => { save.disabled = true;
      try { st = await api('/api/w/mail/ooo', { method: 'POST', body: { enabled: on.checked, start: from.value, end: until.value || null, subject: subj.value, message: msg.value.replace(/\{date\}/g, until.value ? new Date(until.value).toLocaleDateString([], { day: 'numeric', month: 'long' }) : 'I return') } }); msg.value = st.message; toast(st.enabled ? 'Auto-reply is on' : 'Auto-reply is off'); } catch (e) { toast(e.message); } save.disabled = false; });
    GH.ooo = st;
    box.firstChild.append(card('clock', 'Out-of-office auto-reply',
      el('label', 'sharerow', el('div', null, el('b', null, 'Reply automatically while I\'m away'), el('div', 'small dim', 'Each sender gets the reply once every few days, not on every email.')), on),
      el('div', 'grid2x', GH.field('From', from), GH.field('Until (optional)', until)), GH.field('Subject', subj, '${subject} is replaced with the subject of their email.'), GH.field('Message', msg), save));
  })();
  if (me.user.role !== 'user') { const a = el('a', 'btn btn--pri', ico('people'), 'Open company admin'); a.href = '/admin';
    box.firstChild.append(card('people', 'Company', el('div', 'small dim', 'Add people and mailboxes, shared addresses, logo, DNS and your own web address.'), a)); }
})();
