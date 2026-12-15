'use strict';
/* test/despacho-um-por-vez.test.js — UM CAMINHO POR VEZ EM CADA PEDIDO (13/12 — Codex, 4a revisao do PR 41).
   O server.js DE VERDADE com o Bling DE MENTIRA (test/_despacho.js) — que aqui DEMORA a responder a leitura de um pedido, com o
   que ele tinha quando a leitura chegou (o `demora` do roteiro): e assim que o teste poe a fila e o plano B do app no MESMO
   pedido ao mesmo tempo.
     · O CASO DO CODEX: a fila leu o pedido (24) e a resposta atrasou; nesse meio o Mover reabriu (9) e o plano B do mesmo pedido
       chegou. Antes: o plano B lia 9, gravava a invalidacao, tirava a entrada da fila e respondia 409 — e a fila, com a resposta
       atrasada na mao, mandava o PATCH do despacho recem-invalidado e fechava o registro. Agora o pedido que a fila esta lendo e
       DELA: o plano B responde 503 "tente de novo" sem ler, sem registrar e sem mexer na fila; a fila decide pela leitura dela
       (o que o Bling mudou depois de responder e a janela que existe com ou sem o plano B); e o plano B de OUTRO pedido passa;
     · o espelho: o plano B esta lendo (a resposta atrasou) e a rodada da fila chega no mesmo pedido — a fila PULA (nao le, nao
       muda; a entrada fica pra proxima rodada, que o acha ja despachado e nao repete) e os outros pedidos da rodada saem;
     · dois planos B do mesmo pedido ao mesmo tempo (dois aparelhos): o segundo recebe 503, sem ler;
     · a trava solta no fim: a fila solta o pedido assim que DECIDE (antes do intervalo do ritmo) e no fim da rodada (o pedido que
       a lista de cancelados recusou, sem leitura nem intervalo); o plano B, depois de cada resposta (despachou, recusou, nao
       leu) — e o pedido volta a aceitar o outro caminho;
     · a entrada da fila como esta DEPOIS da espera da leitura: o /despachar que somou outro lote a ela nesse meio entra na
       invalidacao — os dois lotes ficam invalidados. */
const assert = require('assert');
const fs = require('fs');
const T = require('./_servidor.js');
const D = require('./_despacho.js');

