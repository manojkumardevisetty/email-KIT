// Change password: the portal sets it on the sign-in server and the mail server together, so mail apps (phone Mail,
// Outlook, WHMCS…) keep working with the same password. ?first=1: a new or reset account must choose its own password.
(async () => {
  const { el, ico, btn, api, toast } = GH;
  const page = GH.$('page');
  try { await GH.ready; } catch { return; }
  const first = new URLSearchParams(location.search).get('first') === '1';
  const field = (label, type, ac) => { const i = el('input'); i.type = type; i.autocomplete = ac; i.required = true;
    return [el('label', 'field', el('span', null, label), i), i]; };
  const [fCur, cur] = field(first ? 'Temporary password (from your admin)' : 'Current password', 'password', 'current-password');
  const [fNew, nw] = field('New password (at least 10 characters)', 'password', 'new-password');
  const [fRep, rep] = field('New password again', 'password', 'new-password');
  const [fOtp, otp] = field('6-digit code from your authenticator app', 'text', 'one-time-code'); otp.required = false; otp.inputMode = 'numeric'; fOtp.hidden = true;
  const msg = el('div', 'small'); msg.setAttribute('role', 'alert');
  const go = btn('btn btn--pri', 'lock', 'Save new password'); go.type = 'submit';
  const form = el('form', 'setg', fCur, fNew, fRep, fOtp, msg, el('div', 'top__r', go));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); msg.textContent = '';
    if (nw.value !== rep.value) { msg.textContent = 'The two new passwords are not the same.'; rep.focus(); return; }
    go.disabled = true;
    try {
      await api('/api/w/password', { method: 'POST', body: { current: cur.value, next: nw.value, otp: otp.value } });
      toast('Password changed for sign-in and mail');
      setTimeout(() => { location.href = first ? '/' : '/settings'; }, 900);
    } catch (err) {
      msg.textContent = err.message || 'Not saved. Try again.';
      if (/6-digit code/.test(err.message || '')) { fOtp.hidden = false; otp.required = true; otp.focus(); }
    }
    go.disabled = false;
  });
  page.append(el('div', 'toolbar panel', el('h2', null, first ? 'Choose your password' : 'Change password')),
    el('section', 'panel setc', el('h2', null, ico('lock'), first ? 'Welcome! Choose your own password' : 'One password for sign-in and mail'),
      el('div', 'small dim', 'It is used to sign in to the workspace and the app, and by mail apps such as iPhone Mail, Outlook or a website that sends mail. Changing it here updates all of them.'),
      form));
  cur.focus();
})();
