const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { validateSecret } = require('./secret-format');
const pbkdf2 = promisify(crypto.pbkdf2);

function seal(value, key, extra) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { version: 1, ...extra, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function open(envelope, key) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]).toString('utf8');
}
function requireProtection(safeStorage) {
  if (!safeStorage?.isEncryptionAvailable()) throw new Error('A proteção de senhas do sistema operacional não está disponível.');
}
function encryptLocal(value, safeStorage) {
  if (typeof value !== 'string' || !value || value.length > 1024) throw new Error('Senha do extrato inválida.');
  requireProtection(safeStorage);
  const key = crypto.randomBytes(32);
  try { return seal(value, key, { mode: 'local', key: safeStorage.encryptString(key.toString('base64')).toString('base64') }); }
  finally { key.fill(0); }
}
function decryptLocal(envelope, safeStorage) {
  if (!validateSecret(envelope) || envelope.mode !== 'local') throw new Error('Senha do extrato protegida inválida ou não pertencente a este computador.');
  requireProtection(safeStorage);
  let key;
  try {
    key = Buffer.from(safeStorage.decryptString(Buffer.from(envelope.key, 'base64')), 'base64');
    return open(envelope, key);
  } catch { throw new Error('Não foi possível desbloquear a senha do extrato com o usuário atual do sistema.'); }
  finally { key?.fill(0); }
}
async function transferKey(password, salt) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 1024) throw new Error('A senha mestra deve ter entre 8 e 1024 caracteres.');
  return pbkdf2(password, salt, 310000, 32, 'sha256');
}
async function encryptTransfer(value, password) {
  const salt = crypto.randomBytes(16), key = await transferKey(password, salt);
  try { return seal(value, key, { mode: 'transfer', salt: salt.toString('base64') }); }
  finally { key.fill(0); }
}
async function decryptTransfer(envelope, password) {
  if (!validateSecret(envelope) || envelope.mode !== 'transfer') throw new Error('Senha de transferência inválida.');
  const key = await transferKey(password, Buffer.from(envelope.salt, 'base64'));
  try { return open(envelope, key); }
  catch { throw new Error('Senha mestra incorreta ou arquivo de transferência alterado.'); }
  finally { key.fill(0); }
}
module.exports = { validateSecret, encryptLocal, decryptLocal, encryptTransfer, decryptTransfer };
