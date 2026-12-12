(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.entryOrdering = factory();
})(globalThis, function () {
  const priority = { income: 0, transfer: 1, expense: 2 };
  const documentOrder = (a, b) => a.document.localeCompare(b.document, 'pt-BR', { numeric: true });

  function compareEntries(a, b) {
    return a.date.localeCompare(b.date) ||
      priority[a.type] - priority[b.type] ||
      documentOrder(a, b);
  }

  function sortEntries(entries) {
    return [...entries].sort(compareEntries);
  }

  return { compareEntries, sortEntries };
});
