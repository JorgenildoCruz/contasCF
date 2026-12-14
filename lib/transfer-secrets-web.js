'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./secret-format'));
  else root.transferSecrets = factory(root.secretFormat);
})(typeof globalThis === 'object' ? globalThis : this, ({ validateSecret }) => {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });

  function encode(bytes) {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }
  function decode(value) {
    return Uint8Array.from(atob(value), character => character.charCodeAt(0));
  }
  async function keyFor(password, salt) {
    if (typeof password !== 'string' || password.length < 8 || password.length > 1024)
      throw new Error('A senha mestra deve ter entre 8 e 1024 caracteres.');
    const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' },
      material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encryptTransfer(value, password) {
    if (typeof value !== 'string' || !value || value.length > 1024) throw new Error('Senha do extrato inválida.');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await keyFor(password, salt);
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, encoder.encode(value)));
    return { version: 1, mode: 'transfer', salt: encode(salt), iv: encode(iv),
      tag: encode(encrypted.subarray(encrypted.length - 16)), data: encode(encrypted.subarray(0, -16)) };
  }
  async function decryptTransfer(envelope, password) {
    if (!validateSecret(envelope) || envelope.mode !== 'transfer') throw new Error('Senha de transferência inválida.');
    const key = await keyFor(password, decode(envelope.salt));
    const data = decode(envelope.data), tag = decode(envelope.tag);
    const encrypted = new Uint8Array(data.length + tag.length);
    encrypted.set(data);
    encrypted.set(tag, data.length);
    try {
      return decoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(envelope.iv), tagLength: 128 }, key, encrypted));
    } catch { throw new Error('Senha mestra incorreta ou arquivo de transferência alterado.'); }
  }
  return { encryptTransfer, decryptTransfer };
});
