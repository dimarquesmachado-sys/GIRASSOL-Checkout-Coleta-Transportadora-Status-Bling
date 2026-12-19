'use strict';
/* test/retirada-no-aparelho.test.js — A RETIRADA DE UM BIPE, NO APARELHO (13/12 — revisao do Codex de 13/12, item 2.2).
   O codigo do app DE VERDADE (public/02-state.js e 03-storage-helpers-som.js, carregados como o navegador carrega: no
   mesmo escopo global), com um armazenamento de mentira:
     · a identidade do bipe (scanIdOf): a chave + o ts — a mesma que o servidor usa (test/retirada-de-bipe.test.js);
     · registrarRetiradaScan: guarda a identidade ate o servidor confirmar; nunca o lote nem o bipe de lote fechado;
     · o que outro aparelho retirou, em dois passos (a ordem do loadFromServer — Codex #40): tirarBipesRetirados, ANTES de
       juntar os bipes que vieram do servidor (a copia daqui sai), e acertarLoteDepoisDaRetirada, DEPOIS (o pacote que nao
       ficou com outro bipe de hoje, sem lote, DESTE usuario sai do lote em andamento) — sem tocar em lote fechado, no
       bipe refeito nem no que nao foi retirado; o bipe novo do mesmo minuto que CHEGA do servidor segura o pacote no lote;
     · o que o aparelho manda da foto: o `photo` (base64) sai, o `photoUrl` vai (stripPhotos) — e o que o servidor guarda. */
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

/* ═══ o que outro aparelho retirou: tirarBipesRetirados (antes de juntar) + acertarLoteDepoisDaRetirada (depois) ═══ */
function montar(scans, sessao, problemas, mkt, usuario) {
  const z = aparelho();
  z.rodar('scans=' + JSON.stringify(scans) + ';colSession=' + JSON.stringify(sessao || []) + ';problemaPkgs=' + JSON.stringify(problemas || []) + ';activeMkt=' + JSON.stringify(mkt === undefined ? 'ml' : mkt) +
    ';currentUser=' + JSON.stringify(usuario === undefined ? 'bia' : usuario) + ';');
  return z;
}
/* os dois passos, na ordem do loadFromServer: entre um e outro chegam os bipes do servidor (`chegou`) → [bipes que sairam, pacotes que sairam do lote] */
const aplicar = (z, ids, chegou) => z.rodar('(function(){var f=tirarBipesRetirados(' + JSON.stringify(ids === undefined ? null : ids) + ');' + (chegou ? 'scans=scans.concat(' + JSON.stringify(chegou) + ');' : '') +
  'return [f.length, acertarLoteDepoisDaRetirada(f)];})()');
const etqs = "scans.map(function(s){return s.tipo==='lote'?'L':s.etiqueta;})";
const lote = { tipo: 'lote', id: 'lote_ml_9', mkt: 'ml', date: hoje, time: '09:00', qtd: 1 };
const fechado = bipe('ETQ-9', '09:00', 900, { loteId: 'lote_ml_9' });
const Y = bipe('ETQ-2', '10:05', 2000), Z = bipe('ETQ-3', '10:06', 3000);
/* o caso: o X foi retirado em outro aparelho — sai a copia e o pacote sai do lote em andamento daqui */
{ const z = montar([Z, Y, X, fechado, lote], ['ETQ-1', 'ETQ-2', 'ETQ-3'], ['ETQ-1']);
  assert.deepStrictEqual([aplicar(z, [id(X), id(fechado), 'L_lote_ml_9|0', 'S_NADA_' + hoje + '_00:00|1']), z.rodar(etqs), z.rodar('colSession.slice()'), z.rodar('problemaPkgs.slice()')],
    [[1, 1], ['ETQ-3', 'ETQ-2', 'ETQ-9', 'L'], ['ETQ-2', 'ETQ-3'], []], 'saiu so o X: o bipe de lote fechado e o lote ficam (sao registro); os outros, intactos');
  assert.deepStrictEqual([(z.salvo('expv5_scans') || []).map((s) => s.etiqueta || 'L'), z.chamadas], [['ETQ-3', 'ETQ-2', 'ETQ-9', 'L'],
    [['salvarSessaoColeta'], ['toast', '↩ 1 pacote(s) retirado(s) do lote em outro aparelho', 'warn'], ['renderPkgList']]], 'gravou os bipes, salvou a sessao, avisou e redesenhou');
  assert.strictEqual(z.confirmArea.classList.tem, true, 'o lote ainda tem pacote: a confirmacao continua'); }
