'use strict';
/* test/info-expedido-retido.test.js — 01/01/2027 — O PACOTE RETIDO NUNCA APARECE COMO EXPEDIDO (auditoria do GPT, GW04).
   O fechamento manda o lote (com os bipes) e o pacote em dois envios. Entre um e outro o pacote retido no galpao ainda estava 'pendente'
   aqui, com o bipe num lote fechado — e o Mover lia "expedido": o aviso do pedido cancelado sumia. Agora vale a palavra do lote (`retidos`).
   Com o server.js DE VERDADE (processo a parte, disco numa pasta temporaria, sem internet):
     A  as duas ordens de envio: o lote antes do pacote, e o pacote antes do lote; o mesmo lote com um retido e um entregue;
     B  o que outro lote entregou nao e retido (o de antes reteve, o de depois entregou), e bipado de novo num lote aberto segue retido;
     C  o lote que nao chegou aqui, e o antigo com problema sem dizer de quem: `vinculo_incerto`; o antigo sem problema nenhum: entrega;
     D  a entrega de outro dia continua valendo, e o 'coletado' nao muda;
     E  reiniciar o servidor no meio nao muda a resposta. */
const assert = require('assert');
const fs = require('fs');
const T = require('./_servidor.js');

(async () => {
  const pasta = T.pastaNova();
  let s = await T.subir(pasta), fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    let A = await s.entrar('ana');
    const dia = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), hoje = dia(0), agora = Date.now();
    const N = [1, 2, 3, 4, 5, 6, 7, 8], est = {};   /* pacote n: id 500n, numero 7000n, etiqueta ETQ-n */
    const pacote = (n) => Object.assign({ blingId: 5000 + n, numero: '7000' + n, etiqueta: 'ETQ-' + n, mkt: 'ml', status: 'pendente', date: hoje }, est[n] || {});
    const pacotes = async () => assert.strictEqual((await s.pedir('POST', '/sync/packages', { packages: N.map(pacote), confirmado: true, idsBling: N.map((n) => 5000 + n) }, A)).st, 200);
    const bipe = (n, min, lote, extra) => Object.assign({ etiqueta: 'ETQ-' + n, mkt: 'ml', date: hoje, time: '10:' + String(min).padStart(2, '0'), ts: agora - 3600000 + min * 60000, user: 'ana', numero: '7000' + n }, lote ? { loteId: lote } : {}, extra || {});
    const lote = (id, retidos, extra) => Object.assign({ tipo: 'lote', id, mkt: 'ml', date: hoje, time: '11:00', qtd: 1, problemas: (retidos || []).length }, retidos ? { retidos, vinculo: 1 } : {}, extra || {});
    const bipes = async (...scans) => { const r = await s.pedir('POST', '/sync/scans', { scans, removedKeys: [] }, A); assert.strictEqual(r.st, 200, JSON.stringify(r)); };
    const ver = async (n) => { const p = (await s.pedir('GET', '/info/expedido?ids=' + (5000 + n) + '&k=' + T.ADMIN_KEY)).j.pedidos[String(5000 + n)]; return [p.status, p.lote_fechado, p.retido, p.vinculo_incerto === true]; };
    const L1 = 'lote_ml_' + (agora - 1000), L2 = 'lote_ml_' + (agora - 500), L3 = 'lote_ml_' + (agora - 400), L4 = 'lote_ml_' + (agora - 300), L5 = 'lote_ml_' + (agora - 200);
    await pacotes();

    /* ═══ A ═══ */
    await bipes(lote(L1, ['70001']), bipe(1, 1, L1), bipe(2, 2, L1));
    assert.deepStrictEqual([await ver(1), await ver(2)], [['pendente', true, true, false], ['pendente', true, false, false]], 'A — so o lote chegou: o retido ja e retido, e o entregue no mesmo lote nao');
    est[1] = { status: 'problema', colTs: agora }; await pacotes();
    assert.deepStrictEqual(await ver(1), ['problema', true, true, false], 'A — chegou o pacote: continua retido');
    est[3] = { status: 'problema', colTs: agora }; await pacotes();
    assert.deepStrictEqual(await ver(3), ['problema', null, true, false], 'A — o pacote antes do lote: retido');
    await bipes(lote(L1, ['70001']), bipe(1, 1, L1), bipe(2, 2, L1), lote(L2, ['ETQ-3']), bipe(3, 3, L2));
    assert.deepStrictEqual(await ver(3), ['problema', true, true, false], 'A — e com o lote, igual');

    /* ═══ B ═══ */
    await bipes(lote(L3, ['ETQ-4'], { qtd: 0 }), bipe(4, 4, L3));
    assert.deepStrictEqual(await ver(4), ['pendente', true, true, false], 'B — retido pela etiqueta');
    await bipes(lote(L3, ['ETQ-4'], { qtd: 0 }), lote(L4, []), bipe(4, 30, L4));
    assert.strictEqual((await ver(4))[2], false, 'B — o lote de depois entregou: nao e mais retido: ' + JSON.stringify(await ver(4)));

    /* dois volumes do mesmo pedido (a mesma venda, duas etiquetas): um entregue, o outro retido -> o pedido nao saiu inteiro; os dois entregues -> saiu */
    const V2 = (min, l) => Object.assign(bipe(2, min, l), { etiqueta: 'ETQ-2B' }), LV = 'lote_ml_' + (agora - 350), LW = 'lote_ml_' + (agora - 340);
    await bipes(lote(L1, ['70001']), bipe(1, 1, L1), bipe(2, 2, L1), lote(LV, ['ETQ-2B']), V2(41, LV));
    assert.deepStrictEqual(await ver(2), ['pendente', true, true, false], 'B — um volume ficou: retido');
    await bipes(lote(LV, ['ETQ-2B']), lote(LW, []), V2(50, LW));
    assert.deepStrictEqual(await ver(2), ['pendente', true, false, false], 'B — o volume que tinha ficado saiu noutro lote');

    /* ═══ C ═══ */
    await bipes(bipe(5, 5, 'lote_ml_' + (agora - 250)), lote(L5, null, { problemas: 1 }), bipe(6, 6, L5), lote('lote_ml_' + (agora - 100), null, { problemas: 0 }), bipe(7, 7, 'lote_ml_' + (agora - 100)));
    assert.deepStrictEqual([await ver(5), await ver(6), await ver(7)], [['pendente', true, false, true], ['pendente', true, false, true], ['pendente', true, false, false]], 'C — o lote desconhecido e o antigo com problema nao provam; o antigo sem problema, entrega');

    /* ═══ D ═══ */
    await bipes(lote('lote_ml_1700000000000', ['70008'], { date: dia(-1) }), bipe(8, 8, 'lote_ml_1700000000000', { date: dia(-1) }));
    assert.deepStrictEqual(await ver(8), ['pendente', null, false, false], 'D — o lote de ontem nao retem o pacote de hoje');
    est[2] = { status: 'coletado', colT: '11:00', colTs: agora }; await pacotes();
    assert.deepStrictEqual(await ver(2), ['coletado', true, false, false], 'D — o coletado segue como sempre');
    await bipes(lote('lote_ml_' + (agora - 60), ['70007']), bipe(7, 42, 'lote_ml_' + (agora - 60))); assert.strictEqual((await ver(7))[2], false, 'D — o 7, entregue no lote antigo, nao muda com um bipe novo retido: ' + JSON.stringify(await ver(7)));
    est[3] = { status: 'coletado', colT: '11:10', colTs: agora }; await pacotes();
    assert.deepStrictEqual(await ver(3), ['coletado', true, false, false], 'D — o coletado que o servidor aceitou vale, mesmo com o lote dizendo retido (a regra dele e o coletaDoPedido)');

    /* ═══ E ═══ */
    await bipes(lote('lote_ml_' + (agora - 50), ['70008']), bipe(8, 40, 'lote_ml_' + (agora - 50)));
    const antes = [await ver(1), await ver(4), await ver(5), await ver(8)];
    assert.deepStrictEqual(antes[3], ['pendente', true, true, false]);
    await s.parar(); s = await T.subir(pasta); A = await s.entrar('ana');
    assert.deepStrictEqual([await ver(1), await ver(4), await ver(5), await ver(8)], antes, 'E — reiniciou antes de o pacote chegar: a mesma resposta');
    fim = true;
    console.log('ok — o pacote retido no galpao nunca aparece como expedido: vale a palavra do lote que o reteve, em qualquer ordem de envio; o lote que nao diz vira "nao sei"');
  } finally { await s.parar(); try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* segue */ } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
