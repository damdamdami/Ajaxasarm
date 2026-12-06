'use strict';

const crypto = require('crypto');
const { getSecret } = require('../db');

function signatureHex(token, boleto) {
  return crypto
    .createHmac('sha256', getSecret())
    .update(`${String(token).trim().toUpperCase()}|${Number(boleto)}`)
    .digest('hex');
}

function signatureCode(token, boleto) {
  return signatureHex(token, boleto).slice(0, 10).toUpperCase();
}

function verifyCode(token, boleto, code) {
  if (!token || boleto === undefined || boleto === null || !code) return false;
  const expected = signatureCode(token, boleto);
  const given = String(code).trim().toUpperCase();
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { signatureHex, signatureCode, verifyCode };
