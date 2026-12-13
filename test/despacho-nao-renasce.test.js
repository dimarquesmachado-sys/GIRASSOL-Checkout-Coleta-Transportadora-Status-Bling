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
       volta; o que deu certo fecha os registros do pedido; e o recado da URL do app nao vai pro Bling;
     · (Codex #41, 2a revisao) CADA DESPACHO E DE UM LOTE, e a operacao invalidada nao volta por caminho nenhum: a recusa do plano B
       tira da fila a entrada do mesmo pedido (o /despachar guardou a fila e so a resposta se perdeu — a entrada despacharia sozinha
       quando o pedido voltasse pra Verificado); o plano B do MESMO lote que a fila ja invalidou (o aparelho ainda tentando) e
       recusado sem ler; o mesmo envio repetido nao volta pra fila; a entrada invalidada que ficou na fila (do disco) e largada
       sem ler; outro lote e coleta nova, e despacha. */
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
    const { montar, falhaDe, naFila } = D.criar(nova);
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

    /* ═══ 12 — (Codex #41, 2a revisao) A RECUSA DO PLANO B TIRA DA FILA A ENTRADA DO MESMO PEDIDO. O /despachar guardou a fila e so a
       resposta se perdeu: o aparelho cai no plano B. Antes: o plano B achava o pedido reaberto (9), registrava e respondia 409 — mas
       a entrada continuava na fila, e quando o pedido voltava pra Verificado a fila o despachava sozinha, sem coleta nova ═══ */
    B.roteiro({ pedidos: { 9101: 24, 9102: 24 }, get: 503 });
    await B.despachar(['9101']);   /* (ja estava na fila, de um envio sem lote: o aparelho com a tela antiga) */
    f = await B.ate((x) => naFila(x, 9101).length === 1 && naFila(x, 9101)[0].tentativas === 1, 'o 9101 ficar pendente na fila');
    await B.despachar(['9101'], 'lote_ml_1');   /* (o fechamento do lote manda o mesmo pedido: a entrada que ja estava na fila ganha o lote) */
    f = await B.ate((x) => naFila(x, 9101).length === 1 && naFila(x, 9101)[0].tentativas === 2, 'a 2a rodada');
    assert.deepStrictEqual(f.fila.filter((x) => x.id === '9101').map((x) => x.lotes), [['lote_ml_1']], 'uma entrada so, com o lote');
    B.roteiro({ pedidos: { 9101: 9 }, get: null });   /* (o Mover reabriu) */
    B.zerar();
    pb = await B.planoB(9101);   /* (o plano B nem diz o lote: o registro leva o da entrada da fila) */
    f = await B.fila();
    assert.deepStrictEqual([pb.st, pb.j.mudou, naFila(f, 9101), f.pendentes, f.falhas.filter((x) => x.id === '9101').map((x) => [x.mudou, x.peloApp, x.lotes])], [409, true, [], 0, [[true, true, ['lote_ml_1']]]],
      'recusado — e a entrada da fila saiu junto');
    { const d = B.noDisco();
      assert.deepStrictEqual([d.fila.filter((x) => x.id === '9101').length, d.falhas.filter((x) => x.id === '9101' && !x.resolvidoEm).map((x) => x.lotes)], [0, [['lote_ml_1']]], 'e as duas coisas estao GRAVADAS (a fila sem ele, o registro com o lote)'); }
    /* outro aparelho, com OUTRO lote, tenta o mesmo pedido ainda reaberto: recusado; o registro nao duplica, so soma o lote */
    pb = await B.planoB(9101, false, 'lote_ml_2');
    f = await B.fila();
    assert.deepStrictEqual([pb.st, f.falhas.filter((x) => x.id === '9101').map((x) => x.lotes)], [409, [['lote_ml_1', 'lote_ml_2']]]);
    B.roteiro({ pedidos: { 9101: 24 } });   /* (conferido de novo: voltou pra Verificado) */
    B.zerar();
    await B.despachar(['9102']);   /* (uma rodada da fila, por outro pedido) */
    f = await B.ate((x) => x.pendentes === 0 && B.noBling(9102) === DESPACHADO, 'a rodada da fila');
    assert.deepStrictEqual([B.doPedido(9101), B.noBling(9101)], [[], 24], 'a fila NAO despachou o 9101 sozinha: nem leu (antes: Despachado, sem coleta nova)');
    /* e os dois lotes que foram recusados nao voltam pelo plano B, agora que o pedido esta em Verificado */
    for (const l of ['lote_ml_1', 'lote_ml_2']) { pb = await B.planoB(9101, false, l); assert.deepStrictEqual([pb.st, pb.j.mudou, B.doPedido(9101), B.noBling(9101)], [409, true, [], 24], l); }

    /* ═══ 13 — O PLANO B DO MESMO LOTE que a FILA ja invalidou (o aparelho ainda tentando, pela tabela de esperas) nao despacha quando
       o pedido volta pra Verificado; o mesmo envio repetido nao volta pra fila; OUTRO lote e coleta nova ═══ */
    B.roteiro({ pedidos: { 9201: 9, 9202: 9 } });
    await B.despachar(['9201', '9202'], 'lote_ml_7');
    f = await B.ate((x) => x.pendentes === 0 && falhaDe(x, 9201).length === 1 && falhaDe(x, 9202).length === 1, 'os dois serem invalidados');
    assert.deepStrictEqual(f.falhas.filter((x) => x.id === '9201' || x.id === '9202').map((x) => [x.id, x.mudou, x.lotes]), [['9201', true, ['lote_ml_7']], ['9202', true, ['lote_ml_7']]], 'a invalidacao guarda de que lote era');
    B.roteiro({ pedidos: { 9201: 24, 9202: 24 } });
    B.zerar();
    pb = await B.planoB(9201, false, 'lote_ml_7');
    assert.deepStrictEqual([pb.st, pb.j.recusado, pb.j.mudou, B.doPedido(9201), B.noBling(9201)], [409, true, true, [], 24], 'o plano B do lote invalidado: recusado sem nem ler');
    let dj = await B.despachar(['9201', '9202'], 'lote_ml_7');   /* (o mesmo envio, repetido) */
    await new Promise((r) => setTimeout(r, 1500));
    f = await B.fila();
    assert.deepStrictEqual([dj.total, f.pendentes, B.doPedido(9201), B.doPedido(9202)], [0, 0, [], []], 'o mesmo envio de novo nao e coleta nova: nao volta pra fila');
    /* OUTRO lote: coleta nova — pelo plano B (9201) e pela fila (9202); e os registros ficam resolvidos */
    pb = await B.planoB(9201, false, 'lote_ml_8');
    dj = await B.despachar(['9202'], 'lote_ml_9');
    f = await B.ate((x) => x.pendentes === 0 && B.noBling(9202) === DESPACHADO, 'o 9202 sair');
    assert.deepStrictEqual([pb.st, B.noBling(9201), dj.total, B.doPedido(9202), falhaDe(f, 9201), falhaDe(f, 9202)], [200, DESPACHADO, 1, ['GET', 'PATCH →' + DESPACHADO], [], []], 'outro lote despacha, e a invalidacao fica resolvida');
    /* resolvida, a invalidacao nao barra mais nada: o plano B atrasado do lote antigo so acha o pedido ja despachado */
    pb = await B.planoB(9201, false, 'lote_ml_7');
    assert.deepStrictEqual([pb.st, pb.j], [200, { ok: true, jaDespachado: true }]);
    /* o que nao tem cara de lote do app e ignorado (vale como sem lote): nao barra nem e guardado */
    B.roteiro({ pedidos: { 9203: 9 } });
    await B.despachar(['9203'], 'DROP TABLE');
    f = await B.ate((x) => x.pendentes === 0 && falhaDe(x, 9203).length === 1, 'o 9203 ser invalidado');
    assert.strictEqual(f.falhas.filter((x) => x.id === '9203')[0].lotes, undefined);
    await B.sv.parar();

    /* ═══ 14 — A FILA NUNCA EXECUTA A OPERACAO JA INVALIDADA: a entrada que ficou na fila (do disco, ao subir) com o lote da invalidacao
       e largada sem ler o pedido; a de OUTRO lote (coleta nova, que ainda nao tinha saido) e despachada ═══ */
    B = await montar({ pedidos: { 9301: 24, 9302: 24 }, cancelados: 503 }, { despacho: {
      fila: [{ id: '9301', tentativas: 1, ts: Date.now() - 600000, lotes: ['lote_ml_3'] }, { id: '9302', tentativas: 1, ts: Date.now() - 600000, lotes: ['lote_ml_4'] }],
      falhas: [{ id: '9301', tentativas: 0, tentativasPerm: 0, mudou: true, situacao: 9, lotes: ['lote_ml_3'], ultimoErro: 'x', em: quando },
        { id: '9302', tentativas: 0, tentativasPerm: 0, mudou: true, situacao: 9, lotes: ['lote_ml_3'], ultimoErro: 'x', em: quando }] } });
    s = B.sv;
    f = await B.ate((x) => x.pendentes === 0, 'a fila retomada ao subir esvaziar');
    assert.deepStrictEqual([B.doPedido(9301), B.noBling(9301), falhaDe(f, 9301).length, B.doPedido(9302), B.noBling(9302), falhaDe(f, 9302)], [[], 24, 1, ['GET', 'PATCH →' + DESPACHADO], DESPACHADO, []],
      'a entrada do lote invalidado foi largada sem ler; a do lote novo saiu e fechou o registro');

    fim = true;
    console.log('ok — o despacho invalidado nao renasce sozinho (a reconciliacao nao o reenfileira; a coleta nova despacha e fecha o registro; o nunca visto, o que tem coleta nova devendo e o ja resolvido seguem como sempre), e o plano B do app pelo proxy obedece a mesma regra da fila (recusa o cancelado e o fora de Verificado, espera quando nao le, nao repete o ja despachado, nao leva o recado da URL pro Bling); e cada despacho e de um lote: a recusa do plano B tira a entrada da fila, o plano B e o envio repetido do lote invalidado nao voltam, a entrada invalidada que ficou na fila e largada, e outro lote e coleta nova');
  } finally { if (s) await s.parar(); for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
