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
