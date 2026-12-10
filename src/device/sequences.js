'use strict';
/*
 * DEVICE LAYER, separate module: sequences.
 *
 * NOTHING IN THIS FILE HAS BEEN TESTED ON A UNIT. It follows ms20-protocol.md section 11, which records what
 * Lindos's documents say. Neither test run sent a sequence command.
 *
 * What is not known, and how this module copes:
 *   - How the unit signals that a sequence has finished. So this module does not try to detect it. It waits for
 *     a set time, or until the user asks for the results, and then reads them. While it waits it records what
 *     the unit does (frames, mode bytes, any other bytes) so the real behaviour can be seen.
 *   - How the number in SQn and S?n is encoded. SETTINGS.numberEncoding chooses ASCII digit or raw byte.
 *   - The real layout of the SR? and S? replies. Both are read until the line goes quiet. The results text is
 *     shown as it came. The sweep parser follows the LA100 manual and gives up politely if the data does not fit.
 *
 * It uses Device.runExclusive, so the rest of the Device layer did not have to change to carry it.
 */
var MS20Sequences = (function () {
  var T = MS20Tables, C = MS20Codec;

  var SETTINGS = {
    numberEncoding: 'digit',      // 'digit' or 'raw': how n is sent in SQn and S?n. Not stated in the documents.
    defaultWaitSeconds: 20,       // the manual says a sequence typically takes 20 s
    marginSeconds: 3,             // added to an estimate; the manual says results appear about a second after the end
    resultsFirstMs: 2500,         // SR? and S?: longest wait for the first byte
    resultsGapMs: 700,            // the reply is over when nothing has come for this long
    resultsMaxMs: 30000
  };

  function segmentInfo(ch) {
    for (var i = 0; i < T.SEGMENTS.length; i++) if (T.SEGMENTS[i].ch === ch) return T.SEGMENTS[i];
    return null;
  }

  // Checks a string of segment letters against the limits in the MS20 manual, section 3.11.
  // problems stop a run unless it is forced. warnings do not.
  function check(segments) {
    var problems = [], warnings = [], masters = 0, sweeps = 0, hasZ = false, estimate = 0, complete = true;
    var text = (segments || '').trim();
    if (!text) problems.push('Enter at least one segment letter.');
    if (/[\/<]/.test(text)) problems.push('The / and < repeats are done by Lin4WinXP, not by the unit. They are not supported here.');
    else if (/[^A-Za-z]/.test(text)) problems.push('Segments are letters only.');
    if (text.length > T.SEQUENCE_MAX_SEGMENTS) problems.push('A sequence has at most ' + T.SEQUENCE_MAX_SEGMENTS + ' segments.');
    text.replace(/[A-Za-z]/g, function (ch) {
      var info = segmentInfo(ch);
      if (!info) { warnings.push('Segment ' + ch + ' is not in the MS20 segment list.'); complete = false; return ch; }
      if (info.master) masters++;
      if (info.sweep) sweeps++;
      if (ch === 'z') hasZ = true;
      if (/Repeats/.test(info.detail)) warnings.push('Segment ' + ch + ' repeats until it is stopped at the unit.');
      if (info.seconds) estimate += info.seconds; else complete = false;
      return ch;
    });
    if (masters > 1) problems.push('Only one master segment (n or m) can be sent.');
    if (sweeps > 1) problems.push('Only one sweep segment (u, s, v or w) can be sent.');
    if (hasZ && !sweeps) problems.push('Segment z must be run with a sweep segment.');
    return {
      ok: problems.length === 0, problems: problems, warnings: warnings, segments: text,
      // The documents give a length for some segments only. estimateComplete says whether all were known.
      estimateSeconds: estimate || null, estimateComplete: complete && estimate > 0
    };
  }

  // Results text, MS20 manual Appendix C (15.3 to 15.5): header lines up to the first blank line, then one
  // section per segment. A title line carries the segment letter in square brackets and may end with ^ and a
  // graph handle for each graph. A result line is 8 characters of title, 7 for left, 2 spaces, 7 for right.
  function parseResults(text) {
    var lines = text.split(/\r\n|\r|\n/), header = [], sections = [], i = 0, current = null;
    for (; i < lines.length && lines[i] !== ''; i++) header.push(lines[i]);
    for (i++; i < lines.length; i++) {
      var line = lines[i];
      var m = /\[([^\]]+)\]/.exec(line);
      if (m) {
        var handles = [], title = line.replace(/\^(\d+)/g, function (all, n) { handles.push(parseInt(n, 10)); return ''; });
        current = { title: title.trim(), letter: m[1], handles: handles, lines: [] };
        sections.push(current);
      } else if (current && line.trim() !== '') {
        current.lines.push({
          title: line.substr(0, 8).trim(), left: line.substr(8, 7).trim(), right: line.substr(17, 7).trim(),
          rest: line.substr(24).trim(), text: line
        });
      }
    }
    return { header: header, sections: sections };
  }

  // Sweep data. The MS20 manual defers to the LA100 manual, which says: three CR-terminated ASCII numbers
  // (start frequency, finish frequency, number of samples, at most 256), then two bytes per sample, whole
  // number then fraction, two's complement. Whether an MS20 sends this is not known.
  function parseSweep(bytes) {
    var numbers = [], pos = 0, start;
    for (var k = 0; k < 3; k++) {
      start = pos;
      while (pos < bytes.length && bytes[pos] !== C.CR) pos++;
      if (pos >= bytes.length) return { ok: false, note: 'The reply does not start with three numbers.', bytes: bytes };
      var value = parseFloat(C.textOf(bytes.slice(start, pos)));
      if (isNaN(value)) return { ok: false, note: 'The reply does not start with three numbers.', bytes: bytes };
      numbers.push(value);
      pos++;
    }
    var count = numbers[2], samples = [];
    if (!(count > 0 && count <= 256) || bytes.length - pos < count * 2) {
      return { ok: false, note: 'The sample count does not match the data that came.', bytes: bytes };
    }
    for (var i = 0; i < count; i++) {
      var word = (bytes[pos + i * 2] << 8) | bytes[pos + i * 2 + 1];
      if (word & 0x8000) word -= 0x10000;
      samples.push(word / 256);
    }
    return { ok: true, startHz: numbers[0], finishHz: numbers[1], count: count, samples: samples, bytes: bytes };
  }

  function blank() {
    return {
      phase: 'idle',            // idle, sending, running, reading, done, failed
      segments: '', startedAt: null, waitSeconds: null, elapsedSeconds: 0,
      // What the unit was seen to do while the sequence ran. This is how the unknowns get found out.
      observed: { frames: 0, longestGapMs: 0, modeBytes: [], otherBytes: [] },
      resultsText: '', results: null, graphs: [], note: '', error: null
    };
  }

  function Sequencer(device) {
    this.device = device;
    this.state = blank();
    this._listeners = [];
    this._wake = null;
  }
  Sequencer.prototype.on = function (fn) {
    var list = this._listeners;
    list.push(fn);
    return function () { var i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
  };
  Sequencer.prototype._changed = function () {
    var list = this._listeners.slice();
    for (var i = 0; i < list.length; i++) list[i](this.state);
  };
  Sequencer.prototype.busy = function () {
    return ['sending', 'running', 'reading'].indexOf(this.state.phase) >= 0;
  };

  /*
   * Sends the segments, runs them, waits, then reads the results.
   * options: waitSeconds  how long to wait before reading (default: the estimate plus a margin, or 20 s)
   *          force        run even if check() found problems
   */
  Sequencer.prototype.run = async function (segments, options) {
    options = options || {};
    if (this.busy()) throw new Error('A sequence is already running.');
    var checked = check(segments);
    if (!checked.ok && !options.force) throw new Error(checked.problems.join(' '));
    var self = this, device = this.device, st = this.state = blank();
    st.segments = checked.segments;
    st.waitSeconds = options.waitSeconds > 0 ? options.waitSeconds
      : (checked.estimateComplete ? checked.estimateSeconds + SETTINGS.marginSeconds : Math.max(SETTINGS.defaultWaitSeconds, (checked.estimateSeconds || 0) + SETTINGS.marginSeconds));
    st.phase = 'sending';
    this._changed();
    try {
      await device.runExclusive('running a sequence', async function (link) {
        device.captureMark('SEQUENCE ' + st.segments);
        await link.send(C.commands.clearSegments());
        for (var i = 0; i < st.segments.length; i++) await link.send(C.commands.addSegment(st.segments.charAt(i)));
        await link.send(C.commands.runSequence(0, SETTINGS.numberEncoding));
        device.captureMark('SEQUENCE started');
        st.phase = 'running';
        st.startedAt = Date.now();
        self._changed();

        var lastFrameAt = Date.now(), lastMode = null;
        var offFrame = device.on('frame', function (f) {
          var now = Date.now();
          st.observed.frames++;
          if (now - lastFrameAt > st.observed.longestGapMs) st.observed.longestGapMs = now - lastFrameAt;
          lastFrameAt = now;
          if (f.type === 0 && f.modeByte !== lastMode) {
            lastMode = f.modeByte;
            st.observed.modeBytes.push({ atSeconds: (now - st.startedAt) / 1000, modeByte: f.modeByte });
          }
        });
        var offBytes = device.on('bytes', function (bytes) {
          if (st.observed.otherBytes.length < 4096) st.observed.otherBytes = st.observed.otherBytes.concat(Array.prototype.slice.call(bytes));
        });
        var outcome = await new Promise(function (resolve) {
          var timer = setInterval(function () {
            st.elapsedSeconds = (Date.now() - st.startedAt) / 1000;
            if (st.elapsedSeconds >= st.waitSeconds) finish('time');
            else self._changed();
          }, 250);
          function finish(why) { clearInterval(timer); self._wake = null; resolve(why); }
          self._wake = finish;
        });
        offFrame(); offBytes();
        st.elapsedSeconds = (Date.now() - st.startedAt) / 1000;
        device.captureMark('SEQUENCE wait ended: ' + outcome);
        if (outcome === 'abandon') {
          st.phase = 'idle';
          st.note = 'Stopped waiting. Nothing was sent to the unit to stop the sequence.';
          self._changed();
          return;
        }
        await self._read(link);
      });
    } catch (e) {
      st.phase = 'failed';
      st.error = e && e.message ? e.message : String(e);
      this._changed();
      throw e;
    }
  };

  // Ends the wait now and reads the results.
  Sequencer.prototype.fetchNow = function () { if (this._wake) this._wake('fetch'); };
  // Ends the wait without reading. Nothing is sent: how to stop a sequence remotely is not known.
  Sequencer.prototype.abandon = function () { if (this._wake) this._wake('abandon'); };

  // Reads whatever results the unit holds, without running anything. The manual says they can be read again
  // and again until a new sequence or a reset clears them.
  Sequencer.prototype.readResults = async function () {
    if (this.busy()) throw new Error('A sequence is already running.');
    var self = this, st = this.state;
    if (st.phase === 'failed') st = this.state = blank();
    try {
      await this.device.runExclusive('reading sequence results', function (link) { return self._read(link); });
    } catch (e) {
      st.phase = 'failed';
      st.error = e && e.message ? e.message : String(e);
      this._changed();
      throw e;
    }
  };

  Sequencer.prototype._read = async function (link) {
    var st = this.state, wait = { firstMs: SETTINGS.resultsFirstMs, gapMs: SETTINGS.resultsGapMs, maxMs: SETTINGS.resultsMaxMs };
    st.phase = 'reading';
    st.error = null; st.graphs = [];
    this._changed();
    await link.stopStream();          // so the reply is not mixed with frames
    this.device.captureMark('SEQUENCE reading results');
    var reply = await link.send(C.commands.readSequenceResults(), wait);
    var bytes = reply.bytes.filter(function (b) { return b !== 26; });      // 26 ends the text in a results file
    st.resultsText = bytes.map(function (b) { return b === C.CR ? '\n' : (b >= 32 && b < 127 ? String.fromCharCode(b) : (b === 10 ? '' : '.')); }).join('');
    st.results = parseResults(st.resultsText);
    var wanted = [];
    st.results.sections.forEach(function (section) {
      section.handles.forEach(function (h) { if (wanted.indexOf(h) < 0) wanted.push(h); });
    });
    for (var i = 0; i < wanted.length; i++) {
      var raw = await link.send(C.commands.readSweep(wanted[i], SETTINGS.numberEncoding), wait);
      var graph = parseSweep(raw.bytes);
      graph.handle = wanted[i];
      st.graphs.push(graph);
    }
    st.phase = 'done';
    st.note = reply.bytes.length ? '' : 'The unit sent nothing back for SR?.';
    this._changed();
  };

  return { Sequencer: Sequencer, SETTINGS: SETTINGS, check: check, parseResults: parseResults, parseSweep: parseSweep };
})();
