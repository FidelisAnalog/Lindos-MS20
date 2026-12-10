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
