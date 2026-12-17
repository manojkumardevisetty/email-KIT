import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../countdown.js';

const now = Date.UTC(2026, 11, 17, 10, 16);
const ev = (o = {}) => ({ uid: 'u1', title: 'Design review', start: now + 14 * 60e3, end: now + 44 * 60e3, organizer: 'harish@resystem.org', attendees: ['manoj@resystem.org', 'gauthami@resystem.org'], meet: '', ...o });
const dev = (push = {}) => ({ id: 'd1', user: { email: 'manoj@resystem.org', id: 'manoj' }, push: { token: 'ExpoPushToken[abcdefghijkl]', plat: 'android', remind: 15, tz: 'Asia/Dubai', seen: {}, ...push } });
const brand = { name: 'reSYSTEM', color: '#4f46e5' };
const sender = () => { const out = []; const send = async (m) => { out.push(...m); return m.map(() => ({ status: 'ok' })); }; return { out, send }; };

test('props: faces without me, company logo and colour', () => {
  const p = C.props(ev(), 'manoj@resystem.org', brand, { tz: 'Asia/Dubai' });
  assert.deepEqual(p.people.map((x) => x.i), ['H', 'G']);
  assert.equal(p.logo, 'R'); assert.equal(p.brand, '#4f46e5'); assert.equal(p.at, '2:30 PM'); assert.equal(p.state, 'soon');
});

test('android: starts when the reminder is due, not before', async () => {
  const s = sender();
  const early = await C.step(dev({ remind: 10 }), [ev()], brand, { send: s.send, now });
  assert.equal(early.key, undefined); assert.equal(s.out.length, 0);
  const cd = await C.step(dev(), [ev()], brand, { send: s.send, now });
  assert.equal(cd.key, `u1@${ev().start}`); assert.equal(s.out[0].data.kind, 'countdown'); assert.equal(s.out[0].title, undefined);
});

test('cancelled: rings once, ends the card and does not start again', async () => {
  const s = sender();
  const cd = await C.step(dev(), [ev()], brand, { send: s.send, now });
  const gone = await C.step(dev({ seen: { cd } }), [], brand, { send: s.send, now: now + 60e3 });
  const last = s.out.at(-1);
  assert.match(last.title, /^Cancelled/); assert.equal(JSON.parse(last.data.cd).fin, true); assert.equal(gone.key, undefined);
  const again = await C.step(dev({ seen: { cd: gone } }), [], brand, { send: s.send, now: now + 2 * 60e3 });
  assert.equal(again.key, undefined);
});

test('moved inside the reminder: same card, new time, amber', async () => {
  const s = sender();
  const cd = await C.step(dev(), [ev()], brand, { send: s.send, now });
  const moved = await C.step(dev({ seen: { cd } }), [ev({ start: now + 12 * 60e3 })], brand, { send: s.send, now: now + 60e3 });
  assert.equal(moved.p.state, 'moved'); assert.match(s.out.at(-1).title, /^Moved/); assert.equal(moved.key, cd.key);
});

test('moved far away: card ends, comes back when the new reminder is due', async () => {
  const s = sender();
  const cd = await C.step(dev(), [ev()], brand, { send: s.send, now });
  const later = ev({ start: now + 3 * 3600e3 });
  const out = await C.step(dev({ seen: { cd } }), [later], brand, { send: s.send, now: now + 60e3 });
  assert.equal(out.key, undefined); assert.equal(JSON.parse(s.out.at(-1).data.cd).fin, true);
});

test('iPhone without a push-to-start token: left to the app', async () => {
  const s = sender();
  const cd = await C.step(dev({ plat: 'ios' }), [ev()], brand, { send: s.send, now });
  assert.equal(cd.key, undefined); assert.equal(s.out.length, 0);
});

test('iPhone start body uses expo-widgets attributes', () => {
  const p = C.props(ev(), 'manoj@resystem.org', brand);
  const b = C.iosStart(p, ev());
  assert.equal(b.aps.event, 'start'); assert.equal(b.aps['attributes-type'], 'LiveActivityAttributes');
  assert.equal(b.aps['content-state'].name, 'MeetingActivity'); assert.equal(JSON.parse(b.aps['content-state'].props).title, 'Design review');
});

test('tap link: universal app link for online meetings, calendar otherwise', () => {
  assert.match(C.link(ev({ meet: 'https://meet.globalhostia.com/prj-drdx-w4x' })), /^https:\/\/app\.[^/]+\/meet\/prj-drdx-w4x$/);
  assert.match(C.link(ev({ meet: 'https://workspace.resystem.org/meet/abc-defg-hij?x=1' })), /\/meet\/abc-defg-hij$/);
  assert.equal(C.link(ev()), 'globalhostia-workspace://calendar');
  assert.match(C.iosStart(C.props(ev({ meet: 'https://meet.globalhostia.com/abc-defg-hij' }), 'x@y', null), ev({ meet: 'https://meet.globalhostia.com/abc-defg-hij' })).aps.attributes.url, /\/meet\/abc-defg-hij$/);
});
