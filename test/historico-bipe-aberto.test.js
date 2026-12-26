'use strict';
/* test/historico-bipe-aberto.test.js — O HISTÓRICO NÃO PÕE BIPE ABERTO NUM LOTE VAZIO (21/12 — auditoria do Codex A234).
   O Codex: "Sem bipes ligados ao lote, a leitura antiga por horário tenta deduzir quais pertencem a ele. Isso se aplica também a
   lotes recentes que ficaram vazios após uma recusa. Se existir qualquer lote, a seção separada de bipes abertos deixa de ser
   exibida." O teste dele: "Informei um lote corrigido para zero às 13h e um bipe aberto às 12h45 do mesmo cartão. A tela mostrou
   um pedido dentro do lote e omitiu a seção sem lote." O aceite: "Reservar a aproximação por horário aos registros legados
   identificados, indicando a incerteza. Separar os bipes sem vínculo mesmo em dias com lotes. O exemplo deve mostrar zero no lote
   e um aberto."
   O código do app DE VERDADE (public/01, 02, 03, 10 e o chaveFotoScan do 12) num vm: o Histórico desenhado (renderHistContent). */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const PUB = path.join(__dirname, '..', 'public');
const DIA = '2026-12-21';

const els = {};
const el = () => ({ classList: { remove() {}, add() {}, contains() { return false; }, toggle() {} }, style: {}, dataset: {}, value: '', innerHTML: '', textContent: '', addEventListener() {}, querySelectorAll: () => [], setAttribute() {} });
const mundo = { console: { log() {}, warn() {}, error() {} }, navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  document: { getElementById: (id) => (els[id] = els[id] || el()), createElement: el, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, body: { appendChild() {} } },
  setTimeout() { return 0; }, clearTimeout() {}, setInterval() { return 0; }, addEventListener() {} };
mundo.window = mundo; vm.createContext(mundo);
for (const f of ['01-constantes.js', '02-state.js', '03-storage-helpers-som.js', '10-dia-historico-calendario.js']) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), mundo, { filename: f });
const f12 = fs.readFileSync(path.join(PUB, '12-sync-init.js'), 'utf8');
for (const nome of ['chaveFotoAntiga', 'chaveFotoScan', 'fotoDoServidor', 'enderecoDaFoto', 'fotoDoBipe']) {   /* (as funções do 12, de verdade, sem o resto do arquivo) */
  const i = f12.indexOf('function ' + nome + '('); assert.ok(i >= 0, 'achei ' + nome);
  const fim = f12.indexOf('\nfunction ', i + 1); vm.runInContext(f12.slice(i, fim), mundo);
}
mundo.packages = [];

