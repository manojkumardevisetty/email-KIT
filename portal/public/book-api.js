// Developer guide: fill in the reader's own link (?u=link-name) and add Copy buttons to every code block.
(() => {
  const u = (new URLSearchParams(location.search).get('u') || '').toLowerCase();
  if (/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(u)) {
    const walk = document.createTreeWalker(document.querySelector('.doc'), NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) if (n.nodeValue.includes('your-name')) n.nodeValue = n.nodeValue.replaceAll('your-name', u);
    const b = document.getElementById('mine'); if (b) { b.hidden = false; b.querySelector('a').href = `/book/${u}`; b.querySelector('a').textContent = `${location.host}/book/${u}`; }
  }
  for (const pre of document.querySelectorAll('pre')) {
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'cp'; btn.textContent = 'Copy';
    btn.onclick = async () => { try { await navigator.clipboard.writeText(pre.innerText.replace(/\nCopy$/, '')); btn.textContent = 'Copied'; setTimeout(() => (btn.textContent = 'Copy'), 1500); } catch { const r = document.createRange(); r.selectNodeContents(pre.querySelector('code')); getSelection().removeAllRanges(); getSelection().addRange(r); } };
    pre.appendChild(btn);
  }
})();
