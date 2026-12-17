import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHmac } from 'node:crypto';

const dir = mkdtempSync(`${tmpdir()}/wa-`); process.env.DATA_DIR = dir;
const WA = await import('../whatsapp.js');
const secret = 'a'.repeat(32);
mkdirSync(`${dir}/wa/acme`, { recursive: true });
writeFileSync(`${dir}/wa/acme/config.json`, JSON.stringify({ phoneId: '1234567', token: 't', appSecret: secret, verify: 'v1' }));
const body = (o) => Buffer.from(JSON.stringify(o));
const sign = (b) => 'sha256=' + createHmac('sha256', secret).update(b).digest('hex');

test('whatsapp: webhook verify, signed messages only, conversation stored once', async () => {
  assert.equal(await WA.verifyHook('acme', { 'hub.mode': 'subscribe', 'hub.verify_token': 'v1', 'hub.challenge': 'xyz' }), 'xyz');
  assert.equal(await WA.verifyHook('acme', { 'hub.mode': 'subscribe', 'hub.verify_token': 'bad', 'hub.challenge': 'xyz' }), null);
  const b = body({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '1234567' }, contacts: [{ wa_id: '971501234567', profile: { name: 'Sara' } }],
    messages: [{ id: 'wamid.1', from: '971501234567', timestamp: '1700000000', type: 'text', text: { body: 'Hello' } }] } }] }] });
  await assert.rejects(WA.receive('acme', b, 'sha256=bad'));
  const ch = await WA.receive('acme', b, sign(b));
  assert.equal(ch.length, 1); assert.equal(ch[0].name, 'Sara');
  assert.equal((await WA.receive('acme', b, sign(b))).length, 0);   // Meta resending the same message: stored once
  const list = await WA.list('acme', { filter: 'open' });
  assert.equal(list.length, 1); assert.equal(list[0].unread, 1); assert.equal(list[0].last, 'Hello'); assert.equal(list[0].open, false);   // its timestamp is old: outside 24 h
  const c = await WA.get('acme', '971501234567'); assert.equal(c.msgs.length, 1);
  await WA.update('acme', '971501234567', { status: 'done', assigned: 'a@acme.com', note: 'called back' }, 'b@acme.com');
  assert.equal((await WA.list('acme', { filter: 'done' })).length, 1);
  await assert.rejects(WA.send('acme', '971501234567', { text: 'hi' }, 'b@acme.com'), /24 hours/);   // outside the window: templates only
});
