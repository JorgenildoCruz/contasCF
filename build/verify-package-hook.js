'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

module.exports = async function verifyPackage(context) {
  const resources = path.join(context.appOutDir, 'resources');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'contascf-package-'));
  try {
    const archive = path.join(temporary, 'app.asar');
    fs.copyFileSync(path.join(resources, 'app.asar'), archive);
    const unpacked = path.join(resources, 'app.asar.unpacked');
    if (fs.existsSync(unpacked)) {
      fs.cpSync(unpacked, path.join(temporary, 'app.asar.unpacked'), { recursive: true });
    }
    execFileSync(require('electron'), [path.join(__dirname, 'verify-packaged.js'), archive], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'inherit'
    });
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
};