const DESPACHADO = D.DESPACHADO;
const OCUPADO = { error: 'este pedido está sendo despachado agora por outro caminho — tente de novo', pendente: true };
(async () => {
  const pastas = [];
  const nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let s = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const { montar, falhaDe, naFila } = D.criar(nova);
    const ateQue = async (cond, oque) => { const lim = Date.now() + 15000; while (!cond()) { if (Date.now() > lim) throw new Error('nao chegou: ' + oque); await new Promise((r) => setTimeout(r, 40)); } };
    const B = await montar({ pedidos: { 9801: 24, 9802: 24, 9803: 24, 9804: 24, 9805: 24, 9806: 9, 9807: 24, 9808: 9, 9809: 12 }, cancelados: 503 }, { cancelados: ['9809'] });
    s = B.sv;
    const doDisco = (id) => B.noDisco().falhas.filter((x) => x.id === String(id));
    let pb, f;

    /* ═══ 1 — O CASO DO CODEX: a fila esta lendo o 9801 (leu 24; a resposta demora 3 s); o Mover reabre (9) e o plano B do MESMO
       pedido, do mesmo lote, chega nesse meio ═══ */
    B.roteiro({ demora: { 9801: 3000 } });
    await B.despachar(['9801'], 'lote_ml_90');
    await ateQue(() => B.doPedido(9801).length === 1, 'a fila pedir o 9801 ao Bling');
    B.roteiro({ pedidos: { 9801: 9 }, demora: {} });   /* (o Mover reabriu, com a leitura da fila ainda no ar) */
    pb = await B.planoB(9801, false, 'lote_ml_90');
    f = await B.fila();
    assert.deepStrictEqual([pb.st, pb.j, B.doPedido(9801), naFila(f, 9801).length, doDisco(9801)], [503, OCUPADO, ['GET'], 1, []],
      'o pedido esta com a fila: o plano B responde "tente de novo" — nao le o pedido, nao registra recusa, nao tira a entrada da fila (antes: 409, com a invalidacao gravada)');
    /* o plano B de OUTRO pedido nao tem nada com isso: passa */
    pb = await B.planoB(9804, false, 'lote_ml_96');
    assert.deepStrictEqual([pb.st, B.noBling(9804)], [200, DESPACHADO], 'a trava e do PEDIDO, nao da fila inteira');
    /* a fila decide pela leitura DELA (24): despacha — e nada foi registrado contra o pedido (antes: o PATCH saia DEPOIS de o plano B
       ter gravado a invalidacao, e o registro ficava "resolvido") */
    f = await B.ate((x) => x.pendentes === 0, 'a rodada do 9801 acabar');
    assert.deepStrictEqual([B.doPedido(9801), B.noBling(9801), doDisco(9801)], [['GET', 'PATCH →' + DESPACHADO], DESPACHADO, []], 'uma leitura, um PATCH, nenhum registro');
    /* a fila DECIDIU: soltou o pedido na hora (sem esperar o intervalo do ritmo, de 700 ms) — a tentativa seguinte do aparelho e
       atendida (o pedido ja esta despachado: nao repete) — (15/12, item E1: A202) e a operacao desse lote tem RECIBO: nem le o Bling */
    pb = await B.planoB(9801, false, 'lote_ml_90');
    assert.deepStrictEqual([pb.st, pb.j, B.doPedido(9801)], [200, { ok: true, jaDespachado: true, recibo: true }, ['GET', 'PATCH →' + DESPACHADO]], 'decidido o pedido, o plano B volta a ser atendido');
    /* e o pedido que a rodada largou SEM leitura nem intervalo (a lista de cancelados recusou, e a rodada acabou nele): solto no fim da rodada */
    await B.despachar(['9809'], 'lote_ml_89');
    f = await B.ate((x) => x.pendentes === 0 && falhaDe(x, 9809).length === 1, 'o 9809 ser recusado pela lista');
    pb = await B.planoB(9809, false, 'lote_ml_89');
    assert.deepStrictEqual([pb.st, pb.j.cancelado, B.doPedido(9809)], [409, true, []], 'acabada a rodada, o plano B do cancelado e atendido (e recusado pela regra, sem ler) — nao fica no "tente de novo"');

    /* ═══ 2 — O ESPELHO: o plano B esta lendo o 9802 (a resposta demora) e a rodada da fila chega nele: a fila PULA — nao le, nao
       muda — e segue com o resto da rodada (9803). Antes: os dois liam 24 e os dois mandavam o PATCH ═══ */
    B.roteiro({ demora: { 9802: 3500 } });
    const noAr = B.planoB(9802, false, 'lote_ml_91');
    noAr.catch(() => {});   /* (se o teste cair antes do `await` dele, o servidor para com o pedido no ar: a rejeicao nao pode derrubar o processo antes do FALHOU) */
    await ateQue(() => B.doPedido(9802).length === 1, 'o plano B pedir o 9802 ao Bling');
    B.roteiro({ demora: {} });
    await B.despachar(['9802', '9803'], 'lote_ml_91');
    f = await B.ate((x) => B.noBling(9803) === DESPACHADO && naFila(x, 9803).length === 0, 'a fila despachar o 9803');
    assert.deepStrictEqual([B.doPedido(9802), B.noBling(9802), naFila(f, 9802).length], [['GET'], 24, 1], 'a fila pulou o 9802 (so a leitura do plano B no Bling) e a entrada dele ficou pra proxima rodada');
    pb = await noAr;
    assert.deepStrictEqual([pb.st, B.noBling(9802), B.doPedido(9802)], [200, DESPACHADO, ['GET', 'PATCH →' + DESPACHADO]], 'o plano B decidiu sozinho, pela leitura dele');
    /* a entrada que ficou: a rodada seguinte nao repete — (15/12, item E1: A202) o plano B deixou o RECIBO da operacao desse lote, e a
       fila larga a entrada sem nem ler o Bling */
    B.roteiro({ pedidos: { 9899: 24 } });
    await B.despachar(['9899']);
    f = await B.ate((x) => x.pendentes === 0, 'a rodada seguinte');
    assert.deepStrictEqual([B.doPedido(9802), doDisco(9802)], [['GET', 'PATCH →' + DESPACHADO], []], 'a fila viu o recibo e deu por resolvido — sem outra leitura nem outro PATCH');

    /* ═══ 3 — DOIS PLANOS B do mesmo pedido ao mesmo tempo (dois aparelhos): o segundo recebe 503, sem ler; e a trava solta no fim ═══ */
    B.roteiro({ demora: { 9805: 2500 } });
    const primeiro = B.planoB(9805, false, 'lote_ml_93');
    primeiro.catch(() => {});
    await ateQue(() => B.doPedido(9805).length === 1, 'o primeiro plano B pedir o 9805');
    B.roteiro({ demora: {} });
    pb = await B.planoB(9805, false, 'lote_ml_93');
    assert.deepStrictEqual([pb.st, pb.j, B.doPedido(9805)], [503, OCUPADO, ['GET']], 'o segundo nao le');
    pb = await primeiro;
    assert.deepStrictEqual([pb.st, B.noBling(9805), B.doPedido(9805)], [200, DESPACHADO, ['GET', 'PATCH →' + DESPACHADO]]);
    pb = await B.planoB(9805, false, 'lote_ml_93');
    assert.deepStrictEqual([pb.st, pb.j], [200, { ok: true, jaDespachado: true, recibo: true }], 'o primeiro acabou: a trava soltou (e a operacao tem recibo — 15/12, item E1)');
    /* e solta tambem quando o plano B NAO despacha: recusou (409), ou nao conseguiu ler (503 do Bling) — a tentativa seguinte e atendida */
    pb = await B.planoB(9808, false, 'lote_ml_97');
    assert.deepStrictEqual([pb.st, pb.j.mudou], [409, true]);
    B.roteiro({ pedidos: { 9808: 24 } });
    pb = await B.planoB(9808, false, 'lote_ml_98');   /* (outro lote: coleta nova) */
    assert.deepStrictEqual([pb.st, B.noBling(9808)], [200, DESPACHADO], 'depois da recusa, o pedido nao ficou preso');
    B.roteiro({ get: 503 });
    pb = await B.planoB(9807, false, 'lote_ml_99');
    assert.deepStrictEqual([pb.st, pb.j.pendente, /^o Bling não devolveu o pedido/.test(pb.j.error)], [503, true, true]);
    B.roteiro({ get: null });
    pb = await B.planoB(9807, false, 'lote_ml_99');
    assert.deepStrictEqual([pb.st, B.noBling(9807)], [200, DESPACHADO], 'depois de nao conseguir ler, o pedido nao ficou preso');

    /* ═══ 4 — A ENTRADA DA FILA COMO ESTA DEPOIS DA ESPERA: a fila esta lendo o 9806 (reaberto: 9; a resposta demora) e o /despachar
       soma OUTRO lote a entrada nesse meio. A invalidacao e da entrada inteira que sai da fila: os dois lotes ficam invalidados.
       Antes: o registro guardava so o lote que a entrada tinha quando a rodada comecou — e o plano B do outro despachava ═══ */
    B.roteiro({ demora: { 9806: 2500 } });
    await B.despachar(['9806'], 'lote_ml_94');
    await ateQue(() => B.doPedido(9806).length === 1, 'a fila pedir o 9806 ao Bling');
    B.roteiro({ demora: {} });
    await B.despachar(['9806'], 'lote_ml_95');
    f = await B.ate((x) => x.pendentes === 0 && falhaDe(x, 9806).length === 1, 'o 9806 ser invalidado');
    assert.deepStrictEqual(f.falhas.filter((x) => x.id === '9806').map((x) => [x.mudou, x.lotes]), [[true, ['lote_ml_94', 'lote_ml_95']]], 'os dois lotes da entrada na invalidacao');
    B.roteiro({ pedidos: { 9806: 24 } });   /* (conferido de novo) */
    B.zerar();
    for (const l of ['lote_ml_94', 'lote_ml_95']) { pb = await B.planoB(9806, false, l); assert.deepStrictEqual([pb.st, pb.j.mudou, B.doPedido(9806), B.noBling(9806)], [409, true, [], 24], 'o plano B do ' + l + ' nao volta'); }

    fim = true;
    console.log('ok — um caminho por vez em cada pedido: com a fila lendo o pedido, o plano B do mesmo pedido responde "tente de novo" sem ler, sem registrar e sem mexer na fila (e o de outro pedido passa); com o plano B lendo, a fila pula o pedido e segue a rodada; dois planos B do mesmo pedido nao leem juntos; a trava solta no fim de cada um; e a invalidacao leva os lotes que a entrada tem depois da espera');
  } finally { if (s) await s.parar(); for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
