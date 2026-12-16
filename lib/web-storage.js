'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./accounting'), require('./parameter-validation'), require('./transfer-format'));
  else root.webStorage = factory(root.accounting, root.parameterValidation, root.transferFormat);
})(typeof globalThis === 'object' ? globalThis : this, ({ validateMonth }, { validateParameters }, { parseImport, periodMonths, yearMonths }) => {
  const blank = () => ({ version: 1, congregation: '', city: '', state: '', address: '', opening: { donations: 0, bank: 0, other: 0 }, reserveOpening: 0, reserveIncrease: 0, reserveOpenings: {}, reserveMovements: [], entries: [], documents: [] });
  const blankParameters = () => ({ congregation: '', city: '', state: '', address: '', maintenancePerPublisher: null, congregations: [], futureReserves: [], categories: { income: [], expense: [] }, documentCategories: [] });
  const monthKey = month => {
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Mês inválido.');
    return `month:${month}`;
  };
  function localParameters(data) {
    validateParameters(data);
    if (data.statementPassword && data.statementPassword.mode !== 'local')
      throw new Error('A senha dos parâmetros precisa ser protegida para este dispositivo.');
  }
  function open(indexedDB, name = 'contascf') {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('records');
        request.result.createObjectStore('backups');
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Feche as outras janelas do aplicativo para abrir os dados.'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
    });
  }
  function transaction(db, stores, mode, action) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || new Error('Não foi possível gravar os dados locais.'));
      tx.onerror = () => {};
      try { action(tx, value => { result = value; }); }
      catch (error) {
        tx.onabort = () => reject(error);
        tx.abort();
      }
    });
  }
  function store(db) {
    const read = key => transaction(db, ['records'], 'readonly', (tx, done) => {
      const request = tx.objectStore('records').get(key);
      request.onsuccess = () => done(request.result);
    });
    const write = (key, value) => transaction(db, ['records'], 'readwrite', tx => tx.objectStore('records').put(value, key));
    return {
      async loadParameters() {
        const data = await read('parameters');
        if (data === undefined) return { exists: false, data: blankParameters() };
        localParameters(data);
        return { exists: true, data };
      },
      async saveParameters(data) { localParameters(data); await write('parameters', data); },
      async loadMonth(month) {
        const data = await read(monthKey(month));
        if (data === undefined) return { exists: false, data: blank() };
        validateMonth(month, data);
        return { exists: true, data };
      },
      async saveMonth(month, data) {
        const key = monthKey(month);
        validateMonth(month, data);
        await write(key, data);
      },
      async years() {
        return transaction(db, ['records'], 'readonly', (tx, done) => {
          const request = tx.objectStore('records').getAllKeys();
          request.onsuccess = () => done([...new Set(request.result.filter(key => typeof key === 'string' && /^month:\d{4}-(0[1-9]|1[0-2])$/.test(key)).map(key => key.slice(6, 10)))].sort());
        });
      },
      async exportBundle(type, start, protectPassword) {
        if (!['parameters', 'month', 'quarter', 'year'].includes(type)) throw new Error('Tipo de exportação inválido.');
        const months = type === 'parameters' ? [] : type === 'quarter' ? periodMonths(start) : type === 'year' ? yearMonths(start) : [start];
        for (const month of months) monthKey(month);
        const snapshot = await transaction(db, ['records'], 'readonly', (tx, done) => {
          const records = tx.objectStore('records'), values = {};
          const keys = ['parameters', ...months.map(monthKey)];
          let remaining = keys.length;
          for (const key of keys) {
            const request = records.get(key);
            request.onsuccess = () => {
              values[key] = request.result;
              if (--remaining === 0) done(values);
            };
          }
        });
        const parameters = snapshot.parameters;
        if (!parameters) throw new Error('Não há parâmetros salvos para exportar.');
        localParameters(parameters);
        const entries = months.map(month => {
          const data = snapshot[monthKey(month)];
          if (data === undefined) throw new Error(`Não há dados salvos para ${month}. Salve todos os meses antes de exportar.`);
          validateMonth(month, data);
          return { month, data };
        });
        if (parameters.statementPassword) {
          if (typeof protectPassword !== 'function') throw new Error('A proteção da senha para transferência não está disponível.');
          parameters.statementPassword = await protectPassword(parameters.statementPassword);
          validateParameters(parameters);
          if (parameters.statementPassword?.mode !== 'transfer') throw new Error('A senha para transferência não foi protegida corretamente.');
        }
        return { format: 'contascf-transfer', version: 1, parameters, months: entries };
      },
      async importBundle(bundle, backupId) {
        const verified = parseImport(JSON.stringify(bundle), 'transferencia.json');
        localParameters(verified.parameters);
        if (typeof backupId !== 'string' || !backupId) throw new Error('Identificação de backup inválida.');
        return transaction(db, ['records', 'backups'], 'readwrite', (tx, done) => {
          const records = tx.objectStore('records'), backups = tx.objectStore('backups');
          const keys = ['parameters', ...verified.months.map(({ month }) => monthKey(month))];
          const previous = {};
          let remaining = keys.length;
          for (const key of keys) {
            const request = records.get(key);
            request.onsuccess = () => {
              if (request.result !== undefined) previous[key] = request.result;
              if (--remaining !== 0) return;
              backups.add({ createdAt: new Date().toISOString(), records: previous }, backupId);
              records.put(verified.parameters, 'parameters');
              for (const item of verified.months) records.put(item.data, monthKey(item.month));
              done({ months: verified.months.map(item => item.month), backup: backupId });
            };
          }
        });
      },
      async getBackup(id) {
        return transaction(db, ['backups'], 'readonly', (tx, done) => {
          const request = tx.objectStore('backups').get(id);
          request.onsuccess = () => done(request.result);
        });
      },
      close() { db.close(); }
    };
  }
  return { open, store, blank, blankParameters };
});
