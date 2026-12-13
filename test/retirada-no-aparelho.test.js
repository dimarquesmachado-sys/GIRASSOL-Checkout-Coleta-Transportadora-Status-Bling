'use strict';
/* test/retirada-no-aparelho.test.js — A RETIRADA DE UM BIPE, NO APARELHO (13/12 — revisao do Codex de 13/12, item 2.2).
   O codigo do app DE VERDADE (public/02-state.js e 03-storage-helpers-som.js, carregados como o navegador carrega: no
   mesmo escopo global), com um armazenamento de mentira:
     · a identidade do bipe (scanIdOf): a chave + o ts — a mesma que o servidor usa (test/retirada-de-bipe.test.js);
     · registrarRetiradaScan: guarda a identidade ate o servidor confirmar; nunca o lote nem o bipe de lote fechado;
     · aplicarRetiradasDoServidor: o que outro aparelho retirou sai daqui — a copia do bipe e o pacote do lote em
       andamento — sem tocar em lote fechado, em outro bipe do mesmo pacote nem no que nao foi retirado. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PUB = path.join(__dirname, '..', 'public');
function aparelho(jaGuardado) {
  const guardado = Object.assign({}, jaGuardado), chamadas = [];
  const el = { classList: { tem: true, remove() { this.tem = false; }, add() { this.tem = true; } } };
  const mundo = {
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: (k) => (Object.prototype.hasOwnProperty.call(guardado, k) ? guardado[k] : null), setItem: (k, v) => { guardado[k] = String(v); }, removeItem: (k) => { delete guardado[k]; } },
    document: { getElementById: (id) => (id === 'confirmArea' ? el : null) },
    toast: (msg, tipo) => chamadas.push(['toast', msg, tipo]),
    renderPkgList: () => chamadas.push(['renderPkgList']),
    salvarSessaoColeta: () => chamadas.push(['salvarSessaoColeta']),
  };
  mundo.window = mundo;
  vm.createContext(mundo);
  for (const f of ['02-state.js', '03-storage-helpers-som.js']) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), mundo, { filename: f });
  /* (o que sai do escopo do app vem copiado: lista de la nao e "igual" a lista daqui pro assert) */
  const rodar = (codigo) => { const v = vm.runInContext(codigo, mundo); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  return { mundo, rodar, guardado, chamadas, confirmArea: el, salvo: (k) => (guardado[k] == null ? null : JSON.parse(guardado[k])) };
}

const a = aparelho();
const hoje = a.rodar('todayStr()');
const bipe = (etiqueta, time, ts, extra) => Object.assign({ etiqueta, mkt: 'ml', date: hoje, time, ts, user: 'bia', numero: '7' }, extra || {});
const id = (b) => 'S_' + b.etiqueta + '_' + b.date + '_' + b.time + '|' + (b.ts || 0);
const por = (o) => a.rodar('(' + JSON.stringify(o) + ')');   /* (o objeto nasce DENTRO do escopo do app) */

/* ═══ a identidade do bipe ═══ */
const X = bipe('ETQ-1', '10:00', 1000);
assert.deepStrictEqual([a.mundo.scanIdOf(X), a.mundo.scanIdOf(bipe('ETQ-1', '10:00', undefined)), a.mundo.scanIdOf(bipe('ETQ-1', '10:00', 'x')), a.mundo.scanIdOf(bipe('ETQ-1', '10:00', 2000)) !== a.mundo.scanIdOf(X)],
  ['S_ETQ-1_' + hoje + '_10:00|1000', 'S_ETQ-1_' + hoje + '_10:00|0', 'S_ETQ-1_' + hoje + '_10:00|0', true], 'a chave + o ts (sem ts: 0); o mesmo minuto com outro ts e OUTRO bipe');

