'use strict';
/* test/despacho-no-aparelho.test.js — O DESPACHO, NO APARELHO (13/12 — revisao do Codex no PR 41).
   O codigo do app DE VERDADE (public/01, 02, 03, 05 e 09, carregados como o navegador carrega: no mesmo escopo global), com
   um servidor de mentira no lugar do apiFetch (anota cada chamada e responde o que o teste mandar) e os temporizadores na mao
   do teste. O que o servidor faz com isso esta em test/despacho-confere-o-pedido.test.js.
     · o fechamento do lote manda os pedidos pro /despachar SEM a marca; a RECONCILIACAO do pullFromBling (o pedido "coletado"
       hoje que o Bling ainda mostra em Verificado) manda COM `reconciliacao: true` — e o servidor que invalidou o despacho nao
       o traz de volta; so o coletado de HOJE entra, e uma vez a cada 8 min; e ela diz DE QUE LOTE e a coleta de cada pedido
       (o lote do bipe de HOJE — nao o de ontem; um envio por lote; sem o bipe neste aparelho, vai sem o lote): e por ele
       que o servidor deixa passar a coleta NOVA do pedido cujo despacho antigo foi invalidado;
     · o FECHAMENTO DO LOTE (finalizeColeta) manda so os pacotes do lote — o que virou problema nao vai —, SEM a marca e COM o id
       do lote (o servidor guarda de que lote e cada despacho); o plano B dele leva o mesmo lote na URL;
     · o plano B (o /despachar nao respondeu: o app muda o pedido ele mesmo, pelo proxy) leva a mesma marca na URL (e o lote
       junto, quando a reconciliacao o diz); o pedido que a lista do aparelho diz cancelado nao vai;
     · no plano B, 409 = o servidor RECUSOU de vez (cancelado, ou saiu de Verificado): nao insiste; 503 = nao deu pra ler agora:
       segue a tabela de esperas (ou o prazo da pausa, sem gastar tentativa) ate desistir. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PUB = path.join(__dirname, '..', 'public');
const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo, text: async () => JSON.stringify(corpo) });
const vazar = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };

function aparelho(extras, jaGuardado) {   /* (extras: mais arquivos do app, depois destes — ex.: o 12, pro loadFromServer; jaGuardado: o armazenamento de um aparelho que recarregou) */
  const guardado = Object.assign({}, jaGuardado), chamadas = [], relogio = [], avisos = [];
  let responder = () => resp(200, {});
  const el = () => ({ classList: { remove() {}, add() {}, contains() { return false; } }, style: {}, value: '', innerHTML: '', disabled: false, scrollIntoView() {} });
  const mundo = {
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: (k) => (Object.prototype.hasOwnProperty.call(guardado, k) ? guardado[k] : null), setItem: (k, v) => { guardado[k] = String(v); }, removeItem: (k) => { delete guardado[k]; } },
    document: { getElementById: () => el() },
    setTimeout: (fn, ms) => { relogio.push({ fn, ms: ms || 0 }); return relogio.length; },
    clearTimeout() {},
    toast: (m, t) => avisos.push([m, t]), flash: (m, t) => avisos.push([m, t]),
    renderMktGrid() {}, updateBadge() {}, renderPkgList() {}, syncToServer() {}, detectNF() {},
    /* (o que o fechamento do lote chama dos outros arquivos do app: 06, 08 e 12) */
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
  /* (o que os outros arquivos do app declaram e estes usam) */
  vm.runInContext('var pkgsRemovidos=[], canceladosIds={}, ultimosIdsBling=[]; function getPkgsAtivos(){ return packages.filter(function(p){ return p.date===todayStr(); }); }', mundo);
  return { mundo, chamadas, relogio, avisos, guardado, responde: (f) => { responder = f; },
    rodar: (codigo) => { const v = vm.runInContext(codigo, mundo); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); },
    /* roda o que o app agendou ate aqui (na ordem), e devolve de quanto era cada espera */
    passar: async () => { const agora = relogio.splice(0); for (const t of agora) { t.fn(); await vazar(); } return agora.map((t) => t.ms); } };
}
const DESP = '/bling/pedidos/vendas/%/situacoes/743515';
const patch = (id, rec, lote) => ['PATCH', DESP.replace('%', id) + (rec ? '?reconciliacao=1' + (lote ? '&lote=' + lote : '') : lote ? '?lote=' + lote : '')];

