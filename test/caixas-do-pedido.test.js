'use strict';
/* test/caixas-do-pedido.test.js — 22/12/2026 — UMA FOTO POR VOLUME NO PEDIDO DE PRODUTO EM MAIS DE UMA CAIXA.
   O dono: "Pra Expedição = é precisa pedir 2 fotos então pra o pedido com 2 volumes. 3 fotos ser forem 3 volumes" — e o pedido de
   1 GH1T (2 caixas) pode vir do Bling com 1 volume. As caixas de cada pedido vêm do Mover-Pedidos (caixas-do-pedido.js).
   Parte 1 — a peça (caixas-do-pedido.js), com a internet de mentira: a lista, o prazo, a falha ("não sei"), o maior dos dois.
   Parte 2 — o server.js DE VERDADE com o Bling e o Mover de mentira: a LISTA e o DETALHE (direto e compartilhado) saem com os volumes.
   Parte 3 — o app DE VERDADE (public/) num vm: com a resposta ajustada, o pedido pede um bipe com foto por caixa. */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const T = require('./_servidor.js');
const C = require('../caixas-do-pedido.js');

(async () => {
  const pastas = []; let sv = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  const silencio = console.warn; const avisos = []; console.warn = (m) => avisos.push(String(m));
  try {
    /* ═══ Parte 1 — a peça ═══ */
    let t = 1000000, resp = null; const idas = [];
    const fetchM = async (url, opc) => { idas.push({ url, opc }); const r = typeof resp === 'function' ? resp() : resp; if (r instanceof Error) throw r; return { ok: r.st >= 200 && r.st < 300, status: r.st, json: async () => { if (r.j === undefined) throw new Error('nao e JSON'); return r.j; } }; };
    const nova = (o) => C.criar(Object.assign({ fetch: fetchM, url: 'http://mover.teste/', chave: 'K-SEGREDO', conta: 'girassol', agora: () => t }, o || {}));
    let c = nova();
    resp = { st: 200, j: { ok: true, pedidos: { 10: 2, 11: 3, 12: 1, 13: '2', abc: 2, 14: 1000 } } };
    const ped = (id, tr) => Object.assign({ id, numero: 1 }, tr === undefined ? {} : { transporte: tr });
    assert.strictEqual(c.aplicar({ data: ped(10) }).data.transporte, undefined, 'antes da 1ª leitura: o pedido segue como o Bling disse');
    await c.garantir();
    assert.deepStrictEqual([idas.length, idas[0].url, idas[0].opc.headers['x-ritmo-key'], idas[0].opc.method, /K-SEGREDO/.test(idas[0].url)], [1, 'http://mover.teste/servico/pedidos-volumes?conta=girassol', 'K-SEGREDO', 'GET', false], 'a consulta: a conta na URL, a chave SÓ no header');
    assert.deepStrictEqual(c.estado().pedidos, 2, 'só entram id numérico e caixas inteiras de 2 a 999 (10 e 11)');
    const orig = { data: ped(10, { volumes: [{ numeracao: 'A' }] }) };
    let a = c.aplicar(orig);
    assert.deepStrictEqual([a.data.transporte.quantidadeVolumes, a.data.transporte.caixasDoProduto, a.data.transporte.volumes.length, orig.data.transporte.quantidadeVolumes], [2, 2, 1, undefined], 'o detalhe: 2 caixas (o Bling dizia 1) — numa cópia, o original fica como veio');
    assert.strictEqual(c.aplicar({ data: ped(10) }).data.transporte.quantidadeVolumes, 2, 'o pedido sem `transporte` (a lista) também');
    for (const tr of [{ quantidadeVolumes: 4 }, { volumes: [{}, {}, {}] }, { quantidadeVolumes: 3 }]) { const o2 = { data: ped(11, tr) }; assert.strictEqual(c.aplicar(o2), o2, 'o Bling com MAIS (ou igual): não mexe — nunca diminui ' + JSON.stringify(tr)); }
    const lista = { data: [ped(9), ped(10), ped(11, { quantidadeVolumes: 2 }), ped(12)], outra: 1 };
    a = c.aplicar(lista);
    assert.deepStrictEqual([a.data.map((p) => p.transporte && p.transporte.quantidadeVolumes), a.outra, a.data[0] === lista.data[0]], [[undefined, 2, 3, undefined], 1, true], 'a lista: só os pedidos anotados sobem');
    for (const x of [null, 'x', { error: 1 }, { data: null }, { data: [null, 5] }]) assert.doesNotThrow(() => c.aplicar(x), 'corpo torto não derruba: ' + JSON.stringify(x));
    /* o prazo: dentro do intervalo não consulta de novo; depois, sim */
    await c.garantir(); t += 60 * 1000; await c.garantir();
    assert.strictEqual(idas.length, 1, 'dentro de 2 min: a lista lida vale');
    t += 61 * 1000; resp = { st: 200, j: { ok: true, pedidos: { 10: 2 } } }; await c.garantir();
    assert.deepStrictEqual([idas.length, c.estado().pedidos], [2, 1], 'passou o intervalo: consulta de novo');
    /* "não sei": a consulta que falha mantém a ÚLTIMA lista, diz no estado, e não é repetida antes de 30 s */
    for (const [nome, r] of [['503', { st: 503, j: {} }], ['404 (a chave recusada)', { st: 404, j: {} }], ['a rede', new Error('caiu')], ['200 sem a lista', { st: 200, j: { ok: true } }], ['não é JSON', { st: 200 }], ['ok:false', { st: 200, j: { ok: false, pedidos: {} } }]]) {
      t += 3 * 60 * 1000; resp = r; const n0 = idas.length;
      await c.garantir();
      assert.deepStrictEqual([idas.length - n0, !!c.estado().erro, c.aplicar({ data: ped(10) }).data.transporte.quantidadeVolumes], [1, true, 2], nome + ': fica a última lista lida, e o estado diz o erro');
      await c.garantir(); t += 29 * 1000; await c.garantir();
      assert.strictEqual(idas.length - n0, 1, nome + ': não repete antes de 30 s');
      t += 2000; resp = { st: 200, j: { ok: true, pedidos: { 10: 2 } } }; await c.garantir();
      assert.deepStrictEqual([idas.length - n0, c.estado().erro], [2, false], nome + ': depois de 30 s tenta de novo, e o erro sai');
    }
    assert.ok(avisos.length >= 1 && avisos.every((m) => m.indexOf('K-SEGREDO') === -1), 'o aviso da falha não leva a chave');
    /* sem nenhuma lista lida e o Mover fora: como o Bling disse — e o estado diz que não sabe */
    c = nova(); resp = { st: 503, j: {} }; await c.garantir();
    const e0 = c.estado();
    assert.deepStrictEqual([c.aplicar({ data: ped(10) }).data.transporte, e0.pedidos, !!e0.erro, !!e0.erro_desde], [undefined, null, true, true], 'nunca leu: o Bling vale, e o /health mostra o erro (pedidos: null = não sei)');
    /* duas chamadas juntas: uma consulta só */
    c = nova(); let solta; resp = () => ({ st: 200, j: { ok: true, pedidos: {} } }); const n1 = idas.length;
    const lento = C.criar({ fetch: (u, o2) => new Promise((r) => { idas.push({ url: u, opc: o2 }); solta = () => r({ ok: true, status: 200, json: async () => ({ ok: true, pedidos: { 5: 2 } }) }); }), url: 'http://m', chave: 'k', conta: 'girassol', agora: () => t });
    const p1 = lento.garantir(), p2 = lento.garantir(); solta(); await Promise.all([p1, p2]);
    assert.deepStrictEqual([idas.length - n1, lento.estado().pedidos], [1, 1], 'pedidos juntos: uma consulta ao Mover');
    /* desligado (sem endereço ou sem chave): nada consulta, nada muda */
    for (const o of [{ url: '' }, { chave: '' }]) { const d = nova(o); const n2 = idas.length; await d.garantir(); assert.deepStrictEqual([idas.length - n2, d.estado(), d.aplicar({ data: ped(10) }).data.transporte], [0, { ligado: false }, undefined], 'desligado: ' + JSON.stringify(o)); }
    console.warn = silencio;

    /* ═══ Parte 2 — o servidor de verdade ═══ */
    const pasta = T.pastaNova(), bl = T.pastaNova(); pastas.push(pasta, bl);
    const arq = path.join(bl, 'bling.json');
    const roteiro = (st) => fs.writeFileSync(arq, JSON.stringify(st));
    roteiro({ pedidos: { 4001: 24, 4002: 24 }, lista: 'ok', mover: { 4001: 2 } });
    fs.writeFileSync(path.join(bl, 'bling-chamadas.jsonl'), '');
    fs.writeFileSync(path.join(pasta, 'cancelados-bling.json'), JSON.stringify({ ids: [], em: Date.now() }));
    sv = await T.subir(pasta, { bling: bl, env: { BLING_RITMO_URL: 'http://mover.teste', BLING_RITMO_KEY: 'chave-ritmo-teste' } });
    const tk = await sv.entrar('ana');
    let r = await sv.pedir('GET', '/bling/pedidos/vendas?pagina=1&limite=100&idSituacao=24', undefined, tk);
    assert.deepStrictEqual([r.st, r.j.data.map((p) => [p.id, p.transporte && p.transporte.quantidadeVolumes])], [200, [[4001, 2], [4002, undefined]]], 'a LISTA pelo proxy: o pedido anotado sai com 2 volumes; o outro, como veio');
    r = await sv.pedir('GET', '/bling/pedidos/vendas/4001', undefined, tk);
    assert.deepStrictEqual([r.st, r.j.data.id, r.j.data.transporte.quantidadeVolumes], [200, 4001, 2], 'o DETALHE pelo proxy');
    r = await sv.pedir('GET', '/bling/pedidos/vendas/4001?compartilhar=1', undefined, tk);
    assert.deepStrictEqual([r.st, r.j.data.transporte.quantidadeVolumes], [200, 2], 'o detalhe COMPARTILHADO entre os aparelhos também');
    r = await sv.pedir('GET', '/bling/pedidos/vendas/4002?compartilhar=1', undefined, tk);
    assert.deepStrictEqual([r.st, r.j.data.id, r.j.data.transporte], [200, 4002, undefined], 'o pedido sem anotação: igual ao Bling');
    const h = (await sv.pedir('GET', '/health')).j;
    assert.ok(h && h.caixas_dos_pedidos && h.caixas_dos_pedidos.ligado === true && h.caixas_dos_pedidos.pedidos === 1 && h.caixas_dos_pedidos.erro === false, 'o /health mostra a lista lida: ' + JSON.stringify(h && h.caixas_dos_pedidos));
    assert.ok(JSON.stringify(h).indexOf('chave-ritmo-teste') === -1, 'o /health não leva a chave');
    const idasMover = fs.readFileSync(path.join(bl, 'bling-chamadas.jsonl'), 'utf8').split('\n').filter((l) => l.indexOf('/servico/pedidos-volumes') !== -1);
    assert.ok(idasMover.length === 1 && idasMover[0].indexOf('chave-ritmo-teste') === -1, 'uma consulta ao Mover pras quatro respostas, sem a chave na URL: ' + idasMover.length);
    await sv.parar(); sv = null;
    /* o Mover fora desde o começo: tudo segue como o Bling disse, e o /health diz o erro */
    roteiro({ pedidos: { 4001: 24 }, lista: 'ok' });
    sv = await T.subir(pasta, { bling: bl, env: { BLING_RITMO_URL: 'http://mover.teste', BLING_RITMO_KEY: 'chave-ritmo-teste' } });
    const tk2 = await sv.entrar('ana');
    r = await sv.pedir('GET', '/bling/pedidos/vendas/4001', undefined, tk2);
    const h2 = (await sv.pedir('GET', '/health')).j;
    assert.deepStrictEqual([r.st, r.j.data.transporte, h2.caixas_dos_pedidos.pedidos, !!h2.caixas_dos_pedidos.erro], [200, undefined, null, true], 'o Mover fora: o pedido como o Bling disse, e o /health diz que não sabe');
    await sv.parar(); sv = null;

    /* ═══ Parte 3 — o app de verdade: a resposta ajustada vira N bipes com foto ═══ */
    const PUB = path.join(__dirname, '..', 'public'), noop = () => {}, store = {}, fb = [], fotos = [];
    const el = () => ({ value: '', textContent: '', innerHTML: '', style: {}, classList: { remove: noop, add: noop, contains: () => false, toggle: noop }, getContext: () => ({ drawImage: noop }), toDataURL: () => 'foto', scrollIntoView: noop, focus: noop, addEventListener: noop, querySelectorAll: () => [], querySelector: () => null, removeAttribute: noop, setAttribute: noop });
    const els = {};
    const x = { console: { log: noop, warn: noop, error: noop }, document: { getElementById: (id) => (els[id] = els[id] || el()), createElement: el, addEventListener: noop, querySelectorAll: () => [], body: { appendChild: noop }, querySelector: () => null }, navigator: {}, confirm: () => true, alert: noop,
      localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } }, setInterval: noop, clearInterval: noop, clearTimeout: noop, addEventListener: noop, setTimeout: () => 0 };
    x.window = x; vm.createContext(x);
    for (const f of fs.readdirSync(PUB).sort().filter((f) => /^(01|02|03|05|06|07|08|09|10|12)-.*\.js$/.test(f))) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), x, { filename: f });
    Object.assign(x, { showModal: noop, closeTopModal: noop, toast: noop, flash: noop, showFb: (m) => fb.push(m), beepSuccess: noop, beepError: noop, renderPkgList: noop, renderProgress: noop, renderMktGrid: noop, updateBadge: noop, startColetaTimer: noop,
      stopCamera: noop, renderActiveUsers: noop, renderDia: noop, syncToServer: noop, startCamera: noop, currentUser: 'turno', activeMkt: 'ml', baseConfiavel: true, guardarEEnviarFoto: (it) => fotos.push(it) });
    x.colSession = []; x.scans = []; x.problemaPkgs = [];
    const doProxy = C.criar({ fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, pedidos: { 77: 3 } }) }), url: 'http://m', chave: 'k', conta: 'girassol' });
    await doProxy.garantir();
    const daLista = doProxy.aplicar({ data: [{ id: 77, numero: 900 }] }).data[0];
    assert.deepStrictEqual(JSON.parse(JSON.stringify(x.volumesDoPedido(daLista))), { qtd: 3, codigos: [] }, 'o app lê 3 volumes no pedido da lista (sem código por volume)');
    const pk = { destinatario: 'TESTE', blingId: '77', numero: '900', etiqueta: 'ETQ77', date: x.todayStr(), mkt: 'ml', status: 'pendente', numeracao: 'RASTREIO77' };
    x.aplicarVolumes(pk, daLista); x.packages = [pk];
    const bipa = () => { x.lastCode = ''; x.scanPaused = false; x.handleScan('RASTREIO77', 'foto'); };
    bipa(); bipa();
    assert.deepStrictEqual([pk.qtdVolumes, x.colSession.length, fotos.length], [3, 0, 2], '2 de 3 leituras: ainda não entra, e cada caixa já subiu a foto dela');
    bipa();
    assert.deepStrictEqual([x.colSession[0], x.scans[0].fotosVolumes.length, x.scans[0].qtdVolumes], ['ETQ77', 2, 3], '3 caixas = 3 fotos (duas chaves + a foto do bipe): o pedido entra');
    fim = true;
    console.log('✓ caixas do pedido (produto em mais de um volume): uma foto por caixa, com a lista do Mover-Pedidos');
  } finally {
    console.warn = silencio;
    if (sv) await sv.parar().catch(() => {});
    for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* tanto faz */ } }
  }
})().catch((e) => { console.error(e); process.exit(1); });
