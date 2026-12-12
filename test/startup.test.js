const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

test('registra os serviços e abre a janela na inicialização', async () => {
  const handlers = [], opened = [], errors = [];
  class BrowserWindow {
    loadFile(file) { opened.push(file); }
    static getAllWindows() { return []; }
  }
  const electron = {
    app: { isPackaged: false, whenReady: () => Promise.resolve(), on() {}, quit() {} },
    BrowserWindow,
    Menu: { buildFromTemplate: template => template, setApplicationMenu() {} },
    ipcMain: { handle(name) { handlers.push(name); } },
    dialog: { showErrorBox(title, message) { errors.push([title, message]); } },
    shell: {}
  };
  const original = Module._load;
  try {
    Module._load = function (request, ...args) {
      return request === 'electron' ? electron : original.call(this, request, ...args);
    };
    require('../index');
    await new Promise(resolve => setImmediate(resolve));
  } finally { Module._load = original; }
  assert.deepEqual(errors, []);
  assert.equal(opened.length, 1);
  assert.ok(opened[0].endsWith('renderer\\index.html') || opened[0].endsWith('renderer/index.html'));
  assert.ok(handlers.includes('month:save'));
  assert.ok(handlers.includes('reports:export'));
});