const bipe = (et, hora, extra) => Object.assign({ etiqueta: et, numero: 'P' + et, destinatario: 'Cliente ' + et, mkt: 'ml', date: DIA, time: hora, ts: Date.parse(DIA + 'T' + hora + ':00-03:00') }, extra || {});
function desenhar(lista, mkt) {
  vm.runInContext('scans=' + JSON.stringify(lista) + '; histFilterDate=' + JSON.stringify(DIA) + '; histFilterMkt=' + JSON.stringify(mkt || '') + '; renderHistContent();', mundo);
  const h = els.histContent.innerHTML;
  const cards = h.split('toggleHistLote(').slice(1).map((c) => ({ pedidos: (/>(~?\d+) pedidos</.exec(c) || [])[1], aprox: /Registro antigo/.test(c), pacotes: (c.match(/font-size:13px;font-weight:700">([^<]+)</g) || []).map((x) => x.replace(/.*>/, '').replace(/<$/, '')) }));
  const semLote = (/Bipados sem lote \((\d+)\)/.exec(h) || [])[1];
  const avulsos = (h.split('Bipados sem lote')[1] || '').match(/hist-pkg-num">[^ ]+ ([^<]+)</g) || [];
  return { cards, semLote: semLote ? Number(semLote) : 0, avulsos: avulsos.map((x) => x.replace(/.*> ?\S+ /, '').replace(/<$/, '')) };
}

/* ═══ o caso do Codex: lote corrigido pra zero às 13h (recusa) e um bipe aberto às 12h45 do mesmo cartão ═══ */
let r = desenhar([{ tipo: 'lote', id: 'lote_ml_1', mkt: 'ml', date: DIA, time: '13:00', qtd: 0, problemas: 0, recusados: ['1'], descontados: ['1'], fotosVeiculo: [] }, bipe('A1', '12:45')]);
assert.deepStrictEqual([r.cards.length, r.cards[0].pedidos, r.cards[0].aprox, r.semLote, r.avulsos], [1, '0', false, 1, ['PA1']], 'Codex A234: zero no lote e um aberto (antes: o bipe aberto dentro do lote, sem a seção) — ' + JSON.stringify(r));
/* o lote fechado por esta versão (vinculo) sem bipe ligado: também não deduz pelo horário */
r = desenhar([{ tipo: 'lote', id: 'lote_ml_2', mkt: 'ml', date: DIA, time: '13:00', qtd: 3, problemas: 0, vinculo: 1 }, bipe('A2', '12:45')]);
assert.deepStrictEqual([r.cards[0].pedidos, r.cards[0].aprox, r.semLote], ['0', false, 1], 'o lote com vínculo nunca é aproximado');
/* a recusa PARCIAL (sobrou entregue) também marca o lote como recente: não deduz */
r = desenhar([{ tipo: 'lote', id: 'lote_ml_7', mkt: 'ml', date: DIA, time: '13:00', qtd: 1, problemas: 0, recusados: ['2'], descontados: ['2'] }, bipe('A7', '12:45')]);
assert.deepStrictEqual([r.cards[0].pedidos, r.cards[0].aprox, r.semLote], ['0', false, 1], 'lote corrigido por recusa (ainda com entregue): não é registro antigo');
/* o lote com bipe ligado que o FILTRO esconde (o FLEX com bipe do ML) não é registro antigo: não deduz pelos visíveis */
r = desenhar([{ tipo: 'lote', id: 'lote_flex_8', mkt: 'flex', date: DIA, time: '13:00', qtd: 1, problemas: 0 }, bipe('F1', '12:30', { loteId: 'lote_flex_8', urgente: true }), bipe('F2', '12:40', { mkt: 'flex' })], 'flex');
assert.deepStrictEqual([r.cards[0].pedidos, r.cards[0].aprox, r.semLote], ['0', false, 1], 'o vínculo conta em todos os bipes do dia, não só nos do filtro');
/* lote com entregue zero (sem recusa) também não */
r = desenhar([{ tipo: 'lote', id: 'lote_ml_3', mkt: 'ml', date: DIA, time: '13:00', qtd: 0, problemas: 1 }, bipe('A3', '12:45')]);
assert.deepStrictEqual([r.cards[0].pedidos, r.semLote], ['0', 1], 'lote sem entregue: não há o que deduzir');

/* ═══ o REGISTRO ANTIGO identificado (qtd > 0, sem recusa, sem vínculo, nenhum bipe ligado): aproximado, com o aviso ═══ */
r = desenhar([{ tipo: 'lote', id: 'lote_ml_4', mkt: 'ml', date: DIA, time: '13:00', qtd: 2, problemas: 0 }, { tipo: 'lote', id: 'lote_ml_0', mkt: 'ml', date: DIA, time: '10:00', qtd: 1, problemas: 0, vinculo: 1 },
  bipe('B1', '12:30'), bipe('B2', '11:00'), bipe('B0', '09:50', { loteId: 'lote_ml_0' }), bipe('B3', '13:30'), bipe('B4', '12:00', { mkt: 'shopee' })]);
assert.deepStrictEqual(r.cards.map((c) => [c.pedidos, c.aprox, c.pacotes]), [['~2', true, ['PB1', 'PB2']], ['1', false, ['PB0']]], 'o registro antigo: os bipes sem lote do mesmo mkt entre o lote anterior e este, com "~" e o aviso');
assert.deepStrictEqual([r.semLote, r.avulsos.sort()], [2, ['PB3', 'PB4']], 'e o que não entrou em lote nenhum aparece na seção sem lote, no dia com lotes');
/* a aproximação não pega o bipe de OUTRO lote (o ligado a um lote fora do filtro também não) */
r = desenhar([{ tipo: 'lote', id: 'lote_ml_5', mkt: 'ml', date: DIA, time: '13:00', qtd: 2, problemas: 0 }, bipe('C1', '12:30', { loteId: 'lote_flex_9' }), bipe('C2', '12:40')], 'ml');
assert.deepStrictEqual([r.cards[0].pedidos, r.cards[0].pacotes, r.semLote, r.avulsos], ['~1', ['PC2'], 1, ['PC1']], 'a aproximação só pega bipe SEM lote; o do lote fora do filtro fica visível embaixo');
/* o lote com bipe ligado continua como era */
r = desenhar([{ tipo: 'lote', id: 'lote_ml_6', mkt: 'ml', date: DIA, time: '13:00', qtd: 1, problemas: 0 }, bipe('D1', '12:30', { loteId: 'lote_ml_6' }), bipe('D2', '12:40')]);
assert.deepStrictEqual([r.cards[0].pedidos, r.cards[0].aprox, r.cards[0].pacotes, r.semLote, r.avulsos], ['1', false, ['PD1'], 1, ['PD2']], 'o vínculo pelo loteId decide; o aberto vai pra seção sem lote');
/* dia sem lote: a seção de sempre */
r = desenhar([bipe('E1', '12:30'), bipe('E2', '12:40')]);
assert.deepStrictEqual([r.cards.length, r.semLote], [0, 2], 'sem lote no dia: todos na seção sem lote, como antes');

/* ═══ o lote novo nasce com o vínculo (09 › finalizar) ═══ */
const f09 = fs.readFileSync(path.join(PUB, '09-fotos-problemas-finalizar.js'), 'utf8');
const i09 = f09.indexOf("scans.unshift({tipo:'lote',id:loteId,"), fim09 = f09.indexOf('});', i09);
assert.ok(i09 > 0 && fim09 > i09 && /,vinculo:1$/.test(f09.slice(i09, fim09)), 'o lote fechado agora grava vinculo:1');
console.log('ok — o histórico não põe bipe aberto num lote vazio (Codex A234): o lote corrigido pra zero mostra zero e o aberto aparece na seção sem lote; o horário só vale pro registro antigo identificado, com "~" e o aviso, e nunca pega bipe de outro lote');
