'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('@cantoo/pdf-lib'), require('pdf-lib'), require('./statement-parser'));
  else root.statementCore = factory(root.CantooPDFLib, root.PDFLib, root.statementParser);
})(typeof globalThis === 'object' ? globalThis : this, (cantoo, pdfLib, { parseStatementPages }) => {
const { PDFDocument } = cantoo;

function create(getPdfjs) {

function pdfBytes(attachment) {
  if (!attachment || !/\.pdf$/i.test(attachment.name) || typeof attachment.data !== 'string')
    throw new Error('Selecione um arquivo PDF.');
  let bytes;
  try { bytes = Uint8Array.from(atob(attachment.data), character => character.charCodeAt(0)); }
  catch { throw new Error('Conteúdo do PDF inválido.'); }
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error('O PDF deve ter no máximo 20 MB.');
  return bytes;
}

async function openPdf(bytes, password) {
  const pdfjs = await getPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), password, useSystemFonts: true });
  try { return { doc: await task.promise, task }; }
  catch (error) {
    await task.destroy();
    if (error.name === 'PasswordException') throw new Error('Informe a senha correta do PDF.');
    throw new Error(`Não foi possível ler o PDF: ${error.message}`);
  }
}

async function unlockedAttachment(attachment, bytes, password, pageCount) {
  const unlocked = await PDFDocument.load(bytes, { password });
  const output = await unlocked.save();
  const verified = await pdfLib.PDFDocument.load(output);
  if (verified.getPageCount() !== pageCount) throw new Error('O PDF sem senha não preservou todas as páginas.');
  let binary = '';
  for (let i = 0; i < output.length; i += 8192) binary += String.fromCharCode(...output.subarray(i, i + 8192));
  return { name: attachment.name, data: btoa(binary) };
}

async function unlockPdf(attachment, password) {
  const bytes = pdfBytes(attachment);
  const { doc, task } = await openPdf(bytes, password);
  try { return await unlockedAttachment(attachment, bytes, password, doc.numPages); }
  finally { await task.destroy(); }
}
async function inspectPdf(attachment) {
  const bytes = pdfBytes(attachment);
  const pdfjs = await getPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  let doc;
  try { doc = await task.promise; }
  catch (error) {
    await task.destroy();
    if (error.name === 'PasswordException' && error.code === 1) return { needsPassword: true };
    throw new Error(`Não foi possível ler o PDF: ${error.message}`);
  }
  try {
    let parsed;
    try { parsed = await pdfLib.PDFDocument.load(bytes, { ignoreEncryption: true }); }
    catch (error) { throw new Error(`Não foi possível validar o PDF: ${error.message}`); }
    if (parsed.isEncrypted)
      return { needsPassword: false, attachment: await unlockedAttachment(attachment, bytes, '', doc.numPages) };
    return { needsPassword: false };
  }
  finally { await task.destroy(); }
}

async function readStatement(attachment, password, month) {
  const bytes = pdfBytes(attachment);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Mês inválido.');
  const { doc, task } = await openPdf(bytes, password);
  try {
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items);
    const entries = parseStatementPages(pages, month);
    return { entries, attachment: await unlockedAttachment(attachment, bytes, password, doc.numPages) };
  } finally { await task.destroy(); }
}

return { readStatement, parseStatementPages, unlockPdf, inspectPdf };
}
return { create };
});
