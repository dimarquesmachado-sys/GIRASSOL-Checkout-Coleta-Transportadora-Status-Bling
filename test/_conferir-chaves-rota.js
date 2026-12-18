'use strict';
/* test/_conferir-chaves-rota.js — a rota /info/conferir-chaves no server.js DE VERDADE (test/_servidor.js): só abre com a ADMIN_KEY
   (404 sem ela, como as outras rotas de chave), responde pelo nome da variável e não leva o valor de chave nenhuma. */
const assert = require('assert');
const T = require('./_servidor.js');

module.exports = async function ({ porteiro, CERTA, VELHA }) {
  const cru = async (s, caminho, cab) => { const r = await fetch(s.url + caminho, { headers: cab || {} }); return { st: r.status, texto: await r.text() }; };
  for (const [chave, espera] of [[CERTA, 'ok'], [VELHA, 'recusada'], ['', 'nao_configurada']]) {
    const s = await T.subir(T.pastaNova(), { env: { BLING_RITMO_URL: chave ? porteiro : '', BLING_RITMO_KEY: chave } });
    try {
      for (const r of [await cru(s, '/info/conferir-chaves'), await cru(s, '/info/conferir-chaves?k=chute-errado'), await cru(s, '/info/conferir-chaves', { 'x-admin-key': 'chute-errado' })]) {
        assert.ok(r.st === 404 && !/BLING_RITMO/.test(r.texto), 'sem a ADMIN_KEY: 404, sem dizer nada (' + r.st + ')');
      }
      const r = await cru(s, '/info/conferir-chaves', { 'x-admin-key': T.ADMIN_KEY });
      const j = JSON.parse(r.texto);
      assert.ok(r.st === 200 && j.ok === true && j.itens.length === 1 && j.itens[0].variavel === 'BLING_RITMO_KEY' && j.itens[0].estado === espera
        && j.itens[0].servico === 'girassol-checkout-coleta-transportadora-status-bling', espera + ': ' + r.texto);
      for (const v of [CERTA, VELHA, T.ADMIN_KEY]) assert.ok(!r.texto.includes(v), 'a resposta não leva o valor de chave nenhuma');
    } finally { await s.parar(); }
  }
};