/* o ultimo pacote do lote saiu: a area de confirmar fecha */
{ const z = montar([X], ['ETQ-1']);
  assert.deepStrictEqual([aplicar(z, [id(X)]), z.rodar('colSession.length'), z.confirmArea.classList.tem], [[1, 1], 0, false]); }
/* o pacote bipado DE NOVO neste aparelho (outro bipe de hoje, sem lote, deste usuario): a copia velha sai, o pacote continua no lote */
{ const X2 = bipe('ETQ-1', '10:00', 1999);   /* (o mesmo minuto: a mesma chave, outro ts) */
  const z = montar([X2, X], ['ETQ-1'], ['ETQ-1']);
  assert.deepStrictEqual([aplicar(z, [id(X)]), z.rodar('scans.map(function(s){return s.ts;})'), z.rodar('colSession.slice()'), z.rodar('problemaPkgs.slice()'), z.chamadas],
    [[1, 0], [1999], ['ETQ-1'], ['ETQ-1'], []], 'o bipe novo fica e o pacote continua no lote (sem aviso: o lote nao mudou)'); }
/* (Codex #40) o bipe novo do MESMO minuto que CHEGA do servidor junto com a retirada do antigo (o outro celular do mesmo usuario
   retirou e bipou de novo): a copia velha sai ANTES de juntar — o bipe novo entra e o pacote continua no lote em andamento */
{ const X2 = bipe('ETQ-1', '10:00', 1999);
  const z = montar([X], ['ETQ-1'], ['ETQ-1']);
  assert.deepStrictEqual([aplicar(z, [id(X)], [X2]), z.rodar('scans.map(function(s){return s.ts;})'), z.rodar('colSession.slice()'), z.rodar('problemaPkgs.slice()'), z.chamadas.map((c) => c[0])],
    [[1, 0], [1999], ['ETQ-1'], ['ETQ-1'], []], 'chegou o bipe novo do mesmo usuario: o pacote fica no lote, sem aviso');
  /* a copia velha ja saiu no 1o passo: quem junta os bipes do servidor (por chave) nao tem mais a chave ocupada */
  const w = montar([X], ['ETQ-1']);
  assert.deepStrictEqual([w.rodar('tirarBipesRetirados(' + JSON.stringify([id(X)]) + ').length'), w.rodar('scans.length'), (w.salvo('expv5_scans') || []).length, w.rodar('colSession.slice()')], [1, 0, 0, ['ETQ-1']],
    'o 1o passo so tira (e grava) a copia: o lote so e acertado depois de juntar'); }
/* (Codex #40) chegou a versao ja FECHADA EM LOTE (em outro aparelho): nao e bipe aberto — o pacote sai do lote em andamento daqui, com o aviso */
{ const z = montar([X], ['ETQ-1'], ['ETQ-1']);
  assert.deepStrictEqual([aplicar(z, [id(X)], [Object.assign({}, X, { loteId: 'lote_ml_7' })]), z.rodar('scans.map(function(s){return s.loteId||null;})'), z.rodar('colSession.slice()'), z.rodar('problemaPkgs.slice()'), z.chamadas.map((c) => c[0])],
    [[1, 1], ['lote_ml_7'], [], [], ['salvarSessaoColeta', 'toast', 'renderPkgList']], 'fechado em lote em outro aparelho: sai do lote daqui');
  const z2 = montar([X], ['ETQ-1']);
  assert.deepStrictEqual([aplicar(z2, [id(X)], [bipe('ETQ-1', '10:09', 4000, { loteId: 'lote_ml_7' })]), z2.rodar('colSession.slice()')], [[1, 1], []], 'e o bipe de outro minuto ja fechado em lote, tambem'); }
