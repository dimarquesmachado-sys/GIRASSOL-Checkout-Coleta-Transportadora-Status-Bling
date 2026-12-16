'use strict';
/* test/coleta-sessao-segura.test.js — 16/12/2026, auditoria do Codex A208–A211 e A218 (o item E4 da conferência, 1ª parte):
   · A208: a leitura que esperava dados do Bling entrava na coleta do card que estivesse aberto depois (de outro veículo);
   · A209: o temporizador da restauração trocava a lista de bipes pela foto da restauração (o bipe feito no meio sumia);
   · A210: o X do card descartava a coleta sem a confirmação usada na troca de card;
   · A211: passar da meia-noite entre o bipe e o fechamento contava entrega sem mandar pedido pro despacho;
   · A218: uma resposta de erro do /sync/data valia como download (liberava publicar a base velha e marcava o histórico).
   Roda os arquivos DE VERDADE do front (public/01..12, na ordem do index.html) numa tela de mentira (vm), sem rede. */
const vm = require('vm'), fs = require('fs'), path = require('path');
const PUB = path.join(__dirname, '..', 'public');
const noop = () => {};
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(setImmediate); };

function tela() {
  const els = {}, store = {}, fb = [], timers = [], avisos = [], despachos = [];
  const elemento = () => ({ value: '', textContent: '', innerHTML: '', style: {}, classList: { remove: noop, add: noop, contains: () => false, toggle: noop },
    getContext: () => ({ drawImage: noop }), toDataURL: () => 'foto', scrollIntoView: noop, focus: noop, addEventListener: noop,
    querySelectorAll: () => [], querySelector: () => null, removeAttribute: noop, setAttribute: noop });
  const doc = { getElementById: (id) => (els[id] = els[id] || elemento()), createElement: elemento, addEventListener: noop, querySelectorAll: () => [], body: { appendChild: noop }, querySelector: () => null };
  const x = { console: { log: noop, warn: noop, error: noop }, document: doc, navigator: {}, confirm: () => true, alert: noop, history: { pushState: noop, back: noop, state: null },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    setInterval: noop, clearInterval: noop, clearTimeout: noop, addEventListener: noop, setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; } };
  x.window = x; vm.createContext(x);
  for (const f of fs.readdirSync(PUB).sort().filter((f) => /^(01|02|03|05|06|07|08|09|10|11|12)-.*\.js$/.test(f))) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), x, { filename: f });
  const orig = Object.assign({}, x);
  Object.assign(x, { showModal: noop, closeTopModal: noop, toast: (m, t) => avisos.push([m, t]), flash: noop, showFb: (m, t) => fb.push([m, t]), beepSuccess: noop, beepError: noop,
    renderPkgList: noop, renderProgress: noop, renderMktGrid: noop, updateBadge: noop, startColetaTimer: noop, stopCamera: noop,
    renderActiveUsers: noop, renderDia: noop, renderHistorico: noop, showMagaluPicker: noop, syncToServer: noop, startCamera: noop, renderFotosVeiculo: noop,
    renderProblemaList: noop, renderProblemaSelect: noop, checkAuth: noop, currentUser: 'turno', baseConfiavel: true, pullFromBlingMkt: noop,
    uploadLotePhotos: noop, uploadScanPhoto: noop, despacharNoServidor: (ids, rec, lote) => despachos.push([ids.slice(), lote]),
    detectFlexML: undefined, apiFetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '{}' }) });
  x.colSession = []; x.scans = []; x.problemaPkgs = [];
  const dia = x.todayStr();
  const p = (i, o) => Object.assign({ destinatario: 'TESTE', blingId: String(i), numero: String(200 + i), etiqueta: 'ETQ' + i, date: dia, mkt: 'ml', status: 'pendente' }, o || {});
  const bipa = (cod) => { x.lastCode = ''; x.scanPaused = false; x.handleScan(cod); };
  const abre = (mkt) => { x.selectMkt(mkt); };
  return { x, p, bipa, abre, fb, store, dia, orig, timers, avisos, despachos };
}

let falhas = 0;
const ok = (c, m) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + m); };
const amanha = (d) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };

