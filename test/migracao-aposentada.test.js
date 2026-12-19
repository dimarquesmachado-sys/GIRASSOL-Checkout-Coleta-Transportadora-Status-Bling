'use strict';
/* test/migracao-aposentada.test.js — A MIGRAÇÃO EM MASSA NÃO MUDA MAIS PEDIDO NENHUM (19/12 — auditoria do Codex A224: "a
   migração em massa muda pedidos sem validar a coleta").
   O caso do Codex: "Ao executar a rotina antiga de migração, cada linha da listagem recebe mudança direta para 743515. Não há
   consulta atual do pedido, conferência do lote ou trava comum aos dois fluxos normais." O teste dele: "listar dois pedidos em
   24, cancelar o segundo enquanto o primeiro é tratado e deixar um deles sem bipe. Verificar as chamadas pretendidas."
   O aceite: "Retirar a escrita dessa rotina se a migração terminou. (…) Zero mudanças em itens sem entrega, cancelados ou com
   situação incerta."
   A rotina é de julho/2026 (a passagem dos pedidos antigos, na estreia do app) e não está em runbook, tela nem teste: foi
   APOSENTADA. Aqui, o server.js DE VERDADE com o Bling de mentira:
     · com a chave: responde que está aposentada (410) e NÃO fala com o Bling — nem lista, nem muda (os dois pedidos seguem
       em Verificado, nenhum sem bipe foi "despachado");
     · o acompanhamento (/admin/migrar-status) diz o mesmo; sem a chave, as duas seguem 404;
     · o despacho de verdade continua saindo pelo caminho normal (o /despachar, que lê o pedido antes de mudar). */
const assert = require('assert');
const fs = require('fs');
const T = require('./_servidor.js');
const D = require('./_despacho.js');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const pastas = [];
  const nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let B = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const { montar } = D.criar(nova);
    B = await montar({ pedidos: { 7001: 24, 7002: 24 } });
    const s = B.sv;

    /* sem a chave: não existe */
    assert.deepStrictEqual([(await s.pedir('GET', '/admin/migrar-verificados')).st, (await s.pedir('GET', '/admin/migrar-status')).st], [404, 404], 'sem a chave de admin as duas rotas respondem 404');

    /* com a chave: aposentada, e nada vai pro Bling */
    B.zerar();
    const r = await s.pedir('GET', '/admin/migrar-verificados?k=' + T.ADMIN_KEY);
    await espera(4000);   /* (a rotina antiga listava em 0,4 s e mandava o 1º PATCH em ~2 s) */
    assert.deepStrictEqual([r.st, r.j && r.j.ok, r.j && r.j.aposentada], [410, false, true], 'Codex A224: a migração em massa está APOSENTADA (antes: "iniciado", e cada pedido em Verificado ia pra Despachado sem conferência): ' + JSON.stringify(r));
    assert.ok(/aposentada/i.test(String(r.j.erro || '')) && /sem conferir a coleta/.test(String(r.j.erro || '')) && /O despacho sai só pela coleta do app/.test(String(r.j.erro || '')), 'a resposta diz por quê e por onde o despacho sai: ' + JSON.stringify(r.j));
    assert.deepStrictEqual(B.chamadas(), [], 'ZERO chamadas ao Bling: nem a listagem dos Verificados, nem mudança de situação (antes: GET da lista + um PATCH por pedido)');
    assert.deepStrictEqual([B.noBling(7001), B.noBling(7002)], [24, 24], 'os dois pedidos seguem em Verificado — nenhum pedido sem bipe foi dado como despachado');
    const st = await s.pedir('GET', '/admin/migrar-status?k=' + T.ADMIN_KEY);
    assert.deepStrictEqual([st.st, st.j && st.j.rodando, st.j && st.j.aposentada], [200, false, true], 'o acompanhamento diz que não há migração rodando e que a rotina foi aposentada: ' + JSON.stringify(st));
    /* chamar de novo não muda nada */
    await s.pedir('GET', '/admin/migrar-verificados?k=' + T.ADMIN_KEY); await espera(2500);
    assert.deepStrictEqual([B.chamadas(), B.noBling(7001), B.noBling(7002)], [[], 24, 24], 'de novo: nada');

    /* o despacho de verdade continua saindo pelo caminho normal (lê o pedido, depois muda) */
    await B.despachar(['7001']);
    await B.ate((f) => f.pendentes === 0 && B.noBling(7001) === D.DESPACHADO, 'o 7001 despachar pela fila');
    assert.deepStrictEqual([B.doPedido(7001)[0], B.noBling(7002)], ['GET', 24], 'pela fila: o pedido é LIDO antes de mudar — e o outro, que ninguém coletou, continua em Verificado');

    fim = true;
    console.log('ok — a migração em massa aposentada (Codex A224): com a chave responde 410 e não faz nenhuma chamada ao Bling (os pedidos seguem em Verificado); o acompanhamento diz o mesmo; sem a chave, 404; e o despacho normal continua saindo pela fila, que lê o pedido antes de mudar');
  } finally {
    if (B) await B.sv.parar();
    for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } }
  }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
