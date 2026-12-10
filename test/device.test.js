'use strict';
/*
 * The Device layer against the simulated unit, and against a log being played back.
 * The simulated unit records every command line it receives in `sent`, which is what most of these check.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const load = require('./load');
const { MS20Device, MS20Sim, MS20LogPlayer, MS20Sequences, MS20Codec: C } = load(['codec', 'transport', 'sim', 'device']);
const { Device, TIMING } = MS20Device;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const raw = (text, byte) => text + String.fromCharCode(byte);

async function connected(options) {
  const sim = new MS20Sim.SimUnit(Object.assign({ sequenceTimeScale: 0.01 }, options));
  const device = new Device();
  await device.connect(sim);
  await device.waitFor((s) => s.stream.frames > 8 && s.generator.frequencyCode !== null && s.measurement.rangeCode !== null);
  return { sim, device };
}
// Commands the unit received after a point in time, as text.
const since = (sim, mark) => sim.sent.slice(mark);

test('connect: identifies, reads the settings with D0 to D3, forces nothing, then starts the stream', async () => {
  const { sim, device } = await connected();
  try {
    assert.deepEqual(sim.sent, ['ID?', 'D0', 'D1', 'D2', 'D3', 'RT', 'D8']);
    const s = device.state;
    assert.equal(s.connection, 'connected');
    assert.equal(s.identity.model, 'MS20');
    assert.equal(s.generator.frequencyCode, 100);
    assert.equal(s.generator.leftDbu, 0);
    assert.equal(s.measurement.functionName, 'Level');
    assert.equal(s.measurement.inputChannel, 'both');
    assert.equal(s.measurement.autorange, null, 'autorange is not in the frames, so it is not known on connect');
    assert.equal(s.generator.intent.known, true);
    assert.ok(Math.abs(s.readings.left - -6.05) < 0.2);
    assert.equal(s.readings.signalValid, true);
    assert.equal(s.readings.frequencyHz, 1001);
  } finally { await device.disconnect(); }
});

test('connect: a unit that is already streaming is stopped with D0 before ID?', async () => {
  const { sim, device } = await connected({ streamingAtOpen: true });
  try { assert.deepEqual(sim.sent.slice(0, 3), ['D0', 'ID?', 'D0']); } finally { await device.disconnect(); }
});

test('connect: something that is not an MS20 is refused, and so is silence', async () => {
  const other = new MS20Sim.SimUnit({ identity: '0001 M3.0' });
  const device = new Device();
  await assert.rejects(device.connect(other), /not an MS20/);
  assert.equal(device.state.connection, 'disconnected');
  assert.match(device.state.error, /not an MS20/);

  const silent = new MS20Sim.SimUnit();
  silent._command = function () {};
  await assert.rejects(new Device().connect(silent), /No reply to ID\?/);
});

test('disconnect sends D0 and leaves the settings alone', async () => {
  const { sim, device } = await connected();
  const mark = sim.sent.length;
  await device.disconnect();
  assert.deepEqual(since(sim, mark), ['D0']);
  assert.equal(device.state.connection, 'disconnected');
});

test('a query stops the stream and the Device starts it again', async () => {
  const { sim, device } = await connected();
  try {
    const mark = sim.sent.length;
    const reply = await device.sendRaw({ text: 'L?' });
    assert.match(reply.text, /^-0[56]\.\d\d\.$/);
    await sleep(150);
    assert.deepEqual(since(sim, mark), ['L?', 'D8']);
    const frames = device.state.stream.frames;
    await sleep(200);
    assert.ok(device.state.stream.frames > frames + 5, 'frames are arriving again');
    assert.equal(device.state.stream.restarts, 0, 'the watchdog was not needed');
  } finally { await device.disconnect(); }
});

test('watchdog: a stream that stops by itself is restarted and reported', async () => {
  const { sim, device } = await connected();
  try {
    sim.u.streaming = false;
    await device.waitFor((s) => s.stream.restarts === 1, 3000);
    await device.waitFor((s) => s.stream.running, 2000);
    assert.equal(sim.sent[sim.sent.length - 1], 'D8');
    assert.ok(device.state.stream.lastRestartAt > 0);
  } finally { await device.disconnect(); }
});

test('fixed range after autorange: RN is sent twice and the frames confirm it', async () => {
  const { sim, device } = await connected();
  try {
    await device.setAutorange();
    assert.equal(device.state.measurement.autorange, true);
    let mark = sim.sent.length;
    await device.setRangeCode(100);
    assert.deepEqual(since(sim, mark), [raw('RN', 100), raw('RN', 100)]);
    assert.equal(device.state.measurement.rangeCode, 100);
    assert.equal(device.state.measurement.autorange, false);
    // With a fixed range already set, once is enough.
    mark = sim.sent.length;
    await device.stepRange(+1);
    assert.deepEqual(since(sim, mark), [raw('RN', 110)]);
    assert.equal(device.state.measurement.rangeCode, 110);
    await device.stepRange(+1);
    assert.equal(device.state.measurement.rangeCode, 110, '110 is the highest range');
  } finally { await device.disconnect(); }
});

test('range: if the unit lands on the wrong range, RN is sent again', async () => {
  const { sim, device } = await connected();
  try {
    await device.setRangeCode(100);            // autorange not known: sent twice
    sim.u.autorange = true;                    // the unit goes back to autorange behind the Device's back
    const mark = sim.sent.length;
    await device.setRangeCode(80);             // Device believes the range is fixed and sends once; the unit gives 90
    assert.deepEqual(since(sim, mark), [raw('RN', 80), raw('RN', 80)]);
    assert.equal(device.state.measurement.rangeCode, 80);
  } finally { await device.disconnect(); }
});

test('readings are marked as settling for a few frames after the range changes', async () => {
  const { device } = await connected();
  try {
    let sawSettling = false;
    const off = device.on('state', (s) => { if (s.readings.settling) sawSettling = true; });
    await device.setRangeCode(100);
    await sleep(100);
    off();
    assert.ok(sawSettling);
    await device.waitFor((s) => !s.readings.settling, 1000);
  } finally { await device.disconnect(); }
});

test('the option digit is always sent with FN', async () => {
  const { sim, device } = await connected();
  try {
    const mark = sim.sent.length;
    await device.setFunction(5);
    await device.setFunction(5, 2);
    await device.setFunction(1);
    await device.setFunction(5);               // the option last sent from here for PPM
    assert.deepEqual(since(sim, mark), ['FN51', 'FN52', 'FN11', 'FN52']);
    await device.waitFor((s) => s.measurement.modeByte === 0x15);
    assert.equal(device.state.measurement.option, 2);
    await device.setFunction(1, 1);
    await device.waitFor((s) => s.measurement.functionNumber === 1);
    assert.equal(device.state.measurement.option, 1, 'options 0 and 1 look the same in the frames; the Device remembers what it sent');
  } finally { await device.disconnect(); }
});

test('generator state after Noise: taken from the frames, intent kept, and put back on request', async () => {
  const { sim, device } = await connected();
  try {
    await device.setLevelDbu(-10);
    await device.waitFor((s) => s.generator.leftLevelCode === 180);
    await device.setFunction(2);
    await device.waitFor((s) => s.measurement.functionNumber === 2 && s.generator.muted === true);
    const g = device.state.generator;
    assert.equal(g.frequencyCode, 0); assert.equal(g.leftLevelCode, 0);
    assert.equal(g.intent.levelCode, 180, 'the level asked for is remembered while the frames show 0');
    assert.equal(g.intent.frequencyCode, 100);
    assert.equal(g.matchesIntent, false);
    assert.match(g.reason, /Noise/);
    assert.equal(device.state.readings.rightValid, false, 'the right reading is not a result in Noise');
    assert.equal(device.state.readings.signalValid, false);

    const mark = sim.sent.length;
    await device.restoreGenerator();
    assert.deepEqual(since(sim, mark), [raw('LC', 180), raw('FC', 100)]);
    await device.waitFor((s) => s.generator.matchesIntent && s.generator.leftLevelCode === 180);
  } finally { await device.disconnect(); }
});

test('generator state after a tone burst: the tone stays off until the frequency is set again', async () => {
  const { sim, device } = await connected();
  try {
    await device.toneBurst(100);
    await device.waitFor((s) => s.generator.toneOff === true);
    const g = device.state.generator;
    assert.equal(g.leftLevelCode, 200, 'the level bytes stay; only the frequency byte is 0');
    assert.equal(g.matchesIntent, false);
    assert.match(g.reason, /tone burst/);
    assert.equal(device.state.stream.restarts, 0, 'the pause in the stream during the burst did not trip the watchdog');
    await device.restoreGenerator();
    await device.waitFor((s) => s.generator.toneOff === false && s.generator.matchesIntent);
    assert.equal(sim.sent[sim.sent.length - 1], raw('FC', 100));
  } finally { await device.disconnect(); }
});

test('mute remembers the level and the channels; changes made while muted are applied on unmute', async () => {
  const { sim, device } = await connected();
  try {
    await device.setChannelOn('right', false);
    await device.waitFor((s) => s.generator.rightOn === false && s.generator.leftOn === true);
    let mark = sim.sent.length;
    await device.setMuted(true);
    assert.deepEqual(since(sim, mark), [raw('LC', 0)]);
    await device.waitFor((s) => s.generator.muted === true && s.generator.matchesIntent);
    mark = sim.sent.length;
    await device.setLevelDbu(-20);
    await device.setFrequencyHz(10000);
    assert.deepEqual(since(sim, mark), [], 'nothing is sent while muted');
    await device.setMuted(false);
    assert.deepEqual(since(sim, mark), [raw('LC', 160), raw('FC', 140), raw('LR', 0)]);
    await device.waitFor((s) => s.generator.leftLevelCode === 160 && s.generator.rightLevelCode === 0 && s.generator.frequencyCode === 140 && s.generator.matchesIntent);
    // One channel on: the level goes to that channel only.
    mark = sim.sent.length;
    await device.stepLevel(+1);
    assert.deepEqual(since(sim, mark), [raw('LL', 162)]);
  } finally { await device.disconnect(); }
});

test('frequency: typed values go to the nearest code, steps move by thirds and twelfths, 13 is never sent', async () => {
  const { sim, device } = await connected();
  try {
    const mark = sim.sent.length;
    await device.setFrequencyHz(3000);
    await device.stepFrequency(+1, 'third');
    await device.stepFrequency(-1, 'twelfth');
    assert.deepEqual(since(sim, mark), [raw('FC', 119), raw('FC', 120), raw('FC', 119)]);
    await assert.rejects(device.setFrequencyCode(13));
    await assert.rejects(device.setFrequencyCode(0));
    for (let i = 0; i < 60; i++) await device.stepFrequency(-1, 'third');
    assert.ok(!sim.sent.includes(raw('FC', 13)));
    assert.equal(sim.sent[sim.sent.length - 1], raw('FC', 4));
  } finally { await device.disconnect(); }
});

test('normalise, relative, input channel, distortion percentage', async () => {
  const { device } = await connected();
  try {
    await device.normalise();
    await device.waitFor((s) => s.measurement.relative === true && Math.abs(s.readings.left) < 0.2);
    assert.ok(Math.abs(device.state.measurement.referenceDb - -6.05) < 0.2);
    assert.equal(device.state.readings.signalValid, true, 'validity uses the absolute level, not the relative reading');
    await device.setRelative(false);
    await device.waitFor((s) => s.measurement.relative === false);
    await device.setInputChannel('right');
    await device.waitFor((s) => s.measurement.inputChannel === 'right');
    await device.setFunction(4);
    await device.waitFor((s) => s.measurement.functionNumber === 4 && s.readings.distortionPercent !== null && s.readings.left < -60);
    assert.ok(device.state.readings.distortionPercent < 0.1);
    assert.equal(device.state.readings.rightValid, false);
    assert.equal(device.state.measurement.relative, true, 'Distortion normalises itself');
  } finally { await device.disconnect(); }
});

test('no signal: frequency and phase are marked not valid', async () => {
  const { device } = await connected({ mode: 'nosignal' });
  try {
    await device.waitFor((s) => s.readings.left !== null && s.readings.left < -50);
    assert.equal(device.state.readings.signalValid, false);
    assert.equal(device.state.readings.overloadSuspected, false);
  } finally { await device.disconnect(); }
});

test('keep-alive: RT is sent on a timer, one command at a time', async () => {
  const saved = TIMING.keepAliveMs;
  TIMING.keepAliveMs = 150;
  try {
    const { sim, device } = await connected();
    const mark = sim.sent.length;
    await sleep(520);
    const sentNow = since(sim, mark);
    await device.disconnect();
    assert.ok(sentNow.filter((c) => c === 'RT').length >= 2, sentNow.join(','));
    assert.ok(device.state.countdown === null);
  } finally { TIMING.keepAliveMs = saved; }
});

test('commands go out one at a time, in order', async () => {
  const { sim, device } = await connected();
  try {
    const mark = sim.sent.length;
    await Promise.all([device.setLevelDbu(-5), device.setFrequencyHz(1000), device.setFunction(5, 1), device.setInputChannel('left')]);
    assert.deepEqual(since(sim, mark), [raw('LC', 190), raw('FC', 100), 'FN51', 'IC1']);
  } finally { await device.disconnect(); }
});

test('TR and RS need an explicit confirmation, from the raw box too', async () => {
  const { sim, device } = await connected();
  try {
    await assert.rejects(device.resetUnit('total'), /confirmed/);
    await assert.rejects(device.sendRaw({ text: 'TR' }), (e) => e.needsConfirmation === true);
    await assert.rejects(device.sendRaw({ text: 'rs' }), (e) => e.needsConfirmation === true);
    assert.ok(!sim.sent.includes('TR') && !sim.sent.includes('RS'));
    await device.resetUnit('partial', { confirmed: true });
    assert.ok(sim.sent.includes('RS'));
  } finally { await device.disconnect(); }
});

test('raw box: text, hex and CR', async () => {
  const { sim, device } = await connected();
  try {
    const mark = sim.sent.length;
    await device.sendRaw({ text: 'FC', hex: '8C' });
    assert.equal(since(sim, mark)[0], raw('FC', 0x8C));
    await device.waitFor((s) => s.generator.frequencyCode === 140);
    await assert.rejects(device.sendRaw({ text: 'FC', hex: 'zz' }), /hex/);
    const r = await device.sendRaw({ text: 'R?' });
    assert.equal(r.bytes[0], device.state.measurement.rangeCode);
  } finally { await device.disconnect(); }
});

test('a log played back: nothing is sent, the frames are decoded, the identity is picked up', async () => {
  const text = fs.readFileSync(path.join(load.ROOT, 'logs', 'ms20-test-log-20261210-150834.txt'), 'utf8');
  const player = new MS20LogPlayer.LogPlayer(text, { speed: 400, label: 'run 2' });
  let written = 0;
  player.write = function () { written++; return Promise.resolve(); };
  const device = new Device();
  await device.connect(player);
  try {
    assert.equal(device.state.readOnly, true);
    await assert.rejects(device.setLevelDbu(0), /played back/);
    await device.waitFor((s) => s.playback && s.playback.finished, 5000);
    assert.equal(written, 0);
    assert.ok(Math.abs(device.state.stream.frames - 16922) <= 20, 'frames: ' + device.state.stream.frames);
    assert.equal(device.state.identity.text, '0152 MS20 V1.4');
    assert.equal(device.state.generator.frequencyCode, 100);
  } finally { await device.disconnect(); }
});

test('sequences: check() applies the documented limits', () => {
  const { check } = MS20Sequences;
  assert.equal(check('nurz').ok, true);
  assert.equal(check('u').estimateSeconds, 5); assert.equal(check('u').estimateComplete, true);
  assert.equal(check('nurz').estimateComplete, false);
  assert.match(check('nm').problems.join(' '), /master/);
  assert.match(check('us').problems.join(' '), /sweep/);
  assert.match(check('z').problems.join(' '), /sweep/);
  assert.match(check('nurqlhzcc').problems.join(' '), /at most 8/);
  assert.match(check('u<').problems.join(' '), /Lin4WinXP/);
  assert.equal(check('').ok, false);
  assert.ok(check('T').warnings.length > 0);
});

test('sequences: results text and sweep data are parsed as the documents describe', () => {
  const { parseResults, parseSweep } = MS20Sequences;
  const r = parseResults('LINDOS AUDIO SEQUENCE TEST\nSOURCE 0001Z\nSEGMENTS +TX TX\n\nTEST LEVEL OUT [T] 0dB\n          +0.11    -2.65dBu\nFREQUENCY RESPONSE [R] -10dB^1^2\n   100Hz  -72.8    -73.0\n');
  assert.equal(r.header.length, 3);
  assert.deepEqual(r.sections.map((s) => s.letter), ['T', 'R']);
  assert.deepEqual(r.sections[1].handles, [1, 2]);
  assert.equal(r.sections[1].title, 'FREQUENCY RESPONSE [R] -10dB');
  assert.equal(r.sections[1].lines[0].title, '100Hz'); assert.equal(r.sections[1].lines[0].left, '-72.8'); assert.equal(r.sections[1].lines[0].right, '-73.0');
  const sweep = parseSweep(C.ascii('20\r20000\r3\r').concat([0x00, 0x80, 0xFF, 0x00, 0xFE, 0x40]));
  assert.equal(sweep.ok, true); assert.equal(sweep.startHz, 20); assert.equal(sweep.finishHz, 20000);
  assert.deepEqual(sweep.samples, [0.5, -1, -1.75]);
  assert.equal(parseSweep([1, 2, 3]).ok, false);
});

test('sequences against the simulated unit: segments sent, results and graphs read, stream running again after', async () => {
  const { sim, device } = await connected();
  const sequencer = new MS20Sequences.Sequencer(device);
  try {
    const mark = sim.sent.length;
    device.startCapture('test');
    const phases = [];
    sequencer.on((st) => { if (phases[phases.length - 1] !== st.phase) phases.push(st.phase); });
    await assert.rejects(sequencer.run('us'), /sweep/);
    const running = sequencer.run('nu', { waitSeconds: 0.6 });
    await sleep(100);
    await assert.rejects(device.setLevelDbu(0), /busy/);
    await running;
    assert.deepEqual(since(sim, mark).filter((c) => c !== 'RT'), ['SG0', 'SGn', 'SGu', 'SQ0', 'D0', 'SR?', 'S?1', 'S?2', 'D8']);
    assert.deepEqual(phases, ['sending', 'running', 'reading', 'done']);
    const st = sequencer.state;
    assert.deepEqual(st.results.sections.map((s) => s.letter), ['n', 'n', 'u']);
    assert.equal(st.graphs.length, 2); assert.equal(st.graphs[0].ok, true); assert.equal(st.graphs[0].count, 64);
    assert.ok(st.observed.frames > 10, 'what the unit did while it ran is recorded');
    assert.ok(st.observed.modeBytes.some((m) => (m.modeByte & 7) === 6));
    await device.waitFor((s) => s.stream.running && s.busy === null, 2000);
    const capture = device.stopCapture();
    assert.match(capture, / -- SEQUENCE nu\n/);
    assert.match(capture, / TX 53 51 30 0D \| SQ0\./);
    assert.ok(MS20LogPlayer.parseLog(capture).events.filter((e) => e.kind === 'rx').length > 10, 'a capture can be read back as a log');
    // Results can be read again without running anything.
    const again = sim.sent.length;
    await sequencer.readResults();
    assert.deepEqual(since(sim, again).filter((c) => c !== 'RT'), ['D0', 'SR?', 'S?1', 'S?2', 'D8']);
  } finally { await device.disconnect(); }
});

test('sequences: the wait can be ended early or abandoned', async () => {
  const { sim, device } = await connected({ sequenceTimeScale: 0.001 });
  const sequencer = new MS20Sequences.Sequencer(device);
  try {
    let running = sequencer.run('u', { waitSeconds: 60 });
    await sleep(200);
    sequencer.fetchNow();
    await running;
    assert.equal(sequencer.state.phase, 'done');
    const mark = sim.sent.length;
    running = sequencer.run('u', { waitSeconds: 60 });
    await sleep(250);
    sequencer.abandon();
    await running;
    assert.equal(sequencer.state.phase, 'idle');
    assert.ok(!since(sim, mark).includes('SR?'));
  } finally { await device.disconnect(); }
});
