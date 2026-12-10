'use strict';
/*
 * The Codec against the two logs from the real unit. The expected values are the table in the scaffold handoff.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const load = require('./load');
const { MS20Codec: C, MS20LogPlayer: L } = load(['codec', 'sim']);

const RUN1 = path.join(load.ROOT, 'logs', 'ms20-test-log-20261210-130946.txt');
const RUN2 = path.join(load.ROOT, 'logs', 'ms20-test-log-20261210-150834.txt');

// Feeds every received chunk of a log through the Receiver, in order, with no help from the Device.
// Frames are grouped under the STEP marker they followed.
function decodeLog(file) {
  const log = L.parseLog(fs.readFileSync(file, 'utf8'));
  const rx = new C.Receiver();
  const frames = [], steps = new Map(), other = [];
  let step = null, orderBreaks = 0, previous = null, runs = 0;
  for (const ev of log.events) {
    if (ev.kind === 'mark') {
      const m = /^STEP (\d+):/.exec(ev.text);
      if (m) { step = +m[1]; steps.set(step, []); } else if (/^PHASE/.test(ev.text)) step = null;
      continue;
    }
    if (ev.kind !== 'rx') continue;
    for (const out of rx.push(ev.bytes)) {
      if (out.kind !== 'frame') { other.push(...out.bytes); continue; }
      const f = out.frame;
      // A run is an unbroken stretch of stream. A new one starts after a command stopped the stream.
      if (out.startsRun) { runs++; previous = null; }
      if (previous !== null && f.type !== ((previous + 1) & 3)) orderBreaks++;
      previous = f.type;
      frames.push(f);
      if (step !== null) steps.get(step).push(f);
    }
  }
  return { log, frames, steps, other, orderBreaks, runs };
}

const median = (values) => { const s = values.slice().sort((a, b) => a - b); return s[s.length >> 1]; };
const mostCommon = (values) => {
  const count = new Map(); let best = null;
  for (const v of values) { count.set(v, (count.get(v) || 0) + 1); if (best === null || count.get(v) > count.get(best)) best = v; }
  return best;
};

// The frames in the last third of a step, after settling.
function settled(frames) {
  const tail = frames.slice(Math.floor(frames.length * 2 / 3));
  const of = (type) => tail.filter((f) => f.type === type);
  return {
    left: median(tail.map((f) => f.left)),
    right: median(tail.map((f) => f.right)),
    hz: mostCommon(of(0).map((f) => f.measuredHz)),
    mode: mostCommon(of(0).map((f) => f.modeByte)),
    generator: mostCommon(of(1).map((f) => C.hex([f.frequencyCode, f.leftLevelCode, f.rightLevelCode]))),
    range: mostCommon(of(2).map((f) => f.rangeCode))
  };
}

test('second run: about 16,900 frames, always in the order 0, 1, 2, 3', () => {
  const d = decodeLog(RUN2);
  assert.ok(Math.abs(d.frames.length - 16922) <= 20, 'frames: ' + d.frames.length);
  assert.equal(d.orderBreaks, 0);
  // Five minutes of stream in a handful of unbroken runs: lock is only lost where a command stopped the stream.
  assert.ok(d.runs <= 12, 'runs: ' + d.runs);
});

test('first run: about 7,100 frames, with right-reading high bytes of F5 and above', () => {
  const d = decodeLog(RUN1);
  assert.ok(Math.abs(d.frames.length - 7094) <= 20, 'frames: ' + d.frames.length);
  assert.equal(d.orderBreaks, 0);
  assert.ok(d.runs <= 12, 'runs: ' + d.runs);
  const high = d.frames.filter((f) => f.bytes[3] >= 0xF5).length;
  assert.ok(high > 0, 'the log should contain right-reading high bytes of F5 and above');
  assert.ok(d.frames.some((f) => f.bytes[3] >= 0xFC), 'and some that equal a sync value');
});

test('what is not a frame in the logs is replies', () => {
  for (const file of [RUN1, RUN2]) {
    const d = decodeLog(file);
    const text = C.printable(d.other);
    assert.ok(/0152 MS20 V1\.4/.test(text));
    assert.ok(d.other.length < 400, 'non-frame bytes: ' + d.other.length);
  }
  assert.ok(C.findIdentity(decodeLog(RUN2).other).isMS20);
});

test('second run: decoded values at the marked steps', () => {
  const d = decodeLog(RUN2);
  const expected = [
    // step, left, right (null = not valid), Hz, generator bytes, range, mode byte
    [1, -6.07, -6.04, 1001, '64 C8 C8', 90, 0x01],
    [3, -15.95, -15.96, 1001, '64 B4 B4', 90, 0x01],
    [13, -15.95, -6.04, 1001, '64 B4 C8', 90, 0x01],
    [29, -6.07, -6.04, 10081, '8C C8 C8', 90, 0x01],
    [37, -5.93, -5.96, 1001, '64 C8 C8', 100, 0x11],
    [40, -76.90, null, 1001, '00 00 00', 40, 0x02],
    [61, -5.93, -5.96, 1001, '64 C8 C8', 100, 0x15],
    [75, -9.99, -9.93, 3150, '78 B4 B4', 90, 0x81]
  ];
  for (const [step, left, right, hz, generator, range, mode] of expected) {
    const got = settled(d.steps.get(step));
    const where = 'step ' + step;
    assert.ok(Math.abs(got.left - left) <= 0.1, where + ' left ' + got.left);
    if (right !== null) assert.ok(Math.abs(got.right - right) <= 0.1, where + ' right ' + got.right);
    assert.equal(got.hz, hz, where + ' Hz');
    assert.equal(got.generator, generator, where + ' generator');
    assert.equal(got.range, range, where + ' range');
    assert.equal(got.mode, mode, where + ' mode byte');
  }
});

test('the log parser reads the header, the markers and both directions', () => {
  const log = L.parseLog(fs.readFileSync(RUN2, 'utf8'));
  assert.ok(log.header[0].startsWith('MS20 serial test log'));
  assert.ok(log.events.some((e) => e.kind === 'tx' && C.hex(e.bytes) === '44 38 0D'));
  assert.equal(log.events.filter((e) => e.kind === 'mark' && /^STEP \d+:/.test(e.text)).length, 100);
  assert.ok(log.duration > 200);
});
