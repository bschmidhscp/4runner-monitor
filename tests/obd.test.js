import test from 'node:test';
import assert from 'node:assert/strict';
import { createLinkFromChars } from '../src/obd.js';

// Fake BLE pair: each write answers with the canned reply, split into chunks across notifications.
function fakeChars(replies) {
  const listeners = [], written = [];
  const notify = { addEventListener: (_, f) => listeners.push(f) };
  const emit = (str) => listeners.forEach((f) => f({ target: { value: new DataView(new TextEncoder().encode(str).buffer) } }));
  const write = { writeValueWithoutResponse: async (buf) => {
    const cmd = new TextDecoder().decode(buf).trim(); written.push(cmd);
    if (cmd in replies) setTimeout(() => replies[cmd].forEach(emit), 1);
  } };
  return { write, notify, written };
}

test('send resolves when > arrives split across notifications', async () => {
  const c = fakeChars({ '0105': ['41 05 ', '7B\r\r', '>'] });
  assert.equal(await createLinkFromChars(c.write, c.notify).send('0105'), '41 05 7B');
});
test('send times out to NO DATA', async () => {
  const c = fakeChars({});
  assert.equal(await createLinkFromChars(c.write, c.notify, { timeoutMs: 50 }).send('0105'), 'NO DATA');
});
test('state-changing commands are refused', async () => {
  const c = fakeChars({});
  const link = createLinkFromChars(c.write, c.notify);
  for (const cmd of ['04', '0400', '14', '2E1234']) await assert.rejects(() => link.send(cmd));
  assert.deepEqual(c.written, []);
});
test('request switches header only when it changes', async () => {
  const c = fakeChars({ ATSH7E1: ['OK\r>'], '2182': ['NO DATA\r>'], '0105': ['41 05 7B\r>'], ATSH7E0: ['OK\r>'] });
  const link = createLinkFromChars(c.write, c.notify);
  await link.request('7E1', '2182'); await link.request('7E1', '2182'); await link.request('7E0', '0105');
  assert.deepEqual(c.written, ['ATSH7E1', '2182', '2182', 'ATSH7E0', '0105']);
});
