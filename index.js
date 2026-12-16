const { app, BrowserWindow, ipcMain, dialog, shell, Menu, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const { loadMonth, saveMonth, previousMonth, loadParameters, saveParameters } = require('./lib/storage');
const { summary, validateMonth } = require('./lib/accounting');
const { exportMonth, createReceipt, attachmentPdf, reportDir, reportFilesExist, originalReportsExist } = require('./lib/reports');
const { createExport, parseImport, importData } = require('./lib/transfer');
const { readStatement, unlockPdf, inspectPdf } = require('./lib/statement');
const { encryptLocal, decryptLocal, encryptTransfer, decryptTransfer } = require('./lib/secrets');
const { annualAnalysis } = require('./lib/annual');
const { annualWorkbook } = require('./lib/annual-xlsx');
const { reserveStatement, reserveStatementPdf } = require('./lib/reserve-statement');

const root = app.isPackaged ? (process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath('exe'))) : __dirname;
const templates = path.join(root, 'Modelo');
const icon = path.join(__dirname, 'renderer', 'assets', 'icon.ico');

async function prepareTemplates() {
  if (!app.isPackaged) return;
  await fs.mkdir(templates, { recursive: true });
  for (const name of ['S-24_T.pdf', 'S-26_T.pdf', 'S-44_T.pdf']) {
    try { await fs.copyFile(path.join(process.resourcesPath, 'Modelo', name), path.join(templates, name), constants.COPYFILE_EXCL); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
}

async function windowForApp(splash) {
  const win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 380, minHeight: 600,
    title: 'Contas CF', backgroundColor: '#f4f6fa', icon, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  let painted = false, initialized = false, splashTimeElapsed = !splash;
  const showWhenReady = () => {
    if (!painted || !initialized || !splashTimeElapsed || win.isDestroyed()) return;
    win.show();
    if (splash && !splash.isDestroyed()) splash.close();
  };
  win.once('ready-to-show', () => { painted = true; showWhenReady(); });
  if (splash) setTimeout(() => { splashTimeElapsed = true; showWhenReady(); }, 1800);
  const onInitialized = event => {
    if (event.sender !== win.webContents) return;
    ipcMain.removeListener('app:initialized', onInitialized);
    initialized = true;
    showWhenReady();
  };
  ipcMain.on('app:initialized', onInitialized);
  win.once('closed', () => { ipcMain.removeListener('app:initialized', onInitialized); });
  const send = action => win.webContents.send('menu:action', action);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Ações', submenu: [
      { label: 'Parâmetros', click: () => send('parameters') },
      { label: 'Novo lançamento', accelerator: 'CmdOrCtrl+N', click: () => send('entry') },
      { label: 'Atualizar saldos', click: () => send('balances') },
      { type: 'separator' },
      { label: 'Exportar dados JSON', click: () => send('export-data') },
      { label: 'Importar dados JSON', click: () => send('import-data') },
      { type: 'separator' }, { label: 'Sair', role: 'quit' }
    ] },
    { label: 'Editar', submenu: [
      { label: 'Desfazer', role: 'undo' }, { label: 'Refazer', role: 'redo' }, { type: 'separator' },
      { label: 'Recortar', role: 'cut' }, { label: 'Copiar', role: 'copy' }, { label: 'Colar', role: 'paste' }, { label: 'Selecionar tudo', role: 'selectAll' }
    ] },
    { label: 'Visualizar', submenu: [
      { label: 'Análise anual', submenu: [
        { label: 'Análise de Receitas', click: () => send('annual-income') },
        { label: 'Análise de Despesas', click: () => send('annual-expense') }
      ] }, { type: 'separator' },
      { label: 'Recarregar', role: 'reload' }, { label: 'Aumentar zoom', role: 'zoomIn' }, { label: 'Diminuir zoom', role: 'zoomOut' }, { label: 'Zoom padrão', role: 'resetZoom' }, { label: 'Tela cheia', role: 'togglefullscreen' }] }
  ]));
  await win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

