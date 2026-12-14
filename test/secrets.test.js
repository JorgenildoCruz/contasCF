const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { encryptLocal, decryptLocal, encryptTransfer, decryptTransfer, validateSecret } = require('../lib/secrets');
const { blankParameters, validateParameters } = require('../lib/storage');
const { parseImport } = require('../lib/transfer');

function mockStorage() {
  const key = crypto.randomBytes(32);
  return {
    isEncryptionAvailable: () => true,
    encryptString(value) {
      const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]);
    },
    decryptString(bytes) {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(-16));
      return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString('utf8');
    }
  };
}
test('protege senha localmente e transfere entre usuários com senha mestra', async () => {
  const source = mockStorage(), destination = mockStorage(), password = 'senha do extrato ç123';
  const local = encryptLocal(password, source);
  assert.equal(validateSecret(local), true);
  assert.equal(decryptLocal(local, source), password);
  assert.throws(() => decryptLocal(local, destination), /desbloquear/);
  assert.equal(JSON.stringify(local).includes(password), false);
  const encrypted = await encryptTransfer(decryptLocal(local, source), 'senha-mestra');
  const params = blankParameters(); params.statementPassword = encrypted;
  validateParameters(params);
  const parsed = parseImport(JSON.stringify(params), 'parametros.json');
  assert.equal(JSON.stringify(parsed).includes(password), false);
  await assert.rejects(decryptTransfer(encrypted, 'senha-errada'), /incorreta/);
  const imported = encryptLocal(await decryptTransfer(parsed.parameters.statementPassword, 'senha-mestra'), destination);
  assert.equal(decryptLocal(imported, destination), password);
  assert.throws(() => decryptLocal(imported, source), /desbloquear/);
  await assert.rejects(encryptTransfer(password, 'curta'), /8 e 1024/);
  assert.throws(() => encryptLocal(password, { isEncryptionAvailable: () => false }), /não está disponível/);
  const changed = { ...encrypted, tag: Buffer.alloc(16).toString('base64') };
  await assert.rejects(decryptTransfer(changed, 'senha-mestra'), /alterado/);
  params.statementPassword = { ...local, iv: 'invalido' };
  assert.throws(() => validateParameters(params), /criptografada inválida/);
});
