import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.BASE_DOMAIN = 'globalhostia.com'; process.env.MAIL_HOST = 'mx.globalhostia.com';
const D = await import('../dnssetup.js');
test('provider from name servers', () => {
  assert.equal(D.providerOf(['ns51.domaincontrol.com.', 'ns52.domaincontrol.com'])?.id, 'godaddy');
  assert.equal(D.providerOf(['ada.ns.cloudflare.com'])?.id, 'cloudflare');
  assert.equal(D.providerOf(['dns1.registrar-servers.com'])?.id, 'namecheap');
  assert.equal(D.providerOf(['ns-1.awsdns-01.org'])?.id, 'route53');
  assert.equal(D.providerOf(['ns1.unknown-dns.example']), null);
  assert.match(D.PROVIDERS[0].url('acme.ae'), /dcc\.godaddy\.com\/control\/portfolio\/acme\.ae/);
});
test('current email provider from MX', () => {
  assert.equal(D.mailerOf([{ exchange: 'aspmx.l.google.com', priority: 1 }]).name, 'Google Workspace (Gmail)');
  assert.equal(D.mailerOf([{ exchange: 'acme-ae.mail.protection.outlook.com', priority: 0 }]).name, 'Microsoft 365 (Outlook)');
  assert.equal(D.mailerOf([{ exchange: 'mailstore1.secureserver.net', priority: 0 }]).name, 'GoDaddy email');
  assert.equal(D.mailerOf([{ exchange: 'mx.globalhostia.com.', priority: 10 }]).id, 'us');
  assert.equal(D.mailerOf([{ exchange: 'mx.globalhostia.com', priority: 10 }, { exchange: 'aspmx.l.google.com', priority: 1 }]).id, 'mixed');
  assert.equal(D.mailerOf([]).id, 'none');
});
test('records use @ and relative hosts, MX marked for the switch-over', () => {
  const r = D.recordsFor('acme.ae', [{ name: 'gh2026._domainkey.acme.ae', value: 'v=DKIM1; k=rsa; p=ABC' }]);
  const by = (k) => r.find((x) => x.key === k);
  assert.deepEqual([by('mx').host, by('mx').value, by('mx').priority, by('mx').switch], ['@', 'mx.globalhostia.com', 10, true]);
  assert.equal(by('spf').value, 'v=spf1 a:mx.globalhostia.com mx ~all');
  assert.equal(by('dkim').host, 'gh2026._domainkey'); assert.equal(by('dmarc').host, '_dmarc');
  assert.equal(r.find((x) => x.key === 'autodiscover').host, 'autodiscover');
});
test('plan and instructions mention the old provider and every record', () => {
  const c = { domain: 'acme.ae', provider: { name: 'GoDaddy', url: 'https://x', steps: ['Open DNS'] }, mailer: { id: 'other', name: 'GoDaddy email' }, ready: false, live: false,
    records: D.recordsFor('acme.ae', [{ name: 's._domainkey.acme.ae', value: 'p=1' }]) };
  const p = D.plan(c); assert.match(p[2].d, /Delete the MX records of GoDaddy email/); assert.match(p[3].d, /Do not cancel GoDaddy email/);
  const t = D.instructions(c, 'Acme'); assert.match(t, /managed at: GoDaddy/); assert.match(t, /MX\s+Host: @\s+Value: mx\.globalhostia\.com\s+Priority: 10/); assert.match(t, /s\._domainkey/);
});
