'use strict';
/* test/busca-do-cartao.test.js — A BUSCA DO CARTÃO SÓ ACEITA O QUE ESTÁ EM VERIFICADO, E ATUALIZA A TELA (19/12 — auditoria do
   Codex A226: "a busca por cartão aceita pedido fora de Verificado e para antes de atualizar a tela").
   O caso do Codex: "A consulta do cartão confia nos filtros externos de loja e situação. Grava como pendente o pedido recebido
   e, havendo novidade, usa `data.data` embora a resposta local se chame `d`. O erro é silenciado antes do envio confirmado, da
   renderização e da busca de detalhe." O teste dele: "Simulei retorno com uma venda em situação 12. Ela ficou pendente
   localmente com situação 12. A instrumentação só registrou a mensagem inicial, sem envio confirmado. Repetir com uma venda
   válida nova e conferir que aparece de imediato."
   O aceite: "Usar a mesma validação da lista geral com verificação adicional de loja, montar IDs da resposta efetiva e exibir
   erro caso a atualização falhe. Cobrir também a primeira página cheia, pois a busca por cartão só pede uma."
   Aqui, o código do app DE VERDADE (public/01, 02, 03 e 05, no mesmo escopo), com o servidor de mentira:
     1. a venda em situação 12 (cancelada) na resposta NÃO vira pacote; a de outra loja, a sem situação e a antiga também não;
     2. a venda válida nova aparece NA HORA: entra na lista, o envio ao servidor sai (confirmado, com os IDs da resposta
        validada), a tela é redesenhada e o rastreio é buscado;
     3. a 1ª página CHEIA (100): os novos entram, mas o envio não vai como lista confirmada, e o aviso diz que pode haver mais;
     4. erro do servidor, e erro no meio da atualização: aparecem (antes saíam calados);
     5. o que já existia segue igual: o pacote existente só ganha os campos que faltavam (o estado não muda).
   E a revisão do Codex no PR #62 ("não confirme remoções globais com a lista de um único cartão" — a chamada "agora
   alcançável" mandava `confirmado: true` com a fila GLOBAL de remoções e os IDs de UMA loja: o pedido de outra loja que
   tinha voltado a Verificado era excluído, com resposta 200):
     6. no app (com o envio DE VERDADE, 12 › syncToServer): a busca do cartão — e o "adicionar" de UM pedido — manda a lista
        como PARCIAL, sem a fila de remoções (que fica guardada); a busca geral completa é quem a leva;
     7. no server.js de verdade: o envio do Codex (`removidos` + IDs de uma loja) com a marca de parcial não exclui nada; a
        confirmação vale só pros pedidos que a lista trouxe (a lápide deles sai; a troca de ciclo e o FLEX dos outros não
        mudam); sem a marca (a busca geral) é como sempre foi. */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const T = require('./_servidor.js');
const PUB = path.join(__dirname, '..', 'public');
const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo });
const vazar = async () => { for (let i = 0; i < 15; i++) await new Promise((r) => setImmediate(r)); };

function aparelho() {
  const guardado = {}, chamadas = [], relogio = [], avisos = [], sincs = [], telas = [], rastreios = [], els = {};
  let responder = () => resp(200, { data: [] });
  const el = () => ({ classList: { remove() {}, add() {}, contains() { return false; } }, style: {}, value: '', innerHTML: '', textContent: '', disabled: false, scrollIntoView() {} });
  const mundo = {
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: (k) => (Object.prototype.hasOwnProperty.call(guardado, k) ? guardado[k] : null), setItem: (k, v) => { guardado[k] = String(v); }, removeItem: (k) => { delete guardado[k]; } },
    document: { getElementById: (id) => (els[id] = els[id] || el()) },
    setTimeout: (fn, ms) => { relogio.push({ fn, ms: ms || 0 }); return relogio.length; }, clearTimeout() {},
    toast: (m, t) => avisos.push([m, t]), flash: (m, t) => avisos.push([m, t]),
    renderMktGrid: () => telas.push('grade'), renderPkgList: () => telas.push('lista'), updateBadge() {}, detectNF() {},
    apiFetch: (caminho) => { chamadas.push(caminho); return Promise.resolve().then(() => responder(caminho)); },
  };
  mundo.window = mundo;
  vm.createContext(mundo);
  for (const f of ['01-constantes.js', '02-state.js', '03-storage-helpers-som.js', '05-bling-api.js']) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), mundo, { filename: f });
  /* (depois de carregar o 05: o envio ao servidor e a busca do rastreio são os de mentira, pra ver o que a busca do cartão pede) */
  vm.runInContext('var pkgsRemovidos=[], canceladosIds={}, ultimosIdsBling=["velho"];', mundo);
  mundo.syncToServer = (confirmado) => sincs.push({ confirmado, ids: JSON.parse(JSON.stringify(vm.runInContext('ultimosIdsBling', mundo))) });
  mundo.detectTrackingPkgs = (lista) => rastreios.push(Array.from(lista, (p) => p.blingId));   /* (Array.from: a lista é do outro contexto) */
  const rodar = (codigo) => { const v = vm.runInContext(codigo, mundo); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  return { mundo, chamadas, relogio, avisos, sincs, telas, rastreios, rodar, responde: (f) => { responder = f; },
    correrRelogio: () => { while (relogio.length) relogio.shift().fn(); } };
}

