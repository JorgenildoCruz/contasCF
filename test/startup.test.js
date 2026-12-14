const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');

test('exibe a abertura até a janela principal terminar de carregar e renderizar', async () => {
  const handlers = [], windows = [], errors = [];
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = {};
      this.visible = false;
      this.destroyed = false;
      windows.push(this);
    }
    async loadFile(file) { this.file = file; }
    show() { this.visible = true; }
    close() { this.destroyed = true; this.emit('closed'); }
    isDestroyed() { return this.destroyed; }
    static getAllWindows() { return windows.filter(win => !win.destroyed); }
  }
  const ipcMain = new EventEmitter();
  ipcMain.handle = name => handlers.push(name);
  const electron = {
    app: { isPackaged: false, whenReady: () => Promise.resolve(), on() {}, quit() {} },
    BrowserWindow, ipcMain,
    Menu: { buildFromTemplate: template => template, setApplicationMenu() {} },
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
  assert.equal(windows.length, 2);
  const [splash, main] = windows;
  assert.match(splash.file, /renderer[\\/]splash\.html$/);
  assert.match(main.file, /renderer[\\/]index\.html$/);
  assert.equal(splash.visible, true);
  assert.equal(main.visible, false);
  assert.match(main.options.icon, /renderer[\\/]assets[\\/]icon\.ico$/);
  main.emit('ready-to-show');
  ipcMain.emit('app:initialized', { sender: {} });
  assert.equal(main.visible, false);
  assert.equal(splash.destroyed, false);
  ipcMain.emit('app:initialized', { sender: main.webContents });
  assert.equal(main.visible, false);
  await new Promise(resolve => setTimeout(resolve, 1900));
  assert.equal(main.visible, true);
  assert.equal(splash.destroyed, true);
  assert.ok(handlers.includes('month:save'));
  assert.ok(handlers.includes('reports:export'));
});
