'use strict';

const fs = require('node:fs');
const path = require('node:path');

function findDependency(root, parent, name) {
  let directory = parent;
  for (;;) {
    const candidate = path.join(directory, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (directory === root) return null;
    directory = path.dirname(directory);
  }
}

function verifyDependencies(root) {
  root = path.resolve(root);
  const visited = new Set();
  const missing = [];

  function visit(directory) {
    if (visited.has(directory)) return;
    visited.add(directory);
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
    const optional = manifest.optionalDependencies || {};
    for (const name of Object.keys({ ...manifest.dependencies, ...optional })) {
      const dependency = findDependency(root, directory, name);
      if (dependency) visit(dependency);
      else if (!Object.hasOwn(optional, name)) {
        missing.push(`${manifest.name || path.relative(root, directory)} -> ${name}`);
      }
    }
  }

  visit(root);
  if (missing.length) {
    throw new Error(`Dependências ausentes no aplicativo empacotado:\n${missing.join('\n')}`);
  }
  return visited.size;
}

async function main() {
  const archive = path.resolve(process.argv[2]);
  const count = verifyDependencies(archive);
  const { annualWorkbook } = require(path.join(archive, 'lib', 'annual-xlsx.js'));
  const ExcelJS = require(path.join(archive, 'node_modules', 'exceljs'));
  const bytes = await annualWorkbook({ year: 2026, maintenanceRows: [], incomeRows: [] }, 'income');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  if (!workbook.getWorksheet('Receitas')) throw new Error('A planilha de verificação não foi gerada.');
  console.log(`Pacote validado: ${count} módulos e geração e leitura de Excel.`);
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { verifyDependencies };
