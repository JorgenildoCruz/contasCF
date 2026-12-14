'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.receiptMath = factory();
})(typeof globalThis === 'object' ? globalThis : this, () => {
  const adjustedAmount = receipt => receipt.amount + (receipt.difference?.amount ?? 0);
  const total = receipts => receipts.reduce((sum, receipt) => sum + adjustedAmount(receipt), 0);
  return { adjustedAmount, total };
});
