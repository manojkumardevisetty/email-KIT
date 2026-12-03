// Small rich-text box for email signatures (bold, italic, link, clear). Used in Settings and in company admin.
window.GHSig = function GHSig(html, opts = {}) {
  const mk = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt) e.textContent = txt; return e; };
  const wrap = mk('div', 'sigbox');
  const bar = mk('div', 'sigbar');
  const ed = mk('div', 'sigedit'); ed.contentEditable = 'true'; ed.setAttribute('role', 'textbox'); ed.setAttribute('aria-multiline', 'true');
  ed.setAttribute('aria-label', opts.label || 'Signature'); ed.dataset.ph = opts.placeholder || 'Your name\nJob title · Company\n+971 …';
  ed.innerHTML = html || '';
  const sync = () => ed.classList.toggle('empty', !ed.textContent.trim() && !ed.querySelector('img,br+br'));
  const b = (label, title, fn) => { const x = mk('button', 'sigbtn', label); x.type = 'button'; x.title = title; x.setAttribute('aria-label', title); x.onmousedown = (e) => e.preventDefault(); x.onclick = () => { ed.focus(); fn(); sync(); }; return x; };
  bar.append(
    b('B', 'Bold', () => document.execCommand('bold')), b('I', 'Italic', () => document.execCommand('italic')), b('U', 'Underline', () => document.execCommand('underline')),
    b('Link', 'Add a link', () => {
      const sel = window.getSelection(); const range = sel.rangeCount && ed.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
      bar.querySelector('.siglink')?.remove();
      const inp = mk('input', 'siglink'); inp.placeholder = 'https://your-site.com  (Enter to add)'; inp.setAttribute('aria-label', 'Link address'); bar.append(inp); inp.focus();
      inp.onkeydown = (e) => {
        if (e.key === 'Escape') { inp.remove(); return; }
        if (e.key !== 'Enter') return; e.preventDefault();
        let href = inp.value.trim(); inp.remove(); if (!href) return;
        if (!/^(https?:|mailto:)/i.test(href)) href = (href.includes('@') && !href.includes('/') ? 'mailto:' : 'https://') + href;
        ed.focus(); const a = mk('a', null, range && !range.collapsed ? String(range) : href.replace(/^mailto:/, '')); a.href = href;
        if (range) { range.deleteContents(); range.insertNode(a); } else ed.append(' ', a);
        sync();
      };
    }),
    b('Clear', 'Clear formatting', () => { document.execCommand('removeFormat'); document.execCommand('unlink'); }));
  ed.addEventListener('input', sync); sync();
  wrap.append(bar, ed);
  return { el: wrap, html: () => ed.innerHTML.trim(), set: (h) => { ed.innerHTML = h || ''; sync(); } };
};
