const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { blank, blankParameters } = require('../lib/storage');
const desktop = require('../lib/transfer');

function browser() {
  const context = vm.createContext({});
  for (const name of ['renderer/receipt-math.js', 'lib/accounting.js', 'lib/secret-format.js',
    'lib/parameter-validation.js', 'lib/transfer-format.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), context);
  return context.transferFormat;
}

test('formato de transferência é validado no navegador com as mesmas regras do desktop', () => {
  const web = browser(), parameters = blankParameters();
  const makeMonth = month => {
    const data = blank();
    data.entries.push({ id: '1', date: `${month}-01`, type: 'income', account: 'bank',
      amount: 100, document: '1', description: 'Receita', category: 'Doação', receipts: [],
      attachment: { name: 'arquivo.pdf', data: 'cGRm' } });
    return { month, data };
  };
  for (const months of [[], ['2026-01'], ['2026-12', '2027-01', '2027-02'], desktop.yearMonths('2026')]) {
    const bundle = { format: 'contascf-transfer', version: 1, parameters, months: months.map(makeMonth) };
    const content = JSON.stringify(bundle);
    assert.deepEqual(JSON.parse(JSON.stringify(web.parseImport(content, 'exportacao.json'))), desktop.parseImport(content, 'exportacao.json'));
  }
  const invalid = { format: 'contascf-transfer', version: 1, parameters, months: [makeMonth('2026-01')] };
  invalid.months[0].data.entries[0].amount = -1;
  assert.throws(() => web.parseImport(JSON.stringify(invalid), 'arquivo.json'), /dados inválidos/);
  assert.throws(() => web.parseImport(JSON.stringify(blank()), '202601.json'), error => error.code === 'PARAMETERS_REQUIRED');
  const parsed = web.parseImport(JSON.stringify(blank()), '202601.json', JSON.stringify(parameters));
  assert.equal(parsed.months[0].month, '2026-01');
});
