'use strict';
/* test/download-versao-unica.test.js — O DOWNLOAD RESOLVE A VERSÃO DO PACOTE UMA VEZ SÓ (19/12 — auditoria do Codex A219: "um
   download atrasado troca o estado mais recente e herda a hora dele").
   O caso do Codex: "Uma primeira passagem promove o pendente local a coletado sem comparar datas ou copiar colTs. Quando a
   segunda passagem compara os instantes, o estado já foi alterado. Um envio seguinte carrega a decisão antiga com o instante
   novo e ganha o desempate no servidor." O teste dele: "pacote local devolvido a pendente com colTs=55 e resposta atrasada
   com coletado em 25. O resultado local foi coletado em 55. Repetir com os retornos em ordem e datas diferentes."
   O aceite: "Resolver a versão uma única vez e copiar estado, data, hora e observação como um conjunto. Enriquecimento de
   rastreio e NF não pode desfazer a retirada."
   Aqui, o código do app DE VERDADE (public/01, 02, 03, 05, 09 e 12, no mesmo escopo), com o servidor e o Bling de mentira:
     1. o caso do Codex — pendente daqui em 55 × coletado do servidor em 25: fica pendente em 55;
     2. o mesmo, com uma BUSCA NO BLING no meio (a lista monta o pacote de novo): o instante da volta pra pendente não se
        perde, e o download atrasado não traz a coleta antiga de volta ("o enriquecimento não desfaz a retirada");
     3. em ordem — o servidor é mais novo: a versão dele entra INTEIRA (estado, hora, instante, observação);
     4. dias diferentes — o pendente de HOJE (o pedido voltou pra Verificado) não vira "coletado" pela coleta de ONTEM do
        servidor; e o servidor num dia MAIS NOVO é adotado inteiro (com o dia);
     5. sem instante nenhum (ou empate): pendente < problema < coletado, como sempre;
     6. o que não é estado continua entrando (NF, rastreio, volumes, FLEX) — sem mexer no estado;
     7. o envio seguinte leva a versão daqui como ela é (nada de decisão antiga com instante novo). */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const PUB = path.join(__dirname, '..', 'public');
const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo, text: async () => JSON.stringify(corpo) });
const vazar = async () => { for (let i = 0; i < 15; i++) await new Promise((r) => setImmediate(r)); };

function aparelho() {
  const guardado = {}, chamadas = [], els = {};
  let responder = () => resp(503, {});
  const el = () => ({ classList: { remove() {}, add() {}, contains() { return false; }, toggle() {} }, style: {}, dataset: {}, value: '', innerHTML: '', textContent: '', title: '', disabled: false, scrollIntoView() {}, focus() {},
    addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, removeAttribute() {}, setAttribute() {} });
  const mundo = {
    console: { log() {}, warn() {}, error() {} }, navigator: {}, confirm: () => true, alert() {}, history: { pushState() {}, back() {}, state: null },
    localStorage: { getItem: (k) => (Object.prototype.hasOwnProperty.call(guardado, k) ? guardado[k] : null), setItem: (k, v) => { guardado[k] = String(v); }, removeItem: (k) => { delete guardado[k]; } },
    document: { getElementById: (id) => (els[id] = els[id] || el()), createElement: el, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, body: { appendChild() {} } },
    setTimeout() { return 0; }, clearTimeout() {}, setInterval() { return 0; }, clearInterval() {}, addEventListener() {},
  };
  mundo.window = mundo;
  vm.createContext(mundo);
  for (const f of ['01-constantes.js', '02-state.js', '03-storage-helpers-som.js', '05-bling-api.js', '09-fotos-problemas-finalizar.js', '12-sync-init.js']) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), mundo, { filename: f });
  Object.assign(mundo, { toast() {}, flash() {}, showFb() {}, beepError() {}, beepSuccess() {}, renderMktGrid() {}, updateBadge() {}, renderPkgList() {}, detectNF() {}, openModal() {}, closeTopModal() {},
    canceladosNoLote: () => [], pedidoCancelado: () => false, closeColeta() {}, detectTrackingPkgs() {}, detectFlexML(l, cb) { if (cb) cb(); },
    apiFetch: (caminho, opc) => { const metodo = String((opc && opc.method) || 'GET'); chamadas.push([metodo, caminho].concat(opc && opc.body ? [JSON.parse(opc.body)] : [])); return Promise.resolve().then(() => responder(metodo, caminho)); } });
  vm.runInContext('var canceladosIds={}; function getPkgsAtivos(){ return packages.filter(function(p){ return p.date===todayStr(); }); } currentUser="ana"; sessionToken="tok";', mundo);
  const rodar = (codigo) => { const v = vm.runInContext(codigo, mundo); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  return { mundo, chamadas, rodar, responde: (f) => { responder = f; } };
}

