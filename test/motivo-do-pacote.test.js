'use strict';
/* test/motivo-do-pacote.test.js — O MOTIVO DO PACOTE, NUMA FRASE SÓ (02/01/2027 — auditoria do GPT: "mostrar os quatro [sem sincronizar, retido, retirado,
   entregue], e não concluir entrega por idade ou por consulta que falhou"). Antes a busca dizia "✅ Bipado no lote" pro pacote que o lote RETEVE, e juntava o
   bipe de outro dia ao pacote de hoje. O código do app DE VERDADE (01, 02, 03, 05, 10; do 08 e do 09, as funções usadas) num vm: a frase, o quadro da busca e o Dia. */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const PUB = path.join(__dirname, '..', 'public'), ler = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const els = {}, el = () => ({ classList: { remove() {}, add() {}, contains: () => false, toggle() {} }, style: {}, dataset: {}, value: '', innerHTML: '', textContent: '', addEventListener() {}, querySelectorAll: () => [], setAttribute() {}, appendChild() {} });
const guardado = {};
const M = { console: { log() {}, warn() {}, error() {} }, navigator: {}, localStorage: { getItem: (k) => (k in guardado ? guardado[k] : null), setItem(k, v) { guardado[k] = v; }, removeItem() {} },
  document: { getElementById: (id) => (els[id] = els[id] || el()), createElement: el, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, body: { appendChild() {} } },
  setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, addEventListener() {} };
M.window = M; vm.createContext(M);
for (const f of ['01-constantes.js', '02-state.js', '03-storage-helpers-som.js', '05-bling-api.js', '10-dia-historico-calendario.js']) vm.runInContext(ler(f), M, { filename: f });
for (const [f, nome] of [['08-scan-etiquetas.js', 'pedidoCancelado'], ['09-fotos-problemas-finalizar.js', 'despachosPendentes']]) { const t = ler(f), i = t.indexOf('function ' + nome + '('); assert.ok(i >= 0, nome); vm.runInContext(t.slice(i, t.indexOf('\nfunction ', i + 1)), M); }
vm.runInContext("DESP_PEND_KEY='expv5_despachos_pendentes'; if(typeof canceladosIds==='undefined') canceladosIds={};", M);
const hoje = M.todayStr(), ontem = new Date(Date.parse(hoje + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10), dOntem = ontem.split('-').reverse().slice(0, 2).join('/');
const pac = (o) => Object.assign({ blingId: 500, numero: '700', etiqueta: 'E1', mkt: 'ml', destinatario: 'Fulano', status: 'pendente', date: hoje, obs: '', colT: null }, o);
const bipe = (o) => Object.assign({ etiqueta: 'E1', numero: '700', mkt: 'ml', date: hoje, time: '10:05', ts: 1, user: 'ana', _sv: 1 }, o), lote = (o) => Object.assign({ tipo: 'lote', id: 'L1', mkt: 'ml', date: hoje, time: '11:00', qtd: 3, problemas: 0, retidos: [] }, o);
const por = (o) => { M._d = o || {}; guardado.expv5_despachos_pendentes = JSON.stringify((o && o.desp) || []); vm.runInContext('scans=_d.scans||[]; canceladosIds=_d.canc||{}; removedScanIds=_d.tirados||[]; packages=_d.pacs||[];', M); };
const diz = (p, o) => { por(o); return M.motivoDoPacote(pac(p)).txt; };
let fim = false; process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });

