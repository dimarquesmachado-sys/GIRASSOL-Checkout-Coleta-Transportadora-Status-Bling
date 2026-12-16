'use strict';
/* test/despacho-guardado.test.js — 16/12/2026, auditoria do Codex A220 ("O fechamento sem rede confirma a entrega antes de guardar
   o despacho"; item E4 da conferência, 2ª parte). O código do app DE VERDADE (public/01, 02, 03, 05 e 09, no mesmo escopo, como o
   navegador carrega), com um servidor de mentira no lugar do apiFetch e os temporizadores na mão do teste:
     · o fechamento GRAVA o despacho do lote no aparelho antes de mandar, e o aviso separa a entrega (no carro) do envio;
     · sem rede: o despacho fica guardado (com lote, pedidos e a identidade do bipe), e o aviso diz isso — nada de "sucesso";
     · o aparelho que recarregou (até no dia seguinte) reenvia o guardado e só o larga com o recibo do servidor (2xx);
     · o reenvio sem resposta não dispara o plano B de novo; o recibo de "já despachado" também larga;
     · a lista do Bling no dia seguinte não devolve pra "pendente" o pedido de um despacho guardado. */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const PUB = path.join(__dirname, '..', 'public');
const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo, text: async () => JSON.stringify(corpo) });
const vazar = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };

function aparelho(jaGuardado, extras) {
  const guardado = Object.assign({}, jaGuardado), chamadas = [], relogio = [], avisos = [], els = {};
  let responder = () => resp(200, {});
  const el = () => ({ classList: { remove() {}, add() {}, contains() { return false; } }, style: {}, value: '', innerHTML: '', textContent: '', disabled: false, scrollIntoView() {} });
  const mundo = {
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: (k) => (Object.prototype.hasOwnProperty.call(guardado, k) ? guardado[k] : null), setItem: (k, v) => { guardado[k] = String(v); }, removeItem: (k) => { delete guardado[k]; } },
    document: { getElementById: (id) => (els[id] = els[id] || el()) },
    setTimeout: (fn, ms) => { relogio.push({ fn, ms: ms || 0 }); return relogio.length; },
    clearTimeout() {},
    toast: (m, t) => avisos.push([m, t]), flash: (m, t) => avisos.push([m, t]),
    renderMktGrid() {}, updateBadge() {}, renderPkgList() {}, syncToServer() {}, detectNF() {},
    canceladosNoLote: () => [], pedidoCancelado: () => false, uploadLotePhotos() {}, closeColeta() {},
    apiFetch: (caminho, opc) => {
      const metodo = String((opc && opc.method) || 'GET');
      chamadas.push([metodo, caminho].concat(opc && opc.body ? [JSON.parse(opc.body)] : []));
      return Promise.resolve().then(() => responder(metodo, caminho));
    },
  };
  mundo.window = mundo;
  vm.createContext(mundo);
  for (const f of ['01-constantes.js', '02-state.js', '03-storage-helpers-som.js', '05-bling-api.js', '09-fotos-problemas-finalizar.js'].concat(extras || [])) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), mundo, { filename: f });
  vm.runInContext('var pkgsRemovidos=[], canceladosIds={}, ultimosIdsBling=[]; function getPkgsAtivos(){ return packages.filter(function(p){ return p.date===todayStr(); }); }', mundo);
  return { mundo, chamadas, relogio, avisos, guardado, els, responde: (f) => { responder = f; },
    rodar: (codigo) => { const v = vm.runInContext(codigo, mundo); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); },
    pendentes: () => JSON.parse(guardado.expv5_despachos_pendentes || '[]') };
}
const amanha = (d) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };

