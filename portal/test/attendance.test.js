import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
process.env.DATA_DIR = await mkdtemp(`${tmpdir()}/att-`);
const A = await import('../attendance.js');
const t0 = Date.UTC(2026, 11, 17, 10, 0);

test('summarise: one row per person, rejoins add up', () => {
  const s = A.summarise([
    { name: 'Manoj', email: 'Manoj@resystem.org', host: true, first: t0, last: t0 + 30 * 60e3 },
    { name: 'Harish', email: 'harish@resystem.org', first: t0 + 5 * 60e3, last: t0 + 15 * 60e3 },
    { name: 'Harish', email: 'harish@resystem.org', first: t0 + 20 * 60e3, last: t0 + 30 * 60e3 },
    { name: 'Guest Ali', email: '', first: t0 + 2 * 60e3, last: t0 + 3 * 60e3 },
  ]);
  assert.deepEqual(s.map((p) => [p.name, p.minutes, p.joins, p.host]), [['Manoj', 30, 1, true], ['Guest Ali', 1, 1, false], ['Harish', 20, 2, false]]);
});

test('save + find: only people in it or hosting see it', async () => {
  await A.save({ room: 'abc-defg-hij', start: t0, end: t0 + 30 * 60e3, hosts: ['manoj@resystem.org'], people: [{ name: 'Harish', email: 'harish@resystem.org', first: t0, last: t0 + 60e3 }] });
  assert.ok(await A.find('abc-defg-hij', t0 + 60e3, 'manoj@resystem.org'));
  assert.ok(await A.find('abc-defg-hij', t0, 'harish@resystem.org'));
  assert.equal(await A.find('abc-defg-hij', t0, 'someone@else.com'), null);
  assert.equal(await A.find('abc-defg-hij', t0 + 5 * 3600e3, 'manoj@resystem.org'), null);
});

test('email: times in the host time zone, escaped names', () => {
  const m = A.email({ room: 'abc-defg-hij', start: t0, end: t0 + 30 * 60e3, hosts: [], people: [{ name: '<b>x</b>', email: '', host: false, first: t0, last: t0 + 60e3, minutes: 1, joins: 1 }] }, { tz: 'Asia/Dubai', company: 'reSYSTEM' });
  assert.match(m.text, /14:00 to 14:30/); assert.doesNotMatch(m.html, /<b>x<\/b>/); assert.match(m.subject, /^Attendance: meeting abc-defg-hij/);
});
