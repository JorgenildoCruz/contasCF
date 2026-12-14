const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { reportDir, reportFilesExist, originalReportsExist } = require('../lib/reports');

test('pasta de relatórios separa ano e mês e detecta arquivos sem criar pastas', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-report-paths-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = reportDir(root, '2026-12');
  assert.equal(dir, path.join(root, 'Relatórios', '2026', '12'));
  assert.throws(() => reportDir(root, '../dados'), /Mês inválido/);
  assert.equal(await reportFilesExist(root, '2026-12'), false);
  assert.equal(await originalReportsExist(root, '2026-12'), false);
  await fs.mkdir(path.join(dir, 'subpasta'), { recursive: true });
  assert.equal(await reportFilesExist(root, '2026-12'), false);
  await fs.writeFile(path.join(dir, 'recibo.pdf'), 'recibo');
  assert.equal(await reportFilesExist(root, '2026-12'), true);
  assert.equal(await originalReportsExist(root, '2026-12'), false);
  await fs.writeFile(path.join(dir, '01-S-26-2026-12-Folha de Contas.pdf'), 'relatório');
  assert.equal(await originalReportsExist(root, '2026-12'), true);
  assert.equal(await reportFilesExist(root, '2027-01'), false);
});
