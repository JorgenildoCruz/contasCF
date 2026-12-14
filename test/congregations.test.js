const test = require('node:test');
const assert = require('node:assert/strict');
const { blankParameters, validateParameters } = require('../lib/storage');
const { parseImport } = require('../lib/transfer');

test('valida congregações sem exigir campos opcionais e aceita parâmetros antigos', () => {
  const params = blankParameters();
  const old = { ...params }; delete old.congregations; delete old.maintenancePerPublisher;
  assert.doesNotThrow(() => validateParameters(old));
  params.congregations.push({ id: 'a', number: '', name: 'Garibaldi', midweek: { day: '', time: '' }, weekend: { day: '', time: '' }, publishers: null, accountHolder: '', maintenance: null });
  assert.doesNotThrow(() => validateParameters(params));
  assert.equal(parseImport(JSON.stringify(params), 'parametros.json').parameters.congregations[0].name, 'Garibaldi');
  params.congregations[0].publishers = 1.5;
  assert.throws(() => validateParameters(params), /congregação/);
  params.congregations[0].publishers = 0;
  params.congregations[0].midweek.time = '25:00';
  assert.throws(() => validateParameters(params), /congregação/);
  params.congregations[0].midweek.time = '';
  params.congregations[0].name = ' ';
  assert.throws(() => validateParameters(params), /congregação/);
});
