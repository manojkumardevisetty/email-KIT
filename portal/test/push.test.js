import { test } from 'node:test';
import assert from 'node:assert/strict';
const { diff } = await import('../push.js');
const prefs = { mail: true, chat: true, preview: true };
const mail = (ids, unread = ids) => ({ connected: true, unread: unread.length, messages: ids.map((id) => ({ id, unread: unread.includes(id), from: `S${id}`, subject: `Subj ${id}` })) });
test('first run only records what is there', () => {
  const r = diff({}, { mail: mail([5, 4]), rooms: [{ token: 'abcd', unread: 2, name: 'Team', type: 'group', last: { who: 'Omar', text: 'hi', at: 100 } }] }, prefs);
  assert.equal(r.notes.length, 0); assert.equal(r.next.mail, 5); assert.equal(r.next.chat.abcd, 100);
});
test('new unread mail and chat notify once', () => {
  const seen = { mail: 5, chat: { abcd: 100 } };
  const data = { mail: mail([7, 6, 5], [7]), rooms: [{ token: 'abcd', unread: 1, name: 'Team', type: 'group', last: { who: 'Omar', text: 'venue?', at: 200 } }] };
  const r = diff(seen, data, prefs);
  assert.deepEqual(r.notes.map((n) => n.kind), ['mail', 'chat']);
  assert.equal(r.notes[0].title, 'S7'); assert.equal(r.notes[1].body, 'Omar: venue?');
  assert.equal(diff(r.next, data, prefs).notes.length, 0, 'no repeats');
});
test('preview off hides content; prefs off silences', () => {
  const seen = { mail: 1, chat: {} };
  const r = diff(seen, { mail: mail([2]), rooms: [] }, { ...prefs, preview: false });
  assert.equal(r.notes[0].title, 'New email'); assert.doesNotMatch(r.notes[0].body, /Subj/);
  assert.equal(diff(seen, { mail: mail([2]), rooms: [] }, { ...prefs, mail: false }).notes.length, 0);
});