(async () => {
  /* ═══ A208 — a leitura em espera é da coleta em que foi lida ═══ */
  { const t = tela();
    t.x.packages = [t.p(1, { mkt: 'shopee' })];
    t.abre('ml'); t.x.enriquecendoDetalhe = true; t.x.aoFimEnriquecimento = [];
    t.bipa('TRKX');                                         /* não casou ainda: fica esperando o fim do enriquecimento */
    ok(t.x.aoFimEnriquecimento.length === 1 && t.x.scanPendentes.length === 1, 'a leitura desconhecida fica esperando os dados do Bling');
    t.abre('shopee');                                       /* troca de card (outro veículo) com a leitura ainda esperando */
    ok(t.avisos.some((a) => /ficaram de fora — bipe de novo/.test(a[0])), 'Codex A208: trocar de card avisa que a leitura em espera tem que ser repetida');
    t.x.packages[0].numeracao = 'TRKX'; t.x.enriquecendoDetalhe = false;
    t.x.aoFimEnriquecimento.splice(0).forEach((f) => f());
    ok(t.x.colSession.length === 0, 'Codex A208: a leitura feita no card do ML não entra sozinha na coleta da Shopee (' + JSON.stringify(t.x.colSession) + ')');
    /* na MESMA coleta, a leitura em espera é repetida uma vez — e entra */
    const t2 = tela(); t2.x.packages = [t2.p(2)];
    t2.abre('ml'); t2.x.enriquecendoDetalhe = true; t2.x.aoFimEnriquecimento = [];
    t2.bipa('TRKY'); t2.x.packages[0].numeracao = 'TRKY'; t2.x.enriquecendoDetalhe = false;
    t2.x.aoFimEnriquecimento.splice(0).forEach((f) => f());
    ok(t2.x.colSession[0] === 'ETQ2', 'na mesma coleta, a leitura em espera é repetida e entra');
    /* fechar (o X confirmado) e expirar também descartam, com o aviso */
    const t3 = tela(); t3.x.packages = [t3.p(3)];
    t3.abre('ml'); t3.x.enriquecendoDetalhe = true; t3.x.aoFimEnriquecimento = [];
    t3.bipa('TRKZ'); t3.x.closeColeta();
    t3.x.packages[0].numeracao = 'TRKZ'; t3.x.enriquecendoDetalhe = false; t3.abre('ml');
    t3.x.aoFimEnriquecimento.splice(0).forEach((f) => f());
    ok(t3.x.colSession.length === 0 && t3.avisos.some((a) => /bipe de novo/.test(a[0])), 'Codex A208: fechada a coleta, a leitura dela não entra na próxima do mesmo card (e avisa)'); }

  /* ═══ A209 — a restauração não apaga o bipe feito depois ═══ */
  { const t = tela();
    t.x.packages = [t.p(1), t.p(2)];
    t.x.scans = [{ etiqueta: 'ETQ1', mkt: 'ml', date: t.dia, time: '10:00', ts: Date.now() - 60000, user: 'turno' }];
    ok(t.x.restaurarSessaoColeta() === true && t.x.colSession.join() === 'ETQ1', 'a coleta é restaurada');
    t.bipa('ETQ2');
    ok(t.x.colSession.join() === 'ETQ1,ETQ2', 'um bipe novo logo depois de reabrir');
    t.timers.filter((tm) => tm.ms === 1500).forEach((tm) => tm.fn());
    ok(t.x.colSession.join() === 'ETQ1,ETQ2', 'Codex A209: o temporizador da restauração não tira da lista o bipe feito depois (' + JSON.stringify(t.x.colSession) + ')');
    /* a restaurada cuja retirada chegou nesse meio: sai (a regra de 13/12 continua) */
    const t2 = tela(); t2.x.packages = [t2.p(1), t2.p(2)];
    t2.x.scans = [{ etiqueta: 'ETQ1', mkt: 'ml', date: t2.dia, time: '10:00', ts: Date.now() - 60000, user: 'turno' }];
    t2.x.restaurarSessaoColeta(); t2.bipa('ETQ2');
    t2.x.scans = t2.x.scans.filter((s) => s.etiqueta !== 'ETQ1');
    t2.timers.filter((tm) => tm.ms === 1500).forEach((tm) => tm.fn());
    ok(t2.x.colSession.join() === 'ETQ2', 'a restaurada que perdeu o bipe (retirada em outro aparelho) sai; a nova fica');
    /* fechou nesse meio: o temporizador não reabre */
    const t3 = tela(); t3.x.packages = [t3.p(1)];
    t3.x.scans = [{ etiqueta: 'ETQ1', mkt: 'ml', date: t3.dia, time: '10:00', ts: Date.now() - 60000, user: 'turno' }];
    t3.x.restaurarSessaoColeta(); t3.x.closeColeta();
    t3.timers.filter((tm) => tm.ms === 1500).forEach((tm) => tm.fn());
    ok(t3.x.colSession.length === 0 && t3.x.activeMkt === '', 'Codex A209: coleta fechada antes do 1,5 s — o temporizador não reabre a lista'); }

  /* ═══ A210 — toda saída manual com bipes pergunta ═══ */
  { const t = tela();
    t.x.packages = [t.p(1)]; t.abre('ml'); t.bipa('ETQ1'); t.x.fotosVeiculo = ['f1']; t.x.coletaDeadline = 123;
    let perguntou = 0; t.x.confirm = () => { perguntou++; return false; };
    t.x.fecharColetaManual();
    ok(perguntou === 1 && t.x.activeMkt === 'ml' && t.x.colSession.join() === 'ETQ1' && t.x.scans.length === 1 && t.x.fotosVeiculo.length === 1 && t.x.coletaDeadline === 123,
      'Codex A210: o X com bipes pergunta — desistir mantém bipes, fotos e prazo');
    ok(!t.store.expv5_remocoes_scan || t.store.expv5_remocoes_scan === '[]' || t.store.expv5_remocoes_scan === 'null', 'e não publica remoção nenhuma');
    t.x.selectMkt('ml');
    ok(perguntou === 2 && t.x.colSession.length === 1, 'o toque no card aberto: a mesma pergunta');
    t.x.confirm = () => true; t.x.fecharColetaManual();
    ok(t.x.activeMkt === '' && t.x.colSession.length === 0 && t.x.scans.length === 0, 'confirmado, fecha e descarta os bipes abertos');
    const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
    ok(/class="coleta-close" onclick="fecharColetaManual\(\)"/.test(html), 'Codex A210: o X do card chama a saída com confirmação');
    const t2 = tela(); t2.x.packages = [t2.p(1)]; t2.abre('ml'); let p2 = 0; t2.x.confirm = () => { p2++; return true; };
    t2.x.fecharColetaManual();
    ok(p2 === 0 && t2.x.activeMkt === '', 'card sem bipe fecha sem perguntar'); }

  /* ═══ A211 — a virada do dia ═══ */
  const fechar = (t) => { t.x.fotosVeiculo = ['a', 'b', 'c']; t.x.finalizeColeta(true); };
  const lotes = (t) => t.x.scans.filter((s) => s.tipo === 'lote');
  { const t = tela(); const D = t.dia, D1 = amanha(D);
    t.x.packages = [t.p(1), t.p(2)]; t.abre('ml'); t.bipa('ETQ1');
    t.x.todayStr = () => D1;                                 /* 23h59 → 00h01 sem atualizar a lista */
    t.bipa('ETQ2');
    ok(t.x.colSession.join() === 'ETQ1' && t.fb.some((f) => /Virou o dia/.test(f[0])), 'Codex A211: depois da meia-noite a coleta de ontem não recebe bipe de outro dia');
    fechar(t);
    ok(t.despachos.length === 1 && t.despachos[0][0].join() === '1', 'Codex A211: a entrega bipada antes da meia-noite vai pro despacho (' + JSON.stringify(t.despachos) + ')');
    ok(lotes(t).length === 1 && lotes(t)[0].date === D && lotes(t)[0].qtd === 1 && t.x.packages[0].status === 'coletado', 'o lote é do dia da coleta, com 1 entrega, e o pacote fica coletado'); }
  { const t = tela(); const D = t.dia, D1 = amanha(D);
    t.x.packages = [t.p(1)]; t.abre('ml'); t.bipa('ETQ1');
    t.x.todayStr = () => D1; t.x.packages[0].date = D1;    /* e com a lista atualizada depois da meia-noite (o pendente vem pra hoje) */
    fechar(t);
    ok(t.despachos.length === 1 && t.despachos[0][0].join() === '1' && lotes(t)[0].qtd === 1, 'Codex A211: com a lista atualizada depois da meia-noite, a entrega também vai pro despacho'); }
  { const t = tela(); const D1 = amanha(t.dia);
    t.x.packages = [t.p(1)]; t.abre('ml'); t.bipa('ETQ1');
    t.x.todayStr = () => D1; t.x.packages = [];             /* o pedido saiu da lista: entrega sem pacote */
    fechar(t);
    ok(t.despachos.length === 0 && lotes(t).length === 0 && t.avisos.some((a) => a[1] === 'err'), 'Codex A211: entrega sem pacote na lista não fecha lote (nada de entrega sem despacho)');
    const t2 = tela(); t2.x.packages = [t2.p(1)]; t2.abre('ml'); t2.bipa('ETQ1'); t2.x.todayStr = () => amanha(t2.dia);
    t2.x.packages[0].status = 'coletado';                    /* o pacote já foi coletado em outro lote: não é entrega desta */
    fechar(t2);
    ok(t2.despachos.length === 0 && lotes(t2).length === 0 && t2.avisos.some((a) => /Lote NÃO fechado/.test(a[0])), 'Codex A211: entrega sem pacote PENDENTE também não fecha lote'); }
  { const t = tela();
    t.x.packages = [t.p(1)]; t.abre('ml'); t.bipa('ETQ1'); t.x.scans = [];   /* o bipe sumiu (retirado) */
    fechar(t);
    ok(t.despachos.length === 0 && lotes(t).length === 0, 'Codex A211: entrega sem o bipe desta coleta não fecha lote'); }
  { const t = tela(); t.x.packages = [t.p(1), t.p(2)]; t.abre('ml'); t.bipa('ETQ1'); t.bipa('ETQ2'); fechar(t);
    ok(t.despachos.length === 1 && t.despachos[0][0].join() === '1,2' && lotes(t)[0].qtd === 2, 'no mesmo dia, como sempre'); }

  /* ═══ A218 — só é download a resposta 200 com as listas ═══ */
  const baixar = async (resposta, completo) => {
    const t = tela(); t.x.baseConfiavel = false; t.x.packages = [t.p(1)];
    t.x.apiFetch = async () => resposta;
    let r = null; t.x.loadFromServer((ok, inteiro) => { r = [ok, inteiro]; }, completo); await flush();
    return { r, base: t.x.baseConfiavel, pk: t.x.packages.length, t };
  };
  const json = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo, text: async () => JSON.stringify(corpo) });
  const listas = (o) => Object.assign({ packages: [], scans: [], removidos: [], retirados: [], activeUsers: [] }, o);
  { let b = await baixar(json(503, { erro: 'fora do ar' }));
    ok(b.r[0] === false && b.base === false && b.pk === 1, 'Codex A218: 503 é falha — não libera publicar nem mexe na base');
    b = await baixar(json(200, {}));
    ok(b.r[0] === false && b.base === false, 'Codex A218: 200 com objeto vazio é falha');
    b = await baixar(json(200, { packages: [], scans: [] }));
    ok(b.r[0] === false && b.base === false, 'Codex A218: 200 sem as listas de removidos/retirados/escopo é falha');
    b = await baixar(json(503, listas({ completo: false })));
    ok(b.r[0] === false && b.base === false, 'Codex A218: 503 é falha mesmo com um corpo que parece as listas');
    b = await baixar(json(200, listas({})));
    ok(b.r[0] === false && b.base === false, 'Codex A218: 200 sem dizer o escopo (completo) é falha');
    b = await baixar(json(200, listas({ completo: false })));
    ok(b.r[0] === true && b.r[1] === false && b.base === true, '200 com as listas vazias é download (e diz que é parcial)');
    b = await baixar(json(200, listas({ completo: false })), true);
    ok(b.r[0] === true && b.r[1] === false, 'Codex A218: pediu o histórico inteiro e veio parcial — não conta como inteiro');
    b = await baixar(json(200, listas({ completo: true })), true);
    ok(b.r[0] === true && b.r[1] === true, 'o histórico inteiro é dito inteiro');
    /* a tela de Histórico: só o inteiro marca como carregado */
    const t = tela(); t.x.apiFetch = async () => json(200, listas({ completo: false })); t.x.showPage('historico'); await flush();
    ok(t.x.histCompletoCarregado === false, 'Codex A218: a tela de Histórico não marca como carregado o histórico parcial');
    t.x.apiFetch = async () => json(503, { erro: 1 }); t.x.showPage('dia'); await flush();
    ok(t.x.histCompletoCarregado === false, 'nem a aba Dia com 503');
    t.x.apiFetch = async () => json(200, listas({ completo: false })); t.x.showPage('dia'); await flush();
    ok(t.x.histCompletoCarregado === false, 'Codex A218: nem a aba Dia com o histórico parcial');
    t.x.apiFetch = async () => json(200, listas({ completo: true })); t.x.showPage('historico'); await flush();
    ok(t.x.histCompletoCarregado === true, 'com o inteiro, marca'); }

  if (falhas) { console.log('\n✗ ' + falhas + ' falha(s)'); process.exit(1); }
  console.log('\n✓ coleta segura: leitura em espera, restauração, saída manual, virada do dia e download (Codex A208–A211, A218)');
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
