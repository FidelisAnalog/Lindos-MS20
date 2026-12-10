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
 * The same inputs give the same bytes. No dependencies: run it with `node build.js`.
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
  '  Device: MS20Device, Sequences: MS20Sequences, Codec: MS20Codec, Tables: MS20Tables,',
  '  WebSerial: MS20WebSerial, Sim: MS20Sim, LogPlayer: MS20LogPlayer',
  '};',
  '})(typeof window !== "undefined" ? window : this);',
  ''
);
const bundle = parts.join('\n');
const css = read('ui', 'ms20.css');

// A literal "</script" inside an inline script would end it early.
const inlineJs = bundle.replace(/<\/script/gi, '<\\/script');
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