/* ═══ registrarRetiradaScan: guarda a identidade, uma vez; nunca o lote nem o bipe de lote fechado ═══ */
a.mundo.registrarRetiradaScan(X); a.mundo.registrarRetiradaScan(X);
a.mundo.registrarRetiradaScan({ tipo: 'lote', id: 'lote_ml_1', date: hoje, time: '10:00' });
a.mundo.registrarRetiradaScan(bipe('ETQ-2', '10:01', 1500, { loteId: 'lote_ml_1' }));
a.mundo.registrarRetiradaScan(null);
assert.deepStrictEqual([a.rodar('retiradasScan.slice()'), a.salvo('expv5_retiradas')], [[id(X)], [id(X)]], 'uma retirada, guardada no aparelho (sobrevive a recarregar)');
/* o teto de 300: ficam as mais novas */
for (let i = 0; i < 305; i++) a.mundo.registrarRetiradaScan(bipe('T' + i, '11:00', 5000 + i));
assert.deepStrictEqual([a.rodar('retiradasScan.length'), a.rodar('retiradasScan[0]'), a.rodar('retiradasScan[299]'), a.salvo('expv5_retiradas').length], [300, id(bipe('T5', '11:00', 5005)), id(bipe('T304', '11:00', 5304)), 300]);
/* quem abre o app de novo comeca com o que estava guardado */
assert.deepStrictEqual(aparelho({ expv5_retiradas: JSON.stringify([id(X)]) }).rodar('retiradasScan.slice()'), [id(X)], 'recarregou: a retirada que o servidor ainda nao confirmou continua na lista');

/* ═══ aplicarRetiradasDoServidor ═══ */
function montar(scans, sessao, problemas, mkt) {
  const z = aparelho();
  z.rodar('scans=' + JSON.stringify(scans) + ';colSession=' + JSON.stringify(sessao || []) + ';problemaPkgs=' + JSON.stringify(problemas || []) + ';activeMkt=' + JSON.stringify(mkt === undefined ? 'ml' : mkt) + ';');
  return z;
}
const lote = { tipo: 'lote', id: 'lote_ml_9', mkt: 'ml', date: hoje, time: '09:00', qtd: 1 };
const fechado = bipe('ETQ-9', '09:00', 900, { loteId: 'lote_ml_9' });
const Y = bipe('ETQ-2', '10:05', 2000), Z = bipe('ETQ-3', '10:06', 3000);
/* o caso: o X foi retirado em outro aparelho — sai a copia e o pacote sai do lote em andamento daqui */
{ const z = montar([Z, Y, X, fechado, lote], ['ETQ-1', 'ETQ-2', 'ETQ-3'], ['ETQ-1']);
  const n = z.mundo.aplicarRetiradasDoServidor(por([id(X), id(fechado), 'L_lote_ml_9|0', 'S_NADA_' + hoje + '_00:00|1']));
  assert.deepStrictEqual([n, z.rodar('scans.map(function(s){return s.tipo===\'lote\'?\'L\':s.etiqueta;})'), z.rodar('colSession.slice()'), z.rodar('problemaPkgs.slice()')],
    [1, ['ETQ-3', 'ETQ-2', 'ETQ-9', 'L'], ['ETQ-2', 'ETQ-3'], []], 'saiu so o X: o bipe de lote fechado e o lote ficam (sao registro); os outros, intactos');
  assert.deepStrictEqual([(z.salvo('expv5_scans') || []).map((s) => s.etiqueta || 'L'), z.chamadas], [['ETQ-3', 'ETQ-2', 'ETQ-9', 'L'],
    [['salvarSessaoColeta'], ['toast', '↩ 1 pacote(s) retirado(s) do lote em outro aparelho', 'warn'], ['renderPkgList']]], 'gravou os bipes, salvou a sessao, avisou e redesenhou');
  assert.strictEqual(z.confirmArea.classList.tem, true, 'o lote ainda tem pacote: a confirmacao continua'); }
