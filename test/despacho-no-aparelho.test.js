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

function aparelho() {
  const guardado = {}, chamadas = [], relogio = [], avisos = [];
  let responder = () => resp(200, {});
  const el = () => ({ classList: { remove() {}, add() {} }, style: {}, value: '', innerHTML: '', disabled: false, scrollIntoView() {} });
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
  for (const f of ['01-constantes.js', '02-state.js', '03-storage-helpers-som.js', '05-bling-api.js', '09-fotos-problemas-finalizar.js']) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), mundo, { filename: f });
  /* (o que os outros arquivos do app declaram e estes usam) */
  vm.runInContext('var pkgsRemovidos=[], canceladosIds={}, ultimosIdsBling=[]; function getPkgsAtivos(){ return packages.filter(function(p){ return p.date===todayStr(); }); }', mundo);
  return { mundo, chamadas, relogio, avisos, responde: (f) => { responder = f; },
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
  const RECONCILIACAO = [['POST', '/despachar', { blingIds: [71, 77], reconciliacao: true, lote: 'lote_melhorenvio_111' }], ['POST', '/despachar', { blingIds: [75], reconciliacao: true, lote: 'lote_melhorenvio_222' }],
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
  assert.deepStrictEqual(a.chamadas.filter((c) => c[1] === '/despachar'), [['POST', '/despachar', { blingIds: [81, 82], lote: doLote[0] }]], 'o lote: os dois entregues, sem a marca e com o id DESTE lote; o do problema ficou de fora');
  assert.deepStrictEqual(a.rodar('packages.map(function(p){return p.etiqueta+":"+p.status;})'), ['E81:coletado', 'E82:coletado', 'E83:problema']);
  assert.deepStrictEqual(a.rodar('scans.filter(function(s){return s.tipo!=="lote";}).map(function(s){return s.loteId;})'), [doLote[0], doLote[0], doLote[0]], 'e os bipes ganharam o mesmo lote');
  console.log('ok — o despacho no aparelho: o lote (o fechamento de verdade, so com o que foi entregue) manda sem a marca e a reconciliacao com — e com o lote do bipe de hoje de cada pedido — (tambem no plano B), o cancelado da lista do aparelho nao vai, o 409 do servidor nao e insistido, o 503 segue a tabela de esperas e a pausa nao gasta tentativa, e a reconciliacao so leva o coletado de hoje, uma vez a cada 8 min');
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
