const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { monthDir, loadMonth, loadParameters, validateParameters, saveMonth, saveParameters } = require('./storage');
const { periodMonths, yearMonths, parseImport } = require('./transfer-format');

async function createExport(root, type, start) {
  if (!['parameters', 'month', 'quarter', 'year'].includes(type)) throw new Error('Tipo de exportação inválido.');
  const params = await loadParameters(root);
  if (!params.exists) throw new Error('Não há parâmetros salvos para exportar.');
  validateParameters(params.data);
  const months = type === 'parameters' ? [] : type === 'quarter' ? periodMonths(start) : type === 'year' ? yearMonths(start) : [start];
  const entries = [];
  for (const month of months) {
    const result = await loadMonth(root, month);
    if (!result.exists) throw new Error(`Não há dados salvos para ${month}. Salve todos os meses antes de exportar.`);
    entries.push({ month, data: result.data });
  }
  return { format: 'contascf-transfer', version: 1, parameters: params.data, months: entries };
}

async function importData(root, bundle) {
  const backup = path.join(root, 'Dados', 'Backups', `importacao-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID()}`);
  const files = [path.join(root, 'Dados', 'parametros.json'), ...bundle.months.map(({ month }) => path.join(monthDir(root, month), `${month.replace('-', '')}.json`))];
  await fs.mkdir(backup, { recursive: true });
  for (const file of files) {
    let contents;
    try { contents = await fs.readFile(file); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    const destination = path.join(backup, path.relative(path.join(root, 'Dados'), file));
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, contents, { flag: 'wx' });
  }
  try {
    await saveParameters(root, bundle.parameters);
    for (const entry of bundle.months) await saveMonth(root, entry.month, entry.data);
  } catch (error) {
    throw new Error(`A importação não foi concluída e pode estar parcial. Consulte as cópias de segurança em ${backup}. Detalhe: ${error.message}`);
  }
  return backup;
}

module.exports = { periodMonths, yearMonths, createExport, parseImport, importData };
