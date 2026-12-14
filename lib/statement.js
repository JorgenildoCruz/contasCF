const { create } = require('./statement-core');
module.exports = create(() => import('pdfjs-dist/legacy/build/pdf.mjs'));
