'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.archiveNames = factory();
})(typeof globalThis === 'object' ? globalThis : this, () => {
  function unique(outputs) {
    const used = new Set();
    return outputs.map(([name, bytes]) => {
      const dot = name.lastIndexOf('.');
      const base = dot > 0 ? name.slice(0, dot) : name;
      const extension = dot > 0 ? name.slice(dot) : '';
      let candidate = name;
      for (let number = 2; used.has(candidate); number++) candidate = `${base} (${number})${extension}`;
      used.add(candidate);
      return [candidate, bytes];
    });
  }
  return { unique };
});
