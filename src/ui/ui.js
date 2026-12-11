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
   * Returns { device, sequencer, sweeper, unmount }.
   */
  function mount(root, options) {
    options = options || {};
    if (!root) throw new Error('MS20.mount needs an element.');
    var device = new D.Device();
    var sequencer = new MS20Sequences.Sequencer(device);
    var sweeper = new MS20Sweeps.Sweeper(device);
    var ui = {}, dirty = true, alive = true, lastNumbersAt = 0, trafficLines = [], trafficDirty = false, message = '';
    // Plots: the newest result of each kind of sweep, older ones kept for comparison, and the live history.
    var plotDirty = true, lastPlotAt = 0, sweepResults = {}, sweepKept = {}, history = [], livePaused = false, plotRevision = 0;
    var HISTORY_SECONDS = 600, HISTORY_STEP_MS = 100, KEPT_MOST = 2;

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

    // ================= plots =================
    var plots = panel('Plots', true);
    ui.plotKind = select([['live', 'Live readings']].concat(MS20Sweeps.KINDS.map(function (k) { return [k.id, k.name]; })));
    ui.plotFrom = input('from'); ui.plotTo = input('to');
    ui.plotStep = select([]);
    ui.plotRun = button('Run', runSweep, 'primary');
    ui.plotStop = button('Stop', function () { sweeper.stop(); });
    ui.plotKeep = button('Keep for comparison', keepSweep);
    ui.plotClear = button('Clear', clearPlot);
    ui.plotCsv = button('Save CSV', function () {
      var result = sweepResults[ui.plotKind.value];
      if (result) saveText('ms20-' + result.kind.id + '-' + stamp() + '.csv', MS20Sweeps.toCsv(result));
    });
    ui.plotRelative = el('input'); ui.plotRelative.type = 'checkbox';
    ui.plotRelativeLabel = el('label', 'check');
    add(ui.plotRelativeLabel, ui.plotRelative, document.createTextNode('Relative to 1 kHz'));
    ui.plotRelative.addEventListener('change', function () { plotRevision++; plotDirty = true; });
    ui.liveWindow = select([['30', 'Last 30 s'], ['120', 'Last 2 min'], ['600', 'Last 10 min']]);
    ui.liveWindow.value = '120';
    ui.liveWindow.addEventListener('change', function () { plotRevision++; plotDirty = true; });
    ui.livePause = button('Pause', function () { livePaused = !livePaused; dirty = true; plotDirty = true; });
    ui.plotKind.addEventListener('change', function () { ui.plotFrom.value = ''; ui.plotTo.value = ''; ui.plotKindShown = null; plotRevision++; plotDirty = true; dirty = true; });
    onEnter(ui.plotFrom, runSweep); onEnter(ui.plotTo, runSweep);
    ui.plotStatus = el('div', 'note');
    ui.plot = el('div', 'plot');
    ui.plotNote = el('span', 'note');
    add(plots, row('Show', ui.plotKind, ui.plotFrom, ui.plotTo, ui.plotStep, ui.plotRun, ui.plotStop, ui.liveWindow, ui.livePause));
    add(plots, row('', ui.plotRelativeLabel, ui.plotKeep, ui.plotClear, ui.plotCsv));
    add(plots, ui.plotStatus, ui.plot, ui.plotNote);
    add(grid, plots);

    function sweepOptions() {
      var from = parseFloat(ui.plotFrom.value), to = parseFloat(ui.plotTo.value);
      if (/k/i.test(ui.plotFrom.value)) from *= 1000;
      if (/k/i.test(ui.plotTo.value)) to *= 1000;
      return { from: isNaN(from) ? undefined : from, to: isNaN(to) ? undefined : to, step: ui.plotStep.value };
    }
    function runSweep() {
      var kind = ui.plotKind.value;
      if (kind === 'live') return;
      act(function () { return sweeper.run(kind, sweepOptions()); });
    }
    function keepSweep() {
      var kind = ui.plotKind.value, result = sweepResults[kind];
      if (!result || !result.points.length) return;
      var list = sweepKept[kind] || (sweepKept[kind] = []);
      list.push({ label: new Date(result.startedAt).toTimeString().slice(0, 8), result: result });
      if (list.length > KEPT_MOST) list.shift();
      plotDirty = true; dirty = true;
    }
    function clearPlot() {
      var kind = ui.plotKind.value;
      if (kind === 'live') history = [];
      else { delete sweepResults[kind]; delete sweepKept[kind]; }
      plotRevision++; plotDirty = true; dirty = true;
    }
    // The live history is sampled from the Device's state, not from frames: the UI never sees a frame.
    var historyTimer = setInterval(function () {
      var s = device.state, r = s.readings;
      if (s.connection !== 'connected' || livePaused) return;
      var ok = !r.settling;
      history.push({ at: Date.now(), left: ok && r.leftValid ? r.left : null, right: ok && r.rightValid ? r.right : null });
      var oldest = Date.now() - HISTORY_SECONDS * 1000;
      while (history.length && history[0].at < oldest) history.shift();
      if (ui.plotKind.value === 'live') plotDirty = true;
    }, HISTORY_STEP_MS);

    // Where the data came from, for the line under a chart's title. It is saved with the picture.
    function sourceText(identity, at) {
      var t = device.state.transport, sim = t && t.kind === 'sim';
      return (identity || 'unit not identified') + (sim ? ' (simulated unit, not real measurements)' : '') + (at ? ', ' + new Date(at).toLocaleString() : '');
    }
    function sweepTraces(result, kept, relativeTo1k) {
      var kind = result.kind, out = [];
      kind.series.forEach(function (channel) {
        var pts = result.points, offset = 0;
        if (relativeTo1k && pts.length) {
          var nearest = pts[0];
          pts.forEach(function (p) { if (Math.abs(Math.log(p.x / 1000)) < Math.abs(Math.log(nearest.x / 1000))) nearest = p; });
          offset = nearest[channel];
        }
        var name = (kind.series.length > 1 ? (channel === 'left' ? 'Left' : 'Right') : 'Reading') + (kept ? ' ' + kept : '');
        var trace = { name: name, channel: channel, kept: !!kept, x: pts.map(function (p) { return p.x; }), y: pts.map(function (p) { return p[channel] - offset; }) };
        if (kind.functionNumber === 4) { trace.extra = pts.map(function (p) { return p.percent; }); trace.extraSuffix = ' %'; }
        out.push(trace);
      });
      return out;
    }
    function drawPlot() {
      if (!MS20Plots.available()) { setText(ui.plotNote, 'Charts are not available in this build.'); return; }
      var mode = ui.plotKind.value, spec;
      if (mode === 'live') {
        var now = history.length && livePaused ? history[history.length - 1].at : Date.now(), span = parseFloat(ui.liveWindow.value);
        var shown = history.filter(function (h) { return h.at >= now - span * 1000; });
        var xs = shown.map(function (h) { return (h.at - now) / 1000; });
        var m = device.state.measurement;
        spec = {
          title: 'Readings over time' + (m.functionName ? ': ' + m.functionName : ''),
          subtitle: sourceText(device.state.identity ? device.state.identity.text : '', null),
          x: { title: 'Seconds before now', kind: 'linear', range: [-span, 0], suffix: ' s' },
          y: { title: m.relative ? 'Reading, dB relative' : 'Reading, dB', least: 4 },
          markers: false, revision: 'live' + plotRevision, fileName: 'ms20-readings-' + stamp(),
          traces: [{ name: 'Left', channel: 'left', x: xs, y: shown.map(function (h) { return h.left; }) }]
        };
        if (shown.some(function (h) { return h.right !== null; })) spec.traces.push({ name: 'Right', channel: 'right', x: xs, y: shown.map(function (h) { return h.right; }) });
      } else {
        var running = sweeper.state.kind && sweeper.state.kind.id === mode && sweeper.busy() ? sweeper.state : null;
        var result = running || sweepResults[mode], kind = MS20Sweeps.kind(mode), frequency = kind.axis === 'frequency';
        var relative = frequency && kind.functionNumber === 1 && ui.plotRelative.checked, traces = [];
        (sweepKept[mode] || []).forEach(function (k) { if (k.result !== result) traces = traces.concat(sweepTraces(k.result, k.label, relative)); });
        if (result && result.points.length) traces = traces.concat(sweepTraces(result, '', relative));
        var title = kind.name;
        if (kind.axis === 'level' && result && result.points.length && device.state.generator.frequency && kind.functionNumber === 1) title += ' at ' + device.state.generator.frequency.label;
        spec = {
          title: title,
          subtitle: result ? sourceText(result.identity, result.startedAt) : 'No sweep taken yet',
          x: frequency ? { title: 'Frequency, Hz', kind: 'frequency' } : { title: 'Generator level, dBu', kind: 'linear', suffix: ' dBu' },
          y: { title: relative ? 'Level relative to 1 kHz, dB' : (result && result.relative && kind.functionNumber === 1 ? 'Level, dB relative' : kind.yTitle), least: 2 },
          revision: mode + plotRevision, fileName: 'ms20-' + mode + '-' + stamp(), traces: traces
        };
        if (!traces.length) {
          var blankPlan = MS20Sweeps.plan(mode, {});
          spec.x.range = [blankPlan.from, blankPlan.to];
          spec.traces = [{ name: 'Left', channel: 'left', x: [], y: [] }];
        }
      }
      MS20Plots.draw(ui.plot, spec).catch(function (e) { setText(ui.plotNote, 'The chart could not be drawn: ' + (e && e.message ? e.message : e)); });
    }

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
    ui.seqPlot = el('div', 'plot');
    ui.seqPlot.hidden = true;
    ui.seqGraphs = el('div');
    onEnter(ui.seqSegments, runSequence);
    add(seq, row('Sequence', ui.seqStandard, ui.seqSegments, ui.seqWait, ui.seqRun));
    add(seq, row('', ui.seqFetch, ui.seqAbandon, ui.seqRead, ui.seqEncoding, seqCaptureLabel, ui.seqSave));
    add(seq, ui.seqProblems, ui.seqStatus, ui.seqObserved, ui.seqResults, ui.seqPlot, ui.seqGraphs);
    // A chart drawn while the fold was shut had no width to fit, so it is drawn again when the fold opens.
    seq.addEventListener('toggle', function () { if (seq.open && sequencer.state.graphs.length) drawGraphs(sequencer.state.graphs); });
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
    var offSweep = sweeper.on(function (st) {
      if (st.kind && st.points.length && !sweeper.busy()) sweepResults[st.kind.id] = st;
      dirty = true; plotDirty = true;
    });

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

      // --- plots ---
      var mode = ui.plotKind.value, isLive = mode === 'live', sweepKind = isLive ? null : MS20Sweeps.kind(mode), sw = sweeper.state;
      if (ui.plotKindShown !== mode) {
        ui.plotKindShown = mode;
        ui.plotStep.textContent = '';
        if (sweepKind) {
          var steps = sweepKind.axis === 'frequency' ? MS20Sweeps.FREQUENCY_STEPS : [['1', '1 dB steps'], ['2', '2 dB steps'], ['5', '5 dB steps']];
          steps.forEach(function (o) { var opt = document.createElement('option'); opt.value = o[0]; opt.textContent = o[1]; ui.plotStep.appendChild(opt); });
          ui.plotStep.value = String(sweepKind.defaults.step);
          var unit = sweepKind.axis === 'frequency' ? ' Hz' : ' dBu';
          ui.plotFrom.placeholder = 'from ' + sweepKind.defaults.from + unit;
          ui.plotTo.placeholder = 'to ' + sweepKind.defaults.to + unit;
        }
      }
      [ui.plotFrom, ui.plotTo, ui.plotStep, ui.plotRun, ui.plotStop, ui.plotKeep, ui.plotCsv].forEach(function (c) { c.hidden = isLive; });
      [ui.liveWindow, ui.livePause].forEach(function (c) { c.hidden = !isLive; });
      ui.plotRelativeLabel.hidden = !(sweepKind && sweepKind.id === 'response');
      var sweeping = sweeper.busy(), haveResult = !!(sweepKind && sweepResults[mode]);
      ui.plotKind.disabled = sweeping;
      [ui.plotFrom, ui.plotTo, ui.plotStep, ui.plotRun].forEach(function (c) { c.disabled = !live || sweeping; });
      ui.plotStop.disabled = !sweeping;
      ui.plotKeep.disabled = !haveResult || sweeping;
      ui.plotCsv.disabled = !haveResult || sweeping;
      ui.plotClear.disabled = sweeping || (isLive ? !history.length : !haveResult && !(sweepKept[mode] || []).length);
      setText(ui.livePause, livePaused ? 'Resume' : 'Pause');
      setClass(ui.livePause, 'lit', livePaused);
      var plotStatus = '';
      if (sweepKind && sw.kind && sw.kind.id === mode) {
        if (sw.phase === 'running') plotStatus = 'Point ' + Math.min(sw.points.length + 1, sw.total) + ' of ' + sw.total + (sw.current ? ': ' + sw.current : '') + '.';
        else if (sw.phase === 'done' || sw.phase === 'stopped') plotStatus = (sw.phase === 'stopped' ? 'Stopped after ' : 'Done: ') + sw.points.length + ' points in ' + ((sw.finishedAt - sw.startedAt) / 1000).toFixed(0) + ' s.';
        else if (sw.phase === 'failed') plotStatus = 'Failed: ' + (sw.error || '') + (sw.points.length ? ' ' + sw.points.length + ' points were taken first.' : '');
        if (sw.note) plotStatus += ' ' + sw.note;
        if (sw.points.some(function (p) { return p.overload; })) plotStatus += ' Some points may be overloaded: try a higher range.';
      }
      setText(ui.plotStatus, plotStatus);
      ui.plotStatus.hidden = !plotStatus;
      setText(ui.plotNote, isLive ? 'Sampled ten times a second from the readings above. Readings marked as settling or not valid leave a gap.'
        : sweepKind.note + ' The app steps the generator and reads the unit at each step. The wait at each step is a guess that has not been checked on a unit. Afterwards the function and the generator are put back.');
      if (plotDirty && now - lastPlotAt > (isLive ? 240 : 60) && !(typeof document !== 'undefined' && document.hidden)) {
        plotDirty = false; lastPlotAt = now;
        drawPlot();
      }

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
      // The Sequencer starts a new list for each read and adds the graphs to it one at a time, so the count is
      // watched as well as the list.
      if (ui.graphsFor !== q.graphs || ui.graphsCount !== q.graphs.length) { ui.graphsFor = q.graphs; ui.graphsCount = q.graphs.length; drawGraphs(q.graphs); }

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

    // Sweep graphs from a sequence, on one chart. QUIRK kept visible: how samples map to frequency on an MS20 is
    // not known (ms20-protocol.md section 11). They are spread evenly on a log axis between the start and finish
    // frequencies the reply gives, and the chart says so.
    function drawGraphs(graphs) {
      ui.seqGraphs.textContent = '';
      var traces = [], first = null;
      graphs.forEach(function (graph) {
        if (!graph.ok) { add(ui.seqGraphs, el('span', 'note', 'Graph ' + graph.handle + ': ' + graph.note + ' (' + graph.bytes.length + ' bytes came back)')); return; }
        first = first || graph;
        var logAxis = graph.startHz > 0 && graph.finishHz > graph.startHz, n = graph.samples.length;
        traces.push({
          name: graph.handle === 1 ? 'Left' : (graph.handle === 2 ? 'Right' : 'Graph ' + graph.handle), channel: graph.handle === 2 ? 'right' : 'left',
          x: graph.samples.map(function (v, i) { return logAxis ? graph.startHz * Math.pow(graph.finishHz / graph.startHz, n > 1 ? i / (n - 1) : 0) : i; }),
          y: graph.samples
        });
        add(ui.seqGraphs, el('span', 'note', 'Graph ' + graph.handle + ': ' + graph.count + ' samples, ' + graph.startHz + ' to ' + graph.finishHz + ' Hz.'));
      });
      ui.seqPlot.hidden = !traces.length || !MS20Plots.available();
      if (!traces.length) { MS20Plots.clear(ui.seqPlot); return; }
      var logAxis = first.startHz > 0 && first.finishHz > first.startHz;
      MS20Plots.draw(ui.seqPlot, {
        title: 'Sequence sweep' + (sequencer.state.segments ? ': ' + sequencer.state.segments : ''),
        subtitle: sourceText(device.state.identity ? device.state.identity.text : '', null) + (logAxis ? '. Frequency axis assumed: samples spread evenly on a log scale' : '. Plotted by sample number'),
        x: logAxis ? { title: 'Frequency, Hz (assumed)', kind: 'frequency' } : { title: 'Sample', kind: 'linear' },
        y: { title: 'Level, dB', least: 2 }, markers: false,
        revision: 'seq' + (sequencer.state.startedAt || ''), fileName: 'ms20-sequence-sweep-' + stamp(), traces: traces
      }).catch(function (e) { add(ui.seqGraphs, el('span', 'note', 'The chart could not be drawn: ' + (e && e.message ? e.message : e))); });
    }

    // A chart lays its title and legend out for the width it has, so a change of width means drawing again.
    var lastWidth = root.clientWidth;
    var widthWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(function () {
      if (root.clientWidth === lastWidth) return;
      lastWidth = root.clientWidth;
      plotDirty = true;
      if (sequencer.state.graphs.length && seq.open) drawGraphs(sequencer.state.graphs);
    }) : null;
    if (widthWatch) widthWatch.observe(root);

    var raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function (fn) { return setTimeout(fn, 33); };
    function loop() {
      if (!alive) return;
      if (dirty || trafficDirty || plotDirty) { dirty = false; try { render(); } catch (e) { if (typeof console !== 'undefined') console.error(e); } }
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
      sweeper: sweeper,
      unmount: function () {
        alive = false;
        offState(); offTraffic(); offSequence(); offSweep();
        clearInterval(historyTimer);
        if (widthWatch) widthWatch.disconnect();
        MS20Plots.clear(ui.plot); MS20Plots.clear(ui.seqPlot);
        device.disconnect();
        root.textContent = '';
        root.classList.remove('ms20');
      }
    };
  }

  return { mount: mount };
})();
