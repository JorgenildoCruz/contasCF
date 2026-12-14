const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { blank, blankParameters, loadParameters, loadMonth } = require('../lib/storage');

test('IPC exporta senha protegida por senha mestra e importa sem gravar senha incorreta', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-secret-ipc-'));
  t.after(() => fs.rm(root, { recursive:true, force:true }));
  const model = path.join(root, 'resources', 'Modelo');
  await fs.mkdir(model, { recursive:true });
  for (const name of ['S-24_T.pdf', 'S-26_T.pdf', 'S-44_T.pdf']) await fs.writeFile(path.join(model, name), 'modelo');
  const previousDir = process.env.PORTABLE_EXECUTABLE_DIR, previousResources = process.resourcesPath;
  process.env.PORTABLE_EXECUTABLE_DIR = root; process.resourcesPath = path.join(root, 'resources');
  t.after(() => {
    if (previousDir === undefined) delete process.env.PORTABLE_EXECUTABLE_DIR; else process.env.PORTABLE_EXECUTABLE_DIR = previousDir;
    process.resourcesPath = previousResources;
  });
  const handlers = new Map(), file = path.join(root, 'transferencia.json');
  class BrowserWindow extends EventEmitter {
    constructor() { super(); this.webContents = {}; }
    async loadFile() {}
    show() {}
    isDestroyed() { return false; }
    static getAllWindows() { return []; }
  }
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, handler) => handlers.set(name, handler);
  const electron = {
    app: { isPackaged:true, whenReady:() => Promise.resolve(), on() {}, quit() {} },
    BrowserWindow, ipcMain, shell:{},
    safeStorage: {
      isEncryptionAvailable:() => true,
      encryptString:value => Buffer.from(`protegido:${value}`),
      decryptString:bytes => bytes.toString().slice('protegido:'.length)
    },
    Menu:{ buildFromTemplate:template => template, setApplicationMenu() {} },
    dialog:{
      showErrorBox:(_title, message) => { throw new Error(message); },
      showSaveDialog:async () => ({ canceled:false, filePath:file }),
      showOpenDialog:async () => ({ canceled:false, filePaths:[file] }),
      showMessageBox:async () => ({ response:1 })
    }
  };
  const original = Module._load;
  try {
    Module._load = function(request, ...args) { return request === 'electron' ? electron : original.call(this, request, ...args); };
    require('../index');
    await new Promise(resolve => setTimeout(resolve, 150));
  } finally { Module._load = original; }
  const invoke = (name, ...args) => handlers.get(name)({}, ...args);
  const params = blankParameters();
  params.statementPassword = await invoke('password:encrypt', 'segredo-extrato');
  await invoke('parameters:save', params);
  for (let month = 1; month <= 12; month++) {
    const data = blank(); data.opening.bank = month * 100;
    await invoke('month:save', `2026-${String(month).padStart(2, '0')}`, data);
  }
  await invoke('data:export', 'year', '2026', 'senha-mestra');
  const transfer = await fs.readFile(file, 'utf8');
  assert.equal(transfer.includes('segredo-extrato'), false);
  assert.equal(JSON.parse(transfer).parameters.statementPassword.mode, 'transfer');
  assert.equal(JSON.parse(transfer).months.length, 12);
  params.statementPassword = await invoke('password:encrypt', 'senha-atual');
  await invoke('parameters:save', params);
  await invoke('month:save', '2026-06', blank());
  assert.deepEqual(await invoke('data:import-prepare'), { needsPassword:true });
  await assert.rejects(invoke('data:import-confirm', 'senha-errada'), /incorreta/);
  assert.equal(await invoke('password:decrypt', (await loadParameters(root)).data.statementPassword), 'senha-atual');
  const result = await invoke('data:import-confirm', 'senha-mestra');
  assert.ok(result.backup);
  const imported = (await loadParameters(root)).data;
  assert.equal(imported.statementPassword.mode, 'local');
  assert.equal(await invoke('password:decrypt', imported.statementPassword), 'segredo-extrato');
  assert.equal((await loadMonth(root, '2026-06')).data.opening.bank, 600);
  const saved = await fs.readFile(path.join(root, 'Dados', 'parametros.json'), 'utf8');
  assert.equal(saved.includes('segredo-extrato'), false);
});