(async () => {
  /* ═══ 1 — o fechamento do lote manda SEM a marca; a reconciliacao, COM ═══ */
  let a = aparelho();
  a.responde(() => resp(200, { ok: true, total: 2 }));
  a.mundo.despacharNoServidor(['11', '12']);
  await vazar();
  a.mundo.despacharNoServidor(['13'], true);
  await vazar();
  a.mundo.despacharNoServidor(['14'], 'sim');   /* (so o `true` e a marca) */
  await vazar();
  a.mundo.despacharNoServidor(['15'], false, 'lote_ml_555');   /* (o fechamento do lote: com o lote dele) */
  await vazar();
  a.mundo.despacharNoServidor(['16'], true, 'lote_ml_555');   /* (a reconciliacao que sabe o lote da coleta: a marca E o lote) */
  await vazar();
  assert.deepStrictEqual([a.chamadas, a.relogio.length], [[['POST', '/despachar', { blingIds: ['11', '12'] }], ['POST', '/despachar', { blingIds: ['13'], reconciliacao: true }], ['POST', '/despachar', { blingIds: ['14'] }],
    ['POST', '/despachar', { blingIds: ['15'], lote: 'lote_ml_555' }], ['POST', '/despachar', { blingIds: ['16'], reconciliacao: true, lote: 'lote_ml_555' }]], 0],
    'o lote manda sem a marca e com o lote dele (e coleta nova); a reconciliacao manda com a marca — e com o lote da coleta, quando sabe; o servidor respondeu: nada de plano B');

  /* ═══ 2 — o /despachar NAO respondeu: o plano B (o PATCH pelo proxy), um pedido a cada 1,2 s — menos o que a lista do aparelho
     diz cancelado. A marca da reconciliacao vai junto na URL ═══ */
  a = aparelho();
  a.rodar("canceladosIds['22']=1;");
  a.responde((m, c) => (c === '/despachar' ? resp(500, { ok: false }) : resp(200, {})));
  a.mundo.despacharNoServidor(['21', '22', '23']);
  await vazar();
  assert.deepStrictEqual(a.relogio.map((t) => t.ms), [0, 1200], 'dois pedidos agendados (o cancelado ficou de fora), um a cada 1,2 s');
  await a.passar();
  assert.deepStrictEqual([a.chamadas.slice(1), a.relogio.length], [[patch('21'), patch('23')], 0], 'o plano B do lote: sem a marca; deu certo, nao agenda mais nada');
  a = aparelho();
  a.responde((m, c) => (c === '/despachar' ? resp(503, {}) : resp(200, {})));
  a.mundo.despacharNoServidor(['31'], true);
  await vazar(); await a.passar();
  assert.deepStrictEqual(a.chamadas.slice(1), [patch('31', true)], 'o plano B da reconciliacao: COM a marca (o servidor nao traz de volta o despacho invalidado)');
  a = aparelho();
  a.responde((m, c) => (c === '/despachar' ? resp(503, {}) : resp(200, {})));
  a.mundo.despacharNoServidor(['35'], true, 'lote_ml_556');
  await vazar(); await a.passar();
  assert.deepStrictEqual(a.chamadas.slice(1), [patch('35', true, 'lote_ml_556')], 'o plano B da reconciliacao que sabe o lote: a marca E o lote na URL');
  /* o plano B do fechamento do lote leva o LOTE dele (o servidor nao deixa voltar a operacao desse lote que ele ja invalidou) */
  a = aparelho();
  a.responde((m, c) => (c === '/despachar' ? resp(503, {}) : resp(200, {})));
  a.mundo.despacharNoServidor(['33', '34'], false, 'lote_ml_555');
  await vazar(); await a.passar();
  assert.deepStrictEqual(a.chamadas.slice(1), [patch('33', false, 'lote_ml_555'), patch('34', false, 'lote_ml_555')], 'o plano B do lote: com o lote');
  /* a rede caiu no /despachar (o apiFetch rejeita): plano B do mesmo jeito */
  a = aparelho();
  a.responde((m, c) => { if (c === '/despachar') throw new Error('sem rede'); return resp(200, {}); });
  a.mundo.despacharNoServidor(['32']);
  await vazar(); await a.passar();
  assert.deepStrictEqual(a.chamadas.slice(1), [patch('32')]);

  /* ═══ 3 — no plano B, 409 = RECUSADO de vez pelo servidor (cancelado, ou saiu de Verificado): nao insiste ═══ */
  a = aparelho();
  a.responde((m, c) => (c === '/despachar' ? resp(500, {}) : resp(409, { error: 'pedido CANCELADO no Bling — não foi despachado', recusado: true })));
  a.mundo.despacharNoServidor(['41']);
  await vazar(); await a.passar();
  assert.deepStrictEqual([a.chamadas.slice(1), a.relogio.length], [[patch('41')], 0], '409: uma tentativa so — insistir so gastaria leitura no Bling');

  /* ═══ 4 — 503 = o servidor nao conseguiu ler o pedido agora: tenta de novo pela tabela (20 s, 1 min, 3 min, 7 min) e desiste ═══ */
  a = aparelho();
  a.responde((m, c) => (c === '/despachar' ? resp(500, {}) : resp(503, { error: 'o Bling não devolveu o pedido antes de despachar: 503', pendente: true })));
  a.mundo.despacharNoServidor(['51']);
  await vazar();
  const esperas = [];
  for (let i = 0; i < 8 && a.relogio.length; i++) esperas.push((await a.passar())[0]);
  assert.deepStrictEqual([esperas, a.chamadas.slice(1).length, a.relogio.length], [[0, 20000, 60000, 180000, 420000], 5, 0], '5 tentativas ao todo, pelas esperas da tabela, e para');
  /* a pausa do freio (o servidor diz quanto falta): espera o prazo + 5 s, sem gastar tentativa */
  a = aparelho();
  let n = 0;
  a.responde((m, c) => { if (c === '/despachar') return resp(500, {}); n++; return n <= 2 ? resp(503, { error: 'Bling em pausa por limite de requisições', pausaSegundos: 90 }) : resp(200, {}); });
  a.mundo.despacharNoServidor(['52']);
  await vazar();
  const e2 = [];
  for (let i = 0; i < 8 && a.relogio.length; i++) e2.push((await a.passar())[0]);
  assert.deepStrictEqual([e2, a.chamadas.slice(1)], [[0, 95000, 95000], [patch('52'), patch('52'), patch('52')]], 'em pausa: espera o prazo informado e tenta de novo');

  /* ═══ 5 — A RECONCILIACAO do pullFromBling: o pedido "coletado" HOJE que o Bling ainda mostra em Verificado (24) e reenviado
     COM a marca; o coletado em dia anterior volta pra pendente (nao e reenviado); e so uma vez a cada 8 min. Cada um vai com o
     LOTE do bipe dele de HOJE (um envio por lote); o que nao tem o bipe com o lote neste aparelho vai sem ═══ */
  a = aparelho();
  const hoje = a.rodar('todayStr()');
  const ontem = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const pacote = (id, status, date) => ({ id, blingId: id, numero: 'N' + id, etiqueta: 'N' + id, mkt: 'melhorenvio', status, date, colT: '10:00', colTs: Date.now() - 3600000, numeracao: 'TRK' + id, nf: '1' });
  a.rodar('packages=' + JSON.stringify([pacote(71, 'coletado', hoje), pacote(72, 'pendente', hoje), pacote(73, 'coletado', ontem), pacote(74, 'problema', hoje), pacote(75, 'coletado', hoje), pacote(76, 'coletado', hoje), pacote(77, 'coletado', hoje)]) + ';');
  /* os bipes: o 71 foi bipado ONTEM num lote (o despacho de ontem) e HOJE em outro; o 77 no mesmo lote de hoje do 71; o 75 em
     outro lote; o 76 tem o bipe de hoje ainda SEM lote neste aparelho (e um de outra etiqueta, com lote, que nao e dele) */
  const bipe = (id, date, loteId) => Object.assign({ etiqueta: 'N' + id, mkt: 'melhorenvio', date, time: '10:00', ts: 1000 + id, user: 'ana' }, loteId ? { loteId } : {});
  a.rodar('scans=' + JSON.stringify([bipe(71, ontem, 'lote_melhorenvio_099'), bipe(71, hoje, 'lote_melhorenvio_111'), bipe(75, hoje, 'lote_melhorenvio_222'), bipe(76, hoje), bipe(760, hoje, 'lote_melhorenvio_333'), bipe(77, hoje, 'lote_melhorenvio_111'),
    { tipo: 'lote', id: 'lote_melhorenvio_111', mkt: 'melhorenvio', date: hoje, time: '10:05', qtd: 2 }]) + ';');
  const pedido = (id) => ({ id, numero: 'N' + id, situacao: { id: 24 }, data: hoje, transporte: { volumes: [{ numeracao: 'TRK' + id }] } });
  a.responde((m, c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24') === 0 ? resp(200, { data: [pedido(71), pedido(72), pedido(73), pedido(74), pedido(75), pedido(76), pedido(77)] }) : resp(200, { ok: true, total: 1 })));
  a.mundo.pullFromBling();
  await vazar();
  const despachos = () => a.chamadas.filter((c) => c[1] === '/despachar');
  /* (Codex #42) com a identidade do bipe de cada coleta — o do lote; o sem lote vai sem */
  const idR = (id) => 'S_N' + id + '_' + hoje + '_10:00|' + (1000 + id);
  const RECONCILIACAO = [['POST', '/despachar', { blingIds: [71, 77], reconciliacao: true, lote: 'lote_melhorenvio_111', bipes: { 71: idR(71), 77: idR(77) } }], ['POST', '/despachar', { blingIds: [75], reconciliacao: true, lote: 'lote_melhorenvio_222', bipes: { 75: idR(75) } }],
    ['POST', '/despachar', { blingIds: [76], reconciliacao: true }]];
  assert.deepStrictEqual(despachos(), RECONCILIACAO, 'so o coletado de HOJE ainda em Verificado, COM a marca — um envio por lote, com o lote do bipe de HOJE (o de ontem nao); o sem lote vai sem');
  assert.deepStrictEqual(a.rodar('packages.filter(function(p){return p.date===todayStr();}).map(function(p){return p.blingId+":"+p.status;}).sort()'), ['71:coletado', '72:pendente', '73:pendente', '74:problema', '75:coletado', '76:coletado', '77:coletado'],
    'o de hoje continua coletado; o de ontem que ainda esta em Verificado voltou pra pendente (e por isso nao foi reenviado)');
  a.mundo.pullFromBling();
  await vazar();
  assert.strictEqual(despachos().length, 3, 'outra busca logo depois: nao reenvia (uma vez a cada 8 min)');
  a.rodar('window._reconciliouEm=Date.now()-9*60*1000;');
  a.mundo.pullFromBling();
  await vazar();
  assert.deepStrictEqual(despachos().slice(3), RECONCILIACAO, 'passados os 8 min: reenvia, de novo com a marca e o lote de cada um');

  /* ═══ 6 — O FECHAMENTO DO LOTE (finalizeColeta): os pacotes do lote viram "coletado" e vao pro /despachar SEM a marca — e coleta
     nova (e isso que deixa o servidor despachar o pedido cujo despacho antigo foi invalidado). O que virou problema nao vai ═══ */
  a = aparelho();
  const P = (id, etq) => ({ id, blingId: id, numero: etq, etiqueta: etq, mkt: 'melhorenvio', status: 'pendente', date: hoje, colT: null, obs: '' });
  a.rodar('packages=' + JSON.stringify([P(81, 'E81'), P(82, 'E82'), P(83, 'E83')]) + '; activeMkt="melhorenvio"; colSession=["E81","E82","E83"]; problemaPkgs=["E83"]; fotosVeiculo=["f1","f2","f3"];'
    + 'scans=' + JSON.stringify(['E81', 'E82', 'E83'].map((e, i) => ({ etiqueta: e, mkt: 'melhorenvio', date: hoje, time: '10:0' + i, ts: 1000 + i, user: 'ana' }))) + ';');
  a.responde(() => resp(200, { ok: true, total: 2 }));
  a.mundo.finalizeColeta();
  await vazar();
  const doLote = a.rodar('scans.filter(function(s){return s.tipo==="lote";}).map(function(s){return s.id;})');
  assert.deepStrictEqual([doLote.length, /^lote_melhorenvio_\d+$/.test(doLote[0])], [1, true], 'o lote fechado: ' + JSON.stringify(doLote));
  const idB = (e, i) => 'S_' + e + '_' + hoje + '_10:0' + i + '|' + (1000 + i);
  assert.deepStrictEqual(a.chamadas.filter((c) => c[1] === '/lote/validar'), [['POST', '/lote/validar', { bipes: [idB('E81', 0), idB('E82', 1), idB('E83', 2)] }]], '14/12: antes de fechar, o servidor confere os bipes do lote');
  assert.deepStrictEqual(a.chamadas.filter((c) => c[1] === '/despachar'), [['POST', '/despachar', { blingIds: [81, 82], lote: doLote[0], bipes: { 81: idB('E81', 0), 82: idB('E82', 1) } }]], 'o lote: os dois entregues, sem a marca e com o id DESTE lote (e a identidade do bipe de cada um); o do problema ficou de fora');
  assert.deepStrictEqual(a.rodar('packages.map(function(p){return p.etiqueta+":"+p.status;})'), ['E81:coletado', 'E82:coletado', 'E83:problema']);
  assert.deepStrictEqual(a.rodar('scans.filter(function(s){return s.tipo!=="lote";}).map(function(s){return s.loteId;})'), [doLote[0], doLote[0], doLote[0]], 'e os bipes ganharam o mesmo lote');
  /* ═══ 6b — (15/12, auditoria do Codex A204: "Reiniciar a tela perde o problema e manda o pacote retido para despacho") A
     RETENCAO SOBREVIVE A RECARREGAR. Marcou o E92 com problema, a tela recarregou (o aparelho volta so com o que guardou),
     restaurou a coleta, abriu o fechamento (sem foto: antes, isso zerava os problemas) e fechou: o E92 nao vai pro despacho ═══ */
  {
    const COLETA = ['06-render-coleta.js', '08-scan-etiquetas.js'];
    /* (o que os arquivos de fora destes declaram — camera, cronometro, tela — e aqui nao importa: so o que ainda nao existe) */
    const FORA = ['setInterval', 'clearInterval', 'stopCamera', 'startCamera', 'clearColetaTimer', 'startColetaTimer', 'pullFromBlingMkt', 'renderProgress', 'renderFotosVeiculo', 'renderHist', 'renderDia'];
    const aparelhoColeta = (g) => { const z = aparelho(COLETA, g); z.rodar(FORA.map((f) => 'if(typeof ' + f + '!=="function") window.' + f + '=function(){};').join('') + 'true;'); return z; };
    const agoraTs = Date.now();
    const P9 = (id, etq) => ({ id, blingId: id, numero: etq, etiqueta: etq, mkt: 'melhorenvio', status: 'pendente', date: hoje, colT: null, obs: '' });
    const b1 = aparelhoColeta();
    b1.rodar('currentUser="ana"; packages=' + JSON.stringify([P9(91, 'E91'), P9(92, 'E92')]) + '; activeMkt="melhorenvio"; colSession=["E91","E92"];'
      + 'scans=' + JSON.stringify(['E91', 'E92'].map((e, i) => ({ etiqueta: e, mkt: 'melhorenvio', date: hoje, time: '11:0' + i, ts: agoraTs - 60000 + i, user: 'ana' }))) + '; svScans(); sv("expv5_pkgs",packages); salvarSessaoColeta();');
    b1.mundo.addProblema('E92');
    assert.deepStrictEqual(JSON.parse(b1.guardado.expv5_sessao_coleta).problemas, ['E92'], 'a retencao e guardada na hora de marcar');
    /* recarregou: o aparelho novo so tem o que o anterior guardou */
    const b2 = aparelhoColeta(b1.guardado);
    b2.rodar('currentUser="ana"; packages=ld("expv5_pkgs",[]); scans=ld("expv5_scans",[]);');   /* (o que o init do app faz ao abrir — 12-sync-init) */
    assert.strictEqual(b2.mundo.restaurarSessaoColeta(), true, 'a coleta foi restaurada');
    await b2.passar();
    assert.deepStrictEqual([b2.rodar('colSession.slice().sort()'), b2.rodar('problemaPkgs.slice()')], [['E91', 'E92'], ['E92']], 'recarregou: os bipes E o problema voltaram');
    b2.mundo.showConfirm();
    assert.deepStrictEqual(b2.rodar('problemaPkgs.slice()'), ['E92'], 'abrir o fechamento sem foto nao apaga a retencao');
    b2.rodar('fotosVeiculo=["f1","f2","f3"];');
    b2.responde(() => resp(200, { ok: true, total: 1 }));
    b2.mundo.finalizeColeta();
    await vazar();
    assert.deepStrictEqual(b2.chamadas.filter((c) => c[1] === '/despachar').map((c) => c[2].blingIds), [[91]], 'fechou depois de recarregar: so o E91 vai pro despacho — o retido fica (o caso do Codex)');
    /* o que NAO muda: tirar o problema (delProblema) tambem fica guardado, e a coleta nova comeca sem problema */
    const b3 = aparelhoColeta(b1.guardado);
    b3.rodar('currentUser="ana"; packages=ld("expv5_pkgs",[]); scans=ld("expv5_scans",[]);'); b3.mundo.restaurarSessaoColeta(); await b3.passar();
    b3.mundo.delProblema('E92');
    assert.deepStrictEqual(JSON.parse(b3.guardado.expv5_sessao_coleta).problemas, [], 'tirar o problema tambem fica guardado');
    /* e a retencao guardada de OUTRA coleta (outro card, ou de outro dia) nao vem pra esta */
    for (const outra of [{ mkt: 'ml' }, { date: '2020-01-01' }]) {
      const g = Object.assign({}, b1.guardado, { expv5_sessao_coleta: JSON.stringify(Object.assign(JSON.parse(b1.guardado.expv5_sessao_coleta), outra)) });
      const b4 = aparelhoColeta(g);
      b4.rodar('currentUser="ana"; packages=ld("expv5_pkgs",[]); scans=ld("expv5_scans",[]);'); b4.mundo.restaurarSessaoColeta(); await b4.passar();
      assert.deepStrictEqual(b4.rodar('problemaPkgs.slice()'), [], 'a retencao de outra coleta nao vale aqui: ' + JSON.stringify(outra));
    }
  }

  /* ═══ 7 — (14/12, revisao do Codex de 14/12) O PACOTE TIRADO DO LOTE EM OUTRO APARELHO. O caso dele: o A tirou o pacote; o B,
     com a copia velha (o download falhou), fechava o lote — contava a entrega e o pedido ia pra Despachado ═══ */
  const montarLote = (b) => {
    b.rodar('packages=' + JSON.stringify([P(91, 'E91'), P(92, 'E92'), P(93, 'E93')]) + '; activeMkt="melhorenvio"; colSession=["E91","E92","E93"]; problemaPkgs=[]; fotosVeiculo=["f1","f2","f3"];'
      + 'scans=' + JSON.stringify(['E91', 'E92', 'E93'].map((e, i) => ({ etiqueta: e, mkt: 'melhorenvio', date: hoje, time: '11:0' + i, ts: 2000 + i, user: 'ana' }))) + ';');
  };
  const id9 = (e, i) => 'S_' + e + '_' + hoje + '_11:0' + i + '|' + (2000 + i);
  /* 7a — o servidor diz que o bipe do E92 foi retirado: o lote NAO fecha; o E92 sai do lote daqui, com o aviso; nada vai pro /despachar */
  a = aparelho();
  montarLote(a);
  a.responde((m, c) => (c === '/lote/validar' ? resp(200, { ok: true, retirados: [id9('E92', 1)] }) : resp(200, { ok: true, total: 2 })));
  a.mundo.finalizeColeta();
  await vazar();
  assert.deepStrictEqual([a.rodar('scans.filter(function(s){return s.tipo==="lote";}).length'), a.chamadas.filter((c) => c[1] === '/despachar').length, a.rodar('colSession'),
    a.rodar('packages.map(function(p){return p.etiqueta+":"+p.status;})'), a.rodar('scans.map(function(s){return s.etiqueta;})')],
    [0, 0, ['E91', 'E93'], ['E91:pendente', 'E92:pendente', 'E93:pendente'], ['E91', 'E93']], 'o lote nao fecha sobre o pacote tirado em outro aparelho');
  assert.deepStrictEqual(a.avisos, [['⚠ Lote NÃO fechado: E92 foi tirado deste lote em outro aparelho — confira e feche de novo (pra mandar, bipe de novo)', 'err']], 'um aviso so, com o pedido');
  /* o toque seguinte (o lote como ficou: o E92 agora falta) — so fecha com o encerramento parcial, como qualquer pacote que falta */
  a.responde((m, c) => (c === '/lote/validar' ? resp(200, { ok: true, retirados: [] }) : resp(200, { ok: true, total: 2 })));
  a.rodar('encerrandoParcial=true;');
  a.mundo.finalizeColeta();
  await vazar();
  assert.deepStrictEqual(a.chamadas.filter((c) => c[1] === '/despachar').map((c) => c[2].blingIds), [[91, 93]], 'fechado de novo, sem o tirado');
  /* 7b — dois toques seguidos enquanto o servidor confere: uma conferencia so (e um lote so) */
  a = aparelho();
  montarLote(a);
  a.responde((m, c) => (c === '/lote/validar' ? resp(200, { ok: true, retirados: [] }) : resp(200, { ok: true, total: 3 })));
  a.mundo.finalizeColeta(); a.mundo.finalizeColeta();
  await vazar();
  assert.deepStrictEqual([a.chamadas.filter((c) => c[1] === '/lote/validar').length, a.rodar('scans.filter(function(s){return s.tipo==="lote";}).length')], [1, 1], 'um toque a mais nao confere nem fecha duas vezes');
  /* 7c — sem resposta do servidor (sem rede; ou 6 s sem resposta): fecha como antes — quem barra e o servidor, depois */
  a = aparelho();
  montarLote(a);
  a.responde((m, c) => { if (c === '/lote/validar') throw new Error('sem rede'); return resp(200, { ok: true, total: 3 }); });
  a.mundo.finalizeColeta();
  await vazar();
  assert.strictEqual(a.rodar('scans.filter(function(s){return s.tipo==="lote";}).length'), 1, 'sem rede: o lote fecha');
  a = aparelho();
  montarLote(a);
  a.responde((m, c) => (c === '/lote/validar' ? new Promise(() => {}) : resp(200, { ok: true, total: 3 })));
  a.mundo.finalizeColeta();
  await vazar();
  assert.strictEqual(a.rodar('scans.filter(function(s){return s.tipo==="lote";}).length'), 0, 'esperando o servidor: ainda nao fechou');
  const prazo = a.relogio.find((t) => t.ms === 6000);
  assert.ok(prazo, 'o prazo de 6 s');
  prazo.fn(); await vazar();
  assert.strictEqual(a.rodar('scans.filter(function(s){return s.tipo==="lote";}).length'), 1, '6 s sem resposta: fecha');
  /* 7d — o lote fechou (sem rede na conferencia) e o /despachar RECUSOU o E92 (o bipe dele tinha sido retirado): ele volta pra
     pendente aqui, o bipe velho (com o lote) sai e o aviso diz qual */
  a = aparelho();
  montarLote(a);
  a.responde((m, c) => { if (c === '/lote/validar') throw new Error('sem rede'); return resp(200, { ok: true, total: 2, recusados: [{ id: '92', motivo: 'retirado' }] }); });
  a.mundo.finalizeColeta();
  await vazar();
  assert.deepStrictEqual([a.rodar('packages.map(function(p){return p.etiqueta+":"+p.status;})'), a.rodar('scans.filter(function(s){return s.tipo!=="lote";}).map(function(s){return s.etiqueta+(s.loteId?"+lote":"");})')],
    [['E91:coletado', 'E92:pendente', 'E93:coletado'], ['E91+lote', 'E93+lote']], 'o recusado volta pra pendente e o bipe velho sai');
  assert.ok(a.avisos.some((x) => /1 pedido\(s\) NÃO despachado\(s\) — tirado\(s\) do lote em outro aparelho: E92/.test(x[0])), JSON.stringify(a.avisos));
  /* (Codex #42) o lote fica com o total certo — e o registro dele continua, dizendo qual foi recusado */
  assert.deepStrictEqual(a.rodar('scans.filter(function(s){return s.tipo==="lote";}).map(function(s){return [s.qtd,s.recusados];})'), [[2, ['E92']]], 'o lote: 3 entregues viram 2, com o recusado dito');
  /* 7e — o plano B (o /despachar nao respondeu): leva a identidade do bipe na URL; o 409 "retirado" do servidor faz o mesmo */
  a = aparelho();
  a.rodar('packages=' + JSON.stringify([Object.assign(P(95, 'E95'), { status: 'coletado' })]) + ';scans=' + JSON.stringify([{ etiqueta: 'E95', mkt: 'melhorenvio', date: hoje, time: '12:00', ts: 3000, loteId: 'lote_x' }]) + ';');
  a.responde((m, c) => (c === '/despachar' ? resp(500, {}) : resp(409, { error: 'retirado', recusado: true, retirado: true })));
  const id95 = 'S_E95_' + hoje + '_12:00|3000';
  a.mundo.despacharNoServidor(['95'], false, 'lote_x', { 95: id95 });
  await vazar(); await a.passar();
  assert.deepStrictEqual([a.chamadas[1][1], a.rodar('packages[0].status'), a.rodar('scans.length'), a.relogio.length],
    ['/bling/pedidos/vendas/95/situacoes/743515?lote=lote_x&bipe=' + encodeURIComponent(id95), 'pendente', 0, 0], 'plano B com o bipe na URL; o 409 "retirado" devolve o pacote (e nao insiste)');
  /* 7g — (Codex #42) a recusa VELHA que chega depois de o pacote ter sido bipado de novo e coletado em outro lote: so o bipe recusado
     sai; a coleta nova fica (o pedido continua coletado) */
  a = aparelho();
  a.rodar('packages=' + JSON.stringify([Object.assign(P(98, 'E98'), { status: 'coletado', colTs: 5000 })]) + ';scans=' + JSON.stringify([{ etiqueta: 'E98', mkt: 'melhorenvio', date: hoje, time: '12:20', ts: 3300, loteId: 'lote_a' },
    { etiqueta: 'E98', mkt: 'melhorenvio', date: hoje, time: '12:30', ts: 3400, loteId: 'lote_b' }, { tipo: 'lote', id: 'lote_a', mkt: 'melhorenvio', date: hoje, time: '12:21', qtd: 1 }]) + ';');
  assert.strictEqual(a.mundo.aplicarRecusaDoLote(['98'], { 98: 'S_E98_' + hoje + '_12:20|3300' }), 0);
  assert.deepStrictEqual([a.rodar('packages[0].status'), a.rodar('packages[0].colTs'), a.rodar('scans.filter(function(s){return s.tipo!=="lote";}).map(function(s){return s.ts;})'), a.rodar('scans.filter(function(s){return s.tipo==="lote";})[0].qtd')],
    ['coletado', 5000, [3400], 0], 'a coleta nova fica; o bipe velho sai, e o lote velho perde ele');
  /* 7h — a recusa sem a identidade do bipe (nao se sabe de que bipe e): nada muda aqui */
  a = aparelho();
  a.rodar('packages=' + JSON.stringify([Object.assign(P(99, 'E99'), { status: 'coletado' })]) + ';scans=' + JSON.stringify([{ etiqueta: 'E99', mkt: 'melhorenvio', date: hoje, time: '12:40', ts: 3500, loteId: 'lote_c' }]) + ';');
  assert.deepStrictEqual([a.mundo.aplicarRecusaDoLote(['99'], null), a.mundo.aplicarRecusaDoLote(['99'], {}), a.rodar('packages[0].status'), a.rodar('scans.length')], [0, 0, 'coletado', 1]);
  a.rodar('scans=[];');   /* (nem o bipe aqui: continua sem saber de que bipe e a recusa) */
  assert.deepStrictEqual([a.mundo.aplicarRecusaDoLote(['99'], null), a.rodar('packages[0].status')], [0, 'coletado'], 'sem a identidade, nada muda — nem sem bipe nenhum aqui');
  /* 7i — (Codex #42) o lote MUDA durante a conferencia (cancelaram uma bipagem): a resposta nao fecha o lote que ninguem confirmou */
  a = aparelho();
  montarLote(a);
  let soltar = null;
  a.responde((m, c) => (c === '/lote/validar' ? new Promise((ok) => { soltar = () => ok(resp(200, { ok: true, retirados: [id9('E91', 0)] })); }) : resp(200, { ok: true, total: 2 })));
  a.mundo.finalizeColeta();
  await vazar();
  a.rodar('colSession.splice(colSession.indexOf("E93"),1); scans=scans.filter(function(s){return s.etiqueta!=="E93";});');
  soltar(); await vazar();
  assert.deepStrictEqual([a.rodar('scans.filter(function(s){return s.tipo==="lote";}).length'), a.chamadas.filter((c) => c[1] === '/despachar').length, a.avisos.some((x) => /O lote mudou durante a conferência/.test(x[0])), a.rodar('colSession')], [0, 0, true, ['E92']],
    'o lote mudou na espera: nao fecha, e diz — e o que o servidor disse que foi retirado (o E91) saiu do lote daqui do mesmo jeito');
  /* 7j — voltou da confirmacao (o encerramento parcial desfeito) durante a conferencia: tambem nao fecha */
  a = aparelho();
  montarLote(a);
  a.rodar('encerrandoParcial=true;');
  let soltar2 = null;
  a.responde((m, c) => (c === '/lote/validar' ? new Promise((ok) => { soltar2 = () => ok(resp(200, { ok: true, retirados: [] })); }) : resp(200, { ok: true, total: 2 })));
  a.mundo.finalizeColeta();
  await vazar();
  a.rodar('encerrandoParcial=false;');
  soltar2(); await vazar();
  assert.deepStrictEqual([a.rodar('scans.filter(function(s){return s.tipo==="lote";}).length'), a.chamadas.filter((c) => c[1] === '/despachar').length], [0, 0], 'voltou da confirmacao: nao fecha');
  /* 7f — o /sync/scans devolve a identidade do bipe com lote que ele barrou: o pedido dele volta tambem */
  a = aparelho();
  a.rodar('packages=' + JSON.stringify([Object.assign(P(96, 'E96'), { status: 'coletado' }), Object.assign(P(97, 'E97'), { status: 'coletado' })]) + ';scans=' + JSON.stringify([{ etiqueta: 'E96', mkt: 'melhorenvio', date: hoje, time: '12:10', ts: 3100, loteId: 'lote_y' }, { etiqueta: 'E97', mkt: 'melhorenvio', date: hoje, time: '12:11', ts: 3200, loteId: 'lote_y' }]) + ';');
  assert.strictEqual(a.mundo.recusaPorBipes(['S_E96_' + hoje + '_12:10|3100', 'S_nada_' + hoje + '_12:00|1']), 1);
  assert.deepStrictEqual([a.rodar('packages.map(function(p){return p.etiqueta+":"+p.status;})'), a.rodar('scans.map(function(s){return s.etiqueta;})')], [['E96:pendente', 'E97:coletado'], ['E97']]);
  /* 7k — (Codex #42, 6ª revisão) o /sync/scans recusa DOIS bipes fechados do mesmo pedido no dia (fechamentos acumulados sem rede,
     sincronizados juntos) — na ordem do mais novo pro mais velho: os dois saem, os dois lotes perdem a entrega e o pedido volta pra
     pendente (antes, só a última identidade valia: o bipe novo recusado ficava, o lote dele contava e o pedido seguia "coletado") */
  a = aparelho();
  a.rodar('packages=' + JSON.stringify([Object.assign(P(88, 'E88'), { status: 'coletado' })]) + ';scans=' + JSON.stringify([{ etiqueta: 'E88', mkt: 'melhorenvio', date: hoje, time: '13:00', ts: 4000, loteId: 'lote_p' },
    { etiqueta: 'E88', mkt: 'melhorenvio', date: hoje, time: '13:10', ts: 4100, loteId: 'lote_q' }, { tipo: 'lote', id: 'lote_p', mkt: 'melhorenvio', date: hoje, time: '13:01', qtd: 1 },
    { tipo: 'lote', id: 'lote_q', mkt: 'melhorenvio', date: hoje, time: '13:11', qtd: 1 }]) + ';');
  assert.strictEqual(a.mundo.recusaPorBipes(['S_E88_' + hoje + '_13:10|4100', 'S_E88_' + hoje + '_13:00|4000']), 1);
  assert.deepStrictEqual([a.rodar('packages[0].status'), a.rodar('scans.filter(function(s){return s.tipo!=="lote";}).length'), a.rodar('scans.filter(function(s){return s.tipo==="lote";}).map(function(s){return [s.id,s.qtd,s.recusados];})')],
    ['pendente', 0, [['lote_p', 0, ['E88']], ['lote_q', 0, ['E88']]]], 'os dois bipes recusados saem, os dois lotes perdem a entrega, o pedido volta');
  assert.deepStrictEqual(a.rodar('scans.filter(function(s){return s.tipo==="lote";}).map(function(s){return s.descontados;})'), [['E88'], ['E88']], '(7ª revisão) o descontado fica dito no lote — é por ele que a recusa se soma nos outros aparelhos');
  /* e com um bipe DEPOIS dos dois recusados (a coleta nova de verdade): ela fica, e o pedido continua coletado */
  a = aparelho();
  a.rodar('packages=' + JSON.stringify([Object.assign(P(87, 'E87'), { status: 'coletado' })]) + ';scans=' + JSON.stringify([{ etiqueta: 'E87', mkt: 'melhorenvio', date: hoje, time: '13:00', ts: 4000, loteId: 'lote_p' },
    { etiqueta: 'E87', mkt: 'melhorenvio', date: hoje, time: '13:10', ts: 4100, loteId: 'lote_q' }, { etiqueta: 'E87', mkt: 'melhorenvio', date: hoje, time: '13:20', ts: 4200, loteId: 'lote_r' }]) + ';');
  assert.strictEqual(a.mundo.aplicarRecusaDoLote(['87', '87'], { 87: ['S_E87_' + hoje + '_13:10|4100', 'S_E87_' + hoje + '_13:00|4000'] }), 0);
  assert.deepStrictEqual([a.rodar('packages[0].status'), a.rodar('scans.map(function(s){return s.ts;})')], ['coletado', [4200]], 'a coleta depois das recusadas fica (e o pedido repetido na lista não muda nada na 2ª vez)');
  /* um bipe ENTRE os dois recusados não é coleta nova (a mais nova recusada é que vale): o pedido volta pra pendente */
  a = aparelho();
  a.rodar('packages=' + JSON.stringify([Object.assign(P(86, 'E86'), { status: 'coletado' })]) + ';scans=' + JSON.stringify([{ etiqueta: 'E86', mkt: 'melhorenvio', date: hoje, time: '13:00', ts: 4000, loteId: 'lote_p' },
    { etiqueta: 'E86', mkt: 'melhorenvio', date: hoje, time: '13:10', ts: 4100 }, { etiqueta: 'E86', mkt: 'melhorenvio', date: hoje, time: '13:20', ts: 4200, loteId: 'lote_r' }]) + ';');
  assert.strictEqual(a.mundo.aplicarRecusaDoLote(['86'], { 86: ['S_E86_' + hoje + '_13:20|4200', 'S_E86_' + hoje + '_13:00|4000'] }), 1);
  assert.deepStrictEqual([a.rodar('packages[0].status'), a.rodar('scans.map(function(s){return s.ts;})')], ['pendente', [4100]], 'o do meio fica (é bipe vivo), mas não segura o coletado');
  /* 7l — (Codex #42, 7ª revisão) A RECUSA FEITA EM OUTRO APARELHO CHEGA AQUI: este aparelho já tinha o lote (baixado antes da recusa); o
     loadFromServer só juntava o lote que ele não tinha, e a cópia daqui ficava com o total de antes (e voltava pro servidor) */
  a = aparelho();
  const L7 = (x) => Object.assign({ tipo: 'lote', id: 'lote_s', mkt: 'melhorenvio', date: hoje, time: '14:00', qtd: 3 }, x || {});
  a.rodar('var Laqui=' + JSON.stringify(L7()) + ';');
  assert.deepStrictEqual([a.rodar('juntarRecusasDoLote(Laqui,' + JSON.stringify(L7({ qtd: 2, recusados: ['85'], descontados: ['85'] })) + ')'), a.rodar('[Laqui.qtd,Laqui.recusados,Laqui.descontados]')], [true, [2, ['85'], ['85']]], 'a recusa de lá: aqui também');
  assert.deepStrictEqual([a.rodar('juntarRecusasDoLote(Laqui,' + JSON.stringify(L7({ qtd: 2, recusados: ['85'], descontados: ['85'] })) + ')'), a.rodar('Laqui.qtd')], [false, 2], 'a mesma de novo: não desconta duas vezes');
  assert.deepStrictEqual([a.rodar('juntarRecusasDoLote(Laqui,' + JSON.stringify(L7({ recusados: ['84'] })) + ')'), a.rodar('[Laqui.qtd,Laqui.recusados]')], [true, [2, ['85', '84']]], 'a do pacote com problema (não descontada lá): só a recusa');
  /* o loadFromServer de verdade (o 12): o lote daqui ganha a recusa de lá, e fica gravado */
  a = aparelho(['12-sync-init.js']);
  a.rodar('scans=' + JSON.stringify([L7({ _sv: 1 })]) + ';packages=[];');
  a.responde((m, c) => (c.indexOf('/sync/data') === 0 ? resp(200, { packages: [], scans: [L7({ qtd: 2, recusados: ['85'], descontados: ['85'] })], removidos: [], retirados: [], completo: false }) : resp(200, { ok: true })));
  let baixou = null; a.mundo.loadFromServer((ok) => { baixou = ok; }); await vazar();
  assert.deepStrictEqual([baixou, a.rodar('scans.filter(function(s){return s.tipo==="lote";}).map(function(s){return [s.qtd,s.recusados];})'), JSON.parse(a.rodar('localStorage.getItem("expv5_scans")') || '[]').filter((x) => x.tipo === 'lote').map((x) => x.qtd)],
    [true, [[2, ['85']]], [2]], 'o lote que este aparelho já tinha: o total corrigido chega aqui (e fica gravado)');
  console.log('ok — o despacho no aparelho: o lote (o fechamento de verdade, so com o que foi entregue) manda sem a marca e a reconciliacao com — e com o lote do bipe de hoje de cada pedido — (tambem no plano B), o cancelado da lista do aparelho nao vai, o 409 do servidor nao e insistido, o 503 segue a tabela de esperas e a pausa nao gasta tentativa, e a reconciliacao so leva o coletado de hoje, uma vez a cada 8 min; (14/12) o lote nao fecha sobre o pacote tirado em outro aparelho, e o recusado pelo servidor volta pra pendente');
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
