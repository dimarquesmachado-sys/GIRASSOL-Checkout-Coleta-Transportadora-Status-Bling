'use strict';
/* test/lista-vazia-confirma.test.js — A CONFIRMAÇÃO E OS IDs VÊM DA MESMA CONSULTA, INCLUSIVE A VAZIA (19/12 — auditoria do
   Codex A228: "lista realmente vazia conserva os IDs da busca anterior").
   O caso do Codex: "O caminho de zero pedidos retorna antes de zerar `ultimosIdsBling`. A tela envia o mesmo ID como removido
   e confirmado pelo Bling. O servidor prioriza a confirmação e o aparelho descarta a remoção ao receber sucesso. Um novo
   download pode trazer o pendente de volta." O teste dele: "Simulei lista anterior com um ID e leitura válida seguinte com
   `data=[]`. O corpo enviado trouxe o ID nas duas listas. Verificar a próxima sincronização e um segundo aparelho."
   O aceite: "Derivar confirmação e remoções da mesma consulta concluída, inclusive vazia. O último pendente deve sair de
   todos os aparelhos e reaparecer só após nova confirmação real."

   Aqui, DOIS aparelhos com o código do app DE VERDADE (public/01, 02, 03, 05, 09 e 12) falando com o server.js DE VERDADE
   (o envio e o download são os de produção, por HTTP); só a lista do Bling é de mentira:
     1. o caso do Codex: a busca anterior trouxe o pedido; a seguinte vem vazia de verdade — o envio leva a remoção com a
        lista VAZIA (não com os IDs da busca anterior), o servidor remove, e o aparelho só então tira a remoção da fila;
     2. a próxima sincronização e o próximo download do MESMO aparelho: o pendente não volta;
     3. o SEGUNDO aparelho (com a cópia velha): o envio dele não ressuscita o pedido, e o download o tira de lá também;
     4. ele reaparece só com nova confirmação real (o Bling devolve o pedido numa busca) — e aí volta pra todos;
     5. os outros caminhos que deixavam IDs velhos pra trás (adicionar um pedido; a página cheia de um cartão) também não
        vazam pra busca vazia seguinte;
     6. o envio que falhou não perde a remoção; e confirmação sem a lista da consulta não é confirmação;
     7. o envio comum (o de 30 s) não leva lista nenhuma. */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const T = require('./_servidor.js');
const PUB = path.join(__dirname, '..', 'public');
const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo, text: async () => JSON.stringify(corpo) });

