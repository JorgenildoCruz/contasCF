'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.secretFormat = factory();
})(typeof globalThis === 'object' ? globalThis : this, () => {
  function base64(value, size) {
    if (typeof value !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return false;
    const length = value.length / 4 * 3 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);
    return size === undefined || length === size;
  }
  function validateSecret(value) {
    return value && value.version === 1 && ['local', 'transfer'].includes(value.mode) &&
      base64(value.iv, 12) && base64(value.tag, 16) && base64(value.data) && value.data.length > 0 && value.data.length <= 8192 &&
      (value.mode === 'local' ? base64(value.key) && value.key.length > 0 && value.key.length <= 8192 : base64(value.salt, 16));
  }
  return { validateSecret };
});