/* entregue; e o aviso que ainda está só no aparelho (o despacho guardado, ou o bipe que o servidor não tem) */
const saiu = { status: 'coletado', colT: '11:00' }, noLote = [lote(), bipe({ loteId: 'L1' })];
assert.strictEqual(diz(saiu, { scans: noLote }), '✅ Entregue ao motorista às 11:00');
assert.strictEqual(diz(Object.assign({ date: ontem }, saiu), {}), '✅ Entregue ao motorista às 11:00 de ' + dOntem);
const d = (r) => [{ lote: 'L1', blingIds: ['500'], recebido: r }];
assert.ok(/^📤 Saiu no carro às 11:00, mas este aparelho ainda não avisou/.test(diz(saiu, { scans: noLote, desp: d(0) })));
assert.strictEqual(diz(saiu, { scans: noLote, desp: d(123) }), '✅ Entregue ao motorista às 11:00 · o Bling ainda vai confirmar');
assert.ok(/^📤 Saiu/.test(diz(saiu, { scans: [lote(), bipe({ loteId: 'L1', _sv: undefined })] })), 'o bipe que o servidor ainda não tem');
assert.ok(/^✅/.test(diz(saiu, { scans: noLote, desp: [{ lote: 'L9', blingIds: ['5001', '50'], recebido: 0 }] })), 'o despacho de outro pedido não conta (casamento exato)');
/* retido, pelo estado e pela palavra do lote; por volume */
assert.strictEqual(diz({ status: 'problema', obs: 'não coube' }, {}), '🚫 Ficou no galpão: não coube');
assert.strictEqual(diz({ status: 'problema' }, {}), '🚫 Ficou no galpão, com problema');
for (const q of ['700', 'E1']) assert.strictEqual(diz({}, { scans: [lote({ retidos: [q] }), bipe({ loteId: 'L1' })] }), '🚫 Ficou no galpão: o lote das 11:00 fechou sem ele');
assert.ok(/^🚫 Ficou/.test(diz({}, { scans: [lote({ retidos: ['E2'] }), bipe({ loteId: 'L1' }), bipe({ etiqueta: 'E2', loteId: 'L1' })] })), 'um volume ficou: não saiu inteiro');
assert.ok(/^📤 Está no lote das 12:00/.test(diz({}, { scans: [lote({ retidos: ['700'] }), lote({ id: 'L2', time: '12:00' }), bipe({ loteId: 'L1' }), bipe({ loteId: 'L2' })] })), 'o de antes reteve, o de depois entregou');
/* (Codex #94) o mais novo é pela hora do registro, não pela posição: a lista do aparelho põe o novo na frente */
const dois = [lote({ retidos: ['700'] }), lote({ id: 'L2', time: '12:00' }), bipe({ loteId: 'L2', ts: 20, time: '11:50' }), bipe({ loteId: 'L1', ts: 10 })];
assert.ok(/^📤 Está no lote das 12:00/.test(diz({}, { scans: dois }))); assert.ok(/às 10:40 por bia/.test(diz({}, { scans: [bipe({ ts: 20, time: '10:40', user: 'bia' }), bipe({ ts: 10 })] })));
assert.ok(/o lote das 11:00 fechou sem ele/.test(diz({}, { scans: [lote({ retidos: ['E1'] }), lote({ id: 'L2', time: '12:00' }), bipe({ etiqueta: 'E2', loteId: 'L2', ts: 20 }), bipe({ loteId: 'L1', ts: 10 })] })), 'a hora é a do lote que reteve');
/* (Codex #94) a retirada feita em OUTRO aparelho, que chega pelo download — com ou sem o bipe aqui */
for (const scans of [[bipe()], []]) { const n = scans.length; por({ scans }); vm.runInContext('retiradosVistos={};', M); assert.strictEqual(M.tirarBipesRetirados(['S_E1_' + hoje + '_10:05|1', 'S_E9_' + hoje + '_10:05|1']).length, n);
  assert.strictEqual(M.motivoDoPacote(pac({})).txt, '↩ Foi bipado e o bipe foi desfeito: confira onde o pacote está'); assert.ok(/ninguém bipou/.test(M.motivoDoPacote(pac({ etiqueta: 'E2' })).txt)); vm.runInContext('retiradosVistos={};', M); }
/* (Codex #94) voltou pra pendente depois do lote (o despacho invalidado): é coleta nova, não espera — com o liberarProtegidos de verdade */
{ const t = ler('09-fotos-problemas-finalizar.js'), i = t.indexOf('function liberarProtegidos('); vm.runInContext(t.slice(i, t.indexOf('\n}\n', i) + 3), M);
  por({ pacs: [pac({ status: 'coletado', colT: '11:00', colTs: 5, protegidoDespacho: 'L1' })], scans: noLote }); M.syncToServer = () => {}; assert.strictEqual(M.liberarProtegidos('L1', [500]), 1);
  assert.strictEqual(M.motivoDoPacote(M.packages[0]).txt, '↩ Voltou pra pendente depois do lote das 11:00: confira onde o pacote está. Se está no galpão, bipe de novo');
  assert.ok(/^📤 Está no lote/.test(diz({ colTs: 1 }, { scans: [lote(), bipe({ loteId: 'L1', ts: 9 })] })), 'voltou antes e foi bipado de novo: é o lote de agora chegando'); }
