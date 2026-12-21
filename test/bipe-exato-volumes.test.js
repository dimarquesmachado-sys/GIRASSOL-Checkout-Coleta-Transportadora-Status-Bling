'use strict';
/* test/bipe-exato-volumes.test.js — 16/12/2026, auditoria do Codex A205–A207 (o item E3 da conferência):
   · A205: um trecho de rastreio, de número da loja ou os 13 últimos dígitos da chave da DANFE confirmavam o pedido errado
     (com um único pendente carregado, "123456789" confirmava "ABC123456789");
   · A206: qualquer número longo do transporte virava código de bipe (um identificador interno; os 16 primeiros dígitos de um
     número maior);
   · A207: a venda com dois volumes seguia pro despacho com UM bipe.
   Roda os arquivos DE VERDADE do front (public/01..12, na ordem do index.html) numa tela de mentira (vm), sem rede. */
const vm = require('vm'), fs = require('fs'), path = require('path'), assert = require('assert');
const PUB = path.join(__dirname, '..', 'public');
const noop = () => {};
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(setImmediate); };

function tela() {
  const els = {}, store = {}, fb = [], timers = [];
  const elemento = () => ({ value: '', textContent: '', innerHTML: '', style: {}, classList: { remove: noop, add: noop, contains: () => false, toggle: noop },
    getContext: () => ({ drawImage: noop }), toDataURL: () => 'foto', scrollIntoView: noop, focus: noop, addEventListener: noop,
    querySelectorAll: () => [], querySelector: () => null, removeAttribute: noop, setAttribute: noop });
  const doc = { getElementById: (id) => (els[id] = els[id] || elemento()), createElement: elemento, addEventListener: noop, querySelectorAll: () => [], body: { appendChild: noop }, querySelector: () => null };
  const x = { console: { log: noop, warn: noop, error: noop }, document: doc, navigator: {}, confirm: () => true, alert: noop,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    setInterval: noop, clearInterval: noop, clearTimeout: noop, addEventListener: noop, setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; } };
  x.window = x; vm.createContext(x);
  for (const f of fs.readdirSync(PUB).sort().filter((f) => /^(01|02|03|05|06|07|08|09|10|12)-.*\.js$/.test(f))) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), x, { filename: f });
  const orig = Object.assign({}, x);
  Object.assign(x, { showModal: noop, closeTopModal: noop, toast: noop, flash: noop, showFb: (m, t) => fb.push([m, t]), beepSuccess: noop, beepError: noop,
    renderPkgList: noop, renderProgress: noop, renderMktGrid: noop, updateBadge: noop, startColetaTimer: noop, closeColeta: noop, stopCamera: noop,
    renderActiveUsers: noop, renderDia: noop, showMagaluPicker: noop, syncToServer: noop, startCamera: noop, renderFotosVeiculo: noop,
    renderProblemaList: noop, renderProblemaSelect: noop, checkAuth: noop, currentUser: 'turno', activeMkt: 'ml', baseConfiavel: true,
    detectFlexML: undefined, apiFetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '{}' }) });
  x.colSession = []; x.scans = []; x.problemaPkgs = [];
  const dia = x.todayStr();
  const p = (i, o) => Object.assign({ destinatario: 'TESTE', blingId: String(i), numero: String(200 + i), etiqueta: 'ETQ' + i, date: dia, mkt: 'ml', status: 'pendente' }, o || {});
  const fotos = [];   /* (21/12) as fotos que subiram (a fila durável) */
  x.guardarEEnviarFoto = (it) => fotos.push(it);
  /* (21/12) o bipe da câmera vem com a foto; `semFoto` = o digitado */
  const bipa = (cod, semFoto) => { x.lastCode = ''; x.scanPaused = false; x.handleScan(cod, semFoto ? null : 'foto-' + cod); };
  return { x, p, bipa, fb, store, dia, orig, timers, fotos };
}

let falhas = 0;
const ok = (c, m) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + m); };

