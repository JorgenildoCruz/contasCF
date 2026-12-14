'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { unique } = require('../android-build/archive-names');

test('nomes repetidos no ZIP não substituem comprovantes', () => {
  const outputs = unique([
    ['comprovante.pdf', 1], ['comprovante.pdf', 2],
    ['comprovante (2).pdf', 3], ['comprovante.pdf', 4]
  ]);
  assert.deepEqual(outputs, [
    ['comprovante.pdf', 1], ['comprovante (2).pdf', 2],
    ['comprovante (2) (2).pdf', 3], ['comprovante (3).pdf', 4]
  ]);
});
