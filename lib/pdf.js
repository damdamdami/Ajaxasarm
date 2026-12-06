'use strict';

const QRCode = require('qrcode');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { signatureCode } = require('./signature');

const A4 = { w: 595.28, h: 841.89 };

const INK = rgb(0.05, 0.05, 0.25);
const PAPER = rgb(1, 1, 0.95);
const ACCENT = rgb(0.75, 0.1, 0.35);

async function buildTicketPdf({ token, boleto, baseUrl }) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const courier = await pdf.embedFont(StandardFonts.Courier);

  pdf.setTitle(`Boleto Digital #${boleto}`);
  pdf.setAuthor('Promocion QR Retro');
  pdf.setSubject(`Token: ${token}`);
  pdf.setKeywords([
    `token=${token}`,
    `boleto=${boleto}`,
    `sig=${signatureCode(token, boleto)}`,
  ]);
  pdf.setProducer('QR Boletos Promocion');

  const page = pdf.addPage([A4.w, A4.h]);
  const { w, h } = A4;

  page.drawRectangle({ x: 0, y: 0, width: w, height: h, color: PAPER });
  page.drawRectangle({ x: 24, y: 24, width: w - 48, height: h - 48, borderColor: INK, borderWidth: 3 });
  page.drawRectangle({ x: 30, y: 30, width: w - 60, height: h - 60, borderColor: ACCENT, borderWidth: 1 });

  page.drawText('BOLETO DIGITAL OFICIAL', { x: 60, y: h - 100, size: 26, font: bold, color: INK });
  page.drawText('PROMOCION QR RETRO', { x: 60, y: h - 125, size: 12, font, color: ACCENT });

  page.drawLine({ start: { x: 60, y: h - 145 }, end: { x: w - 60, y: h - 145 }, thickness: 2, color: INK });

  page.drawText('NUMERO DE BOLETO', { x: 60, y: h - 190, size: 11, font, color: INK });
  page.drawText(`#${String(boleto).padStart(5, '0')}`, { x: 60, y: h - 245, size: 48, font: bold, color: ACCENT });

  const qrUrl = `${baseUrl}/?token=${encodeURIComponent(token)}`;
  const qrPng = await QRCode.toBuffer(qrUrl, { width: 360, margin: 1 });
  const qrImage = await pdf.embedPng(qrPng);
  page.drawImage(qrImage, { x: w - 220, y: h - 330, width: 150, height: 150 });
  page.drawText('Escanea para verificar', { x: w - 205, y: h - 348, size: 9, font, color: INK });

  page.drawText('TOKEN DEL QR ORIGINAL', { x: 60, y: h - 300, size: 11, font, color: INK });
  page.drawText(token, { x: 60, y: h - 322, size: 14, font: courier, color: INK });

  page.drawText('CODIGO DE VERIFICACION (firma digital)', { x: 60, y: h - 360, size: 11, font, color: INK });
  page.drawText(signatureCode(token, boleto), { x: 60, y: h - 382, size: 14, font: courier, color: ACCENT });

  page.drawText(`Fecha de emision: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`, {
    x: 60, y: h - 420, size: 10, font, color: INK,
  });

  page.drawLine({ start: { x: 60, y: h - 445 }, end: { x: w - 60, y: h - 445 }, thickness: 1, color: INK });

  page.drawText('Este boleto esta firmado digitalmente con el token original', { x: 60, y: h - 475, size: 10, font, color: INK });
  page.drawText('del QR escaneado. Verificalo en la pagina de la promocion', { x: 60, y: h - 491, size: 10, font, color: INK });
  page.drawText('(seccion Verificar Boleto) introduciendo el token y el codigo.', { x: 60, y: h - 507, size: 10, font, color: INK });

  page.drawText('CONSERVA TU BOLETO: es tu comprobante para participar', { x: 60, y: 120, size: 11, font: bold, color: ACCENT });
  page.drawText('en la dinamica y reclamar tu recompensa si resultas ganador.', { x: 60, y: 104, size: 11, font: bold, color: ACCENT });

  page.drawText(`Documento firmado digitalmente - HMAC-SHA256 - ${signatureCode(token, boleto)}`, {
    x: 60, y: 60, size: 8, font, color: INK,
  });

  const bytes = await pdf.save();
  return bytes;
}

async function buildQrBatchPdf({ batch, tokens, baseUrl }) {
  const pdf = await PDFDocument.create();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const courier = await pdf.embedFont(StandardFonts.Courier);

  pdf.setTitle(`Lote de QR - ${batch.name}`);
  pdf.setProducer('QR Boletos Promocion');

  const COLS = 3;
  const ROWS = 5;
  const PER_PAGE = COLS * ROWS;
  const cellW = (A4.w - 60) / COLS;
  const cellH = (A4.h - 110) / ROWS;
  const qrSize = Math.min(cellW, cellH) - 42;

  for (let i = 0; i < tokens.length; i += PER_PAGE) {
    const chunk = tokens.slice(i, i + PER_PAGE);
    const page = pdf.addPage([A4.w, A4.h]);

    page.drawText(`LOTE: ${batch.name}   (hoja ${Math.floor(i / PER_PAGE) + 1})`, {
      x: 30, y: A4.h - 35, size: 12, font: bold, color: INK,
    });
    page.drawText(baseUrl, { x: 30, y: A4.h - 50, size: 9, font, color: INK });

    for (let j = 0; j < chunk.length; j++) {
      const col = j % COLS;
      const row = Math.floor(j / COLS);
      const cx = 30 + col * cellW + cellW / 2;
      const cy = A4.h - 70 - row * cellH;

      const url = `${baseUrl}/?token=${encodeURIComponent(chunk[j].token)}`;
      const qrPng = await QRCode.toBuffer(url, { width: 320, margin: 1 });
      const img = await pdf.embedPng(qrPng);

      page.drawRectangle({
        x: cx - cellW / 2 + 6, y: cy - cellH / 2 + 10,
        width: cellW - 12, height: cellH - 20,
        borderColor: INK, borderWidth: 1,
      });
      page.drawImage(img, { x: cx - qrSize / 2, y: cy + 6, width: qrSize, height: qrSize });
      page.drawText(chunk[j].token, {
        x: cx - chunk[j].token.length * 2.9, y: cy - 16, size: 9, font: courier, color: INK,
      });
    }
  }

  const bytes = await pdf.save();
  return bytes;
}

module.exports = { buildTicketPdf, buildQrBatchPdf };
