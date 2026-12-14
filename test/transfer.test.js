const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { blank, blankParameters, saveMonth, saveParameters, loadMonth, loadParameters } = require('../lib/storage');
const { periodMonths, yearMonths, createExport, parseImport, importData } = require('../lib/transfer');

test('períodos de auditoria incluem corretamente a virada do ano', () => {
  assert.deepEqual(periodMonths('2026-09'), ['2026-09', '2026-10', '2026-11']);
  assert.deepEqual(periodMonths('2026-12'), ['2026-12', '2027-01', '2027-02']);
  assert.deepEqual(periodMonths('2026-03'), ['2026-03', '2026-04', '2026-05']);
  assert.deepEqual(periodMonths('2026-06'), ['2026-06', '2026-07', '2026-08']);
  assert.throws(() => periodMonths('2026-10'), /começar/);
  assert.throws(() => periodMonths('9999-12'), /intervalo/);
});

test('exporta e importa ano completo preservando meses, parâmetros, anexos e backups', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-year-transfer-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'origem'), target = path.join(root, 'destino');
  const parameters = blankParameters();
  parameters.congregation = 'Comissão de origem';
  parameters.categories.income.push({ id: 'm', description: 'Manutenção', letter: 'M', maintenanceFee: true });
  await saveParameters(source, parameters);
  const months = yearMonths('2026');
  assert.equal(months.length, 12);
  for (const [index, month] of months.entries()) {
    if (index === 11) await assert.rejects(createExport(source, 'year', '2026'), /2026-12/);
    const data = blank();
    data.opening.bank = index * 100;
    data.entries.push({ id: `e${index}`, type: 'income', date: `${month}-01`, document: '1', description: 'Manutenção', category: 'Manutenção', categoryId: 'm', maintenanceFee: true, referenceMonth: month, amount: 100, account: 'bank', reserveUsed: 0, receipts: [], attachment: { name: 'recibo.pdf', data: 'YWJj' } });
    await saveMonth(source, month, data);
  }
  const bundle = parseImport(JSON.stringify(await createExport(source, 'year', '2026')), 'contas-2026.json');
  assert.deepEqual(bundle.months.map(entry => entry.month), months);
  const old = blankParameters(); old.congregation = 'Anterior';
  await saveParameters(target, old);
  const oldMonth = blank(); oldMonth.opening.bank = 5000;
  await saveMonth(target, '2026-06', oldMonth);
  const outside = blank(); outside.opening.bank = 999;
  await saveMonth(target, '2027-01', outside);
  const backup = await importData(target, bundle);
  assert.deepEqual((await loadParameters(target)).data, parameters);
  for (const [index, month] of months.entries()) {
    const data = (await loadMonth(target, month)).data;
    assert.equal(data.opening.bank, index * 100);
    assert.equal(data.entries[0].referenceMonth, month);
    assert.equal(data.entries[0].attachment.data, 'YWJj');
  }
  assert.deepEqual((await loadMonth(target, '2027-01')).data, outside);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(backup, 'parametros.json'), 'utf8')), old);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(backup, '2026', '06', '202606.json'), 'utf8')), oldMonth);
  assert.throws(() => yearMonths('2026-01'), /ano válido/);
  assert.throws(() => yearMonths('0000'), /ano válido/);
  const reversed = { ...bundle, months: [...bundle.months].reverse() };
  assert.throws(() => parseImport(JSON.stringify(reversed), 'dados.json'), /ano completo/);
  const mixed = structuredClone(bundle);
  mixed.months[11] = { month: '2027-01', data: blank() };
  assert.throws(() => parseImport(JSON.stringify(mixed), 'dados.json'), /ano completo/);
  const duplicate = structuredClone(bundle);
  duplicate.months[11] = duplicate.months[10];
  assert.throws(() => parseImport(JSON.stringify(duplicate), 'dados.json'), /duplicados/);
});

