'use strict';
/* test/leitura-incompleta.test.js — A RESPOSTA SEM DADOS NÃO É "LISTA VAZIA CONFIRMADA" (19/12 — auditoria do Codex A227:
   "resposta sem dados vira lista vazia confirmada e remove pendentes").
   O caso do Codex: "O intermediário troca corpo ilegível por objeto vazio mantendo o status HTTP. Na busca geral, um 200 sem
   `data` vira fim confirmado da lista. Sem coleta aberta, o aparelho apaga os pendentes do dia e publica remoções. Se a falha
   ocorrer depois da primeira página, a lista parcial também ganha confirmação." O teste dele: "Respondi 200 com um objeto de
   erro a uma tela com um pedido. A lista caiu a zero e saiu confirmado=true com uma remoção. Repetir com JSON truncado e
   página dois ausente."
   O aceite: "Validar o formato e os identificadores em todas as páginas. Resposta inconclusiva conserva os ausentes e avisa
   da leitura incompleta. Manter a proteção já existente quando o teto de páginas é alcançado."

   PARTE 1 — o app DE VERDADE (public/01, 02, 03, 05, 09 e 12, no mesmo escopo), com o servidor e o Bling de mentira:
     1. o caso do Codex — 200 com um objeto de erro, com um pendente na tela: o pendente fica, nada sai como confirmado, nenhuma
        remoção, e a tela avisa; o mesmo com `{}`, com o JSON cortado, com `data` que não é lista, com erro HTTP;
     2. a lista vazia DE VERDADE (`data: []`) continua valendo: o pendente sai, confirmado;
     3. a página dois ausente (sem `data`, erro HTTP, JSON cortado): o que veio entra, quem não veio fica, nada confirmado, aviso;
     4. pedido sem identificador ou sem situação numa página: a página não vale inteira (o que veio inteiro entra);
     5. a lista completa em duas páginas continua confirmando (e removendo quem não veio);
     6. o teto de páginas continua protegendo.
   PARTE 2 — o server.js DE VERDADE com o Bling de mentira: a leitura que o Bling respondeu "ok" sem dar pra ler sai como 502
   (não 200 + {}); o erro legível passa como veio; a lista boa passa; e o despacho (resposta sem corpo) continua valendo. */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const T = require('./_servidor.js');
const D = require('./_despacho.js');
const PUB = path.join(__dirname, '..', 'public');
const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status,
  json: async () => { if (corpo === CORTADO) throw new SyntaxError('Unexpected end of JSON input'); return corpo; }, text: async () => JSON.stringify(corpo) });
const CORTADO = { cortado: true };   /* (a marca do corpo que não dá pra ler: r.json() falha) */
const vazar = async () => { for (let i = 0; i < 15; i++) await new Promise((r) => setImmediate(r)); };

