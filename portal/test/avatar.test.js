import test from 'node:test'; import assert from 'node:assert';
import { _t, avatar } from '../avatar.js';
test('private and reserved addresses are refused', () => {
  for (const ip of ['10.1.2.3', '127.0.0.1', '192.168.1.1', '172.20.0.5', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1', '0.0.0.0']) assert.ok(_t.isPrivate(ip), ip);
  for (const ip of ['8.8.8.8', '51.222.156.43', '2606:4700::1111']) assert.ok(!_t.isPrivate(ip), ip);
});
test('company domain from a mail subdomain', () => {
  assert.equal(_t.baseDomain('mail.example.com'), 'example.com'); assert.equal(_t.baseDomain('example.co.uk'), 'example.co.uk'); assert.equal(_t.baseDomain('globalhostia.com'), 'globalhostia.com');
});
test('bad addresses give no picture', async () => { assert.equal(await avatar('not-an-email'), null); assert.equal(await avatar('a@b'), null); assert.equal(await avatar('x@127.0.0.1'), null); });
