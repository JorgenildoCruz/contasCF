'use strict';
(() => {
  const native = window.Capacitor?.Plugins?.Contas;
  if (!native) throw new Error('Integração Android indisponível.');
  const db = webStorage.open(indexedDB).then(webStorage.store);
  const pdfjs = import('./vendor/pdf.mjs').then(module => {
    module.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.mjs', location.href).href;
    return module;
  });
  const statement = statementCore.create(() => pdfjs);
  const generated = new Map();
  let pending = null, menu = () => {};
  const bytesToBase64 = bytes => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  };
  const textFromBase64 = value => new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(value), c => c.charCodeAt(0)));
  const save = async (name, data, type) => {
    const result = await native.save({ name, data, type });
    return !!result?.saved;
  };
  const templates = async name => {
    const response = await fetch(`Modelo/${encodeURIComponent(name)}`);
    if (!response.ok) throw new Error(`Não foi possível carregar o modelo ${name}.`);
    return new Uint8Array(await response.arrayBuffer());
  };
  const encrypt = value => native.encrypt({ value });
  const decrypt = async secret => (await native.decrypt({ secret })).value;
  window.api = {
    initialized() {},
    onMenu(callback) { menu = callback; },
    loadParameters: async () => (await db).loadParameters(),
    saveParameters: async data => (await db).saveParameters(data),
    load: async month => (await db).loadMonth(month),
    save: async (month, data) => (await db).saveMonth(month, data),
    encryptPassword: encrypt,
    decryptPassword: decrypt,
    async previous(month) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Mês inválido.');
      const [year, value] = month.split('-').map(Number);
      const previous = value === 1 ? `${String(year - 1).padStart(4, '0')}-12` : `${year}-${String(value - 1).padStart(2, '0')}`;
      const item = await (await db).loadMonth(previous);
      if (!item.exists) throw new Error('Não há dados salvos para o mês anterior.');
      return accounting.summary(item.data);
    },
    async pickAttachment() {
      const file = await native.pick({ type: '*/*', maxBytes: 20 * 1024 * 1024 });
      if (!file?.data) return null;
      if (!/\.(pdf|png|jpe?g)$/i.test(file.name)) throw new Error('Selecione um PDF, PNG ou JPEG.');
      if (file.data.length > Math.ceil(20 * 1024 * 1024 / 3) * 4) throw new Error('O arquivo deve ter no máximo 20 MB.');
      return file;
    },
    inspectPdf: statement.inspectPdf,
    unlockPdf: statement.unlockPdf,
    async readStatement(attachment, password, month, bank) {
      if (bank !== 'next') throw new Error('Selecione um banco de extrato suportado.');
      return statement.readStatement(attachment, password, month);
    },
    async saveAttachment(attachment, asPdf = false) {
      const data = asPdf ? bytesToBase64(await reportCore.attachmentPdf(attachment)) : attachment.data;
      const name = asPdf ? attachment.name.replace(/\.[^.]+$/, '') + '.pdf' : attachment.name;
      return save(name, data, asPdf || /\.pdf$/i.test(name) ? 'application/pdf' : 'image/*');
    },
    async exportData(type, start, masterPassword) {
      const bundle = await (await db).exportBundle(type, start, async secret =>
        transferSecrets.encryptTransfer(await decrypt(secret), masterPassword));
      const text = JSON.stringify(bundle, null, 2);
      const name = type === 'parameters' ? 'parametros.json' : `contas-${start}.json`;
      return save(name, bytesToBase64(new TextEncoder().encode(text)), 'application/json');
    },
    async prepareImport() {
      pending = null;
      const file = await native.pick({ type: 'application/json' });
      if (!file?.data) return null;
      const content = textFromBase64(file.data);
      try { pending = transferFormat.parseImport(content, file.name); }
      catch (error) {
        if (error.code !== 'PARAMETERS_REQUIRED') throw error;
        const parameters = await native.pick({ type: 'application/json' });
        if (!parameters?.data) return null;
        pending = transferFormat.parseImport(content, file.name, textFromBase64(parameters.data));
      }
      return { needsPassword: pending.parameters.statementPassword?.mode === 'transfer' };
    },
    async confirmImport(password) {
      if (!pending) throw new Error('Nenhuma importação está aguardando confirmação.');
      const bundle = structuredClone(pending);
      if (bundle.parameters.statementPassword) {
        const secret = bundle.parameters.statementPassword;
        const value = secret.mode === 'transfer' ? await transferSecrets.decryptTransfer(secret, password) : await decrypt(secret);
        bundle.parameters.statementPassword = await encrypt(value);
      }
      const months = bundle.months.map(item => item.month).join(', ');
      if (!confirm(`Os parâmetros e os meses ${months || '(nenhum)'} serão substituídos. Exporte os dados atuais antes de continuar: as cópias internas ainda não podem ser restauradas pela interface. Continuar?`)) { pending = null; return null; }
      const result = await (await db).importBundle(bundle, crypto.randomUUID());
      pending = null;
      return { ...result, backup: 'armazenadas internamente; exporte seus dados antes de importar para poder restaurá-los' };
    },
    async cancelImport() { pending = null; },
    annualAnalysis: async (year, adjustment) => annualCore.annualAnalysis(await db, year, adjustment),
    async exportAnnual(year, type, adjustment, publishers) {
      const report = await annualCore.annualAnalysis(await db, year, adjustment, publishers);
      const bytes = new Uint8Array(await annualXlsx.annualWorkbook(report, type));
      return save(`analise-${type === 'income' ? 'receitas' : 'despesas'}-${year}.xlsx`, bytesToBase64(bytes), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    },
    async reportsExist() { return false; },
    async exportReports(month, data, detailed) {
      accounting.validateMonth(month, data);
      const storage = await db, parameters = (await storage.loadParameters()).data;
      const outputs = archiveNames.unique(await reportCore.buildMonth(data, month, templates, detailed, parameters.documentCategories || [], parameters.categories.expense));
      const zip = new JSZip();
      for (const [name, bytes] of outputs) zip.file(name, bytes);
      const archive = await zip.generateAsync({ type: 'uint8array' });
      if (!await save(`relatorios-${month}.zip`, bytesToBase64(archive), 'application/zip')) throw new Error('Exportação cancelada. Nenhum arquivo foi salvo.');
      await storage.saveMonth(month, data);
      generated.set(outputs[0][0], bytesToBase64(outputs[0][1]));
      return outputs.map(item => item[0]);
    },
    async receipt(month, receipt) {
      const data = bytesToBase64(await reportCore.receiptPdf(receipt, templates));
      const name = `recibo-S-24-${month}-${reportCore.safe(receipt.document)}.pdf`;
      if (!await save(name, data, 'application/pdf')) throw new Error('Salvamento do recibo cancelado.');
      generated.set(name, data);
      return name;
    },
    async open(file) {
      const data = generated.get(file);
      if (!data) throw new Error('Arquivo não está mais disponível para visualização.');
      await native.view({ data });
    },
    async previewPdf(attachment) { await native.view({ data: attachment.data }); }
  };
  window.addEventListener('DOMContentLoaded', () => {
    const nav = document.createElement('nav');
    nav.className = 'mobile-nav';
    nav.setAttribute('aria-label', 'Navegação principal');
    nav.innerHTML = '<button data-action="home">Início</button><button data-action="entry">Lançar</button><button data-action="parameters">Parâmetros</button><button data-action="annual-income">Receitas</button><button data-action="annual-expense">Despesas</button>';
    nav.addEventListener('click', event => {
      const action = event.target.closest('button')?.dataset.action;
      if (action === 'home') window.scrollTo({ top: 0, behavior: 'smooth' });
      else if (action) menu(action);
    });
    document.body.append(nav);
    document.querySelector('.local').textContent = '● Dados neste aparelho';
  });
})();
