// Safe HTML for outgoing email written in the composer: keeps simple formatting (bold, italic, lists, links, quotes)
// and drops everything else (scripts, styles, event handlers, images from the web, unknown tags and attributes).
const KEEP = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'p', 'br', 'div', 'span', 'ul', 'ol', 'li', 'a', 'blockquote', 'h1', 'h2', 'h3', 'pre', 'code', 'hr']);
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'head', 'title', 'svg', 'math', 'textarea', 'select', 'button']);
const VOID = new Set(['br', 'hr']);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const decode = (s) => String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const safeHref = (h) => { const v = decode(h).trim().replace(/[\u0000-\u001f\s]+/g, ''); return /^(https?:\/\/|mailto:)/i.test(v) ? v : null; };

export function sanitize(html, max = 500_000) {
  const src = String(html || '').slice(0, max).replace(/<!--[\s\S]*?(-->|$)/g, '');
  let out = ''; const open = []; let skip = null;
  const re = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|</g;
  for (const m of src.matchAll(re)) {
    const [all, name, attrs, text] = m;
    if (skip) { if (name && all.startsWith('</') && name.toLowerCase() === skip) skip = null; continue; }
    if (text != null) { out += esc(decode(text)); continue; }
    if (!name) { out += '&lt;'; continue; }
    const t = name.toLowerCase(), closing = all.startsWith('</');
    if (DROP_WITH_CONTENT.has(t)) { if (!closing && !/\/\s*$/.test(attrs || '')) skip = t; continue; }
    if (!KEEP.has(t)) continue;
    if (closing) { const i = open.lastIndexOf(t); if (i >= 0) { while (open.length > i) out += `</${open.pop()}>`; } continue; }
    if (VOID.has(t)) { out += `<${t}>`; continue; }
    let a = '';
    if (t === 'a') { const h = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs || ''); const href = h && safeHref(h[2] ?? h[3] ?? h[4] ?? '');
      if (href) a = ` href="${esc(href)}" target="_blank" rel="noopener noreferrer"`; }
    out += `<${t}${a}>`; open.push(t);
  }
  while (open.length) out += `</${open.pop()}>`;
  return out;
}

/** Plain-text version of sanitized HTML (for the text/plain part). */
export function toText(html) {
  return decode(String(html || '')
    .replace(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, h, t) => { const txt = t.replace(/<[^>]+>/g, ''); const link = decode(h).replace(/^mailto:/, ''); return txt.trim() && txt.trim() !== link ? `${txt} (${link})` : txt || link; })
    .replace(/<ol>([\s\S]*?)<\/ol>/gi, (_, inner) => { let n = 0; return '<ol>' + inner.replace(/<li>/gi, () => `\n${++n}. `) + '</ol>'; })
    .replace(/<li>/gi, '\n• ').replace(/<br>/gi, '\n').replace(/<\/(p|div|h[1-3]|blockquote|pre|ul|ol)>/gi, '\n').replace(/<hr>/gi, '\n———\n')
    .replace(/<[^>]+>/g, '')).replace(/ /g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
