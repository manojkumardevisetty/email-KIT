// GlobalHostia sign-in: adds the product story on the left (same look as the workspace). Built with DOM calls only.
document.addEventListener('DOMContentLoaded', function () {
  var page = document.querySelector('.login-pf-page');
  if (!page || document.querySelector('.gh-side')) return;
  var logo = (document.querySelector('link[href*="globalhostia.css"]') || {}).href;
  logo = logo ? logo.replace(/css\/globalhostia\.css.*$/, 'img/logo.svg') : '';
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function svg(d) { var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.appendChild(p); return s; }

  var side = el('section', 'gh-side');
  var brand = el('div', 'gh-brand'), mark = el('span', 'gh-mark'), img = el('img'); img.src = logo; img.alt = '';
  mark.appendChild(img); brand.appendChild(mark); brand.appendChild(document.createTextNode('GlobalHostia ')); brand.appendChild(el('span', 'dim', 'Workspace'));
  var story = el('div');
  story.appendChild(el('h2', null, 'Mail, meetings, calendar and files for your whole company.'));
  story.appendChild(el('p', null, 'Your company\'s own private workspace. An assistant writes your meeting notes and summarises long emails.'));
  var chips = el('div', 'gh-chips');
  [['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', 'Encrypted'], ['M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z', 'Private by design'], ['M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2', 'Phone and desktop']]
    .forEach(function (c) { var ch = el('span', 'gh-chip'); ch.appendChild(svg(c[0])); ch.appendChild(document.createTextNode(c[1])); chips.appendChild(ch); });
  story.appendChild(chips);

  // a small picture of the workspace
  var app = el('div', 'gh-app'), bar = el('div', 'gh-app__bar');
  bar.appendChild(el('i')); bar.appendChild(el('i')); bar.appendChild(el('i')); bar.appendChild(el('b'));
  var body = el('div', 'gh-app__body'), rail = el('div', 'gh-app__rail');
  for (var i = 0; i < 5; i++) rail.appendChild(el('i'));
  var list = el('div', 'gh-app__list'); list.appendChild(el('h4', null, 'Priority inbox'));
  [['RA', '#14a89c', 'Rania Aziz', 'Revised quote for 40 mailboxes'], ['CL', '#2492e6', 'Cloudline', 'Invoice INV-2041 is ready'], ['LN', '#e8475d', 'Layla Nasser', 'Design review notes'], ['MK', '#3b6ff0', 'Manoj Kumar', 'Onboarding checklist']]
    .forEach(function (m) { var r = el('div', 'gh-row'), a = el('em', null, m[0]); a.style.background = m[1]; r.appendChild(a); r.appendChild(el('b', null, m[2])); r.appendChild(el('span', null, m[3])); list.appendChild(r); });
  var right = el('div', 'gh-app__side'), next = el('div', 'gh-next');
  next.appendChild(el('small', null, 'Next · in 12 min')); next.appendChild(el('b', null, 'Weekly sync with Acme')); next.appendChild(el('u', null, 'Join'));
  var tip = el('div', 'gh-tip'); tip.appendChild(el('b', null, 'Assistant')); tip.appendChild(document.createTextNode(' · Acme wants the revised quote before Thursday.'));
  right.appendChild(next); right.appendChild(tip);
  body.appendChild(rail); body.appendChild(list); body.appendChild(right);
  app.appendChild(bar); app.appendChild(body);

  side.appendChild(brand); side.appendChild(story); side.appendChild(app);
  page.insertBefore(side, page.firstChild);

  // the company's own logo, name and colour once we know who is signing in (password, 2-step and 2-step set-up pages):
  // the person sees whose workspace they are securing; remembered on this browser for the first step next time
  var who0 = document.getElementById('kc-attempted-username'), user = document.getElementById('username');
  var dom = ((who0 && who0.textContent) || '').trim().toLowerCase().split('@')[1] || '';
  try { if (dom) localStorage.setItem('gh-domain', dom); else dom = localStorage.getItem('gh-domain') || ''; } catch (e) {}
  function companyLook(d) {
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return;
    var api = location.protocol + '//' + location.host.replace(/^id\./, 'app.') + '/brand/for?domain=' + encodeURIComponent(d);
    fetch(api, { credentials: 'omit' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (b) {
      if (!b || !b.name) return;
      brand.replaceChildren(mark, document.createTextNode(b.name + ' '), el('span', 'dim', 'Workspace'));
      if (b.logo) { img.src = b.logo; mark.classList.add('has-logo'); }
      if (/^#[0-9a-f]{6}$/i.test(b.color || '')) { document.documentElement.style.setProperty('--violet', b.color); document.documentElement.style.setProperty('--violet-2', b.color); }
      // 2-step set-up: say whose account the authenticator entry is for, with the company logo above the QR code
      var qr = document.getElementById('kc-totp-secret-qr-code');
      if (qr && !document.querySelector('.gh-totp-co')) {
        var co = el('div', 'gh-totp-co'), lg = el('span', 'gh-mark' + (b.logo ? ' has-logo' : '')), li = el('img'); li.src = b.logo || logo; li.alt = ''; lg.appendChild(li);
        co.appendChild(lg); co.appendChild(el('span', null, 'Protecting your ' + b.name + ' Workspace account'));
        qr.parentNode.insertBefore(co, qr);
      }
    }).catch(function () {});
  }
  companyLook(dom);
  if (user) user.addEventListener('change', function () { var d = (user.value || '').trim().toLowerCase().split('@')[1]; if (d) companyLook(d); });

  // signed-in-as row on the password step: avatar, name, "Change" back to the first step
  var row = document.getElementById('kc-username'), nm = document.getElementById('kc-attempted-username'), back = document.getElementById('reset-login');
  if (row && nm && !row.querySelector('.gh-who')) {
    var n = (nm.textContent || '').trim(), who = el('span', 'gh-who', (n.replace(/[^A-Za-z0-9]/g, '').slice(0, 2) || '?').toUpperCase());
    var t = el('span', 'gh-whot'); t.appendChild(el('small', null, 'Signing in as')); row.insertBefore(t, nm); t.appendChild(nm); row.insertBefore(who, t);
    if (back) { var s2 = svg('M15 18l-6-6 6-6'); back.insertBefore(s2, back.firstChild); back.appendChild(document.createTextNode('Change')); back.title = 'Use another account'; }
  }

  // set-up pages (2-step sign-in, passkey, password): our own headings and plain help text, not the stock wording
  (function () {
    var title = document.getElementById('kc-page-title'); if (!title) return;
    var isOtp = !!document.getElementById('kc-totp-secret-qr-code') || !!document.getElementById('kc-totp-settings-form');
    var isPasskey = !!document.getElementById('registerWebAuthn') || /passkey|webauthn/i.test(title.textContent || '');
    var isPassword = !!document.getElementById('kc-passwd-update-form');
    var page = isOtp ? ['Set up 2-step sign-in', 'Scan the code with an authenticator app (Google or Microsoft Authenticator), then type the 6-digit code it shows.']
      : isPasskey ? ['Add a passkey', 'Sign in with Face ID, a fingerprint or your device PIN instead of a password.']
      : isPassword ? ['Change password', 'Choose a new password for your workspace account.'] : null;
    if (page) { title.textContent = page[0]; title.setAttribute('data-sub', page[1]); document.title = page[0]; }
    // plain words for the stock help text
    var swap = [[/Provide a Device Name to help you manage your OTP devices\.?/i, 'Give this phone a name, for example "My iPhone", so you can tell your devices apart.'],
      [/Install one of the following applications on your mobile:?/i, 'Install an authenticator app on your phone, for example:'],
      [/Open the application and scan the barcode:?/i, 'Open it and scan this code:'],
      [/Unable to scan\??/i, 'Can\'t scan it?'],
      [/Open the application and enter the key:?/i, 'Open the app and type this key:'],
      [/Enter the one-time code provided by the application and click Submit to finish the setup\.?/i, 'Type the 6-digit code the app shows, then press Submit.'],
      [/^\s*Device Name\s*$/i, 'Device name'], [/^\s*One-time code\s*$/i, '6-digit code'], [/^\s*New Password\s*$/i, 'New password'], [/^\s*Confirm password\s*$/i, 'Confirm new password']];
    var walk = document.createTreeWalker(document.getElementById('kc-content') || document.body, NodeFilter.SHOW_TEXT), n;
    while ((n = walk.nextNode())) for (var i = 0; i < swap.length; i++) if (swap[i][0].test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(swap[i][0], swap[i][1]);
    // adding 2-step or a passkey should not sign the person out of their phone app; changing the password still does
    var lo = document.getElementById('logout-sessions'); if (lo && (isOtp || isPasskey)) lo.checked = false;
    // show/hide on every password field (the stock page only has it on one)
    [].forEach.call(document.querySelectorAll('input[type=password]'), function (inp) {
      if (inp.parentNode.querySelector('.gh-eye') || (inp.parentNode.querySelector('button') && /password/i.test(inp.parentNode.querySelector('button').getAttribute('aria-label') || ''))) return;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'gh-eye'; b.setAttribute('aria-label', 'Show password'); b.textContent = 'Show';
      b.onclick = function () { var show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; b.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); };
      inp.parentNode.style.position = 'relative'; inp.parentNode.appendChild(b);
    });
  })();
});