/* chegou o bipe novo de OUTRO usuario: nao e deste lote em andamento (a coleta restaurada so conta os bipes do proprio usuario) — sai */
{ const z = montar([X], ['ETQ-1']);
  assert.deepStrictEqual([aplicar(z, [id(X)], [bipe('ETQ-1', '10:00', 1999, { user: 'ana' })]), z.rodar('colSession.slice()'), z.chamadas.map((c) => c[0])], [[1, 1], [], ['salvarSessaoColeta', 'toast', 'renderPkgList']]); }
/* bipe de OUTRO dia: a copia sai, o lote de hoje nao e mexido */
{ const velho = Object.assign({}, X, { date: '2026-01-02' });
  const z = montar([velho], ['ETQ-1']);
  assert.deepStrictEqual([aplicar(z, ['S_ETQ-1_2026-01-02_10:00|1000']), z.rodar('scans.length'), z.rodar('colSession.slice()'), z.chamadas], [[1, 0], 0, ['ETQ-1'], []]); }
/* o pacote que nao esta no lote em andamento daqui (a copia do bipe de outra pessoa): a copia sai (e e gravada), sem aviso */
{ const z = montar([X, Y], ['ETQ-2']);
  assert.deepStrictEqual([aplicar(z, [id(X)]), z.rodar('scans.length'), (z.salvo('expv5_scans') || []).length, z.rodar('colSession.slice()'), z.chamadas], [[1, 0], 1, 1, ['ETQ-2'], []]); }
/* sem card aberto (activeMkt vazio): nao redesenha a lista */
{ const z = montar([X], ['ETQ-1'], [], '');
  aplicar(z, [id(X)]);
  assert.deepStrictEqual(z.chamadas.map((c) => c[0]), ['salvarSessaoColeta', 'toast']); }
/* nada a retirar (lista vazia, nada que case, o que nao e lista): nada — e NADA e gravado nem redesenhado */
{ const z = montar([X, Y], ['ETQ-1', 'ETQ-2']);
  assert.deepStrictEqual([aplicar(z, []), aplicar(z, null), aplicar(z, ['S_ETQ-1_' + hoje + '_10:00|999', 'S_ETQ-1_' + hoje + '_10:00']), z.rodar('acertarLoteDepoisDaRetirada(null)'),
    z.rodar('scans.length'), z.rodar('colSession.length'), z.salvo('expv5_scans'), z.chamadas], [[0, 0], [0, 0], [0, 0], 0, 2, 2, null, []], 'outro ts nao e este bipe; a chave sem o ts nao retira nada'); }
/* temBipeAbertoHoje: o bipe de hoje, sem lote, DESTE usuario (ou sem usuario) — o criterio da coleta restaurada */
{ const semUsuario = bipe('ETQ-5', '10:10', 5000); delete semUsuario.user;
  const z = montar([X, fechado, lote, Object.assign({}, Y, { date: '2026-01-02' }), bipe('ETQ-4', '10:08', 4000, { user: 'ana' }), semUsuario]);
  assert.deepStrictEqual(['ETQ-1', 'ETQ-9', 'ETQ-2', 'ETQ-0', 'ETQ-4', 'ETQ-5'].map((e) => z.mundo.temBipeAbertoHoje(e)), [true, false, false, false, false, true],
    'so o bipe de hoje ainda sem lote, do proprio usuario (o de outra pessoa nao; o sem usuario, sim)'); }