(async () => {
  /* ═══ A205 — o identificador inteiro, nunca um pedaço ═══ */
  { const t = tela();
    t.x.packages = [t.p(1, { numeracao: 'ABC123456789' }), t.p(2, { nfChave: '4'.repeat(31) + '6'.repeat(13) }), t.p(3, { numLoja: '2000012345678901' })];
    t.bipa('123456789');                                   // trecho do rastreio do 1 (o único candidato)
    t.bipa('7'.repeat(31) + '6'.repeat(13));              // chave de OUTRA nota, com os mesmos 13 finais
    t.bipa('6'.repeat(13));                                // só os 13 finais
    t.bipa('12345678901');                                 // trecho do número da loja do 3
    ok(t.x.colSession.length === 0, 'Codex A205: trecho de rastreio / de número da loja / 13 finais da DANFE não confirmam pedido (' + JSON.stringify(t.x.colSession) + ')');
    t.bipa('ABC123456789'); t.bipa('4'.repeat(31) + '6'.repeat(13)); t.bipa('2000012345678901');
    ok(JSON.stringify(t.x.colSession) === JSON.stringify(['ETQ1', 'ETQ2', 'ETQ3']), 'o código COMPLETO segue valendo (rastreio, chave da DANFE, número da loja): ' + JSON.stringify(t.x.colSession));
    const t2 = tela(); t2.x.packages = [t2.p(1, { numeracao: '0046625715803' })]; t2.bipa('46625715803');
    ok(t2.x.colSession[0] === 'ETQ1', 'zeros à esquerda de um código só de dígitos continuam iguais');
    /* o pedido verdadeiro ainda não carregado: o trecho não confirma outro */
    const t3 = tela(); t3.x.packages = [t3.p(9, { numeracao: 'BR9999123456789X' })]; t3.bipa('123456789X');
    ok(t3.x.colSession.length === 0, 'Codex A205: com o pedido certo ainda fora da lista, o trecho não confirma o único que está nela');
    /* a proteção contra ambiguidade continua: o mesmo código completo em dois pedidos não decide pela ordem */
    const t4 = tela(); t4.x.packages = [t4.p(1, { numeracao: 'XYZ1' }), t4.p(2, { numeracao: 'XYZ1' })]; t4.bipa('XYZ1');
    ok(t4.x.colSession.length === 0 && t4.fb.some((f) => /ambíguo/.test(f[0])), 'o código de dois pedidos continua barrado como ambíguo'); }

  /* ═══ A206 — só campos de referência, e o valor inteiro ═══ */
  { const t = tela();
    const interno = t.x.capturarCodigosBip({ transporte: { interno: '8'.repeat(18), id: 12345678901, contato: { telefone: '11987654321' } } });
    ok(interno.length === 0, 'Codex A206: identificador interno / id do Bling / telefone não viram código de bipe (' + JSON.stringify(interno) + ')');
    const longo = t.x.capturarCodigosBip({ transporte: { volumes: [{ numeracao: '9'.repeat(18) }] } });
    ok(longo.length === 0, 'Codex A206: os 16 primeiros dígitos de um número de 18 não viram código');
    const ml = t.x.capturarCodigosBip({ numeroLoja: '2000012345678901', transporte: { volumes: [{ id: 555555555555, numeracao: '47384104092' }] } });
    ok(JSON.stringify(ml.sort()) === JSON.stringify(['2000012345678901', '47384104092']), 'o número de envio do QR do ML e o número da loja seguem valendo: ' + JSON.stringify(ml));
    t.x.packages = [t.p(1, { codigosBip: t.x.capturarCodigosBip({ transporte: { interno: '8'.repeat(18) } }), numeracao: 'TESTE' })];
    t.bipa('8'.repeat(16));
    ok(t.x.colSession.length === 0, 'Codex A206: o prefixo do identificador interno não confirma o único candidato');
    t.x.packages = [t.p(2, { codigosBip: ml })]; t.bipa('{"id":"47384104092","t":"lm"}');
    ok(t.x.colSession[0] === 'ETQ2', 'o QR de envio legítimo do ML confirma'); }

  /* ═══ A207 — cada volume conferido ═══ */
  { const t = tela();
    const venda = { transporte: { volumes: [{ numeracao: 'TRK-ATUAL' }, { numeracao: 'TRK-OUTRO' }] } };
    ok(JSON.stringify(t.x.volumesDoPedido(venda)) === JSON.stringify({ qtd: 2, codigos: ['TRK-ATUAL', 'TRK-OUTRO'] }), 'os volumes da venda (quantidade e rastreio de cada)');
    const pk = t.p(1, { numeracao: 'TRK-ATUAL' }); t.x.aplicarVolumes(pk, venda); t.x.packages = [pk];
    t.bipa('TRK-ATUAL');
    ok(t.x.colSession.length === 0 && t.fb.some((f) => /Volume 1 de 2/.test(f[0])), 'Codex A207: um de dois volumes não põe o pedido na coleta');
    t.bipa('TRK-ATUAL');
    ok(t.x.colSession.length === 0 && t.fb.some((f) => /já foi bipado/.test(f[0])), 'Codex A207: o mesmo volume duas vezes não conta como os dois');
    t.bipa('201');
    ok(t.x.colSession.length === 0 && t.fb.some((f) => /bipe a etiqueta de CADA volume/.test(f[0])), 'o número do pedido (não é de volume) pede a etiqueta de cada volume');
    /* recarregar a tela no meio: o volume lido fica */
    const t2 = tela(); Object.assign(t2.store, t.store); t2.x.packages = [pk]; t2.bipa('TRK-OUTRO');
    ok(t2.x.colSession[0] === 'ETQ1', 'Codex A207: os dois volumes distintos (mesmo com a tela recarregada no meio) põem o pedido na coleta');
    /* sem dar pra distinguir: conferência assistida */
    const t3 = tela(); const pk3 = t3.p(3); t3.x.aplicarVolumes(pk3, { transporte: { quantidadeVolumes: 2, volumes: [{ numeracao: 'UNICO' }] } }); pk3.numeracao = 'UNICO'; t3.x.packages = [pk3];
    let perguntas = 0; t3.x.confirm = () => { perguntas++; return false; }; t3.bipa('UNICO');
    ok(t3.x.colSession.length === 0 && perguntas === 0 && t3.fb.some((f) => /Volume 1 de 2/.test(f[0])), '21/12: volumes que não se distinguem — a 1ª leitura é o volume 1 (a foto dele), sem perguntar ainda');
    t3.bipa('UNICO');
    ok(t3.x.colSession.length === 0 && perguntas === 1, 'Codex A207: na 2ª leitura, sem a conferência confirmada, não entra');
    t3.x.confirm = () => true; t3.bipa('UNICO');
    ok(t3.x.colSession[0] === 'ETQ3', 'com a conferência confirmada, entra');
    const b3 = t3.x.scans[0];
    ok(b3 && Array.isArray(b3.fotosVolumes) && b3.fotosVolumes.length === 1 && b3.photo === 'foto-UNICO' && b3.qtdVolumes === 2, '21/12: o bipe leva a foto do volume 1 (chave) e a do 2 (a do bipe): ' + JSON.stringify(b3 && b3.fotosVolumes));
    /* um volume só: como sempre */
    const t4 = tela(); const pk4 = t4.p(4, { numeracao: 'SO1' }); t4.x.aplicarVolumes(pk4, { transporte: { volumes: [{ numeracao: 'SO1' }] } }); t4.x.packages = [pk4]; t4.bipa('SO1');
    ok(t4.x.colSession[0] === 'ETQ4' && pk4.qtdVolumes === undefined, 'venda de um volume segue com um bipe');
    const t5 = tela(); const pk5 = t5.p(5, { numeracao: 'DIG1' }); t5.x.aplicarVolumes(pk5, { transporte: { volumes: [{ numeracao: 'DIG1' }] } }); t5.x.packages = [pk5]; t5.bipa('DIG1', true);
    ok(t5.x.colSession[0] === 'ETQ5', 'venda de um volume: o digitado (sem foto) segue valendo'); }

  /* ═══ 21/12 — UMA FOTO POR VOLUME (o dono: "2 fotos … pro pedido com 2 volumes. 3 fotos se forem 3") ═══ */
  { const t = tela();
    const pk = t.p(1, { numeracao: 'V-A' }); t.x.aplicarVolumes(pk, { transporte: { volumes: [{ numeracao: 'V-A' }, { numeracao: 'V-B' }, { numeracao: 'V-C' }] } }); t.x.packages = [pk];
    t.bipa('V-A', true);
    ok(t.x.colSession.length === 0 && t.fotos.length === 0 && t.fb.some((f) => /pela câmera/.test(f[0])), 'o volume digitado (sem foto) não conta: pede a câmera');
    t.bipa('V-A');
    ok(t.fotos.length === 1 && t.fotos[0].photo === 'foto-V-A' && t.fotos[0].tipo === 'scan' && /^scan_[A-Za-z0-9_.-]+$/.test(t.fotos[0].key) && t.fotos[0].id === 'scan:' + t.fotos[0].key,
      'a foto do volume 1 sobe na hora, pela fila durável, com chave própria (' + (t.fotos[0] && t.fotos[0].key) + ')');
    ok(t.x.scanPaused === true && t.timers.some((tm) => tm.ms === 3000), 'depois do volume, a câmera pausa 3 s (a mesma caixa não conta duas vezes)');
    /* recarregar a tela no meio: o volume 1 e a chave da foto dele ficam */
    const t2 = tela(); Object.assign(t2.store, t.store); t2.x.packages = [pk];
    t2.bipa('V-B');
    ok(t2.x.colSession.length === 0 && t2.fotos.length === 1 && t2.fb.some((f) => /Volume 2 de 3/.test(f[0])), 'volume 2 de 3 (depois de recarregar a tela): a foto dele também sobe');
    t2.bipa('V-C');
    const b = t2.x.scans[0];
    ok(t2.x.colSession[0] === 'ETQ1' && b && b.photo === 'foto-V-C' && b.qtdVolumes === 3 && Array.isArray(b.fotosVolumes) && b.fotosVolumes.length === 2
      && b.fotosVolumes[0] === t.fotos[0].key && b.fotosVolumes[1] === t2.fotos[0].key, '3 volumes = 3 fotos: as chaves dos dois primeiros no bipe, a do 3º é a foto do bipe');
    ok(!('expv5_volumes_lidos' in t2.store) || JSON.stringify(JSON.parse(t2.store.expv5_volumes_lidos)) === '{}', 'o progresso do pedido sai quando ele fecha');
    const salvo = JSON.parse(t2.store.expv5_scans)[0];
    ok(salvo && salvo.fotosVolumes && salvo.fotosVolumes.length === 2 && !('photo' in salvo), 'as chaves ficam no bipe guardado (a foto pesada não)');
    /* o pedido seguinte, de um volume, não herda as fotos */
    const pk2 = t2.p(2, { numeracao: 'SOLO' }); t2.x.packages.push(pk2); t2.bipa('SOLO');
    ok(t2.x.scans[0].etiqueta === 'ETQ2' && !t2.x.scans[0].fotosVolumes, 'o pedido de um volume seguinte não leva fotos de volume');
    /* (Codex #76) o progresso da versão anterior (volume contado, sem foto) não fecha o pedido sem as fotos */
    const t3 = tela(); const pk3 = t3.p(3, { numeracao: 'L-A' }); t3.x.aplicarVolumes(pk3, { transporte: { volumes: [{ numeracao: 'L-A' }, { numeracao: 'L-B' }] } }); t3.x.packages = [pk3];
    t3.store.expv5_volumes_lidos = JSON.stringify({ '3': { date: t3.dia, mkt: 'ml', lidos: ['L-A'] } });
    t3.bipa('L-B');
    ok(t3.x.colSession.length === 0 && t3.fotos.length === 1 && t3.fb.some((f) => /recomece/.test(f[0])), 'Codex #76: o volume contado sem foto não vale — recomeça, e este bipe é o volume 1 (com a foto)');
    t3.bipa('L-A');
    ok(t3.x.colSession[0] === 'ETQ3' && t3.x.scans[0].fotosVolumes.length === 1, 'e com os dois de novo pela câmera, entra com as duas fotos');
    /* (Codex #76) a foto atrasada de um modal fechado não cai no modal seguinte */
    const t4 = tela(); const vistos = [];
    t4.x.packages = [t4.p(1), t4.p(2)];
    t4.x.scans = [{ etiqueta: 'ETQ1', tipo: 'scan', numero: '201', destinatario: 'A', date: t4.dia, time: '10:00', fotosVolumes: ['KA'] }, { etiqueta: 'ETQ2', tipo: 'scan', numero: '202', destinatario: 'B', date: t4.dia, time: '10:01', fotosVolumes: ['KB'] }];
    const pendentes = []; t4.x.getPhotoFromServer = (k, cb) => pendentes.push([k, cb]);
    const html = []; t4.x.openModal = (h) => html.push(h);
    t4.x._showScanPhotoModal('fA', t4.x.scans[0]); t4.x._showScanPhotoModal('fB', t4.x.scans[1]);
    const ids = html.map((h) => (h.match(/id="(fotosVolumesModal_[^"]+)"/) || [])[1]);
    ok(ids[0] && ids[1] && ids[0] !== ids[1], 'Codex #76: cada modal tem o SEU quadro de fotos (' + ids.join(' × ') + ')');
    const els = {}; const gbi = t4.x.document.getElementById; t4.x.document.getElementById = (id) => (id === ids[1] ? (els[id] = els[id] || { innerHTML: '' }) : (id === ids[0] ? null : gbi(id)));
    pendentes[0][1]('foto-de-A'); pendentes[1][1]('foto-de-B');
    ok(els[ids[1]] && els[ids[1]].innerHTML.indexOf('foto-de-A') === -1 && els[ids[1]].innerHTML.indexOf('foto-de-B') !== -1, 'Codex #76: a foto atrasada do modal fechado (A) não aparece no aberto (B)'); }

  /* PR #46 (Codex) — os volumes que vieram de outro aparelho; a mesma equivalência no dedup; e o progresso é desta coleta */
  { const t = tela(); const loc = t.p(1, { numeracao: 'VOL1' }); t.x.packages = [loc];
    t.x.apiFetch = async (url) => ({ ok: true, status: 200, json: async () => (String(url).includes('/sync/data') ? { packages: [Object.assign({}, loc, { qtdVolumes: 2, volumes: ['VOL1', 'VOL2'] })], scans: [], removidos: [], retirados: [], completo: false } : { ok: true }), text: async () => '{}' });
    t.x.loadFromServer(noop); await flush();
    ok(loc.qtdVolumes === 2 && loc.volumes.length === 2, 'PR #46: os volumes descobertos em outro aparelho chegam aqui pelo sync');
    t.bipa('VOL1');
    ok(t.x.colSession.length === 0, 'PR #46: com os volumes do outro aparelho, um bipe só não fecha o pedido');
    const v = t.x.volumesDoPedido({ transporte: { volumes: [{ numeracao: '00012345678901' }, { numeracao: '12345678901' }] } });
    ok(v.qtd === 2 && v.codigos.length === 1, 'PR #46: códigos que só diferem nos zeros à esquerda são um volume só (vai pra conferência assistida)');
    const t2 = tela(); const pk = t2.p(5); t2.x.aplicarVolumes(pk, { transporte: { volumes: [{ numeracao: '00012345678901' }, { numeracao: '12345678901' }] } }); t2.x.packages = [pk];
    let perguntou = 0; t2.x.confirm = () => { perguntou++; return true; }; t2.bipa('12345678901'); t2.bipa('12345678901');
    ok(perguntou === 1 && t2.x.colSession[0] === 'ETQ5', 'PR #46: e a conferência assistida fecha o pedido (não trava em "já bipado")');
    const t3 = tela(); const pk3 = t3.p(6); t3.x.aplicarVolumes(pk3, { transporte: { volumes: [{ numeracao: 'VA' }, { numeracao: 'VB' }] } }); t3.x.packages = [pk3];
    t3.bipa('VA');
    t3.orig.closeColeta();                                  /* a coleta é abandonada (fecha sem lote) */
    t3.x.activeMkt = 'ml'; t3.bipa('VB');
    ok(t3.x.colSession.length === 0 && t3.fb.some((f) => /Volume 1 de 2/.test(f[0])), 'PR #46: o volume lido numa coleta abandonada não vale na próxima (o VA tem que ser bipado de novo)');
    t3.bipa('VA');
    ok(t3.x.colSession[0] === 'ETQ6', 'e com os dois bipados na coleta nova, entra'); }
  /* PR #46 (Codex): o pedido que ESTÁ na fila do detalhe espera o detalhe (a quantidade de volumes pode não vir na listagem) */
  { const t = tela(); const pk = t.p(7, { numeracao: 'VX' }); t.x.packages = [pk];
    t.x.naFilaDetalhe['7'] = 1; t.x.aoFimEnriquecimento = [];
    t.bipa('VX');
    ok(t.x.colSession.length === 0 && t.x.aoFimEnriquecimento.length === 1, 'PR #46: a leitura do pedido na fila do detalhe espera');
    t.x.aplicarVolumes(pk, { transporte: { volumes: [{ numeracao: 'VX' }, { numeracao: 'VY' }] } }, true);   /* o detalhe chegou: 2 volumes */
    delete t.x.naFilaDetalhe['7']; t.x.aoFimEnriquecimento.shift()();
    ok(t.x.colSession.length === 0 && t.fb.some((f) => /Volume 1 de 2/.test(f[0])), 'PR #46: repetida depois do detalhe, a leitura conta como 1 de 2 volumes');
    const t2 = tela(); const pk2 = t2.p(8, { numeracao: 'VZ' }); t2.x.packages = [pk2]; t2.x.naFilaDetalhe['99'] = 1; t2.x.enriquecendoDetalhe = true; t2.x.aoFimEnriquecimento = [];
    t2.bipa('VZ');
    ok(t2.x.colSession[0] === 'ETQ8', 'o pedido que não está na fila do detalhe não espera (mesmo com a fila andando)');
    /* PR #46 (Codex): a leitura guardada da coleta ABANDONADA não entra na próxima */
    const t4 = tela(); const pk4 = t4.p(9, { numeracao: 'VW' }); t4.x.packages = [pk4]; t4.x.naFilaDetalhe['9'] = 1; t4.x.aoFimEnriquecimento = [];
    t4.bipa('VW'); ok(t4.x.aoFimEnriquecimento.length === 1, 'a leitura ficou guardada');
    t4.orig.closeColeta(); t4.x.activeMkt = 'ml';           /* fecha e abre outra coleta do mesmo canal */
    delete t4.x.naFilaDetalhe['9']; t4.x.aoFimEnriquecimento.shift()();
    ok(t4.x.colSession.length === 0, 'PR #46: a leitura da coleta abandonada não pôs o pedido na coleta nova');
    /* a fila marca e desmarca os pedidos dela */
    const t3 = tela(); const a1 = t3.p(1), a2 = t3.p(2, { numeracao: 'JA-TEM' }); t3.x.packages = [a1, a2];
    t3.x.apiFetch = async () => ({ ok: true, status: 200, json: async () => ({ data: { transporte: { volumes: [{ numeracao: 'R1' }, { numeracao: 'R2' }] } } }), text: async () => '{}' });
    t3.x.detectTrackingPkgs([a1, a2]);
    ok(t3.x.naFilaDetalhe['1'] === 1 && !t3.x.naFilaDetalhe['2'], 'PR #46: a fila marca só quem vai buscar o detalhe');
    for (let k = 0; k < 6; k++) { const tm = t3.timers.shift(); if (tm) { tm.fn(); await flush(); } }
    ok(!t3.x.naFilaDetalhe['1'] && a1.qtdVolumes === 2, 'PR #46: com o detalhe, o pedido sai da fila e ganha os volumes'); }

  /* A207 pelo caminho de verdade: a lista do Bling (pullFromBling) traz a venda de 2 volumes */
  { const t = tela();
    const loja = Object.keys(t.x.LOJA_MAP).find((k) => t.x.LOJA_MAP[k] === 'ml');
    const venda = { id: 1, numero: 201, loja: { id: loja }, situacao: { id: 24 }, data: t.dia, numeroLoja: 'NOVA', transporte: { volumes: [{ numeracao: 'TRK-ATUAL' }, { numeracao: 'TRK-OUTRO' }] } };
    t.x.apiFetch = async (url) => ({ ok: true, status: 200, json: async () => (String(url).includes('/vendas?') ? { data: [venda] } : { ok: true, data: {} }), text: async () => '{}' });
    t.x.detectNF = noop; t.x.detectTrackingPkgs = noop; t.x.packages = [];
    t.x.pullFromBling(); await flush();
    const pk = t.x.packages.find((q) => String(q.blingId) === '1');
    ok(pk && pk.qtdVolumes === 2 && JSON.stringify(pk.volumes) === JSON.stringify(['TRK-ATUAL', 'TRK-OUTRO']), 'Codex A207: a venda da lista do Bling chega com os 2 volumes: ' + JSON.stringify(pk && { q: pk.qtdVolumes, v: pk.volumes }));
    t.bipa('TRK-ATUAL');
    ok(t.x.colSession.length === 0, 'Codex A207: a venda de 2 volumes da lista não entra com um bipe'); }

  /* a regra de casamento não voltou a ter "contém" / sufixo / 13 finais */
  const fonte = fs.readFileSync(path.join(PUB, '08-scan-etiquetas.js'), 'utf8');
  const m = fonte.slice(fonte.indexOf('  function match(p){'), fonte.indexOf('  var pkg=null, wrongPkg=null, already=null;'));
  ok(m.length > 100 && !/endsWith\(|indexOf\(c\)|c\.indexOf\(|slice\(-13\)/.test(m), 'a regra de casamento não tem comparação por pedaço');
  ok(/v16\/(08-[a-z]|(09|1[0-9])-)/.test(fs.readFileSync(path.join(PUB, 'index.html'), 'utf8')), 'a versão do index.html subiu (o galpão não fica com o front velho do cache)');

  if (falhas) { console.error('\n✗ ' + falhas + ' falha(s)'); process.exit(1); }
  console.log('\n✓ bipe exato e volumes (Codex A205–A207)');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
