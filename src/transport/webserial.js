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
