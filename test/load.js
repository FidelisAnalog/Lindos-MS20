'use strict';
/*
 * Loads the app's source files into this Node process: the same files, in the same order, that build.js joins.
 * Each file is plain script that declares one global, so it is run as a script and the globals are collected.
 *
 *   const { MS20Codec, MS20Device } = require('./load')(['codec', 'transport', 'sim', 'device']);
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src');
const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'files.json'), 'utf8'));
const GLOBALS = ['MS20Tables', 'MS20Codec', 'MS20WebSerial', 'MS20Sim', 'MS20LogPlayer', 'MS20Device', 'MS20Sequences', 'MS20Sweeps'];

function filesFor(layers) {
  const out = [];
  for (const entry of manifest.layers) if (layers.includes(entry.layer)) for (const f of entry.files) out.push(f);
  return out;
}

module.exports = function load(layers) {
  for (const file of filesFor(layers)) {
    const full = path.join(SRC, file);
    vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: full });
  }
  const found = {};
  for (const name of GLOBALS) if (typeof globalThis[name] !== 'undefined') found[name] = globalThis[name];
  return found;
};
module.exports.filesFor = filesFor;
module.exports.SRC = SRC;
module.exports.ROOT = path.join(__dirname, '..');