/* um aparelho: o app de verdade; o que não é `/bling/` vai pro servidor de verdade, com a sessão de `usuario` */
function aparelho(sv, token, usuario) {
  const guardado = {}, chamadas = [], els = {};
  let noAr = 0, lista = () => resp(200, { data: [] }), cartao = () => resp(200, { data: [] }), falhaPacotes = 0;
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
  const pedir = async (metodo, caminho, opc) => {
    if (caminho.indexOf('/bling/pedidos/vendas?idSituacao=24&idLoja=') === 0) return cartao();
    if (caminho.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0) return lista();
    if (caminho.indexOf('/bling/') === 0) return resp(404, {});
    if (metodo === 'POST' && caminho === '/sync/packages' && falhaPacotes > 0) { falhaPacotes--; return resp(500, { ok: false, erro: 'teste: o servidor não gravou' }); }
    return fetch(sv.url + caminho, { method: metodo, headers: { 'Content-Type': 'application/json', 'x-session-token': token }, body: opc && opc.body });   /* (o servidor de verdade) */
  };
  Object.assign(mundo, { toast() {}, flash() {}, showFb() {}, beepError() {}, beepSuccess() {}, renderMktGrid() {}, updateBadge() {}, renderPkgList() {}, detectNF() {}, openModal() {}, closeTopModal() {}, fecharModal() {},
    renderActiveUsers() {}, canceladosNoLote: () => [], pedidoCancelado: () => false, closeColeta() {}, detectTrackingPkgs() {}, detectFlexML(l, cb) { if (cb) cb(); },
    apiFetch: (caminho, opc) => { const metodo = String((opc && opc.method) || 'GET'); chamadas.push([metodo, caminho].concat(opc && opc.body ? [JSON.parse(opc.body)] : []));
      noAr++; const p = Promise.resolve().then(() => pedir(metodo, caminho, opc)); p.then(() => { noAr--; }, () => { noAr--; }); return p; } });
  vm.runInContext('var canceladosIds={}; function getPkgsAtivos(){ return packages.filter(function(p){ return p.date===todayStr(); }); } currentUser=' + JSON.stringify(usuario) + '; sessionToken="tok"; scans=[];', mundo);
  const rodar = (codigo) => { const v = vm.runInContext(codigo, mundo); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  /* espera o app e a rede assentarem (nenhum pedido no ar por um tempo) */
  const assentar = async () => { let quieto = 0; const lim = Date.now() + 15000; while (quieto < 6) { await new Promise((r) => setTimeout(r, 15)); quieto = noAr === 0 ? quieto + 1 : 0; if (Date.now() > lim) throw new Error('o aparelho não assentou'); } };
  const a = { mundo, chamadas, rodar, assentar,
    bling: (pedidos) => { lista = typeof pedidos === 'function' ? pedidos : () => resp(200, { data: pedidos }); },
    blingCartao: (pedidos) => { cartao = () => resp(200, { data: pedidos }); },
    falharPacotes: (n) => { falhaPacotes = n; },
    baixar: async () => { let ok = null; mundo.loadFromServer((x) => { ok = x; }); await assentar(); assert.strictEqual(ok, true, 'o download do ' + usuario + ' tem que valer'); },
    buscar: async () => { mundo.pullFromBling(); await assentar(); },
    enviar: async () => { mundo.syncToServer(); await assentar(); },
    /* os envios de pacotes desde a última vez: [confirmado, removidos, idsBling] */
    _vistos: 0,
    envios() { const t = chamadas.filter((c) => c[0] === 'POST' && c[1] === '/sync/packages'); const n = t.slice(a._vistos).map((c) => [c[2].confirmado, c[2].removidos.map(String), c[2].idsBling.map(String)]); a._vistos = t.length; return n; },
    tem: (id) => rodar('packages.filter(function(p){ return String(p.blingId)==="' + id + '"; }).map(function(p){ return p.status; })'),
    fila: () => rodar('pkgsRemovidos.map(String)'),
  };
  return a;
}

(async () => {
  const pasta = T.pastaNova();
  let s = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    s = await T.subir(pasta);
    const tkA = await s.entrar('ana'), tkB = await s.entrar('bia'), tkC = await s.entrar('eva');
    const A = aparelho(s, tkA, 'ana'), B = aparelho(s, tkB, 'bia');
    const hoje = A.rodar('todayStr()');
    const LOJA_ML = A.rodar('MKT_TO_LOJA.ml');
    const doBling = (id, extra) => Object.assign({ id, numero: 'N' + id, situacao: { id: 24, valor: 1 }, data: hoje, contato: { nome: 'Cliente' } }, extra || {});
    /* o que o servidor tem (visto por um terceiro usuário): os pacotes e as lápides */
    const noServidor = async () => { const j = (await s.pedir('GET', '/sync/data', undefined, tkC)).j; return { pacotes: j.packages.map((p) => String(p.blingId)).sort(), lapides: j.removidos.map(String).sort() }; };

    /* ═══ 1 — O CASO DO CODEX: a busca anterior trouxe o 7001; a seguinte vem VAZIA de verdade ═══ */
    await A.baixar(); await B.baixar();
    A.bling([doBling(7001)]);
    await A.buscar();
    assert.deepStrictEqual([A.tem('7001'), A.envios(), await noServidor()], [['pendente'], [[true, [], ['7001']]], { pacotes: ['7001'], lapides: [] }], '(a busca anterior: o 7001 em Verificado, no aparelho e no servidor)');
    await B.baixar();
    assert.deepStrictEqual(B.tem('7001'), ['pendente'], '(o segundo aparelho também tem o 7001 pendente)');
    /* (o envio que o Codex mediu — o ID nas duas listas — é recusado pelo servidor, que fica com a confirmação: por isso o aparelho tem que mandar certo) */
    let r = await s.pedir('POST', '/sync/packages', { packages: [], confirmado: true, removidos: ['7001'], idsBling: ['7001'] }, tkC);
    assert.deepStrictEqual([r.j.removidos, (await noServidor()).pacotes], [0, ['7001']], '(a regra do servidor: o pedido que o Bling "devolveu" não é removido)');

    A.bling([]);   /* o Bling respondeu a lista — e ela não tem ninguém */
    await A.buscar();
    assert.deepStrictEqual(A.envios(), [[true, ['7001'], []]], 'Codex A228: a busca VAZIA manda a remoção do 7001 com a lista vazia DESTA consulta (o Codex mediu: "o corpo enviado trouxe o ID nas duas listas")');
    assert.deepStrictEqual(await noServidor(), { pacotes: [], lapides: ['7001'] }, 'e o servidor REMOVE o último pendente (com a lápide) — antes ele ficava, pela "confirmação" da busca anterior');
    assert.deepStrictEqual([A.tem('7001'), A.fila()], [[], []], 'no aparelho: o pedido saiu, e a remoção sai da fila (o servidor a aplicou de verdade)');

    /* ═══ 2 — a PRÓXIMA sincronização e o próximo download do mesmo aparelho: o pendente não volta ═══ */
    await A.enviar();
    assert.deepStrictEqual([A.envios(), (await noServidor()).pacotes], [[[false, [], []]], []], 'o envio comum seguinte: sem confirmação, sem lista — e o servidor segue sem o 7001');
    await A.baixar();
    assert.deepStrictEqual(A.tem('7001'), [], 'o download seguinte NÃO traz o pendente de volta (o Codex: "um novo download pode trazer o pendente de volta")');
    await A.buscar();   /* outra busca vazia, sem nada pra remover nem remoção na fila: não há o que confirmar */
    assert.deepStrictEqual(A.envios(), [], 'a busca vazia sem nada pra remover não manda envio nenhum (como sempre)');

    /* ═══ 3 — o SEGUNDO aparelho, com a cópia velha do 7001 ═══ */
    await B.enviar();
    assert.deepStrictEqual([B.envios().map((x) => x[0]), await noServidor()], [[false], { pacotes: [], lapides: ['7001'] }], 'o envio do segundo aparelho (com o 7001 na carga) não o ressuscita: a lápide segura');
    await B.baixar();
    assert.deepStrictEqual(B.tem('7001'), [], 'e o download tira o 7001 do segundo aparelho: saiu de TODOS');

    /* ═══ 4 — ele reaparece só com nova confirmação REAL (o Bling devolve o pedido numa busca) ═══ */
    B.bling([doBling(7001)]);
    await B.buscar();
    assert.deepStrictEqual([B.envios(), await noServidor()], [[[true, [], ['7001']]], { pacotes: ['7001'], lapides: [] }], 'o Bling devolveu o 7001 numa busca: confirmado com a lista dela — volta ao servidor e a lápide sai');
    await A.baixar();
    assert.deepStrictEqual(A.tem('7001'), ['pendente'], 'e volta pro outro aparelho também');

    /* ═══ 5 — os outros caminhos que deixavam IDs velhos pra trás ═══ */
    /* (a) "adicionar" UM pedido (a lista da consulta era [7002]) e depois a busca vazia */
    A.mundo._ultimoPedidoBling = doBling(7002);
    A.mundo.adicionarPedidoBling(7002); await A.assentar();
    assert.deepStrictEqual([A.envios(), (await noServidor()).pacotes], [[[true, [], ['7002']]], ['7001', '7002']], '(adicionar um pedido: confirmado só pra ele)');
    A.bling([]);
    await A.buscar();
    assert.deepStrictEqual(A.envios().map((x) => [x[0], x[1].sort(), x[2]]), [[true, ['7001', '7002'], []]], 'a busca vazia depois do "adicionar": a lista é a vazia DELA (antes ia o 7002 como "o Bling devolveu", e ele ficava no servidor)');
    assert.deepStrictEqual((await noServidor()).pacotes, [], 'e os dois saem do servidor');
    /* (b) a página CHEIA de um cartão (não confirma, mas guardava os 100 IDs) e depois a busca vazia */
    A.blingCartao(Array.from({ length: 100 }, (_, i) => doBling(7100 + i, { loja: { id: Number(LOJA_ML) } })));
    A.mundo.pullFromBlingMkt('ml'); await A.assentar();
    assert.deepStrictEqual([A.envios().map((x) => [x[0], x[2]]), (await noServidor()).pacotes.length], [[[false, []]], 100], '(a página cheia do cartão: os 100 entram sem confirmação — e sem lista)');
    A.bling([]);
    await A.buscar();
    const depois = A.envios();
    assert.deepStrictEqual([depois.length, depois[0][0], depois[0][1].length, depois[0][2]], [1, true, 100, []], 'a busca vazia depois da página cheia: as 100 remoções com a lista vazia (antes iam os 100 IDs, e nenhum saía)');
    assert.deepStrictEqual((await noServidor()).pacotes, [], 'e os 100 saem do servidor');

    /* ═══ 6 — o envio que FALHOU não perde a remoção; e confirmação sem a lista não é confirmação ═══ */
    A.bling([doBling(7003)]);
    await A.buscar(); A.envios();
    A.bling([]); A.falharPacotes(1);
    await A.buscar();
    assert.deepStrictEqual([A.envios(), A.fila(), (await noServidor()).pacotes], [[[true, ['7003'], []]], ['7003'], ['7003']], 'o servidor não gravou (500): a remoção FICA na fila do aparelho');
    await A.enviar();
    assert.deepStrictEqual([A.envios(), A.fila()], [[[false, [], []]], ['7003']], 'o envio comum não leva a fila (ela é de busca confirmada)');
    await A.buscar();   /* a busca seguinte (de novo vazia) confirma de novo — e leva a fila */
    assert.deepStrictEqual([A.envios(), A.fila(), await noServidor().then((x) => x.pacotes)], [[[true, ['7003'], []]], [], []], 'a busca completa seguinte leva a remoção, com a lista dela — e aí sai');
    /* quem chama "confirmado" sem entregar a lista da consulta não confirma nada (e avisa no console) */
    A.rodar('packages.push({id:7004,blingId:7004,numero:"N7004",etiqueta:"N7004",mkt:"ml",status:"pendente",date:todayStr(),colT:null,obs:""}); pkgsRemovidos=["7999"]; true;');
    A.mundo.syncToServer(true); await A.assentar();
    assert.deepStrictEqual([A.envios(), A.fila()], [[[false, [], []]], ['7999']], 'confirmação SEM a lista da consulta: vai como envio comum (nada confirmado, nada removido)');
    A.mundo.syncToServer(true, false, 'tudo'); await A.assentar();
    assert.deepStrictEqual(A.envios(), [[false, [], []]], 'e a lista tem que ser uma lista');
    A.mundo.syncToServer(false, false, ['7004']); await A.assentar();
    assert.deepStrictEqual(A.envios(), [[false, [], []]], 'lista sem confirmação: não vai (o envio comum não diz o que o Bling devolveu)');

    /* ═══ 7 — a lista COMPLETA com pedidos: os IDs são os dela (e a remoção de quem não veio) ═══ */
    A.rodar('pkgsRemovidos=[]; true;');
    A.bling([doBling(7005), doBling(7006), doBling(7007, { situacao: { id: 12, valor: 1 } })]);
    await A.buscar();
    assert.deepStrictEqual(A.envios().map((x) => [x[0], x[1], x[2].sort()]), [[true, ['7004'], ['7005', '7006']]], 'a busca com pedidos: confirmada com a lista DELA (só o que está em Verificado — o 7007, cancelado, não é "devolvido"), e quem não veio (7004) vai como remoção');
    assert.deepStrictEqual((await noServidor()).pacotes, ['7005', '7006']);
  } finally {
    fim = true;
    if (s) await s.parar();
    try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* pasta do teste */ }
  }
  console.log('ok — a confirmação e os IDs vêm da mesma consulta (Codex A228): a busca vazia manda a remoção com a lista vazia dela, o servidor remove o último pendente, ele sai dos dois aparelhos e só volta com nova confirmação real; adicionar um pedido e a página cheia do cartão não deixam IDs velhos; o envio que falhou não perde a remoção; confirmação sem lista não confirma');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