/* o ultimo pacote do lote saiu: a area de confirmar fecha */
{ const z = montar([X], ['ETQ-1']);
  assert.deepStrictEqual([z.mundo.aplicarRetiradasDoServidor(por([id(X)])), z.rodar('colSession.length'), z.confirmArea.classList.tem], [1, 0, false]); }
/* o pacote bipado DE NOVO (outro bipe de hoje, sem lote): a copia velha sai, o pacote continua no lote */
{ const X2 = bipe('ETQ-1', '10:00', 1999);   /* (o mesmo minuto: a mesma chave, outro ts) */
  const z = montar([X2, X], ['ETQ-1'], ['ETQ-1']);
  assert.deepStrictEqual([z.mundo.aplicarRetiradasDoServidor(por([id(X)])), z.rodar('scans.map(function(s){return s.ts;})'), z.rodar('colSession.slice()'), z.rodar('problemaPkgs.slice()'), z.chamadas],
    [1, [1999], ['ETQ-1'], ['ETQ-1'], []], 'o bipe novo fica e o pacote continua no lote (sem aviso: o lote nao mudou)'); }
/* bipe de OUTRO dia: a copia sai, o lote de hoje nao e mexido */
{ const velho = Object.assign({}, X, { date: '2026-01-02' });
  const z = montar([velho], ['ETQ-1']);
  assert.deepStrictEqual([z.mundo.aplicarRetiradasDoServidor(por(['S_ETQ-1_2026-01-02_10:00|1000'])), z.rodar('scans.length'), z.rodar('colSession.slice()'), z.chamadas], [1, 0, ['ETQ-1'], []]); }
/* o pacote que nao esta no lote em andamento daqui (o bipe e de outro usuario): a copia sai, sem aviso */
{ const z = montar([X, Y], ['ETQ-2']);
  assert.deepStrictEqual([z.mundo.aplicarRetiradasDoServidor(por([id(X)])), z.rodar('scans.length'), z.rodar('colSession.slice()'), z.chamadas], [1, 1, ['ETQ-2'], []]); }
/* sem card aberto (activeMkt vazio): nao redesenha a lista */
{ const z = montar([X], ['ETQ-1'], [], '');
  z.mundo.aplicarRetiradasDoServidor(por([id(X)]));
  assert.deepStrictEqual(z.chamadas.map((c) => c[0]), ['salvarSessaoColeta', 'toast']); }
/* nada a retirar (lista vazia, nada que case, o que nao e lista): 0 — e NADA e gravado nem redesenhado */
{ const z = montar([X, Y], ['ETQ-1', 'ETQ-2']);
  assert.deepStrictEqual([z.mundo.aplicarRetiradasDoServidor(por([])), z.mundo.aplicarRetiradasDoServidor(null), z.mundo.aplicarRetiradasDoServidor(por(['S_ETQ-1_' + hoje + '_10:00|999', 'S_ETQ-1_' + hoje + '_10:00'])),
    z.rodar('scans.length'), z.rodar('colSession.length'), z.salvo('expv5_scans'), z.chamadas], [0, 0, 0, 2, 2, null, []], 'outro ts nao e este bipe; a chave sem o ts nao retira nada'); }
/* temBipeAbertoHoje */
{ const z = montar([X, fechado, lote, Object.assign({}, Y, { date: '2026-01-02' })]);
  assert.deepStrictEqual(['ETQ-1', 'ETQ-9', 'ETQ-2', 'ETQ-0'].map((e) => z.mundo.temBipeAbertoHoje(e)), [true, false, false, false], 'so o bipe de hoje ainda sem lote'); }

console.log('ok — a retirada no aparelho: a identidade do bipe (chave + ts), a lista do que falta o servidor confirmar (uma vez, sem lote, ate 300, sobrevive a recarregar), e o que outro aparelho retirou sai daqui — a copia e o pacote do lote em andamento — sem tocar em lote fechado, no bipe refeito nem no que nao foi retirado');
