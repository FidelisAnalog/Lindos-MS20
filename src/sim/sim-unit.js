'use strict';
/*
 * SIMULATED UNIT: stands in for the serial port and the MS20 behind it.
 *
 * It presents the Transport interface (see src/transport/webserial.js), so the Device layer runs against it
 * unchanged. It builds its own frames and replies from ms20-protocol.md and does not use the Codec, so that a
 * mistake in the Codec is not copied here.
 *
 * It models what the test runs showed, including the awkward parts: a query stops the stream, the first RN
 * after autorange gives range 90, functions change the generator, the countdown runs.
 *
 * Modes:
 *   loopback   readings follow the generator about 6 dB down, as through the loopback lead in [run2]
 *   nosignal   readings sit near -53 dB and frequency and phase are noise, as in [run1]
 *
 * GUESSWORK, clearly not from a unit: everything about sequences (SG, SQ, SR?, S?) and about TR and RS. The
 * documents describe them and no test run sent them. The simulated replies only follow the documented formats.
 */
var MS20Sim = (function () {

  var CR = 13;
  var FRAMES_PER_SECOND = 90;         // section 5: about 92 in Level at 1 kHz
  var COUNTDOWN_STEP_MS = 2760;       // section 9

  // Nominal Hz the simulated unit "measures" for a frequency code. A coarse copy of the table in section 6:
  // four codes to a third of an octave, code 100 is 1 kHz. It is deliberately not the Codec's table.
  function hzForCode(code) {
    var measured = { 32: 19, 40: 31, 60: 100, 76: 250, 88: 500, 100: 1001, 101: 1055, 102: 1116, 103: 1183, 112: 2003,
      120: 3150, 128: 5022, 140: 10081, 152: 20162, 160: 31504, 164: 40324 };
    if (measured[code]) return measured[code];
    if (code >= 190 && code <= 210) return Math.round(1000 * Math.pow(2, (code - 200) / 3));
    return Math.round(1000 * Math.pow(2, (code - 100) / 12));
  }

  function SimUnit(options) {
    options = options || {};
    this.mode = options.mode === 'nosignal' ? 'nosignal' : 'loopback';
    this.info = { kind: 'sim', label: 'Simulated unit, ' + (this.mode === 'loopback' ? 'loopback' : 'no signal'), passive: false };
    this.onData = null; this.onClose = null; this.onStatus = null;
    this.streamingAtOpen = !!options.streamingAtOpen;
    this.sequenceTimeScale = options.sequenceTimeScale === undefined ? 0.5 : options.sequenceTimeScale;
    this.identity = options.identity || '0000 MS20 SIM';
    // For tests: a function of Hz giving dB to add to both inputs, to stand for something with a frequency
    // response between the output and the input. The loopback lead is flat, so the default is nothing.
    this.responseDb = typeof options.responseDb === 'function' ? options.responseDb : null;
    this.sent = [];                   // every command line received, as text, for tests
    this._open = false;
    this._line = [];
    this._timers = [];
    this._reset();
  }

  SimUnit.prototype._reset = function () {
    this.u = {
      streaming: false, nextType: 0, pausedUntil: 0,
      freq: 100, savedFreq: 100,          // output frequency code; 0 while the tone is off
      levelL: 200, levelR: 200, savedLevel: 200,
      allMuted: false,                    // after LC 0: frames show 0 for frequency and both levels
      fn: 1, option: 1, lastOption: {},
      relative: false, reference: 0,      // reference level in dB
      autorange: true, range: 90,
      input: 2,                           // as in the type 3 frame: 0 left, 1 right, 2 both
      normalisingUntil: 0,
      countdown: 28, countdownAt: Date.now(),
      settleFrames: 0, lastMeasuredHz: 1001,
      segments: '', sequenceUntil: 0, sequenceFn: null, results: null
    };
  };

  // ---------- Transport interface ----------
  SimUnit.prototype.open = function () {
    var self = this;
    this._open = true;
    this._reset();
    this.u.streaming = this.streamingAtOpen;
    this._frameDebt = 0;
    this._lastTick = Date.now();
    this._frameTimer = setInterval(function () { self._tick(); }, 10);
    return Promise.resolve();
  };
  SimUnit.prototype.close = function () {
    this._open = false;
    clearInterval(this._frameTimer);
    this._timers.forEach(clearTimeout);
    this._timers = [];
    return Promise.resolve();
  };
  SimUnit.prototype.getSignals = function () { return Promise.resolve({ cts: true, dsr: true, dcd: true, ri: false }); };
  SimUnit.prototype.write = function (bytes) {
    if (!this._open) return Promise.reject(new Error('The simulated port is not open.'));
    for (var i = 0; i < bytes.length; i++) {
      if (bytes[i] === CR) {
        var line = this._line; this._line = [];
        if (line.length) this._later(this._command.bind(this, line), 4);
      } else this._line.push(bytes[i]);
    }
    return Promise.resolve();
  };

  SimUnit.prototype._later = function (fn, ms) {
    var self = this, id = setTimeout(function () {
      var i = self._timers.indexOf(id); if (i >= 0) self._timers.splice(i, 1);
      if (self._open) fn();
    }, ms);
    this._timers.push(id);
  };
  SimUnit.prototype._emit = function (bytes) {
    if (this._open && this.onData) this.onData(new Uint8Array(bytes));
  };
  SimUnit.prototype._reply = function (bytes) { this._later(this._emit.bind(this, bytes), 12); };
  SimUnit.prototype._replyText = function (text) {
    var out = [];
    for (var i = 0; i < text.length; i++) out.push(text.charCodeAt(i));
    out.push(CR);
    this._reply(out);
  };

  // ---------- commands (section 4) ----------
  SimUnit.prototype._command = function (line) {
    var u = this.u, text = '';
    for (var i = 0; i < line.length; i++) text += String.fromCharCode(line[i]);
    this.sent.push(text);
    var two = text.substr(0, 2), arg = line.length > 2 ? line[2] : null, rest = text.substr(2);

    // Queries. Any query stops the stream.
    if (/^[12]?ID\?$/.test(text)) { u.streaming = false; this._replyText(this.identity); return; }
    if (text === 'L?') { u.streaming = false; this._replyText(formatLevel(this._readings().left)); return; }
    if (text === 'F?') { u.streaming = false; this._replyText(formatFrequency(this._measuredHz())); return; }
    if (text === 'R?') { u.streaming = false; this._reply([u.range, CR]); return; }
    if (text === 'O?') { u.streaming = false; this._reply(encodeReading(u.reference).concat([CR])); return; }
    if (text === 'P?' || text === 'E?') { u.streaming = false; return; }          // never reply (section 4)
    if (text === 'SR?') { u.streaming = false; this._sequenceResults(); return; }
    if (two === 'S?') { u.streaming = false; this._sweepReply(rest === '' ? 0 : (/^\d$/.test(rest) ? +rest : arg)); return; }

    if (text === 'D8') { u.streaming = true; return; }
    if (/^D[0-3]$/.test(text)) { u.streaming = false; this._reply(this._frame(+text.charAt(1))); return; }
    if (text === 'RT') { this._setCountdown(28); return; }

    if (two === 'FC' && arg !== null) {
      if (arg === 0) u.freq = 0;
      else if (arg === 1) u.freq = u.savedFreq;                 // it looks like "restore the saved frequency"
      else { u.freq = arg; u.savedFreq = arg; }
      return;
    }
    if (two === 'LC' && arg !== null) {
      if (arg === 0) { u.allMuted = true; return; }
      u.allMuted = false; u.savedLevel = arg;
      if (u.freq === 0 && u.fn !== 1) u.freq = u.savedFreq;     // LC brought the tone back while in Noise
      u.levelR = arg;
      if (u.fn !== 3) u.levelL = arg;                           // in Crosstalk an LC did not bring the left output back
      return;
    }
    if (two === 'LL' && arg !== null) { u.levelL = arg; return; }
    if (two === 'LR' && arg !== null) { u.levelR = arg; return; }
    if (two === 'TB' && arg !== null) {
      // The stream paused for about 64, 113 and 208 ms for 50, 100 and 200. Afterwards the tone is off.
      u.pausedUntil = Date.now() + arg + 12;
      u.freq = 0;
      return;
    }
    if (two === 'FN') { this._function(rest); return; }
    if (text === 'AR') { u.autorange = true; return; }
    if (two === 'RN' && arg !== null) {
      this._setCountdown(28);
      if (arg > 110) return;                                    // RN 120 was ignored
      // The first RN after autorange gave range 90 whatever was asked for (sections 4 and 12).
      var next = u.autorange ? 90 : arg;
      u.autorange = false;
      if (next !== u.range) { u.range = next; u.settleFrames = 4; }
      return;
    }
    if (two === 'IC') {
      if (rest === '1') u.input = 0; else if (rest === '2') u.input = 1; else if (rest === '0' || rest === '') u.input = 2;
      return;                                                   // a raw byte was ignored
    }
    if (text === 'NL') {
      u.reference = this._absolute().left; u.relative = true; u.normalisingUntil = Date.now() + 300;
      return;
    }
    if (text === 'RL') { u.relative = true; return; }
    if (text === 'RL0') { u.relative = false; return; }
    if (text === 'LF') return;
    if (text === 'TR' || text === 'RS') {                       // GUESS: back to power-on settings
      var keep = text === 'RS' ? { segments: u.segments, results: u.results } : null, streaming = u.streaming;
      this._reset();
      u = this.u; u.streaming = streaming;
      if (keep) { u.segments = keep.segments; u.results = keep.results; }
      return;
    }
    if (two === 'SG') { if (rest === '0') u.segments = ''; else if (/^[A-Za-z]$/.test(rest)) u.segments += rest; return; }
    if (two === 'SQ') { this._runSequence(); return; }
    // Anything else is ignored, as FN7 and FN0 were.
  };

  SimUnit.prototype._setCountdown = function (n) { this.u.countdown = n; this.u.countdownAt = Date.now(); };

  // Section 8. `digits` is what followed FN: the function digit and, perhaps, an option digit.
  SimUnit.prototype._function = function (digits) {
    var u = this.u;
    if (!/^\d\d?$/.test(digits)) return;
    var n = +digits.charAt(0), m = digits.length > 1 ? +digits.charAt(1) : (u.lastOption[n] === undefined ? 1 : u.lastOption[n]);
    if (n === 0 || n === 6 || n === 7 || n > 5) return;         // FN0 and FN7 did nothing; FN6 was never sent
    if (n === 2 && m >= 2) n = 3;                                // FN22 to FN24 gave Crosstalk
    u.lastOption[+digits.charAt(0)] = m;
    this._setCountdown(128);
    // Leaving a function puts back what it changed. Seen going from Noise to Crosstalk and Crosstalk to Distortion.
    u.allMuted = false;
    if (u.freq === 0) u.freq = u.savedFreq;
    u.levelL = u.savedLevel; u.levelR = u.savedLevel;
    u.relative = false;
    u.fn = n; u.option = m; u.input = 2;
    if (n === 1) { if (m !== 2) u.option = m > 2 ? 1 : m; }      // unknown Level options fell back to Level
    else if (n === 2) { u.allMuted = true; u.input = 0; }       // Noise mutes the generator
    else if (n === 3) { u.levelL = 0; u.input = 0; }            // Crosstalk mutes the left output
    else if (n === 4) {                                         // Distortion normalises itself to the fundamental
      u.reference = this._signal().left; u.relative = true; u.input = 0;
    } else if (n === 5) {
      if (m === 4) { u.freq = 120; u.savedFreq = 120; u.input = 0; }    // PPM option 4: 3150 Hz, input left
      if (m > 4) u.option = 1;
    }
    u.settleFrames = 4;
  };

  // ---------- the measured world ----------
  function noise(spread) { return (Math.random() - 0.5) * 2 * spread; }

  // The level arriving at each input, in dB, before the function has its say.
  SimUnit.prototype._signal = function () {
    var u = this.u;
    if (this.mode === 'nosignal') return { left: -53 + noise(0.4), right: -53 + noise(0.4), present: false };
    var toneOn = !u.allMuted && u.freq !== 0;
    var shape = toneOn && this.responseDb ? this.responseDb(hzForCode(u.freq)) : 0;
    var l = toneOn && u.levelL ? (u.levelL - 200) / 2 - 6.05 + shape + noise(0.02) : -76.9 + noise(0.3);
    var r = toneOn && u.levelR ? (u.levelR - 200) / 2 - 6.03 + shape + noise(0.02) : -76.9 + noise(0.3);
    return { left: l, right: r, present: toneOn && (u.levelL > 0 || u.levelR > 0) };
  };

  // Absolute readings for the current function, and the autorange that follows from them.
  SimUnit.prototype._absolute = function () {
    var u = this.u, s = this._signal(), left = s.left, right = s.right, floorRange = 70;
    if (this.mode === 'loopback') {
      if (u.fn === 2) { right = -98.96; floorRange = 40; }                         // Noise: the left reading is the noise
      else if (u.fn === 3) { left = -76.5 + noise(0.2); right = -49.86; floorRange = 40; }
      else if (u.fn === 4) { left = u.reference - 68.4 + noise(0.3); right = u.reference - 40.7 + noise(0.5); floorRange = 40; }
      else if (u.fn === 1 && u.option === 2) { left += 0.13; right += 0.08; }      // Level fast read a little higher
    } else if (u.fn === 2 || u.fn === 3 || u.fn === 4) {
      // With nothing connected the right reading's high byte reached 0xFF in Crosstalk [run1].
      right = 145 + Math.random() * 10; floorRange = 40;
    }
    if (u.autorange) {
      var top = Math.max(left, u.fn === 1 || u.fn === 5 ? right : left);
      var wanted = Math.max(floorRange, Math.min(110, 100 + 10 * Math.ceil((top - 4) / 10)));
      if (wanted !== u.range) { u.range = wanted; u.settleFrames = 4; }
    }
    var rangeDb = u.range - 100;
    function limit(v) {
      if (v > 140) return v;                                    // the not-valid right reading is left alone
      return Math.max(rangeDb - 40.3 + noise(0.1), Math.min(rangeDb + 10, v));    // floor and clipping, section 7 and 5
    }
    return { left: limit(left), right: limit(right), present: s.present };
  };

  // What the frames and L? show: relative to the reference when relative reading is on.
  SimUnit.prototype._readings = function () {
    var u = this.u, a = this._absolute();
    var offset = u.relative ? u.reference : 0;
    var left = a.left - offset, right = a.right > 140 ? a.right : a.right - offset;
    if (u.settleFrames > 0) { u.settleFrames--; left += 9; right += 9; }           // readings jump while the range changes
    return { left: left, right: right, present: a.present };
  };

  SimUnit.prototype._measuredHz = function () {
    var u = this.u;
    if (this.mode === 'nosignal') return Math.floor(Math.random() * 6000);
    if (!u.allMuted && u.freq !== 0 && (u.levelL > 110 || u.levelR > 110)) u.lastMeasuredHz = hzForCode(u.freq);
    return u.lastMeasuredHz;                                    // stale while the generator is muted
  };

  // ---------- frames (section 5) ----------
  function encodeReading(db) {
    var v = Math.max(0, Math.min(255.996, db + 100)), high = Math.floor(v), low = Math.floor((v - high) * 256);
    return [high, low];
  }
  function formatLevel(db) {
    var a = Math.abs(db).toFixed(2);
    return (db < 0 ? '-' : '+') + (a.length < 5 ? '0' + a : a);
  }
  function formatFrequency(hz) {
    var t = hz.toFixed(1);
    while (t.length < 7) t = '0' + t;
    return t;
  }

  SimUnit.prototype._modeByte = function () {
    var u = this.u, b = u.fn;
    if (u.sequenceFn !== null && Date.now() < u.sequenceUntil) b = u.sequenceFn;
    else if (u.option >= 2) b |= u.option << 3;                 // options 0 and 1 show as 0
    if (u.relative) b |= 0x80;
    return b;
  };

  SimUnit.prototype._frame = function (type) {
    var u = this.u, r = this._readings();
    var f = [0xFC + type].concat(encodeReading(r.left), encodeReading(r.right));
    if (type === 0) {
      var hz = Math.min(65535, this._measuredHz());
      f.push(hz >> 8, hz & 255, this._modeByte());
    } else if (type === 1) {
      if (u.allMuted) f.push(0, 0, 0); else f.push(u.freq, u.levelL, u.levelR);
    } else if (type === 2) {
      f = f.concat(encodeReading(u.reference), [u.range]);
    } else {
      var phase = this.mode === 'nosignal' || !r.present ? Math.floor(Math.random() * 256) : 100 + (Math.random() < 0.1 ? 1 : 0);
      f.push(u.input + (Date.now() < u.normalisingUntil ? 8 : 0), phase, u.countdown);
    }
    return f;
  };

  SimUnit.prototype._tick = function () {
    var u = this.u, now = Date.now();
    while (now - u.countdownAt >= COUNTDOWN_STEP_MS) {
      u.countdownAt += COUNTDOWN_STEP_MS;
      if (u.countdown > 0) u.countdown--;                       // what happens at zero was not observed; it just stops
    }
    var due = (now - this._lastTick) * FRAMES_PER_SECOND / 1000 + this._frameDebt;
    this._lastTick = now;
    if (!u.streaming || now < u.pausedUntil) { this._frameDebt = 0; return; }
    var count = Math.min(30, Math.floor(due)), out = [];
    this._frameDebt = due - Math.floor(due);
    for (var i = 0; i < count; i++) {
      out = out.concat(this._frame(u.nextType));
      u.nextType = (u.nextType + 1) & 3;
    }
    // Frames arrive split across read chunks on a real port. Do the same here.
    if (out.length > 5) { this._emit(out.slice(0, 5)); this._emit(out.slice(5)); }
    else if (out.length) this._emit(out);
  };

  // ---------- sequences: GUESSWORK that follows the documents (section 11) ----------
  var SEGMENT_SECONDS = { u: 5, v: 5, w: 5, s: 20, h: 5, l: 20, t: 24, f: 20 };
  SimUnit.prototype._runSequence = function () {
    var u = this.u, seconds = 0, self = this, segments = u.segments;
    if (!segments) return;
    for (var i = 0; i < segments.length; i++) seconds += SEGMENT_SECONDS[segments.charAt(i)] || 3;
    var ms = seconds * 1000 * this.sequenceTimeScale;
    u.sequenceFn = 6;                                           // GUESS: the mode byte shows function 6 (Seq) meanwhile
    u.sequenceUntil = Date.now() + ms;
    u.results = null;
    this._later(function () { u.results = self._makeResults(segments); }, ms);
  };

  function pad(text, width, right) {
    text = String(text);
    while (text.length < width) text = right ? text + ' ' : ' ' + text;
    return text;
  }
  function resultLine(title, left, right) { return pad(title, 8, false) + pad(left, 7) + '  ' + pad(right, 7); }

  SimUnit.prototype._makeResults = function (segments) {
    var lines = ['SIMULATED SEQUENCE TEST (invented data)', 'SOURCE ' + this.identity, 'SEGMENTS ' + segments + ' ' + segments, ''];
    var signal = this.mode === 'loopback', handle = 0;
    for (var i = 0; i < segments.length; i++) {
      var ch = segments.charAt(i);
      if (ch === 'n' || ch === 'm') {
        lines.push('TEST LEVEL [' + ch + '] 0dB', resultLine('', signal ? '-6.05' : '-53.10', signal ? '-6.03dBu' : '-53.20dBu'));
        lines.push('NOISE [' + ch + ']', resultLine('', signal ? '-76.9' : '-53.0', signal ? '-76.8' : '-53.1'));
      } else if (SEGMENT_SECONDS[ch] && 'uvws'.indexOf(ch) >= 0) {
        lines.push('FREQUENCY RESPONSE [' + ch + '] ' + (ch === 'v' ? '-10dB' : '0dB') + '^' + (handle + 1) + '^' + (handle + 2));
        lines.push(resultLine('100Hz', '+0.02', '+0.01'), resultLine('1kHz', '0.00', '0.00'), resultLine('10kHz', '-0.04', '-0.05'));
      } else if (ch === 'r' || ch === 'q') {
        lines.push('DISTORTION RESIDUE [' + ch + ']');
        (ch === 'r' ? ['-20dB', '0dB', '+8dB'] : ['+12dB', '+15dB', '+18dB']).forEach(function (level, k) {
          lines.push(resultLine(level, (-52 - k * 8).toFixed(1), (-51.5 - k * 8).toFixed(1)));
        });
      } else if (ch === 'c') {
        lines.push('CROSSTALK [c]', resultLine('100Hz', '-76.4', '-75.9'), resultLine('3.15kHz', '-76.1', '-75.2'), resultLine('10kHz', '-70.3', '-69.8'));
      } else if (ch === 'z') {
        lines.push('PHASE (mean) [z]', resultLine('1kHz', '-0d', ''), resultLine('10kHz', '-1d', ''));
      } else {
        lines.push('SEGMENT [' + ch + ']', resultLine('', '0.00', '0.00'));
      }
    }
    return lines.join('\r') + '\r';
  };

  SimUnit.prototype._sequenceResults = function () {
    var text = this.u.results;
    if (text === null) return;                                  // GUESS: nothing to send until a sequence has finished
    var out = [];
    for (var i = 0; i < text.length; i++) out.push(text.charCodeAt(i));
    this._reply(out);
  };

  // Follows the LA100 manual: start frequency, finish frequency and sample count as CR-terminated numbers,
  // then two bytes per sample, whole number then fraction, two's complement.
  SimUnit.prototype._sweepReply = function (n) {
    if (this.u.results === null || (n !== 1 && n !== 2)) return;
    var head = '20\r20000\r64\r', out = [], i;
    for (i = 0; i < head.length; i++) out.push(head.charCodeAt(i));
    for (i = 0; i < 64; i++) {
      var x = i / 63, db = -3 * Math.pow(2 * x - 1, 6) + (n === 2 ? -0.2 : 0) + 0.1 * Math.sin(x * 20);
      var word = Math.round(db * 256) & 0xFFFF;
      out.push(word >> 8, word & 255);
    }
    this._reply(out);
  };

  return { SimUnit: SimUnit };
})();
