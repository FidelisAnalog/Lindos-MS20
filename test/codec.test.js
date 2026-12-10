'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const load = require('./load');

// The Codec is loaded on its own here: it must not need any other layer.
const { MS20Codec: C, MS20Tables: T } = load(['codec']);
const hexBytes = (s) => s.trim().split(/\s+/).map((h) => parseInt(h, 16));

test('the codec loads without any other layer', () => {
  assert.equal(typeof globalThis.MS20Device, 'undefined');
  assert.equal(typeof globalThis.MS20Sim, 'undefined');
});

test('the lower three layers never mention the page', () => {
  for (const file of load.filesFor(['codec', 'transport', 'sim', 'device'])) {
    const code = fs.readFileSync(path.join(load.SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!/\b(document|window|HTMLElement|querySelector)\b/.test(code), file + ' refers to the page');
  }
});

test('the codec has no timers and no I/O', () => {
  for (const file of load.filesFor(['codec'])) {
    const code = fs.readFileSync(path.join(load.SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!/\b(setTimeout|setInterval|Date\.now|navigator|fetch|Promise)\b/.test(code), file + ' is not pure');
  }
});

test('command encoding', () => {
  const cases = [
    [C.commands.setFrequencyCode(100), '46 43 64 0D'],
    [C.commands.setLevelCode(200), '4C 43 C8 0D'],
    [C.commands.setLeftLevelCode(180), '4C 4C B4 0D'],
    [C.commands.setFunction(1, 1), '46 4E 31 31 0D'],
    [C.commands.setRangeCode(100), '52 4E 64 0D'],
    [C.commands.setInputChannel('left'), '49 43 31 0D'],
    [C.commands.startStream(), '44 38 0D'],
    [C.commands.setInputChannel('right'), '49 43 32 0D'],
    [C.commands.setInputChannel('both'), '49 43 30 0D'],
    [C.commands.keepAlive(), '52 54 0D'],
    [C.commands.identify(), '49 44 3F 0D'],
    [C.commands.relativeOff(), '52 4C 30 0D'],
    [C.commands.singleFrame(2), '44 32 0D'],
    [C.commands.clearSegments(), '53 47 30 0D'],
    [C.commands.addSegment('u'), '53 47 75 0D'],
    [C.commands.runSequence(0, 'digit'), '53 51 30 0D'],
    [C.commands.runSequence(0, 'raw'), '53 51 00 0D'],
    [C.commands.readSweep(1, 'digit'), '53 3F 31 0D'],
    [C.commands.raw('FC', [0x64], true), '46 43 64 0D']
  ];
  for (const [cmd, expected] of cases) assert.equal(C.hex(cmd.bytes), expected, cmd.name);
});

test('a raw argument of 13 is refused, and the option digit is required', () => {
  assert.throws(() => C.commands.setFrequencyCode(13), /13/);
  assert.throws(() => C.commands.setLevelCode(13), /13/);
  assert.throws(() => C.commands.setRangeCode(13), /13/);
  assert.throws(() => C.commands.toneBurst(13), /13/);
  assert.throws(() => C.commands.setFunction(1), /option/);
  assert.throws(() => C.commands.setLevelCode(256));
});

test('queries and single frames are marked as stopping the stream; settings are not', () => {
  for (const c of [C.commands.queryLevel(), C.commands.queryFrequency(), C.commands.queryRange(), C.commands.queryReference(),
    C.commands.identify(), C.commands.singleFrame(0), C.commands.readSequenceResults()]) assert.equal(c.stopsStream, true, c.name);
  for (const c of [C.commands.setFrequencyCode(100), C.commands.keepAlive(), C.commands.setFunction(1, 1), C.commands.setRangeCode(90),
    C.commands.startStream()]) assert.equal(c.stopsStream, false, c.name);
});

test('reply parsing', () => {
  assert.equal(C.parseLevelReply(hexBytes('2D 30 36 2E 30 36 0D')), -6.06);
  assert.equal(C.parseFrequencyReply(hexBytes('30 31 30 30 31 2E 30 0D')), 1001.0);
  assert.equal(C.parseRangeReply(hexBytes('5A 0D')), 90);
  assert.equal(C.parseReferenceReply(hexBytes('64 00 0D')), 0);
  const id = C.parseIdentity(hexBytes('30 31 35 32 20 4D 53 32 30 20 56 31 2E 34 0D'));
  assert.equal(id.text, '0152 MS20 V1.4');
  assert.equal(id.serial, '0152'); assert.equal(id.model, 'MS20'); assert.equal(id.version, 'V1.4'); assert.equal(id.isMS20, true);
  assert.equal(C.parseIdentity(hexBytes('30 30 30 31 20 4D 33 2E 30 0D')).isMS20, false);
  assert.equal(C.parseLevelReply(hexBytes('0D')), null);
});

test('frame decoding: the sample frames in the protocol reference', () => {
  let f = C.decodeFrame(hexBytes('FC 5D F0 5D F7 03 E9 01'));
  assert.equal(f.type, 0); assert.ok(Math.abs(f.left - -6.0625) < 1e-9); assert.ok(Math.abs(f.right - -6.035) < 0.001);
  assert.equal(f.measuredHz, 1001); assert.equal(f.functionNumber, 1); assert.equal(f.relative, false);
  f = C.decodeFrame(hexBytes('FD 54 0D 5D F6 64 B4 C8'));
  assert.equal(f.type, 1); assert.equal(f.frequencyCode, 100); assert.equal(f.leftLevelCode, 180); assert.equal(f.rightLevelCode, 200);
  f = C.decodeFrame(hexBytes('FE 64 00 64 00 5D F5 64'));
  assert.equal(f.type, 2); assert.ok(Math.abs(f.referenceDb - -6.043) < 0.001); assert.equal(f.rangeCode, 100);
  f = C.decodeFrame(hexBytes('FF 54 0F 5D F7 02 65 1B'));
  assert.equal(f.type, 3); assert.equal(f.inputChannel, 'both'); assert.equal(f.phaseByte, 101); assert.equal(f.phaseDegrees, 2);
  assert.equal(f.countdown, 27); assert.equal(f.normalising, false);
  f = C.decodeFrame(hexBytes('FC 63 FE 64 00 0C 4E 81'));
  assert.equal(f.measuredHz, 3150); assert.equal(f.relative, true); assert.equal(f.functionNumber, 1);
  f = C.decodeFrame(hexBytes('FC 5D F0 5D F7 03 E9 25'));
  assert.equal(f.functionNumber, 5); assert.equal(f.optionBits, 4);
  assert.equal(C.decodeFrame(hexBytes('FF 00 00 00 00 0A 64 1B')).normalising, true);
  assert.equal(C.decodeFrame(hexBytes('FF 00 00 00 00 0A 64 1B')).inputChannel, 'both');
});

test('receiver: frames split across chunks, found by position', () => {
  const rx = new C.Receiver();
  const stream = hexBytes('FC 5D F0 5D F7 03 E9 01 FD 5D F3 5D F9 64 C8 C8 FE 5D F3 5D FA 64 00 5A FF 5D EF 5D F4 02 64 1C FC 5D F0 5D F7 03 E9 01');
  let frames = [];
  for (let i = 0; i < stream.length; i += 3) for (const ev of rx.push(stream.slice(i, i + 3))) { assert.equal(ev.kind, 'frame'); frames.push(ev.frame); }
  assert.deepEqual(frames.map((f) => f.type), [0, 1, 2, 3, 0]);
});

test('receiver: data bytes equal to sync values do not break lock', () => {
  const rx = new C.Receiver();
  // right reading high byte FF and FD, as in Crosstalk with nothing connected
  const stream = hexBytes('FC 2E 3F FF FC 0E A3 03 FD 2E 3F FF FD 64 C8 C8 FE 2E 40 FF FE 64 00 28 FF 2E 3F FD FF 00 64 7F FC 2E 3F FF FC 0E A3 03');
  const types = rx.push(stream).map((ev) => ev.frame.type);
  assert.deepEqual(types, [0, 1, 2, 3, 0]);
});

test('receiver: a reply after the stream, and stray bytes before it', () => {
  const rx = new C.Receiver();
  const bytes = hexBytes('30 31 FC 5D F0 5D F7 03 E9 01 FD 5D F3 5D F9 64 C8 C8 2D 30 36 2E 30 36 0D');
  const events = rx.push(bytes);
  assert.deepEqual(events.map((e) => e.kind), ['bytes', 'frame', 'frame', 'bytes']);
  assert.equal(C.parseLevelReply(events[3].bytes), -6.06);
});

test('receiver: a single frame on trust, and a binary reply that contains a sync value', () => {
  const rx = new C.Receiver();
  assert.deepEqual(rx.push(hexBytes('FE 5D F3 5D FA 64 00 5A')), []);           // not confirmed by a following frame: held
  rx.expectFrames(true);
  let events = rx.push([]);
  assert.equal(events.length, 1); assert.equal(events[0].frame.type, 2);
  rx.expectFrames(false);
  rx.expectRaw(2);
  events = rx.push(hexBytes('5D FD 0D'));
  assert.deepEqual(events, [{ kind: 'raw', bytes: [0x5D, 0xFD, 0x0D] }]);
  assert.ok(Math.abs(C.parseReferenceReply(events[0].bytes) - -6.012) < 0.001);
});

test('tables: level, range, frequency', () => {
  assert.equal(T.levelCodeToDbu(200), 0); assert.equal(T.levelCodeToDbu(180), -10); assert.equal(T.levelCodeToDbu(201), 0.5);
  assert.equal(T.dbuToLevelCode(0), 200); assert.equal(T.dbuToLevelCode(-10), 180); assert.equal(T.dbuToLevelCode(+5), 210);
  assert.equal(T.dbuToLevelCode(-200), 20); assert.equal(T.dbuToLevelCode(+40), 236);
  assert.equal(T.rangeCodeToDb(90), -10);
  assert.equal(T.nearestFrequencyCode(1000), 100); assert.equal(T.nearestFrequencyCode(10000), 140);
  assert.equal(T.nearestFrequencyCode(3150), 120); assert.equal(T.nearestFrequencyCode(20), 32); assert.equal(T.nearestFrequencyCode(99999), 164);
  assert.equal(T.stepFrequencyCode(100, +1, 'third'), 104); assert.equal(T.stepFrequencyCode(100, -1, 'third'), 96);
  assert.equal(T.stepFrequencyCode(100, +1, 'twelfth'), 101); assert.equal(T.stepFrequencyCode(101, +1, 'third'), 104);
  assert.equal(T.stepFrequencyCode(164, +1, 'third'), 164); assert.equal(T.stepFrequencyCode(4, -1, 'twelfth'), 4);
  assert.ok(!T.sineCodes.includes(13), 'code 13 is never offered');
  assert.equal(T.describeFrequencyCode(100).hz, 1001); assert.equal(T.describeFrequencyCode(200).kind, 'square');
  assert.equal(T.describeFrequencyCode(0).kind, 'mute'); assert.equal(T.formatHz(10000), '10 kHz'); assert.equal(T.formatHz(1001), '1.001 kHz');
});

test('mode byte', () => {
  assert.deepEqual(T.decodeModeByte(0x84), { functionNumber: 4, optionBits: 0, relative: true });
  assert.deepEqual(T.decodeModeByte(0x1D), { functionNumber: 5, optionBits: 3, relative: false });
  assert.deepEqual(T.decodeModeByte(0x11), { functionNumber: 1, optionBits: 2, relative: false });
});

test('distortion percentage', () => {
  assert.ok(Math.abs(C.dbToPercent(-40) - 1) < 1e-9);
  assert.ok(Math.abs(C.dbToPercent(-68.54) - 0.0374) < 0.0005);
});