function aparelho() {
  const guardado = {}, chamadas = [], els = {}, avisos = [], esperas = [];
  let responder = () => resp(503, {});
  const el = () => ({ classList: { remove() {}, add() {}, contains() { return false; }, toggle() {} }, style: {}, dataset: {}, value: '', innerHTML: '', textContent: '', title: '', disabled: false, scrollIntoView() {}, focus() {},
    addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, removeAttribute() {}, setAttribute() {} });
  const mundo = {
    console: { log() {}, warn() {}, error() {} }, navigator: {}, confirm: () => true, alert() {}, history: { pushState() {}, back() {}, state: null },
    localStorage: { getItem: (k) => (Object.prototype.hasOwnProperty.call(guardado, k) ? guardado[k] : null), setItem: (k, v) => { guardado[k] = String(v); }, removeItem: (k) => { delete guardado[k]; } },
    document: { getElementById: (id) => (els[id] = els[id] || el()), createElement: el, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, body: { appendChild() {} } },
    /* (a espera de 1 s entre as páginas da busca fica guardada: o teste a solta com `paginas()`) */
    setTimeout(f, ms) { if (ms === 1000) esperas.push(f); return 0; }, clearTimeout() {}, setInterval() { return 0; }, clearInterval() {}, addEventListener() {},
  };
  mundo.window = mundo;
  vm.createContext(mundo);
  for (const f of ['01-constantes.js', '02-state.js', '03-storage-helpers-som.js', '05-bling-api.js', '09-fotos-problemas-finalizar.js', '12-sync-init.js']) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), mundo, { filename: f });
  const aviso = (msg, tipo) => avisos.push([String(msg), tipo || 'ok']);
  Object.assign(mundo, { toast: aviso, flash: aviso, showFb() {}, beepError() {}, beepSuccess() {}, renderMktGrid() {}, updateBadge() {}, renderPkgList() {}, detectNF() {}, openModal() {}, closeTopModal() {},
    canceladosNoLote: () => [], pedidoCancelado: () => false, closeColeta() {}, detectTrackingPkgs() {}, detectFlexML(l, cb) { if (cb) cb(); },
    apiFetch: (caminho, opc) => { const metodo = String((opc && opc.method) || 'GET'); chamadas.push([metodo, caminho].concat(opc && opc.body ? [JSON.parse(opc.body)] : [])); return Promise.resolve().then(() => responder(metodo, caminho)); } });
  vm.runInContext('var canceladosIds={}; function getPkgsAtivos(){ return packages.filter(function(p){ return p.date===todayStr(); }); } currentUser="ana"; sessionToken="tok";', mundo);
  const rodar = (codigo) => { const v = vm.runInContext(codigo, mundo); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  /* solta as esperas entre as páginas até a busca acabar */
  const paginas = async () => { await vazar(); for (let i = 0; i < 40 && esperas.length; i++) { esperas.shift()(); await vazar(); } };
  return { mundo, chamadas, avisos, rodar, paginas, responde: (f) => { responder = f; } };
}

