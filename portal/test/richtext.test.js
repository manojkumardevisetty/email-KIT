import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitize, toText } from '../richtext.js';

test('keeps simple formatting', () => {
  assert.equal(sanitize('<b>Hi</b> <i>there</i><ul><li>one</li></ul>'), '<b>Hi</b> <i>there</i><ul><li>one</li></ul>');
});
test('drops scripts, handlers, styles and bad links', () => {
  const out = sanitize('<p onclick="x()" style="color:red">ok</p><script>alert(1)</script><a href="javascript:alert(1)">bad</a><img src=x onerror=y><style>p{}</style>');
  assert.equal(out, '<p>ok</p><a>bad</a>');
});
test('safe links get target and rel', () => {
  assert.equal(sanitize('<a href="https://globalhostia.com?a=1&amp;b=2">site</a>'), '<a href="https://globalhostia.com?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">site</a>');
  assert.match(sanitize('<a href="mailto:a@b.com">mail</a>'), /href="mailto:a@b.com"/);
  assert.equal(sanitize('<a href=" jav&#x61;script:x">x</a>'), '<a>x</a>');
});
test('closes open tags and escapes text', () => {
  assert.equal(sanitize('<b>bold <i>both'), '<b>bold <i>both</i></b>');
  assert.equal(sanitize('1 < 2 & 3 > 2'), '1 &lt; 2 &amp; 3 &gt; 2');
});
test('plain text version', () => {
  assert.equal(toText(sanitize('<div>Hello<br>see <a href="https://x.com">our site</a></div><ul><li>a</li><li>b</li></ul>')), 'Hello\nsee our site (https://x.com)\n\n• a\n• b');
});
test('numbered lists keep numbers in plain text', () => {
  assert.equal(toText(sanitize('<ol><li>first</li><li>second</li></ol>')), '1. first\n2. second');
});