/* o mesmo app, agora com o envio ao servidor DE VERDADE (09 e 12 carregados): `chamadas` guarda o corpo de cada POST */
function aparelhoComEnvio() {
  const guardado = {}, chamadas = [], els = {};
  let responder = () => resp(200, { ok: true });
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
  Object.assign(mundo, { toast() {}, flash() {}, showFb() {}, beepError() {}, beepSuccess() {}, renderMktGrid() {}, updateBadge() {}, renderPkgList() {}, detectNF() {}, openModal() {}, closeTopModal() {}, fecharModal() {},
    canceladosNoLote: () => [], pedidoCancelado: () => false, closeColeta() {}, detectTrackingPkgs() {}, detectFlexML(l, cb) { if (cb) cb(); },
    apiFetch: (caminho, opc) => { const metodo = String((opc && opc.method) || 'GET'); chamadas.push([metodo, caminho].concat(opc && opc.body ? [JSON.parse(opc.body)] : [])); return Promise.resolve().then(() => responder(metodo, caminho)); } });
  vm.runInContext('var canceladosIds={}; function getPkgsAtivos(){ return packages.filter(function(p){ return p.date===todayStr(); }); } currentUser="ana"; sessionToken="tok"; baseConfiavel=true; scans=[];', mundo);
  const rodar = (codigo) => { const v = vm.runInContext(codigo, mundo); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  /* os envios de pacotes: [confirmado, parcial, removidos, idsBling] */
  const envios = () => chamadas.filter((c) => c[0] === 'POST' && c[1] === '/sync/packages').map((c) => [c[2].confirmado, c[2].parcial, c[2].removidos.map(String), c[2].idsBling.map(String)]);
  return { mundo, chamadas, rodar, envios, responde: (f) => { responder = f; } };
}

(async () => {
  const a0 = aparelho();
  const hoje = a0.rodar('todayStr()');
  const LOJA_ML = a0.rodar('MKT_TO_LOJA.ml'), LOJA_SHOPEE = a0.rodar('MKT_TO_LOJA.shopee');
  const venda = (id, extra) => Object.assign({ id, numero: 'N' + id, situacao: { id: 24 }, loja: { id: Number(LOJA_ML) }, data: hoje, contato: { nome: 'Cliente' } }, extra || {});
  const lista = (a) => a.rodar('packages.map(function(p){ return p.blingId+":"+p.status+":"+p.blingStatus+":"+p.mkt; }).sort()');
  const buscar = async (a, resposta) => { a.responde(typeof resposta === 'function' ? resposta : () => resp(200, { data: resposta })); a.mundo.pullFromBlingMkt('ml'); await vazar(); };

  /* ═══ 1 — o caso do Codex: uma venda em situação 12 na resposta ═══ */
  let a = aparelho();
  await buscar(a, [venda(901, { situacao: { id: 12 } })]);
  assert.ok(a.chamadas[0].indexOf('/bling/pedidos/vendas?idSituacao=24&idLoja=' + LOJA_ML) === 0, '(a busca do cartão pede os Verificados da loja dele)');
  assert.deepStrictEqual([lista(a), a.sincs, a.telas], [[], [], []], 'Codex A226: a venda CANCELADA (12) que veio na resposta NÃO vira pacote pendente (o Codex mediu: "ficou pendente localmente com situação 12")');
  /* de outra loja, sem a situação, sem a loja e de mais de 30 dias: também não */
  const velha = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
  await buscar(a, [venda(902, { loja: { id: Number(LOJA_SHOPEE) } }), venda(903, { situacao: null }), venda(904, { loja: null }), venda(905, { data: velha }), venda(906, { situacao: { id: 743515 } }), null, { numero: 'sem id', situacao: { id: 24 }, loja: { id: Number(LOJA_ML) } }]);
  assert.deepStrictEqual([lista(a), a.sincs.length], [[], 0], 'pedido de outra loja, sem situação, sem loja, antigo, já despachado ou sem id: nenhum entra');

  /* ═══ 2 — a venda válida NOVA aparece na hora ═══ */
  a = aparelho();
  await buscar(a, [venda(911), venda(912, { situacao: { id: 12 } }), venda(913, { loja: { id: Number(LOJA_SHOPEE) } }), venda(914, { loja: { id: LOJA_ML } })]);
  assert.deepStrictEqual(lista(a), ['911:pendente:24:ml', '914:pendente:24:ml'], 'só as vendas em Verificado e da loja do cartão entram (a loja vale como número ou texto)');
  assert.deepStrictEqual(a.sincs, [{ confirmado: true, ids: ['911', '914'] }], 'Codex A226: o envio ao servidor SAI (antes o erro do `data.data` parava aqui), confirmado, com os IDs da resposta VALIDADA — sem a cancelada nem a de outra loja');
  assert.deepStrictEqual(a.telas, ['grade', 'lista'], 'a tela é redesenhada na hora (o Codex: "conferir que aparece de imediato")');
  assert.ok(a.avisos.some((x) => /2 pedido\(s\) novo\(s\) em /.test(x[0]) && x[1] === 'ok'), 'o aviso dos pedidos novos: ' + JSON.stringify(a.avisos));
  assert.ok(!a.avisos.some((x) => x[1] === 'err'), 'sem erro: ' + JSON.stringify(a.avisos));
  a.correrRelogio(); await vazar();
  assert.deepStrictEqual(a.rastreios.map((l) => l.slice().sort()), [[911, 914]], 'e a busca do rastreio/número da loja dos novos é pedida');

  /* ═══ 3 — a 1ª página CHEIA: entra o que veio, mas não vai como lista confirmada ═══ */
  a = aparelho();
  await buscar(a, Array.from({ length: 100 }, (_, i) => venda(2000 + i)));
  assert.deepStrictEqual([a.rodar('packages.length'), a.sincs.length, a.sincs[0].confirmado, a.sincs[0].ids.length], [100, 1, false, 100], 'página cheia (100): os pedidos entram, mas o envio NÃO vai como lista confirmada pelo Bling (pode haver mais do que a página trouxe)');
  assert.ok(a.avisos.some((x) => /Pode haver mais/.test(x[0]) && x[1] === 'warn'), 'e o aviso diz que pode haver mais: ' + JSON.stringify(a.avisos.slice(-1)));
  /* 99 válidas + 1 cancelada = a página veio cheia do mesmo jeito */
  a = aparelho();
  await buscar(a, Array.from({ length: 99 }, (_, i) => venda(3000 + i)).concat([venda(3999, { situacao: { id: 12 } })]));
  assert.deepStrictEqual([a.rodar('packages.length'), a.sincs[0].confirmado], [99, false], 'a página cheia conta pelo que o Bling mandou, não pelo que passou na validação');
  /* 99 no total: não é página cheia */
  a = aparelho();
  await buscar(a, Array.from({ length: 99 }, (_, i) => venda(4000 + i)));
  assert.deepStrictEqual([a.sincs[0].confirmado, a.avisos.some((x) => /Pode haver mais/.test(x[0]))], [true, false], '99 pedidos: lista inteira, confirmada, sem o aviso');

  /* ═══ 4 — os erros aparecem ═══ */
  a = aparelho();
  await buscar(a, () => resp(503, {}));
  assert.deepStrictEqual([lista(a), a.avisos.filter((x) => x[1] === 'err').length, /erro 503/.test(a.avisos[a.avisos.length - 1][0])], [[], 1, true], 'o erro do servidor é DITO (antes: só o "Verificando…" e mais nada): ' + JSON.stringify(a.avisos));
  a = aparelho();
  await buscar(a, () => { throw new Error('sem rede'); });
  assert.ok(a.avisos.some((x) => /Não consegui atualizar/.test(x[0]) && x[1] === 'err'), 'sem rede: o erro é dito');
  a = aparelho();
  a.mundo.renderPkgList = () => { throw new Error('a tela quebrou'); };
  await buscar(a, [venda(921)]);
  assert.ok(a.avisos.some((x) => /Não consegui atualizar/.test(x[0]) && x[1] === 'err'), 'erro no meio da atualização: é dito (antes era engolido)');
  assert.deepStrictEqual(a.sincs.length, 1, '(e o envio ao servidor já tinha saído)');

  /* ═══ 5 — o que já existia: só ganha os campos que faltavam ═══ */
  a = aparelho();
  a.rodar('packages=' + JSON.stringify([{ id: 931, blingId: 931, numero: 'N931', etiqueta: 'N931', mkt: 'ml', status: 'coletado', colT: '10:00', colTs: 77, date: hoje, nf: '', nfChave: '', numLoja: '', numeracao: '', obs: 'ok' }]) + '; true;');
  await buscar(a, [venda(931, { notaFiscal: { numero: '555', chave: '35 26' }, numeroPedidoLoja: 'MLB1', transporte: { volumes: [{ numeracao: 'trk 931' }] } })]);
  assert.deepStrictEqual(a.rodar('(function(){ var p=packages[0]; return [packages.length,p.status,p.colT,p.colTs,p.obs,p.nf,p.nfChave,p.numLoja,p.numeracao]; })()'), [1, 'coletado', '10:00', 77, 'ok', '555', '3526', 'MLB1', 'TRK931'],
    'o pacote que já existia ganha NF, chave, número da loja e rastreio — e o estado dele não muda');
  assert.deepStrictEqual([a.sincs, a.avisos.some((x) => /atualizado/.test(x[0]) && x[1] === 'ok')], [[], true], 'sem pedido novo: sem envio, e o aviso de "atualizado"');
  /* resposta vazia: nada muda, sem erro */
  a = aparelho();
  await buscar(a, []);
  assert.deepStrictEqual([lista(a), a.sincs, a.avisos.filter((x) => x[1] === 'err')], [[], [], []], 'resposta vazia: nada');

  /* ═══ 6 — Codex #62: A CONFIRMAÇÃO É DO TAMANHO DA LISTA (no app, com o envio de verdade) ═══ */
  const P = (id, extra) => Object.assign({ id, blingId: id, numero: 'N' + id, etiqueta: 'N' + id, mkt: 'shopee', status: 'pendente', date: hoje, colT: null, obs: '' }, extra || {});
  const blingResponde = (e, doCartao, daGeral) => e.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24&idLoja=') === 0 ? resp(200, { data: doCartao })
    : c.indexOf('/bling/pedidos/vendas?idSituacao=24&dataEmissaoInicial=') === 0 ? resp(200, { data: daGeral || [] }) : resp(200, { ok: true })));
  /* a fila de remoções tem o 7777: uma busca geral anterior viu que ele saiu de Verificado, e o envio dela falhou (sem rede) */
  let e = aparelhoComEnvio();
  e.rodar('packages=' + JSON.stringify([P(5000)]) + '; pkgsRemovidos=["7777"]; true;');
  blingResponde(e, [venda(911)]);
  e.mundo.pullFromBlingMkt('ml'); await vazar();
  assert.deepStrictEqual(e.envios(), [[true, true, [], ['911']]], 'Codex #62: a busca do cartão manda a lista como PARCIAL e SEM a fila global de remoções (antes: confirmado, com o 7777 em `removidos` e os IDs só da loja do cartão)');
  assert.deepStrictEqual(e.rodar('pkgsRemovidos'), ['7777'], 'e a remoção pendente continua guardada no aparelho (o 200 do servidor não a tira da fila: ela não foi)');
  /* a busca GERAL completa é quem leva a fila — e aí o servidor confere com a lista inteira */
  blingResponde(e, [], [venda(911), venda(5000, { loja: { id: Number(LOJA_SHOPEE) } })]);
  e.mundo.pullFromBling(); await vazar();
  assert.deepStrictEqual(e.envios().slice(1), [[true, false, ['7777'], ['911', '5000']]], 'a busca geral completa leva a fila (não é parcial), com os IDs da lista inteira');
  assert.deepStrictEqual(e.rodar('pkgsRemovidos'), [], 'e aí, com o 200, a fila esvazia');
  /* a página CHEIA do cartão: nem confirmada, nem parcial, nem remoção */
  e = aparelhoComEnvio();
  e.rodar('pkgsRemovidos=["7777"]; true;');
  blingResponde(e, Array.from({ length: 100 }, (_, i) => venda(2000 + i)));
  e.mundo.pullFromBlingMkt('ml'); await vazar();
  assert.deepStrictEqual([e.envios().map((x) => x.slice(0, 3)), e.rodar('pkgsRemovidos')], [[[false, false, []]], ['7777']], 'página cheia do cartão: sem confirmação (e por isso sem a marca de parcial) e sem remoção');
  /* o "adicionar" de UM pedido achado na busca por número: a mesma regra (a confirmação é daquele pedido) */
  e = aparelhoComEnvio();
  e.rodar('packages=' + JSON.stringify([P(5000)]) + '; pkgsRemovidos=["7777"]; true;');
  e.mundo._ultimoPedidoBling = venda(931);
  e.mundo.adicionarPedidoBling(931); await vazar();
  assert.deepStrictEqual([e.envios(), e.rodar('pkgsRemovidos')], [[[true, true, [], ['931']]], ['7777']], 'adicionar UM pedido: confirmado só pra ele (parcial), sem a fila global de remoções');
  /* o envio comum (o de 30 s, o do bipe) segue sem confirmação, sem a marca e sem remoção */
  e = aparelhoComEnvio();
  e.rodar('packages=' + JSON.stringify([P(5000)]) + '; pkgsRemovidos=["7777"]; true;');
  e.mundo.syncToServer(); await vazar();
  assert.deepStrictEqual([e.envios().map((x) => x.slice(0, 3)), e.rodar('pkgsRemovidos')], [[[false, false, []]], ['7777']], 'o envio comum: nada confirmado, nada removido');

  /* ═══ 7 — Codex #62, no server.js DE VERDADE: a lista parcial confirma só o que ela trouxe ═══ */
  const pasta = T.pastaNova();
  let s = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    s = await T.subir(pasta);
    const A = await s.entrar('ana'), B = await s.entrar('bia');
    const ontem = (() => { const t = new Date(hoje + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); })();
    const pacote = (id, extra) => Object.assign({ blingId: id, numero: String(id), etiqueta: 'E' + id, mkt: 'ml', status: 'pendente', date: hoje }, extra || {});
    const pac = (t, pacotes, extra) => s.pedir('POST', '/sync/packages', Object.assign({ packages: pacotes }, extra || {}), t);
    const noServidor = async () => { const j = (await s.pedir('GET', '/sync/data', undefined, B)).j; const o = {}; j.packages.forEach((p) => { o[p.blingId] = [p.date === hoje ? 'hoje' : p.date === ontem ? 'ontem' : p.date, p.urgente === true]; }); return o; };
    /* o servidor tem: 8101 e 8102 (pendentes de hoje, o 8102 de outra loja), 8103 (de ontem) e 8104 (FLEX) */
    let r = await pac(A, [pacote(8101), pacote(8102, { mkt: 'shopee' }), pacote(8103, { date: ontem }), pacote(8104, { urgente: true })], { confirmado: true, idsBling: [8101, 8102, 8103, 8104] });
    assert.deepStrictEqual([r.st, await noServidor()], [200, { 8101: ['hoje', false], 8102: ['hoje', false], 8103: ['ontem', false], 8104: ['hoje', true] }], '(o servidor com os quatro pacotes)');

    /* O ENVIO DO CODEX: a busca do cartão ML (IDs só da loja dela) com a remoção pendente do 8102, da outra loja */
    r = await pac(A, [pacote(8101), pacote(8105)], { confirmado: true, parcial: true, idsBling: [8101, 8105], removidos: [8102] });
    assert.deepStrictEqual([r.st, r.j.ok, r.j.removidos, Object.keys(await noServidor()).sort()], [200, true, 0, ['8101', '8102', '8103', '8104', '8105']],
      'Codex #62: com a lista PARCIAL, o pedido da outra loja (8102) NÃO é excluído (o Codex mediu: "o pedido pendente da outra loja foi excluído com resposta 200"); o novo do cartão entra');
    /* e a carga que não é da lista entra como num envio comum: nada de troca de ciclo nem de rebaixar o FLEX */
    r = await pac(A, [pacote(8101), pacote(8103), pacote(8104, { urgente: false })], { confirmado: true, parcial: true, idsBling: [8101] });
    assert.deepStrictEqual([(await noServidor())[8103], (await noServidor())[8104]], [['ontem', false], ['hoje', true]], 'lista parcial: o pacote que ela NÃO trouxe não troca de ciclo (8103 segue de ontem) nem perde o FLEX (8104)');
    /* o que a lista TROUXE é confirmado pelo Bling: troca de ciclo, FLEX, e a lápide sai */
    r = await pac(A, [pacote(8103), pacote(8104, { urgente: false })], { confirmado: true, parcial: true, idsBling: [8103, 8104] });
    assert.deepStrictEqual([(await noServidor())[8103], (await noServidor())[8104]], [['hoje', false], ['hoje', false]], 'lista parcial: o pacote que ela TROUXE é confirmado (o ciclo novo e o FLEX valem)');

    /* SEM a marca (a busca geral completa): como sempre foi — a remoção vale, e a confirmação é da carga */
    r = await pac(A, [pacote(8101)], { confirmado: true, idsBling: [8101, 8103, 8104, 8105], removidos: [8102] });
    assert.deepStrictEqual([r.j.removidos, Object.keys(await noServidor()).sort()], [1, ['8101', '8103', '8104', '8105']], 'a busca geral (sem a marca): a remoção do 8102 é aplicada, como sempre');
    /* a lápide do 8102: a lista parcial que NÃO o trouxe não o ressuscita; a que o trouxe, sim */
    r = await pac(A, [pacote(8102, { mkt: 'shopee' })], { confirmado: true, parcial: true, idsBling: [8101] });
    assert.strictEqual((await noServidor())[8102], undefined, 'lista parcial sem o 8102: a lápide dele segura (não ressuscita)');
    r = await pac(A, [pacote(8102, { mkt: 'shopee' })], { confirmado: true, parcial: true, idsBling: [8102] });
    assert.deepStrictEqual((await noServidor())[8102], ['hoje', false], 'lista parcial COM o 8102 (o Bling o devolveu): volta');
    /* a busca geral confirma a CARGA (não só os IDs): o pacote de ontem que ela manda com o dia de hoje troca de ciclo, como sempre */
    r = await pac(A, [pacote(8106, { date: ontem }), pacote(8107, { date: ontem })], { confirmado: true, idsBling: [8106, 8107] });
    r = await pac(A, [pacote(8106)], { confirmado: true, idsBling: [8101] });
    assert.deepStrictEqual((await noServidor())[8106], ['hoje', false], 'a busca geral (sem a marca): a confirmação é da carga inteira, como sempre foi (o 8106 troca de ciclo mesmo fora dos IDs)');
    /* `parcial` sem `confirmado` não confirma nada — nem o que está nos IDs; e a marca tem que ser `true` de verdade */
    r = await pac(A, [pacote(8107)], { parcial: true, idsBling: [8107] });
    assert.deepStrictEqual((await noServidor())[8107], ['ontem', false], 'parcial SEM confirmado: nem o pedido dos IDs é confirmado (o 8107 segue de ontem)');
    r = await pac(A, [pacote(8101)], { parcial: true, idsBling: [8101], removidos: [8105] });
    assert.ok((await noServidor())[8105], 'parcial sem confirmado: nenhuma remoção');
    r = await pac(A, [pacote(8101)], { confirmado: true, parcial: 'nao', idsBling: [8101, 8102, 8103, 8104], removidos: [8105] });
    assert.strictEqual((await noServidor())[8105], undefined, 'só `parcial: true` é lista parcial (outro valor: a busca geral de sempre — a remoção vale)');
  } finally {
    fim = true;
    if (s) await s.parar();
    try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (err) { /* pasta do teste */ }
  }

  console.log('ok — a busca do cartão (Codex A226): só entra a venda em Verificado e da loja do cartão (a cancelada não vira pendente); a venda nova aparece na hora (o envio sai com os IDs da resposta validada, a tela redesenha, o rastreio é buscado); a página cheia não vai como lista confirmada e avisa; os erros aparecem; e o pacote que já existia só ganha os campos que faltavam; e a lista de UM cartão (ou de UM pedido) vai como parcial — sem a fila global de remoções, e o servidor só confirma o que ela trouxe (Codex #62)');
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
