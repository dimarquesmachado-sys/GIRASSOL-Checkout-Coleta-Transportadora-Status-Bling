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
     5. o que já existia segue igual: o pacote existente só ganha os campos que faltavam (o estado não muda). */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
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

  console.log('ok — a busca do cartão (Codex A226): só entra a venda em Verificado e da loja do cartão (a cancelada não vira pendente); a venda nova aparece na hora (o envio sai com os IDs da resposta validada, a tela redesenha, o rastreio é buscado); a página cheia não vai como lista confirmada e avisa; os erros aparecem; e o pacote que já existia só ganha os campos que faltavam');
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