test('exporta e importa trimestre com parâmetros, anexos e cópias dos dados substituídos', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-transfer-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'origem'), target = path.join(root, 'destino');
  const parameters = blankParameters();
  parameters.congregation = 'Origem';
  parameters.categories.expense.push({ id: '1', description: 'Manutenção', letter: 'M' });
  parameters.documentCategories.push({ id: 'extrato', description: 'Extrato bancário', priority: 1 });
  await saveParameters(source, parameters);
  const data = blank();
  data.documents.push({ id: 'd', categoryId: 'extrato', category: 'Extrato bancário', priority: 1, description: 'Extrato de dezembro', attachment: { name: 'extrato.pdf', data: 'YWJj' } });
  data.entries.push({ id: '1', date: '2026-12-01', type: 'expense', document: '1', description: 'Material', category: 'Manutenção', account: 'bank', amount: 100, reserveUsed: 0, receipts: [{ id: 'r', company: 'Empresa', document: 'NF', date: '2026-12-01', description: 'Material', amount: 120, attachment: { name: 'nota.pdf', data: 'YWJj' }, difference: { description: 'Desconto', amount: -20, attachment: { name: 'recibo.pdf', data: 'YWJj' } } }], attachment: { name: 'nota.pdf', data: 'YWJj' } });
  await saveMonth(source, '2026-12', data);
  await saveMonth(source, '2027-01', blank());
  await assert.rejects(createExport(source, 'quarter', '2026-12'), /2027-02/);
  await saveMonth(source, '2027-02', blank());
  const bundle = parseImport(JSON.stringify(await createExport(source, 'quarter', '2026-12')), 'dados.json');
  const old = blankParameters(); old.congregation = 'Destino';
  await saveParameters(target, old);
  const oldMonth = blank(); oldMonth.opening.bank = 500;
  await saveMonth(target, '2026-12', oldMonth);
  const backup = await importData(target, bundle);
  assert.deepEqual((await loadParameters(target)).data, parameters);
  assert.deepEqual((await loadMonth(target, '2026-12')).data, data);
  assert.equal((await loadMonth(target, '2027-02')).exists, true);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(backup, 'parametros.json'), 'utf8')), old);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(backup, '2026', '12', '202612.json'), 'utf8')), oldMonth);
  const single = await createExport(source, 'month', '2026-12');
  assert.equal(single.months.length, 1);
  assert.deepEqual(single.parameters, parameters);
  assert.equal((await createExport(source, 'parameters')).months.length, 0);
  assert.deepEqual(parseImport(JSON.stringify(parameters), 'parametros.json').parameters, parameters);
});

test('rejeita importações inválidas antes de modificar dados', () => {
  const parameters = blankParameters();
  assert.throws(() => parseImport('{', 'dados.json'), /JSON válido/);
  assert.throws(() => parseImport(JSON.stringify(blank()), '202612.json'), { code: 'PARAMETERS_REQUIRED' });
  assert.throws(() => parseImport(JSON.stringify(blank()), 'contas.json'), /nome do arquivo mensal/);
  assert.equal(parseImport(JSON.stringify(blank()), '202612.json', JSON.stringify(parameters)).months[0].month, '2026-12');
  assert.throws(() => parseImport(JSON.stringify(blank()), '202612.json', '{}'), /não reconhecido/);
  const invalid = { format: 'contascf-transfer', version: 1, parameters, months: [{ month: '2026-12', data: blank() }, { month: '2026-12', data: blank() }, { month: '2027-02', data: blank() }] };
  assert.throws(() => parseImport(JSON.stringify(invalid), 'dados.json'), /duplicados/);
  invalid.months[1].month = '2027-03';
  assert.throws(() => parseImport(JSON.stringify(invalid), 'dados.json'), /trimestre/);
  const badMonth = blank();
  badMonth.reserveMovements = [{ id: 'm', type: 'increase', date: '2027-01-01', description: 'Reserva', amount: 1 }];
  assert.throws(() => parseImport(JSON.stringify({ format: 'contascf-transfer', version: 1, parameters, months: [{ month: '2026-12', data: badMonth }] }), 'dados.json'), /reserva inválida/);
  invalid.parameters.categories.expense.push({ id: '1', description: 'X', letter: 'x' });
  assert.throws(() => parseImport(JSON.stringify(invalid), 'dados.json'), /Classificações/);
});
