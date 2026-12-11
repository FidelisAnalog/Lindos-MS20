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
   *   link.setFunction(n, option)   FN, remembered like setFunction() so the option shown stays right
   *   link.restoreGenerator()       put the generator back to the settings last made through the intent calls
   * When work finishes or throws, the stream is started again if it was wanted and has stopped.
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
      sleep: sleep,
      setFunction: function (n, option) { self._sentOption[n] = option; return self._send(C.commands.setFunction(n, option)); },
      restoreGenerator: function () { return self._applyIntent(); }
    };
    try {
      return await work(link);
    } finally {
      this._exclusive = null;
      this.state.busy = null;
      // Only if it has stopped: a sweep never stops it, a sequence's queries do. If this guesses wrong the
      // watchdog starts it within a second.
      if (this.transport && this.state.stream.wanted && Date.now() - this._lastFrameAt > 300) {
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