(async () => {
  /* ═══ 1 — fechou SEM REDE: a entrega vale, o despacho fica guardado e o aviso diz isso ═══ */
  let a = aparelho();
  const hoje = a.rodar('todayStr()');
  const P = (id, etq) => ({ id, blingId: id, numero: etq, etiqueta: etq, mkt: 'melhorenvio', status: 'pendente', date: hoje, colT: null, obs: '' });
  a.rodar('packages=' + JSON.stringify([P(81, 'E81'), P(82, 'E82')]) + '; activeMkt="melhorenvio"; colSession=["E81","E82"]; colSessionDate=todayStr(); problemaPkgs=[]; fotosVeiculo=["f1","f2","f3"];'
    + 'scans=' + JSON.stringify(['E81', 'E82'].map((e, i) => ({ etiqueta: e, mkt: 'melhorenvio', date: hoje, time: '10:0' + i, ts: 1000 + i, user: 'ana' }))) + ';');
  a.responde(() => { throw new Error('sem rede'); });
  a.mundo.finalizeColeta(true);
  const lote = a.rodar('scans.filter(function(s){return s.tipo==="lote";})[0].id');
  const idB = (e, i) => 'S_' + e + '_' + hoje + '_10:0' + i + '|' + (1000 + i);
  assert.deepStrictEqual(a.pendentes().map((x) => [x.lote, x.blingIds, x.bipes, x.dia]), [[lote, ['81', '82'], { 81: idB('E81', 0), 82: idB('E82', 1) }, hoje]],
    'Codex A220: o despacho do lote é GRAVADO no aparelho antes do envio (lote, pedidos, a identidade do bipe e o dia)');
  assert.ok(/^Entrega .*2 no carro ✓ · enviando o despacho/.test(a.avisos[0][0]) && !/servidor recebeu/.test(a.avisos[0][0]), 'o 1º aviso é a ENTREGA (no carro), com o envio ainda em andamento: ' + a.avisos[0][0]);
  await vazar();
  assert.ok(a.avisos.some((x) => /ficou GUARDADO neste aparelho/.test(x[0]) && x[1] === 'warn'), 'Codex A220: sem rede, o aviso do ENVIO diz que ficou guardado (não "sucesso")');
  assert.strictEqual(a.pendentes().length, 1, 'e continua guardado');
  assert.strictEqual(a.els.despPend.style.display, 'inline-block', 'o topo mostra quantos despachos esperam o servidor');
  assert.ok(/1 a enviar/.test(a.els.despPend.textContent), a.els.despPend.textContent);

  /* ═══ 2 — o celular fechou; abre NO DIA SEGUINTE: a lista do Bling não devolve o pedido pra pendente, e o reenvio larga com o recibo ═══ */
  const ontemGuardado = Object.assign({}, a.guardado);
  a = aparelho(ontemGuardado);
  const D1 = amanha(hoje);
  a.rodar('todayStr=function(){return ' + JSON.stringify(D1) + ';};packages=JSON.parse(localStorage.getItem("expv5_pkgs"));scans=JSON.parse(localStorage.getItem("expv5_scans"));');
  assert.deepStrictEqual(a.rodar('packages.map(function(p){return p.blingId+":"+p.status+":"+p.date;})'), ['81:coletado:' + hoje, '82:coletado:' + hoje], 'o aparelho volta com os coletados de ontem');
  const pedido = (id) => ({ id, numero: 'E' + id, situacao: { id: 24 }, data: D1, transporte: { volumes: [{ numeracao: 'TRK' + id }] } });
  a.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [pedido(81), pedido(82)] }) : resp(503, {})));
  a.mundo.pullFromBling(); await vazar();
  assert.deepStrictEqual(a.rodar('packages.filter(function(p){return p.blingId==81||p.blingId==82;}).map(function(p){return p.blingId+":"+p.status;}).sort()'), ['81:coletado', '82:coletado'],
    'Codex A220: no dia seguinte, o pedido do despacho guardado continua coletado (não volta pra pendente pra outra coleta)');
  assert.ok(!a.avisos.some((x) => /voltou para expedição/.test(x[0])), 'e sem o aviso de "voltou para expedição"');
  /* (PR #48, Codex) a poda do cache (SYNC_DIAS) já tirou o pacote daqui: a proteção vale mesmo sem ele — no pull geral e no do card */
  { const b = aparelho(ontemGuardado);
    b.rodar('todayStr=function(){return ' + JSON.stringify(D1) + ';};packages=[];scans=[];');
    b.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [pedido(81), pedido(82)] }) : resp(503, {})));
    const mkt = b.rodar('Object.keys(MKT_TO_LOJA)[0]');
    b.mundo.pullFromBlingMkt(mkt); await vazar();
    assert.deepStrictEqual(b.rodar('packages.filter(function(p){return p.blingId==81||p.blingId==82;}).length'), 0, '(PR #48) sem o pacote no cache: o pull do card não traz o pedido do despacho guardado como pendente');
    b.mundo.pullFromBling(); await vazar();
    assert.deepStrictEqual(b.rodar('packages.filter(function(p){return p.blingId==81||p.blingId==82;}).map(function(p){return p.blingId+":"+p.status;}).sort()'), ['81:coletado', '82:coletado'],
      '(PR #48) nem o pull geral: o pedido do despacho guardado entra como coletado, não pendente'); }
  /* (PR #48, Codex — 2ª revisão) OUTRO aparelho republicou o pedido como pendente de hoje (o fechamento daqui nunca chegou ao
     servidor): o download traz pendente e o pull também — aqui ele fica coletado */
  { const b = aparelho(ontemGuardado, ['12-sync-init.js']);
    b.rodar('todayStr=function(){return ' + JSON.stringify(D1) + ';};packages=[];scans=[];baseConfiavel=false;');
    const doServidorF = () => [81, 82].map((id) => ({ id, blingId: id, numero: 'E' + id, etiqueta: 'E' + id, mkt: 'melhorenvio', status: 'pendente', date: D1, obs: '' }));
    b.responde((m, c) => (c.indexOf('/sync/data') === 0 ? resp(200, { packages: doServidorF(), scans: [], removidos: [], retirados: [], completo: false })
      : c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [pedido(81), pedido(82)] }) : resp(503, {})));
    let ok = null; b.mundo.loadFromServer((x) => { ok = x; }); await vazar();
    assert.deepStrictEqual([ok, b.rodar('packages.map(function(p){return p.blingId+":"+p.status;}).sort()')], [true, ['81:coletado', '82:coletado']],
      '(PR #48) o pendente restaurado do servidor fica coletado aqui (o despacho dele está guardado)');
    b.mundo.pullFromBling(); await vazar();
    assert.deepStrictEqual(b.rodar('packages.filter(function(p){return p.blingId==81||p.blingId==82;}).map(function(p){return p.blingId+":"+p.status;}).sort()'), ['81:coletado', '82:coletado'], '(PR #48) e o pull não o devolve pra pendente');
    /* (PR #49, Codex) o pendente protegido no pull guarda os campos enriquecidos (volumes, códigos de bipe): se voltar pendente, a
       conferência dos volumes continua exigida; e o JÁ DESPACHADO da reconciliação também solta o pacote só-protegido */
    { const c3 = aparelho(ontemGuardado);
      c3.rodar('todayStr=function(){return ' + JSON.stringify(D1) + ';};scans=[];packages=' + JSON.stringify(doServidorF().map((p) => Object.assign(p, { qtdVolumes: 3, volumes: ['V1', 'V2', 'V3'], codigosBip: ['CB' + p.blingId] }))) + ';');
      c3.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [pedido(81), pedido(82)] }) : resp(503, {})));
      c3.mundo.pullFromBling(); await vazar();
      assert.deepStrictEqual(c3.rodar('packages.map(function(p){return [p.blingId,p.status,p.qtdVolumes,p.volumes.length,p.codigosBip[0]].join(":");}).sort()'), ['81:coletado:3:3:CB81', '82:coletado:3:3:CB82'],
        '(PR #49) protegido no pull, sem perder volumes nem códigos de bipe');
      c3.responde(() => resp(200, { ok: true, total: 0, invalidados: ['81'], ja_despachados: ['82'] }));
      c3.mundo.despacharNoServidor(['81', '82'], true, lote, {}); await vazar();
      assert.deepStrictEqual(c3.rodar('packages.map(function(p){return p.blingId+":"+p.status+":"+p.qtdVolumes;}).sort()'), ['81:pendente:3', '82:pendente:3'],
        '(PR #49) invalidado e já despachado: o só-protegido volta pendente, com os volumes'); }
    /* o pull com o pacote AINDA pendente no cache (antes de qualquer download): também fica coletado */
    const c2 = aparelho(ontemGuardado);
    c2.rodar('todayStr=function(){return ' + JSON.stringify(D1) + ';};scans=[];packages=' + JSON.stringify(doServidorF()) + ';');
    c2.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [pedido(81), pedido(82)] }) : resp(503, {})));
    c2.mundo.pullFromBling(); await vazar();
    assert.deepStrictEqual(c2.rodar('packages.map(function(p){return p.blingId+":"+p.status;}).sort()'), ['81:coletado', '82:coletado'], '(PR #48) o pendente do cache, no pull: fica coletado');
    /* (PR #49, Codex) outro aparelho fez uma coleta NOVA de verdade (mais recente): adotada no download, a marca da proteção antiga
       sai — a invalidação do lote antigo não desfaz a coleta nova */
    { const c4 = aparelho(ontemGuardado, ['12-sync-init.js']);
      c4.rodar('todayStr=function(){return ' + JSON.stringify(D1) + ';};scans=[];baseConfiavel=true;packages=' + JSON.stringify(doServidorF()) + ';protegerDespachosGuardados();');
      const novaColeta = doServidorF().map((p) => Object.assign(p, { status: 'coletado', colT: '15:00', colTs: Date.now() + 60000, obs: 'coleta nova' }));
      c4.responde((m, c) => (c.indexOf('/sync/data') === 0 ? resp(200, { packages: novaColeta, scans: [], removidos: [], retirados: [], completo: false }) : resp(503, {})));
      c4.mundo.loadFromServer(() => {}); await vazar();
      assert.deepStrictEqual([c4.rodar('liberarProtegidos(' + JSON.stringify(lote) + ',["81","82"])'), c4.rodar('packages.map(function(p){return p.status+":"+p.obs;})')], [0, ['coletado:coleta nova', 'coletado:coleta nova']],
        '(PR #49) a coleta nova adotada do servidor não volta pendente com a invalidação do lote antigo'); }
    /* (PR #49, Codex) a cópia protegida já foi pro servidor: liberada aqui, o download seguinte (o servidor ainda com o coletado da
       proteção) não a traz de volta — a liberação é a transição mais recente */
    { const c5 = aparelho(ontemGuardado, ['12-sync-init.js']);
      c5.rodar('todayStr=function(){return ' + JSON.stringify(D1) + ';};scans=[];baseConfiavel=true;packages=' + JSON.stringify(doServidorF()) + ';protegerDespachosGuardados();packages.forEach(function(p){p.colTs-=60000;});');   /* (a proteção foi há 1 min) */
      const copiaNoServidor = c5.rodar('packages');
      c5.rodar('receberDespachoPendente(' + JSON.stringify(lote) + ',["81","82"],true);0');   /* (o servidor invalidou: o registro sai) */
      assert.strictEqual(c5.rodar('liberarProtegidos(' + JSON.stringify(lote) + ',["81","82"])'), 2);
      c5.responde((m, c) => (c.indexOf('/sync/data') === 0 ? resp(200, { packages: copiaNoServidor, scans: [], removidos: [], retirados: [], completo: false }) : resp(503, {})));
      c5.mundo.loadFromServer(() => {}); await vazar();
      assert.deepStrictEqual(c5.rodar('packages.map(function(p){return p.status;})'), ['pendente', 'pendente'], '(PR #49) o download não desfaz a liberação (a cópia protegida do servidor é mais velha)'); }
    const livre = b.rodar('protegerDespachosGuardados([{blingId:99,status:"pendente"}])');
    assert.strictEqual(livre, 0, 'o pedido sem despacho guardado não é mexido'); }
  /* o reenvio sem resposta: fica guardado e NÃO dispara o plano B de novo */
  a.chamadas.length = 0; a.relogio.length = 0;
  a.responde(() => resp(503, {}));
  a.mundo.retomarDespachosPendentes(); await vazar();
  assert.deepStrictEqual(a.chamadas.filter((c) => c[1] === '/despachar'), [['POST', '/despachar', { blingIds: ['81', '82'], lote, bipes: { 81: idB('E81', 0), 82: idB('E82', 1) } }]], 'o guardado é reenviado com o MESMO lote e a mesma identidade dos bipes');
  assert.ok(a.pendentes().length === 1 && a.relogio.length === 0 && !a.chamadas.some((c) => /situacoes/.test(c[1])), 'sem recibo: continua guardado, e o reenvio não agenda o plano B de novo');
  /* dois reenvios ao mesmo tempo: um só vai */
  a.chamadas.length = 0;
  a.responde(() => new Promise(() => {}));
  a.mundo.retomarDespachosPendentes(); a.mundo.retomarDespachosPendentes(); await vazar();
  assert.strictEqual(a.chamadas.filter((c) => c[1] === '/despachar').length, 1, 'com um envio em andamento, o reenvio não manda o mesmo lote de novo');

  /* ═══ 3 — o recibo larga (inclusive o "já despachado" — o servidor não repete a operação) ═══ */
  a = aparelho(ontemGuardado);
  a.responde(() => resp(200, { ok: true, total: 0, naFila: 0, ja_despachados: ['81', '82'] }));
  a.mundo.retomarDespachosPendentes(); await vazar();
  assert.ok(a.pendentes().length === 0 && a.avisos.some((x) => /servidor recebeu o despacho guardado/.test(x[0])), 'Codex A220: com o recibo (mesmo de "já despachado"), o guardado sai do aparelho — e o aviso diz');
  assert.strictEqual(a.els.despPend.style.display, 'none', 'e o topo some');
  a = aparelho(ontemGuardado);
  a.responde(() => resp(400, { error: 'blingIds obrigatório' }));
  a.mundo.retomarDespachosPendentes(); await vazar();
  assert.ok(a.pendentes().length === 0 && a.relogio.length === 0, '400 (o envio nunca vai passar): larga, sem plano B');
  /* (PR #48, Codex) sem prazo de validade: o aparelho desligado por semanas ainda reenvia quando volta */
  a = aparelho(ontemGuardado);
  a.rodar('Date.now=(function(n){return function(){return n()+30*86400000;};})(Date.now);0');
  a.responde(() => resp(503, {}));
  a.mundo.retomarDespachosPendentes(); await vazar();
  assert.ok(a.rodar('despachosAEnviar().length') === 1 && a.chamadas.filter((c) => c[1] === '/despachar').length === 1, '(PR #48) o guardado há 30 dias continua guardado e é reenviado');

  /* ═══ 3b — (PR #48, Codex) o recibo é o da FILA do servidor: o pedido continua protegido até o Bling (a lista completa) confirmar ═══ */
  a = aparelho(ontemGuardado);
  a.rodar('todayStr=function(){return ' + JSON.stringify(D1) + ';};packages=JSON.parse(localStorage.getItem("expv5_pkgs"));scans=JSON.parse(localStorage.getItem("expv5_scans"));');
  a.responde(() => resp(200, { ok: true, total: 2, naFila: 2 }));
  a.mundo.retomarDespachosPendentes(); await vazar();
  assert.ok(a.pendentes().length === 1 && a.pendentes()[0].recebido > 0 && a.rodar('despachosAEnviar().length') === 0 && a.els.despPend.style.display === 'none',
    '(PR #48) com o recibo da fila: não é mais reenviado e sai do topo, mas o registro fica (recebido)');
  a.chamadas.length = 0;
  a.mundo.retomarDespachosPendentes(); await vazar();
  assert.strictEqual(a.chamadas.filter((c) => c[1] === '/despachar').length, 0, '(PR #48) o recebido não é reenviado pelo /despachar de fechamento');
  a.chamadas.length = 0;
  a.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [pedido(81), pedido(82)] }) : resp(200, { ok: true, total: 2 })));
  a.mundo.pullFromBling(); await vazar();
  assert.deepStrictEqual(a.rodar('packages.filter(function(p){return p.blingId==81||p.blingId==82;}).map(function(p){return p.blingId+":"+p.status;}).sort()'), ['81:coletado', '82:coletado'],
    '(PR #48, Codex) recebido pelo servidor e ainda em Verificado no Bling (a fila não terminou): o pedido continua coletado');
  assert.deepStrictEqual(a.chamadas.filter((c) => c[1] === '/despachar'), [['POST', '/despachar', { blingIds: ['81', '82'], reconciliacao: true, lote, bipes: { 81: idB('E81', 0), 82: idB('E82', 1) } }]],
    '(PR #48) e entra na reconciliação, com o lote e o bipe dele');
  /* o Bling despachou o 81 (saiu da lista completa): ele sai do registro; o 82 continua */
  a.rodar('window._reconciliouEm=Date.now();');
  a.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [pedido(82)] }) : resp(200, { ok: true })));
  a.mundo.pullFromBling(); await vazar();
  assert.deepStrictEqual(a.pendentes().map((x) => x.blingIds), [['82']], '(PR #48) o que o Bling confirmou (fora de Verificado na lista completa) sai do registro');
  /* a reconciliação diz que a operação do 82 já foi concluída (voltou pra Verificado depois: devolução de verdade) — deixa de proteger */
  a.rodar('window._reconciliouEm=0;');
  a.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [pedido(82)] }) : resp(200, { ok: true, total: 0, ja_despachados: ['82'] })));
  a.mundo.pullFromBling(); await vazar();
  assert.strictEqual(a.pendentes().length, 0, '(PR #48) operação já concluída no servidor: sai do registro (a devolução de verdade volta pra pendente na próxima lista)');
  a.mundo.pullFromBling(); await vazar();
  assert.deepStrictEqual(a.rodar('packages.filter(function(p){return p.blingId==82;}).map(function(p){return p.status;})'), ['pendente'], 'e volta');
  /* (PR #48, Codex) a operação INVALIDADA no servidor (o pedido saiu de Verificado e voltou): sai do registro e fica livre pra coleta nova */
  a = aparelho(ontemGuardado);
  a.responde(() => resp(200, { ok: true, total: 2 }));
  a.mundo.retomarDespachosPendentes(); await vazar();
  a.responde(() => resp(200, { ok: true, total: 0, naFila: 0, invalidados: ['81'] }));
  a.mundo.despacharNoServidor(['81', '82'], true, lote, {}); await vazar();
  assert.deepStrictEqual(a.pendentes().map((x) => x.blingIds), [['82']], '(PR #48) o invalidado pelo servidor sai do registro');
  a = aparelho(ontemGuardado);
  a.responde(() => resp(200, { ok: true, total: 1, invalidados: ['82'] }));
  a.mundo.retomarDespachosPendentes(); await vazar();
  assert.deepStrictEqual(a.pendentes().map((x) => x.blingIds), [['81']], '(PR #48) no reenvio do guardado também');
  /* (PR #48, 5ª revisão) o pacote que só estava coletado por causa da proteção (reconstruído sem cache) volta pendente quando o
     servidor invalida a operação — ou diz que ela é velha demais pra saber (`expirados`, com o aviso); o de coleta de verdade não */
  { const b = aparelho(ontemGuardado);
    b.rodar('todayStr=function(){return ' + JSON.stringify(D1) + ';};packages=[];scans=[];');
    b.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [pedido(81), pedido(82)] }) : resp(503, {})));
    b.mundo.pullFromBling(); await vazar();
    assert.deepStrictEqual(b.rodar('packages.map(function(p){return p.blingId+":"+p.status+":"+p.protegidoDespacho;}).sort()'), ['81:coletado:' + lote, '82:coletado:' + lote], 'reconstruído: coletado pela proteção (com a marca)');
    b.mundo.pullFromBling(); await vazar();   /* (PR #49, Codex) um 2º pull no mesmo dia: a marca atravessa o merge */
    assert.deepStrictEqual(b.rodar('packages.map(function(p){return p.blingId+":"+p.status+":"+p.protegidoDespacho;}).sort()'), ['81:coletado:' + lote, '82:coletado:' + lote], '(PR #49) o 2º pull do dia mantém a marca da proteção');
    b.responde(() => resp(200, { ok: true, total: 0, invalidados: ['81'], expirados: ['82'] }));
    b.mundo.despacharNoServidor(['81', '82'], true, lote, {}); await vazar();
    assert.deepStrictEqual([b.rodar('packages.map(function(p){return p.blingId+":"+p.status;}).sort()'), b.pendentes().length], [['81:pendente', '82:pendente'], 0],
      '(PR #48, 5ª revisão) invalidado / expirado: o registro sai e o pacote reconstruído volta pendente — livre pra coleta nova');
    assert.ok(b.avisos.some((x) => /Despacho antigo .*NÃO reenviado \(1 pedido/.test(x[0]) && x[1] === 'err'), '(PR #48) o expirado avisa pra conferir no Bling');
    b.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [pedido(81), pedido(82)] }) : resp(503, {})));
    b.mundo.pullFromBling(); await vazar();
    assert.deepStrictEqual(b.rodar('packages.map(function(p){return p.blingId+":"+p.status;}).sort()'), ['81:pendente', '82:pendente'], 'e o pull seguinte não o prende de novo');
    /* a coleta de verdade (o fechamento) tira a marca: a invalidação velha não a desfaz */
    b.rodar('packages[0].protegidoDespacho=' + JSON.stringify(lote) + ';activeMkt="melhorenvio";colSession=[packages[0].etiqueta];colSessionDate=todayStr();problemaPkgs=[];encerrandoParcial=true;fotosVeiculo=["a","b","c"];packages[0].mkt="melhorenvio";'
      + 'scans=[{etiqueta:packages[0].etiqueta,mkt:"melhorenvio",date:todayStr(),time:"12:00",ts:5000,user:"ana"}];');
    b.responde(() => resp(200, { ok: true, total: 1 }));
    b.mundo.finalizeColeta(true); await vazar();
    assert.strictEqual(b.rodar('liberarProtegidos(' + JSON.stringify(lote) + ',[String(packages[0].blingId)])'), 0, '(PR #48) a coleta de verdade não volta pendente por uma invalidação da proteção antiga'); }
  /* nada em Verificado (lista completa vazia): os recebidos saem */
  a = aparelho(ontemGuardado);
  a.responde(() => resp(200, { ok: true, total: 2 }));
  a.mundo.retomarDespachosPendentes(); await vazar();
  a.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [] }) : resp(200, {})));
  a.mundo.pullFromBling(); await vazar();
  assert.strictEqual(a.pendentes().length, 0, '(PR #48) a lista completa sem nada em Verificado confirma os recebidos');
  a = aparelho(ontemGuardado);   /* o AINDA NÃO RECEBIDO não sai pela lista do Bling: só o recibo do servidor larga */
  a.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [] }) : resp(503, {})));
  a.mundo.pullFromBling(); await vazar();
  assert.strictEqual(a.rodar('despachosAEnviar().length'), 1, 'o despacho ainda sem recibo continua guardado mesmo com o pedido fora de Verificado');

  /* ═══ 4 — COM rede: o recibo vem na hora e nada fica guardado ═══ */
  a = aparelho();
  a.rodar('packages=' + JSON.stringify([P(91, 'E91')]) + '; activeMkt="melhorenvio"; colSession=["E91"]; colSessionDate=todayStr(); problemaPkgs=[]; fotosVeiculo=["f1","f2","f3"];'
    + 'scans=' + JSON.stringify([{ etiqueta: 'E91', mkt: 'melhorenvio', date: hoje, time: '11:00', ts: 2000, user: 'ana' }]) + ';');
  a.responde(() => resp(200, { ok: true, total: 1 }));
  a.mundo.finalizeColeta(true); await vazar();
  assert.ok(a.rodar('despachosAEnviar().length') === 0 && a.pendentes().length === 1 && a.avisos.some((x) => /Envio: o servidor recebeu o despacho de 1 pedido/.test(x[0])) && a.relogio.length === 0, 'com rede: o recibo vem na hora (não é reenviado; fica só a proteção até o Bling confirmar), o aviso do envio vem separado, e nada de plano B');

  /* (o topo do app tem o lugar do aviso) */
  assert.ok(/id="despPend"/.test(fs.readFileSync(path.join(PUB, 'index.html'), 'utf8')), 'o index.html tem o aviso dos despachos guardados');
  console.log('ok — despacho guardado (Codex A220): grava antes de enviar, larga só com o recibo, reenvia depois da meia-noite sem repetir o plano B, e o pedido não volta pra pendente');
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
