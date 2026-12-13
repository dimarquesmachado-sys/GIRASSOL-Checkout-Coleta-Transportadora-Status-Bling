'use strict';
/* test/despacho-nao-renasce.test.js — O DESPACHO INVALIDADO NAO RENASCE SOZINHO, E O PLANO B OBEDECE A MESMA REGRA
   (13/12 — revisao do Codex no PR 41). O server.js DE VERDADE com o Bling DE MENTIRA (test/_despacho.js).
     · o pedido reaberto (saiu de Verificado) teve o despacho invalidado (test/despacho-confere-o-pedido.test.js); conferido de
       novo, ele volta pra Verificado no mesmo dia e o app — que ainda o tem como "coletado" — manda a RECONCILIACAO (o
       /despachar com `reconciliacao: true`). O servidor nao reenfileira o pedido cujo ultimo registro aberto e a invalidacao;
       so a coleta nova (o envio sem a marca) despacha, e ai o registro fica resolvido. O pedido que o servidor nunca viu, o que
       tem uma coleta nova devendo (a ultima desistencia e uma falha comum) e o ja resolvido: a reconciliacao reenvia como sempre;
     · o PLANO B do app (quando o /despachar nao consegue guardar a fila: o PATCH pelo proxy /bling/…/situacoes/743515) obedece
       a MESMA regra da fila: cancelado ou fora de Verificado e recusado (409, registrado uma vez), sem conseguir ler fica pra
       depois (503), ja em Despachado nao repete, em Verificado passa; a reconciliacao por ali tambem nao traz o invalidado de
       volta; o que deu certo fecha os registros do pedido; e o recado da URL do app nao vai pro Bling. */
const assert = require('assert');
const fs = require('fs');
const T = require('./_servidor.js');
const D = require('./_despacho.js');

