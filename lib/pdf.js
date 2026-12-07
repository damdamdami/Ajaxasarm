'use strict';

const QRCode = require('qrcode');
const { PDFDocument, StandardFonts, rgb, PDFName } = require('pdf-lib');
const { signatureCode } = require('./signature');

const LETTER = { w: 612, h: 792 };

const THEMES = {
  light: {
    paper: rgb(0.99, 0.98, 0.94),
    ink: rgb(0.07, 0.07, 0.10),
    accent: rgb(0.85, 0.16, 0.42),
    button: rgb(1.00, 0.83, 0.00),
    buttonText: rgb(0.07, 0.07, 0.10),
    soft: rgb(0.42, 0.42, 0.46),
  },
  dark: {
    paper: rgb(0.07, 0.07, 0.10),
    ink: rgb(0.95, 0.94, 0.90),
    accent: rgb(1.00, 0.83, 0.00),
    button: rgb(0.85, 0.16, 0.42),
    buttonText: rgb(0.95, 0.94, 0.90),
    soft: rgb(0.62, 0.62, 0.66),
  },
};

function addLinkAnnotation(pdfDoc, page, x, y, w, h, url) {
  const ctx = pdfDoc.context;
  const annot = ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [x, y, x + w, y + h],
    Border: [0, 0, 0],
    A: { S: 'URI', URI: url },
  });
  const ref = ctx.register(annot);
  const annots = page.node.Annots();
  if (annots && typeof annots.push === 'function') {
    annots.push(ref);
  } else {
    page.node.set(PDFName.of('Annots'), ctx.obj([ref]));
  }
}

function drawDashedLine(page, x1, y1, x2, y2, color, thickness) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.sqrt(dx * dx + dy * dy);
  const ux = dx / len;
  const uy = dy / len;
  const dash = 4;
  const gap = 4;
  for (let d = 0; d + dash <= len; d += dash + gap) {
    page.drawLine({
      start: { x: x1 + ux * d, y: y1 + uy * d },
      end: { x: x1 + ux * (d + dash), y: y1 + uy * (d + dash) },
      thickness,
      color,
    });
  }
}

async function buildTicketPdf({ token, boleto, baseUrl, theme }) {
  const t = THEMES[theme === 'dark' ? 'dark' : 'light'];
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const courier = await pdf.embedFont(StandardFonts.Courier);
  const courierBold = await pdf.embedFont(StandardFonts.CourierBold);

  pdf.setTitle(`Boleto Digital #${boleto}`);
  pdf.setSubject(`Token: ${token}`);
  pdf.setKeywords([
    `token=${token}`,
    `boleto=${boleto}`,
    `sig=${signatureCode(token, boleto)}`,
  ]);

  const page = pdf.addPage([LETTER.w, LETTER.h]);
  const { w, h } = LETTER;
  const m = 30;

  page.drawRectangle({ x: 0, y: 0, width: w, height: h, color: t.paper });
  page.drawRectangle({ x: m, y: m, width: w - 2 * m, height: h - 2 * m, borderColor: t.ink, borderWidth: 4 });
  page.drawRectangle({ x: m + 8, y: m + 8, width: w - 2 * m - 16, height: h - 2 * m - 16, borderColor: t.accent, borderWidth: 1.5 });

  const cx = m + 16;
  const cw = w - 2 * (m + 16);

  page.drawText('BOLETO DIGITAL OFICIAL', { x: cx, y: h - 78, size: 30, font: bold, color: t.ink });
  page.drawRectangle({ x: cx, y: h - 92, width: 120, height: 8, color: t.button });

  page.drawText('NUMERO DE BOLETO', { x: cx, y: h - 130, size: 11, font, color: t.soft });
  page.drawText(`#${String(boleto).padStart(5, '0')}`, { x: cx, y: h - 186, size: 56, font: bold, color: t.accent });

  page.drawText('TOKEN UNICO DEL QR ORIGINAL', { x: cx, y: h - 226, size: 11, font, color: t.soft });
  page.drawText(token, { x: cx, y: h - 248, size: 13, font: courier, color: t.ink });

  page.drawText('FIRMA DIGITAL (codigo de verificacion)', { x: cx, y: h - 282, size: 11, font, color: t.soft });
  page.drawText(signatureCode(token, boleto), { x: cx, y: h - 304, size: 14, font: courierBold, color: t.accent });

  const btnY = h - 400;
  const btnH = 64;
  page.drawRectangle({ x: cx, y: btnY, width: cw, height: btnH, color: t.button, borderColor: t.ink, borderWidth: 2.5 });
  page.drawText('MOSTRAR MI QR', { x: cx + 24, y: btnY + 26, size: 20, font: bold, color: t.buttonText });
  page.drawText('(toca o haz clic en este recuadro)', { x: cx + 24, y: btnY + 10, size: 9, font, color: t.buttonText });
  const showUrl = `${baseUrl}/?token=${encodeURIComponent(token)}&view=boleto`;
  addLinkAnnotation(pdf, page, cx, btnY, cw, btnH, showUrl);

  page.drawText('El QR se muestra al abrir el enlace desde tu celular o computadora.', {
    x: cx, y: btnY - 20, size: 9, font, color: t.soft,
  });
  page.drawText('Evita compartir este boleto: quien tenga el token podria ver tu numero.', {
    x: cx, y: btnY - 34, size: 9, font, color: t.soft,
  });

  const boxY = 110;
  page.drawRectangle({ x: cx, y: boxY, width: cw, height: 88, color: t.accent });
  page.drawText('CONSERVA TU BOLETO: es tu comprobante para participar en la', { x: cx + 14, y: boxY + 62, size: 11, font: bold, color: t.paper });
  page.drawText('dinamica y reclamar tu recompensa si resultas ganador.', { x: cx + 14, y: boxY + 46, size: 11, font: bold, color: t.paper });
  page.drawText('Este boleto es unico y esta firmado digitalmente, no compartas', { x: cx + 14, y: boxY + 24, size: 10, font: bold, color: t.paper });
  page.drawText('el QR del mismo o la firma digital.', { x: cx + 14, y: boxY + 10, size: 10, font: bold, color: t.paper });

  page.drawText(`Documento firmado digitalmente - HMAC-SHA256 - ${signatureCode(token, boleto)}`, {
    x: cx, y: 58, size: 8, font, color: t.soft,
  });

  const bytes = await pdf.save();
  return bytes;
}

