'use strict';
/* test/info-expedido-lote.test.js — O /info/expedido DIZ SE O LOTE DO BIPE FECHOU (13/12 — revisao do Codex de 13/12, item 2.3:
   "O contrato atual confunde leitura da etiqueta com entrega fisica"). O Mover (lib/checkout/expedicao-consulta) lia `bipado=true`
   como "saiu do galpao" mesmo com o lote ainda aberto. O campo novo, `lote_fechado`, separa os dois — e so soma: quem nao o
   conhece continua lendo `bipado`. Com o server.js DE VERDADE (processo a parte, disco numa pasta temporaria, sem internet):
     · sem bipe: bipado=false, lote_fechado=null;
     · bipado, o lote ainda aberto (o bipe sem loteId): bipado=true, lote_fechado=false;
     · o lote fechou (o bipe ganhou o loteId): lote_fechado=true — e continua true com outro bipe aberto do mesmo pedido;
     · o bipe retirado do lote: volta a bipado=false, lote_fechado=null;
     · o pedido que a expedicao nunca viu: conhecido=false, lote_fechado=null; os campos de sempre nao mudaram. */
const assert = require('assert');
const fs = require('fs');
const T = require('./_servidor.js');

(async () => {
  const pasta = T.pastaNova();
  const s = await T.subir(pasta);
  let fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const A = await s.entrar('ana');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const pacote = (id, numero, etiqueta, extra) => Object.assign({ blingId: id, numero, etiqueta, mkt: 'ml', status: 'pendente', date: hoje }, extra || {});
    const bipe = (etiqueta, numero, time, ts, extra) => Object.assign({ etiqueta, mkt: 'ml', date: hoje, time, ts, user: 'ana', numero }, extra || {});
    const id = (b) => 'S_' + b.etiqueta + '_' + b.date + '_' + b.time + '|' + b.ts;
    const de = async (pid) => (await s.pedir('GET', '/info/expedido?ids=' + pid + '&k=' + T.ADMIN_KEY)).j.pedidos[String(pid)];
    /* (19/12, A197) o envio que traz `retiradas` recebe o recibo de cada uma (test/retirada-recibo.test.js) */
    const mandar = async (corpo) => { const r = await s.pedir('POST', '/sync/scans', corpo, A);
      assert.deepStrictEqual([r.st, r.j], [200, Object.assign({ ok: true }, Array.isArray(corpo.retiradas) && corpo.retiradas.length ? { retiradas_recibo: corpo.retiradas.map((i) => ({ id: i, estado: 'retirada' })) } : {})], JSON.stringify(r)); };
    let r = await s.pedir('POST', '/sync/packages', { packages: [pacote(5001, '70001', 'ETQ-1'), pacote(5002, '70002', 'ETQ-2')], confirmado: true, idsBling: [5001, 5002] }, A);
    assert.strictEqual(r.st, 200);

    /* sem bipe */
    assert.deepStrictEqual(await de(5001), { conhecido: true, status: 'pendente', coletado: false, coletado_em: null, bipado: false, lote_fechado: null , retido: false, ciclo: hoje, bipes_de_antes: 0 }, 'sem bipe');
    /* bipado, o lote ainda aberto */
    const X = bipe('ETQ-1', '70001', '10:00', 1000);
    await mandar({ scans: [X], removedKeys: [] });
    assert.deepStrictEqual(await de(5001), { conhecido: true, status: 'pendente', coletado: false, coletado_em: null, bipado: true, lote_fechado: false , retido: false, ciclo: hoje, bipes_de_antes: 0 }, 'bipado, lote aberto');
    /* retirado do lote: sem bipe de novo */
    await mandar({ scans: [], removedKeys: [], retiradas: [id(X)] });
    assert.deepStrictEqual([(await de(5001)).bipado, (await de(5001)).lote_fechado], [false, null], 'retirado: sem bipe');
    /* bipado de novo e o lote FECHA (o bipe ganha o loteId; o pacote vira coletado) */
    const X2 = bipe('ETQ-1', '70001', '10:20', 2000);
    await mandar({ scans: [X2], removedKeys: [] });
    assert.strictEqual((await de(5001)).lote_fechado, false);
    await mandar({ scans: [Object.assign({}, X2, { loteId: 'lote_ml_1' }), { tipo: 'lote', id: 'lote_ml_1', mkt: 'ml', date: hoje, time: '10:30', qtd: 1 }], removedKeys: [] });
    assert.deepStrictEqual([(await de(5001)).bipado, (await de(5001)).lote_fechado, (await de(5001)).coletado], [true, true, false], 'o lote fechou — mesmo antes de o pacote chegar como coletado');
    r = await s.pedir('POST', '/sync/packages', { packages: [pacote(5001, '70001', 'ETQ-1', { status: 'coletado', colT: '10:30', colTs: Date.now() }), pacote(5002, '70002', 'ETQ-2')], confirmado: true, idsBling: [5001, 5002] }, A);
    assert.strictEqual(r.st, 200);
    r = await de(5001);
    assert.deepStrictEqual([r.status, r.coletado, typeof r.coletado_em, r.bipado, r.lote_fechado], ['coletado', true, 'string', true, true], 'coletado: os campos de sempre, e o lote fechado');
    /* o lote NAO conta como bipe: o pedido 5002 (numero 70002), so com o registro do lote no servidor, segue sem bipe */
    assert.deepStrictEqual([(await de(5002)).bipado, (await de(5002)).lote_fechado], [false, null]);
    /* dois bipes do MESMO pedido (o de ontem num lote fechado, o de hoje aberto): algum lote dele fechou */
    const ontem = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    await mandar({ scans: [bipe('ETQ-2', '70002', '11:00', 3000), Object.assign(bipe('ETQ-2', '70002', '09:00', 500), { date: ontem, loteId: 'lote_ml_0' })], removedKeys: [] });   /* (o aberto primeiro: nao e "o primeiro bipe" que decide) */
    /* (15/12 — item E2 da conferencia do Codex: A201 — antes: "algum lote dele fechou") o lote de ONTEM nao decide o pacote de hoje: os
       bipes sao os do ciclo do pacote (o dia dele); o de ontem fica contado em bipes_de_antes */
    assert.deepStrictEqual([(await de(5002)).bipado, (await de(5002)).lote_fechado, (await de(5002)).bipes_de_antes], [true, false, 1], 'o lote de ontem nao decide hoje: o bipe de hoje esta aberto');
    /* o pedido que a expedicao nunca viu; varios de uma vez */
    r = (await s.pedir('GET', '/info/expedido?ids=5001,5002,9999&k=' + T.ADMIN_KEY)).j;
    assert.deepStrictEqual([r.ok, r.pedidos['9999'], r.pedidos['5001'].lote_fechado, r.pedidos['5002'].lote_fechado], [true, { conhecido: false, status: null, coletado: false, coletado_em: null, bipado: false, lote_fechado: null }, true, false]);
    fim = true;
    console.log('ok — o /info/expedido diz se o lote do bipe fechou: sem bipe (null), bipado com o lote aberto (false), lote fechado (true, mesmo antes do coletado e com outro bipe aberto), retirado do lote (sem bipe de novo), nunca visto (null); os campos de sempre nao mudaram');
  } finally { await s.parar(); try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* segue */ } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
