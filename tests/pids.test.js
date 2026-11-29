import test from 'node:test';
import assert from 'node:assert/strict';
import { POLL, parseReply, parseDtcs, ODOMETER } from '../src/pids.js';

const val = (key, text) => POLL.find((p) => p.key === key).parse(parseReply(text));

test('parses coolant', () => {
  assert.deepEqual(parseReply('41 05 7B'), [0x7b]);
  assert.equal(val('coolantF', '41 05 7B'), 181.4);
});
test('parses rpm', () => assert.equal(val('rpm', '41 0C 0B B8'), 750));
test('parses voltage', () => assert.equal(val('volts', '41 42 37 B4'), 14.26));
test('parses trims', () => assert.equal(val('stft1', '41 06 8A'), 7.8));
test('parse returns null on non-data replies', () => {
  for (const t of ['NO DATA', '?', 'STOPPED', '', 'CAN ERROR', 'UNABLE TO CONNECT', 'ZZ 12']) assert.equal(parseReply(t), null);
});
test('short data parses to null, not NaN', () => {
  assert.equal(POLL.find((p) => p.key === 'rpm').parse([0x0b]), null);
});
test('parses DTCs', () => {
  assert.deepEqual(parseDtcs('43 01 71 00 00 00 00'), ['P0171']);
  assert.deepEqual(parseDtcs('43 00 00 00 00 00 00'), []);
  assert.equal(parseDtcs('NO DATA'), null);
});
test('parses odometer in miles', () => assert.equal(ODOMETER.parse(parseReply('41 A6 00 08 B7 B0')), 35500));
