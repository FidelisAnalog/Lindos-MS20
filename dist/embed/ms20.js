/* MS20 control panel. Built from src/ by build.js: edit the sources, not this file. */
(function (root) {
"use strict";

// ======== codec: src/codec/tables.js ========
'use strict';
/*
 * CODEC LAYER, part 1: the MS20's code tables.
 *
 * Pure data and pure functions. No I/O, no timers, no page.
 * Every value comes from ms20-protocol.md. The section is named beside each table.
 * If the unit proves a value wrong, fix ms20-protocol.md first, then this file.
 */
var MS20Tables = (function () {

  // ---------- Level: protocol section 6 ----------
  // dBu = (code - 200) / 2. Code 0 mutes.
  var LEVEL = {
    MUTE: 0,
    MIN: 20,            // -90 dBu, the lowest level generated [doc]
    ZERO: 200,          // 0 dBu
    MAX_SINGLE: 224,    // +12 dBu, maximum single-ended [doc]
    MAX: 236            // +18 dBu, maximum balanced [doc]. 251 to 255 are avoided.
  };
  function levelCodeToDbu(code) { return (code - 200) / 2; }
  function dbuToLevelCode(dbu) {
    var code = Math.round(dbu * 2) + 200;
    return Math.max(LEVEL.MIN, Math.min(LEVEL.MAX, code));
  }

  // ---------- Frequency: protocol section 6 ----------
  // Transcribed from Lindos's frequency sheet (an older MiniSonic sheet). Each row is the first code and the
  // nominal Hz for that code and the next three. The sheet has no row for code 20.
  var FREQ_ROWS = [
    [4, 4.0, 4.0, 4.0, 4.0], [8, 5.0, 5.0, 5.0, 5.0], [12, 6.3, 6.3, 6.3, 6.3], [16, 8.0, 8.0, 8.0, 8.0],
    [24, 12.5, 12.5, 12.5, 12.5], [28, 16.0, 16.0, 16.0, 16.0],
    [32, 20.0, 21.4, 22.3, 23.7], [36, 25.1, 27.2, 28.8, 30.6], [40, 31.6, 33.8, 36.0, 38.0],
    [44, 40.2, 42.8, 44.6, 47.2], [48, 50.0, 52.8, 55.8, 59.2], [52, 63.0, 66.4, 70.3, 74.6],
    [56, 79.4, 83.5, 89.6, 94.8], [60, 100.6, 107.3, 112.2, 117.6], [64, 123.6, 133.8, 141.4, 150.3],
    [68, 160.0, 171, 184, 191], [72, 199.2, 207, 227, 238], [76, 250, 264, 283, 300],
    [80, 315, 337, 355, 376], [84, 399, 425, 444, 488], [88, 508, 528, 558, 591],
    [92, 630, 673, 710, 751], [96, 798, 831, 868, 953], [100, 1001, 1055, 1116, 1184],
    [104, 1247, 1332, 1429, 1502], [108, 1627, 1723, 1830, 1890], [112, 2003, 2111, 2297, 2441],
    [116, 2503, 2639, 2790, 3005], [120, 3150, 3348, 3551, 3780], [124, 4021, 4272, 4464, 4735],
    [128, 5022, 5326, 5670, 5918], [132, 6300, 6510, 6930, 7560], [136, 8041, 8544, 8820, 9450],
    [140, 10080, 10710, 11340, 11970], [144, 12600, 13230, 13860, 15120], [148, 15750, 16380, 17640, 18900],
    [152, 20160, 21420, 22680, 23940], [156, 25200, 26460, 28350, 30240], [160, 31500, 34020, 36540, 38430],
    [164, 40320]
  ];
  // What this MS20 measured in [run2], by code. The sheet and the unit disagree at code 88 (sheet 508, unit 500),
  // so the sheet is only nominal at codes that are not in this list.
  var FREQ_MEASURED = {
    32: 19, 40: 31, 60: 100, 76: 250, 88: 500, 100: 1001, 101: 1055, 102: 1116, 103: 1183, 112: 2003,
    120: 3150, 128: 5022, 140: 10081, 152: 20162, 160: 31504, 164: 40324
  };
  var FREQ = { MUTE: 0, RESTORE: 1, KHZ1: 100, MIN: 4, MAX: 164 };

  var sineHz = {};        // code -> nominal Hz
  var sineCodes = [];     // the codes offered for stepping, in order
  FREQ_ROWS.forEach(function (row) {
    var first = row[0], i;
    for (i = 1; i < row.length; i++) sineHz[first + i - 1] = row[i];
    if (first < 32) sineCodes.push(first);      // below 20 Hz the four codes of a row are one frequency
    else for (i = 1; i < row.length; i++) sineCodes.push(first + i - 1);
  });

  // Special waveforms: protocol section 6 [doc]. Only 168, 190 and 200 were seen to be accepted, in [run1].
  var RINGTEST_CODES = [168, 172, 176, 180];
  var SQUARE_FIRST = 190;
  var SQUARE_HZ = [100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000,
    5000, 6300, 8000, 10000];

  function describeFrequencyCode(code) {
    if (code === 0) return { code: code, kind: 'mute', hz: null, label: 'Muted' };
    if (code === 1) return { code: code, kind: 'restore', hz: null, label: 'Restore saved frequency' };
    if (sineHz[code] !== undefined) {
      return { code: code, kind: 'sine', hz: sineHz[code], measuredHz: FREQ_MEASURED[code] || null, label: formatHz(sineHz[code]) };
    }
    if (RINGTEST_CODES.indexOf(code) >= 0) return { code: code, kind: 'ringtest', hz: null, label: 'RingTest ' + (RINGTEST_CODES.indexOf(code) + 1) };
    if (code >= SQUARE_FIRST && code < SQUARE_FIRST + SQUARE_HZ.length) {
      return { code: code, kind: 'square', hz: SQUARE_HZ[code - SQUARE_FIRST], label: 'Square ' + formatHz(SQUARE_HZ[code - SQUARE_FIRST]) };
    }
    return { code: code, kind: 'unknown', hz: null, label: 'Code ' + code };
  }

  function formatHz(hz) {
    if (hz < 1000) return String(hz) + ' Hz';
    var s = (hz / 1000).toFixed(hz >= 10000 ? 2 : 3);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s + ' kHz';
  }

  // The sine code whose nominal frequency is nearest, on a log scale.
  function nearestFrequencyCode(hz) {
    var best = sineCodes[0], bestD = Infinity;
    sineCodes.forEach(function (c) {
      var d = Math.abs(Math.log(hz / sineHz[c]));
      if (d < bestD) { bestD = d; best = c; }
    });
    return best;
  }

  // Step from a sine code. size 'third' moves to the next code that starts a row (a third of an octave),
  // size 'twelfth' moves one code. Returns the same code at either end of the table.
  function stepFrequencyCode(code, direction, size) {
    var i = sineCodes.indexOf(code);
    if (i < 0) i = sineCodes.indexOf(nearestSineCode(code));
    var d = direction < 0 ? -1 : 1;
    if (size === 'twelfth') { i = Math.max(0, Math.min(sineCodes.length - 1, i + d)); return sineCodes[i]; }
    for (var j = i + d; j >= 0 && j < sineCodes.length; j += d) if (sineCodes[j] % 4 === 0) return sineCodes[j];
    return sineCodes[i];
  }
  function nearestSineCode(code) {
    var best = sineCodes[0];
    sineCodes.forEach(function (c) { if (Math.abs(c - code) < Math.abs(best - code)) best = c; });
    return best;
  }

  // ---------- Input range: protocol section 7 ----------
  // dB = code - 100. Only multiples of 10 were tried. 110 is the highest the unit accepted.
  var RANGE = { MIN: 40, MAX: 110, STEP: 10 };
  function rangeCodeToDb(code) { return code - 100; }

  // ---------- Functions and the mode byte: protocol section 8 ----------
  // rightValid: false marks functions that measure one channel, where the right reading is not a result.
  var FUNCTIONS = [
    { n: 1, name: 'Level', rightValid: true, effect: '',
      options: [{ m: 1, label: 'Normal' }, { m: 2, label: 'Fast' }] },
    { n: 2, name: 'Noise', rightValid: false, effect: 'Mutes the generator.',
      options: [{ m: 1, label: 'Noise' }] },
    { n: 3, name: 'Crosstalk', rightValid: false, effect: 'Mutes the left output.',
      options: [{ m: 1, label: 'Crosstalk' }] },
    { n: 4, name: 'Distortion', rightValid: false, effect: 'Normalises itself to the fundamental.',
      options: [{ m: 1, label: 'Distortion' }] },
    { n: 5, name: 'PPM', rightValid: true, effect: '',
      options: [{ m: 1, label: 'Normal' }, { m: 2, label: 'Option 2' }, { m: 3, label: 'Option 3 (dual-speed, per the manual)' },
        { m: 4, label: 'Option 4 (moves the generator to 3150 Hz, input to left)' }] }
  ];
  function functionInfo(n) {
    for (var i = 0; i < FUNCTIONS.length; i++) if (FUNCTIONS[i].n === n) return FUNCTIONS[i];
    return null;
  }
  // Bits 0-2 function, bits 3-5 option (options 0 and 1 both show as 0), bit 7 relative reading.
  function decodeModeByte(b) {
    return { functionNumber: b & 7, optionBits: (b >> 3) & 7, relative: (b & 0x80) !== 0 };
  }

  // ---------- Sequences: protocol section 11 and the MS20 manual, sections 3.16 and 3.17 ----------
  // All [doc]. Nothing here has been sent to a unit. Durations are only given where the manual states one.
  var SEGMENTS = [
    { ch: 'n', name: 'Master segment', detail: 'Test level, normalise at 1 kHz, noise', master: true },
    { ch: 'm', name: 'Tape/FM master segment', detail: 'Test level, normalise at 400 Hz, noise, speed', master: true },
    { ch: 't', name: 'Test-tape intro', detail: '3.15 kHz, 10 kHz, 1 kHz for 8 s each, then as m', seconds: 24 },
    { ch: 'u', name: 'Sweep', detail: '20 Hz to 20 kHz at 0 dB', sweep: true, seconds: 5 },
    { ch: 'v', name: 'Tape sweep', detail: '20 Hz to 20 kHz at -10 dB', sweep: true, seconds: 5 },
    { ch: 'w', name: 'Wide sweep', detail: '40 Hz to 40 kHz at 0 dB', sweep: true, seconds: 5 },
    { ch: 's', name: 'Slow sweep', detail: '20 Hz to 20 kHz at 0 dB', sweep: true, seconds: 20 },
    { ch: 'r', name: 'Distortion residue', detail: '1 kHz at -20, 0, +8 dB' },
    { ch: 'q', name: 'Distortion residue, high', detail: '1 kHz at +12, +15, +18 dB. Runs r automatically.' },
    { ch: 'c', name: 'Crosstalk', detail: '100 Hz, 3.15 kHz, 10 kHz at 0 dB' },
    { ch: 'h', name: 'Headroom plot', detail: '1 kHz, 0 to +18 dB in 1 dB steps', seconds: 5 },
    { ch: 'l', name: 'Long noise plot', detail: 'Weighted noise, left channel', seconds: 20 },
    { ch: 'p', name: 'PPM tone bursts', detail: 'Inverse tone bursts' },
    { ch: 'y', name: '468-weighted tone bursts', detail: 'Inverse tone bursts' },
    { ch: 'b', name: 'Tone bursts', detail: '100, 10, 5, 1, 0.5 ms at 0 dB' },
    { ch: 'e', name: 'Flutter cal wobble', detail: 'Should read 1.1% IEC weighted' },
    { ch: 'f', name: 'Flutter test', detail: '3.15 kHz. Provisional in the manual.', seconds: 20 },
    { ch: 'i', name: 'Channel ident', detail: 'Repeats' },
    { ch: 'j', name: 'Lindos line-up', detail: 'Repeats' },
    { ch: 'g', name: 'GLITS', detail: 'Repeats' },
    { ch: 'z', name: 'Phase plot', detail: 'Valid above 1 kHz. Use with a sweep.', needsSweep: true }
  ];
  // Standard sequences, MS20 manual 3.16. They are sent as their segment letters, because how the number in
  // SQn is encoded is not stated anywhere.
  var STANDARD_SEQUENCES = [
    { n: 1, name: 'Sweep', segments: 'u' }, { n: 2, name: 'Broadcast test', segments: 'nurz' },
    { n: 3, name: 'Digital test', segments: 'nurqzh' }, { n: 4, name: 'Sound-card test', segments: 'nurqlhz' },
    { n: 5, name: 'Slow sweep', segments: 's' }, { n: 6, name: 'Tape/FM test', segments: 'mvrz' },
    { n: 8, name: 'Wideband sweep', segments: 'w' }, { n: 9, name: 'Headroom plot', segments: 'h' },
    { n: 10, name: 'Long noise plot', segments: 'l' }, { n: 11, name: 'Distortion segments', segments: 'rq' },
    { n: 12, name: 'PPM tone bursts', segments: 'p' }, { n: 13, name: 'Crosstalk', segments: 'c' }
  ];
  var SEQUENCE_MAX_SEGMENTS = 8;      // MS20 manual 3.11. The older command sheet says four or five.

  return {
    LEVEL: LEVEL, levelCodeToDbu: levelCodeToDbu, dbuToLevelCode: dbuToLevelCode,
    FREQ: FREQ, sineCodes: sineCodes, describeFrequencyCode: describeFrequencyCode, formatHz: formatHz,
    nearestFrequencyCode: nearestFrequencyCode, stepFrequencyCode: stepFrequencyCode,
    RINGTEST_CODES: RINGTEST_CODES, SQUARE_FIRST: SQUARE_FIRST, SQUARE_HZ: SQUARE_HZ,
    RANGE: RANGE, rangeCodeToDb: rangeCodeToDb,
    FUNCTIONS: FUNCTIONS, functionInfo: functionInfo, decodeModeByte: decodeModeByte,
    SEGMENTS: SEGMENTS, STANDARD_SEQUENCES: STANDARD_SEQUENCES, SEQUENCE_MAX_SEGMENTS: SEQUENCE_MAX_SEGMENTS
  };
})();

// ======== codec: src/codec/codec.js ========
'use strict';
/*
 * CODEC LAYER, part 2: commands into bytes, bytes into frames and replies.
 *
 * Pure. No I/O, no timers, no page. It can be run in Node against the log files.
 * Section numbers refer to ms20-protocol.md.
 */
var MS20Codec = (function () {

  var CR = 0x0D;
  var SYNC = 0xFC;          // frame type t starts with 0xFC + t (section 5)
  var FRAME_LENGTH = 8;

  function ascii(text) {
    var out = [];
    for (var i = 0; i < text.length; i++) out.push(text.charCodeAt(i) & 0xFF);
    return out;
  }
  function hex(bytes) {
    var s = [];
    for (var i = 0; i < bytes.length; i++) s.push((bytes[i] < 16 ? '0' : '') + bytes[i].toString(16).toUpperCase());
    return s.join(' ');
  }
  function printable(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += (bytes[i] >= 32 && bytes[i] < 127) ? String.fromCharCode(bytes[i]) : '.';
    return s;
  }
  function textOf(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) if (bytes[i] >= 32 && bytes[i] < 127) s += String.fromCharCode(bytes[i]);
    return s.trim();
  }

  // A raw argument is one binary byte. 13 is the same byte as the terminator, so it is never sent (section 2).
  function rawArg(value, what) {
    if (typeof value !== 'number' || value !== Math.floor(value) || value < 0 || value > 255) {
      throw new RangeError((what || 'argument') + ' must be a whole number from 0 to 255');
    }
    if (value === CR) throw new RangeError((what || 'argument') + ' 13 cannot be sent: it is the terminator byte');
    return value;
  }

  /*
   * Every command is described the same way:
   *   name         text for logs and the traffic view
   *   bytes        what goes on the wire, terminator included
   *   reply        what comes back: { kind: 'none' }
   *                                 { kind: 'line' }           ASCII up to CR
   *                                 { kind: 'raw', length: n } n binary bytes then CR
   *                                 { kind: 'frame', type: t } one frame of type t
   *                                 { kind: 'stream' }         frames start and keep coming
   *                                 { kind: 'quiet' }          unknown; whatever arrives until the line goes quiet
   *   stopsStream  true if the unit stops the continuous stream when it gets this (section 4, Queries)
   */
  function command(name, text, rawArgs, reply, stopsStream) {
    var bytes = ascii(text).concat(rawArgs || []);
    bytes.push(CR);
    return { name: name, bytes: bytes, reply: reply || { kind: 'none' }, stopsStream: !!stopsStream };
  }

  var commands = {
    // General (section 4)
    identify: function () { return command('ID?', 'ID?', null, { kind: 'line' }, true); },
    keepAlive: function () { return command('RT', 'RT'); },
    startStream: function () { return command('D8', 'D8', null, { kind: 'stream' }); },
    singleFrame: function (type) {
      if (!(type >= 0 && type <= 3)) throw new RangeError('frame type must be 0 to 3');
      return command('D' + type, 'D' + type, null, { kind: 'frame', type: type }, true);
    },
    reset: function (kind) {     // [doc], never sent to a unit
      if (kind !== 'total' && kind !== 'partial') throw new RangeError('reset kind must be total or partial');
      return command(kind === 'total' ? 'TR' : 'RS', kind === 'total' ? 'TR' : 'RS');
    },

    // Generator (section 4)
    setFrequencyCode: function (code) { return command('FC ' + code, 'FC', [rawArg(code, 'frequency code')]); },
    setLevelCode: function (code) { return command('LC ' + code, 'LC', [rawArg(code, 'level code')]); },
    setLeftLevelCode: function (code) { return command('LL ' + code, 'LL', [rawArg(code, 'level code')]); },
    setRightLevelCode: function (code) { return command('LR ' + code, 'LR', [rawArg(code, 'level code')]); },
    toneBurst: function (n) { return command('TB ' + n, 'TB', [rawArg(n, 'tone burst length')]); },

    // Measurement (section 4)
    // The option digit is always sent. With no digit the unit recalls that function's last option (section 8).
    setFunction: function (n, option) {
      if (!(n >= 0 && n <= 9) || n !== Math.floor(n)) throw new RangeError('function must be a digit');
      if (!(option >= 0 && option <= 9) || option !== Math.floor(option)) throw new RangeError('the option digit is required');
      return command('FN' + n + option, 'FN' + n + option);
    },
    autorange: function () { return command('AR', 'AR'); },
    setRangeCode: function (code) { return command('RN ' + code, 'RN', [rawArg(code, 'range code')]); },
    setInputChannel: function (channel) {
      var digit = { left: '1', right: '2', both: '0' }[channel];
      if (!digit) throw new RangeError('input channel must be left, right or both');
      return command('IC' + digit, 'IC' + digit);
    },
    normalise: function () { return command('NL', 'NL'); },
    relativeOn: function () { return command('RL', 'RL'); },
    relativeOff: function () { return command('RL0', 'RL0'); },
    slowFrequency: function () { return command('LF', 'LF'); },

    // Queries (section 4). Each one stops the stream. P? and E? never reply, so they are not offered.
    queryLevel: function () { return command('L?', 'L?', null, { kind: 'line' }, true); },
    queryFrequency: function () { return command('F?', 'F?', null, { kind: 'line' }, true); },
    queryRange: function () { return command('R?', 'R?', null, { kind: 'raw', length: 1 }, true); },
    queryReference: function () { return command('O?', 'O?', null, { kind: 'raw', length: 2 }, true); },

    // Sequences (section 11). All [doc]: none of these has been sent to a unit.
    // `encoding` is 'digit' (an ASCII digit) or 'raw' (one binary byte) where the documents do not say which.
    clearSegments: function () { return command('SG0', 'SG0'); },
    addSegment: function (ch) {
      if (typeof ch !== 'string' || !/^[A-Za-z]$/.test(ch)) throw new RangeError('a segment is one letter');
      return command('SG' + ch, 'SG' + ch);
    },
    runSequence: function (n, encoding) {
      return encoding === 'raw' ? command('SQ ' + n, 'SQ', [rawArg(n, 'sequence number')]) : command('SQ' + n, 'SQ' + n);
    },
    readSequenceResults: function () { return command('SR?', 'SR?', null, { kind: 'quiet', binary: true }, true); },
    readSweep: function (n, encoding) {
      return encoding === 'raw' ? command('S? ' + n, 'S?', [rawArg(n, 'graph number')], { kind: 'quiet', binary: true }, true)
        : command('S?' + n, 'S?' + n, null, { kind: 'quiet', binary: true }, true);
    },

    // Whatever the raw command box asks for: text as typed, then hex bytes, then CR if wanted.
    raw: function (text, extraBytes, addCr) {
      var bytes = ascii(text || '').concat(extraBytes || []);
      if (addCr) bytes.push(CR);
      var label = (text || '') + (extraBytes && extraBytes.length ? ' [' + hex(extraBytes) + ']' : '');
      var stops = /\?/.test(text || '') || /^D[0-3]$/.test(text || '');
      return { name: label || '(empty)', bytes: bytes, reply: { kind: 'quiet' }, stopsStream: stops };
    }
  };

  // "64" or "64 0d" or "640D" into bytes. Throws on anything that is not hex.
  function parseHex(text) {
    var clean = (text || '').replace(/[\s,]+/g, '');
    if (clean === '') return [];
    if (!/^([0-9a-fA-F]{2})+$/.test(clean)) throw new RangeError('hex bytes are pairs of 0-9 and A-F');
    var out = [];
    for (var i = 0; i < clean.length; i += 2) out.push(parseInt(clean.substr(i, 2), 16));
    return out;
  }

  // ---------- frames (section 5) ----------
  function readingDb(high, low) { return high + low / 256 - 100; }

  function decodeFrame(b) {
    var type = b[0] - SYNC;
    var f = { type: type, left: readingDb(b[1], b[2]), right: readingDb(b[3], b[4]), bytes: b.slice(0, FRAME_LENGTH) };
    if (type === 0) {
      f.measuredHz = b[5] * 256 + b[6];
      f.modeByte = b[7];
      var mode = MS20Tables.decodeModeByte(b[7]);
      f.functionNumber = mode.functionNumber;
      f.optionBits = mode.optionBits;
      f.relative = mode.relative;
    } else if (type === 1) {
      f.frequencyCode = b[5];
      f.leftLevelCode = b[6];
      f.rightLevelCode = b[7];
    } else if (type === 2) {
      f.referenceDb = readingDb(b[5], b[6]);
      f.rangeCode = b[7];
    } else {
      f.inputByte = b[5];
      f.normalising = (b[5] & 8) !== 0;               // 8 is added while normalising
      f.inputChannel = ['left', 'right', 'both'][b[5] & 7] || 'unknown';
      f.phaseByte = b[6];
      f.phaseDegrees = (b[6] - 100) * 2;              // unconfirmed scale: only 100 (zero) has been observed with signal
      f.countdown = b[7];
    }
    return f;
  }

  // ---------- replies (section 4, Queries, and section 3) ----------
  function stripCr(bytes) {
    var out = [];
    for (var i = 0; i < bytes.length; i++) { if (bytes[i] === CR) break; out.push(bytes[i]); }
    return out;
  }
  function parseLevelReply(bytes) {          // "-06.06" CR
    var t = textOf(stripCr(bytes));
    return /^[+-]?\d+\.\d+$/.test(t) ? parseFloat(t) : null;
  }
  function parseFrequencyReply(bytes) {      // "01001.0" CR. The documents say BCD; it is ASCII.
    var t = textOf(stripCr(bytes));
    return /^\d+\.\d+$/.test(t) ? parseFloat(t) : null;
  }
  function parseRangeReply(bytes) {          // one raw byte then CR
    return bytes.length >= 1 ? bytes[0] : null;
  }
  function parseReferenceReply(bytes) {      // two raw bytes then CR, as in the type 2 frame
    return bytes.length >= 2 ? readingDb(bytes[0], bytes[1]) : null;
  }
  function parseIdentity(bytes) {            // "0152 MS20 V1.4" CR: serial, model, firmware version
    var t = textOf(stripCr(bytes));
    var m = /^(\S+)\s+(\S+)(?:\s+(\S+))?/.exec(t);
    if (!m) return null;
    return { text: t, serial: m[1], model: m[2], version: m[3] || '', isMS20: /MS20/.test(t) };
  }
  // Finds an identity line anywhere in a run of bytes, for a log being played back.
  function findIdentity(bytes) {
    var text = '';
    for (var i = 0; i < bytes.length; i++) text += (bytes[i] >= 32 && bytes[i] < 127) ? String.fromCharCode(bytes[i]) : '\n';
    var m = /(\d{2,6} +MS20 +V\d+(?:\.\d+)*)\n/.exec(text);
    return m ? parseIdentity(ascii(m[1])) : null;
  }

  // Distortion as a percentage of the fundamental (section 8).
  function dbToPercent(db) { return 100 * Math.pow(10, db / 20); }

  /*
   * Receiver: splits the bytes coming from the unit into frames and everything else.
   *
   * Frames are found by position, not by value: data bytes can equal the sync values (section 5). Once locked,
   * the next frame is expected exactly 8 bytes on, with the next type in the order 0, 1, 2, 3. Lock is lost the
   * moment the byte at that position is not the expected sync byte, which is what the start of a reply looks like.
   *
   * To gain lock without help, a sync byte must be followed 8 bytes later by the next sync byte. Two hints from
   * the Device cover the cases that rule cannot:
   *   expectFrames(true)  a frame was asked for (D0-D3, D8): take the next sync byte on trust
   *   expectRaw(n)        a binary reply of n bytes and a CR is due: take it without looking for frames in it
   *
   * push(bytes) returns a list of events:
   *   { kind: 'frame', frame, startsRun }   a decoded frame. startsRun is true for the first frame after
   *                                gaining lock; within a run the types always follow 0, 1, 2, 3.
   *   { kind: 'raw', bytes }       the binary reply asked for with expectRaw
   *   { kind: 'bytes', bytes }     anything else, in arrival order (ASCII replies, strays)
   */
  function Receiver() {
    this.buffer = [];
    this.locked = false;
    this.nextType = 0;
    this.rawWanted = 0;
    this.trustNextSync = false;
    this.binary = false;
    this.fresh = false;
  }
  Receiver.prototype.expectRaw = function (n) { this.rawWanted = n > 0 ? n + 1 : 0; };
  Receiver.prototype.expectFrames = function (on) { this.trustNextSync = !!on; };
  // While on, and not locked to a stream, nothing is treated as a frame. For a long binary reply such as sweep
  // data, where any byte value can turn up.
  Receiver.prototype.expectBinary = function (on) { this.binary = !!on; };
  Receiver.prototype.push = function (bytes) {
    var buf = this.buffer, out = [], stray = [], i;
    for (i = 0; i < bytes.length; i++) buf.push(bytes[i]);
    function flushStray() { if (stray.length) { out.push({ kind: 'bytes', bytes: stray }); stray = []; } }
    for (;;) {
      if (!buf.length) break;
      if (this.locked) {
        if (buf[0] !== SYNC + this.nextType) { this.locked = false; continue; }
        if (buf.length < FRAME_LENGTH) break;
        flushStray();
        out.push({ kind: 'frame', frame: decodeFrame(buf.splice(0, FRAME_LENGTH)), startsRun: this.fresh });
        this.fresh = false;
        this.nextType = (this.nextType + 1) & 3;
        continue;
      }
      if (this.rawWanted) {
        if (buf.length < this.rawWanted) break;
        flushStray();
        out.push({ kind: 'raw', bytes: buf.splice(0, this.rawWanted) });
        this.rawWanted = 0;
        continue;
      }
      if (buf[0] >= SYNC && !this.binary) {
        if (this.trustNextSync) {
          if (buf.length < FRAME_LENGTH) break;
          this.locked = true; this.fresh = true; this.nextType = buf[0] - SYNC;
          continue;
        }
        if (buf.length < FRAME_LENGTH + 1) break;
        if (buf[FRAME_LENGTH] === SYNC + ((buf[0] - SYNC + 1) & 3)) {
          this.locked = true; this.fresh = true; this.nextType = buf[0] - SYNC;
          continue;
        }
      }
      stray.push(buf.shift());
    }
    flushStray();
    return out;
  };
  // Gives up waiting: hands back whatever is held as plain bytes and drops lock and hints.
  Receiver.prototype.flush = function () {
    var held = this.buffer.splice(0, this.buffer.length);
    this.locked = false; this.rawWanted = 0;
    return held.length ? [{ kind: 'bytes', bytes: held }] : [];
  };
  Receiver.prototype.reset = function () {
    this.buffer.length = 0; this.locked = false; this.nextType = 0; this.rawWanted = 0; this.trustNextSync = false;
    this.binary = false;
  };

  return {
    CR: CR, SYNC: SYNC, FRAME_LENGTH: FRAME_LENGTH,
    ascii: ascii, hex: hex, printable: printable, textOf: textOf, parseHex: parseHex,
    commands: commands,
    decodeFrame: decodeFrame, readingDb: readingDb,
    parseLevelReply: parseLevelReply, parseFrequencyReply: parseFrequencyReply, parseRangeReply: parseRangeReply,
    parseReferenceReply: parseReferenceReply, parseIdentity: parseIdentity, findIdentity: findIdentity,
    dbToPercent: dbToPercent,
    Receiver: Receiver
  };
})();

// ======== transport: src/transport/webserial.js ========
'use strict';
/*
 * TRANSPORT LAYER: the byte pipe.
 *
 * This layer knows nothing about the MS20. It opens a port with the settings it is given, passes bytes each way
 * and reports line signals. The Device layer runs unchanged against anything that presents this interface:
 *
 *   info                 { kind, label, passive }   passive: true means nothing answers what is written
 *   open(settings)       Promise. settings: { baudRate, dataBits, stopBits, parity, flowControl, dtr, rts }
 *   close()              Promise
 *   write(bytes)         Promise. bytes: array of numbers or Uint8Array
 *   getSignals()         Promise of { cts, dsr, dcd, ri } or null if not available
 *   onData               set by the user of the transport: function (Uint8Array)
 *   onClose              set by the user of the transport: function (reason), called if the pipe is lost
 *   onStatus             optional, set by the user: function ({ note, position, duration, finished })
 *
 * The simulated unit (src/sim/sim-unit.js) and the log player (src/sim/log-player.js) present the same interface.
 */
var MS20WebSerial = (function () {

  function supported() {
    return typeof navigator !== 'undefined' && !!navigator.serial;
  }

  // Shows the browser's port chooser. Must be called from a click or other user action.
  function request() {
    if (!supported()) return Promise.reject(new Error('This browser cannot use serial ports. Use Chrome or Edge.'));
    return navigator.serial.requestPort().then(function (port) { return new WebSerialTransport(port); });
  }

  function WebSerialTransport(port) {
    this.port = port;
    this.onData = null;
    this.onClose = null;
    this.onStatus = null;
    this._reader = null;
    this._reading = false;
    this._readLoopDone = null;
    this._open = false;
    var label = 'Serial port';
    try {
      var pi = port.getInfo ? port.getInfo() : {};
      if (pi && pi.usbVendorId !== undefined) {
        label += ' (USB ' + ('0000' + pi.usbVendorId.toString(16)).slice(-4) + ':' + ('0000' + (pi.usbProductId || 0).toString(16)).slice(-4) + ')';
      }
    } catch (e) { /* the label is only for display */ }
    this.info = { kind: 'serial', label: label, passive: false };
  }

  WebSerialTransport.prototype.open = async function (settings) {
    await this.port.open({
      baudRate: settings.baudRate, dataBits: settings.dataBits, stopBits: settings.stopBits,
      parity: settings.parity, flowControl: settings.flowControl, bufferSize: 65536
    });
    this._open = true;
    try {
      await this.port.setSignals({ dataTerminalReady: !!settings.dtr, requestToSend: !!settings.rts });
    } catch (e) { /* some adapters refuse; the unit answered with either line off */ }
    this._reading = true;
    this._readLoopDone = this._readLoop();
  };

  // A read error (break, framing, overrun) ends one reader but not the port, so a new reader is taken and
  // reading carries on. The port is gone when it no longer has a readable stream.
  WebSerialTransport.prototype._readLoop = async function () {
    var errors = 0;
    while (this.port.readable && this._reading) {
      this._reader = this.port.readable.getReader();
      try {
        for (;;) {
          var r = await this._reader.read();
          if (r.done) break;
          if (r.value && r.value.length && this.onData) this.onData(r.value);
        }
      } catch (e) {
        errors++;
        if (errors > 40) this._reading = false;
        await new Promise(function (res) { setTimeout(res, 5); });
      } finally {
        try { this._reader.releaseLock(); } catch (e) { /* already released */ }
        this._reader = null;
      }
    }
    if (this._reading || errors > 40) {
      this._reading = false;
      if (this._open && this.onClose) this.onClose(errors > 40 ? 'Too many read errors on the serial port.' : 'The serial port was disconnected.');
    }
  };

  WebSerialTransport.prototype.write = async function (bytes) {
    if (!this._open || !this.port.writable) throw new Error('The serial port is not open.');
    var writer = this.port.writable.getWriter();
    try { await writer.write(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); }
    finally { writer.releaseLock(); }
  };

  WebSerialTransport.prototype.getSignals = async function () {
    try {
      var s = await this.port.getSignals();
      return { cts: !!s.clearToSend, dsr: !!s.dataSetReady, dcd: !!s.dataCarrierDetect, ri: !!s.ringIndicator };
    } catch (e) { return null; }
  };

  WebSerialTransport.prototype.close = async function () {
    if (!this._open) return;
    this._open = false;
    this._reading = false;
    try { if (this._reader) await this._reader.cancel(); } catch (e) { /* closing anyway */ }
    try { await this._readLoopDone; } catch (e) { /* closing anyway */ }
    try { await this.port.close(); } catch (e) { /* closing anyway */ }
  };

  return { supported: supported, request: request, WebSerialTransport: WebSerialTransport };
})();

// ======== sim: src/sim/sim-unit.js ========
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
    var l = toneOn && u.levelL ? (u.levelL - 200) / 2 - 6.05 + noise(0.02) : -76.9 + noise(0.3);
    var r = toneOn && u.levelR ? (u.levelR - 200) / 2 - 6.03 + noise(0.02) : -76.9 + noise(0.3);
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

// ======== sim: src/sim/log-player.js ========
'use strict';
/*
 * LOG PLAYER: plays the received bytes of a test log back at their recorded times.
 *
 * It presents the Transport interface (see src/transport/webserial.js) and is passive: nothing answers what is
 * written to it, so the Device layer sends nothing and only decodes. It is the quickest way to see real data
 * from the unit on screen.
 *
 * The log format is in ms20-protocol.md section 14. Captures saved by the app use the same format.
 * Nothing is fetched: the caller hands in the text of a file the user picked.
 */
var MS20LogPlayer = (function () {

  // Text of a log into { header: [text], events: [{ t, kind: 'tx' | 'rx' | 'mark', bytes | text }], duration }.
  function parseLog(text) {
    var header = [], events = [], lines = text.split(/\r?\n/), m, duration = 0;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (line.charAt(0) === '#') { header.push(line.replace(/^#\s?/, '')); continue; }
      m = /^\s*(\d+(?:\.\d+)?) (TX|RX) ([0-9A-Fa-f ]*?) \|/.exec(line);
      if (m) {
        var bytes = m[3].trim() === '' ? [] : m[3].trim().split(/\s+/).map(function (h) { return parseInt(h, 16); });
        events.push({ t: parseFloat(m[1]), kind: m[2] === 'TX' ? 'tx' : 'rx', bytes: bytes });
        duration = parseFloat(m[1]);
        continue;
      }
      m = /^\s*(\d+(?:\.\d+)?) -- (.*)$/.exec(line);
      if (m) { events.push({ t: parseFloat(m[1]), kind: 'mark', text: m[2] }); duration = parseFloat(m[1]); }
    }
    return { header: header, events: events, duration: duration };
  }

  // options: speed (1 is real time), label (shown as the source)
  function LogPlayer(text, options) {
    options = options || {};
    this.log = parseLog(text);
    this.speed = options.speed > 0 ? options.speed : 1;
    this.info = { kind: 'log', label: options.label || 'Recorded log', passive: true };
    this.onData = null; this.onClose = null; this.onStatus = null;
    this._timer = null;
    this._index = 0;
    this._position = 0;
    this._note = '';
  }

  LogPlayer.prototype.open = function () {
    if (!this.log.events.length) return Promise.reject(new Error('That file has no log lines in it.'));
    var self = this, last = Date.now();
    this._index = 0; this._position = 0;
    this._timer = setInterval(function () {
      var now = Date.now();
      self._advance((now - last) / 1000 * self.speed);
      last = now;
    }, 20);
    return Promise.resolve();
  };

  LogPlayer.prototype._advance = function (seconds) {
    var events = this.log.events;
    this._position += seconds;
    while (this._index < events.length && events[this._index].t <= this._position) {
      var ev = events[this._index++];
      if (ev.kind === 'rx' && this.onData) this.onData(new Uint8Array(ev.bytes));
      else if (ev.kind === 'mark') this._note = ev.text;
    }
    var finished = this._index >= events.length;
    if (finished) { clearInterval(this._timer); this._timer = null; }
    if (this.onStatus) {
      this.onStatus({ note: this._note, position: Math.min(this._position, this.log.duration), duration: this.log.duration, finished: finished });
    }
  };

  LogPlayer.prototype.write = function () { return Promise.resolve(); };       // nothing is listening
  LogPlayer.prototype.getSignals = function () { return Promise.resolve(null); };
  LogPlayer.prototype.close = function () {
    clearInterval(this._timer); this._timer = null;
    return Promise.resolve();
  };

  return { LogPlayer: LogPlayer, parseLog: parseLog };
})();

// ======== device: src/device/device.js ========
'use strict';
/*
 * DEVICE LAYER: the MS20 as an object.
 *
 * Owns connect and identify, the keep-alive, the command queue, the stream and the unit's current state.
 * It exposes intent ("set frequency", "mute", "set range") and a state object to subscribe to. Callers never
 * build a command and never see a frame. It knows nothing about the page.
 *
 * Every quirk of the unit lives in this file. Each is marked QUIRK with its section in ms20-protocol.md.
 */
var MS20Device = (function () {
  var T = MS20Tables, C = MS20Codec;

  // QUIRK (section 1): line settings.
  var LINE = { baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none', dtr: true, rts: true };

  var TIMING = {
    listenOnOpenMs: 250,        // how long to listen for a stream that is already running
    streamingBytes: 20,         // more than this many bytes in that time means the unit is streaming
    replyTimeoutMs: 700,        // longest wait for a reply or a frame
    quietFirstMs: 700,          // 'quiet' replies: longest wait for the first byte
    quietGapMs: 250,            // 'quiet' replies: the reply is over when nothing has come for this long
    quietMaxMs: 4000,           // 'quiet' replies: never wait longer than this
    commandGapMs: 40,           // pause after a command that has no reply
    keepAliveMs: 10000,         // QUIRK (section 9): RT every 10 seconds, as Lin4WinXP does
    watchdogMs: 1000,           // no frame for this long while the stream should run means it has stopped
    tickMs: 250,
    settleFrames: 12,           // QUIRK (section 5): readings are wrong for a few frames after the range changes
    rangeConfirmMs: 500,        // how long to wait for the frames to show a range that was asked for
    lowSignalDb: -40,           // QUIRK (section 5): below about this, frequency and phase are noise
    clipAboveRangeDb: 9.5       // 0 dBu on the -20 range clipped at about -10 (section 5). One observation.
  };

  function blankState() {
    return {
      connection: 'disconnected',     // disconnected, connecting, connected, closing
      error: null,                    // why the last connection ended or failed, if it did
      transport: null,                // { kind, label, passive }
      readOnly: false,                // true when nothing answers (a log being played)
      playback: null,                 // { note, position, duration, finished } from a log player
      identity: null,                 // { text, serial, model, version }
      busy: null,                     // name of a long operation that has the link (a sequence)
      stream: { wanted: false, running: false, frames: 0, rate: 0, restarts: 0, lastRestartAt: null },
      countdown: null,                // power-down countdown byte (section 9)
      generator: {
        frequencyCode: null, frequency: null, leftLevelCode: null, rightLevelCode: null,
        leftDbu: null, rightDbu: null, toneOff: null, leftOn: null, rightOn: null, muted: null,
        matchesIntent: true, reason: '',
        intent: { frequencyCode: T.FREQ.KHZ1, levelCode: T.LEVEL.ZERO, leftOn: true, rightOn: true, muted: false, known: false }
      },
      measurement: {
        functionNumber: null, functionName: '', option: null, modeByte: null, relative: null,
        rangeCode: null, rangeDb: null, autorange: null,      // autorange is not in the frames: null means not known
        inputChannel: null, normalising: false, referenceDb: null, rangeNote: ''
      },
      readings: {
        left: null, right: null, leftValid: false, rightValid: false, settling: false,
        frequencyHz: null, phaseByte: null, phaseDegrees: null, signalValid: false,
        distortionPercent: null, overloadSuspected: false, relative: false
      }
    };
  }

  function Device() {
    this.state = blankState();
    this.transport = null;
    this._rx = new C.Receiver();
    this._listeners = { state: [], traffic: [], frame: [], bytes: [] };
    this._queue = [];
    this._current = null;
    this._pumping = false;
    this._lastFrameAt = 0;
    this._frameTypeAt = [0, 0, 0, 0];
    this._settleLeft = 0;
    this._sentOption = {};            // function number -> option digit last sent from here
    this._keepAliveTimer = null;
    this._tickTimer = null;
    this._rateMark = { at: 0, frames: 0 };
    this._exclusive = null;
    this._capture = null;
    this._t0 = Date.now();
    this._afterBurst = false;
    this._openBytes = 0;
    this._generation = 0;
    this._lastDataAt = 0;
    this._lastStartAt = 0;
  }

  // ---------- subscriptions ----------
  // on('state', fn)    fn(state) after anything in the state changes
  // on('traffic', fn)  fn({ dir: 'tx' | 'rx', bytes, hex, text, name, at }) for commands sent and non-frame
  //                    bytes received
  // on('frame', fn)    fn(frame) for every decoded frame
  // on('bytes', fn)    fn(bytes) for non-frame bytes that no command was waiting for
  // Returns a function that removes the subscription.
  Device.prototype.on = function (event, fn) {
    var list = this._listeners[event];
    if (!list) throw new Error('unknown event ' + event);
    list.push(fn);
    return function () { var i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
  };
  Device.prototype._emit = function (event, value) {
    var list = this._listeners[event].slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](value); } catch (e) { if (typeof console !== 'undefined') console.error(e); }
    }
  };
  Device.prototype._changed = function () { this._emit('state', this.state); };

  // Resolves when test(state) is true, or rejects after timeoutMs.
  Device.prototype.waitFor = function (test, timeoutMs) {
    var self = this;
    return new Promise(function (resolve, reject) {
      if (test(self.state)) { resolve(self.state); return; }
      var off = self.on('state', function (s) {
        if (test(s)) { clearTimeout(timer); off(); resolve(s); }
      });
      var timer = setTimeout(function () { off(); reject(new Error('timed out waiting for the unit')); }, timeoutMs || 2000);
    });
  };

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // ---------- connect and disconnect ----------
  Device.prototype.connect = async function (transport) {
    if (this.state.connection !== 'disconnected') throw new Error('Already connected.');
    var self = this, s = this.state = blankState();
    var generation = ++this._generation;
    this.transport = transport;
    this._rx.reset();
    this._queue = []; this._current = null; this._sentOption = {}; this._settleLeft = 0; this._afterBurst = false;
    this._openBytes = 0; this._lastFrameAt = 0; this._frameTypeAt = [0, 0, 0, 0]; this._strayTail = [];
    s.connection = 'connecting';
    s.transport = { kind: transport.info.kind, label: transport.info.label, passive: !!transport.info.passive };
    s.readOnly = !!transport.info.passive;
    this._changed();

    transport.onData = function (bytes) { if (generation === self._generation) self._onData(bytes); };
    transport.onClose = function (reason) { if (generation === self._generation) self._lost(reason); };
    transport.onStatus = function (status) {
      if (generation !== self._generation) return;
      self.state.playback = status; self._changed();
    };

    try {
      await transport.open(LINE);
      this._startTick();
      if (s.readOnly) {
        // Nothing answers, so nothing is sent. The frames carry everything there is to show.
        s.connection = 'connected';
        this._changed();
        return;
      }

      // QUIRK (sections 3, 5): if bytes are already arriving, the unit is streaming. Stop it with D0 first.
      await sleep(TIMING.listenOnOpenMs);
      if (this._openBytes > TIMING.streamingBytes) {
        await this._send(C.commands.singleFrame(0));
        await sleep(300);
      }
      this._flushReceiver();

      // QUIRK (section 3): identify with ID?. A reply containing MS20 is the unit.
      var identity = null, lastText = '';
      for (var attempt = 0; attempt < 3 && !identity; attempt++) {
        var r = await this._send(C.commands.identify());
        var parsed = r.bytes.length ? C.parseIdentity(r.bytes) : null;
        if (parsed) { lastText = parsed.text; if (parsed.isMS20) identity = parsed; }
        else if (r.bytes.length) lastText = C.printable(r.bytes);
      }
      if (!identity) {
        throw new Error(lastText ? 'The device answered "' + lastText + '", which is not an MS20.'
          : 'No reply to ID?. Check that the unit is on, the lead is connected and the right port was chosen.');
      }
      s.identity = { text: identity.text, serial: identity.serial, model: identity.model, version: identity.version };

      // QUIRK (section 5): read the unit's settings before changing anything, with single frames D0 to D3.
      // Nothing is forced on connect: no function, level or frequency is sent.
      for (var type = 0; type < 4; type++) {
        var got = await this._send(C.commands.singleFrame(type));
        if (got.timedOut) got = await this._send(C.commands.singleFrame(type));
        if (got.timedOut) throw new Error('The unit identified itself but did not return its settings (frame type ' + type + ').');
      }
      this._seedIntent();

      await this._send(C.commands.keepAlive());
      this._keepAliveTimer = setInterval(function () { self._keepAlive(); }, TIMING.keepAliveMs);

      s.stream.wanted = true;
      await this._send(C.commands.startStream());
      s.connection = 'connected';
      this._changed();
    } catch (e) {
      if (generation === this._generation) await this._teardown(e && e.message ? e.message : String(e));
      throw e;
    }
  };

  // QUIRK (handoff item 16): on disconnect send D0 and close. The unit's settings are left as they are.
  Device.prototype.disconnect = async function () {
    if (this.state.connection === 'disconnected' || this.state.connection === 'closing') return;
    var live = this.state.connection === 'connected' && !this.state.readOnly;
    this.state.connection = 'closing';
    this.state.stream.wanted = false;
    this._changed();
    if (live) {
      try { await this._send(C.commands.singleFrame(0), { timeoutMs: 300 }); } catch (e) { /* closing anyway */ }
    }
    await this._teardown(null);
  };

  Device.prototype._teardown = async function (error) {
    this._generation++;
    clearInterval(this._keepAliveTimer); this._keepAliveTimer = null;
    clearInterval(this._tickTimer); this._tickTimer = null;
    this._failQueue(new Error(error || 'Disconnected.'));
    var transport = this.transport;
    this.transport = null;
    if (transport) { try { await transport.close(); } catch (e) { /* closing anyway */ } }
    var fresh = blankState();
    fresh.error = error;
    this.state = fresh;
    this._exclusive = null;
    this._changed();
  };

  Device.prototype._lost = function (reason) {
    if (this.state.connection === 'disconnected') return;
    this._teardown(reason || 'The connection was lost.');
  };

  Device.prototype._failQueue = function (error) {
    var pending = this._queue.splice(0, this._queue.length);
    if (this._current) { pending.unshift(this._current); this._finish(this._current, null, error); }
    pending.forEach(function (item) { if (!item.done) { item.done = true; item.reject(error); } });
  };

  // ---------- the command queue ----------
  // QUIRK (handoff item 5): one command in flight at a time.
  // Resolves with { bytes, timedOut, frame }: the reply bytes without the CR, whether the wait ran out, and
  // the frame for a command that asks for one.
  Device.prototype._send = function (cmd, options) {
    var self = this;
    return new Promise(function (resolve, reject) {
      if (!self.transport) { reject(new Error('Not connected.')); return; }
      var item = { cmd: cmd, options: options || {}, resolve: resolve, reject: reject, rx: [], frame: null, done: false };
      if (item.options.front) self._queue.unshift(item); else self._queue.push(item);
      self._pump();
    });
  };

  Device.prototype._pump = function () {
    if (this._pumping || this._current || !this._queue.length || !this.transport) return;
    var self = this, item = this._queue.shift(), reply = item.cmd.reply, rx = this._rx;
    this._current = item;
    this._pumping = true;
    item.startedAt = Date.now();
    if (reply.kind === 'raw') rx.expectRaw(reply.length);
    if (reply.kind === 'frame' || reply.kind === 'stream') rx.expectFrames(true);
    if (reply.kind === 'quiet' && reply.binary) rx.expectBinary(true);
    if (reply.kind === 'stream') this._lastStartAt = Date.now();
    this._traffic('tx', item.cmd.bytes, item.cmd.name);
    this.transport.write(item.cmd.bytes).then(function () {
      self._pumping = false;
      if (item.done) return;
      item.writtenAt = Date.now();
      if (reply.kind === 'none') {
        item.timer = setTimeout(function () { self._finish(item, { bytes: [], timedOut: false, frame: null }); }, TIMING.commandGapMs);
      } else if (reply.kind === 'quiet') {
        item.timer = setInterval(function () { self._checkQuiet(item); }, 25);
      } else {
        item.timer = setTimeout(function () {
          self._finish(item, { bytes: item.rx.slice(), timedOut: true, frame: null });
        }, item.options.timeoutMs || TIMING.replyTimeoutMs);
      }
    }, function (e) {
      self._pumping = false;
      self._finish(item, null, e);
      self._lost('Writing to the port failed: ' + (e && e.message ? e.message : e));
    });
  };

  Device.prototype._checkQuiet = function (item) {
    var o = item.options, now = Date.now();
    var first = o.firstMs || TIMING.quietFirstMs, gap = o.gapMs || TIMING.quietGapMs, max = o.maxMs || TIMING.quietMaxMs;
    var since = now - item.writtenAt;
    if (item.rx.length ? (now - item.lastRxAt > gap || since > max) : since > first) {
      var held = this._releaseHeld();
      for (var i = 0; i < held.length; i++) item.rx = item.rx.concat(held[i].bytes);
      this._finish(item, { bytes: item.rx.slice(), timedOut: item.rx.length === 0, frame: null });
    }
  };

  Device.prototype._finish = function (item, result, error) {
    if (item.done) return;
    item.done = true;
    clearTimeout(item.timer); clearInterval(item.timer);
    var reply = item.cmd.reply, rx = this._rx;
    if (reply.kind === 'raw') rx.expectRaw(0);
    if (reply.kind === 'frame' || reply.kind === 'stream') rx.expectFrames(false);
    if (reply.kind === 'quiet') rx.expectBinary(false);
    if (result && result.timedOut && reply.kind !== 'quiet') this._flushReceiver();
    if (this._current === item) this._current = null;
    // QUIRK (section 4, Queries): any query stops the stream. Start it again straight after the reply.
    if (!error && item.cmd.stopsStream && this.state.stream.wanted && !this._exclusive && this.transport) {
      this._send(C.commands.startStream(), { front: true }).catch(function () { /* reported by the watchdog */ });
    }
    if (error) item.reject(error); else item.resolve(result);
    this._pump();
  };

  // Bytes the receiver is holding while it waits to see whether they start a frame. They are let go when it
  // is not locked to a stream, or when the line has been silent long enough that no more of a frame is coming.
  Device.prototype._releaseHeld = function () {
    if (this._rx.locked && Date.now() - this._lastDataAt < 200) return [];
    return this._rx.flush();
  };
  Device.prototype._flushReceiver = function () {
    var held = this._releaseHeld();
    for (var i = 0; i < held.length; i++) this._onStray(held[i].bytes);
  };

  // ---------- bytes in ----------
  Device.prototype._onData = function (bytes) {
    this._openBytes += bytes.length;
    this._lastDataAt = Date.now();
    if (this._capture) this._captureLine('RX', bytes);
    var events = this._rx.push(bytes);
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (ev.kind === 'frame') this._onFrame(ev.frame);
      else if (ev.kind === 'raw') this._onReplyBytes(ev.bytes, true);
      else this._onReplyBytes(ev.bytes, false);
    }
  };

  Device.prototype._onReplyBytes = function (bytes, isRaw) {
    var item = this._current, kind = item && item.writtenAt ? item.cmd.reply.kind : null;
    this._traffic('rx', bytes, null);
    if (kind === 'raw' && isRaw) {
      this._finish(item, { bytes: bytes.slice(0, bytes.length - 1), timedOut: false, frame: null });
    } else if (kind === 'line') {
      for (var i = 0; i < bytes.length; i++) {
        if (bytes[i] === C.CR) {
          if (item.rx.length) { this._finish(item, { bytes: item.rx.slice(), timedOut: false, frame: null }); return; }
        } else item.rx.push(bytes[i]);
      }
    } else if (kind === 'quiet') {
      item.rx = item.rx.concat(bytes);
      item.lastRxAt = Date.now();
    } else {
      this._onStray(bytes);
    }
  };

  Device.prototype._onStray = function (bytes) {
    if (this.state.readOnly && !this.state.identity) {
      // A log being played back: the identity line is in there somewhere, perhaps split across chunks.
      this._strayTail = (this._strayTail || []).concat(Array.prototype.slice.call(bytes)).slice(-64);
      var id = C.findIdentity(this._strayTail);
      if (id) { this.state.identity = { text: id.text, serial: id.serial, model: id.model, version: id.version }; this._changed(); }
    }
    this._emit('bytes', bytes);
  };

  Device.prototype._traffic = function (dir, bytes, name) {
    if (dir === 'tx' && this._capture) this._captureLine('TX', bytes, name);
    var list = Array.prototype.slice.call(bytes);
    this._emit('traffic', { dir: dir, bytes: list, hex: C.hex(list), text: C.printable(list), name: name, at: Date.now() });
  };

  // ---------- frames into state ----------
  // QUIRK (handoff item 4): never poll. Level, frequency, phase and every setting come from the frames.
  Device.prototype._onFrame = function (f) {
    var s = this.state, g = s.generator, m = s.measurement, r = s.readings, now = Date.now();
    this._lastFrameAt = now;
    this._frameTypeAt[f.type] = now;
    s.stream.frames++;
    r.left = f.left; r.right = f.right;

    if (f.type === 0) {
      r.frequencyHz = f.measuredHz;
      m.modeByte = f.modeByte;
      m.functionNumber = f.functionNumber;
      var info = T.functionInfo(f.functionNumber);
      m.functionName = info ? info.name : (f.functionNumber === 6 ? 'Sequence' : 'Function ' + f.functionNumber);
      m.relative = f.relative;
      // QUIRK (section 8): options 0 and 1 both show as 0 in the mode byte. Use what was last sent from here,
      // if anything was. null means "0 or 1, not known which".
      if (f.optionBits >= 2) m.option = f.optionBits;
      else { var sent = this._sentOption[f.functionNumber]; m.option = (sent === 0 || sent === 1) ? sent : null; }
    } else if (f.type === 1) {
      // QUIRK (section 8): functions change the generator on their own. The frames report its real state.
      g.frequencyCode = f.frequencyCode;
      g.frequency = T.describeFrequencyCode(f.frequencyCode);
      g.leftLevelCode = f.leftLevelCode; g.rightLevelCode = f.rightLevelCode;
      g.toneOff = f.frequencyCode === 0;
      g.leftOn = !g.toneOff && f.leftLevelCode !== 0;
      g.rightOn = !g.toneOff && f.rightLevelCode !== 0;
      g.leftDbu = f.leftLevelCode ? T.levelCodeToDbu(f.leftLevelCode) : null;
      g.rightDbu = f.rightLevelCode ? T.levelCodeToDbu(f.rightLevelCode) : null;
      g.muted = !g.leftOn && !g.rightOn;
      if (f.frequencyCode !== 0) this._afterBurst = false;
    } else if (f.type === 2) {
      m.referenceDb = f.referenceDb;
      if (m.rangeCode !== null && f.rangeCode !== m.rangeCode) this._settleLeft = TIMING.settleFrames;
      m.rangeCode = f.rangeCode;
      m.rangeDb = T.rangeCodeToDb(f.rangeCode);
    } else {
      m.inputChannel = f.inputChannel;
      m.normalising = f.normalising;
      r.phaseByte = f.phaseByte;
      r.phaseDegrees = f.phaseDegrees;
      s.countdown = f.countdown;
    }

    if (this._settleLeft > 0) { this._settleLeft--; r.settling = true; } else r.settling = false;
    this._derive();
    this._emit('frame', f);
    this._changed();

    var item = this._current;
    if (item && item.writtenAt && !item.done) {
      var kind = item.cmd.reply.kind;
      if (kind === 'stream' || (kind === 'frame' && item.cmd.reply.type === f.type)) {
        this._finish(item, { bytes: [], timedOut: false, frame: f });
      }
    }
  };

  Device.prototype._derive = function () {
    var s = this.state, g = s.generator, m = s.measurement, r = s.readings, it = g.intent;
    var info = T.functionInfo(m.functionNumber);

    // QUIRK (section 5): the right reading is not a result in Noise, Crosstalk and Distortion.
    r.leftValid = r.left !== null;
    r.rightValid = r.right !== null && (!info || info.rightValid);
    r.relative = !!m.relative;

    // QUIRK (section 5): low signal is not flagged. Below about -40 dB absolute, frequency and phase are noise.
    var ref = (m.relative && m.referenceDb !== null) ? m.referenceDb : 0;
    var absLeft = r.left === null ? null : r.left + ref;
    var absRight = (r.right === null || !r.rightValid) ? null : r.right + ref;
    var loudest = absLeft === null ? absRight : (absRight === null ? absLeft : Math.max(absLeft, absRight));
    // Distortion and Noise read a residue, not the signal, so their level says nothing about the signal.
    var readsSignal = !info || info.n === 1 || info.n === 5;
    r.signalValid = loudest !== null && readsSignal && loudest > TIMING.lowSignalDb;

    // QUIRK (section 5): overload is not flagged either. A reading pinned about 10 dB above the range is suspect.
    r.overloadSuspected = readsSignal && loudest !== null && m.rangeDb !== null && loudest >= m.rangeDb + TIMING.clipAboveRangeDb;

    // Section 8: distortion is the residue in dB relative to the fundamental, and also a percentage.
    r.distortionPercent = (m.functionNumber === 4 && r.left !== null) ? C.dbToPercent(r.left) : null;

    // Does the generator show what was asked for? If not, say why when the function explains it.
    if (g.frequencyCode !== null && g.leftLevelCode !== null) {
      var wantLeft = it.muted || !it.leftOn ? 0 : it.levelCode;
      var wantRight = it.muted || !it.rightOn ? 0 : it.levelCode;
      var levelsMatch = g.leftLevelCode === wantLeft && g.rightLevelCode === wantRight;
      var freqMatch = it.muted ? true : g.frequencyCode === it.frequencyCode;
      // QUIRK (section 4): after LC 0 the frames show frequency and both levels as 0.
      if (it.muted) levelsMatch = g.muted;
      g.matchesIntent = !it.known || (levelsMatch && freqMatch);
      g.reason = '';
      if (!g.matchesIntent) {
        if (m.functionNumber === 2 && g.muted) g.reason = 'The Noise function muted the generator.';
        else if (m.functionNumber === 3 && g.leftLevelCode === 0) g.reason = 'The Crosstalk function muted the left output.';
        else if (g.toneOff && this._afterBurst) g.reason = 'The tone stays off after a tone burst until the frequency is set again.';
        else if (m.functionNumber === 5 && m.option === 4) g.reason = 'PPM option 4 moved the generator.';
        else g.reason = 'The generator is not at the settings last made here.';
      }
    }
  };

  // What was the unit doing when we connected? That becomes the starting intent.
  // QUIRK (section 4): when muted, the frames show 0 for frequency and levels, so the levels cannot be read back.
  Device.prototype._seedIntent = function () {
    var g = this.state.generator, it = g.intent;
    if (g.frequencyCode === null || g.leftLevelCode === null) return;
    if (g.frequencyCode !== 0) it.frequencyCode = g.frequencyCode;
    if (g.leftLevelCode !== 0 || g.rightLevelCode !== 0) {
      it.levelCode = g.leftLevelCode !== 0 ? g.leftLevelCode : g.rightLevelCode;
      it.leftOn = g.leftLevelCode !== 0;
      it.rightOn = g.rightLevelCode !== 0;
      it.muted = g.frequencyCode === 0;
    } else {
      it.muted = true;
    }
    it.known = true;
    this._derive();
  };

  // ---------- timers ----------
  Device.prototype._startTick = function () {
    var self = this;
    this._rateMark = { at: Date.now(), frames: 0 };
    this._tickTimer = setInterval(function () { self._tick(); }, TIMING.tickMs);
  };

  Device.prototype._tick = function () {
    var s = this.state, now = Date.now(), st = s.stream;
    var dt = now - this._rateMark.at;
    if (dt >= 1000) {
      st.rate = Math.round((st.frames - this._rateMark.frames) * 1000 / dt);
      this._rateMark = { at: now, frames: st.frames };
    }
    var running = this._lastFrameAt > 0 && now - this._lastFrameAt < 400;
    var changed = running !== st.running;
    st.running = running;
    // QUIRK (handoff item 8): stream watchdog. The stream also pauses by itself for the length of a tone
    // burst, which is at most a quarter of a second and so does not trip this.
    if (st.wanted && s.connection === 'connected' && !s.readOnly && !this._exclusive && !this._current &&
        !this._queue.length && now - Math.max(this._lastFrameAt, this._lastStartAt) > TIMING.watchdogMs) {
      st.restarts++;
      st.lastRestartAt = now;
      this._send(C.commands.startStream()).catch(function () { /* the next tick tries again */ });
      changed = true;
    }
    // A partial frame left behind when the stream stopped must not swallow the start of the next reply.
    if (this._rx.buffer.length && !this._current && now - this._lastDataAt > 300) this._flushReceiver();
    if (changed || dt >= 1000) this._changed();
  };

  Device.prototype._keepAlive = function () {
    if (this.state.connection !== 'connected' || this.state.readOnly) return;
    this._send(C.commands.keepAlive()).catch(function () { /* a lost port is reported elsewhere */ });
  };

  // ---------- intent: generator ----------
  Device.prototype._live = function () {
    if (this.state.connection !== 'connected') throw new Error('Not connected.');
    if (this.state.readOnly) throw new Error('This is a recording being played back. Nothing can be sent.');
    if (this._exclusive) throw new Error('The unit is busy: ' + this._exclusive + '.');
  };

  function checkFrequencyCode(code) {
    var d = T.describeFrequencyCode(code);
    if (d.kind === 'unknown' || d.kind === 'mute' || d.kind === 'restore') throw new RangeError('Frequency code ' + code + ' is not in the table.');
    if (code === C.CR) throw new RangeError('Frequency code 13 cannot be sent.');      // QUIRK (section 2)
    return code;
  }

  // Applies the whole of the intent to the unit. Used for unmute and for "put the generator back".
  // QUIRK (section 4): LC restores the tone after a mute. FC is needed after a tone burst. LL or LR with code 0
  // to switch one output off has not been tried on a unit.
  Device.prototype._applyIntent = async function () {
    var it = this.state.generator.intent;
    it.known = true;
    if (it.muted) { await this._send(C.commands.setLevelCode(T.LEVEL.MUTE)); return; }
    await this._send(C.commands.setLevelCode(it.levelCode));
    await this._send(C.commands.setFrequencyCode(it.frequencyCode));
    if (!it.leftOn) await this._send(SINGLE_CHANNEL_OFF.left());
    if (!it.rightOn) await this._send(SINGLE_CHANNEL_OFF.right());
  };

  // UNVERIFIED: muting one output with LL or LR and code 0 has not been tried on the unit. If it turns out
  // not to work, this is the one place to change.
  var SINGLE_CHANNEL_OFF = {
    left: function () { return C.commands.setLeftLevelCode(T.LEVEL.MUTE); },
    right: function () { return C.commands.setRightLevelCode(T.LEVEL.MUTE); }
  };

  Device.prototype.setFrequencyCode = async function (code) {
    this._live();
    var it = this.state.generator.intent;
    it.frequencyCode = checkFrequencyCode(code);
    it.known = true;
    // While muted the frequency is only remembered. What FC does to a muted generator has not been tried.
    if (!it.muted) await this._send(C.commands.setFrequencyCode(code));
    else this._changed();
  };
  // A typed frequency goes to the nearest one the unit can generate.
  Device.prototype.setFrequencyHz = function (hz) {
    if (!(hz > 0)) return Promise.reject(new RangeError('Frequency must be a positive number.'));
    return this.setFrequencyCode(T.nearestFrequencyCode(hz));
  };
  // direction -1 or +1, size 'third' or 'twelfth' (of an octave).
  Device.prototype.stepFrequency = function (direction, size) {
    return this.setFrequencyCode(T.stepFrequencyCode(this.state.generator.intent.frequencyCode, direction, size));
  };

  Device.prototype.setLevelDbu = async function (dbu) {
    this._live();
    if (typeof dbu !== 'number' || isNaN(dbu)) throw new RangeError('Level must be a number.');
    var it = this.state.generator.intent;
    it.levelCode = T.dbuToLevelCode(dbu);
    it.known = true;
    if (it.muted) { this._changed(); return; }      // QUIRK (handoff item 13): remembered, applied on unmute
    if (it.leftOn && it.rightOn) await this._send(C.commands.setLevelCode(it.levelCode));
    else if (it.leftOn) await this._send(C.commands.setLeftLevelCode(it.levelCode));
    else if (it.rightOn) await this._send(C.commands.setRightLevelCode(it.levelCode));
    else this._changed();
  };
  Device.prototype.stepLevel = function (deltaDb) {
    return this.setLevelDbu(T.levelCodeToDbu(this.state.generator.intent.levelCode) + deltaDb);
  };

  // channel 'left' or 'right'.
  Device.prototype.setChannelOn = async function (channel, on) {
    this._live();
    if (channel !== 'left' && channel !== 'right') throw new RangeError('channel must be left or right');
    var it = this.state.generator.intent;
    it[channel + 'On'] = !!on;
    it.known = true;
    if (it.muted) { this._changed(); return; }
    if (on) await this._send(channel === 'left' ? C.commands.setLeftLevelCode(it.levelCode) : C.commands.setRightLevelCode(it.levelCode));
    else await this._send(SINGLE_CHANNEL_OFF[channel]());
  };

  // Mute turns both outputs off. Unmute puts back the frequency, the level and which outputs were on.
  Device.prototype.setMuted = async function (muted) {
    this._live();
    this.state.generator.intent.muted = !!muted;
    await this._applyIntent();
  };

  // Puts the generator back to the settings last made here, after a function or a tone burst has changed it.
  Device.prototype.restoreGenerator = async function () {
    this._live();
    await this._applyIntent();
  };

  // QUIRK (section 4): after a tone burst the tone stays off until the frequency is set again. It is left
  // off here, because a burst is normally followed by silence. restoreGenerator() brings the tone back.
  Device.prototype.toneBurst = async function (lengthMs) {
    this._live();
    this._afterBurst = true;
    await this._send(C.commands.toneBurst(lengthMs));
  };

  // ---------- intent: measurement ----------
  // QUIRK (section 8): the option digit is always sent. If none is given, the one last sent from here for
  // that function is used, or 1.
  Device.prototype.setFunction = async function (functionNumber, option) {
    this._live();
    if (!T.functionInfo(functionNumber)) throw new RangeError('Unknown function ' + functionNumber);
    if (option === undefined || option === null) option = this._sentOption[functionNumber] || 1;
    this._sentOption[functionNumber] = option;
    await this._send(C.commands.setFunction(functionNumber, option));
  };

  Device.prototype.setAutorange = async function () {
    this._live();
    await this._send(C.commands.autorange());
    this.state.measurement.autorange = true;
    this.state.measurement.rangeNote = '';
    this._changed();
  };

  // QUIRK (sections 4, 7): the first RN after autorange does not give the range asked for, so RN is sent
  // twice unless a fixed range is already known to be set. Either way the range byte in the frames has the
  // last word: if it does not show the range, RN is sent again.
  Device.prototype.setRangeCode = async function (code) {
    this._live();
    if (code !== Math.floor(code) || code < T.RANGE.MIN || code > T.RANGE.MAX) {
      throw new RangeError('Range code must be from ' + T.RANGE.MIN + ' to ' + T.RANGE.MAX + '.');
    }
    var m = this.state.measurement, self = this;
    var sends = m.autorange === false ? 1 : 2;
    m.rangeNote = '';
    for (var i = 0; i < sends; i++) await this._send(C.commands.setRangeCode(code));
    m.autorange = false;
    for (var attempt = 0; attempt < 3; attempt++) {
      var since = Date.now();
      try {
        await this.waitFor(function (s) { return s.measurement.rangeCode === code && self._frameTypeAt[2] > since; }, TIMING.rangeConfirmMs);
        this._changed();
        return;
      } catch (e) {
        if (attempt < 2 && this.state.connection === 'connected') await this._send(C.commands.setRangeCode(code));
      }
    }
    m.rangeNote = 'The unit did not confirm range ' + T.rangeCodeToDb(code) + ' dB.';
    this._changed();
  };
  // direction -1 or +1, in steps of 10 dB from the range the unit is on now.
  Device.prototype.stepRange = function (direction) {
    var now = this.state.measurement.rangeCode;
    if (now === null) return Promise.reject(new Error('The range is not known yet.'));
    var base = Math.round(now / T.RANGE.STEP) * T.RANGE.STEP;
    var next = Math.max(T.RANGE.MIN, Math.min(T.RANGE.MAX, base + (direction < 0 ? -T.RANGE.STEP : T.RANGE.STEP)));
    return this.setRangeCode(next);
  };

  // channel 'left', 'right' or 'both'.
  Device.prototype.setInputChannel = async function (channel) {
    this._live();
    await this._send(C.commands.setInputChannel(channel));
  };
  // Stores the present level as the reference and turns relative reading on (section 10).
  Device.prototype.normalise = async function () {
    this._live();
    await this._send(C.commands.normalise());
  };
  Device.prototype.setRelative = async function (on) {
    this._live();
    await this._send(on ? C.commands.relativeOn() : C.commands.relativeOff());
  };
  // Asks for one slow frequency measurement. At 20 Hz the frequency field only updated after this (section 4).
  Device.prototype.measureSlowFrequency = async function () {
    this._live();
    await this._send(C.commands.slowFrequency());
  };

  // TR and RS are documented but have never been sent to a unit. They are refused without confirmed: true,
  // so that no caller sends one by accident. Afterwards the unit's settings are read again from the frames.
  Device.prototype.resetUnit = async function (kind, options) {
    this._live();
    if (!options || options.confirmed !== true) throw new Error('A reset has to be confirmed.');
    await this._send(C.commands.reset(kind));
    this._sentOption = {};
    this.state.measurement.autorange = null;
    await sleep(500);
    this._lastStartAt = 0;      // let the watchdog restart the stream at once if the reset stopped it
  };

  // The raw command box: text as typed, then hex bytes, then CR if wanted. Resolves with what came back that
  // was not a frame. TR and RS need confirmed: true.
  Device.prototype.sendRaw = async function (request) {
    this._live();
    var text = request.text || '', extra = C.parseHex(request.hex || '');
    if (/^\s*(TR|RS)\s*$/i.test(text) && request.confirmed !== true) {
      var err = new Error('TR and RS reset the unit and have never been tried. Confirm to send.');
      err.needsConfirmation = true;
      throw err;
    }
    var result = await this._send(C.commands.raw(text, extra, request.cr !== false));
    return { bytes: result.bytes, hex: C.hex(result.bytes), text: C.printable(result.bytes) };
  };

  // ---------- long operations ----------
  /*
   * Gives one caller the link for a long operation with its own replies, such as a sequence.
   * While it runs: other intent calls are refused, the watchdog does not restart the stream, and a command that
   * stops the stream is not followed by D8. The keep-alive carries on.
   *
   * work(link) gets:
   *   link.send(command, options)   queue a Codec command; resolves like any command
   *   link.stopStream()             D0, so that a long reply is not mixed with frames
   *   link.sleep(ms)
   * When work finishes or throws, the stream is started again if it was wanted.
   */
  Device.prototype.runExclusive = async function (name, work) {
    this._live();
    var self = this;
    this._exclusive = name;
    this.state.busy = name;
    this._changed();
    var link = {
      send: function (cmd, options) { return self._send(cmd, options); },
      stopStream: function () { return self._send(C.commands.singleFrame(0), { timeoutMs: 300 }); },
      sleep: sleep
    };
    try {
      return await work(link);
    } finally {
      this._exclusive = null;
      this.state.busy = null;
      if (this.transport && this.state.stream.wanted) {
        try { await this._send(C.commands.startStream()); } catch (e) { /* the watchdog tries again */ }
      }
      this._changed();
    }
  };

  // ---------- capture ----------
  // Records every byte each way, in the line format of the test logs (ms20-protocol.md section 14), so that a
  // capture can be played back by the log player and read by the tests.
  Device.prototype.startCapture = function (notes) {
    this._capture = { t0: Date.now(), lines: [] };
    var id = this.state.identity ? this.state.identity.text : 'unknown';
    this._capture.lines.push('# MS20 capture from the control app');
    this._capture.lines.push('# started ' + new Date().toISOString());
    this._capture.lines.push('# unit ' + id + ', ' + (this.state.transport ? this.state.transport.label : 'no transport'));
    if (notes) this._capture.lines.push('# notes: ' + notes);
    this._capture.lines.push('# line format: seconds  TX|RX  hex bytes | text   ; note      and: seconds -- marker');
  };
  Device.prototype.capturing = function () { return !!this._capture; };
  Device.prototype.captureMark = function (text) {
    if (this._capture) this._capture.lines.push(this._captureTime() + ' -- ' + text);
  };
  Device.prototype.stopCapture = function () {
    var c = this._capture;
    this._capture = null;
    return c ? c.lines.join('\n') + '\n' : '';
  };
  Device.prototype._captureTime = function () {
    var t = ((Date.now() - this._capture.t0) / 1000).toFixed(3);
    while (t.length < 10) t = ' ' + t;
    return t;
  };
  Device.prototype._captureLine = function (dir, bytes, note) {
    var list = Array.prototype.slice.call(bytes);
    if (this._capture.lines.length > 400000) return;       // about an hour of stream; stop growing after that
    this._capture.lines.push(this._captureTime() + ' ' + dir + ' ' + C.hex(list) + ' | ' + C.printable(list) + (note ? '   ; ' + note : ''));
  };

  /*
   * What a screen needs to offer choices, in the Device's own terms, so that the UI layer does not have to
   * reach past the Device into the Codec's tables.
   */
  var catalog = {
    functions: T.FUNCTIONS.map(function (f) {
      return { number: f.n, name: f.name, effect: f.effect, options: f.options.map(function (o) { return { option: o.m, label: o.label }; }) };
    }),
    range: { minDb: T.rangeCodeToDb(T.RANGE.MIN), maxDb: T.rangeCodeToDb(T.RANGE.MAX), stepDb: T.RANGE.STEP },
    level: { minDbu: T.levelCodeToDbu(T.LEVEL.MIN), maxDbu: T.levelCodeToDbu(T.LEVEL.MAX), maxSingleEndedDbu: T.levelCodeToDbu(T.LEVEL.MAX_SINGLE) },
    // Special waveform codes are from Lindos's sheet. Only RingTest 1 and the 100 Hz and 1 kHz squares were
    // seen to be accepted by the unit, and what they put out was not measured.
    specialWaveforms: T.RINGTEST_CODES.concat(T.SQUARE_HZ.map(function (hz, i) { return T.SQUARE_FIRST + i; })).map(function (code) {
      return { code: code, label: T.describeFrequencyCode(code).label };
    }),
    levelDbu: function (code) { return T.levelCodeToDbu(code); },
    frequencyLabel: function (code) { return T.describeFrequencyCode(code).label; },
    sequences: T.STANDARD_SEQUENCES,
    segments: T.SEGMENTS
  };

  /*
   * Where a connection can come from. Each returns (a promise of) something to hand to device.connect().
   * The serial port and the stand-ins are interchangeable from here up.
   */
  var sources = {
    serialSupported: function () { return MS20WebSerial.supported(); },
    serial: function () { return MS20WebSerial.request(); },               // call from a click: it shows the port chooser
    simulated: function (mode) { return Promise.resolve(new MS20Sim.SimUnit({ mode: mode })); },
    log: function (text, options) { return Promise.resolve(new MS20LogPlayer.LogPlayer(text, options)); }
  };

  return { Device: Device, LINE: LINE, TIMING: TIMING, catalog: catalog, sources: sources };
})();

// ======== device: src/device/sequences.js ========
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

// ======== ui: src/ui/ui.js ========
'use strict';
/*
 * UI LAYER: what is on screen.
 *
 * It talks to the Device layer only: intent calls in, state out. It never builds a command and never sees a
 * frame or a port. Everything here can be deleted and a different screen written against MS20Device and
 * MS20Sequences.
 *
 * MS20UI.mount(element) builds the whole panel inside the element it is given. Every class it uses starts
 * with ms20- and every style is scoped to the mount (see ms20.css).
 */
var MS20UI = (function () {
  var D = MS20Device, catalog = MS20Device.catalog, sources = MS20Device.sources;

  // ---------- small DOM helpers ----------
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls.split(' ').map(function (c) { return 'ms20-' + c; }).join(' ');
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }
  function add(parent) {
    for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]);
    return parent;
  }
  function button(label, onClick, extra) {
    var b = el('button', 'btn' + (extra ? ' ' + extra : ''), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function input(placeholder, extra) {
    var i = el('input', 'input' + (extra ? ' ' + extra : ''));
    i.type = 'text'; i.placeholder = placeholder || ''; i.spellcheck = false; i.autocomplete = 'off';
    return i;
  }
  function select(options) {
    var s = el('select', 'select');
    options.forEach(function (o) { var opt = document.createElement('option'); opt.value = o[0]; opt.textContent = o[1]; s.appendChild(opt); });
    return s;
  }
  function row(labelText) {
    var r = el('div', 'row');
    r.appendChild(el('span', 'label', labelText || ''));
    for (var i = 1; i < arguments.length; i++) if (arguments[i]) r.appendChild(arguments[i]);
    return r;
  }
  function panel(title, wide) {
    var p = el('div', 'panel' + (wide ? ' wide' : ''));
    if (title) p.appendChild(el('h3', 'heading', title));
    return p;
  }
  function fold(title, wide) {
    var d = el('details', 'panel fold' + (wide ? ' wide' : ''));
    d.appendChild(el('summary', null, title));
    return d;
  }
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }
  function setClass(node, name, on) { node.classList.toggle('ms20-' + name, !!on); }
  function onEnter(node, fn) { node.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); fn(); } }); }

  function fmtDb(value, digits) {
    if (value === null || value === undefined || isNaN(value)) return '--';
    var t = value.toFixed(digits === undefined ? 2 : digits);
    return (value > 0 ? '+' : '') + t;
  }
  function saveText(name, text) {
    var url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function stamp() {
    var d = new Date();
    function two(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds());
  }

  /*
   * mount(element, options)
   *   options.connect   'sim-loopback' or 'sim-nosignal': connect to the simulated unit straight away
   * Returns { device, sequencer, unmount }.
   */
  function mount(root, options) {
    options = options || {};
    if (!root) throw new Error('MS20.mount needs an element.');
    var device = new D.Device();
    var sequencer = new MS20Sequences.Sequencer(device);
    var ui = {}, dirty = true, alive = true, lastNumbersAt = 0, trafficLines = [], trafficDirty = false, message = '';

    root.classList.add('ms20');
    root.textContent = '';

    // Runs an intent call and shows what went wrong, if anything did.
    function act(work) {
      var p;
      try { p = Promise.resolve(typeof work === 'function' ? work() : work); } catch (e) { p = Promise.reject(e); }
      return p.then(function (v) { return v; }, function (e) { say(e && e.message ? e.message : String(e)); });
    }
    function say(text) { message = text || ''; dirty = true; }

    // ================= top bar: source, connect, status =================
    var top = el('div', 'bar');
    ui.source = select([['serial', 'Serial port'], ['sim-loopback', 'Simulated unit: loopback'], ['sim-nosignal', 'Simulated unit: no signal'], ['log', 'Recorded log file']]);
    if (!sources.serialSupported()) ui.source.value = 'sim-loopback';
    ui.logFile = el('input', 'file'); ui.logFile.type = 'file'; ui.logFile.accept = '.txt,.log,text/plain';
    ui.logSpeed = select([['1', 'Real time'], ['4', '4x'], ['16', '16x']]);
    ui.connect = button('Connect', function () { act(connectOrDisconnect); }, 'primary');
    ui.chipConnection = el('span', 'chip');
    ui.chipIdentity = el('span', 'chip');
    ui.chipStream = el('span', 'chip');
    ui.chipCountdown = el('span', 'chip');
    add(top, el('span', 'title', 'MS20'), ui.source, ui.logFile, ui.logSpeed, ui.connect, el('span', 'spacer'), ui.chipConnection, ui.chipIdentity, ui.chipStream, ui.chipCountdown);
    ui.source.addEventListener('change', function () { dirty = true; });
    ui.unsupported = el('div', 'notice', 'This browser cannot use serial ports. Chrome and Edge can. The simulated unit and log playback work in any browser.');
    ui.message = el('div', 'error');
    ui.playback = el('div', 'note');
    add(root, top, ui.unsupported, ui.message, ui.playback);

    async function connectOrDisconnect() {
      say('');
      if (device.state.connection !== 'disconnected') { await device.disconnect(); return; }
      var kind = ui.source.value, transport;
      if (kind === 'serial') transport = await sources.serial();
      else if (kind === 'log') {
        var file = ui.logFile.files && ui.logFile.files[0];
        if (!file) throw new Error('Choose a log file first.');
        transport = await sources.log(await file.text(), { speed: parseFloat(ui.logSpeed.value), label: file.name });
      } else transport = await sources.simulated(kind === 'sim-nosignal' ? 'nosignal' : 'loopback');
      await device.connect(transport);
    }

    var grid = el('div', 'grid');
    add(root, grid);

    // ================= readings =================
    var readings = panel('Readings', true);
    function meter(name) {
      // The value cell keeps one width (set in ms20.css for the longest reading) whatever text is in it, so
      // the two bars stay the same length and the numbers do not shift as they change.
      var m = { box: el('div', 'meter'), fill: el('div', 'fill'), cell: el('div', 'value'), value: el('span', 'value-text', '--') };
      var track = el('div', 'track');
      add(track, m.fill);
      add(m.cell, m.value);
      add(m.box, el('span', 'meter-name', name), track, m.cell);
      return m;
    }
    ui.left = meter('L'); ui.right = meter('R');
    // The scale is laid out on the same three columns as a meter row, so it always lines up under the bars.
    ui.scale = el('div', 'meter scale');
    var ticks = el('div', 'ticks');
    ui.scaleLow = el('span'); ui.scaleMid = el('span'); ui.scaleHigh = el('span');
    add(ticks, ui.scaleLow, ui.scaleMid, ui.scaleHigh);
    add(ui.scale, el('span', 'meter-name'), ticks, el('div', 'value'));
    function readout(label) {
      var r = { box: el('div', 'readout'), label: el('span', 'small', label), value: el('span', 'big', '--'), sub: el('span', 'small', '') };
      add(r.box, r.label, r.value, r.sub);
      return r;
    }
    ui.frequency = readout('Measured frequency');
    ui.phase = readout('Phase (scale unconfirmed)');
    ui.distortion = readout('Distortion');
    ui.reference = readout('Reference level');
    var readouts = el('div', 'readouts');
    add(readouts, ui.frequency.box, ui.phase.box, ui.distortion.box, ui.reference.box);
    ui.flags = el('div', 'flags');
    add(readings, ui.left.box, ui.right.box, ui.scale, readouts, ui.flags);
    add(grid, readings);

    // ================= generator =================
    var gen = panel('Generator');
    ui.genFreq = el('span', 'actual', '--');
    ui.genFreqSub = el('span', 'small', '');
    ui.freqButtons = [
      button('- 1/3 oct', function () { act(device.stepFrequency(-1, 'third')); }),
      button('- 1/12', function () { act(device.stepFrequency(-1, 'twelfth')); }),
      button('+ 1/12', function () { act(device.stepFrequency(+1, 'twelfth')); }),
      button('+ 1/3 oct', function () { act(device.stepFrequency(+1, 'third')); })
    ];
    ui.freqInput = input('Hz');
    function setFrequency() {
      var text = ui.freqInput.value.trim().toLowerCase(), hz = parseFloat(text);
      if (/k/.test(text)) hz *= 1000;
      act(function () { return device.setFrequencyHz(hz); }).then(function () { ui.freqInput.value = ''; });
    }
    onEnter(ui.freqInput, setFrequency);
    ui.freqSet = button('Set', setFrequency);
    ui.waveform = select([['', 'Special waveform (unverified)']].concat(catalog.specialWaveforms.map(function (w) { return [String(w.code), w.label]; })));
    ui.waveform.addEventListener('change', function () {
      var code = parseInt(ui.waveform.value, 10);
      ui.waveform.value = '';
      if (code) act(device.setFrequencyCode(code));
    });
    add(gen, row('Frequency', ui.genFreq, ui.genFreqSub));
    add(gen, row.apply(null, [''].concat(ui.freqButtons)));
    add(gen, row('', ui.freqInput, ui.freqSet, ui.waveform));

    ui.genLevel = el('span', 'actual', '--');
    ui.genLevelSub = el('span', 'small', '');
    ui.levelButtons = [
      button('- 1 dB', function () { act(device.stepLevel(-1)); }), button('- 0.5', function () { act(device.stepLevel(-0.5)); }),
      button('+ 0.5', function () { act(device.stepLevel(+0.5)); }), button('+ 1 dB', function () { act(device.stepLevel(+1)); })
    ];
    ui.levelInput = input('dBu');
    function setLevel() {
      var dbu = parseFloat(ui.levelInput.value);
      act(function () { return device.setLevelDbu(dbu); }).then(function () { ui.levelInput.value = ''; });
    }
    onEnter(ui.levelInput, setLevel);
    ui.levelSet = button('Set', setLevel);
    add(gen, row('Level', ui.genLevel, ui.genLevelSub));
    add(gen, row.apply(null, [''].concat(ui.levelButtons)));
    add(gen, row('', ui.levelInput, ui.levelSet));

    ui.chLeft = button('Left', function () { act(device.setChannelOn('left', !device.state.generator.intent.leftOn)); });
    ui.chRight = button('Right', function () { act(device.setChannelOn('right', !device.state.generator.intent.rightOn)); });
    ui.mute = button('Mute', function () { act(device.setMuted(!device.state.generator.intent.muted)); });
    add(gen, row('Output', ui.chLeft, ui.chRight, ui.mute));
    ui.burstInput = input('ms'); ui.burstInput.value = '100';
    ui.burst = button('Tone burst', function () { act(function () { return device.toneBurst(parseInt(ui.burstInput.value, 10)); }); });
    add(gen, row('Burst', ui.burstInput, ui.burst));
    ui.genNotice = el('div', 'notice');
    ui.genReason = el('span');
    ui.genRestore = button('Put the generator back', function () { act(device.restoreGenerator()); });
    add(ui.genNotice, ui.genReason, document.createTextNode(' '), ui.genRestore);
    add(gen, ui.genNotice, el('span', 'note', 'Switching one output off uses a command that has not been tried on a unit.'));
    add(grid, gen);

    // ================= measurement =================
    var meas = panel('Measurement');
    ui.functions = catalog.functions.map(function (f) {
      var b = button(f.name, function () { act(device.setFunction(f.number)); });
      b.title = f.effect || '';
      return { info: f, button: b };
    });
    add(meas, row.apply(null, ['Function'].concat(ui.functions.map(function (f) { return f.button; }))));
    ui.option = select([]);
    ui.option.addEventListener('change', function () {
      var fn = device.state.measurement.functionNumber;
      act(function () { return device.setFunction(fn, parseInt(ui.option.value, 10)); });
    });
    ui.functionNote = el('span', 'small', '');
    add(meas, row('Option', ui.option, ui.functionNote));
    ui.range = el('span', 'actual', '--');
    ui.rangeSub = el('span', 'small', '');
    ui.rangeDown = button('Range down', function () { act(device.stepRange(-1)); });
    ui.rangeUp = button('Range up', function () { act(device.stepRange(+1)); });
    ui.auto = button('Autorange', function () { act(device.setAutorange()); });
    add(meas, row('Range', ui.range, ui.rangeSub));
    add(meas, row('', ui.rangeDown, ui.rangeUp, ui.auto));
    ui.inputs = ['left', 'right', 'both'].map(function (ch) {
      return { channel: ch, button: button(ch.charAt(0).toUpperCase() + ch.slice(1), function () { act(device.setInputChannel(ch)); }) };
    });
    add(meas, row.apply(null, ['Input'].concat(ui.inputs.map(function (i) { return i.button; }))));
    ui.norm = button('Normalise', function () { act(device.normalise()); });
    ui.rel = button('Relative', function () { act(device.setRelative(!device.state.measurement.relative)); });
    ui.slow = button('Slow frequency read', function () { act(device.measureSlowFrequency()); });
    ui.slow.title = 'Asks for one slow frequency measurement. Below about 100 Hz the frequency only updates after this.';
    add(meas, row('Reference', ui.norm, ui.rel, ui.slow));
    ui.rangeNote = el('div', 'notice');
    add(meas, ui.rangeNote);
    add(grid, meas);

    // ================= sequences =================
    var seq = fold('Sequences (untested on a unit)', true);
    ui.seqStandard = select([['', 'Standard sequence']].concat(catalog.sequences.map(function (s) { return [s.segments, 'SEQ' + s.n + ' ' + s.name + ' (' + s.segments + ')']; })));
    ui.seqSegments = input('Segments, e.g. nurz', 'grow');
    ui.seqWait = input('wait s');
    ui.seqStandard.addEventListener('change', function () { if (ui.seqStandard.value) { ui.seqSegments.value = ui.seqStandard.value; ui.seqWait.value = ''; dirty = true; } });
    ui.seqSegments.addEventListener('input', function () { ui.seqStandard.value = ''; dirty = true; });
    ui.seqRun = button('Run', runSequence, 'primary');
    ui.seqFetch = button('Get results now', function () { sequencer.fetchNow(); });
    ui.seqAbandon = button('Stop waiting', function () { sequencer.abandon(); });
    ui.seqRead = button('Read stored results', function () { act(function () { return sequencer.readResults(); }); });
    ui.seqEncoding = select([['digit', 'Numbers as ASCII digits'], ['raw', 'Numbers as raw bytes']]);
    ui.seqEncoding.addEventListener('change', function () { MS20Sequences.SETTINGS.numberEncoding = ui.seqEncoding.value; });
    ui.seqCapture = el('input'); ui.seqCapture.type = 'checkbox'; ui.seqCapture.checked = true;
    var seqCaptureLabel = el('label', 'check');
    add(seqCaptureLabel, ui.seqCapture, document.createTextNode('Record the run'));
    ui.seqSave = button('Save recording', function () { if (ui.seqCaptureText) saveText('ms20-sequence-' + stamp() + '.txt', ui.seqCaptureText); });
    ui.seqStatus = el('div', 'note');
    ui.seqProblems = el('div', 'notice');
    ui.seqObserved = el('div', 'note');
    ui.seqResults = el('div', 'log tall');
    ui.seqGraphs = el('div');
    onEnter(ui.seqSegments, runSequence);
    add(seq, row('Sequence', ui.seqStandard, ui.seqSegments, ui.seqWait, ui.seqRun));
    add(seq, row('', ui.seqFetch, ui.seqAbandon, ui.seqRead, ui.seqEncoding, seqCaptureLabel, ui.seqSave));
    add(seq, ui.seqProblems, ui.seqStatus, ui.seqObserved, ui.seqResults, ui.seqGraphs);
    add(seq, el('span', 'note', 'How the unit signals the end of a sequence is not known, so this waits for the time given (or an estimate) and then asks for the results. '
      + 'What the unit does meanwhile is recorded, and the recording can be saved and played back as a log.'));
    add(grid, seq);

    function runSequence() {
      var segments = ui.seqSegments.value.trim(), wait = parseFloat(ui.seqWait.value);
      var recording = ui.seqCapture.checked && !device.capturing();
      ui.seqCaptureText = '';
      if (recording) device.startCapture('sequence ' + segments);
      act(function () { return sequencer.run(segments, { waitSeconds: wait > 0 ? wait : undefined }); }).then(function () {
        if (recording) { ui.seqCaptureText = device.stopCapture(); dirty = true; }
      });
    }

    // ================= raw commands =================
    var raw = fold('Raw commands and traffic', true);
    ui.rawText = input('Text, e.g. FN11', 'grow');
    ui.rawHex = input('Hex bytes, e.g. 64', 'grow');
    ui.rawCr = el('input'); ui.rawCr.type = 'checkbox'; ui.rawCr.checked = true;
    var crLabel = el('label', 'check');
    add(crLabel, ui.rawCr, document.createTextNode('CR'));
    ui.rawSend = button('Send', function () { sendRaw(false); });
    onEnter(ui.rawText, function () { sendRaw(false); });
    onEnter(ui.rawHex, function () { sendRaw(false); });
    ui.rawConfirm = el('div', 'notice');
    ui.rawConfirmText = el('span');
    add(ui.rawConfirm, ui.rawConfirmText, document.createTextNode(' '),
      button('Send it', function () { ui.rawConfirm.hidden = true; ui.pendingConfirm(); }, 'danger'), document.createTextNode(' '),
      button('Cancel', function () { ui.rawConfirm.hidden = true; }));
    ui.rawConfirm.hidden = true;
    ui.traffic = el('div', 'log');
    ui.trafficClear = button('Clear', function () { trafficLines = []; trafficDirty = true; });
    ui.captureToggle = button('Start recording', function () {
      if (device.capturing()) saveText('ms20-capture-' + stamp() + '.txt', device.stopCapture());
      else device.startCapture('');
      dirty = true;
    });
    ui.resetTotal = button('Total reset (TR)', function () { confirmThen('TR resets the unit. It is documented by Lindos but has never been tried from this app.', function () { act(device.resetUnit('total', { confirmed: true })); }); }, 'danger');
    ui.resetPartial = button('Partial reset (RS)', function () { confirmThen('RS resets the unit but keeps its sequence data. It is documented by Lindos but has never been tried from this app.', function () { act(device.resetUnit('partial', { confirmed: true })); }); }, 'danger');
    add(raw, row('Send', ui.rawText, ui.rawHex, crLabel, ui.rawSend));
    add(raw, ui.rawConfirm, ui.traffic);
    add(raw, row('', ui.trafficClear, ui.captureToggle, el('span', 'spacer'), ui.resetPartial, ui.resetTotal));
    add(raw, el('span', 'note', 'Text is sent as typed, then the hex bytes, then a carriage return if ticked. Frames are not listed here. Any query stops the stream; it is started again afterwards.'));
    add(grid, raw);

    function confirmThen(text, go) {
      setText(ui.rawConfirmText, text);
      ui.pendingConfirm = go;
      ui.rawConfirm.hidden = false;
      raw.open = true;
    }
    function sendRaw(confirmed) {
      var request = { text: ui.rawText.value, hex: ui.rawHex.value, cr: ui.rawCr.checked, confirmed: confirmed };
      var p;
      try { p = device.sendRaw(request); } catch (e) { p = Promise.reject(e); }
      p.then(function () { say(''); }, function (e) {
        if (e && e.needsConfirmation) confirmThen(e.message, function () { sendRaw(true); });
        else say(e && e.message ? e.message : String(e));
      });
    }

    // ================= state into the screen =================
    var offState = device.on('state', function () { dirty = true; });
    var offTraffic = device.on('traffic', function (t) {
      var time = new Date(t.at), clock = time.toTimeString().slice(0, 8) + '.' + ('00' + time.getMilliseconds()).slice(-3);
      trafficLines.push(clock + (t.dir === 'tx' ? ' TX ' : ' RX ') + t.hex + ' | ' + t.text);
      if (trafficLines.length > 400) trafficLines.splice(0, trafficLines.length - 400);
      trafficDirty = true;
    });
    var offSequence = sequencer.on(function () { dirty = true; });

    function render() {
      var s = device.state, g = s.generator, m = s.measurement, r = s.readings, it = g.intent;
      var connected = s.connection === 'connected', live = connected && !s.readOnly && !s.busy, i;

      // --- top bar ---
      var kind = ui.source.value, idle = s.connection === 'disconnected';
      ui.source.disabled = !idle;
      ui.logFile.hidden = kind !== 'log' || !idle;
      ui.logSpeed.hidden = kind !== 'log' || !idle;
      setText(ui.connect, idle ? 'Connect' : (s.connection === 'connecting' ? 'Cancel' : 'Disconnect'));
      setClass(ui.connect, 'primary', idle);
      ui.connect.disabled = s.connection === 'closing';
      ui.unsupported.hidden = sources.serialSupported() || kind !== 'serial' || !idle;
      var shown = message || s.error || '';
      ui.message.hidden = !shown;
      setText(ui.message, shown);

      setText(ui.chipConnection, { disconnected: 'Not connected', connecting: 'Connecting', connected: s.readOnly ? 'Playing a recording' : 'Connected', closing: 'Closing' }[s.connection]);
      setClass(ui.chipConnection, 'good', connected);
      ui.chipIdentity.hidden = !s.identity && !s.transport;
      setText(ui.chipIdentity, s.identity ? s.identity.text : (s.transport ? s.transport.label : ''));
      ui.chipStream.hidden = !connected;
      var st = s.stream;
      setText(ui.chipStream, (st.running ? 'Stream ' + st.rate + '/s' : 'Stream stopped') + (st.restarts ? ', restarted ' + st.restarts + 'x' : ''));
      setClass(ui.chipStream, 'good', st.running && !st.restarts);
      setClass(ui.chipStream, 'warn', st.running && st.restarts > 0);
      setClass(ui.chipStream, 'bad', connected && !st.running);
      ui.chipCountdown.hidden = !connected || s.countdown === null;
      setText(ui.chipCountdown, 'Power-down count ' + s.countdown);
      ui.playback.hidden = !s.playback;
      if (s.playback) {
        setText(ui.playback, 'Log ' + s.playback.position.toFixed(0) + ' of ' + s.playback.duration.toFixed(0) + ' s' + (s.playback.finished ? ', finished' : '') + (s.playback.note ? ': ' + s.playback.note : ''));
      }

      // --- readings ---
      // QUIRK kept out of here: the Device marks readings as settling or not valid. This only holds the display.
      var now = Date.now(), numbers = now - lastNumbersAt > 120;
      if (numbers) lastNumbersAt = now;
      var top = 10, bottom = -50;
      if (m.rangeDb !== null) {
        top = m.rangeDb + 10 - (r.relative && m.referenceDb !== null ? m.referenceDb : 0);
        bottom = top - 60;
      }
      function showMeter(meterUi, value, valid) {
        var has = connected && value !== null;
        setClass(meterUi.box, 'void', !has || !valid);
        if (r.settling && has) return;                      // hold what is shown until the range has settled
        var frac = has && valid ? Math.max(0, Math.min(1, (value - bottom) / (top - bottom))) : 0;
        meterUi.fill.style.width = (frac * 100).toFixed(1) + '%';
        setClass(meterUi.cell, 'words', has && !valid);
        if (numbers || !has) setText(meterUi.value, has ? (valid ? fmtDb(value) + (r.relative ? ' dB rel' : ' dB') : 'not valid') : '--');
      }
      showMeter(ui.left, r.left, r.leftValid);
      showMeter(ui.right, r.right, r.rightValid);
      setText(ui.scaleLow, fmtDb(bottom, 0)); setText(ui.scaleMid, fmtDb((top + bottom) / 2, 0)); setText(ui.scaleHigh, fmtDb(top, 0) + (r.relative ? ' dB rel' : ' dB'));
      if (numbers) {
        var hasF = connected && r.frequencyHz !== null;
        setClass(ui.frequency.box, 'void', !hasF || !r.signalValid);
        setText(ui.frequency.value, hasF ? r.frequencyHz + ' Hz' : '--');
        setText(ui.frequency.sub, hasF && !r.signalValid ? 'not valid: no usable signal' : '');
        var hasP = connected && r.phaseDegrees !== null;
        setClass(ui.phase.box, 'void', !hasP || !r.signalValid);
        setText(ui.phase.value, hasP ? fmtDb(r.phaseDegrees, 0) + ' deg' : '--');
        setText(ui.phase.sub, hasP ? (r.signalValid ? 'byte ' + r.phaseByte : 'not valid: no usable signal') : '');
        ui.distortion.box.hidden = r.distortionPercent === null;
        if (r.distortionPercent !== null) {
          setText(ui.distortion.value, r.distortionPercent < 0.01 ? r.distortionPercent.toFixed(4) + ' %' : r.distortionPercent.toFixed(3) + ' %');
          setText(ui.distortion.sub, fmtDb(r.left) + ' dB re the fundamental');
        }
        ui.reference.box.hidden = !(connected && m.relative);
        setText(ui.reference.value, fmtDb(m.referenceDb) + ' dB');
      }
      var flags = [];
      if (connected) {
        if (r.settling) flags.push(['Settling', 'warn']);
        if (r.overloadSuspected) flags.push(['Possible overload: try a higher range', 'bad']);
        if (m.relative) flags.push(['Relative', '']);
        if (m.normalising) flags.push(['Normalising', 'warn']);
        if (!r.rightValid && r.right !== null) flags.push(['Right reading is not a result in ' + m.functionName, '']);
        if (s.readOnly) flags.push(['Recording: controls are off', '']);
        if (s.busy) flags.push(['Busy: ' + s.busy, 'warn']);
      }
      var flagKey = flags.map(function (f) { return f[0]; }).join('|');
      if (ui.flagKey !== flagKey) {
        ui.flagKey = flagKey;
        ui.flags.textContent = '';
        flags.forEach(function (f) { add(ui.flags, el('span', 'chip' + (f[1] ? ' ' + f[1] : ''), f[0])); });
      }

      // --- generator ---
      var known = connected && g.frequencyCode !== null;
      setText(ui.genFreq, known ? (g.toneOff ? 'Tone off' : g.frequency.label) : '--');
      setText(ui.genFreqSub, known ? ('code ' + g.frequencyCode + (g.frequency.measuredHz ? ', measured ' + g.frequency.measuredHz + ' Hz on the test unit' : (g.frequency.kind === 'sine' ? ', nominal' : '')) +
        (it.known && it.frequencyCode !== g.frequencyCode ? ' | set: ' + catalog.frequencyLabel(it.frequencyCode) : '')) : '');
      setText(ui.genLevel, known ? ('L ' + (g.leftDbu === null ? 'off' : fmtDb(g.leftDbu, 1)) + '   R ' + (g.rightDbu === null ? 'off' : fmtDb(g.rightDbu, 1)) + ' dBu') : '--');
      setText(ui.genLevelSub, known && it.known ? 'set: ' + fmtDb(catalog.levelDbu(it.levelCode), 1) + ' dBu' : '');
      setClass(ui.chLeft, 'lit', known && it.leftOn && !it.muted);
      setClass(ui.chRight, 'lit', known && it.rightOn && !it.muted);
      setClass(ui.mute, 'lit', known && it.muted);
      ui.genNotice.hidden = !(known && !g.matchesIntent);
      setText(ui.genReason, g.reason);
      [ui.freqInput, ui.freqSet, ui.waveform, ui.levelInput, ui.levelSet, ui.chLeft, ui.chRight, ui.mute, ui.burstInput, ui.burst, ui.genRestore]
        .concat(ui.freqButtons, ui.levelButtons).forEach(function (c) { c.disabled = !live; });

      // --- measurement ---
      ui.functions.forEach(function (f) {
        setClass(f.button, 'lit', connected && m.functionNumber === f.info.number);
        f.button.disabled = !live;
      });
      var current = null;
      for (i = 0; i < catalog.functions.length; i++) if (catalog.functions[i].number === m.functionNumber) current = catalog.functions[i];
      var optionKey = current ? current.number + ':' + m.option : 'none';
      if (ui.optionKey !== optionKey) {
        ui.optionKey = optionKey;
        ui.option.textContent = '';
        if (current) {
          if (m.option === null) { var u = document.createElement('option'); u.value = ''; u.textContent = 'Option 0 or 1 (not known which)'; ui.option.appendChild(u); }
          current.options.forEach(function (o) { var opt = document.createElement('option'); opt.value = String(o.option); opt.textContent = o.option + ': ' + o.label; ui.option.appendChild(opt); });
          ui.option.value = m.option === null ? '' : String(m.option === 0 ? 1 : m.option);
        }
      }
      ui.option.disabled = !live || !current;
      setText(ui.functionNote, connected && current ? current.effect : (connected && m.functionNumber !== null && !current ? m.functionName : ''));
      setText(ui.range, connected && m.rangeDb !== null ? fmtDb(m.rangeDb, 0) + ' dB' : '--');
      setText(ui.rangeSub, connected && m.rangeCode !== null ? 'code ' + m.rangeCode + (m.autorange === true ? ', autorange' : (m.autorange === false ? ', fixed' : ', autorange not known')) : '');
      setClass(ui.auto, 'lit', connected && m.autorange === true);
      ui.inputs.forEach(function (inp) { setClass(inp.button, 'lit', connected && m.inputChannel === inp.channel); inp.button.disabled = !live; });
      setClass(ui.rel, 'lit', connected && !!m.relative);
      [ui.rangeDown, ui.rangeUp, ui.auto, ui.norm, ui.rel, ui.slow].forEach(function (c) { c.disabled = !live; });
      ui.rangeNote.hidden = !m.rangeNote;
      setText(ui.rangeNote, m.rangeNote);

      // --- sequences ---
      var q = sequencer.state, busy = sequencer.busy();
      ui.seqRun.disabled = !live || busy;
      ui.seqRead.disabled = !live || busy;
      ui.seqFetch.disabled = q.phase !== 'running';
      ui.seqAbandon.disabled = q.phase !== 'running';
      ui.seqSave.hidden = !ui.seqCaptureText;
      var checked = ui.seqSegments.value.trim() ? MS20Sequences.check(ui.seqSegments.value) : null;
      var advice = checked ? checked.problems.concat(checked.warnings) : [];
      ui.seqProblems.hidden = !advice.length;
      setText(ui.seqProblems, advice.join(' '));
      ui.seqWait.placeholder = checked && checked.estimateSeconds ? 'wait ' + (checked.estimateComplete ? '' : '>') + checked.estimateSeconds + ' s' : 'wait s';
      var status = { idle: '', sending: 'Sending the segments.', reading: 'Reading the results.', failed: 'Failed: ' + (q.error || ''),
        running: 'Running ' + q.segments + ': ' + q.elapsedSeconds.toFixed(0) + ' of ' + (q.waitSeconds || 0).toFixed(0) + ' s, then the results are read.',
        done: 'Results for ' + (q.segments || 'the stored sequence') + '.' }[q.phase] + (q.note ? ' ' + q.note : '');
      setText(ui.seqStatus, status);
      ui.seqStatus.hidden = !status;
      var seen = '';
      if (q.startedAt) {
        seen = 'Seen while it ran: ' + q.observed.frames + ' frames, longest gap ' + q.observed.longestGapMs + ' ms, mode bytes ' +
          (q.observed.modeBytes.map(function (b) { return '0x' + ('0' + b.modeByte.toString(16)).slice(-2) + ' at ' + b.atSeconds.toFixed(1) + ' s'; }).join(', ') || 'none') +
          ', other bytes ' + q.observed.otherBytes.length + '.';
      }
      setText(ui.seqObserved, seen);
      ui.seqObserved.hidden = !seen;
      ui.seqResults.hidden = !q.resultsText;
      setText(ui.seqResults, q.resultsText);
      if (ui.graphsFor !== q.graphs) { ui.graphsFor = q.graphs; drawGraphs(q.graphs); }

      // --- raw ---
      [ui.rawText, ui.rawHex, ui.rawSend, ui.resetTotal, ui.resetPartial].forEach(function (c) { c.disabled = !live; });
      ui.captureToggle.disabled = !connected;
      setText(ui.captureToggle, device.capturing() ? 'Stop and save recording' : 'Start recording');
      setClass(ui.captureToggle, 'lit', device.capturing());
      if (trafficDirty) {
        trafficDirty = false;
        var atEnd = ui.traffic.scrollTop + ui.traffic.clientHeight >= ui.traffic.scrollHeight - 8;
        ui.traffic.textContent = trafficLines.join('\n');
        if (atEnd) ui.traffic.scrollTop = ui.traffic.scrollHeight;
      }
    }

    // Sweep graphs. The x axis is the sample number: how samples map to frequency on an MS20 is not known.
    function drawGraphs(graphs) {
      ui.seqGraphs.textContent = '';
      graphs.forEach(function (graph) {
        if (!graph.ok) { add(ui.seqGraphs, el('span', 'note', 'Graph ' + graph.handle + ': ' + graph.note + ' (' + graph.bytes.length + ' bytes came back)')); return; }
        var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), w = 600, h = 150, pad = 6;
        var min = Math.min.apply(null, graph.samples), max = Math.max.apply(null, graph.samples);
        if (max - min < 1) { max += 0.5; min -= 0.5; }
        var points = graph.samples.map(function (v, i) {
          return (pad + i * (w - 2 * pad) / Math.max(1, graph.samples.length - 1)).toFixed(1) + ',' + (pad + (max - v) * (h - 2 * pad) / (max - min)).toFixed(1);
        }).join(' ');
        svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'ms20-graph');
        var line = document.createElementNS(ns, 'polyline');
        line.setAttribute('points', points); line.setAttribute('fill', 'none'); line.setAttribute('stroke', '#4da3ff'); line.setAttribute('stroke-width', '1.5');
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.appendChild(line);
        add(ui.seqGraphs, svg, el('span', 'note', 'Graph ' + graph.handle + ': ' + graph.count + ' samples, ' + graph.startHz + ' to ' + graph.finishHz + ' Hz, ' +
          fmtDb(min, 1) + ' to ' + fmtDb(max, 1) + ' dB. Plotted by sample number: the frequency of each sample is not known.'));
      });
    }

    var raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function (fn) { return setTimeout(fn, 33); };
    function loop() {
      if (!alive) return;
      if (dirty || trafficDirty) { dirty = false; try { render(); } catch (e) { if (typeof console !== 'undefined') console.error(e); } }
      raf(loop);
    }
    loop();

    if (options.connect === 'sim-loopback' || options.connect === 'sim-nosignal') {
      ui.source.value = options.connect;
      act(connectOrDisconnect);
    }

    return {
      device: device,
      sequencer: sequencer,
      unmount: function () {
        alive = false;
        offState(); offTraffic(); offSequence();
        device.disconnect();
        root.textContent = '';
        root.classList.remove('ms20');
      }
    };
  }

  return { mount: mount };
})();

// The one global. mount(element) builds the panel inside the element. The layers are exposed for anyone
// who wants to drive the unit from the console or write a different screen.
root.MS20 = {
  mount: MS20UI.mount,
  Device: MS20Device, Sequences: MS20Sequences, Codec: MS20Codec, Tables: MS20Tables,
  WebSerial: MS20WebSerial, Sim: MS20Sim, LogPlayer: MS20LogPlayer
};
})(typeof window !== "undefined" ? window : this);
