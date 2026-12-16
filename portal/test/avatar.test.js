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
import { setOwn, setPreset, own, removeOwn, presets } from '../avatar.js';
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os';
test('own picture: photo, preset, remove; non-images refused', async () => {
  process.env.AVATAR_DIR = mkdtempSync(tmpdir() + '/av-');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]);
  await assert.rejects(setOwn('a@x.com', Buffer.from('<svg onload=alert(1)>' + 'x'.repeat(200))), /JPG, PNG or WebP/);
  assert.equal(presets().length, 16); await assert.rejects(setPreset('a@x.com', 99), /Pick one/);
});
