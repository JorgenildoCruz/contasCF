const fs = require('node:fs/promises');
const path = require('node:path');
const { loadMonth, loadParameters } = require('./storage');
const core = require('./annual-core');

async function annualAnalysis(root, year, adjustment, publisherOverride) {
  const storage = {
    loadParameters: () => loadParameters(root),
    loadMonth: month => loadMonth(root, month),
    async years() {
      let directories;
      try { directories = await fs.readdir(path.join(root, 'Dados'), { withFileTypes: true }); }
      catch (error) { if (error.code !== 'ENOENT') throw error; directories = []; }
      return directories.filter(d => d.isDirectory() && /^\d{4}$/.test(d.name)).map(d => d.name).sort();
    }
  };
  return core.annualAnalysis(storage, year, adjustment, publisherOverride);
}
module.exports = { annualAnalysis, monthNames: core.monthNames };
