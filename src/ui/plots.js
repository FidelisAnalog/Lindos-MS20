'use strict';
/*
 * UI LAYER: charts.
 *
 * The one place that talks to Plotly. The rest of the UI hands draw() a plain description of a chart (title,
 * axes, traces) and never touches Plotly itself, so the look of every chart is decided here.
 *
 * Plotly is built into the app by build.js from vendor/plotly-basic.min.js and reaches this file as
 * MS20Plotly. It is not put on the page as a global, so a host page's own Plotly is left alone. Where
 * MS20Plotly is missing (the Node tests do not load it) available() is false and draw() does nothing.
 */
var MS20Plots = (function () {
  var P = typeof MS20Plotly !== 'undefined' ? MS20Plotly : null;

  // Left is always blue and right always orange, whatever else is on the chart. Both were checked against the
  // dark surface for contrast and for colour-blind separation. Text never takes a trace colour.
  var COLOUR = { left: '#338ced', right: '#e76624', ink: '#e6e8eb', dim: '#9aa1ab', grid: '#2a2e33', axis: '#3a3f46', surface: '#16181b' };
  var FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  var FREQUENCY_TICKS = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 40000];
  var FREQUENCY_TICKS_NARROW = [10, 100, 1000, 10000];      // the full set does not fit a narrow chart level

  function available() { return !!P; }

  function tickLabel(hz) { return hz >= 1000 ? (hz / 1000) + 'k' : String(hz); }

  // A y range that never zooms in further than `least` dB, so that a flat line does not turn into a picture
  // of its own noise.
  function yRange(traces, least) {
    var min = Infinity, max = -Infinity;
    traces.forEach(function (t) {
      t.y.forEach(function (v) { if (v !== null && !isNaN(v)) { if (v < min) min = v; if (v > max) max = v; } });
    });
    if (min === Infinity) return null;
    var span = Math.max(max - min, least), mid = (max + min) / 2, pad = span * 0.08;
    return [mid - span / 2 - pad, mid + span / 2 + pad];
  }

  // Breaks text into lines that fit a width, at spaces. Plotly does not wrap text itself.
  function wrap(text, width, pixelsPerCharacter) {
    var most = Math.max(12, Math.floor(width / pixelsPerCharacter)), lines = [], line = '';
    String(text || '').split(' ').forEach(function (word) {
      if (line && (line + ' ' + word).length > most) { lines.push(line); line = word; }
      else line = line ? line + ' ' + word : word;
    });
    if (line) lines.push(line);
    return lines;
  }
  // How many rows a legend along the bottom needs for these names at this width. Plotly gives every item the
  // width of the widest one.
  function legendRows(names, width) {
    if (names.length < 2) return 0;
    var widest = 0;
    names.forEach(function (name) { widest = Math.max(widest, 46 + name.length * 6.8); });
    return Math.ceil(names.length / Math.max(1, Math.floor(width / widest)));
  }

  /*
   * draw(element, spec)
   *   spec.title      what the chart shows
   *   spec.subtitle   where the data came from and any caveat; it stays with the chart when it is saved
   *   spec.x          { title, kind: 'frequency' | 'linear', range: [low, high] (optional), suffix (optional) }
   *   spec.y          { title, least: smallest span in dB (default 2) }
   *   spec.traces     [{ name, channel: 'left' | 'right', x: [], y: [], kept: true for an older run,
   *                      extra: [] values shown after the reading on hover, extraSuffix }]
   *   spec.revision   changes when the chart should forget the reader's zoom
   *   spec.fileName   name for a saved picture
   * Returns a promise that settles when the chart is on the page.
   */
  function draw(element, spec) {
    if (!P) return Promise.resolve(false);
    var frequency = spec.x.kind === 'frequency';
    var traces = spec.traces.map(function (t) {
      var points = t.x.length;
      var trace = {
        type: 'scatter', name: t.name, x: t.x, y: t.y, connectgaps: false,
        mode: points <= 80 && spec.markers !== false ? 'lines+markers' : 'lines',
        line: { color: COLOUR[t.channel] || COLOUR.left, width: 2, dash: t.kept ? 'dot' : 'solid' },
        marker: { size: 7, color: COLOUR[t.channel] || COLOUR.left, line: { width: 1.5, color: COLOUR.surface } },
        opacity: t.kept ? 0.6 : 1,
        hovertemplate: '%{y:.2f} dB' + (t.extra ? ' (%{customdata:.4f}' + (t.extraSuffix || '') + ')' : '') + '<extra>' + t.name + '</extra>'
      };
      if (t.extra) trace.customdata = t.extra;
      return trace;
    });
    var range = yRange(spec.traces, spec.y.least || 2);
    var xaxis = {
      title: { text: spec.x.title, font: { size: 12, color: COLOUR.dim } },
      gridcolor: COLOUR.grid, linecolor: COLOUR.axis, zeroline: false, ticks: 'outside', tickcolor: COLOUR.axis,
      showspikes: true, spikemode: 'across', spikethickness: 1, spikecolor: COLOUR.dim, spikedash: 'solid'
    };
    if (frequency) {
      xaxis.type = 'log';
      xaxis.tickmode = 'array';
      xaxis.tickvals = (element.clientWidth || 700) < 480 ? FREQUENCY_TICKS_NARROW : FREQUENCY_TICKS;
      xaxis.ticktext = xaxis.tickvals.map(tickLabel);
      xaxis.tickangle = 0;
      xaxis.hoverformat = '.4~s';
      xaxis.ticksuffix = '';
    } else if (spec.x.suffix) {
      xaxis.hoverformat = '.1f';
    }
    if (spec.x.range) xaxis.range = frequency ? [Math.log(spec.x.range[0]) / Math.LN10, Math.log(spec.x.range[1]) / Math.LN10] : spec.x.range;
    // The chart is as wide as its box and as tall as it needs to be: a fixed plot area, plus the lines the title
    // and subtitle wrap to at this width, plus a row for each line of the legend. The legend sits along the
    // bottom edge, under the axis title, clear of the title and of Plotly's toolbar at the top right.
    // Plotly's toolbar appears at the top right when the pointer is over the chart. The title's own lines stop
    // short of it. On a narrow chart there is no room for both, and the toolbar is left out.
    var width = element.clientWidth || 700, narrow = width < 480, TOOLBAR = 200, LINE = 18;
    var titleLines = wrap(spec.title, width - 24 - (narrow ? 0 : TOOLBAR), 8), subtitleLines = wrap(spec.subtitle, width - 24, 5.9);
    var rows = legendRows(traces.map(function (t) { return t.name; }), width - 72);
    var top = 8 + (titleLines.length + subtitleLines.length) * LINE + 10, bottom = 48 + rows * 22;
    element.style.height = ((narrow ? 170 : 236) + top + bottom) + 'px';
    var layout = {
      autosize: true,
      margin: { l: 58, r: 14, t: top, b: bottom },
      paper_bgcolor: COLOUR.surface, plot_bgcolor: COLOUR.surface,
      font: { family: FONT, size: 12, color: COLOUR.dim },
      // The subtitle goes in as extra, smaller lines of the title, so that both wrap together.
      title: {
        text: titleLines.join('<br>') + (subtitleLines.length ? '<br><span style="font-size:11px;color:' + COLOUR.dim + '">' + subtitleLines.join('<br>') + '</span>' : ''),
        x: 0, xref: 'container', xanchor: 'left', pad: { l: 12, t: 21 }, y: 1, yref: 'container', yanchor: 'top',
        font: { size: 14, color: COLOUR.ink }
      },
      showlegend: traces.length > 1,
      legend: { orientation: 'h', xref: 'paper', x: 0, xanchor: 'left', yref: 'container', y: 0, yanchor: 'bottom', font: { color: COLOUR.dim }, bgcolor: 'rgba(0,0,0,0)' },
      hovermode: 'x unified',
      hoverlabel: { bgcolor: '#1f2226', bordercolor: COLOUR.axis, font: { family: FONT, size: 12, color: COLOUR.ink } },
      xaxis: xaxis,
      yaxis: {
        title: { text: spec.y.title, font: { size: 12, color: COLOUR.dim } },
        gridcolor: COLOUR.grid, linecolor: COLOUR.axis, zeroline: false, ticks: 'outside', tickcolor: COLOUR.axis
      },
      uirevision: spec.revision || 'same'
    };
    if (range) layout.yaxis.range = range;
    var config = {
      displaylogo: false, responsive: true, displayModeBar: narrow ? false : 'hover',
      modeBarButtonsToRemove: ['select2d', 'lasso2d', 'autoScale2d'],
      toImageButtonOptions: { format: 'png', filename: spec.fileName || 'ms20-plot', scale: 2 }
    };
    return Promise.resolve(P.react(element, traces, layout, config)).then(function () { return true; });
  }

  function clear(element) { if (P) P.purge(element); element.textContent = ''; }

  return { available: available, draw: draw, clear: clear, COLOUR: COLOUR };
})();
