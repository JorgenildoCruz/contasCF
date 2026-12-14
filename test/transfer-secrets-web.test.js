const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const desktop = require('../lib/secrets');

function browser() {
  const context = vm.createContext({ crypto: webcrypto, TextEncoder, TextDecoder, btoa, atob, Uint8Array });
  for (const name of ['secret-format.js', 'transfer-secrets-web.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'lib', name), 'utf8'), context);
  return context.transferSecrets;
}

test('criptografia de transferência é interoperável entre Node e Web Crypto', async () => {
  const web = browser(), password = 'senha mestra ç 🔐', value = 'senha do extrato á 🔑';
  const fromDesktop = await desktop.encryptTransfer(value, password);
  assert.equal(await web.decryptTransfer(fromDesktop, password), value);
  const fromWeb = await web.encryptTransfer(value, password);
  assert.equal(desktop.validateSecret(fromWeb), true);
  assert.equal(await desktop.decryptTransfer(fromWeb, password), value);
  assert.equal(JSON.stringify(fromWeb).includes(value), false);
  await assert.rejects(web.decryptTransfer(fromDesktop, 'senha incorreta'), /incorreta/);
  await assert.rejects(desktop.decryptTransfer(fromWeb, 'senha incorreta'), /incorreta/);
  await assert.rejects(web.decryptTransfer({ ...fromDesktop, tag: btoa('x'.repeat(16)) }, password), /alterado/);
  await assert.rejects(web.decryptTransfer({ ...fromDesktop, salt: 'inválido' }, password), /transferência inválida/);
  await assert.rejects(web.encryptTransfer(value, 'curta'), /8 e 1024/);
});
