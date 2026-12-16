'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { verifyDependencies } = require('../build/verify-packaged');

test('verifica dependências transitivas na posição em que o Node as procura', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'contascf-dependencies-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const writePackage = (directory, manifest) => {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify(manifest));
  };
  const first = path.join(root, 'node_modules', 'first');
  writePackage(root, { name: 'app', dependencies: { first: '1' } });
  writePackage(first, { name: 'first', dependencies: { shared: '1' }, optionalDependencies: { optional: '1' } });
  writePackage(path.join(first, 'node_modules', 'other', 'node_modules', 'shared'), { name: 'shared' });
  assert.throws(() => verifyDependencies(root), /first -> shared/);
  writePackage(path.join(root, 'node_modules', 'shared'), { name: 'shared' });
  assert.equal(verifyDependencies(root), 3);
});
