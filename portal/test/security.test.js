import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unusual } from '../admin.js';

test('security: new country and failed-sign-in bursts are flagged', () => {
  const ae = { code: 'AE', name: 'United Arab Emirates' }, ru = { code: 'RU', name: 'Russia' };
  const ok = [{ email: 'a@x.com', time: 1, ip: '1.1.1.1', country: ae }, { email: 'a@x.com', time: 2, ip: '1.1.1.2', country: ae }, { email: 'a@x.com', time: 3, ip: '9.9.9.9', country: ru }];
  const fails = [0, 1, 2, 3, 4].map((i) => ({ email: 'b@x.com', time: 10_000 + i * 60_000 }));
  const out = unusual(ok, fails);
  assert.ok(out.some((a) => a.kind === 'country' && a.email === 'a@x.com' && a.country === 'Russia' && a.usual === 'AE'));
  assert.ok(out.some((a) => a.kind === 'failures' && a.email === 'b@x.com'));
  assert.equal(unusual([{ email: 'c@x.com', time: 1, ip: '', country: ae }], []).length, 0);   // a first sign-in is not unusual
});
