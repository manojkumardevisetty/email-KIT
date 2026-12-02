import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
process.env.MOBILE_DIR = mkdtempSync(`${tmpdir()}/m-`);
process.env.PORTAL_SESSION_SECRET = 'x'.repeat(40);
const M = await import('../mobile.js');
const user = { id: 'adam', email: 'adam@demo.globalhostia.com', name: 'Adam Rahman' };
const verifier = randomBytes(40).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
let refreshed = 0, revoked = 0;
const oidc = async () => ({ refresh: async (r) => { refreshed++; if (r === 'dead') throw new Error('invalid_grant'); return { access_token: `at-${refreshed}`, refresh_token: 'rt2', expires_at: Math.floor(Date.now() / 1000) + 300 }; }, revoke: async () => { revoked++; } });

test('redirect and challenge checks', () => {
  assert.ok(M.redirectAllowed('globalhostia-workspace://auth'));
  assert.ok(!M.redirectAllowed('https://evil.example/cb'));
  assert.ok(M.challengeOk(challenge)); assert.ok(!M.challengeOk('short'));
});
test('code needs the right PKCE verifier and works once', async () => {
  const code = await M.begin({ refresh_token: 'rt1' }, user, { challenge, device: 'iPhone' });
  assert.equal(M.exchange(code, 'wrong-verifier-'.repeat(4)), null);
  const code2 = await M.begin({ refresh_token: 'rt1' }, user, { challenge, device: 'iPhone' });
  const r = M.exchange(code2, verifier);
  assert.match(r.token, /^ghm_/); assert.equal(r.user.email, user.email);
  assert.equal(M.exchange(code2, verifier), null);
  const s = await M.session(r.token, oidc);
  assert.equal(s.user.email, user.email); assert.match(s.tokens.access_token, /^at-/);
  const before = refreshed; await M.session(r.token, oidc); assert.equal(refreshed, before, 'access token cached');
  assert.equal(await M.session(r.token.slice(0, -3) + 'abc', oidc), null, 'wrong secret');
  const devs = await M.devicesOf(user.email); assert.ok(devs.length >= 1 && devs.every((d) => d.device === 'iPhone'));
  assert.ok(await M.signOut(r.token, oidc)); assert.ok(revoked >= 1);
  assert.equal(await M.session(r.token, oidc), null, 'signed out');
});
test('ended sign-in drops the device', async () => {
  const code = await M.begin({ refresh_token: 'dead' }, user, { challenge, device: 'Pixel' });
  const r = M.exchange(code, verifier);
  assert.equal(await M.session(r.token, oidc), null);
  assert.ok(!(await M.devicesOf(user.email)).some((d) => d.device === 'Pixel'));
});