(async () => {
  const a0 = aparelho();
  const hoje = a0.rodar('todayStr()');
  const ontem = (() => { const t = new Date(hoje + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); })();
  const P = (id, extra) => Object.assign({ id, blingId: id, numero: 'N' + id, etiqueta: 'E' + id, mkt: 'melhorenvio', status: 'pendente', date: hoje, colT: null, obs: '' }, extra || {});
  const doBling = (id) => ({ id, numero: 'N' + id, situacao: { id: 24 }, data: hoje, transporte: { volumes: [{ numeracao: 'TRK' + id }] } });
  const estado = (a, id) => a.rodar('(function(){ var p=packages.filter(function(x){return x.blingId==' + id + ';})[0]; return p ? [p.status, p.date, p.colT==null?null:p.colT, p.colTs==null?null:p.colTs, p.obs||""] : null; })()');
  /* o aparelho com os pacotes `locais`, e o servidor respondendo `doServidor` no download (e a lista do Bling, pros que pedirem) */
  const cena = (locais, doServidor, noBling) => {
    const a = aparelho();
    a.rodar('baseConfiavel=true; scans=[]; packages=' + JSON.stringify(locais) + '; true;');
    a.responde((m, c) => (c.indexOf('/sync/data') === 0 ? resp(200, { packages: doServidor, scans: [], removidos: [], retirados: [], completo: false })
      : c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: (noBling || []).map(doBling) }) : resp(200, { ok: true })));
    return a;
  };
  const baixar = async (a) => { let ok = null; a.mundo.loadFromServer((x) => { ok = x; }); await vazar(); assert.strictEqual(ok, true, 'o download de teste tem que valer'); };

  /* ═══ 1 — o caso do Codex: devolvido a pendente em 55 × a resposta atrasada, coletado em 25 ═══ */
  let a = cena([P(1, { colTs: 55, obs: 'tirado do lote em outro aparelho — não foi despachado' })], [P(1, { status: 'coletado', colT: '10:00', colTs: 25, obs: 'coleta antiga' })]);
  await baixar(a);
  assert.deepStrictEqual(estado(a, 1), ['pendente', hoje, null, 55, 'tirado do lote em outro aparelho — não foi despachado'], 'Codex A219: o pacote devolvido a pendente (55) NÃO volta a coletado pela resposta atrasada (25) — o Codex mediu "coletado em 55"');

  /* ═══ 2 — o mesmo, com uma BUSCA NO BLING no meio: o instante da volta não pode se perder ("o enriquecimento não desfaz a retirada") ═══ */
  a = cena([P(2, { colTs: 55, obs: 'voltou' })], [P(2, { status: 'coletado', colT: '10:00', colTs: 25, obs: 'coleta antiga' })], [2]);
  a.mundo.pullFromBling(); await vazar();
  assert.deepStrictEqual(estado(a, 2), ['pendente', hoje, null, 55, 'voltou'], 'a lista do Bling monta o pacote de novo SEM perder o instante da volta pra pendente (antes o colTs sumia a cada busca)');
  await baixar(a);
  assert.deepStrictEqual(estado(a, 2), ['pendente', hoje, null, 55, 'voltou'], 'e o download atrasado, depois da busca, não traz a coleta antiga de volta');
  /* o coletado de hoje também atravessa a busca com o conjunto inteiro */
  a = cena([P(3, { status: 'coletado', colT: '11:00', colTs: 70, obs: 'ok' })], [], [3]);
  a.mundo.pullFromBling(); await vazar();
  assert.deepStrictEqual(estado(a, 3), ['coletado', hoje, '11:00', 70, 'ok'], 'o coletado de hoje atravessa a busca com estado, hora, instante e observação');

  /* ═══ 3 — em ordem: o servidor é MAIS NOVO → a versão dele entra inteira ═══ */
  a = cena([P(4, { colTs: 25, obs: 'voltou cedo' })], [P(4, { status: 'coletado', colT: '10:30', colTs: 55, obs: 'coleta nova' })]);
  await baixar(a);
  assert.deepStrictEqual(estado(a, 4), ['coletado', hoje, '10:30', 55, 'coleta nova'], 'o servidor mais novo: estado, hora, INSTANTE e observação dele, juntos (antes ficava o estado dele com o instante daqui)');
  /* num pacote de OUTRO dia também (antes a comparação dos instantes só olhava os de hoje: ficava coletado em 25) */
  a = cena([P(5, { date: ontem, colTs: 25 })], [P(5, { date: ontem, status: 'problema', colT: '17:00', colTs: 55, obs: 'etiqueta rasgada' })]);
  await baixar(a);
  assert.deepStrictEqual(estado(a, 5), ['problema', ontem, '17:00', 55, 'etiqueta rasgada'], 'pacote de ontem: a versão do servidor inteira, com o instante dela');
  /* a correção mais nova de outro aparelho (problema depois de coletado) chega; a mais velha não */
  a = cena([P(6, { status: 'coletado', colT: '09:00', colTs: 30 }), P(7, { status: 'problema', colT: '09:05', colTs: 60, obs: 'sem etiqueta' })],
    [P(6, { status: 'problema', colT: '09:10', colTs: 40, obs: 'avariado' }), P(7, { status: 'coletado', colT: '09:00', colTs: 30 })]);
  await baixar(a);
  assert.deepStrictEqual([estado(a, 6), estado(a, 7)], [['problema', hoje, '09:10', 40, 'avariado'], ['problema', hoje, '09:05', 60, 'sem etiqueta']], 'vale a transição mais recente, nos dois sentidos');

  /* ═══ 4 — DIAS DIFERENTES ═══ */
  /* o pedido voltou pra Verificado: aqui é pendente de HOJE; o servidor ainda tem a coleta de ONTEM */
  a = cena([P(8)], [P(8, { date: ontem, status: 'coletado', colT: '16:00', colTs: 9000, obs: 'coleta de ontem' })]);
  await baixar(a);
  assert.deepStrictEqual(estado(a, 8), ['pendente', hoje, null, null, ''], 'o pendente de HOJE (ciclo novo) não vira "coletado" pela coleta de ONTEM do servidor — antes sumia da lista de quem ia despachar');
  /* o servidor num dia MAIS NOVO: adotado inteiro, com o dia */
  a = cena([P(9, { date: ontem, status: 'coletado', colT: '16:00', colTs: 9000, obs: 'coleta de ontem' })], [P(9, { obs: '' })]);
  await baixar(a);
  assert.deepStrictEqual(estado(a, 9), ['pendente', hoje, null, 0, ''], 'o ciclo novo do servidor (hoje, pendente) substitui a coleta de ontem daqui, inteiro');
  a = cena([P(10, { date: ontem })], [P(10, { status: 'coletado', colT: '08:00', colTs: 12000, obs: 'coletado hoje' })]);
  await baixar(a);
  assert.deepStrictEqual(estado(a, 10), ['coletado', hoje, '08:00', 12000, 'coletado hoje'], 'o pendente antigo daqui × o coletado de hoje do servidor: a versão do servidor, com o dia dela');
  /* o mesmo dia de antes, nos dois: o aparelho parado descobre a coleta que outro fez */
  a = cena([P(11, { date: ontem })], [P(11, { date: ontem, status: 'coletado', colT: '16:00', colTs: 9000, obs: '' })]);
  await baixar(a);
  assert.deepStrictEqual(estado(a, 11), ['coletado', ontem, '16:00', 9000, ''], 'o aparelho que ficou parado aprende a coleta feita em outro (mesmo dia nos dois)');

  /* ═══ 5 — sem instante nenhum, ou no empate: pendente < problema < coletado ═══ */
  a = cena([P(12), P(13, { status: 'coletado', colT: '10:00' }), P(14, { status: 'problema', colT: '10:00' }), P(15, { colTs: 40 }), P(16, { status: 'coletado', colT: '10:00', colTs: 40 })],
    [P(12, { status: 'coletado', colT: '10:00', obs: 'antigo' }), P(13), P(14, { status: 'coletado', colT: '10:05' }), P(15, { status: 'problema', colT: '10:00', colTs: 40, obs: 'x' }), P(16, { colTs: 40 })]);
  await baixar(a);
  assert.deepStrictEqual([estado(a, 12), estado(a, 13)[0], estado(a, 14), estado(a, 15), estado(a, 16)[0]],
    [['coletado', hoje, '10:00', 0, 'antigo'], 'coletado', ['coletado', hoje, '10:05', 0, ''], ['problema', hoje, '10:00', 40, 'x'], 'coletado'],
    'sem instante (registros antigos) ou no empate: o coletado/problema do servidor vale sobre o pendente daqui, e o pendente do servidor não desfaz o coletado daqui');

  /* ═══ 6 — o que NÃO é estado continua entrando, sem mexer no estado ═══ */
  a = cena([P(17, { colTs: 55, nf: '', numeracao: '' })], [P(17, { status: 'coletado', colT: '10:00', colTs: 25, nf: '123', nfChave: 'CH', numeracao: 'TRK17', numLoja: 'L17', codigosBip: ['4738410409200'], qtdVolumes: 2, volumes: ['V1', 'V2'], urgente: true })]);
  await baixar(a);
  assert.deepStrictEqual([estado(a, 17).slice(0, 4), a.rodar('(function(){var p=packages[0]; return [p.nf,p.nfChave,p.numeracao,p.numLoja,p.codigosBip,p.qtdVolumes,p.volumes,p.urgente];})()')],
    [['pendente', hoje, null, 55], ['123', 'CH', 'TRK17', 'L17', ['4738410409200'], 2, ['V1', 'V2'], true]], 'a NF, o rastreio, os volumes e o FLEX do servidor entram — e o pacote devolvido a pendente continua pendente');
  /* o pacote que só existe no servidor entra como ele é */
  a = cena([], [P(18, { status: 'coletado', colT: '10:00', colTs: 25, obs: 'o' })]);
  await baixar(a);
  assert.deepStrictEqual(estado(a, 18), ['coletado', hoje, '10:00', 25, 'o'], 'o pacote que só o servidor tem entra inteiro');

  /* ═══ 7 — o envio seguinte leva a versão DAQUI como ela é (o Codex: "carrega a decisão antiga com o instante novo") ═══ */
  a = cena([P(19, { colTs: 55, obs: 'voltou' })], [P(19, { status: 'coletado', colT: '10:00', colTs: 25, obs: 'coleta antiga' })], [19]);
  a.mundo.pullFromBling(); await vazar(); await baixar(a);
  a.chamadas.length = 0;
  a.mundo.syncToServer(false); await vazar();
  const enviado = a.chamadas.filter((c) => c[1] === '/sync/packages')[0][2].packages.filter((p) => p.blingId === 19).map((p) => [p.status, p.colTs]);
  assert.deepStrictEqual(enviado, [['pendente', 55]], 'o envio leva "pendente em 55" — nunca "coletado em 55" (a decisão antiga com o instante novo, que ganhava o desempate no servidor)');

  /* ═══ a régua, direto (a função de produção) ═══ */
  const vale = (lp, sp) => a.rodar('versaoDoServidorVale(' + JSON.stringify(lp) + ',' + JSON.stringify(sp) + ')');
  assert.deepStrictEqual([
    vale({ date: hoje, status: 'pendente', colTs: 55 }, { date: hoje, status: 'coletado', colTs: 25 }), vale({ date: hoje, status: 'pendente', colTs: 25 }, { date: hoje, status: 'coletado', colTs: 55 }),
    vale({ date: hoje, status: 'pendente' }, { date: ontem, status: 'coletado', colTs: 9e12 }), vale({ date: ontem, status: 'coletado', colTs: 9e12 }, { date: hoje, status: 'pendente' }),
    vale({ date: hoje, status: 'pendente' }, { date: hoje, status: 'problema' }), vale({ date: hoje, status: 'problema' }, { date: hoje, status: 'coletado' }), vale({ date: hoje, status: 'coletado' }, { date: hoje, status: 'coletado' }),
    vale({ status: 'pendente' }, { date: hoje, status: 'coletado' }), vale({ date: hoje, status: 'pendente', colTs: '55' }, { date: hoje, status: 'coletado', colTs: 25 }),
    /* o instante é NÚMERO mesmo quando chega como texto: '9' é antes de '10', e '55' empata com 55 (aí vale o estado) */
    vale({ date: hoje, status: 'pendente', colTs: '9' }, { date: hoje, status: 'coletado', colTs: '10' }), vale({ date: hoje, status: 'pendente', colTs: '55' }, { date: hoje, status: 'coletado', colTs: 55 }),
  ], [false, true, false, true, true, true, false, true, false, true, true], 'a régua: o dia mais novo; no mesmo dia o instante mais novo; sem instante ou no empate pendente < problema < coletado; sem o dia de um lado vale o resto');

  console.log('ok — o download resolve a versão do pacote uma vez só (Codex A219): o pendente mais recente não volta a coletado pela resposta atrasada (nem com uma busca no Bling no meio); o servidor mais novo entra inteiro (estado, dia, hora, instante, observação); o pendente de hoje não vira coletado pela coleta de ontem; sem instante vale pendente < problema < coletado; a NF e o rastreio entram sem mexer no estado; e o envio leva a versão daqui como ela é');
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