(async () => {
  const hoje = aparelho().rodar('todayStr()');
  const P = (id, extra) => Object.assign({ id, blingId: id, numero: 'N' + id, etiqueta: 'N' + id, mkt: 'melhorenvio', status: 'pendente', date: hoje, colT: null, obs: '' }, extra || {});
  const doBling = (id, extra) => Object.assign({ id, numero: 'N' + id, situacao: { id: 24, valor: 1 }, data: hoje }, extra || {});
  const faixa = (de, n) => Array.from({ length: n }, (_, i) => doBling(de + i));
  /* o aparelho com os pacotes `locais`; `pagina(n)` → a resposta do Bling à página n da busca geral */
  const cena = (locais, pagina) => {
    const a = aparelho();
    a.rodar('baseConfiavel=true; scans=[]; packages=' + JSON.stringify(locais) + '; true;');
    a.responde((m, c) => { const pg = /\/bling\/pedidos\/vendas\?idSituacao=24&dataEmissaoInicial=[^&]+&pagina=(\d+)&limite=100$/.exec(c); return pg ? pagina(Number(pg[1])) : resp(200, { ok: true }); });
    return a;
  };
  const buscar = async (a) => { a.mundo.pullFromBling(); await a.paginas(); };
  const ids = (a) => a.rodar('packages.filter(function(p){return p.date===todayStr();}).map(function(p){return [p.blingId,p.status];})').sort((x, y) => x[0] - y[0]);
  const envios = (a) => a.chamadas.filter((c) => c[0] === 'POST' && c[1] === '/sync/packages').map((c) => ({ confirmado: c[2].confirmado, removidos: c[2].removidos.map(String), ids: (c[2].idsBling || []).map(String) }));
  const lidas = (a) => a.chamadas.filter((c) => /\/bling\/pedidos\/vendas\?idSituacao=24/.test(c[1])).length;
  const avisou = (a, re) => a.avisos.some((x) => re.test(x[0]) && x[1] === 'warn');
  const NADA_MUDOU = /Não consegui ler a lista do Bling — nada mudou aqui/, PELA_METADE = /O Bling respondeu pela metade — pode faltar pedido/;

  /* ═══ 1 — O CASO DO CODEX: 200 com um objeto de erro, e um pendente na tela ═══ */
  const semDados = [
    ['200 com um objeto de erro (o teste do Codex)', () => resp(200, { error: { type: 'UNKNOWN_ERROR', description: 'erro interno' } })],
    ['200 com {} (o que o servidor punha no lugar do corpo ilegível)', () => resp(200, {})],
    ['200 com o JSON cortado no meio', () => resp(200, CORTADO)],
    ['200 com `data` nulo', () => resp(200, { data: null })],
    ['200 com `data` que é um objeto', () => resp(200, { data: { id: 7 } })],
    ['200 com `data` que é um texto', () => resp(200, { data: 'sem pedidos' })],
    ['200 com a lista direto, sem o envelope', () => resp(200, [doBling(1)])],
    ['200 com nulo', () => resp(200, null)],
    ['502 (o servidor diz que o Bling não deu pra ler)', () => resp(502, { error: 'x', resposta_ilegivel: true })],
    ['503 (o Bling em pausa)', () => resp(503, { error: 'pausa' })],
    ['304', () => resp(304, {})],
  ];
  for (const [nome, resposta] of semDados) {
    const a = cena([P(1)], resposta);
    await buscar(a);
    assert.deepStrictEqual(ids(a), [[1, 'pendente']], nome + ': o pendente da tela FICA (o Codex mediu "a lista caiu a zero")');
    assert.deepStrictEqual(envios(a).filter((e) => e.confirmado || e.removidos.length), [], nome + ': nada sai como confirmado pelo Bling, e nenhuma remoção (o Codex mediu "confirmado=true com uma remoção")');
    assert.deepStrictEqual(a.rodar('pkgsRemovidos'), [], nome + ': nenhuma remoção fica guardada pra ir depois');
    assert.ok(avisou(a, NADA_MUDOU), nome + ': a tela AVISA que não conseguiu ler — mesmo com pedido na tela (antes ficava calada) — veio ' + JSON.stringify(a.avisos));
    assert.ok(!a.avisos.some((x) => /Nenhum pedido VERIFICADO/.test(x[0])), nome + ': e não diz que "não há pedido em Verificado"');
    assert.strictEqual(a.mundo.document.getElementById('syncBtn').disabled, false, nome + ': o botão de buscar volta');
  }
  /* sem pedido nenhum na tela: o aviso é o da leitura, não o de "nenhum pedido" */
  let a = cena([], () => resp(200, { error: { type: 'X' } }));
  await buscar(a);
  assert.ok(avisou(a, NADA_MUDOU) && !a.avisos.some((x) => /Nenhum pedido VERIFICADO/.test(x[0])), 'tela vazia + resposta sem dados: "não consegui ler", não "nenhum pedido"');
  /* a coleta de hoje (coletado, problema) nunca esteve em risco aqui — e continua */
  a = cena([P(1), P(2, { status: 'coletado', colT: '10:00', colTs: 5 }), P(3, { status: 'problema', obs: 'amassado' })], () => resp(200, {}));
  await buscar(a);
  assert.deepStrictEqual(ids(a), [[1, 'pendente'], [2, 'coletado'], [3, 'problema']], 'resposta sem dados: a tela inteira fica como estava');

  /* ═══ 2 — a lista vazia DE VERDADE continua valendo: o Bling respondeu a lista, e ela não tem ninguém ═══ */
  a = cena([P(1), P(2, { status: 'coletado', colT: '10:00', colTs: 5 })], () => resp(200, { data: [] }));
  await buscar(a);
  assert.deepStrictEqual(ids(a), [[2, 'coletado']], 'data: [] — o pendente que saiu de Verificado sai da tela; a coleta de hoje fica');
  assert.deepStrictEqual(envios(a).map((e) => [e.confirmado, e.removidos]), [[true, ['1']]], 'e a remoção vai confirmada pelo Bling');
  assert.ok(!avisou(a, NADA_MUDOU) && !avisou(a, PELA_METADE), 'sem aviso de leitura incompleta');
  a = cena([], () => resp(200, { data: [] }));
  await buscar(a);
  assert.ok(a.avisos.some((x) => /Nenhum pedido VERIFICADO no Bling/.test(x[0])), 'lista vazia de verdade, tela vazia: "nenhum pedido em Verificado" (como sempre)');

  /* ═══ 3 — A PÁGINA DOIS AUSENTE: a 1ª veio cheia (100), a 2ª não veio ═══ */
  const pagina2 = [
    ['a página 2 sem `data` (o caso do Codex)', () => resp(200, {})],
    ['a página 2 com um objeto de erro', () => resp(200, { error: { type: 'X' } })],
    ['a página 2 com o JSON cortado', () => resp(200, CORTADO)],
    ['a página 2 com erro HTTP', () => resp(500, { error: 'x' })],
    ['a página 2 com 502 do servidor', () => resp(502, { error: 'x', resposta_ilegivel: true })],
  ];
  for (const [nome, resposta] of pagina2) {
    a = cena([P(5000), P(1001)], (n) => (n === 1 ? resp(200, { data: faixa(1001, 100) }) : resposta()));
    await buscar(a);
    const t = ids(a);
    assert.strictEqual(lidas(a), 2, nome + ': leu as duas páginas e parou');
    assert.strictEqual(t.length, 101, nome + ': os 100 que vieram entram, e o que não veio continua — veio ' + t.length);
    assert.ok(t.some((x) => x[0] === 5000 && x[1] === 'pendente'), nome + ': o pendente que não veio na página 1 FICA (ele pode estar na página que faltou)');
    assert.deepStrictEqual(envios(a).filter((e) => e.confirmado || e.removidos.length), [], nome + ': a lista parcial NÃO ganha confirmação, e nenhuma remoção (o Codex: "a lista parcial também ganha confirmação")');
    assert.strictEqual(envios(a).length, 1, nome + ': o que veio é publicado (sem a confirmação)');
    assert.deepStrictEqual(a.rodar('pkgsRemovidos'), [], nome + ': nenhuma remoção guardada');
    assert.ok(avisou(a, PELA_METADE), nome + ': a tela AVISA que pode faltar pedido (antes: só "100 pedidos carregados") — veio ' + JSON.stringify(a.avisos));
    assert.ok(a.avisos.some((x) => /^100 pedidos carregados$/.test(x[0])), nome + ': e diz quantos entraram');
  }

  /* ═══ 4 — os IDENTIFICADORES de cada pedido, em todas as páginas ═══ */
  const tortos = [
    ['um pedido sem `id`', (l) => l.concat([{ numero: 'N9', situacao: { id: 24 }, data: hoje }])],
    ['um pedido com `id` nulo', (l) => l.concat([doBling(null)])],
    ['um pedido com `id` que não é número', (l) => l.concat([doBling('abc')])],
    ['um pedido com `id` vazio', (l) => l.concat([doBling('')])],
    ['um pedido sem a situação', (l) => l.concat([{ id: 9, numero: 'N9', data: hoje }])],
    ['um pedido com a situação sem `id`', (l) => l.concat([doBling(9, { situacao: { valor: 1 } })])],
    ['um pedido com a situação que não é número', (l) => l.concat([doBling(9, { situacao: { id: 'verificado' } })])],
    ['uma posição nula na lista', (l) => l.concat([null])],
    ['uma posição que é um texto', (l) => l.concat(['erro'])],
  ];
  for (const [nome, estraga] of tortos) {
    /* na 1ª página */
    a = cena([P(5000)], () => resp(200, { data: estraga([doBling(1), doBling(2)]) }));
    await buscar(a);
    assert.deepStrictEqual(ids(a), [[1, 'pendente'], [2, 'pendente'], [5000, 'pendente']], nome + ' (1ª página): os inteiros entram, e o que não veio FICA');
    assert.deepStrictEqual(envios(a).filter((e) => e.confirmado || e.removidos.length), [], nome + ' (1ª página): a página não vale inteira — nada confirmado, nenhuma remoção');
    assert.ok(avisou(a, PELA_METADE), nome + ' (1ª página): a tela avisa');
    /* só ele na página: nada inteiro veio */
    a = cena([P(5000)], () => resp(200, { data: estraga([]) }));
    await buscar(a);
    assert.deepStrictEqual([ids(a), envios(a).filter((e) => e.confirmado || e.removidos.length)], [[[5000, 'pendente']], []], nome + ' (sozinho na página): não é "lista vazia" — o pendente fica, nada confirmado');
    assert.ok(avisou(a, NADA_MUDOU), nome + ' (sozinho na página): a tela avisa');
    /* na 2ª página */
    a = cena([P(5000)], (n) => (n === 1 ? resp(200, { data: faixa(1001, 100) }) : resp(200, { data: estraga([doBling(2001)]) })));
    await buscar(a);
    const t = ids(a);
    assert.ok(t.length === 102 && t.some((x) => x[0] === 5000) && t.some((x) => x[0] === 2001), nome + ' (2ª página): tudo que veio inteiro entra, e o que não veio fica — veio ' + t.length);
    assert.deepStrictEqual(envios(a).filter((e) => e.confirmado || e.removidos.length), [], nome + ' (2ª página): nada confirmado');
  }
  /* o `id` que vem como texto de número vale (o Bling manda número; o JSON de alguns caminhos traz texto) */
  a = cena([P(5000)], () => resp(200, { data: [doBling('77'), doBling(78, { situacao: { id: '24' } })] }));
  await buscar(a);
  assert.deepStrictEqual(envios(a).map((e) => [e.confirmado, e.removidos]), [[true, ['5000']]], 'id e situação como texto de número: a página vale');
  /* o pedido que veio INTEIRO em outra situação (o Bling disse onde ele está) não é pendente — e a página vale */
  a = cena([P(5000), P(6000)], () => resp(200, { data: [doBling(1), doBling(6000, { situacao: { id: 12, valor: 1 } })] }));
  await buscar(a);
  assert.deepStrictEqual([ids(a), envios(a).map((e) => [e.confirmado, e.removidos.sort()])], [[[1, 'pendente']], [[true, ['5000', '6000']]]], 'pedido inteiro, fora de Verificado: sai (o Bling disse), e a lista vale');

  /* ═══ 5 — a lista COMPLETA em duas páginas continua confirmando ═══ */
  a = cena([P(5000), P(1001)], (n) => (n === 1 ? resp(200, { data: faixa(1001, 100) }) : resp(200, { data: faixa(2001, 3) })));
  await buscar(a);
  assert.deepStrictEqual([lidas(a), ids(a).length, ids(a).some((x) => x[0] === 5000)], [2, 103, false], 'duas páginas boas: os 103 entram e o que não veio sai');
  assert.deepStrictEqual(envios(a).map((e) => [e.confirmado, e.removidos, e.ids.length]), [[true, ['5000'], 103]], 'e vai confirmado, com a remoção e os 103 ids');
  assert.ok(!avisou(a, PELA_METADE) && !avisou(a, NADA_MUDOU), 'sem aviso de leitura incompleta');
  /* a 1ª cheia e a 2ª vazia DE VERDADE: eram exatamente 100 */
  a = cena([P(5000)], (n) => (n === 1 ? resp(200, { data: faixa(1001, 100) }) : resp(200, { data: [] })));
  await buscar(a);
  assert.deepStrictEqual(envios(a).map((e) => [e.confirmado, e.removidos, e.ids.length]), [[true, ['5000'], 100]], 'exatamente 100 pedidos (a 2ª página vem vazia de verdade): lista completa');

  /* ═══ 6 — o TETO de páginas continua protegendo ("manter a proteção já existente") ═══ */
  a = cena([P(5000)], (n) => resp(200, { data: faixa(n * 1000, 100) }));
  await buscar(a);
  assert.strictEqual(lidas(a), 12, 'parou no teto de 12 páginas');
  assert.ok(ids(a).some((x) => x[0] === 5000), 'no teto: o que não veio fica');
  assert.deepStrictEqual(envios(a).filter((e) => e.confirmado || e.removidos.length), [], 'no teto: nada confirmado, nenhuma remoção');
  assert.ok(a.avisos.some((x) => /Muitos pedidos: lista pode estar incompleta/.test(x[0])), 'no teto: o aviso de sempre');

  /* ═══ PARTE 2 — o server.js de verdade: a leitura "ok" que não dá pra ler não vira 200 + {} ═══ */
  const pastas = [];
  const nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let s = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const { montar } = D.criar(nova);
    const B = await montar({ pedidos: { 8001: 24, 8002: 24, 8003: 9 }, lista: 'ilegivel' });
    s = B.sv;
    const LISTA = '/bling/pedidos/vendas?idSituacao=24&dataEmissaoInicial=2026-01-01&pagina=1&limite=100&_=1';
    const ILEGIVEL = { error: 'o Bling respondeu sem os dados (resposta ilegível) — tente de novo', resposta_ilegivel: true };
    let r = await B.pedirComo('GET', LISTA);
    assert.deepStrictEqual([r.st, r.j], [502, ILEGIVEL], 'Codex A227: a lista que o Bling respondeu 200 com o JSON cortado sai como 502 — antes: 200 com {} ("lista vazia")');
    assert.ok(/Proxy Bling: resposta 200 sem corpo legível em \/pedidos\/vendas/.test(s.saida()), 'e fica no log');
    /* a lista boa passa como veio */
    B.roteiro({ lista: 'ok' });
    r = await B.pedirComo('GET', LISTA);
    assert.deepStrictEqual([r.st, r.j.data.map((o) => [o.id, o.situacao.id])], [200, [[8001, 24], [8002, 24]]], 'a lista boa passa');
    /* o erro LEGÍVEL com 200 passa como veio (quem valida o formato é o app — parte 1) */
    B.roteiro({ lista: 'erro200' });
    r = await B.pedirComo('GET', LISTA);
    assert.deepStrictEqual([r.st, Object.keys(r.j)], [200, ['error']], 'o objeto de erro legível não é mexido pelo servidor');
    /* o erro do Bling continua com o status dele (o corpo de erro não precisa ser legível) */
    B.roteiro({ lista: 500 });
    r = await B.pedirComo('GET', LISTA);
    assert.deepStrictEqual([r.st, r.j], [500, {}], 'o erro do Bling passa com o status dele, como antes');
    B.roteiro({ lista: 401 });
    r = await B.pedirComo('GET', LISTA);
    assert.strictEqual(r.st, 502, 'e o 401 do Bling continua virando 502 (não é a sessão do app)');
    /* o DETALHE de um pedido: a mesma regra */
    B.roteiro({ lista: 'ok', get: 'ilegivel' });
    r = await B.pedirComo('GET', '/bling/pedidos/vendas/8001?_=1');
    assert.deepStrictEqual([r.st, r.j], [502, ILEGIVEL], 'o detalhe que não dá pra ler também sai como 502 (o app trata como "sem detalhe" e segue)');
    B.roteiro({ get: null });
    r = await B.pedirComo('GET', '/bling/pedidos/vendas/8001?_=1');
    assert.deepStrictEqual([r.st, r.j.data.id], [200, 8001], 'o detalhe bom passa');
    /* o DESPACHO pelo app (o plano B): o Bling responde a mudança de situação SEM corpo — continua valendo */
    B.roteiro({ patch: 'sem_corpo' });
    r = await B.planoB(8001, false, 'lote_ml_1');
    assert.deepStrictEqual([r.st, B.noBling(8001)], [204, D.DESPACHADO], 'o despacho com a resposta sem corpo (como o Bling de verdade) NÃO vira erro');
  } finally {
    fim = true;
    if (s) await s.parar();
    pastas.forEach((p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* pasta do teste */ } });
  }

  console.log('ok — a resposta sem dados não é lista vazia (Codex A227): o pendente fica, nada vai confirmado, a tela avisa; a página dois ausente idem; o servidor não troca corpo ilegível por {}');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
