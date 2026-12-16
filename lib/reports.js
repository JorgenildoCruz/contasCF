const fs = require('node:fs/promises');
const path = require('node:path');
const core = require('./reports-core');

const templatesAt = dir => name => fs.readFile(path.join(dir, name));
const sheet = (data, month, templates, detailed) => core.sheet(data, month, templatesAt(templates), detailed);
const monthlyReport = (data, month, templates, expenseCategories, futureReserves) => core.monthlyReport(data, month, templatesAt(templates), expenseCategories, futureReserves);
const receiptPdf = (receipt, templates) => core.receiptPdf(receipt, templatesAt(templates));
const { attachmentPdf } = core;
const { monthDir } = require('./storage');

function reportDir(root, month) {
  const dataDir = monthDir(root, month);
  return path.join(root, 'Relatórios', path.basename(path.dirname(dataDir)), path.basename(dataDir));
}
async function reportFilesExist(root, month) {
  try {
    const entries = await fs.readdir(reportDir(root, month), { withFileTypes: true });
    return entries.some(entry => entry.isFile());
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
async function originalReportsExist(root, month) {
  const dir = reportDir(root, month);
  const names = [`01-S-26-${month}-Folha de Contas.pdf`, `02-S-44-${month}-Relatório Mensal.pdf`];
  const exists = await Promise.all(names.map(async name => {
    try { await fs.access(path.join(dir, name)); return true; }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  }));
  return exists.some(Boolean);
}

async function writeUnique(dir, name, bytes) {
  await fs.mkdir(dir, { recursive: true });
  const ext = path.extname(name), base = name.slice(0, -ext.length);
  for (let i = 0; i < 10000; i++) {
    const file = path.join(dir, `${base}${i ? `-${i}` : ''}${ext}`);
    try { await fs.writeFile(file, bytes, { flag: 'wx' }); return file; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw new Error('Não foi possível criar um nome de arquivo disponível.');
}
async function exportMonth(data, month, templates, dir, detailed, replaceReports = false, documentCategories = [], expenseCategories = [], futureReserves = []) {
  const outputs = await core.buildMonth(data, month, templatesAt(templates), detailed, documentCategories, expenseCategories, futureReserves);
  const files = [];
  for (const [index, [name, bytes]] of outputs.entries()) {
    if (replaceReports && index < 2) {
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, name);
      const temporary = path.join(dir, `.relatorio-${require('node:crypto').randomUUID()}.tmp`);
      try { await fs.writeFile(temporary, bytes, { flag: 'wx' }); await fs.rename(temporary, file); }
      catch (error) { await fs.rm(temporary, { force: true }); throw error; }
      files.push(file);
    } else files.push(await writeUnique(dir, name, bytes));
  }
  return files;
}
async function createReceipt(receipt, month, templates, dir) {
  return writeUnique(dir, `03-${core.safe(receipt.date.replaceAll('-', ''))}-${core.safe(receipt.document)}-recibo-S-24.pdf`, await receiptPdf(receipt, templates));
}
module.exports = { sheet, monthlyReport, receiptPdf, attachmentPdf, exportMonth, createReceipt, reportDir, reportFilesExist, originalReportsExist };
