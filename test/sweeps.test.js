'use strict';
/*
 * The app-driven sweeps against the simulated unit. The simulated unit records every command line it receives
 * in `sent`. Settle times are cut right down here: they are guesses anyway, and the simulated unit needs none.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load');
const { MS20Device, MS20Sim, MS20Sweeps, MS20LogPlayer } = load(['codec', 'transport', 'sim', 'device']);
const { Device } = MS20Device;
const { Sweeper, plan, toCsv, SETTINGS } = MS20Sweeps;

Object.assign(SETTINGS, { settleMs: 20, lowSettleMs: 30, functionSettleMs: 80, averageFrames: 8 });

const raw = (text, byte) => text + String.fromCharCode(byte);

async function connected(options) {
  const sim = new MS20Sim.SimUnit(options);
  const device = new Device();
  await device.connect(sim);
  await device.waitFor((s) => s.stream.frames > 8 && s.generator.frequencyCode !== null && s.measurement.rangeCode !== null);
  return { sim, device, sweeper: new Sweeper(device) };
}

test('plan: frequency points come from the table, in thirds, twelfths or octaves, and 13 is never one', () => {
  const thirds = plan('response', { from: 20, to: 20000, step: 'third' });
  assert.deepEqual(thirds.problems, []);
  assert.equal(thirds.points.length, 31);
  assert.equal(thirds.points[0].code, 32);
  assert.equal(thirds.points[30].code, 152);
  assert.ok(thirds.points.every((p) => p.code % 4 === 0));
  assert.equal(thirds.points.find((p) => p.code === 88).x, 500, 'the frequency the test unit measured is used where there is one');

  const octaves = plan('response', { from: 20, to: 20000, step: 'octave' });
  assert.deepEqual(octaves.points.map((p) => p.code), [40, 52, 64, 76, 88, 100, 112, 124, 136, 148]);

  const all = plan('response', { from: 4, to: 40000, step: 'twelfth' });
  assert.ok(all.points.length > 130);
  assert.ok(all.points.every((p) => p.code !== 13));

  assert.match(plan('response', { from: 0, to: 100 }).problems.join(' '), /above zero/);
  assert.match(plan('response', { from: 1000, to: 1001, step: 'octave' }).problems.join(' '), /fewer than two/);
  assert.match(plan('nonsense').problems.join(' '), /Unknown sweep/);
});

test('plan: level points are level codes, inside what the unit can generate', () => {
  const p = plan('linearity', { from: -10, to: 10, step: 5 });
  assert.deepEqual(p.points.map((x) => x.code), [180, 190, 200, 210, 220]);
  assert.deepEqual(p.points.map((x) => x.x), [-10, -5, 0, 5, 10]);
  assert.match(plan('linearity', { from: -10, to: 30, step: 1 }).problems.join(' '), /Levels run from/);
  assert.match(plan('linearity', { from: -10, to: 10, step: 0.1 }).problems.join(' '), /0\.5 dB or more/);
  assert.deepEqual(plan('distortion').points.length, 17, 'defaults: -20 to +12 dBu in 2 dB steps');
});

test('frequency response: steps FC through the points, reads both channels, then puts the generator back', async () => {
  // Something with a response between output and input: 3 dB down at 10 kHz and falling.
  const shape = (hz) => -10 * Math.log10(1 + Math.pow(hz / 10000, 2));
  const { sim, device, sweeper } = await connected({ responseDb: shape });
  try {
    await device.setLevelDbu(-4);
    const mark = sim.sent.length;
    const seen = [];
    sweeper.on((st) => seen.push(st.phase));
    const st = await sweeper.run('response', { from: 250, to: 20000, step: 'octave' });
    assert.equal(st.phase, 'done');
    assert.deepEqual(st.points.map((p) => p.code), [76, 88, 100, 112, 124, 136, 148]);
    for (const p of st.points) {
      const want = -4 - 6.05 + shape(p.x);
      assert.ok(Math.abs(p.left - want) < 0.25, 'left at ' + p.label + ': ' + p.left + ' against ' + want);
      assert.ok(Math.abs(p.right - (want + 0.02)) < 0.25);
      assert.equal(p.percent, null);
    }
    assert.equal(st.points[1].measuredHz, 500, 'the unit\'s own frequency count is used for the axis');
    assert.equal(st.points[1].x, 500);
    const sent = sim.sent.slice(mark).filter((c) => c !== 'RT');
    assert.deepEqual(sent.slice(0, 7), [76, 88, 100, 112, 124, 136, 148].map((c) => raw('FC', c)), 'already in Level, so no FN is sent');
    assert.deepEqual(sent.slice(7), [raw('LC', 192), raw('FC', 100)], 'level and frequency put back; the stream never stopped, so no D8');
    assert.ok(seen.includes('running'));
    assert.equal(device.state.busy, null);
    await device.waitFor((s) => s.generator.frequencyCode === 100 && s.generator.matchesIntent);
  } finally { await device.disconnect(); }
});

test('crosstalk: enters Crosstalk, reads the left channel only, then goes back to the function it came from', async () => {
  const { sim, device, sweeper } = await connected();
  try {
    await device.setFunction(5, 1);
    await device.waitFor((s) => s.measurement.functionNumber === 5);
    const mark = sim.sent.length;
    const st = await sweeper.run('crosstalk', { from: 1000, to: 4000, step: 'octave' });
    assert.equal(st.phase, 'done');
    assert.equal(st.points.length, 3);
    for (const p of st.points) {
      assert.ok(Math.abs(p.left - -76.5) < 1);
      assert.equal(p.right, null, 'the right reading is not a result in Crosstalk');
      assert.equal(p.measuredHz, null, 'the frequency count is of the residue, so the table is used');
    }
    const sent = sim.sent.slice(mark).filter((c) => c !== 'RT');
    assert.equal(sent[0], 'FN31');
    assert.deepEqual(sent.slice(1, 4), [100, 112, 124].map((c) => raw('FC', c)));
    assert.deepEqual(sent.slice(4), ['FN51', raw('LC', 200), raw('FC', 100)]);
    await device.waitFor((s) => s.measurement.functionNumber === 5 && s.generator.leftOn && s.generator.matchesIntent);
  } finally { await device.disconnect(); }
});

test('distortion against level: Level then Distortion at each step, percent worked out, relative turned back off', async () => {
  const { sim, device, sweeper } = await connected();
  try {
    const mark = sim.sent.length;
    const st = await sweeper.run('distortion', { from: -10, to: 0, step: 5 });
    assert.equal(st.phase, 'done');
    assert.deepEqual(st.points.map((p) => p.x), [-10, -5, 0]);
    st.points.forEach((p, i) => {
      assert.ok(Math.abs(p.left - -68.4) < 1.5, 'residue relative to the fundamental: ' + p.left);
      assert.ok(Math.abs(p.fundamentalDb - ([-10, -5, 0][i] - 6.05)) < 0.3, 'the reference is the fundamental at that level');
      assert.ok(Math.abs(p.percent - 100 * Math.pow(10, p.left / 20)) < 1e-9);
      assert.equal(p.right, null);
      assert.equal(p.relative, true);
    });
    const sent = sim.sent.slice(mark).filter((c) => c !== 'RT');
    assert.deepEqual(sent.slice(0, 9), ['FN11', raw('LC', 180), 'FN41', 'FN11', raw('LC', 190), 'FN41', 'FN11', raw('LC', 200), 'FN41']);
    assert.deepEqual(sent.slice(9), ['FN11', raw('LC', 200), raw('FC', 100)], 'the simulated unit drops relative on leaving Distortion, so RL0 is not needed');
    await device.waitFor((s) => s.measurement.functionNumber === 1 && !s.measurement.relative);
  } finally { await device.disconnect(); }
});

test('stop: ends after the point being taken and still puts the unit back', async () => {
  const { sim, device, sweeper } = await connected();
  try {
    const mark = sim.sent.length;
    sweeper.on((st) => { if (st.points.length === 2) sweeper.stop(); });
    const st = await sweeper.run('linearity', { from: -20, to: 10, step: 5 });
    assert.equal(st.phase, 'stopped');
    assert.equal(st.points.length, 2);
    const sent = sim.sent.slice(mark).filter((c) => c !== 'RT');
    assert.deepEqual(sent, [raw('LC', 160), raw('LC', 170), raw('LC', 200), raw('FC', 100)]);
    const frames = device.state.stream.frames;
    await device.waitFor((s) => s.stream.frames > frames + 8);
    assert.equal(sweeper.busy(), false);
  } finally { await device.disconnect(); }
});

test('refusals: not while muted, not twice at once, not on a recording, and other controls are held off meanwhile', async () => {
  const { device, sweeper } = await connected();
  try {
    await device.setMuted(true);
    await assert.rejects(sweeper.run('response'), /muted/);
    await device.setMuted(false);
    const running = sweeper.run('response', { from: 1000, to: 4000, step: 'octave' });
    await assert.rejects(sweeper.run('response'), /already running/);
    await device.waitFor((s) => s.busy !== null);
    await assert.rejects(device.setLevelDbu(3), /busy/);
    await running;
  } finally { await device.disconnect(); }

  const recording = new Device();
  await recording.connect(new MS20LogPlayer.LogPlayer('     0.010 RX FC 5D F0 5D F7 03 E9 01 | .].]....\n', { speed: 16 }));
  try { await assert.rejects(new Sweeper(recording).run('response'), /recording/); } finally { await recording.disconnect(); }
});

test('a failed point ends the sweep, reports why, and the unit is still put back', async () => {
  const { sim, device, sweeper } = await connected();
  try {
    const command = sim._command.bind(sim);
    sim._command = (line) => { if (line[0] === 70 && line[1] === 67 && line[2] === 112) return; command(line); };   // drops FC 112
    const mark = sim.sent.length;
    await assert.rejects(sweeper.run('response', { from: 1000, to: 4000, step: 'octave' }), /did not show frequency/);
    assert.equal(sweeper.state.phase, 'failed');
    assert.equal(sweeper.state.points.length, 1);
    assert.deepEqual(sim.sent.slice(mark).filter((c) => c !== 'RT').slice(-2), [raw('LC', 200), raw('FC', 100)]);
    assert.equal(device.state.busy, null);
  } finally { await device.disconnect(); }
});

test('toCsv: one line per point, with the columns that fit the sweep', async () => {
  const { device, sweeper } = await connected();
  try {
    const st = await sweeper.run('response', { from: 1000, to: 2000, step: 'octave' });
    const lines = toCsv(st).trim().split('\n');
    assert.match(lines[0], /^# Frequency response, 0000 MS20 SIM/);
    assert.equal(lines[1], 'frequency_hz,left_db,right_db,table_hz,measured_hz,range_db,relative,code');
    assert.equal(lines.length, 4);
    assert.match(lines[2], /^1001,-6\.\d+,-6\.\d+,1001,1001,-10,0,100$/);
  } finally { await device.disconnect(); }
});
