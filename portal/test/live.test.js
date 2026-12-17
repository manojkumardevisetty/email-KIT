import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import * as Live from '../live.js';

test('live: pushes mail state, then a change to every connection of that person', async () => {
  let unread = 2;
  const W = { boxes: async () => ({ connected: true, boxes: [{ id: 1, role: 'inbox', unread }] }),
    messages: async () => ({ messages: [{ id: 9, from: { name: 'A' }, subject: 'Hi', unread: true, date: 1 }] }), rooms: async () => [] };
  const server = http.createServer((_q, r) => r.end('x')); await new Promise((ok) => server.listen(0, ok));
  Live.start({ server, W, auth: async (req) => (req.headers.authorization === 'Bearer ok' ? { email: 'a@b.c', tok: async () => 't' } : null) });
  const url = `ws://127.0.0.1:${server.address().port}/api/live`;
  const bad = new WebSocket(url, { headers: { authorization: 'Bearer no' } });
  await new Promise((ok) => bad.on('error', ok));
  const got = [];
  const ws = new WebSocket(url, { headers: { authorization: 'Bearer ok' } });
  ws.on('message', (d) => got.push(JSON.parse(String(d))));
  await new Promise((ok) => setTimeout(ok, 400));
  assert.ok(got.some((m) => m.t === 'mail' && m.unread === 2));
  unread = 1; Live.changed('a@b.c', 'mail', W);
  await new Promise((ok) => setTimeout(ok, 1200));
  assert.ok(got.some((m) => m.t === 'changed'));
  assert.ok(got.some((m) => m.t === 'mail' && m.unread === 1));
  assert.equal(Live.stats().conns, 1);
  ws.close(); server.close(); setTimeout(() => process.exit(0), 50);
});
