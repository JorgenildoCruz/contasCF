const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const { loadMonth, saveMonth, monthDir, previousMonth, loadParameters, saveParameters } = require('./lib/storage');
const { summary, validateMonth } = require('./lib/accounting');
const { exportMonth, createReceipt, attachmentPdf } = require('./lib/reports');

const root = app.isPackaged ? (process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath('exe'))) : __dirname;
const templates = path.join(root, 'Modelo');

async function prepareTemplates() {
  if (!app.isPackaged) return;
  await fs.mkdir(templates, { recursive: true });
  for (const name of ['S-24_T.pdf', 'S-26_T.pdf', 'S-44_T.pdf']) {
    try { await fs.copyFile(path.join(process.resourcesPath, 'Modelo', name), path.join(templates, name), constants.COPYFILE_EXCL); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
}

function windowForApp() {
  const win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 380, minHeight: 600,
    title: 'Contas CF', backgroundColor: '#f4f6fa',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  const send = action => win.webContents.send('menu:action', action);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Ações', submenu: [
      { label: 'Parâmetros', click: () => send('parameters') },
      { label: 'Novo lançamento', accelerator: 'CmdOrCtrl+N', click: () => send('entry') },
      { label: 'Atualizar saldos', click: () => send('balances') },
      { type: 'separator' }, { label: 'Sair', role: 'quit' }
    ] },
    { label: 'Editar', submenu: [
      { label: 'Desfazer', role: 'undo' }, { label: 'Refazer', role: 'redo' }, { type: 'separator' },
      { label: 'Recortar', role: 'cut' }, { label: 'Copiar', role: 'copy' }, { label: 'Colar', role: 'paste' }, { label: 'Selecionar tudo', role: 'selectAll' }
    ] },
    { label: 'Visualizar', submenu: [{ label: 'Recarregar', role: 'reload' }, { label: 'Aumentar zoom', role: 'zoomIn' }, { label: 'Diminuir zoom', role: 'zoomOut' }, { label: 'Zoom padrão', role: 'resetZoom' }, { label: 'Tela cheia', role: 'togglefullscreen' }] }
  ]));
}

app.whenReady().then(async () => {
  await prepareTemplates();
  ipcMain.handle('parameters:load', async () => loadParameters(root));
  ipcMain.handle('parameters:save', async (_event, data) => saveParameters(root, data));
  ipcMain.handle('month:load', async (_event, month) => loadMonth(root, month));
  ipcMain.handle('month:save', async (_event, month, data) => {
    validateMonth(month, data);
    await saveMonth(root, month, data);
  });
  ipcMain.handle('month:previous', async (_event, month) => {
    const previous = await loadMonth(root, previousMonth(month));
    if (!previous.exists) throw new Error('Não há dados salvos para o mês anterior.');
    return summary(previous.data);
  });
  ipcMain.handle('attachment:pick', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'PDF ou imagem', extensions: ['pdf', 'png', 'jpg', 'jpeg'] }] });
    if (result.canceled) return null;
    const file = result.filePaths[0];
    const bytes = await fs.readFile(file);
    if (bytes.length > 20 * 1024 * 1024) throw new Error('O arquivo deve ter no máximo 20 MB.');
    return { name: path.basename(file), data: bytes.toString('base64') };
  });
  ipcMain.handle('attachment:save', async (_event, attachment, asPdf) => {
    const filename = asPdf ? path.parse(attachment.name).name + '.pdf' : path.basename(attachment.name);
    const result = await dialog.showSaveDialog({ defaultPath: filename });
    if (!result.canceled) await fs.writeFile(result.filePath, asPdf ? await attachmentPdf(attachment) : Buffer.from(attachment.data, 'base64'));
  });
  ipcMain.handle('reports:exist', async (_event, month) => {
    const dir = monthDir(root, month);
    const exists = await Promise.all(['01-S-26-', '02-S-44-'].map(async prefix => {
      try { await fs.access(path.join(dir, `${prefix}${month}.pdf`)); return true; }
      catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    }));
    return exists.some(Boolean);
  });
  ipcMain.handle('reports:export', async (_event, month, data, detailed, replaceReports) => {
    validateMonth(month, data);
    await saveMonth(root, month, data);
    return exportMonth(data, month, templates, monthDir(root, month), detailed, replaceReports);
  });
  ipcMain.handle('receipt:create', async (_event, month, receipt) => createReceipt(receipt, month, templates, monthDir(root, month)));
  ipcMain.handle('file:open', async (_event, file) => {
    const base = path.resolve(root, 'Dados') + path.sep;
    if (!path.resolve(file).startsWith(base)) throw new Error('Arquivo fora da pasta de dados.');
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
  });
  windowForApp();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) windowForApp(); });
}).catch(error => {
  dialog.showErrorBox('Não foi possível iniciar o Contas CF', error.message);
  app.quit();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
