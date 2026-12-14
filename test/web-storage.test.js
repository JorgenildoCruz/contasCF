const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { open, store, blank, blankParameters } = require('../lib/web-storage');
const { encryptTransfer } = require('../lib/secrets');

async function database() { return store(await open(new IDBFactory())); }
function bundle(month = '2026-12') {
  const parameters = blankParameters();
  parameters.congregation = 'Comissão importada';
  return { format: 'contascf-transfer', version: 1, parameters, months: [{ month, data: blank() }] };
}
test('persiste parâmetros e meses e rejeita dados inválidos', async () => {
  const indexedDB = new IDBFactory();
  let db = store(await open(indexedDB));
  assert.equal((await db.loadParameters()).exists, false);
  assert.equal((await db.loadMonth('2026-12')).exists, false);
  const p = blankParameters(); p.congregation = 'Salão';
  await db.saveParameters(p);
  const data = blank(); data.opening.bank = 5000;
  await db.saveMonth('2026-12', data);
  db.close();
  db = store(await open(indexedDB));
  assert.equal((await db.loadParameters()).data.congregation, 'Salão');
  assert.equal((await db.loadMonth('2026-12')).data.opening.bank, 5000);
  await assert.rejects(db.saveMonth('2026-13', data), /Mês inválido/);
  await assert.rejects(db.saveMonth('2026-12', { ...data, reserveOpening: -1 }), /inválidos/);
  assert.equal((await db.loadMonth('2026-12')).data.opening.bank, 5000);
  db.close();
});
test('importação substitui somente meses recebidos e registra backup em transação', async () => {
  const db = await database();
  const old = blankParameters(); old.congregation = 'Anterior';
  await db.saveParameters(old);
  const previous = blank(); previous.opening.bank = 2000;
  await db.saveMonth('2026-12', previous);
  await db.saveMonth('2027-01', previous);
  const result = await db.importBundle(bundle(), 'backup-1');
  assert.deepEqual(result.months, ['2026-12']);
  assert.equal((await db.loadParameters()).data.congregation, 'Comissão importada');
  assert.equal((await db.loadMonth('2026-12')).data.opening.bank, 0);
  assert.equal((await db.loadMonth('2027-01')).data.opening.bank, 2000);
  const backup = await db.getBackup('backup-1');
  assert.equal(backup.records.parameters.congregation, 'Anterior');
  assert.equal(backup.records['month:2026-12'].opening.bank, 2000);
  assert.equal(backup.records['month:2027-01'], undefined);
  const altered = bundle(); altered.parameters.congregation = 'Não deve gravar';
  await assert.rejects(db.importBundle(altered, 'backup-1'));
  assert.equal((await db.loadParameters()).data.congregation, 'Comissão importada');
  assert.equal((await db.getBackup('backup-1')).records.parameters.congregation, 'Anterior');
  const invalid = bundle(); invalid.months[0].data.opening.bank = 'inválido';
  await assert.rejects(db.importBundle(invalid, 'backup-2'), /inválidos/);
  assert.equal(await db.getBackup('backup-2'), undefined);
  const protectedBundle = bundle();
  protectedBundle.parameters.statementPassword = await encryptTransfer('senha do extrato', 'senha mestra');
  await assert.rejects(db.importBundle(protectedBundle, 'backup-3'), /protegida para este dispositivo/);
  assert.equal(await db.getBackup('backup-3'), undefined);
  db.close();
});
test('exporta período completo e exige proteção portátil para a senha', async () => {
  const db = await database();
  await db.saveParameters(blankParameters());
  for (const month of ['2026-12', '2027-01', '2027-02']) await db.saveMonth(month, blank());
  const exported = await db.exportBundle('quarter', '2026-12');
  assert.deepEqual(exported.months.map(item => item.month), ['2026-12', '2027-01', '2027-02']);
  await assert.rejects(db.exportBundle('year', '2027'), /2027-03/);
  const params = blankParameters();
  params.statementPassword = { version: 1, mode: 'local', iv: Buffer.alloc(12).toString('base64'),
    tag: Buffer.alloc(16).toString('base64'), data: 'eA==', key: 'eA==' };
  await db.saveParameters(params);
  await assert.rejects(db.exportBundle('parameters'), /proteção da senha/);
  const protectedExport = await db.exportBundle('parameters', undefined, async () => encryptTransfer('senha', 'senha mestra'));
  assert.equal(protectedExport.parameters.statementPassword.mode, 'transfer');
  assert.equal((await db.loadParameters()).data.statementPassword.mode, 'local');
  db.close();
});
