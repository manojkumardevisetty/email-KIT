if (window.GH_APP) document.documentElement.classList.add('gh-app');   // Mac/iPad app: larger text (admin.css)
// Company admin page. Builds the DOM with createElement/textContent only (no HTML from data).
(() => {
  const $ = (id) => document.getElementById(id);
  const h = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v; else if (k === 'style') Object.assign(e.style, v);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return e;
  };
  const icon = (id) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#i-${id}`); s.append(u); return s; };
  const COLORS = ['#3b6ff0', '#14a89c', '#e8475d', '#8a5cf0', '#f28a26', '#2492e6', '#c5386f', '#2fb35a'];
  const colorFor = (s) => { let x = 0; for (const c of s) x = (x * 31 + c.charCodeAt(0)) >>> 0; return COLORS[x % COLORS.length]; };
  const initials = (n) => n.split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const av = (name, key) => h('span', { class: 'av', style: { background: colorFor(key || name) } }, initials(name));
  const gb = (b) => `${(b / 1024 ** 3).toFixed(b >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
  const toast = (m) => { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3800); };
  let company = '', me = null, view = 'overview';
  const q = () => (company ? `?company=${encodeURIComponent(company)}` : '');
  async function api(path, opt = {}) {
    const r = await fetch(`/api/admin${path}${path.includes('?') ? q().replace('?', '&') : q()}`, { method: opt.method || 'GET', headers: { 'x-gh': '1', ...(opt.type ? { 'content-type': opt.type } : opt.body ? { 'content-type': 'application/json' } : {}) },
      body: opt.raw || (opt.body ? JSON.stringify(opt.body) : undefined), credentials: 'same-origin' });
    if (r.status === 401) { location.href = '/auth/login?back=/admin'; throw new Error('signin'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Something went wrong'); e.code = j.code; throw e; }
    return j;
  }
  const busy = async (btn, fn) => { btn.disabled = true; try { return await fn(); } catch (e) { toast(e.message); } finally { btn.disabled = false; } };

  // modal
  function modal(title, body, actions) {
    const box = $('modalBox'); box.replaceChildren(h('h2', null, title), body, h('div', { class: 'modal__f' }, actions || []));
    $('modal').hidden = false; box.querySelector('input,button')?.focus();
  }
  const close = () => { $('modal').hidden = true; };
  $('modal').addEventListener('click', (e) => { if (e.target === $('modal')) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { close(); document.querySelectorAll('.dd').forEach((d) => d.remove()); } });
  function showSecret(email, pw, intro) {
    const copy = h('button', { class: 'btn', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(`${email}\n${pw}`); toast('Copied'); } catch { toast('Select and copy the password'); } } }, 'Copy');
    modal('Give these details to the person', h('div', { class: 'form' },
      h('p', { class: 'dim', style: { margin: 0 } }, intro),
      h('div', { class: 'field' }, h('span', null, 'Email'), h('div', { class: 'code' }, email)),
      h('div', { class: 'field' }, h('span', null, 'Temporary password (shown only once)'), h('div', { class: 'secret' }, h('div', { class: 'code' }, pw), copy)),
      h('p', { class: 'dim small', style: { margin: 0 } }, 'Unless this is a service account, they choose their own password the first time they sign in. Mail apps on phones use the same email and password.')),
    [h('button', { class: 'btn btn--pri', type: 'button', onclick: () => { close(); render(); } }, 'Done')]);
  }

  // ---------- views ----------
  const V = {};
  V.overview = async () => {
    const o = await api('/overview');
    const p = o.plan, storePct = Math.min(100, (o.allocatedBytes / (p.storageGb * 1024 ** 3)) * 100);
    const stat = (label, value, note, pct) => h('div', { class: 'panel stat' }, h('div', { class: 'stat__h' }, label), h('div', { class: 'stat__v' }, h('b', null, value), h('span', null, note)),
      pct != null ? h('div', { class: 'bar' }, h('span', { style: { width: `${pct}%` } })) : null);
    return [
      h('div', { class: 'head' }, h('h1', null, o.company.name), h('button', { class: 'btn btn--pri', type: 'button', onclick: () => go('users', true) }, icon('plus'), 'Add user')),
      h('section', { class: 'grid4' },
        stat('Mailboxes', `${o.mailboxes}`, `of ${p.mailboxes} in your plan`, (o.mailboxes / p.mailboxes) * 100),
        stat('Storage given out', gb(o.allocatedBytes), `of ${p.storageGb} GB`, storePct),
        stat('Storage used', gb(o.usedBytes), 'mail on the server'),
        stat('Domains', `${o.company.domains.length}`, o.company.domains.join(', '))),
      h('section', { class: 'grid2' },
        h('article', { class: 'panel' }, h('div', { class: 'ph' }, h('h2', null, 'Quick actions')),
          h('div', { style: { padding: '12px 14px', display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            h('button', { class: 'btn', type: 'button', onclick: () => go('users', true) }, 'Add a user'),
            h('button', { class: 'btn', type: 'button', onclick: () => go('lists') }, 'Create sales@ or support@'),
            h('button', { class: 'btn', type: 'button', onclick: () => go('look') }, 'Upload your logo'),
            h('button', { class: 'btn', type: 'button', onclick: () => go('dns') }, 'Connect your domain'),
            h('button', { class: 'btn', type: 'button', onclick: () => go('web') }, 'Use your own web address'))),
        h('article', { class: 'panel' }, h('div', { class: 'ph' }, h('h2', null, 'Your plan')),
          h('div', { style: { padding: '12px 14px', lineHeight: 1.7 } }, `${({ mail: 'Mail', business: 'Business', pro: 'Pro' })[p.tier] || 'Pro'} plan · ${p.mailboxes} mailboxes · ${p.storageGb} GB in total · up to ${p.perUserGb} GB per person.`,
            h('br'), h('button', { class: 'btn', type: 'button', style: { marginTop: '8px' }, onclick: () => go('plan') }, 'Add users or upgrade'))))
    ];
  };

  V.users = async (openAdd) => {
    const [list, o] = await Promise.all([api('/users'), api('/overview')]);
    const full = o.mailboxes >= o.plan.mailboxes;
    const add = full ? h('button', { class: 'btn btn--pri', type: 'button', onclick: () => buyUsers() }, icon('plus'), 'Add more users')
      : h('button', { class: 'btn btn--pri', type: 'button', onclick: () => addUser(o) }, icon('plus'), 'Add user');
    if (openAdd) setTimeout(() => (full ? buyUsers() : addUser(o)), 50);
    const rows = list.map((u) => {
      const pct = u.quota ? Math.min(100, (u.used / u.quota) * 100) : 0;
      const status = !u.enabled ? h('span', { class: 'pill pill--bad' }, 'Suspended') : u.signIn ? h('span', { class: 'pill pill--ok' }, 'Active') : h('span', { class: 'pill pill--warn' }, 'Mail only');
      const more = h('button', { class: 'iconbtn', type: 'button', 'aria-label': `Actions for ${u.email}`, onclick: (e) => menu(e.currentTarget, u, o) }, icon('dots'));
      return h('tr', null,
        h('td', null, h('div', { class: 'who' }, av(u.name, u.email), h('div', { style: { minWidth: 0 } }, h('b', null, u.name, u.admin ? ' ' : '', u.admin ? h('span', { class: 'pill pill--you' }, 'Admin') : null), h('small', null, u.email), u.aliases?.length ? h('small', { class: 'dim aliases', title: 'Also receives mail sent to these addresses' }, `Also: ${u.aliases.join(', ')}`) : null))),
        h('td', null, status),
        h('td', { class: 'hide-sm' }, h('div', { class: 'meter' }, h('span', { style: { width: `${pct}%` } })), h('small', { class: 'dim' }, `${gb(u.used)} of ${gb(u.quota)}`)),
        h('td', { style: { textAlign: 'right' } }, h('div', { class: 'menu-wrap' }, more)));
    });
    return [
      h('div', { class: 'head' }, h('h1', null, 'Users and mailboxes'), h('span', { class: 'dim' }, `${list.length} of ${o.plan.mailboxes}`), add),
      h('article', { class: 'panel' }, list.length
        ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Person'), h('th', null, 'Status'), h('th', { class: 'hide-sm' }, 'Mailbox'), h('th', null, ''))), h('tbody', null, rows))
        : h('div', { class: 'empty' }, 'No mailboxes yet. Add the first person.'))
    ];
  };
  function addUser(o) {
    const domains = o.company.domains;
    const f = { first: h('input', { required: true, autocomplete: 'off' }), last: h('input', { autocomplete: 'off' }), local: h('input', { required: true, autocomplete: 'off', placeholder: 'name' }),
      domain: h('select', null, domains.map((d) => h('option', { value: d }, d))), quota: h('input', { type: 'number', min: 1, max: o.plan.perUserGb, value: Math.min(10, o.plan.perUserGb) }), service: h('input', { type: 'checkbox' }) };
    f.first.oninput = () => { if (!f.local.dataset.touched) f.local.value = f.first.value.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, ''); };
    f.local.oninput = () => { f.local.dataset.touched = '1'; };
    const save = h('button', { class: 'btn btn--pri', type: 'submit' }, 'Create mailbox');
    const form = h('form', { class: 'form', onsubmit: (e) => { e.preventDefault(); busy(save, async () => {
      let r; try { r = await api('/users', { method: 'POST', body: { first: f.first.value, last: f.last.value, local: f.local.value, domain: f.domain.value, quotaGb: f.quota.value, service: f.service.checked } }); }
      catch (e) { if (e.code === 'seats') { close(); return buyUsers(e.message); } throw e; }
      showSecret(r.email, r.password, `${r.email} is ready: mailbox, calendar, files and meetings.`);
    }); } },
      h('div', { class: 'row2' }, h('label', { class: 'field' }, h('span', null, 'First name'), f.first), h('label', { class: 'field' }, h('span', null, 'Last name'), f.last)),
      h('label', { class: 'field' }, h('span', null, 'Email address'), h('div', { class: 'split' }, f.local, h('span', null, '@'), f.domain)),
      h('label', { class: 'field' }, h('span', null, `Mailbox size in GB (up to ${o.plan.perUserGb})`), f.quota),
      h('label', { class: 'check', style: { display: 'flex', gap: '8px', alignItems: 'flex-start' } }, f.service, h('span', null, h('b', null, 'Service or app-review account'), h('br'), h('small', null, 'The password does not need changing at first sign-in. Use for shared, review or test accounts only.'))),
      h('div', { class: 'modal__f', style: { marginTop: 0 } }, h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), save));
    modal('Add a user', form);
  }
  // Aliases: extra addresses (sales@, hello@…) that deliver into this person's mailbox. Company admins only.
  function aliasEditor(u, o) {
    const e = encodeURIComponent(u.email); let list = [...(u.aliases || [])];
    const chips = h('div', { class: 'chips' });
    const draw = () => chips.replaceChildren(...(list.length ? list.map((a) => h('span', { class: 'chip' }, a,
      h('button', { type: 'button', class: 'chip__x', 'aria-label': `Remove ${a}`, onclick: () => { list = list.filter((x) => x !== a); draw(); } }, '×'))) : [h('small', { class: 'dim' }, 'No aliases yet.')]));
    const local = h('input', { placeholder: 'sales', autocomplete: 'off', 'aria-label': 'Alias name' });
    const domain = h('select', { 'aria-label': 'Domain' }, o.company.domains.map((d) => h('option', { value: d }, d)));
    const add = () => { const v = local.value.trim().toLowerCase(); if (!v) return; if (!/^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/.test(v)) return toast('Use letters, numbers, dots or dashes');
      const a = `${v}@${domain.value}`; if (a === u.email) return toast('That is already their own address'); if (!list.includes(a)) list.push(a); local.value = ''; draw(); local.focus(); };
    local.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); add(); } };
    const save = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(save, async () => {
      const r = await api(`/users/${e}/aliases`, { method: 'POST', body: { aliases: list } }); close();
      toast(r.aliases.length ? `Saved. Mail to ${r.aliases.length === 1 ? r.aliases[0] : `${r.aliases.length} addresses`} now lands in ${u.email}.` : 'Aliases removed'); render(); }) }, 'Save');
    draw();
    modal(`Aliases for ${u.name}`, h('div', { class: 'form' },
      h('p', { style: { margin: 0 } }, `Mail sent to any of these addresses lands in ${u.email}. Only company admins can change them.`),
      chips,
      h('label', { class: 'field' }, h('span', null, 'Add an address'), h('div', { class: 'split' }, local, h('span', null, '@'), domain, h('button', { class: 'btn', type: 'button', onclick: add }, 'Add')))),
      [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), save]);
    setTimeout(() => local.focus(), 50);
  }
  function menu(btn, u, o) {
    document.querySelectorAll('.dd').forEach((d) => d.remove());
    const act = (label, fn, cls) => h('button', { type: 'button', class: cls, onclick: async () => { dd.remove(); try { await fn(); } catch (e) { toast(e.message); } } }, label);
    const e = encodeURIComponent(u.email);
    const dd = h('div', { class: 'dd', role: 'menu' },
      act('Reset password', async () => { const r = await api(`/users/${e}/password`, { method: 'POST', body: {} }); showSecret(r.email, r.password, 'The old password no longer works.'); }),
      act('Reset password (no change needed)', async () => { const r = await api(`/users/${e}/password`, { method: 'POST', body: { service: true } }); showSecret(r.email, r.password, 'For service or app-review accounts: this password stays until you reset it.'); }),
      act('Change mailbox size', () => {
        const inp = h('input', { type: 'number', min: 1, max: o.plan.perUserGb, value: Math.round(u.quota / 1024 ** 3) || 1 });
        const s = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(s, async () => { await api(`/users/${e}/quota`, { method: 'POST', body: { gb: inp.value } }); close(); toast('Mailbox size saved'); render(); }) }, 'Save');
        modal(`Mailbox size for ${u.email}`, h('label', { class: 'field' }, h('span', null, `GB (up to ${o.plan.perUserGb})`), inp), [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), s]);
      }),
      act(`Aliases (extra addresses)${u.aliases?.length ? ` · ${u.aliases.length}` : ''}`, () => aliasEditor(u, o)),
      act(u.admin ? 'Remove admin rights' : 'Make company admin', async () => { await api(`/users/${e}/admin`, { method: 'POST', body: { on: !u.admin } }); toast('Saved'); render(); }),
      act(u.enabled ? 'Suspend' : 'Restore', async () => { const r = await api(`/users/${e}/enabled`, { method: 'POST', body: { enabled: !u.enabled } }); toast(r.note); render(); }),
      act('Delete user and mailbox', () => {
        const typed = h('input', { placeholder: u.email, autocomplete: 'off' });
        const del = h('button', { class: 'btn btn--danger', type: 'button', onclick: () => {
          if (typed.value.trim().toLowerCase() !== u.email) return toast('Type the address exactly to confirm');
          busy(del, async () => { const out = await api(`/users/${e}`, { method: 'DELETE' }); close(); toast(out?.warning ? `${u.email} deleted. ${out.warning}` : `${u.email} deleted`); render(); }); } }, 'Delete for good');
        modal('Delete this user?', h('div', { class: 'form' }, h('p', { style: { margin: 0 } }, `All mail in ${u.email} is deleted and cannot be brought back. Files they own stay until you remove them.`),
          h('label', { class: 'field' }, h('span', null, 'Type the address to confirm'), typed)), [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), del]);
      }, 'danger'));
    btn.parentElement.append(dd);
    setTimeout(() => document.addEventListener('click', function off(ev) { if (!dd.contains(ev.target)) { dd.remove(); document.removeEventListener('click', off); } }), 0);
  }

  V.lists = async () => {
    const [ls, users, o] = await Promise.all([api('/lists'), api('/users'), api('/overview')]);
    const edit = (l) => {
      const local = h('input', { value: l ? l.email.split('@')[0] : '', placeholder: 'sales', disabled: !!l });
      const dom = h('select', { disabled: !!l }, o.company.domains.map((d) => h('option', { value: d, selected: l && l.email.endsWith('@' + d) }, d)));
      const name = h('input', { value: l?.name || '', placeholder: 'Sales team' });
      const checks = users.map((u) => h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', padding: '4px 0' } },
        h('input', { type: 'checkbox', value: u.email, checked: !!l && l.members.includes(u.email) }), `${u.name} · ${u.email}`));
      const save = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(save, async () => {
        await api('/lists', { method: 'POST', body: { email: l ? l.email : `${local.value.trim().toLowerCase()}@${dom.value}`, name: name.value, members: checks.map((c) => c.querySelector('input')).filter((i) => i.checked).map((i) => i.value) } });
        close(); toast('Shared address saved'); render(); }) }, 'Save');
      modal(l ? `Edit ${l.email}` : 'New shared address', h('div', { class: 'form' },
        h('label', { class: 'field' }, h('span', null, 'Address'), h('div', { class: 'split' }, local, h('span', null, '@'), dom)),
        h('label', { class: 'field' }, h('span', null, 'Name people see'), name),
        h('div', { class: 'field' }, h('span', null, 'Who receives it'), h('div', { style: { maxHeight: '220px', overflow: 'auto' } }, checks))),
      [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), save]);
    };
    const rows = ls.map((l) => h('tr', null,
      h('td', null, h('div', { class: 'who' }, h('span', { class: 'av', style: { background: '#efeafd', color: '#5b34d0' } }, '@'), h('div', null, h('b', null, l.email), h('small', null, l.name || 'Shared address')))),
      h('td', { class: 'hide-sm' }, `${l.members.length} ${l.members.length === 1 ? 'person' : 'people'}`),
      h('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } },
        h('button', { class: 'btn', type: 'button', onclick: () => edit(l) }, 'Edit'), ' ',
        h('button', { class: 'btn btn--danger', type: 'button', onclick: async () => { if (!window.confirm || true) { try { await api(`/lists/${encodeURIComponent(l.email)}`, { method: 'DELETE' }); toast('Removed'); render(); } catch (e) { toast(e.message); } } } }, 'Remove'))));
    return [h('div', { class: 'head' }, h('h1', null, 'Shared addresses'), h('button', { class: 'btn btn--pri', type: 'button', onclick: () => edit(null) }, icon('plus'), 'New address')),
      h('p', { class: 'dim', style: { margin: 0 } }, 'Addresses like sales@ or support@ that deliver to several people. Nobody needs a separate password.'),
      h('article', { class: 'panel' }, ls.length ? h('table', { class: 'table' }, h('tbody', null, rows)) : h('div', { class: 'empty' }, 'No shared addresses yet.'))];
  };

  // ---------- company backups ----------
  V.backups = async () => {
    const d = await api('/backups');
    const mb = (n) => n > 1073741824 ? `${(n / 1073741824).toFixed(2)} GB` : `${(n / 1048576).toFixed(1)} MB`;
    const when = (t) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const files = h('input', { type: 'checkbox' });
    const go = h('button', { class: 'btn btn--pri', type: 'button', disabled: d.list.some((j) => j.state === 'running'), onclick: () => busy(go, async () => {
      await api('/backups', { method: 'POST', body: { files: files.checked } }); toast('Backup started. Admins get an email when it is ready.'); render(); }) }, 'Back up now');
    const weekly = h('input', { type: 'checkbox', checked: d.weekly, onchange: async (e) => { try { await api('/backups/weekly', { method: 'POST', body: { on: e.target.checked } }); toast(e.target.checked ? 'A backup is made every Sunday morning' : 'Weekly backups off'); } catch (x) { e.target.checked = !e.target.checked; toast(x.message); } } });
    const restore = (j) => {
      const ok = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(ok, async () => { const r = await api(`/backups/${j.id}/restore`, { method: 'POST' }); close();
        toast(`Restored ${r.added.toLocaleString()} emails for ${r.people} people (${r.skipped.toLocaleString()} were already there).`); }) }, 'Restore mail');
      modal('Restore mail from this backup?', h('p', { style: { margin: 0 } }, `Emails from the ${when(j.started)} backup are put back into the same people's folders. Nothing is deleted, and emails that are already there are skipped. People who no longer exist are left out. Large backups take a while: keep this page open.`),
        [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), ok]);
    };
    const rows = d.list.map((j) => h('tr', null,
      h('td', null, h('b', null, when(j.started)), h('small', { class: 'dim', style: { display: 'block' } }, `by ${j.by}${j.files ? ' · with Files' : ''}`)),
      h('td', null, j.state === 'running' ? h('span', { class: 'pill pill--warn' }, `Working: ${j.done} of ${j.total || '…'} people`)
        : j.state === 'failed' ? h('span', { class: 'pill pill--bad', title: j.error || '' }, 'Failed')
        : h('div', null, h('span', { class: 'pill pill--ok' }, `Ready · ${mb(j.size)}`), h('small', { class: 'dim', style: { display: 'block', marginTop: '4px' } }, `${j.total} people · ${j.mail.toLocaleString()} emails · ${j.events.toLocaleString()} calendar items · ${j.contacts.toLocaleString()} contacts`)),
        j.notes?.length ? h('small', { class: 'dim', style: { display: 'block', marginTop: '4px' } }, j.notes.slice(0, 3).join(' · ')) : ''),
      h('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } }, j.state === 'done' ? [h('a', { class: 'btn btn--pri', href: `/api/admin/backups/${j.id}/download${q()}` }, 'Download'), ' ', h('button', { class: 'btn', type: 'button', onclick: () => restore(j) }, 'Restore mail')] : '')));
    if (d.list.some((j) => j.state === 'running')) setTimeout(() => { if (view === 'backups') render(); }, 5000);
    return [
      h('div', { class: 'head' }, h('h1', null, 'Backups'), go),
      h('article', { class: 'panel', style: { padding: '16px', display: 'grid', gap: '12px', lineHeight: 1.6 } },
        h('div', null, h('b', null, 'A complete copy of your company, any time'),
          h('p', { class: 'dim small', style: { margin: '4px 0 0' } }, 'Every person\'s email (all folders), calendars and contacts, plus the list of users and company settings, in one .zip with standard formats (mbox, iCalendar, vCard, CSV). Keep it safe, restore from it, or import it into any other email provider. A README inside explains how.')),
        h('label', { style: { display: 'flex', gap: '10px', alignItems: 'center', cursor: 'pointer' } }, files, h('span', null, 'Include everyone\'s Files (can be large)')),
        h('label', { style: { display: 'flex', gap: '10px', alignItems: 'center', cursor: 'pointer' } }, weekly, h('span', null, 'Make a backup automatically every Sunday morning'))),
      h('article', { class: 'panel' }, rows.length ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Made'), h('th', null, 'Contents'), h('th', null, ''))), h('tbody', null, rows))
        : h('div', { class: 'empty' }, 'No backups yet. Press Back up now.')),
      h('p', { class: 'dim small' }, 'The last 3 backups are kept for 14 days. Admins get an email when each one is ready. Only company admins can download them.')];
  };

  // ---------- data rules: keep mail, legal hold, export ----------
  V.data = async () => {
    const d = await api('/data');
    const label = (n) => n ? `${n / 365 | 0} year${n >= 730 ? 's' : ''}` : 'Forever';
    const save = async (days) => { try { await api('/data/retention', { method: 'POST', body: { days } }); toast(days ? `Mail is kept for ${label(days)}: older mail is deleted every day` : 'Mail is kept forever'); } catch (x) { toast(x.message); } render(); };
    const sel = h('select', { onchange: (e) => { const days = Number(e.target.value);
      if (!days) return save(0);
      const ok = h('button', { class: 'btn btn--danger', type: 'button', onclick: () => { close(); save(days); } }, `Delete mail older than ${label(days)}`);
      modal('Delete older mail?', h('p', { style: { margin: 0 } }, `Every day, mail older than ${label(days)} is permanently deleted from every folder of every person, except people on legal hold. This cannot be undone.`),
        [h('button', { class: 'btn', type: 'button', onclick: () => { close(); render(); } }, 'Cancel'), ok]); } },
      d.choices.map((n) => h('option', { value: n, selected: n === d.keepDays }, label(n))));
    const dig = h('input', { type: 'checkbox', checked: d.digest, onchange: async (e) => { try { await api('/data/digest', { method: 'POST', body: { on: e.target.checked } }); toast(e.target.checked ? 'Daily junk summary on' : 'Daily junk summary off'); } catch (x) { e.target.checked = !e.target.checked; toast(x.message); } } });
    const rows = d.people.map((p) => h('tr', null,
      h('td', null, h('div', { class: 'who' }, av(p.name, p.email), h('div', { style: { minWidth: 0 } }, h('b', null, p.name), h('small', null, p.email)))),
      h('td', null, h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: p.hold, onchange: async (e) => { const on = e.target.checked;
          try { await api('/data/hold', { method: 'POST', body: { email: p.email, on } }); toast(on ? `${p.email} is on legal hold: a sealed copy of all their mail is kept` : `${p.email} is off legal hold`); render(); } catch (x) { e.target.checked = !on; toast(x.message); } } }),
        h('span', { class: `pill ${p.hold ? 'pill--warn' : ''}` }, p.hold ? 'On hold' : 'Off'))),
      h('td', { style: { textAlign: 'right' } }, h('a', { class: 'btn', href: `/api/admin/data/export?email=${encodeURIComponent(p.email)}${q().replace('?', '&')}`, download: '' }, 'Export mailbox'))));
    return [
      h('div', { class: 'head' }, h('h1', null, 'Data rules')),
      h('article', { class: 'panel', style: { padding: '16px', display: 'grid', gap: '14px' } },
        h('div', null, h('b', null, 'Keep mail for'), ' ', sel,
          h('p', { class: 'dim small', style: { margin: '6px 0 0' } }, 'Mail older than this is deleted from every folder, every day. People on legal hold are never affected. Forever keeps everything.')),
        h('label', { style: { display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' } }, dig,
          h('div', null, h('b', null, 'Daily junk summary'), h('p', { class: 'dim small', style: { margin: '4px 0 0' } }, 'Each morning, company admins get one email listing what was caught as junk, with a link to release anything that should not be there.')))),
      h('article', { class: 'panel' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Person'), h('th', null, 'Legal hold'), h('th', null, ''))), h('tbody', null, rows))),
      h('p', { class: 'dim small' }, 'Legal hold keeps a sealed copy of every email the person has and receives, even if they delete it, for a dispute or an investigation. Export downloads the whole mailbox as one .mbox file (opens in Thunderbird, Apple Mail or Outlook with an import tool), for example when someone leaves.')];
  };

  // ---------- junk quarantine ----------
  V.quarantine = async () => {
    const d = await api('/quarantine');
    const when = (t) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const rows = d.items.map((x) => h('tr', null,
      h('td', null, h('b', null, x.name || x.from), h('small', { class: 'dim', style: { display: 'block' } }, x.from)),
      h('td', null, x.subject, h('small', { class: 'dim', style: { display: 'block' } }, `for ${x.email} · ${when(x.date)}`)),
      h('td', { style: { textAlign: 'right' } }, h('button', { class: 'btn', type: 'button', onclick: (e) => busy(e.currentTarget, async () => {
        await api('/quarantine/release', { method: 'POST', body: { email: x.email, uid: x.uid } }); toast(`Released to ${x.email}'s Inbox. Mail from ${x.from} will not go to Junk again.`); render(); }) }, 'Release'))));
    return [
      h('div', { class: 'head' }, h('h1', null, 'Junk quarantine')),
      h('p', { class: 'dim', style: { margin: 0 } }, 'Everything caught as junk for your company in the last 7 days. Release puts it in the person\'s Inbox and trusts the sender from then on.'),
      h('article', { class: 'panel' }, rows.length ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'From'), h('th', null, 'Subject'), h('th', null, ''))), h('tbody', null, rows))
        : h('div', { class: 'empty' }, 'Nothing caught as junk in the last 7 days.'))];
  };

  // ---------- WhatsApp Business (the admin pastes the Meta keys once) ----------
  V.whatsapp = async () => {
    const d = await api('/whatsapp');
    const f = (label, el, hint) => h('label', { class: 'field' }, h('span', null, label), el, hint ? h('small', { class: 'dim' }, hint) : '');
    const phoneId = h('input', { value: d.phoneId, placeholder: '123456789012345', inputmode: 'numeric' }), wabaId = h('input', { value: d.wabaId, placeholder: '109876543210987', inputmode: 'numeric' });
    const token = h('input', { type: 'password', placeholder: d.hasToken ? 'Saved (paste a new one to replace it)' : 'EAAG…', autocomplete: 'off' });
    const secret = h('input', { type: 'password', placeholder: d.hasSecret ? 'Saved (paste a new one to replace it)' : '32 letters and numbers', autocomplete: 'off' });
    const copyBox = (v) => h('div', { style: { display: 'flex', gap: '8px' } }, h('input', { value: v, readonly: true, style: { flex: 1 }, onclick: (e) => e.target.select() }),
      h('button', { class: 'btn', type: 'button', onclick: () => navigator.clipboard?.writeText(v).then(() => toast('Copied'), () => toast('Select and copy')) }, 'Copy'));
    const save = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(save, async () => {
      await api('/whatsapp', { method: 'POST', body: { phoneId: phoneId.value.trim(), wabaId: wabaId.value.trim(), token: token.value.trim(), appSecret: secret.value.trim() } });
      toast('WhatsApp connected'); render(); }) }, d.connected ? 'Save changes' : 'Check and connect');
    const rm = d.connected ? h('button', { class: 'btn btn--danger', type: 'button', onclick: async (e) => { const b = e.currentTarget; if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Sure? Messages stay, sending stops'; return; }
      await busy(b, async () => { await api('/whatsapp/remove', { method: 'POST' }); toast('WhatsApp disconnected'); render(); }); } }, 'Disconnect') : '';
    return [
      h('div', { class: 'head' }, h('h1', null, 'WhatsApp')),
      h('article', { class: 'panel', style: { padding: '16px' } },
        d.connected ? h('div', { class: 'frow' }, h('span', { class: 'pill pill--ok' }, 'Connected'), h('span', { class: 'grow' }, h('b', null, d.name || 'WhatsApp Business'), ` · ${d.display || d.phoneId}`))
          : h('p', { class: 'dim', style: { margin: 0 } }, 'Answer your clients\' WhatsApp messages from Workspace: one shared WhatsApp inbox for your team, with assign, done and notes. You need a WhatsApp Business number on Meta\'s Cloud API.')),
      h('article', { class: 'panel form', style: { padding: '16px', display: 'grid', gap: '12px' } },
        h('b', null, '1. Paste your Meta keys'),
        h('div', { class: 'row2' }, f('Phone number ID', phoneId, 'Meta app → WhatsApp → API setup'), f('WhatsApp Business Account ID', wabaId, 'Same page; needed for templates')),
        f('Access token', token, 'Best: a permanent System User token (Business settings → System users) with WhatsApp permissions'),
        f('App secret', secret, 'Meta app → App settings → Basic → App secret'),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, save, rm)),
      h('article', { class: 'panel', style: { padding: '16px', display: 'grid', gap: '10px' } },
        h('b', null, '2. In your Meta app: WhatsApp → Configuration → Webhook'),
        f('Callback URL', copyBox(d.webhook)), f('Verify token', copyBox(d.verify || 'Shown after step 1')),
        h('p', { class: 'dim small', style: { margin: 0 } }, 'Then press "Manage" next to Webhook fields and subscribe to "messages". New WhatsApp messages then arrive in Workspace → WhatsApp for everyone in your company.')),
      h('p', { class: 'dim small' }, 'Keys are checked with Meta before saving and kept on the server only; they are never shown again. WhatsApp allows free replies within 24 hours of the client\'s last message; after that, only your approved templates.')];
  };

  // ---------- security ----------
  V.security = async () => {
    const d = await api('/security');
    const when = (t) => t ? new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    const sw = h('input', { type: 'checkbox', checked: d.require2fa, onchange: async (e) => { const on = e.target.checked;
      try { await api('/security/require2fa', { method: 'POST', body: { on } }); toast(on ? 'Everyone sets up 2-step sign-in at their next sign-in' : '2-step sign-in is now optional'); render(); } catch (x) { e.target.checked = !on; toast(x.message); } } });
    const on = d.people.filter((p) => p.otp).length;
    const act = (label, path, body, done, cls = 'btn') => h('button', { class: cls, type: 'button', onclick: async (e) => { const b = e.currentTarget;
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Sure?'; return; }
      await busy(b, async () => { await api(path, { method: 'POST', body }); toast(done); render(); }); } }, label);
    const rows = d.people.map((p) => h('tr', null,
      h('td', null, h('div', { class: 'who' }, av(p.name, p.email), h('div', { style: { minWidth: 0 } }, h('b', null, p.name), h('small', null, p.email)))),
      h('td', null, h('span', { class: `pill ${p.otp ? 'pill--ok' : p.pending ? 'pill--warn' : 'pill--bad'}` }, p.otp ? 'On' : p.pending ? 'Sets up at next sign-in' : 'Off')),
      h('td', { class: 'hide-sm' }, p.sessions.length ? `${p.sessions.length} active · last ${when(Math.max(...p.sessions.map((x) => x.last)))}` : 'Not signed in'),
      h('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } },
        p.otp ? act('Reset 2-step', '/security/reset2fa', { email: p.email }, `${p.email} sets up 2-step sign-in again next time`) : '', ' ',
        act('Sign out everywhere', '/security/signout', { email: p.email }, `${p.email} is signed out of every device`, 'btn btn--danger'))));
    const flag = (c) => (c && /^[A-Z]{2}$/.test(c.code) ? String.fromCodePoint(...[...c.code].map((x) => 127397 + x.charCodeAt(0))) + ' ' : '');
    const failed = d.failed.map((f) => h('tr', { class: f.suspicious ? 'sus' : null }, h('td', null, f.email || '-', f.suspicious ? h('div', null, h('span', { class: 'pill pill--bad' }, 'Suspicious')) : null), h('td', null, f.ip || '-', f.country ? h('small', { class: 'dim', style: { display: 'block' } }, `${flag(f.country)}${f.country.name}`) : ''), h('td', { class: 'hide-sm' }, f.reason || f.error || '', f.suspicious ? h('div', { class: 'risk' }, ...f.risks.map((r) => h('small', null, r))) : null), h('td', null, when(f.time))));
    const sus = d.failed.filter((f) => f.suspicious), susIps = new Set(sus.map((f) => f.ip).filter(Boolean));
    const alerts = (d.alerts || []).map((a) => h('div', { class: 'frow' }, h('span', { class: 'pill pill--bad' }, a.kind === 'country' ? 'New country' : 'Failed sign-ins'),
      h('span', { class: 'grow' }, h('b', null, a.email), a.kind === 'country' ? ` signed in from ${a.country} (${a.ip}). Usually: ${a.usual}.` : ` had ${a.n} failed sign-ins within an hour.`),
      h('span', { class: 'time' }, when(a.time))));
    const countries = (d.byCountry || []).map((c) => h('tr', null, h('td', null, `${flag(c)}${c.name}`), h('td', null, String(c.n)), h('td', { class: 'hide-sm' }, `${c.people} ${c.people === 1 ? 'person' : 'people'}`)));
    // sign-ins with the device: web or app, phone / tablet / computer, system and browser (from the portal's own sign-in log)
    const devRows = (d.devices || []).slice(0, 30).map((x) => h('tr', null, h('td', null, x.email),
      h('td', null, h('b', null, `${x.type}${x.web ? ' · web' : ''}`), h('small', { class: 'dim', style: { display: 'block' } }, `${x.os} · ${x.browser}`),
        x.type === 'Script or bot' ? h('div', null, h('span', { class: 'pill pill--bad' }, 'Suspicious')) : null),
      h('td', { class: 'hide-sm' }, x.ip || '-', h('small', { class: 'dim', style: { display: 'block' } }, `${flag(x.country)}${x.country.name}`)), h('td', null, when(x.t))));
    const recent = (d.signins || []).slice(0, 25).map((x) => h('tr', null, h('td', null, x.email), h('td', null, `${flag(x.country)}${x.country.name}`), h('td', { class: 'hide-sm' }, x.ip || '-'), h('td', null, when(x.time))));
    const sec = (title, body) => [h('div', { class: 'head', style: { marginTop: '18px' } }, h('h2', { style: { margin: 0, fontSize: '18px' } }, title)), body];
    return [
      h('div', { class: 'head' }, h('h1', null, 'Security')),
      h('article', { class: 'panel', style: { padding: '14px 16px' } }, h('div', { style: { display: 'flex', gap: '24px', flexWrap: 'wrap' } },
        h('div', null, h('div', { class: 'dim small' }, '2-step sign-in'), h('b', { style: { fontSize: '22px' } }, `${on} of ${d.people.length}`)),
        h('div', null, h('div', { class: 'dim small' }, 'Countries (90 days)'), h('b', { style: { fontSize: '22px' } }, String((d.byCountry || []).length))),
        h('div', null, h('div', { class: 'dim small' }, 'Unusual activity'), h('b', { style: { fontSize: '22px', color: (d.alerts || []).length ? '#d92d20' : 'inherit' } }, String((d.alerts || []).length))),
        h('div', null, h('div', { class: 'dim small' }, 'Failed sign-ins'), h('b', { style: { fontSize: '22px' } }, String(d.failed.length))))),
      ...(alerts.length ? sec('Unusual activity', h('article', { class: 'panel' }, ...alerts)) : []),
      h('article', { class: 'panel', style: { padding: '16px' } },
        h('label', { style: { display: 'flex', gap: '12px', alignItems: 'flex-start', cursor: 'pointer' } }, sw,
          h('div', null, h('b', null, 'Require 2-step sign-in for everyone'),
            h('p', { class: 'dim small', style: { margin: '4px 0 0' } }, `People confirm each sign-in with a code from an authenticator app on their phone, so a stolen password alone is not enough. ${on} of ${d.people.length} already use it.`)))),
      h('article', { class: 'panel' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Person'), h('th', null, '2-step sign-in'), h('th', { class: 'hide-sm' }, 'Devices'), h('th', null, ''))), h('tbody', null, rows))),
      h('div', { class: 'head', style: { marginTop: '18px' } }, h('h2', { style: { margin: 0, fontSize: '18px' } }, 'Failed sign-ins')),
      sus.length ? h('article', { class: 'panel frow', style: { marginBottom: '10px', padding: '12px 16px', alignItems: 'flex-start' } }, h('span', { class: 'pill pill--bad' }, 'Suspicious'),
        h('span', { class: 'grow' }, `${sus.length} of these ${sus.length === 1 ? 'looks' : 'look'} suspicious, from ${susIps.size} IP ${susIps.size === 1 ? 'address' : 'addresses'}: ${[...susIps].slice(0, 4).join(', ')}${susIps.size > 4 ? '…' : ''}. Turn on 2-step sign-in for everyone (above) and ask GlobalHostia support to block an address that keeps trying.`)) : null,
      h('article', { class: 'panel' }, failed.length ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Account'), h('th', null, 'IP address'), h('th', { class: 'hide-sm' }, 'Reason'), h('th', null, 'When'))), h('tbody', null, failed))
        : h('div', { class: 'empty' }, 'No failed sign-ins recently.')),
      ...sec('Sign-ins by country', h('article', { class: 'panel' }, countries.length ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Country'), h('th', null, 'Sign-ins'), h('th', { class: 'hide-sm' }, 'People'))), h('tbody', null, countries)) : h('div', { class: 'empty' }, 'No sign-ins in the last 90 days.'))),
      ...sec('Sign-ins by device', h('article', { class: 'panel' }, devRows.length ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Account'), h('th', null, 'Device'), h('th', { class: 'hide-sm' }, 'IP address'), h('th', null, 'When'))), h('tbody', null, devRows))
        : h('div', { class: 'empty' }, 'Device details appear from the next sign-ins onwards.'))),
      ...sec('Recent sign-ins', h('article', { class: 'panel' }, recent.length ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Account'), h('th', null, 'Country'), h('th', { class: 'hide-sm' }, 'IP address'), h('th', null, 'When'))), h('tbody', null, recent)) : h('div', { class: 'empty' }, 'None yet.'))),
      h('p', { class: 'dim small' }, 'After 5 wrong passwords an account is locked for a few minutes, growing up to 15. People get an email when their account signs in from a new device. Company admins get an email when someone signs in from a new country or has 5 failed sign-ins within an hour. Countries come from the IP address and can be off for VPNs and mobile networks.')];
  };

  // ---------- shared inboxes and team calendars ----------
  V.team = async () => {
    const [t, users, o] = await Promise.all([api('/team'), api('/users'), api('/overview')]);
    const picker = (sel) => users.map((u) => h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', padding: '4px 0' } },
      h('input', { type: 'checkbox', value: u.email, checked: sel.includes(u.email) }), `${u.name} · ${u.email}`));
    const picked = (checks) => checks.map((c) => c.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
    const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
    const editInbox = (x) => {
      const local = h('input', { value: x ? x.email.split('@')[0] : '', placeholder: 'support', disabled: !!x });
      const dom = h('select', { disabled: !!x }, o.company.domains.map((d) => h('option', { value: d, selected: x && x.email.endsWith('@' + d) }, d)));
      const name = h('input', { value: x?.name || '', placeholder: 'Customer support' }), checks = picker(x?.members || []);
      const save = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(save, async () => {
        await api('/team/inbox', { method: 'POST', body: { email: x ? x.email : `${local.value.trim().toLowerCase()}@${dom.value}`, name: name.value, members: picked(checks) } });
        close(); toast('Shared inbox saved'); render(); }) }, 'Save');
      modal(x ? `Edit ${x.email}` : 'New shared inbox', h('div', { class: 'form' },
        h('label', { class: 'field' }, h('span', null, 'Address'), h('div', { class: 'split' }, local, h('span', null, '@'), dom)),
        h('label', { class: 'field' }, h('span', null, 'Name'), name),
        h('div', { class: 'field' }, h('span', null, 'Who works in it'), h('div', { style: { maxHeight: '220px', overflow: 'auto' } }, checks)),
        h('p', { class: 'dim small', style: { margin: 0 } }, 'Everyone picked sees the same mail, read and replied state, under Shared Folders in Mail. It does not use a user.')),
      [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), save]);
    };
    const editCal = (x) => {
      const name = h('input', { value: x?.name || '', placeholder: 'Team leave, Projects, Office bookings' });
      const color = h('input', { type: 'color', value: x?.color || '#2f6fed', style: { width: '56px', height: '36px', padding: 0 } }), checks = picker(x?.members || []);
      const save = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(save, async () => {
        const r = await api('/team/calendar', { method: 'POST', body: { id: x?.id, name: name.value, color: color.value, members: picked(checks) } });
        close(); toast(r.notYet?.length ? `Saved. ${r.notYet.length} people get it after their first sign-in; save again then.` : 'Team calendar saved'); render(); }) }, 'Save');
      modal(x ? `Edit ${x.name}` : 'New team calendar', h('div', { class: 'form' },
        h('label', { class: 'field' }, h('span', null, 'Name'), name), h('label', { class: 'field' }, h('span', null, 'Colour'), color),
        h('div', { class: 'field' }, h('span', null, 'Who can see and add events'), h('div', { style: { maxHeight: '220px', overflow: 'auto' } }, checks))),
      [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), save]);
    };
    const del = (path, msg) => async (e) => { const b = e.currentTarget; if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = msg; return; }
      await busy(b, async () => { await api(path, { method: 'DELETE' }); toast('Removed'); render(); }); };
    const inboxRows = t.inboxes.map((x) => h('tr', null,
      h('td', null, h('div', { class: 'who' }, h('span', { class: 'av', style: { background: '#e6f0ff', color: '#1f5fd1' } }, '✉'), h('div', null, h('b', null, x.email), h('small', null, x.name)))),
      h('td', { class: 'hide-sm' }, people(x.members.length)),
      h('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } }, h('button', { class: 'btn', type: 'button', onclick: () => editInbox(x) }, 'Edit'), ' ',
        h('button', { class: 'btn btn--danger', type: 'button', onclick: del(`/team/inbox/${encodeURIComponent(x.email)}`, 'Delete it and its mail?') }, 'Delete'))));
    const calRows = t.calendars.map((x) => h('tr', null,
      h('td', null, h('div', { class: 'who' }, h('span', { class: 'av', style: { background: x.color } }, ''), h('div', null, h('b', null, x.name), h('small', null, 'Team calendar')))),
      h('td', { class: 'hide-sm' }, people(x.members.length)),
      h('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } }, h('button', { class: 'btn', type: 'button', onclick: () => editCal(x) }, 'Edit'), ' ',
        h('button', { class: 'btn btn--danger', type: 'button', onclick: del(`/team/calendar/${encodeURIComponent(x.id)}`, 'Delete it and its events?') }, 'Delete'))));
    return [
      h('div', { class: 'head' }, h('h1', null, 'Shared inboxes'), h('button', { class: 'btn btn--pri', type: 'button', onclick: () => editInbox(null) }, icon('plus'), 'New shared inbox')),
      h('p', { class: 'dim', style: { margin: 0 } }, 'One mailbox, like support@ or accounts@, that a team works in together. Different from Shared addresses, which copy mail to each person.'),
      h('article', { class: 'panel' }, inboxRows.length ? h('table', { class: 'table' }, h('tbody', null, inboxRows)) : h('div', { class: 'empty' }, 'No shared inboxes yet.')),
      h('div', { class: 'head', style: { marginTop: '18px' } }, h('h2', { style: { margin: 0, fontSize: '18px' } }, 'Team calendars'), h('button', { class: 'btn btn--pri', type: 'button', onclick: () => editCal(null) }, icon('plus'), 'New team calendar')),
      h('p', { class: 'dim', style: { margin: 0 } }, 'A calendar the whole team sees and adds to: leave, projects, room bookings. It shows next to each person\'s own calendar.'),
      h('article', { class: 'panel' }, calRows.length ? h('table', { class: 'table' }, h('tbody', null, calRows)) : h('div', { class: 'empty' }, 'No team calendars yet.'))];
  };

  function sigCard() {
    const ed = window.GHSig(me.company.signature || '', { label: 'Company email signature', placeholder: '{name}\n{company} · Dubai, UAE\nwww.your-company.com' });
    const mode = h('select', null, h('option', { value: 'default' }, 'Use it when a person has no signature of their own'), h('option', { value: 'always' }, 'Add it to every email, under their own signature'));
    mode.value = me.company.sigMode || 'default';
    const save = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(save, async () => { const r = await api('/signature', { method: 'POST', body: { html: ed.html(), mode: mode.value } }); me.company.signature = r.html; me.company.sigMode = r.mode; toast('Company signature saved'); }) }, 'Save signature');
    return h('article', { class: 'panel', style: { padding: '14px' } }, h('div', { class: 'form' },
      h('h2', { style: { margin: '0 0 4px', fontSize: '16px' } }, 'Company email signature'),
      h('p', { class: 'dim small', style: { margin: 0 } }, 'Write {name}, {first}, {email} or {company} and each person\'s own details are filled in.'),
      ed.el, h('label', { class: 'field' }, h('span', null, 'When to add it'), mode), h('div', null, save)));
  }
  V.look = async () => {
    const m = me.company; let color = m.color || '#5b34d0';
    const name = h('input', { value: m.name, maxlength: 60 });
    const desc = h('textarea', { rows: 3, maxlength: 300, placeholder: m.sampleDescription || '' }); desc.value = m.description || m.sampleDescription || '';
    const pv = h('div', { class: 'preview' });
    const paint = () => { const logo = m.logo ? h('img', { src: m.logo, alt: '', style: { maxHeight: '22px', maxWidth: '120px' } }) : h('span', { class: 'brand__mark' }, h('img', { src: '/logo.svg', alt: '', width: 18, height: 18 }));
      pv.replaceChildren(h('div', { class: 'preview__bar' }, logo, h('b', null, `${name.value || m.name} `), h('span', { class: 'dim' }, 'Workspace')),
        h('div', { class: 'preview__body' }, h('span', { class: 'btn btn--pri', style: { background: color } }, 'Start meeting'), h('span', { class: 'pill', style: { background: color + '22', color } }, '12 unread'))); };
    const sw = h('div', { class: 'swatches' }, ['#5b34d0', '#2a5bd7', '#0f7f74', '#c5386f', '#e5485b', '#f28a26', '#1f7a3a', '#171a26'].map((c) => h('button', { type: 'button', class: 'sw' + (c === color ? ' on' : ''), style: { background: c }, 'aria-label': `Colour ${c}`,
      onclick: (e) => { color = c; sw.querySelectorAll('.sw').forEach((s) => s.classList.remove('on')); e.currentTarget.classList.add('on'); pick.value = c; paint(); } })));
    const pick = h('input', { type: 'color', value: color, oninput: (e) => { color = e.target.value; paint(); } });
    name.oninput = paint;
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml', style: { display: 'none' } });
    const logoBox = h('div', { class: 'logo-box' }, m.logo ? h('img', { src: m.logo, alt: 'Current logo' }) : h('span', { class: 'dim' }, 'No logo yet'));
    file.onchange = async () => {
      const f = file.files[0]; if (!f) return;
      try { const r = await api('/logo', { method: 'POST', raw: f, type: f.type }); m.logo = r.logo; logoBox.replaceChildren(h('img', { src: r.logo, alt: 'Current logo' })); paint(); toast('Logo saved'); } catch (e) { toast(e.message); }
    };
    // logo and colour on every plan; renaming the workspace is Pro
    const canName = me.super || m.plan?.tier === 'pro';
    if (!canName) { name.disabled = true; name.title = 'Part of the Pro plan'; }
    const save = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(save, async () => { await api('/look', { method: 'POST', body: { ...(canName ? { name: name.value } : {}), color, description: desc.value } }); if (canName) m.name = name.value; m.color = color; m.description = desc.value; toast('Saved. Everyone sees it on their next page load.'); }) }, 'Save');
    paint();
    return [h('div', { class: 'head' }, h('h1', null, 'Logo and colours'), save),
      h('section', { class: 'grid2' },
        h('article', { class: 'panel', style: { padding: '14px' } }, h('div', { class: 'form' },
          h('label', { class: 'field' }, h('span', null, 'Company name (shown as "Name Workspace")'), name, canName ? null : h('small', { class: 'dim' }, 'Changing the name is part of the Pro plan.')),
          h('label', { class: 'field' }, h('span', null, 'Company description (shown on meeting links and invitations; a sample is filled in, change it or keep it)'), desc),
          h('div', { class: 'field' }, h('span', null, 'Logo (PNG, JPG, WebP or SVG, under 512 KB; wide logos work best)'), logoBox, h('div', null, h('button', { class: 'btn', type: 'button', onclick: () => file.click() }, 'Upload logo'), file)),
          h('div', { class: 'field' }, h('span', null, 'Main colour (buttons and highlights)'), h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, sw, pick)))),
        h('article', { class: 'panel', style: { padding: '14px' } }, h('div', { class: 'field' }, h('span', null, 'Preview'), pv),
          h('p', { class: 'dim small' }, 'Your logo and colour appear on Home, in meetings and on invitations. "Powered by GlobalHostia" stays small in the account menu.'))),
      shareCard(), sigCard(), tzCard()];
  };
  // the picture chat apps show when someone pastes a meeting or booking link (WhatsApp, LinkedIn, X, Telegram, Slack)
  function shareCard() {
    const m = me.company; let cur = m.shareTemplate || 'clean';
    const T = [['clean', 'Clean', 'White, logo on top, colour band'], ['bold', 'Bold', 'Whole card in your colour'], ['split', 'Split', 'Big logo panel'], ['night', 'Night', 'Black with your colour as accent'], ['personal', 'Personal', 'The person’s photo up front']];
    const grid = h('div', { class: 'og-grid', role: 'radiogroup', 'aria-label': 'Link preview card' });
    const draw = () => grid.replaceChildren(...T.map(([id, name, hint]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === cur), class: 'og-pick' + (id === cur ? ' on' : ''),
      onclick: async () => { if (id === cur) return; const old = cur; cur = id; draw(); try { await api('/look', { method: 'POST', body: { shareTemplate: id } }); m.shareTemplate = id; toast(`${name} card saved`); } catch (e) { cur = old; draw(); toast(e.message); } } },
      h('img', { src: `/og/sample/${id}.png?b=${encodeURIComponent(m.slug || '')}&v=${m.updated || 0}`, alt: '', loading: 'lazy', width: 600, height: 315 }),
      h('span', { class: 'og-name' }, h('b', null, name), h('span', { class: 'dim small' }, hint)))));
    draw();
    return h('section', { class: 'panel', style: { padding: '14px', marginTop: '14px' } },
      h('div', { class: 'head', style: { margin: '0 0 6px' } }, h('h2', { style: { margin: 0, fontSize: '17px' } }, 'Link preview card')),
      h('p', { class: 'dim small', style: { marginTop: 0 } }, 'What WhatsApp, LinkedIn, X, Telegram and Slack show when someone in your company shares a meeting or booking link. It uses your logo, name and colour above. Apps keep a link’s first preview for a while, so a change shows on new shares.'),
      grid);
  }
  // the company's time zone: the default for everyone (send later, calendar, reminders); each person may pick their own
  function tzCard() {
    const m = me.company; let zones = []; try { zones = Intl.supportedValuesOf('timeZone'); } catch {}
    if (!zones.includes(m.timezone)) zones.unshift(m.timezone);
    const sel = h('select', null, ...zones.map((z) => h('option', { value: z, selected: z === m.timezone }, z.replace(/_/g, ' '))));
    const now = h('span', { class: 'dim small' });
    const show = () => { try { now.textContent = `Time there now: ${new Date().toLocaleString('en-GB', { timeZone: sel.value, weekday: 'short', hour: '2-digit', minute: '2-digit' })}`; } catch {} };
    sel.onchange = show; show();
    const save = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(save, async () => { await api('/look', { method: 'POST', body: { timezone: sel.value } }); m.timezone = sel.value; toast('Time zone saved. It applies to everyone who has not picked their own.'); }) }, 'Save time zone');
    return h('article', { class: 'panel', style: { padding: '14px' } }, h('div', { class: 'form' },
      h('h2', { style: { margin: '0 0 4px', fontSize: '16px' } }, 'Company time zone'),
      h('p', { class: 'dim small', style: { margin: 0 } }, 'Used for everyone by default: scheduled emails, calendar and reminders. People can still choose their own time zone in their settings.'),
      h('label', { class: 'field' }, h('span', null, 'Time zone'), sel), now, h('div', null, save)));
  }

  V.dns = async () => {
    const list = await api('/dns');
    const copy = (v) => h('button', { class: 'cp', type: 'button', 'aria-label': `Copy ${v}`, onclick: async (e) => {
      try { await navigator.clipboard.writeText(v); e.target.textContent = 'Copied'; setTimeout(() => { e.target.textContent = 'Copy'; }, 1500); } catch { toast('Select the text and copy it'); } } }, 'Copy');
    const status = (r) => h('span', { class: `pill ${r.ok ? 'pill--ok' : r.switch && !r.ok ? 'pill--warn' : r.required ? 'pill--bad' : ''}` }, r.ok ? 'OK' : r.switch ? 'At switch-over' : r.required ? 'Missing' : 'Recommended');
    const send = (d) => {
      const to = h('input', { type: 'email', placeholder: 'it@yourcompany.com', autocomplete: 'email' });
      const go2 = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(go2, async () => { await api('/dns/send', { method: 'POST', body: { domain: d.domain, to: to.value } }); close(); toast(`Instructions sent to ${to.value}`); }) }, 'Send');
      modal(`Send the setup for ${d.domain}`, h('div', { class: 'form' }, h('p', { style: { margin: 0 } }, 'We email the full step-by-step guide and every record from your mailbox, so whoever manages the domain can do it.'),
        h('label', { class: 'field' }, h('span', null, 'Email of the person who manages your domain'), to)), [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), go2]);
    };
    return [h('div', { class: 'head' }, h('h1', null, 'Connect your domain'), h('button', { class: 'btn', type: 'button', onclick: render }, 'Check again')),
      h('p', { class: 'dim', style: { margin: 0 } }, 'Your domain can stay where it is (GoDaddy, Cloudflare, Namecheap…). Add these records there to receive and send email with Workspace. Follow the steps in order and no email is lost. Once the MX record points to us, the domain shows as verified.'),
      h('p', { class: 'dim', style: { margin: 0 } }, 'Domain registered or hosted at GlobalHostia? Open globalhostia.com → Account → Domains → your domain → DNS → Quick setups → GlobalHostia Workspace, and every record is added in one click.'),
      ...list.map((d) => {
        const need = d.records.filter((r) => r.required && !r.ok).length;
        return h('article', { class: 'panel' },
          h('div', { class: 'ph' }, h('h2', null, d.domain), h('span', { class: `pill ${d.verified ? 'pill--ok' : 'pill--warn'}`, title: d.verified ? 'Your mail records point to GlobalHostia, so this domain is confirmed as yours.' : 'Add the MX record below at your DNS provider: that confirms the domain is yours.' }, d.verified ? 'Domain verified' : 'Not verified yet'), h('span', { class: `pill ${d.live ? 'pill--ok' : d.ready ? 'pill--warn' : 'pill--bad'}` }, d.live ? 'Email is live' : d.ready ? 'Ready to switch MX' : `${need} to add`),
            h('button', { class: 'btn', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(d.text); toast('All steps copied'); } catch { toast('Copy is not allowed in this browser'); } } }, 'Copy all steps'),
            h('button', { class: 'btn', type: 'button', onclick: () => send(d) }, 'Email these steps')),
          h('div', { class: 'dsum' },
            h('div', null, h('small', null, 'DNS managed at'), h('b', null, d.provider.name), d.zone && d.zone !== d.domain ? h('div', { class: 'dim small' }, `in the ${d.zone} zone`) : null),
            h('div', null, h('small', null, 'Email today'), h('b', null, d.mailer.name)),
            d.provider.url ? h('div', null, h('small', null, 'Open'), h('a', { href: d.provider.url, target: '_blank', rel: 'noopener' }, `${d.provider.name} DNS settings ↗`)) : null),
          h('ol', { class: 'dsteps' }, d.plan.map((s) => h('li', { class: s.done ? 'done' : '' }, h('div', null, h('b', null, s.t), h('p', null, s.d))))),
          h('div', { class: 'ph' }, h('h2', null, `How to add records at ${d.provider.name}`)),
          h('ul', { class: 'prov' }, d.provider.steps.map((x) => h('li', null, x))),
          h('div', { class: 'ph' }, h('h2', null, 'Records')),
          h('div', { class: 'rwrap' }, h('table', { class: 'rtbl' },
            h('thead', null, h('tr', null, ['Type', 'Host / Name', 'Value / Points to', 'Priority', 'TTL', 'Status'].map((x) => h('th', null, x)))),
            h('tbody', null, d.records.map((r) => h('tr', null,
              h('td', null, h('b', null, r.type)),
              h('td', null, h('span', { class: 'v' }, r.host), copy(r.host), h('div', { class: 'why' }, `Full name: ${r.name}`)),
              h('td', null, h('span', { class: 'v' }, r.value), copy(r.value), h('div', { class: 'why' }, r.why), r.note ? h('div', { class: 'why', style: { color: '#a25410' } }, r.note) : null,
                r.found && !r.ok ? h('div', { class: 'why' }, `Found now: ${r.found}`) : null),
              h('td', null, r.type === 'MX' ? String(r.priority) : '—'),
              h('td', null, '1 hour'),
              h('td', null, status(r))))))));
      })];
  };

  V.web = async () => {
    const hosts = me.company.hosts || [], domain = me.company.domains[0] || 'yourcompany.com', target = `app.${location.hostname.split('.').slice(-2).join('.')}`;
    const inp = h('input', { value: `workspace.${domain}`, 'aria-label': 'Your web address', autocomplete: 'off', spellcheck: 'false' });
    const out = h('div');
    const copyBtn = (val) => h('button', { class: 'btn', type: 'button', style: { padding: '4px 10px', fontSize: '13px' }, onclick: async (e) => { try { await navigator.clipboard.writeText(val()); e.target.textContent = 'Copied'; setTimeout(() => (e.target.textContent = 'Copy'), 1500); } catch { toast(val()); } } }, 'Copy');
    const name = h('code'), full = h('div', { class: 'dim small' }), zone = h('b');
    const sub = () => { const v = inp.value.trim().toLowerCase(); return v.endsWith('.' + domain) ? v.slice(0, -domain.length - 1) : v.split('.')[0] || 'workspace'; };
    const paint = () => { name.textContent = sub(); full.textContent = `(the full address: ${inp.value.trim().toLowerCase() || `workspace.${domain}`})`; zone.textContent = domain; };
    inp.oninput = paint;
    const row = (k, v, c, extra) => h('tr', null, h('th', { style: { textAlign: 'left', padding: '10px 12px', width: '140px', fontWeight: 600 } }, k), h('td', { style: { padding: '10px 12px' } }, v, extra || null), h('td', { style: { padding: '10px 12px', width: '70px' } }, c || null));
    const table = h('table', { class: 'dns-table', style: { width: '100%', borderCollapse: 'collapse' } }, h('tbody', null,
      row('Type', h('code', null, 'CNAME'), copyBtn(() => 'CNAME')),
      row('Name', name, copyBtn(sub), full),
      row('Target', h('code', null, target), copyBtn(() => target), h('div', { class: 'dim small' }, 'Some providers call it "Points to", "Value" or "Content"')),
      row('Proxy / CDN', h('span', null, 'Off ("DNS only", grey cloud in Cloudflare)')),
      row('TTL', h('span', null, 'Auto, or 1 hour'))));
    const check = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(check, async () => {
      const r = await api('/hosts', { method: 'POST', body: { host: inp.value } });
      if (r.ok) { me.company.hosts = [...new Set([...(me.company.hosts || []), r.host])]; toast(r.note); render(); }
      else out.replaceChildren(h('div', { class: 'panel', style: { padding: '12px 14px', borderColor: 'var(--danger, #c0362c)' } }, h('b', null, 'Not connected yet'), h('p', { style: { margin: '6px 0 0' } }, r.note)));
    }) }, 'Check and connect');
    paint();
    return [h('div', { class: 'head' }, h('h1', null, 'Your web address')),
      h('p', { class: 'dim', style: { margin: 0 } }, 'Let your team open the workspace at your own address, with your logo.'),
      h('article', { class: 'panel', style: { padding: '14px' } }, h('div', { class: 'form' },
        h('label', { class: 'field' }, h('span', null, '1. The address you want'), inp),
        h('div', { class: 'field' }, h('span', null, ['2. Add this record in the DNS settings of ', zone, ' (where your domain is managed, e.g. Cloudflare, GoDaddy, Namecheap)']), table,
          h('div', { class: 'dim small', style: { lineHeight: 1.5 } }, h('b', null, 'Common mistakes: '), 'swapping Name and Target; typing the full address in Name when your provider adds the domain itself; leaving Cloudflare\u2019s orange cloud on; adding it in the wrong domain.')),
        h('div', { class: 'field' }, h('span', null, '3. Wait 2–5 minutes, then connect'), h('div', null, check)), out)),
      h('article', { class: 'panel' }, h('div', { class: 'ph' }, h('h2', null, 'Addresses in use')),
        hosts.length ? hosts.map((x) => h('div', { class: 'frow' }, h('a', { href: `https://${x}`, target: '_blank', rel: 'noopener', class: 'grow' }, x), h('span', { class: 'pill pill--ok' }, 'Active'),
          h('button', { class: 'btn btn--danger', type: 'button', onclick: async () => { try { await api(`/hosts/${encodeURIComponent(x)}`, { method: 'DELETE' }); me.company.hosts = hosts.filter((y) => y !== x); render(); } catch (e) { toast(e.message); } } }, 'Remove')))
          : h('div', { class: 'empty' }, 'None yet.'))];
  };

  V.activity = async () => {
    const log = await api('/audit');
    const from = h('input', { type: 'date', 'aria-label': 'From' }), to = h('input', { type: 'date', 'aria-label': 'To' });
    const exp = h('a', { class: 'btn btn--pri', href: '#', onclick: (e) => { e.preventDefault(); const p = new URLSearchParams(); if (from.value) p.set('from', from.value); if (to.value) p.set('to', to.value);
      location.href = `/api/admin/audit.csv?${p}${q().replace('?', '&')}`; } }, 'Download CSV');
    return [h('div', { class: 'head' }, h('h1', null, 'Activity'), h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, h('span', { class: 'dim small' }, 'Export'), from, h('span', { class: 'dim' }, '–'), to, exp)),
      h('article', { class: 'panel' }, log.length ? log.map((x) => h('div', { class: 'frow' }, av(x.who, x.who), h('span', { class: 'grow' }, h('b', null, x.who.split('@')[0]), ` ${x.what}`), h('span', { class: 'time' }, new Date(x.t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))))
        : h('div', { class: 'empty' }, 'Changes made here will be listed.'))];
  };

  V.companies = async () => {
    const list = await api('/companies');
    const TIER = { mail: ['Mail', 10, 'AED 9'], business: ['Business', 30, 'AED 19'], pro: ['Pro', 100, 'AED 29'] };
    const add = (c) => {
      const f = { name: h('input', { value: c?.name || '' }), slug: h('input', { placeholder: 'acme', value: c?.slug || '' }), domain: h('input', { placeholder: 'acme-trading.ae', value: c?.domains?.[0] || '' }),
        admin: h('input', { placeholder: 'admin@acme-trading.ae' }), tier: h('select', null, Object.entries(TIER).map(([k, t]) => h('option', { value: k }, `${t[0]} · ${t[1]} GB per person · ${t[2]}/user/month`))),
        mb: h('input', { type: 'number', min: 1, value: c?.plan?.mailboxes || 10 }), extra: h('input', { type: 'number', min: 0, value: c?.plan?.extraGb || 0 }),
        desc: h('textarea', { rows: 3, maxlength: 300 }) };
      const sample = (n) => `${n || 'This company'} uses GlobalHostia Workspace for business email, video meetings, team chat and file sharing.`;
      let descTouched = !!c?.description; f.desc.value = c?.description || sample(c?.name);
      f.desc.oninput = () => { descTouched = true; };
      // logo: pick a file; it is uploaded when the company is saved
      let logoFile = null;
      const logoIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml', style: { display: 'none' } });
      const logoBox = h('div', { class: 'logo-box' }, c?.logo ? h('img', { src: c.logo, alt: 'Current logo' }) : h('span', { class: 'dim' }, 'No logo yet'));
      logoIn.onchange = () => { const x = logoIn.files[0]; if (!x) return; if (x.size > 512 * 1024) { toast('Logo must be under 512 KB'); return; }
        logoFile = x; logoBox.replaceChildren(h('img', { src: URL.createObjectURL(x), alt: 'New logo' })); };
      f.tier.value = c?.plan?.tier || 'business';
      if (c) { f.slug.disabled = true; f.domain.disabled = true; }
      else f.name.oninput = () => { f.slug.value = f.name.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40); if (!descTouched) f.desc.value = sample(f.name.value); };
      const total = h('div', { class: 'dim small' }); const upd = () => { total.textContent = `Storage pool: ${(+f.mb.value || 0) * TIER[f.tier.value][1] + (+f.extra.value || 0)} GB`; }; f.mb.oninput = f.extra.oninput = f.tier.onchange = upd; upd();
      const save = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(save, async () => {
        const saved = await api('/companies', { method: 'POST', body: { name: f.name.value, slug: f.slug.value, domain: f.domain.value, description: f.desc.value, ...(c ? {} : { admins: f.admin.value ? [f.admin.value] : [] }), plan: { tier: f.tier.value, mailboxes: f.mb.value, extraGb: f.extra.value } } });
        if (logoFile) await api(`/companies/${encodeURIComponent(saved.slug || f.slug.value)}/logo`, { method: 'POST', raw: logoFile, type: logoFile.type });
        close(); toast(c ? 'Company saved' : 'Company added. Add its first user, then make them admin.'); await loadMe(); render(); }) }, c ? 'Save' : 'Add company');
      modal(c ? `${c.name}: company and plan` : 'New company', h('div', { class: 'form' }, h('label', { class: 'field' }, h('span', null, 'Company name'), f.name),
        h('div', { class: 'field' }, h('span', null, 'Company logo (PNG or JPG works best for link previews; under 512 KB)'), logoBox, h('div', null, h('button', { class: 'btn', type: 'button', onclick: () => logoIn.click() }, c?.logo ? 'Change logo' : 'Upload logo'), logoIn)),
        h('label', { class: 'field' }, h('span', null, 'Description (a sample is filled in; change it or keep it)'), f.desc), h('div', { class: 'row2' }, h('label', { class: 'field' }, h('span', null, 'Short name'), f.slug), h('label', { class: 'field' }, h('span', null, 'Email domain'), f.domain)),
        c ? null : h('label', { class: 'field' }, h('span', null, 'Company admin email (optional)'), f.admin),
        h('label', { class: 'field' }, h('span', null, 'Plan'), f.tier),
        h('div', { class: 'row2' }, h('label', { class: 'field' }, h('span', null, 'Mailboxes (users)'), f.mb), h('label', { class: 'field' }, h('span', null, 'Extra storage GB'), f.extra)), total),
      [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), save]);
    };
    return [h('div', { class: 'head' }, h('h1', null, 'All companies'), h('button', { class: 'btn btn--pri', type: 'button', onclick: () => add() }, icon('plus'), 'New company')),
      h('article', { class: 'panel' }, list.length ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Company'), h('th', { class: 'hide-sm' }, 'Plan'), h('th', null, ''))),
        h('tbody', null, list.map((c) => h('tr', null, h('td', null, h('div', { class: 'who' }, av(c.name, c.slug), h('div', null, h('b', null, c.name), h('small', null, c.domains.join(', '))))),
          h('td', { class: 'hide-sm' }, h('span', { class: 'pill pill--you' }, (TIER[c.plan.tier] || ['Pro'])[0]), ` ${c.plan.mailboxes} users · ${c.plan.storageGb} GB`),
          h('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } }, h('button', { class: 'btn', type: 'button', onclick: () => add(c) }, 'Plan'), ' ', h('button', { class: 'btn', type: 'button', onclick: () => delCompany(c) }, 'Delete'), ' ', h('button', { class: 'btn', type: 'button', onclick: async () => { company = c.slug; $('switch').value = c.slug; await loadMe(); go('overview'); } }, 'Manage')))))) : h('div', { class: 'empty' }, 'No companies yet.'))];
  };

  // ---------- move the company from Google / Microsoft / another host ----------
  V.move = async () => {
    const m = await api('/move');
    const fmt = (n) => Number(n || 0).toLocaleString();
    const state = (st) => st.state === 'running' ? `Copying ${st.total ? `${fmt(st.done)} of ${fmt(st.total)}` : `${fmt(st.done)} so far`}` : st.state === 'queued' ? 'Starting…'
      : st.state === 'done' ? `Done: ${fmt(st.done)} emails` : st.state === 'failed' ? `Stopped: ${st.error || 'error'}` : st.state === 'cancelled' ? 'Stopped' : 'Not started';
    const start = (p) => {
      const sel = h('select', null, m.providers.map((x) => h('option', { value: x.id }, x.name)));
      const help = h('p', { class: 'dim small', style: { margin: 0 } });
      const from = h('input', { type: 'email', value: p.email, autocomplete: 'off' });
      const pass = h('input', { type: 'password', autocomplete: 'off', placeholder: 'App password' });
      const host = h('input', { placeholder: 'imap.old-provider.com' }); const hostF = h('label', { class: 'field' }, h('span', null, 'IMAP server (port 993)'), host);
      const go1 = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(go1, async () => {
        await api('/move/start', { method: 'POST', body: { for: p.email, provider: sel.value, email: from.value, password: pass.value, host: host.value } });
        close(); toast(`Copying mail for ${p.email}`); render(); }) }, 'Check and start');
      const sync = () => { const x = m.providers.find((y) => y.id === sel.value); help.textContent = x.help; hostF.hidden = !x.needsHost; go1.disabled = x.blocked; };
      sel.onchange = sync; sync();
      modal(`Copy mail into ${p.email}`, h('div', { class: 'form' }, h('label', { class: 'field' }, h('span', null, 'Where is their old email?'), sel), help,
        h('label', { class: 'field' }, h('span', null, 'Old email address'), from), h('label', { class: 'field' }, h('span', null, 'Password or app password'), pass), hostF,
        h('p', { class: 'dim small', style: { margin: 0 } }, 'The password is only used for this copy and deleted when it ends. The old mailbox is not changed.')),
      [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), go1]);
    };
    const ask = () => {
      const from = h('select', null, ['Microsoft 365 / Outlook', 'Google Workspace', 'Another provider'].map((x) => h('option', null, x)));
      const note = h('textarea', { rows: 4, placeholder: 'How many mailboxes, a good time to switch, anything we should know.' });
      const go1 = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(go1, async () => { await api('/move/help', { method: 'POST', body: { from: from.value, note: note.value } }); close(); toast('Sent. GlobalHostia will reply by email.'); }) }, 'Send request');
      modal('Ask GlobalHostia to move you', h('div', { class: 'form' }, h('p', { style: { margin: 0 } }, 'We move mail, calendars and contacts for you, free, and keep your old service running until the switch. Microsoft 365 moves are done this way.'),
        h('label', { class: 'field' }, h('span', null, 'Moving from'), from), h('label', { class: 'field' }, h('span', null, 'Notes'), note)), [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), go1]);
    };
    const rows = m.people.map((p) => h('tr', null,
      h('td', null, h('div', { class: 'who' }, av(p.name, p.email), h('div', { style: { minWidth: 0 } }, h('b', null, p.name), h('small', null, p.email)))),
      h('td', null, h('span', { class: `pill ${p.import.state === 'done' ? 'pill--ok' : p.import.state === 'failed' ? 'pill--bad' : ['running', 'queued'].includes(p.import.state) ? 'pill--warn' : ''}` }, state(p.import))),
      h('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } }, ['running', 'queued'].includes(p.import.state)
        ? h('button', { class: 'btn', type: 'button', onclick: async (e) => { await busy(e.currentTarget, async () => { await api('/move/cancel', { method: 'POST', body: { for: p.email } }); render(); }); } }, 'Stop')
        : h('button', { class: 'btn', type: 'button', onclick: () => start(p) }, p.import.state === 'done' ? 'Copy again' : 'Copy mail'))));
    if (m.people.some((p) => ['running', 'queued'].includes(p.import.state))) setTimeout(() => { if (view === 'move') render(); }, 6000);
    return [
      h('div', { class: 'head' }, h('h1', null, 'Move from Google or Microsoft'), h('button', { class: 'btn', type: 'button', onclick: ask }, 'Ask us to do it for you')),
      h('article', { class: 'panel', style: { padding: '14px 16px', lineHeight: 1.7 } },
        h('b', null, 'How the move works'),
        h('ol', { style: { margin: '6px 0 0', paddingLeft: '20px' } },
          h('li', null, 'Add each person in Users and mailboxes (same addresses as today).'),
          h('li', null, 'Copy each person\'s old mail below. Their old mailbox keeps working meanwhile.'),
          h('li', null, 'Each person brings their calendar and contacts in Settings → Bring your calendar and contacts (.ics / .vcf files).'),
          h('li', null, 'When the copies are done, Connect your domain: new mail then arrives in Workspace. Copy once more to pick up the last emails.'))),
      h('article', { class: 'panel' }, rows.length ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Person'), h('th', null, 'Mail copy'), h('th', null, ''))), h('tbody', null, rows))
        : h('div', { class: 'empty' }, 'Add people in Users and mailboxes first.')),
      h('p', { class: 'dim small' }, 'Microsoft 365 / Outlook needs a special sign-in: use "Ask us to do it for you" and we move it, free.')];
  };

  // ---------- plan, users and upgrades ----------
  const TIER_NAME = { mail: 'Mail', business: 'Business', pro: 'Pro' };
  const PITCH = {
    business: { head: 'Bring the whole team together', points: ['Team chat with channels and direct messages', 'Video meetings with a waiting room, screen sharing and the phone app', 'Files and secure sharing links', '30 GB for every person (3x Mail)'] },
    pro: { head: 'Your own branded workspace, with meeting notes written for you', points: ['Meeting recordings with a transcript, summary and action items in everyone\'s inbox', 'Writing and summary assistant in mail and chat', 'Your company name on the workspace, on your own web address', '100 GB for every person'] },
  };
  const money = (cur, n) => `${cur} ${Number(n || 0).toFixed(2)}`;
  const fmtDate = (d) => { const t = Date.parse(d); return Number.isFinite(t) ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : d; };
  const billing = (fresh) => api(fresh ? '/billing?fresh=1' : '/billing');
  function payNow(r, what) {
    modal('Pay to finish', h('div', { class: 'form' },
      h('p', { style: { margin: 0 } }, `${what}: ${money(r.currency, r.amount)} for the rest of this year. Your renewal date stays the same.`),
      h('p', { class: 'dim small', style: { margin: 0 } }, 'The invoice is also in your email. As soon as it is paid the change is applied here, usually within a minute.')),
    [h('button', { class: 'btn', type: 'button', onclick: () => { close(); go('plan'); } }, 'Later'),
     h('a', { class: 'btn btn--pri', href: r.payUrl, target: '_blank', rel: 'noopener', onclick: () => setTimeout(() => { close(); go('plan'); }, 400) }, 'Pay the invoice')]);
  }
  async function buyUsers(reason) {
    let b; try { b = await billing(); } catch (e) { return toast(e.message); }
    if (!b.found) return modal('Add more users', h('p', null, reason || 'Your plan is managed by GlobalHostia. Contact us and we will add users for you.'), [h('button', { class: 'btn btn--pri', type: 'button', onclick: close }, 'OK')]);
    if (b.pending?.length) return go('plan');
    const n = h('input', { type: 'number', min: 1, max: 500, value: 1, style: { width: '90px' } });
    const cost = h('div', { class: 'code' });
    const upd = () => { const k = Math.max(1, Math.min(500, Math.floor(+n.value || 1))); cost.textContent = `${money(b.currency, b.perUser * k * b.prorate)} today for ${b.daysLeft} days, then ${money(b.currency, b.perUser * (b.seats + k))} a year for ${b.seats + k} users`; };
    n.oninput = upd; upd();
    const go1 = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(go1, async () => { const r = await api('/billing/seats', { method: 'POST', body: { add: Math.floor(+n.value || 1) } }); payNow(r, `${Math.floor(+n.value || 1)} more user(s)`); }) }, 'Continue to payment');
    modal('Add more users', h('div', { class: 'form' },
      reason ? h('p', { class: 'dim', style: { margin: 0 } }, reason) : null,
      h('p', { style: { margin: 0 } }, `You have ${b.seats} users on ${TIER_NAME[b.tier] || ''}, ${money(b.currency, b.perUser)} per user a year. New users are charged only for the rest of this year.`),
      h('label', { class: 'field' }, h('span', null, 'How many more users?'), n), cost),
    [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), go1]);
  }
  function upgradeTo(b, p) {
    const diff = Math.max(0, p.perUser - b.perUser) * b.seats * b.prorate;
    const go1 = h('button', { class: 'btn btn--pri', type: 'button', onclick: () => busy(go1, async () => { const r = await api('/billing/upgrade', { method: 'POST', body: { tier: p.tier } }); payNow(r, `Upgrade to ${p.name}`); }) }, `Upgrade for ${money(b.currency, diff)}`);
    modal(`Move everyone to ${p.name}`, h('div', { class: 'form' },
      h('p', { style: { margin: 0 } }, `All ${b.seats} users get ${p.name} as soon as the invoice is paid. Today you pay only the difference for the ${b.daysLeft} days left (${money(b.currency, diff)}); from ${fmtDate(b.renews)} it is ${money(b.currency, p.perUser * b.seats)} a year.`),
      h('ul', { style: { margin: 0, paddingLeft: '18px', lineHeight: 1.7 } }, (PITCH[p.tier]?.points || p.lines).map((x) => h('li', null, x)))),
    [h('button', { class: 'btn', type: 'button', onclick: close }, 'Not now'), go1]);
  }
  V.plan = async () => {
    const [b, o] = await Promise.all([billing(location.hash.includes('paid')), api('/overview')]);
    const head = h('div', { class: 'head' }, h('h1', null, 'Plan and users'));
    if (!b.found) return [head, h('article', { class: 'panel', style: { padding: '16px' } }, h('p', { style: { marginTop: 0 } }, `${TIER_NAME[o.plan.tier] || 'Pro'} plan · ${o.plan.mailboxes} users.`),
      h('p', { class: 'dim', style: { marginBottom: 0 } }, 'Your plan is managed by GlobalHostia. To add users or upgrade, contact us and we will do it for you.'))];
    const pend = (b.pending || []).map((p) => h('article', { class: 'panel', style: { padding: '14px 16px', borderColor: 'var(--violet)' } },
      h('b', null, p.kind === 'seats' ? `Waiting for payment: ${p.seats} users in total` : `Waiting for payment: upgrade to ${TIER_NAME[p.tier]}`),
      h('p', { class: 'dim', style: { margin: '6px 0 10px' } }, `${money(b.currency, p.amount)}. The change is applied as soon as the invoice is paid.`),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, h('a', { class: 'btn btn--pri', href: p.payUrl, target: '_blank', rel: 'noopener' }, 'Pay the invoice'),
        h('button', { class: 'btn', type: 'button', onclick: async (e) => { await busy(e.currentTarget, async () => { await billing(true); render(); }); } }, 'I have paid, check now'))));
    const used = o.mailboxes, pct = Math.min(100, (used / b.seats) * 100);
    const cur = h('article', { class: 'panel', style: { padding: '16px' } },
      h('div', { class: 'dim small' }, 'Current plan'), h('h2', { style: { margin: '4px 0' } }, `Workspace ${TIER_NAME[b.tier]}`),
      h('p', { style: { margin: '0 0 10px' } }, `${used} of ${b.seats} users in use · ${money(b.currency, b.perUser)} per user a year · renews ${fmtDate(b.renews)}`),
      h('div', { class: 'bar' }, h('span', { style: { width: `${pct}%` } })),
      h('div', { style: { marginTop: '12px' } }, h('button', { class: 'btn btn--pri', type: 'button', disabled: !!b.pending?.length, onclick: () => buyUsers() }, icon('plus'), 'Add more users')));
    const ups = b.plans.filter((p) => ['mail', 'business', 'pro'].indexOf(p.tier) > ['mail', 'business', 'pro'].indexOf(b.tier) && p.perUser);
    const cards = ups.map((p) => h('article', { class: 'panel', style: { padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px' } },
      h('span', { class: 'pill pill--you', style: { alignSelf: 'flex-start' } }, p.tier === 'pro' ? 'Most complete' : 'Popular upgrade'),
      h('h2', { style: { margin: 0 } }, p.name), h('b', null, PITCH[p.tier]?.head || ''),
      h('ul', { style: { margin: 0, paddingLeft: '18px', lineHeight: 1.7 } }, (PITCH[p.tier]?.points || p.lines).map((x) => h('li', null, x))),
      h('div', { class: 'dim small' }, `${money(b.currency, p.perUser)} per user a year · today only ${money(b.currency, Math.max(0, p.perUser - b.perUser) * b.seats * b.prorate)} for your ${b.seats} users`),
      h('button', { class: 'btn btn--pri', type: 'button', disabled: !!b.pending?.length, onclick: () => upgradeTo(b, p) }, `Upgrade everyone to ${TIER_NAME[p.tier]}`)));
    return [head, ...pend, cur, cards.length ? h('h2', { style: { margin: '18px 0 8px' } }, 'Do more with your workspace') : null, cards.length ? h('section', { class: 'grid2' }, cards) : h('p', { class: 'dim' }, 'You are on our most complete plan.'),
      h('p', { class: 'dim small' }, 'To move to a lower plan or fewer users, contact GlobalHostia before your renewal date.')];
  };

  function delCompany(c) {
    const typed = h('input', { autocomplete: 'off', placeholder: c.slug });
    const go1 = h('button', { class: 'btn btn--pri', type: 'button', style: { background: '#b42347', borderColor: '#b42347' }, onclick: () => busy(go1, async () => {
      const r = await api(`/companies/${encodeURIComponent(c.slug)}/delete`, { method: 'POST', body: { confirm: typed.value.trim() } });
      close(); toast(r.notes?.length ? `Deleted, with notes: ${r.notes.join('; ')}` : `${c.name} deleted`); if (company === c.slug) { company = ''; $('switch').value = ''; } await loadMe(); render(); }) }, 'Delete for good');
    modal(`Delete ${c.name}?`, h('div', { class: 'form' },
      h('p', { style: { margin: 0 } }, `This removes every mailbox on ${c.domains.join(', ')} with its mail, files and sign-in, the domain on the mail server, and the company settings. It cannot be undone.`),
      h('p', { class: 'dim small', style: { margin: 0 } }, 'Billing is separate: cancel the order in WHMCS too.'),
      h('label', { class: 'field' }, h('span', null, `Type ${c.slug} to confirm`), typed)),
    [h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), go1]);
  }

  // ---------- routing ----------
  async function render(extra) {
    document.querySelectorAll('.side a').forEach((a) => a.classList.toggle('on', a.dataset.tab === view));
    const box = $('view');
    if (view !== 'companies' && !me?.company) { view = 'companies'; return render(); }
    box.replaceChildren(h('div', { class: 'skel' }), h('div', { class: 'skel' }));
    try { box.replaceChildren(...(await V[view](extra))); }
    catch (e) { if (e.message !== 'signin') box.replaceChildren(h('div', { class: 'panel empty' }, e.message)); }
  }
  function go(v, extra) { view = v; history.replaceState(null, '', `#${v}`); render(extra); }
  document.querySelectorAll('.side a').forEach((a) => (a.onclick = (e) => { e.preventDefault(); go(a.dataset.tab); }));
  $('theme').onclick = () => { const r = document.documentElement, t = r.dataset.theme === 'dark' ? 'light' : 'dark'; r.dataset.theme = t; try { localStorage.setItem('gh-theme', t); } catch {} };

  async function loadMe() {
    me = await api('/me');
    $('tabCompanies').hidden = !me.super;
    if (me.company) {
      $('brandName').replaceChildren(document.createTextNode(`${me.company.name} `), h('span', { class: 'dim' }, 'Workspace'));
      if (me.company.logo) { $('brandLogo').src = me.company.logo; $('brandMark').classList.add('has-logo'); }
      if (/^#[0-9a-f]{6}$/i.test(me.company.color || '')) document.documentElement.style.setProperty('--violet', me.company.color);
    }
  }
  (async () => {
    try { await loadMe(); } catch (e) { if (e.message !== 'signin') $('view').replaceChildren(h('div', { class: 'panel empty' }, e.message)); return; }
    if (me.super) {
      const cs = await api('/companies').catch(() => []);
      $('switchWrap').hidden = !cs.length;
      $('switch').replaceChildren(h('option', { value: '' }, me.company ? `${me.company.name} (yours)` : 'Choose…'), ...cs.map((c) => h('option', { value: c.slug }, c.name)));
      $('switch').onchange = async () => { company = $('switch').value; await loadMe(); go(me.company ? 'overview' : 'companies'); };
    }
    const start = location.hash.slice(1);
    go(V[start] ? start : (me.company ? 'overview' : 'companies'));
    // typing or following #section while already on /admin switches to it (replaceState in go() fires no hashchange)
    addEventListener('hashchange', () => { const k = location.hash.slice(1).split('?')[0]; if (V[k] && k !== view) go(k); });
  })();
})();
