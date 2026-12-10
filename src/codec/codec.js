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