/* o que não se sabe não vira entrega: o lote que não está aqui, e o antigo com problema que não diz de quem */
for (const l of [[], [lote({ retidos: undefined, problemas: 1 })]]) assert.ok(/^❔ Não dá pra dizer se saiu/.test(diz({}, { scans: l.concat([bipe({ loteId: 'L1' })]) })));
assert.ok(/^📤 Está no lote das 11:00/.test(diz({}, { scans: [lote({ retidos: undefined }), bipe({ loteId: 'L1' })] })), 'o antigo sem problema nenhum');
/* nem a idade: pendente de ontem, sem bipe aqui; e o bipe de ontem não é do pacote de hoje */
assert.strictEqual(diz({ date: ontem }, {}), '❔ Sem bipe no dia ' + dOntem + ' neste aparelho: não dá pra dizer que saiu');
assert.strictEqual(diz({}, { scans: [lote({ date: ontem }), bipe({ date: ontem, loteId: 'L1' })] }), '⏳ No galpão: ninguém bipou ainda');
/* no carro com o lote aberto; retirado; cancelado; devolvido pra pendente pelo sistema; e o de outro número */
assert.strictEqual(diz({}, { scans: [bipe()] }), '📷 Bipado às 10:05 por ana: o lote ainda não fechou');
assert.strictEqual(diz({}, { tirados: ['S_E1_' + hoje + '_10:05|1'] }), '↩ Foi bipado e o bipe foi desfeito: confira onde o pacote está');
assert.strictEqual(diz({}, { tirados: ['S_E1_' + ontem + '_10:05|1', 'S_E11_' + hoje + '_10:05|1'] }), '⏳ No galpão: ninguém bipou ainda');
assert.strictEqual(diz({}, { scans: [bipe()], canc: { 500: true } }), '🚫 Cancelado no Bling: não entregar');
assert.ok(/^✅/.test(diz(saiu, { canc: { 500: true } })), 'o cancelado que já saiu, saiu');
assert.ok(/já está num lote fechado\. Confira/.test(diz({}, { scans: noLote, canc: { 500: true } }))); assert.ok(/não entregar/.test(diz({}, { scans: [lote({ retidos: ['700'] }), bipe({ loteId: 'L1' })], canc: { 500: true } })));
assert.ok(/^📷 Bipado às 14:00/.test(diz({}, { scans: [bipe({ ts: 30, time: '14:00' }), lote({ retidos: ['700'] }), bipe({ loteId: 'L1', ts: 10 })] })), 'retido de manhã e bipado de novo agora: vale o de agora');
assert.ok(/^📤 Está no lote/.test(diz({}, { scans: [bipe({ etiqueta: 'E2', ts: 5 }), lote(), bipe({ loteId: 'L1', ts: 10 })] })));
assert.strictEqual(diz({ obs: 'tirado do lote em outro aparelho' }, {}), '↩ Voltou pra pendente: tirado do lote em outro aparelho');
assert.strictEqual(diz({}, { scans: [bipe({ numero: '7001' })] }), '⏳ No galpão: ninguém bipou ainda');

/* ═══ a busca: a frase no quadro, o retido nunca como "Bipado no lote", o bipe de antes dito como antes ═══ */
const busca = (p, o) => { por(Object.assign({ pacs: [pac(p)] }, o)); let h = ''; M.abrirModal = (x) => { h = x; }; M.document.getElementById('buscaPedido').value = '700'; M.buscarPedido(); return h; };
let h = busca({}, { scans: [lote({ retidos: ['700'] }), bipe({ loteId: 'L1' })] });
assert.deepStrictEqual([/Ficou no galpão: o lote das 11:00 fechou sem ele/.test(h), /🚫 O lote fechou sem ele/.test(h), /✅ Bipado/.test(h)], [true, true, false]);
h = busca(saiu, { scans: noLote }); assert.deepStrictEqual([/✅ Entregue ao motorista às 11:00/.test(h), /✅ Bipado no lote/.test(h)], [true, true]);
h = busca({}, { scans: [lote({ date: ontem }), bipe({ date: ontem, loteId: 'L1' })] }); assert.deepStrictEqual([/ninguém bipou ainda/.test(h), /🗂 Bipado antes, noutro lote/.test(h), /✅/.test(h), /Ir para o pedido/.test(h)], [true, true, false, true]);
h = busca({}, { scans: [bipe({ date: ontem })] }); assert.ok(/🗂 Bipado antes</.test(h) && !/✅/.test(h));
h = busca({}, { scans: [bipe({ date: ontem, time: '08:00' }), bipe({ time: '10:30' })] }); assert.ok(/✅ Bipado</.test(h) && /às 10:30/.test(h) && !/08:00/.test(h), 'o bipe do dia do pacote, não o primeiro que achar');
h = busca({ status: 'problema', obs: '<img src=x onerror=alert(1)>' }, {}); assert.ok(!/<img src=x/.test(h), 'o que a pessoa escreveu não vira código');
h = busca(saiu, { scans: dois }); assert.ok(/Entregue/.test(h) && /✅ Bipado no lote/.test(h) && /às 12:00/.test(h) && !/fechou sem ele/.test(h), 'o lote de agora, não o que reteve antes');
/* ═══ o Dia: o motivo embaixo de quem ficou; o entregue normal e o que ninguém bipou não repetem o título da seção ═══ */
const linha = (p, o) => { por(o); return M.diaPkgRow(pac(p)); };
assert.ok(/Ficou no galpão: não coube/.test(linha({ status: 'problema', obs: 'não coube' }, {}))); assert.ok(/ainda não avisou/.test(linha(saiu, { scans: noLote, desp: d(0) })));
assert.ok(!/Entregue/.test(linha(saiu, { scans: noLote })) && !/ninguém bipou/.test(linha({}, {})));
fim = true; console.log('ok — o motivo do pacote numa frase: entregue, sem sincronizar, retido, retirado, cancelado — e o que não se sabe é dito'); process.exit(0);