const DESPACHADO = D.DESPACHADO;
(async () => {
  const pastas = [];
  const nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let s = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const { montar, falhaDe } = D.criar(nova);
    let B, f;

    /* ═══ 10 — (Codex #41) O DESPACHO INVALIDADO NAO RENASCE SOZINHO. O pedido reaberto (9) teve o despacho invalidado; conferido de
       novo, ele volta pra Verificado (24) NO MESMO DIA — e o app, que ainda o tem como "coletado", manda a reconciliacao (o
       /despachar com `reconciliacao: true`). Antes: o servidor aceitava, a leitura achava 24 e o PATCH saia, sem bipe nem lote novos ═══ */
    const quando = new Date(Date.now() - 3600000).toISOString();
    B = await montar({ pedidos: { 8001: 9, 8002: 24, 8004: 24, 8005: 24, 8006: 24, 9006: 24 }, cancelados: 503 }, { cancelados: ['9006'], despacho: { fila: [], falhas: [
      /* (o que o servidor ja tinha guardado: o 8004 foi invalidado e DEPOIS uma coleta nova dele desistiu por falha comum — essa ainda deve
          o despacho; o 8005, o contrario: a invalidacao e o registro mais novo; o 8006, invalidado e ja resolvido por um despacho que deu certo) */
      { id: '8004', tentativas: 0, tentativasPerm: 0, mudou: true, situacao: 9, ultimoErro: 'x', em: quando },
      { id: '8004', tentativas: 8, tentativasPerm: 8, ultimoErro: '400 x', em: quando },
      { id: '8005', tentativas: 8, tentativasPerm: 8, ultimoErro: '400 x', em: quando },
      { id: '8005', tentativas: 0, tentativasPerm: 0, mudou: true, situacao: 9, ultimoErro: 'x', em: quando },
      { id: '8006', tentativas: 0, tentativasPerm: 0, mudou: true, situacao: 9, ultimoErro: 'x', em: quando, resolvidoEm: quando }] } });
    s = B.sv;
    await B.despachar(['8001']);   /* (o fechamento do lote; o Mover ja tinha reaberto o pedido) */
    f = await B.ate((x) => x.pendentes === 0 && falhaDe(x, 8001).length === 1, 'o 8001 ser invalidado');
    assert.deepStrictEqual([falhaDe(f, 8001)[0].mudou, B.noBling(8001), f.desistencias_abertas], [true, 9, 5]);
    B.roteiro({ pedidos: { 8001: 24 } });   /* (conferido de novo: voltou pra Verificado) */
    B.zerar();
    let rr = await B.reconciliar(['8001']);
    await new Promise((r) => setTimeout(r, 1500));
    f = await B.fila();
    assert.deepStrictEqual([rr.total, B.doPedido(8001), B.noBling(8001), f.pendentes, f.desistencias_abertas], [0, [], 24, 0, 5],
      'a reconciliacao NAO traz o despacho invalidado de volta: nao entra na fila, nao le, nao manda o PATCH');
    /* junto de outros, so o invalidado fica de fora: o que o servidor nunca viu (8002), o que tem uma coleta nova devendo (8004) e o que ja
       foi resolvido (8006) entram como sempre; o 8005 (a invalidacao e o registro aberto mais novo) nao */
    rr = await B.reconciliar(['8001', '8002', '8004', '8005', '8006']);
    f = await B.ate((x) => x.pendentes === 0 && B.noBling(8006) === DESPACHADO && B.noBling(8002) === DESPACHADO && B.noBling(8004) === DESPACHADO, 'os tres sairem');
    assert.deepStrictEqual([rr.total, B.noBling(8001), B.doPedido(8001), B.noBling(8005), B.doPedido(8005), f.desistencias_abertas], [3, 24, [], 24, [], 3],
      'so os invalidados ficaram de fora; o despacho que deu certo fechou os dois registros do 8004');
    /* a COLETA NOVA (o fechamento de outro lote: o envio SEM a marca) despacha — e a invalidacao sai das abertas */
    B.zerar();
    await B.despachar(['8001']);
    f = await B.ate((x) => x.pendentes === 0 && B.noBling(8001) === DESPACHADO, 'o 8001 sair');
    assert.deepStrictEqual([B.doPedido(8001), falhaDe(f, 8001), f.desistencias_abertas, f.falhas_resolvidas], [['GET', 'PATCH →' + DESPACHADO], [], 2, 4], 'com coleta nova: despachado, e o registro da invalidacao ficou resolvido');

    /* ═══ 11 — O PLANO B DO APP (quando o /despachar nao consegue guardar a fila, o app muda o pedido ele mesmo: o PATCH pelo proxy)
       obedece a MESMA regra. Antes era um PATCH direto pro Bling: sem ler o pedido, so com a lista de cancelados que o aparelho tinha ═══ */
    B.roteiro({ pedidos: { 9001: 24, 9002: 12, 9003: 9, 9004: 24, 9005: DESPACHADO, 9007: 24 } });
    B.zerar();
    let pb = await B.planoB(9001);
    assert.deepStrictEqual([pb.st, B.cruas(9001), B.noBling(9001)], [200, ['GET /pedidos/vendas/9001', 'PATCH /pedidos/vendas/9001/situacoes/' + DESPACHADO], DESPACHADO],
      'em Verificado: le e despacha — e o recado da URL do app (o anti-cache) nao vai pro Bling');
    /* cancelado (a lista do servidor nao sabia: a leitura pegou): recusado, registrado UMA vez */
    pb = await B.planoB(9002);
    assert.deepStrictEqual([pb.st, pb.j, B.doPedido(9002), B.noBling(9002)],
      [409, { error: 'pedido CANCELADO no Bling — não foi despachado', recusado: true, cancelado: true, mudou: false, situacao: 12 }, ['GET'], 12], 'cancelado: 409, sem PATCH');
    pb = await B.planoB(9002);
    f = await B.fila();
    assert.deepStrictEqual([pb.st, falhaDe(f, 9002), f.falhas.filter((x) => x.id === '9002')[0].peloApp], [409, [{ cancelado: true, mudou: false, situacao: 12, erro: 'pedido CANCELADO no Bling — não foi despachado' }], true],
      'de novo (o aparelho antigo insiste): recusado de novo, e o registro nao duplica');
    /* cancelado PELA LISTA do servidor: recusado sem nem ler o pedido */
    pb = await B.planoB(9006);
    assert.deepStrictEqual([pb.st, pb.j.cancelado, pb.j.situacao, B.doPedido(9006), B.noBling(9006)], [409, true, null, [], 24]);
    /* reaberto (9): recusado, registrado — e a reconciliacao por aqui tambem nao o traz de volta quando ele volta pra Verificado */
    pb = await B.planoB(9003);
    assert.deepStrictEqual([pb.st, pb.j.recusado, pb.j.mudou, pb.j.situacao, B.doPedido(9003), B.noBling(9003)], [409, true, true, 9, ['GET'], 9], 'fora de Verificado: 409, sem PATCH');
    B.roteiro({ pedidos: { 9003: 24 } });
    pb = await B.planoB(9003, true);
    assert.deepStrictEqual([pb.st, pb.j.recusado, pb.j.mudou, B.doPedido(9003), B.noBling(9003)], [409, true, true, ['GET'], 24], 'a reconciliacao pelo plano B: recusada sem nem ler');
    pb = await B.planoB(9003);   /* (a coleta nova, sem a marca) */
    f = await B.fila();
    assert.deepStrictEqual([pb.st, B.doPedido(9003), B.noBling(9003), falhaDe(f, 9003)], [200, ['GET', 'GET', 'PATCH →' + DESPACHADO], DESPACHADO, []], 'a coleta nova despacha, e a invalidacao fica resolvida');
    /* a marca sozinha nao barra: o pedido que nunca foi invalidado, em Verificado, sai pela reconciliacao do plano B */
    pb = await B.planoB(9007, true);
    assert.deepStrictEqual([pb.st, B.cruas(9007), B.noBling(9007)], [200, ['GET /pedidos/vendas/9007', 'PATCH /pedidos/vendas/9007/situacoes/' + DESPACHADO], DESPACHADO]);
    /* NAO CONSEGUI LER (503, a rede, o corpo cortado, sem a situacao): 503 pro app tentar depois — nunca o PATCH as cegas */
    for (const modo of [503, 'rede', 'ilegivel', 'torto']) {
      B.roteiro({ get: modo });
      pb = await B.planoB(9004);
      assert.deepStrictEqual([pb.st, pb.j && pb.j.pendente, typeof (pb.j && pb.j.error), B.doPedido(9004).indexOf('PATCH →' + DESPACHADO), B.noBling(9004)], [503, true, 'string', -1, 24], 'nao li (' + modo + '): 503, sem PATCH — ' + JSON.stringify(pb));
    }
    B.roteiro({ get: null });
    pb = await B.planoB(9004);
    assert.deepStrictEqual([pb.st, B.noBling(9004)], [200, DESPACHADO], 'a leitura voltou: despachado');
    /* ja esta em Despachado: resolvido, sem repetir o PATCH */
    pb = await B.planoB(9005);
    assert.deepStrictEqual([pb.st, pb.j, B.doPedido(9005)], [200, { ok: true, jaDespachado: true }, ['GET']]);
    /* e o proxy continua fechado pro resto: outra situacao, e quem nao entrou */
    assert.deepStrictEqual([(await B.pedirComo('PATCH', '/bling/pedidos/vendas/9001/situacoes/24', {})).st, (await B.pedirComo('PATCH', '/bling/pedidos/vendas/9001/situacoes/' + DESPACHADO, {}, true)).st], [403, 401]);
    /* o plano B que acha o pedido JA em Despachado fecha os registros abertos dele (o 8005 tinha dois) */
    B.roteiro({ pedidos: { 8005: DESPACHADO } });
    pb = await B.planoB(8005);
    f = await B.fila();
    assert.deepStrictEqual([pb.st, pb.j, falhaDe(f, 8005), f.pendentes, f.desistencias_abertas], [200, { ok: true, jaDespachado: true }, [], 0, 2],
      'ja estava despachado: os registros dele ficam resolvidos; o plano B nao usa a fila; abertas: o 9002 e o 9006');

    fim = true;
    console.log('ok — o despacho invalidado nao renasce sozinho (a reconciliacao nao o reenfileira; a coleta nova despacha e fecha o registro; o nunca visto, o que tem coleta nova devendo e o ja resolvido seguem como sempre), e o plano B do app pelo proxy obedece a mesma regra da fila (recusa o cancelado e o fora de Verificado, espera quando nao le, nao repete o ja despachado, nao leva o recado da URL pro Bling)');
  } finally { if (s) await s.parar(); for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
