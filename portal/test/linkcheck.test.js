import test from 'node:test';
import assert from 'node:assert/strict';
import { verdict, markLinks, site } from '../linkcheck.js';
test('site', () => { assert.equal(site('www.bank.co.uk'), 'bank.co.uk'); assert.equal(site('a.b.emiratesnbd.com'), 'emiratesnbd.com'); assert.equal(site('x.gov.ae'), 'x.gov.ae'); });
test('verdict', () => {
  assert.match(verdict('https://evil.example.net/login', 'www.emiratesnbd.com'), /says emiratesnbd.com but goes to example.net/);
  assert.equal(verdict('https://online.emiratesnbd.com/x', 'emiratesnbd.com'), '');
  assert.equal(verdict('https://click.mail.com/track', 'Read more'), '');
  assert.match(verdict('http://192.168.1.4/pay', 'Pay now'), /bare IP/);
  assert.match(verdict('https://xn--pple-43d.com', 'apple'), /look-alike/);
  assert.equal(verdict('https://cdn.x.com/a.pdf', 'invoice.pdf'), '');
});
test('markLinks', () => {
  const r = markLinks('<p><a href="https://evil.net/x">https://paypal.com/login</a> and <a href="https://paypal.com">paypal.com</a></p>');
  assert.equal(r.count, 1); assert.match(r.html, /Careful/); assert.match(r.html, /goes to evil.net/);
});
