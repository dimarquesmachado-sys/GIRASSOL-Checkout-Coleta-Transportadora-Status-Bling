'use strict';
/* test/despacho-outro-pedido.test.js — A RESPOSTA DE OUTRO PEDIDO NÃO LIBERA O DESPACHO (21/12 — auditoria do Codex A232).
   O Codex: "A consulta decisiva exige situação numérica positiva, mas não verifica se o ID devolvido corresponde ao solicitado. Uma
   resposta trocada ou incompleta com situação 24 libera o envio para o ID original." O teste dele: "No simulador, consultar A,
   devolver detalhe de B em 24 e repetir com o ID ausente. Verificar se houve tentativa de alteração de A pela fila e pelo plano
   alternativo." O aceite: "Exigir identidade coincidente e situação válida antes da decisão. Respostas divergentes deixam a operação
   pendente com motivo visível."
   O server.js DE VERDADE com o Bling de mentira: A (o pedido) está em Atendido (9, reaberto); a leitura dele devolve B em Verificado. */
const assert = require('assert'), fs = require('fs');
const T = require('./_servidor.js'), D = require('./_despacho.js');
const DESPACHADO = D.DESPACHADO;

(async () => {
  const pastas = [], nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let B = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const { montar, naFila } = D.criar(nova);
    B = await montar({ pedidos: { 7001: 9, 7002: 9, 7003: 24 }, get: 'outro' });

    /* ═══ PELA FILA: a leitura de A devolve B em Verificado → A fica pendente, com o motivo, sem PATCH ═══ */
    await B.despachar(['7001']);
    let f = await B.ate((x) => naFila(x, 7001).length === 1 && naFila(x, 7001)[0].tentativas >= 1, 'a 1a tentativa do 7001');
    const e1 = naFila(f, 7001)[0];
    assert.deepStrictEqual([B.doPedido(7001), B.noBling(7001), e1.transitorio, f.falhas.length], [['GET'], 9, true, 0], 'Codex A232: a resposta de OUTRO pedido não despacha A — sem o PATCH, pendente (temporário), sem desistência');
    assert.ok(/OUTRO pedido \(#7002\) ao ler o #7001/.test(e1.erro), 'o motivo aparece na fila: ' + e1.erro);
    /* e repetindo com o id AUSENTE */
    B.roteiro({ get: 'semId' });
    await B.despachar(['7001']);
    f = await B.ate((x) => naFila(x, 7001).length === 1 && naFila(x, 7001)[0].tentativas >= 2, 'a 2a tentativa do 7001');
    assert.deepStrictEqual([B.doPedido(7001), B.noBling(7001), naFila(f, 7001)[0].transitorio], [['GET', 'GET'], 9, true], 'sem o id: também não despacha');
    assert.ok(/sem o número dele ao ler o #7001/.test(naFila(f, 7001)[0].erro), 'e o motivo diz que veio sem o id: ' + naFila(f, 7001)[0].erro);
    /* a leitura certa volta: A está reaberto (9) → o despacho perde a validade (a regra de sempre), sem PATCH */
    B.roteiro({ get: null });
    await B.despachar(['7001']);
    f = await B.ate((x) => naFila(x, 7001).length === 0, 'o 7001 sair da fila');
    assert.deepStrictEqual([B.doPedido(7001).indexOf('PATCH →' + DESPACHADO), B.noBling(7001)], [-1, 9], 'a leitura do próprio pedido decide: reaberto, nunca despachado');

    /* ═══ PELO PLANO B DO APP: o mesmo — 503 pendente com o motivo, sem PATCH ═══ */
    B.roteiro({ get: 'outro' });
    B.zerar();
    let pb = await B.planoB(7002);
    assert.deepStrictEqual([pb.st, pb.j.pendente, B.doPedido(7002), B.noBling(7002)], [503, true, ['GET'], 9], 'plano B com a resposta de outro pedido: 503 pendente, sem PATCH');
    assert.ok(/OUTRO pedido \(#7003\) ao ler o #7002/.test(pb.j.error), 'e o motivo vai pro aparelho: ' + pb.j.error);
    B.roteiro({ get: 'semId' });
    pb = await B.planoB(7002);
    assert.deepStrictEqual([pb.st, pb.j.pendente, B.doPedido(7002), B.noBling(7002)], [503, true, ['GET', 'GET'], 9], 'plano B sem o id: 503 pendente, sem PATCH');

    /* ═══ a resposta CERTA (o mesmo id, em Verificado) continua despachando — pelos dois caminhos ═══ */
    B.roteiro({ get: null });
    pb = await B.planoB(7003);
    assert.deepStrictEqual([pb.st, B.noBling(7003)], [200, DESPACHADO], 'o próprio pedido em Verificado: o plano B despacha');
    B.roteiro({ pedidos: { 7004: 24 } });
    await B.despachar(['7004']);
    await B.ate((x) => x.pendentes === 0, 'o 7004 sair');
    assert.strictEqual(B.noBling(7004), DESPACHADO, 'e a fila também');
    /* o pedido sem o envelope `data` (com o id dele) segue lido como antes */
    B.roteiro({ pedidos: { 7005: 24 }, get: 'cru' });
    await B.despachar(['7005']);
    await B.ate((x) => x.pendentes === 0, 'o 7005 sair');
    assert.strictEqual(B.noBling(7005), DESPACHADO, 'sem o envelope, com o id certo: despacha');
  } finally {
    fim = true;
    if (B && B.sv) await B.sv.parar();
    for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* pasta do teste */ } }
  }
  console.log('ok — a resposta de outro pedido não libera o despacho (Codex A232): o detalhe de outro pedido ou sem o id deixa a operação pendente, com o motivo, sem o PATCH — pela fila e pelo plano B; a leitura do próprio pedido continua decidindo');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
