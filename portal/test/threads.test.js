// Conversations: emails of one thread become one row with the right counts and people
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupThreads } from '../work.js';

test('groups a thread into one row: newest email, count, unread count, people oldest first, all ids', () => {
  const list = [
    { id: 5, thread: 'a', from: { name: 'Aravind', email: 'a@x.com' }, unread: true, date: 5 },
    { id: 4, thread: 'a', from: { name: 'Me', email: 'me@x.com' }, unread: false, date: 4 },
    { id: 3, thread: 'b', from: { name: 'Resystem', email: 'r@x.com' }, unread: false, date: 3 },
    { id: 2, thread: 'a', from: { name: 'Manoj D', email: 'm@x.com' }, unread: true, date: 2 },
    { id: 1, thread: '', from: { name: 'Solo', email: 's@x.com' }, unread: false, date: 1 },
  ];
  const g = groupThreads(list, 'me@x.com');
  assert.equal(g.length, 3);
  assert.deepEqual([g[0].id, g[0].count, g[0].unreadCount, g[0].unread], [5, 3, 2, true]);
  assert.deepEqual(g[0].people, ['Manoj D', 'me', 'Aravind']);
  assert.deepEqual(g[0].ids, [5, 4, 2]);
  assert.deepEqual([g[1].count, g[2].count, g[2].ids], [1, 1, [1]]);
});

test('people are ordered by their first email: Bob, me, Bob gives "Bob, me"', () => {
  const list = [
    { id: 3, thread: 't', from: { name: 'Bob', email: 'b@x.com' }, unread: false, date: 3 },
    { id: 2, thread: 't', from: { name: 'Me', email: 'me@x.com' }, unread: false, date: 2 },
    { id: 1, thread: 't', from: { name: 'Bob', email: 'b@x.com' }, unread: false, date: 1 },
  ];
  assert.deepEqual(groupThreads(list, 'me@x.com')[0].people, ['Bob', 'me']);
});
