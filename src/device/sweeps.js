'use strict';
/*
 * DEVICE LAYER: sweeps the app runs itself.
 *
 * The app steps the generator through a list of frequencies or levels and takes the unit's reading at each
 * step. That gives a curve on a real frequency or level axis without using the unit's own sequences, which
 * have never been run from here (ms20-protocol.md section 11).
 *
 * Every command used is one the test runs saw working: FC, LC, FN and the stream. What is NOT from a unit:
 *   - the settle times in SETTINGS. They are guesses. Nothing in the test runs timed how long a reading takes
 *     to settle after the generator moves.
 *   - going from Level to Distortion once per level so that the unit normalises afresh. Each command is
 *     confirmed; using them in that order as a sweep is not.
 *   - sweeping frequency while in Crosstalk. The manual says crosstalk can be read at any frequency (2.10);
 *     the test runs only read it at 1 kHz.
 *
 * Distortion is only swept against level. The manual says the unit measures distortion at 1 kHz (distortion
 * mode sets 1 kHz itself, section 2.14), so there is no distortion-against-frequency curve to take.
 */
var MS20Sweeps = (function () {
  var T = MS20Tables, C = MS20Codec;

  var SETTINGS = {
    settleMs: 300,            // GUESS: wait after the generator moves, before reading
    lowHz: 100,               // below this the frame rate drops (section 5) and the wait is longer
    lowSettleMs: 800,         // GUESS
    functionSettleMs: 700,    // GUESS: wait after a change of function
    averageFrames: 16,        // frames averaged for one point (about a sixth of a second)
    confirmMs: 1500,          // how long the frames may take to show a setting that was sent
    pointTimeoutMs: 5000,     // longest wait for the frames of one point
    maxPoints: 200
  };

  /*
   * The sweeps on offer.
   *   axis      what is stepped: 'frequency' (FC) or 'level' (LC)
   *   series    which readings are results: the right reading is not one in Crosstalk and Distortion (section 5)
   *   perPoint  the function is entered afresh at every point (Distortion normalises itself on entry)
   */
  var KINDS = [
    { id: 'response', name: 'Frequency response', axis: 'frequency', functionNumber: 1, series: ['left', 'right'],
      yTitle: 'Level, dB', defaults: { from: 20, to: 20000, step: 'third' },
      note: 'Level at each frequency the generator can make.' },
    { id: 'crosstalk', name: 'Crosstalk against frequency', axis: 'frequency', functionNumber: 3, series: ['left'],
      yTitle: 'Crosstalk reading, dB', defaults: { from: 100, to: 10000, step: 'third' },
      note: 'The unit mutes its left output and reads the left input. That is the only direction it is known to offer. Not tried on a unit away from 1 kHz.' },
    { id: 'distortion', name: 'Distortion against level', axis: 'level', functionNumber: 4, series: ['left'], perPoint: true,
      yTitle: 'Residue, dB re the fundamental', defaults: { from: -20, to: 12, step: 2 },
      note: 'At 1 kHz, where the unit measures distortion. The unit goes to Level and back to Distortion at each step so that it normalises afresh. Not tried on a unit as a sweep.' },
    { id: 'linearity', name: 'Level against generator level', axis: 'level', functionNumber: 1, series: ['left', 'right'],
      yTitle: 'Level, dB', defaults: { from: -40, to: 12, step: 2 },
      note: 'The reading at each generator level, at the frequency already set.' }
  ];
  var FREQUENCY_STEPS = [['octave', 'Octaves'], ['third', 'Thirds of an octave'], ['twelfth', 'Every frequency (twelfths)']];

  function kindById(id) {
    for (var i = 0; i < KINDS.length; i++) if (KINDS[i].id === id) return KINDS[i];
    return null;
  }

  // The frequency used for a code when the unit's own count cannot be: what the test unit measured for that
  // code if it was tested, otherwise the sheet's nominal figure (section 6).
  function tableHz(code) {
    var d = T.describeFrequencyCode(code);
    return d.measuredHz || d.hz;
  }

  /*
   * Works out the points of a sweep without sending anything.
   * options: from, to   Hz for a frequency sweep, dBu for a level sweep
   *          step       'octave', 'third' or 'twelfth' for frequency; dB for level (0.5 is the smallest)
   * Returns { kind, points: [{ code, x, label }], problems: [] }.
   */
  function plan(kindId, options) {
    var kind = kindById(kindId), o = options || {}, points = [], problems = [];
    if (!kind) return { kind: null, points: [], problems: ['Unknown sweep ' + kindId + '.'] };
    var from = typeof o.from === 'number' && !isNaN(o.from) ? o.from : kind.defaults.from;
    var to = typeof o.to === 'number' && !isNaN(o.to) ? o.to : kind.defaults.to;
    if (from > to) { var swap = from; from = to; to = swap; }
    var step = o.step === undefined || o.step === null || o.step === '' ? kind.defaults.step : o.step;

    if (kind.axis === 'frequency') {
      if (!(from > 0)) problems.push('The start frequency must be above zero.');
      if (['octave', 'third', 'twelfth'].indexOf(step) < 0) problems.push('The step must be octave, third or twelfth.');
      if (!problems.length) {
        T.sineCodes.forEach(function (code) {
          var hz = T.describeFrequencyCode(code).hz;
          if (hz < from * 0.97 || hz > to * 1.03) return;          // the sheet's figures are not round numbers
          if (step === 'third' && code % 4 !== 0) return;          // four codes to a third of an octave
          if (step === 'octave' && (code - T.FREQ.KHZ1) % 12 !== 0) return;
          if (code === C.CR) return;                               // QUIRK (section 2): 13 cannot be sent
          points.push({ code: code, x: tableHz(code), label: T.formatHz(tableHz(code)) });
        });
      }
    } else {
      step = parseFloat(step);
      if (!(step >= 0.5)) problems.push('The level step must be 0.5 dB or more.');
      var low = T.levelCodeToDbu(T.LEVEL.MIN), high = T.levelCodeToDbu(T.LEVEL.MAX);
      if (from < low || to > high) problems.push('Levels run from ' + low + ' to +' + high + ' dBu.');
      if (!problems.length) {
        var seen = {};
        for (var dbu = from; dbu <= to + 1e-9; dbu += step) {
          var code = T.dbuToLevelCode(dbu);
          if (seen[code] || code === C.CR) continue;
          seen[code] = true;
          var actual = T.levelCodeToDbu(code);
          points.push({ code: code, x: actual, label: (actual > 0 ? '+' : '') + actual + ' dBu' });
        }
      }
    }
    if (!problems.length && points.length < 2) problems.push('That range gives fewer than two points.');
    if (points.length > SETTINGS.maxPoints) problems.push('That is ' + points.length + ' points. The most is ' + SETTINGS.maxPoints + '.');
    return { kind: kind, points: points, problems: problems, from: from, to: to, step: step };
  }

  function blank() {
    return {
      phase: 'idle',            // idle, running, done, stopped, failed
      kind: null,               // the entry from KINDS
      total: 0, current: '',    // how many points, and the one being taken
      points: [],               // see _point below
      startedAt: null, finishedAt: null, identity: '', relative: false,
      note: '', error: null
    };
  }

  // The mean of the next n frames that are not marked as settling. Every frame carries both readings.
  function collect(device, n, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var left = 0, right = 0, count = 0, hz = null;
      function end() { offFrame(); offState(); clearTimeout(timer); }
      var offFrame = device.on('frame', function (f) {
        // QUIRK (section 5): readings are wrong for a few frames after the range changes. The Device marks them.
        if (device.state.readings.settling) return;
        left += f.left; right += f.right; count++;
        if (f.type === 0) hz = f.measuredHz;
        if (count >= n) { end(); resolve({ left: left / count, right: right / count, hz: hz, frames: count }); }
      });
      var offState = device.on('state', function (s) {
        if (s.connection !== 'connected') { end(); reject(new Error('The connection was lost during the sweep.')); }
      });
      var timer = setTimeout(function () { end(); reject(new Error('No readings came from the unit for a point.')); }, timeoutMs);
    });
  }

  function Sweeper(device) {
    this.device = device;
    this.state = blank();
    this._listeners = [];
    this._stop = false;
  }
  Sweeper.prototype.on = function (fn) {
    var list = this._listeners;
    list.push(fn);
    return function () { var i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
  };
  Sweeper.prototype._changed = function () {
    var list = this._listeners.slice();
    for (var i = 0; i < list.length; i++) list[i](this.state);
  };
  Sweeper.prototype.busy = function () { return this.state.phase === 'running'; };

  // Ends the sweep after the point being taken. The unit is put back as it was, as at the end of a full sweep.
  Sweeper.prototype.stop = function () { if (this.busy()) this._stop = true; };

  /*
   * Runs a sweep. options are as for plan(). Resolves with the finished state: its points are
   *   { code, x, label, left, right, percent, fundamentalDb, tableHz, measuredHz, rangeDb, relative, overload }
   * where x is Hz or dBu, right is null when it is not a result, and percent and fundamentalDb are only set
   * for distortion.
   * Afterwards the function, the generator and the relative setting are put back as they were.
   */
  Sweeper.prototype.run = async function (kindId, options) {
    if (this.busy()) throw new Error('A sweep is already running.');
    var planned = plan(kindId, options);
    if (planned.problems.length) throw new Error(planned.problems.join(' '));
    var self = this, device = this.device, kind = planned.kind;
    var s0 = device.state;
    if (s0.connection !== 'connected') throw new Error('Not connected.');
    // QUIRK (section 4): while muted the frames show 0 for frequency and level, and what FC does then has
    // not been tried. The sweep needs the tone, so it does not start without it.
    if (s0.generator.intent.muted) throw new Error('The generator is muted. Unmute it before running a sweep.');

    var before = { functionNumber: s0.measurement.functionNumber, option: s0.measurement.option, relative: !!s0.measurement.relative };
    var st = this.state = blank();
    st.kind = kind; st.total = planned.points.length; st.phase = 'running'; st.startedAt = Date.now();
    st.identity = s0.identity ? s0.identity.text : '';
    this._stop = false;
    this._changed();

    function confirm(test, what) {
      return device.waitFor(test, SETTINGS.confirmMs).catch(function () { throw new Error('The unit did not show ' + what + '.'); });
    }
    function inFunction(n) {
      return confirm(function (s) { return s.measurement.functionNumber === n; }, 'function ' + n);
    }

    try {
      await device.runExclusive('running a sweep', async function (link) {
        device.captureMark('SWEEP ' + kind.id + ', ' + st.total + ' points');
        try {
          if (!kind.perPoint && device.state.measurement.functionNumber !== kind.functionNumber) {
            await link.setFunction(kind.functionNumber, 1);
            await inFunction(kind.functionNumber);
            await link.sleep(SETTINGS.functionSettleMs);
          }
          for (var i = 0; i < planned.points.length && !self._stop; i++) {
            var p = planned.points[i];
            st.current = p.label;
            self._changed();
            await self._move(link, kind, p, confirm, inFunction);
            var got = await collect(device, SETTINGS.averageFrames, SETTINGS.pointTimeoutMs);
            st.points.push(self._point(kind, p, got));
            device.captureMark('SWEEP point ' + p.label);
            self._changed();
          }
        } finally {
          await self._putBack(link, kind, before);
        }
      });
      st.phase = this._stop ? 'stopped' : 'done';
      st.relative = st.points.some(function (p) { return p.relative; });
    } catch (e) {
      st.phase = 'failed';
      st.error = e && e.message ? e.message : String(e);
      throw e;
    } finally {
      st.finishedAt = Date.now();
      st.current = '';
      this._changed();
    }
    return st;
  };

  // Takes the unit to one point and waits for it to be ready to read.
  Sweeper.prototype._move = async function (link, kind, p, confirm, inFunction) {
    if (kind.axis === 'frequency') {
      await link.send(C.commands.setFrequencyCode(p.code));
      await confirm(function (s) { return s.generator.frequencyCode === p.code; }, 'frequency ' + p.label);
      await link.sleep(p.x < SETTINGS.lowHz ? SETTINGS.lowSettleMs : SETTINGS.settleMs);
      return;
    }
    // QUIRK (section 8): Distortion normalises itself when it is entered. Entering it afresh at each level,
    // from Level, makes the reference the fundamental at that level.
    if (kind.perPoint) { await link.setFunction(1, 1); await inFunction(1); }
    await link.send(C.commands.setLevelCode(p.code));
    await confirm(function (s) { return s.generator.leftLevelCode === p.code || s.generator.rightLevelCode === p.code; }, 'level ' + p.label);
    await link.sleep(SETTINGS.settleMs);
    if (kind.perPoint) {
      await link.setFunction(kind.functionNumber, 1);
      await inFunction(kind.functionNumber);
      await link.sleep(SETTINGS.functionSettleMs);
    }
  };

  Sweeper.prototype._point = function (kind, p, got) {
    var s = this.device.state, m = s.measurement, r = s.readings;
    var point = {
      code: p.code, x: p.x, label: p.label,
      left: got.left, right: kind.series.indexOf('right') >= 0 ? got.right : null,
      percent: null, fundamentalDb: null, tableHz: null, measuredHz: null,
      rangeDb: m.rangeDb, relative: !!m.relative, overload: !!r.overloadSuspected
    };
    if (kind.axis === 'frequency') {
      point.tableHz = p.x;
      // The unit counts the frequency itself, and its count is better than the sheet (section 6: the sheet and
      // the unit disagree at code 88). It is only used when it can be trusted: in Level, with a usable signal,
      // at or above lowHz (QUIRK, section 4: lower down the count only updates after LF), and near the sheet.
      var usable = kind.functionNumber === 1 && r.signalValid && got.hz !== null && p.x >= SETTINGS.lowHz &&
        Math.abs(got.hz - p.x) <= p.x * 0.06;
      if (usable) { point.measuredHz = got.hz; point.x = got.hz; }
    }
    if (kind.functionNumber === 4) {
      point.percent = C.dbToPercent(got.left);
      point.fundamentalDb = m.referenceDb;
    }
    return point;
  };

  // Puts back the function, the generator and the relative setting. A failure here is noted, not thrown, so
  // that it does not hide whatever ended the sweep.
  Sweeper.prototype._putBack = async function (link, kind, before) {
    var device = this.device, st = this.state;
    try {
      if (device.state.connection !== 'connected') return;
      var now = device.state.measurement.functionNumber;
      if (T.functionInfo(before.functionNumber) && now !== before.functionNumber) {
        // QUIRK (section 8): options 0 and 1 look the same in the frames. If the option was not known, 1 is sent.
        await link.setFunction(before.functionNumber, before.option || 1);
        await device.waitFor(function (s) { return s.measurement.functionNumber === before.functionNumber; }, SETTINGS.confirmMs).catch(function () {});
      }
      await link.restoreGenerator();
      // The manual says Distortion leaves relative reading set (section 2.14).
      if (!before.relative && device.state.measurement.relative && before.functionNumber !== 4) await link.send(C.commands.relativeOff());
      if (before.relative && kind.functionNumber === 4) st.note = 'Distortion replaced the stored reference level. Normalise again if it is needed.';
    } catch (e) {
      st.note = 'The unit could not be put back as it was: ' + (e && e.message ? e.message : e);
    }
  };

  // The points as text for a spreadsheet.
  function toCsv(state) {
    if (!state || !state.kind) return '';
    var kind = state.kind, freq = kind.axis === 'frequency', dist = kind.functionNumber === 4;
    var head = [freq ? 'frequency_hz' : 'generator_dbu', 'left_db'];
    if (kind.series.indexOf('right') >= 0) head.push('right_db');
    if (dist) head.push('percent', 'fundamental_db');
    if (freq) head.push('table_hz', 'measured_hz');
    head.push('range_db', 'relative', 'code');
    var lines = ['# ' + kind.name + (state.identity ? ', ' + state.identity : '') + (state.startedAt ? ', ' + new Date(state.startedAt).toISOString() : ''), head.join(',')];
    state.points.forEach(function (p) {
      var row = [p.x, p.left.toFixed(3)];
      if (kind.series.indexOf('right') >= 0) row.push(p.right.toFixed(3));
      if (dist) row.push(p.percent.toFixed(5), p.fundamentalDb === null ? '' : p.fundamentalDb.toFixed(3));
      if (freq) row.push(p.tableHz, p.measuredHz === null ? '' : p.measuredHz);
      row.push(p.rangeDb === null ? '' : p.rangeDb, p.relative ? 1 : 0, p.code);
      lines.push(row.join(','));
    });
    return lines.join('\n') + '\n';
  }

  return { Sweeper: Sweeper, SETTINGS: SETTINGS, KINDS: KINDS, FREQUENCY_STEPS: FREQUENCY_STEPS, kind: kindById, plan: plan, toCsv: toCsv };
})();
