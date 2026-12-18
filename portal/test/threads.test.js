// Conversations, grouped the way Gmail does: reply chain or same subject with the same person; your Sent replies counted
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupThreads } from '../work.js';

const M = (id, subject, from, to, date, extra = {}) => ({ id, subject, from: { name: from.split('@')[0], email: from }, to: [{ name: to, email: to }], date, unread: false, thread: '', ...extra });

test('same subject and same person, plus your replies in Sent: one row, like Gmail ("me, devops 5")', () => {
  const me = 'devops@resystem.org', them = 'manoj@gmail.com';
  const inbox = [M(41, 'Re: Test', them, me, 8, { unread: true }), M(40, 'Test', them, me, 4), M(39, 'Test', them, me, 1)];
  const sent = [M(90, 'Re: Test', me, them, 6), M(91, 'Re: Test', me, them, 3)];
  const g = groupThreads(inbox, me, sent);
  assert.equal(g.length, 1);
  assert.deepEqual([g[0].id, g[0].count, g[0].unreadCount], [41, 5, 1]);
  assert.deepEqual(g[0].people, ['manoj', 'me']);
  assert.deepEqual(g[0].ids.sort(), [39, 40, 41]);   // actions only touch this folder's emails
});

test('reply chain by thread id groups even with a changed subject; different subjects stay apart', () => {
  const me = 'me@x.com';
  const list = [M(3, 'Re: invoice (updated)', 'b@x.com', me, 3, { thread: 'T1' }), M(2, 'Hello', 'c@x.com', me, 2), M(1, 'Invoice', 'b@x.com', me, 1, { thread: 'T1' })];
  const g = groupThreads(list, me);
  assert.equal(g.length, 2);
  assert.deepEqual([g[0].id, g[0].count, g[1].count], [3, 2, 1]);
});

test('people are ordered by their first email: Bob, me, Bob gives "Bob, me"', () => {
  const me = 'me@x.com';
  const list = [M(3, 'Hi', 'bob@x.com', me, 3), M(1, 'Hi', 'bob@x.com', me, 1)];
  assert.deepEqual(groupThreads(list, me, [M(2, 'Re: Hi', me, 'bob@x.com', 2)])[0].people, ['bob', 'me']);
});

test('same subject and person more than 2 weeks apart stays separate (monthly invoices)', () => {
  const me = 'me@x.com', day = 864e5;
  const list = [M(3, 'Invoice', 'sup@x.com', me, 60 * day), M(2, 'Invoice', 'sup@x.com', me, 30 * day), M(1, 'Re: Invoice', 'sup@x.com', me, 25 * day)];
  const g = groupThreads(list, me);
  assert.deepEqual(g.map((x) => x.count), [1, 2]);
});