async function buildQrBatchPdf({ batch, tokens, baseUrl }) {
  const pdf = await PDFDocument.create();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const courier = await pdf.embedFont(StandardFonts.Courier);
  const ink = rgb(0.07, 0.07, 0.10);
  const soft = rgb(0.42, 0.42, 0.46);

  pdf.setTitle(`Lote de QR - ${batch.name}`);
  pdf.setProducer('Validateor Dinamics');

  const COLS = 4;
  const ROWS = 4;
  const PER_PAGE = COLS * ROWS;
  const mx = 28;
  const headerH = 46;
  const gridW = LETTER.w - 2 * mx;
  const gridH = LETTER.h - headerH - mx - 14;
  const cellW = gridW / COLS;
  const cellH = gridH / ROWS;
  const qrSize = Math.min(cellW, cellH) - 46;

  for (let i = 0; i < tokens.length; i += PER_PAGE) {
    const chunk = tokens.slice(i, i + PER_PAGE);
    const page = pdf.addPage([LETTER.w, LETTER.h]);

    page.drawText(`LOTE: ${batch.name}`, { x: mx, y: LETTER.h - 26, size: 12, font: bold, color: ink });
    page.drawText(baseUrl, { x: LETTER.w - mx - font.widthOfTextAtSize(baseUrl, 8), y: LETTER.h - 26, size: 8, font, color: soft });
    page.drawText(`Hoja ${Math.floor(i / PER_PAGE) + 1} - corta por las lineas punteadas`, {
      x: mx, y: LETTER.h - 38, size: 8, font, color: soft,
    });

    const gridTop = LETTER.h - headerH;
    for (let r = 0; r <= ROWS; r++) {
      drawDashedLine(page, mx, gridTop - r * cellH, mx + gridW, gridTop - r * cellH, soft, 0.8);
    }
    for (let c = 0; c <= COLS; c++) {
      drawDashedLine(page, mx + c * cellW, gridTop, mx + c * cellW, gridTop - gridH, soft, 0.8);
    }

    for (let j = 0; j < chunk.length; j++) {
      const col = j % COLS;
      const row = Math.floor(j / COLS);
      const ccx = mx + col * cellW + cellW / 2;
      const ccy = gridTop - row * cellH - cellH / 2;

      const url = `${baseUrl}/?token=${encodeURIComponent(chunk[j].token)}`;
      const qrPng = await QRCode.toBuffer(url, { width: 320, margin: 1 });
      const img = await pdf.embedPng(qrPng);
      page.drawImage(img, { x: ccx - qrSize / 2, y: ccy + 8, width: qrSize, height: qrSize });
      page.drawText(chunk[j].token, {
        x: ccx - chunk[j].token.length * 2.5,
        y: ccy - 16,
        size: 7.5,
        font: courier,
        color: ink,
      });
    }
  }

  const bytes = await pdf.save();
  return bytes;
}

module.exports = { buildTicketPdf, buildQrBatchPdf };