function startupError(error) {
  dialog.showErrorBox('Não foi possível iniciar o Contas CF', error.message);
  app.quit();
}

app.whenReady().then(async () => {
  const splash = new BrowserWindow({
    width: 760, height: 460, resizable: false, frame: false, show: false,
    title: 'Contas CF', backgroundColor: '#16395e', icon,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  await splash.loadFile(path.join(__dirname, 'renderer', 'splash.html'));
  splash.show();
  await prepareTemplates();
  ipcMain.handle('parameters:load', async () => loadParameters(root));
  ipcMain.handle('parameters:save', async (_event, data) => {
    if (data.statementPassword && data.statementPassword.mode !== 'local') throw new Error('A senha dos parâmetros precisa ser protegida para este usuário.');
    return saveParameters(root, data);
  });
  ipcMain.handle('password:encrypt', async (_event, value) => encryptLocal(value, safeStorage));
  ipcMain.handle('password:decrypt', async (_event, value) => decryptLocal(value, safeStorage));
  ipcMain.handle('data:export', async (_event, type, start, masterPassword) => {
    const bundle = await createExport(root, type, start);
    if (bundle.parameters.statementPassword) {
      const password = decryptLocal(bundle.parameters.statementPassword, safeStorage);
      bundle.parameters.statementPassword = await encryptTransfer(password, masterPassword);
    }
    const name = type === 'parameters' ? 'parametros' : type === 'month' || type === 'year' ? `contas-${start}` : `contas-${bundle.months[0].month}-a-${bundle.months[2].month}`;
    const result = await dialog.showSaveDialog({ title: 'Exportar dados', defaultPath: `${name}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (result.canceled) return false;
    await fs.writeFile(result.filePath, JSON.stringify(bundle, null, 2), 'utf8');
    return true;
  });
  let pendingImport = null;
  ipcMain.handle('data:import-prepare', async () => {
    pendingImport = null;
    const result = await dialog.showOpenDialog({ title: 'Importar dados', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (result.canceled) return null;
    const file = result.filePaths[0];
    const content = await fs.readFile(file, 'utf8');
    let bundle;
    try { bundle = parseImport(content, path.basename(file)); }
    catch (error) {
      if (error.code !== 'PARAMETERS_REQUIRED') throw error;
      const parameters = await dialog.showOpenDialog({ title: 'Selecione os parâmetros correspondentes', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (parameters.canceled) return null;
      bundle = parseImport(content, path.basename(file), await fs.readFile(parameters.filePaths[0], 'utf8'));
    }
    pendingImport = bundle;
    return { needsPassword: bundle.parameters.statementPassword?.mode === 'transfer' };
  });
  ipcMain.handle('data:import-cancel', async () => { pendingImport = null; });
  ipcMain.handle('data:import-confirm', async (_event, masterPassword) => {
    if (!pendingImport) throw new Error('Nenhuma importação está aguardando confirmação.');
    const bundle = structuredClone(pendingImport);
    if (bundle.parameters.statementPassword) {
      const protectedPassword = bundle.parameters.statementPassword;
      const password = protectedPassword.mode === 'transfer'
        ? await decryptTransfer(protectedPassword, masterPassword)
        : decryptLocal(protectedPassword, safeStorage);
      bundle.parameters.statementPassword = encryptLocal(password, safeStorage);
    }
    const months = bundle.months.map(entry => entry.month).join(', ');
    const confirmation = await dialog.showMessageBox({
      type: 'warning', title: 'Confirmar importação', buttons: ['Cancelar', 'Importar e substituir'], defaultId: 0, cancelId: 0, noLink: true,
      message: 'Os parâmetros existentes serão substituídos.',
      detail: months ? `Os dados dos meses ${months} também serão substituídos. Os arquivos existentes serão copiados para Dados\\Backups antes da importação.` : 'Os parâmetros existentes serão copiados para Dados\\Backups antes da importação.'
    });
    if (confirmation.response !== 1) { pendingImport = null; return null; }
    pendingImport = null;
    const backup = await importData(root, bundle);
    return { months: bundle.months.map(entry => entry.month), backup };
  });
  ipcMain.handle('month:load', async (_event, month) => loadMonth(root, month));
  ipcMain.handle('annual:load', async (_event, year, adjustment) => annualAnalysis(root, year, adjustment));
  ipcMain.handle('annual:export', async (_event, year, type, adjustment, publishers) => {
    if (!['income', 'expense'].includes(type)) throw new Error('Tipo de análise inválido.');
    const report = await annualAnalysis(root, year, adjustment, publishers);
    const result = await dialog.showSaveDialog({ title: 'Exportar análise anual', defaultPath: `analise-${type === 'income' ? 'receitas' : 'despesas'}-${year}.xlsx`, filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
    if (result.canceled) return false;
    await fs.writeFile(result.filePath, await annualWorkbook(report, type));
    return true;
  });
  ipcMain.handle('reserve:statement', async (_event, reserveId, reserveName, start, end) =>
    reserveStatement(root, reserveId, reserveName, start, end));
  ipcMain.handle('reserve:statement-export', async (_event, reserveId, reserveName, start, end) => {
    const report = await reserveStatement(root, reserveId, reserveName, start, end);
    const parameters = await loadParameters(root);
    const result = await dialog.showSaveDialog({
      title: 'Emitir extrato da reserva',
      defaultPath: `extrato-reserva-${reserveName.replace(/[<>:"/\\|?*]/g, '-')}-${start}-${end}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
    if (result.canceled) return false;
    await fs.writeFile(result.filePath, await reserveStatementPdf(report, parameters.data));
    return true;
  });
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
  ipcMain.handle('statement:read', async (_event, attachment, password, month, bank) => {
    if (bank !== 'next') throw new Error('Selecione um banco de extrato suportado.');
    return readStatement(attachment, password, month);
  });
  ipcMain.handle('attachment:unlock-pdf', async (_event, attachment, password) => unlockPdf(attachment, password));
  ipcMain.handle('attachment:inspect-pdf', async (_event, attachment) => inspectPdf(attachment));
  ipcMain.handle('attachment:save', async (_event, attachment, asPdf) => {
    const filename = asPdf ? path.parse(attachment.name).name + '.pdf' : path.basename(attachment.name);
    const result = await dialog.showSaveDialog({ defaultPath: filename });
    if (!result.canceled) await fs.writeFile(result.filePath, asPdf ? await attachmentPdf(attachment) : Buffer.from(attachment.data, 'base64'));
  });
  ipcMain.handle('reports:exist', async (_event, month) => originalReportsExist(root, month));
  ipcMain.handle('reports:folder-exists', async (_event, month) => reportFilesExist(root, month));
  ipcMain.handle('reports:open-folder', async (_event, month) => {
    if (!await reportFilesExist(root, month)) throw new Error('Não há arquivos na pasta de relatórios deste mês.');
    const error = await shell.openPath(reportDir(root, month));
    if (error) throw new Error(error);
  });
  ipcMain.handle('reports:export', async (_event, month, data, detailed, replaceReports) => {
    validateMonth(month, data);
    await saveMonth(root, month, data);
    const parameters = await loadParameters(root);
    return exportMonth(data, month, templates, reportDir(root, month), detailed, replaceReports, parameters.data.documentCategories || [], parameters.data.categories.expense, parameters.data.futureReserves || []);
  });
  ipcMain.handle('receipt:create', async (_event, month, receipt) => createReceipt(receipt, month, templates, reportDir(root, month)));
  ipcMain.handle('file:open', async (_event, file) => {
    const base = path.resolve(root, 'Relatórios') + path.sep;
    if (typeof file !== 'string' || !path.resolve(file).startsWith(base)) throw new Error('Arquivo fora da pasta de relatórios.');
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
  });
  await windowForApp(splash);
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) windowForApp().catch(startupError); });
}).catch(startupError);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
