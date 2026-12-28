'use strict';
/* 27/12/2026 — O LOGIN ÚNICO DO ADMIN (passe-admin.js), com o server.js de verdade: a Expedição só recebe, só de quem é admin da Girassol nos
   outros sistemas, e só abre pra quem está no USERS. */
const assert = require('assert');
const { subir, pastaNova } = require('./_servidor');
const Passe = require('../passe-admin');
const CHAVE = 'uma-chave-comprida-so-do-teste-0001';
(async () => {
  const s = await subir(pastaNova(), { env: { LOGIN_UNICO_CHAVE: CHAVE } });
  try {
    const mover = Passe.criar({ chave: () => CHAVE });
    const passe = (x) => mover.emitir(Object.assign({ de: 'mover-girassol', para: 'expedicao-girassol', nome: 'Ana', ir: '/' }, x));
    const entrega = async (p) => { const r = await fetch(s.url + '/passe', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ passe: p }) });
      const h = await r.text(), m = /"expv5_session",("(?:[^"\\]|\\.)*")/.exec(h); return { st: r.status, h, token: m ? JSON.parse(JSON.parse(m[1])) : null }; };
    const p = passe(), e = await entrega(p); assert.strictEqual(e.st, 200);
    const eu = await fetch(s.url + '/me', { headers: { 'x-session-token': e.token } }); assert.strictEqual(eu.status, 200); assert.strictEqual((await eu.json()).usuario, 'ana', 'o nome como está no USERS');
    for (const [q, x] of [['o mesmo passe de novo', p], ['quem não está no USERS', passe({ nome: 'estranho' })], ['admin de outra empresa', passe({ de: 'mover-ambtotal' })], ['passe da GOOD', passe({ de: 'devolucoes-good' })],
      ['passe de outro sistema', passe({ para: 'mover-good' })], ['assinado com outra chave', Passe.criar({ chave: () => 'outra-chave-comprida-do-teste-02' }).emitir({ de: 'mover-girassol', para: 'expedicao-girassol', nome: 'ana', ir: '/' })], ['nada', '']]) {
      const r = await entrega(x); assert.strictEqual(r.st, 303, q); assert.strictEqual(r.token, null, q); }
    assert.ok(!s.saida().includes(CHAVE));
  } finally { await s.parar(); }
  console.log('ok — o login único do admin na Expedição');
})().catch((e) => { console.error(e); process.exit(1); });
