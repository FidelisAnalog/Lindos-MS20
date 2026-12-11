#!/usr/bin/env node
'use strict';
/*
 * Joins the source files into one script inside one function scope, and writes the outputs:
 *
 *   dist/standalone/ms20.html     one file, script and styles inline; open it in a browser
 *   dist/embed/ms20.js, ms20.css  the same app as two files, for a page on another site
 *   dist/embed/ms20.md            a page for a Just the Docs site that loads the two files and mounts
 *   dist/embed/embed-test.html    a host page with its own styles and clashing names, for checking the embed
 *
 * The files and their order come from src/files.json, which test/load.js reads too, so the tests run the same
 * sources that are built. The build joins files. It does not merge layers: each file keeps its own scope.
 * The same inputs give the same bytes. Nothing to install: run it with `node build.js`.
 * The one third-party library, Plotly, is a file in vendor/ that is joined in like the sources (see files.json).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');
const read = (...parts) => fs.readFileSync(path.join(SRC, ...parts), 'utf8');

const manifest = JSON.parse(read('files.json'));
const parts = [
  '/* MS20 control panel. Built from src/ by build.js: edit the sources, not this file. */',
  '(function (root) {',
  '"use strict";'
];
// Third-party code that is built in. Each one is a UMD file: given a `module` it exports to that and also
// sets a global on window. Here it runs inside a function with its own `module`, the export is kept under the
// name in files.json, and the global is put back to whatever the page had, so a host page's copy is untouched.
for (const lib of manifest.vendor || []) {
  const code = fs.readFileSync(path.join(ROOT, lib.file), 'utf8').trimEnd();
  const global = /window\.(\w+) = \1;\s*return \1;/.exec(code.slice(-300));
  if (!global) throw new Error(lib.file + ' does not end the way a Plotly build does. Check how it exports before building it in.');
  parts.push(
    '', '// ======== vendor: ' + lib.file + ' ========',
    'var ' + lib.name + ' = (function () {',
    'var had = Object.prototype.hasOwnProperty.call(root, "' + global[1] + '"), before = root.' + global[1] + ';',
    'var module = { exports: {} };',
    code,
    'if (had) root.' + global[1] + ' = before; else { try { delete root.' + global[1] + '; } catch (e) { root.' + global[1] + ' = undefined; } }',
    'return module.exports;',
    '})();'
  );
}
for (const layer of manifest.layers) {
  for (const file of layer.files) {
    parts.push('', '// ======== ' + layer.layer + ': src/' + file + ' ========', read(...file.split('/')).trimEnd());
  }
}
parts.push(
  '',
  '// The one global. mount(element) builds the panel inside the element. The layers are exposed for anyone',
  '// who wants to drive the unit from the console or write a different screen.',
  'root.MS20 = {',
  '  mount: MS20UI.mount,',
  '  Device: MS20Device, Sequences: MS20Sequences, Sweeps: MS20Sweeps, Codec: MS20Codec, Tables: MS20Tables,',
  '  WebSerial: MS20WebSerial, Sim: MS20Sim, LogPlayer: MS20LogPlayer',
  '};',
  '})(typeof window !== "undefined" ? window : this);',
  ''
);
const bundle = parts.join('\n');
const css = read('ui', 'ms20.css');

// A literal "</script" inside an inline script would end it early.
// So would "<!--" followed by "<script": the built-in library is big enough to hold almost anything.
const inlineJs = bundle.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const standalone = read('standalone.html').replace('/*ms20:css*/', () => css).replace('/*ms20:js*/', () => inlineJs);

const outputs = [
  [['standalone', 'ms20.html'], standalone],
  [['embed', 'ms20.js'], bundle],
  [['embed', 'ms20.css'], css],
  [['embed', 'ms20.md'], read('embed.md')],
  [['embed', 'embed-test.html'], read('embed-test.html')]
];
for (const [where, text] of outputs) {
  const file = path.join(DIST, ...where);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const hash = crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
  console.log(path.relative(ROOT, file).padEnd(32) + String(Buffer.byteLength(text)).padStart(8) + ' bytes  sha256 ' + hash);
}
