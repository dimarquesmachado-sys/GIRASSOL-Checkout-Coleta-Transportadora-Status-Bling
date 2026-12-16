'use strict';
/* test/despacho-cancelado-retido.test.js — CANCELADO E RETIDO NAO VIRAM EXPEDIDOS (15/12 — item E2 da conferencia do Codex: fichas
   A198, A199, A200 e A201). O server.js DE VERDADE com o Bling DE MENTIRA (test/_despacho.js), e o codigo do app DE VERDADE
   (public/*.js, no mesmo escopo global, como o navegador carrega):
     · A198 — o lote recusado porque o pedido estava CANCELADO (pela leitura do pedido ou pela lista dos cancelados) nao volta a
       despachar quando o pedido sai do cancelamento: nem pela reconciliacao, nem pelo envio repetido, nem pelo plano B, nem depois de
       reiniciar. A recusa guarda os lotes, e sem conseguir gravar ela nao vale (o despacho fica pendente, sem PATCH). Uma coleta nova
       (outro lote) despacha;
     · A199 — a coleta RESTAURADA (recomposta pelos bipes) com o bipe de um cancelado que ja saiu da lista: o fechamento trava (pelo
       codigo dos cancelados que sairam) — e o pacote sem identificacao tambem (confira) —, e "Tirei do carro" o tira do lote;
     · A200 — o pacote com PROBLEMA no lote fechado vem `retido: true` no /info/expedido (o Mover nao chama de expedido);
     · A201 — o /info/expedido le os bipes do CICLO do pacote (o dia dele): o lote fechado de ontem nao decide o pendente de hoje;
       o pedido que saiu da lista guarda o dia dele. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const T = require('./_servidor.js');
const D = require('./_despacho.js');

const DESPACHADO = D.DESPACHADO;
(async () => {
  const pastas = [];
  const nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let B = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const { montar, falhaDe, naFila } = D.criar(nova);

    /* ═══ A198 — pela LEITURA do pedido (a lista dos cancelados fora do ar): o 8101 cancelado, o 8102 reaberto (9) ═══ */
    B = await montar({ pedidos: { 8101: 12, 8102: 9 }, cancelados: 503 });
    await B.despachar(['8101', '8102'], 'lote_ml_81');
    let f = await B.ate((x) => x.pendentes === 0 && falhaDe(x, 8101).length === 1 && falhaDe(x, 8102).length === 1, 'os dois serem recusados');
    assert.deepStrictEqual(f.falhas.filter((x) => x.id === '8101').map((x) => [x.cancelado, x.lotes]), [[true, ['lote_ml_81']]], 'a recusa por cancelamento guarda o lote');
    B.roteiro({ pedidos: { 8101: 24, 8102: 24 } });   /* (os dois voltaram pra Verificado) */
    B.zerar();
    let r = await B.reconciliar(['8101', '8102'], 'lote_ml_81');
    assert.strictEqual(r.total, 0, 'a reconciliacao do lote recusado: barrada nos dois');
    r = await B.despachar(['8101'], 'lote_ml_81');
    assert.strictEqual(r.total, 0, 'o envio repetido do mesmo lote: barrado');
    let pb = await B.planoB(8101, false, 'lote_ml_81');
    assert.deepStrictEqual([pb.st, pb.j.cancelado], [409, true], 'o plano B do mesmo lote: recusado, dizendo que foi o cancelamento');
    await B.reiniciar();
    r = await B.reconciliar(['8101'], 'lote_ml_81');
    pb = await B.planoB(8101, true, 'lote_ml_81');
    assert.deepStrictEqual([r.total, pb.st], [0, 409], 'depois de reiniciar: continua barrado');
    await new Promise((ok) => setTimeout(ok, 1500));
    assert.deepStrictEqual([B.doPedido(8101), B.noBling(8101)], [[], 24], 'nenhuma leitura, nenhum PATCH do 8101');
    await B.despachar(['8101'], 'lote_ml_82');
    await B.ate((x) => x.pendentes === 0 && B.noBling(8101) === DESPACHADO, 'a coleta nova do 8101 despachar');

    /* ═══ A198 — pela LISTA dos cancelados (a recusa sem ler o pedido) ═══ */
    await B.sv.parar();
    B = await montar({ pedidos: { 8201: 12 } }, { cancelados: ['8201'] });
    await B.despachar(['8201'], 'lote_ml_83');
    f = await B.ate((x) => x.pendentes === 0 && falhaDe(x, 8201).length === 1, 'o 8201 ser recusado pela lista');
    assert.deepStrictEqual(f.falhas.filter((x) => x.id === '8201').map((x) => [x.cancelado, x.lotes]), [[true, ['lote_ml_83']]], 'a recusa pela lista tambem guarda o lote');
    B.roteiro({ pedidos: { 8201: 24 } });
    B.zerar();
    r = await B.reconciliar(['8201'], 'lote_ml_83');
    pb = await B.planoB(8201, false, 'lote_ml_83');
    assert.deepStrictEqual([r.total, pb.st, B.doPedido(8201)], [0, 409, []], 'o mesmo lote nao volta (nem le o pedido)');
    /* a recusa por cancelamento so vale GRAVADA: sem gravar, o despacho fica pendente (sem PATCH) e a recusa entra quando o disco volta */
    B.roteiro({ pedidos: { 8202: 12 }, demora: { 8202: 1500 } });   /* (a leitura demora: o disco trava antes da recusa) */
    await B.despachar(['8202'], 'lote_ml_84');   /* (a lista de 2 min atras ainda nao tem o 8202: a fila le o pedido) */
    for (let k = 0; ; k++) { try { B.travarDisco(true); break; } catch (e) { if (k > 50) throw e; await new Promise((ok) => setTimeout(ok, 20)); } }   /* (o servidor pode estar no meio de uma gravacao: o temporario existe por um instante) */
    await new Promise((ok) => setTimeout(ok, 3000));
    B.roteiro({ demora: {} });
    f = await B.fila();
    assert.deepStrictEqual([falhaDe(f, 8202).length, naFila(f, 8202).length, B.noBling(8202)], [0, 1, 12], 'sem gravar: nenhuma recusa so na memoria, a entrada fica, sem PATCH');
    B.travarDisco(false);
    await B.despachar(['8299']);   /* (outra entrada: a rodada roda de novo) */
    f = await B.ate((x) => falhaDe(x, 8202).length === 1 && naFila(x, 8202).length === 0, 'a recusa do 8202 gravar');
    assert.deepStrictEqual(f.falhas.filter((x) => x.id === '8202').map((x) => x.lotes), [['lote_ml_84']]);

    /* ═══ A200 / A201 — o /info/expedido ═══ */
    const tk = await B.sv.entrar('ana');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const ontem = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const pacote = (id, etiqueta, extra) => Object.assign({ blingId: id, numero: String(id), etiqueta, mkt: 'ml', status: 'pendente', date: hoje }, extra || {});
    const bipe = (etiqueta, numero, date, time, ts, extra) => Object.assign({ etiqueta, mkt: 'ml', date, time, ts, user: 'ana', numero }, extra || {});
    const info = async (pid) => (await B.sv.pedir('GET', '/info/expedido?ids=' + pid + '&k=' + T.ADMIN_KEY)).j.pedidos[String(pid)];
    await B.sv.pedir('POST', '/sync/packages', { packages: [pacote(8301, 'P1', { status: 'problema', colTs: Date.now(), colT: '10:00' }), pacote(8302, 'P2'), pacote(8303, 'P3')], confirmado: true, idsBling: [8301, 8302, 8303] }, tk);
    await B.sv.pedir('POST', '/sync/scans', { scans: [bipe('P1', '8301', hoje, '10:00', 1000, { loteId: 'lote_ml_90' }), bipe('P2', '8302', ontem, '09:00', 500, { loteId: 'lote_ml_89' })], removedKeys: [] }, tk);
    let i1 = await info(8301);
    assert.deepStrictEqual([i1.retido, i1.coletado, i1.lote_fechado], [true, false, true], 'A200: o pacote com problema no lote fechado vem retido');
    i1 = await info(8302);
    assert.deepStrictEqual([i1.bipado, i1.lote_fechado, i1.bipes_de_antes, i1.ciclo], [false, null, 1, hoje], 'A201: o lote fechado de ontem nao decide o pendente de hoje');
    /* o pedido que saiu da lista pendente guarda o dia dele */
    await B.sv.pedir('POST', '/sync/packages', { packages: [], removidos: ['8303'], confirmado: true, idsBling: [] }, tk);
    i1 = await info(8303);
    assert.deepStrictEqual([i1.saiu_da_lista, i1.ciclo, i1.vinculo_incerto], [true, hoje, undefined], 'o pedido que saiu da lista: com o ciclo dele');

    /* ═══ A199 — a coleta restaurada com o bipe de um cancelado que saiu da lista ═══ */
    const PUB = path.join(__dirname, '..', 'public');
    const guardado = {}, avisos = [];
    const el = () => ({ classList: { add() {}, remove() {} }, style: {}, textContent: '', innerHTML: '', value: '' });
    const mundo = { console: { log() {}, warn() {}, error() {} },
      localStorage: { getItem: (k) => (k in guardado ? guardado[k] : null), setItem: (k, v) => { guardado[k] = String(v); }, removeItem: (k) => { delete guardado[k]; } },
      document: { getElementById: () => el(), querySelectorAll: () => [] }, toast: (m) => avisos.push(m), showFb() {}, beepError() {}, renderPkgList() {}, salvarSessaoColeta() {}, syncToServer() {} };
    mundo.window = mundo; vm.createContext(mundo);
    for (const f2 of ['01-constantes.js', '02-state.js', '03-storage-helpers-som.js', '08-scan-etiquetas.js']) vm.runInContext(fs.readFileSync(path.join(PUB, f2), 'utf8'), mundo, { filename: f2 });
    const rodar = (c) => { const v = vm.runInContext(c, mundo); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
    const h = rodar('todayStr()');
    vm.runInContext(`packages=[{blingId:1,numero:'501',etiqueta:'VALIDO',date:'${h}',status:'pendente'}];
      canceladosIds={'2':1}; canceladosInfo=[{blingId:2,numero:'502',etiqueta:'CANC-2',nf:'77'}];
      colSession=['VALIDO','CANC-2','ESTRANHO'];
      scans=[{etiqueta:'VALIDO',date:'${h}',time:'10:00',ts:1},{etiqueta:'CANC-2',date:'${h}',time:'10:01',ts:2},{etiqueta:'ESTRANHO',date:'${h}',time:'10:02',ts:3}];`, mundo);
    const noLote = rodar('canceladosNoLote()');
    assert.deepStrictEqual(noLote.map((x) => [x.etiqueta, x.numero, x.blingId, !!x.semIdentificacao]), [['CANC-2', '502', 2, false], ['ESTRANHO', 'ESTRANHO', null, true]],
      'o cancelado que saiu da lista (pelo codigo dele) e o pacote sem identificacao travam o fechamento; o valido nao');
    vm.runInContext('tirarCanceladosDoLote()', mundo);
    assert.deepStrictEqual([rodar('colSession'), rodar('scans.map(function(s){return s.etiqueta;})'), rodar('retiradasScan.length')], [['VALIDO'], ['VALIDO'], 2], '"Tirei do carro": so o valido fica no lote, e a retirada de cada bipe fica registrada');

    fim = true;
    console.log('ok — cancelado e retido nao viram expedidos: a recusa por cancelamento (leitura ou lista) gruda na operacao, guardada e so gravada (o mesmo lote nao volta por caminho nenhum, nem depois de reiniciar; coleta nova despacha); a coleta restaurada trava o cancelado que saiu da lista e o pacote sem identificacao; o /info/expedido diz o retido e le so os bipes do ciclo do pacote');
  } finally {
    if (B) await B.sv.parar();
    pastas.forEach((p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } });
  }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