/* ═══ o que o aparelho manda da foto (Codex #40: o servidor le o `photoUrl`, nao o `photo`) ═══ */
{ const z = aparelho();
  assert.deepStrictEqual(z.rodar('stripPhotos(' + JSON.stringify([bipe('ETQ-1', '10:00', 1000, { photo: 'data:image/jpeg;base64,AAAA', photoUrl: 'https://exemplo.supabase.co/etq-1.jpg' })]) + ')'),
    [bipe('ETQ-1', '10:00', 1000, { photoUrl: 'https://exemplo.supabase.co/etq-1.jpg' })], 'o base64 fica no aparelho; o endereco da foto vai no bipe'); }

/* ═══ 19/12 (auditoria do Codex A203): a REMOÇÃO de sempre (fechar ou trocar o card, coleta parada) é anotada pela IDENTIDADE do
   bipe (chave + ts), não mais só pela chave do minuto — em duas listas: o que falta o servidor confirmar (remocoesPend) e o que
   foi removido aqui (removedScanIds, pra cópia DESSE bipe não voltar pelo download). Nenhuma chave nova entra na lista antiga ═══ */
{ const z = aparelho({ expv5_removed_keys: JSON.stringify(['S_VELHA_' + hoje + '_09:00']) });
  const R1 = bipe('ETQ-9', '12:00', 9000), R2 = bipe('ETQ-9', '12:00', 9050);
  z.mundo.registrarRemocaoScan(R1); z.mundo.registrarRemocaoScan(R1);
  z.mundo.registrarRemocaoScan({ tipo: 'lote', id: 'lote_ml_1', date: hoje, time: '12:00' }); z.mundo.registrarRemocaoScan(null);
  assert.deepStrictEqual([z.rodar('remocoesPend.slice()'), z.rodar('removedScanIds.slice()'), z.salvo('expv5_remocoes_pend'), z.salvo('expv5_removed_ids')], [[id(R1)], [id(R1)], [id(R1)], [id(R1)]],
    'a remoção guarda a identidade do bipe, uma vez, nas duas listas (e no aparelho: sobrevive a recarregar); o lote não entra');
  assert.deepStrictEqual([z.rodar('removedScanKeys.slice()'), z.salvo('expv5_removed_keys')], [['S_VELHA_' + hoje + '_09:00'], ['S_VELHA_' + hoje + '_09:00']], 'a lista antiga (por chave) não ganha chave nova: só leva o que já estava guardado');
  assert.deepStrictEqual([z.rodar('removedScanIds.indexOf(scanIdOf(' + JSON.stringify(R1) + '))!==-1'), z.rodar('removedScanIds.indexOf(scanIdOf(' + JSON.stringify(R2) + '))!==-1')], [true, false],
    'o bipe NOVO do mesmo pacote e minuto (outro ts) não está entre os removidos: ele entra pelo download');
  for (let i = 0; i < 305; i++) z.mundo.registrarRemocaoScan(bipe('R' + i, '13:00', 7000 + i));
  assert.deepStrictEqual([z.rodar('remocoesPend.length'), z.rodar('removedScanIds.length'), z.rodar('remocoesPend[299]')], [300, 300, id(bipe('R304', '13:00', 7304))], 'o teto de 300: ficam as mais novas');
  assert.deepStrictEqual(aparelho({ expv5_remocoes_pend: JSON.stringify([id(R1)]), expv5_removed_ids: JSON.stringify([id(R1)]) }).rodar('[remocoesPend.slice(), removedScanIds.slice()]'), [[id(R1)], [id(R1)]], 'recarregou: continua na lista'); }

console.log('ok — a retirada no aparelho: a identidade do bipe (chave + ts), a lista do que falta o servidor confirmar (uma vez, sem lote, ate 300, sobrevive a recarregar), e o que outro aparelho retirou sai daqui em dois passos — a copia antes de juntar os bipes do servidor, o pacote do lote em andamento depois — sem tocar em lote fechado, no bipe refeito (daqui ou que chegou) nem no que nao foi retirado');
