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
  if (me.user.role !== 'user') { const a = el('a', 'btn btn--pri', ico('people'), 'Open company admin'); a.href = '/admin';
    box.firstChild.append(card('people', 'Company', el('div', 'small dim', 'Add people and mailboxes, shared addresses, logo, DNS and your own web address.'), a)); }
})();
