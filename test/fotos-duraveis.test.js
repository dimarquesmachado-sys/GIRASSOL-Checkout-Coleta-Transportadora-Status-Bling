'use strict';
/* test/fotos-duraveis.test.js — 16/12/2026, auditoria do Codex A221 ("Fotos obrigatórias não sobrevivem ao recarregamento antes do
   envio") e A222 ("A segunda foto da mesma etiqueta pode substituir a primeira") — o item E4 da conferência, 3ª parte.
   1. O APARELHO (os arquivos DE VERDADE do front numa tela de mentira, vm): a foto entra numa fila guardada no aparelho antes do
      envio e só sai dela com o servidor confirmando; sobrevive a recarregar; o topo mostra quantas faltam; a foto da etiqueta vai
      pela empresa e pela identidade DO BIPE (duas fotos da mesma etiqueta no mesmo dia não se sobrepõem, em qualquer ordem), e o
      histórico abre a foto daquele bipe (o bipe antigo, sem a chave nova, segue com a chave de antes).
   2. O SERVIDOR (server.js de verdade): sem o Supabase — ou com ele falhando — a foto vai pro DISCO (não mais pra memória) e
      continua lá depois de reiniciar; chave inválida é recusada. */
const vm = require('vm'), fs = require('fs'), path = require('path'), assert = require('assert');
const T = require('./_servidor.js');
const PUB = path.join(__dirname, '..', 'public');
const noop = () => {};
const vazar = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };

function tela(jaGuardado, extras) {
  const els = {}, store = Object.assign({}, jaGuardado), avisos = [], chamadas = [];
  let responder = () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });
  const elemento = () => ({ value: '', textContent: '', innerHTML: '', title: '', dataset: {}, style: {}, classList: { remove: noop, add: noop, contains: () => false, toggle: noop },
    scrollIntoView: noop, focus: noop, addEventListener: noop, querySelectorAll: () => [], querySelector: () => null, removeAttribute: noop, setAttribute: noop });
  const doc = { getElementById: (id) => (els[id] = els[id] || elemento()), createElement: elemento, addEventListener: noop, querySelectorAll: () => [], body: { appendChild: noop }, querySelector: () => null };
  const x = { console: { log: noop, warn: noop, error: noop }, document: doc, navigator: {}, confirm: () => true, alert: noop, history: { pushState: noop, back: noop, state: null },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    setInterval: noop, clearInterval: noop, clearTimeout: noop, addEventListener: noop, setTimeout: noop };
  Object.assign(x, extras || {});
  x.window = x; vm.createContext(x);
  for (const f of fs.readdirSync(PUB).sort().filter((f) => /^(01|02|03|05|06|07|08|09|10|11|12)-.*\.js$/.test(f))) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), x, { filename: f });
  Object.assign(x, { toast: (m, t) => avisos.push([m, t]), showFb: noop, beepError: noop, beepSuccess: noop, renderPkgList: noop, renderMktGrid: noop, updateBadge: noop, syncToServer: noop,
    apiFetch: (c, o) => { chamadas.push([c, o && o.body ? JSON.parse(o.body) : null]); return Promise.resolve().then(() => responder(c, o)); } });
  return { x, store, els, avisos, chamadas, responde: (f) => { responder = f; },
    fila: () => JSON.parse(store.expv5_fotos_pendentes || '{}') };
}
const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo });
const bipe = (etq, ts) => ({ etiqueta: etq, mkt: 'ml', date: '2026-12-16', time: '10:00', ts, user: 'ana' });

(async () => {
  /* ═══ 1 — A221: a foto da etiqueta fica guardada até o servidor confirmar, mesmo recarregando ═══ */
  let t = tela();
  t.responde(() => { throw new Error('sem rede'); });
  const s1 = bipe('ETQ1', 1000);
  t.x.scans = [s1];
  t.x.uploadScanPhoto(t.x.scans[0], 'data:image/jpeg;base64,FOTO1');
  await vazar();
  const chave1 = t.x.scans[0].photoKey;
  assert.ok(/^scan_girassol_S_ETQ1_2026-12-16_10-00-1000$/.test(chave1), 'Codex A222: a chave da foto leva a empresa e a identidade do bipe: ' + chave1);
  assert.deepStrictEqual(Object.values(t.fila()).map((i) => [i.tipo, i.key, i.photo]), [['scan', chave1, 'data:image/jpeg;base64,FOTO1']], 'Codex A221: sem rede, a foto fica guardada no aparelho');
  assert.strictEqual(t.els.fotoPend.textContent, '📷 1', 'o topo mostra quantas fotos faltam');
  /* recarregou (só o que estava guardado volta) — e a rede voltou */
  const guardado = Object.assign({}, t.store);
  t = tela(guardado);
  t.x.scans = JSON.parse(guardado.expv5_scans);
  t.responde(() => resp(200, { ok: true, url: 'https://supa/' + chave1 }));
  t.x.enviarFotosPendentes(); await vazar();
  assert.deepStrictEqual(t.chamadas.map((c) => [c[0], c[1].key, c[1].photo]), [['/photos/scan', chave1, 'data:image/jpeg;base64,FOTO1']], 'Codex A221: depois de recarregar, a foto guardada é enviada');
  assert.deepStrictEqual([Object.keys(t.fila()).length, t.x.scans[0].photoUrl, t.els.fotoPend.style.display], [0, 'https://supa/' + chave1, 'none'], 'com a confirmação, sai da fila e o bipe ganha o link');
  /* o servidor não confirmou (502): fica */
  t = tela(guardado);
  t.responde(() => resp(502, { ok: false }));
  t.x.enviarFotosPendentes(); await vazar();
  assert.strictEqual(Object.keys(t.fila()).length, 1, '502: a foto continua guardada');
  t.responde(() => resp(200, { ok: false }));
  t.x.enviarFotosPendentes(); await vazar();
  assert.strictEqual(Object.keys(t.fila()).length, 1, '200 sem ok: continua guardada');

  /* ═══ 2 — A222: duas fotos da mesma etiqueta no mesmo dia — chaves diferentes, cada uma no seu bipe, em qualquer ordem ═══ */
  t = tela();
  const a = bipe('ETQ9', 2000), b = bipe('ETQ9', 3000);
  t.x.scans = [b, a];
  const pend = [];
  t.responde((c, o) => new Promise((ok) => pend.push(() => ok(resp(200, { ok: true, url: 'https://supa/' + JSON.parse(o.body).key })))));
  t.x.uploadScanPhoto(t.x.scans[1], 'data:A'); await vazar();
  t.x.uploadScanPhoto(t.x.scans[0], 'data:B'); await vazar();
  assert.notStrictEqual(t.x.scans[0].photoKey, t.x.scans[1].photoKey, 'Codex A222: o 2º bipe da mesma etiqueta tem outra chave');
  while (pend.length) { pend.pop()(); await vazar(); }   /* (as respostas chegam na ordem inversa) */
  assert.deepStrictEqual(t.x.scans.map((s) => s.photoUrl), ['https://supa/' + t.x.scans[0].photoKey, 'https://supa/' + t.x.scans[1].photoKey], 'Codex A222: cada foto fica no SEU bipe, em qualquer ordem');
  /* o histórico abre a foto DAQUELE bipe; o bipe antigo (sem photoKey) usa a chave de antes */
  let pediu = null;
  t.x.getPhotoFromServer = (k, cb) => { pediu = k; cb(null); };
  t.x.openModal = noop;
  t.x.scans = [Object.assign({}, b, { photoKey: 'scan_girassol_B' }), Object.assign({}, a, { photoKey: 'scan_girassol_A' }), { etiqueta: 'ETQ9', mkt: 'ml', date: '2026-12-10', time: '09:00', ts: 500, user: 'ana' }];
  t.x.verFotoScan('ETQ9', t.x.scanIdOf(t.x.scans[1]));
  assert.strictEqual(pediu, 'scan_girassol_A', 'Codex A222: o histórico abre a foto do bipe clicado (não a 1ª da etiqueta)');
  t.x.verFotoScan('ETQ9', t.x.scanIdOf(t.x.scans[2]));
  assert.strictEqual(pediu, 'scan_ETQ9_2026-12-10', 'o bipe antigo segue com a chave de antes (etiqueta + dia)');
  const hist = fs.readFileSync(path.join(PUB, '10-dia-historico-calendario.js'), 'utf8');
  assert.strictEqual((hist.match(/onclick="verFotoScan\(this\.dataset\.et,this\.dataset\.sid\)"/g) || []).length, 3, 'as 3 listas do histórico mandam a identidade do bipe');
  assert.strictEqual((hist.match(/photoSrc=fotoDoBipe\(s\)/g) || []).length, 3, 'e mostram a foto pela chave do bipe (25/12: pelo servidor, com login — test/foto-so-com-login.test.js)');

  /* ═══ 3 — A221: as fotos do veículo: uma por vez, cada uma guardada até a confirmação dela ═══ */
  t = tela();
  let n = 0;
  t.responde(() => (++n === 2 ? resp(502, { ok: false, falhas: [1] }) : resp(200, { ok: true, count: 1 })));
  t.x.uploadLotePhotos('lote_ml_1734', ['data:V0', 'data:V1', 'data:V2']);
  await vazar();
  const restam = Object.values(t.fila()).map((i) => i.idx).sort();
  assert.ok(restam.indexOf(1) !== -1 && restam.indexOf(0) === -1, 'Codex A221: a foto do veículo que falhou fica guardada; a enviada sai (' + JSON.stringify(restam) + ')');
  assert.deepStrictEqual(t.chamadas.filter((c) => c[0] === '/photos/lote').map((c) => [c[1].loteId, c[1].fotos.length]).slice(0, 1), [['lote_ml_1734', 1]], 'cada foto vai sozinha, no índice dela');
  assert.ok(/📷 [12]/.test(t.els.fotoPend.textContent), t.els.fotoPend.textContent);

  /* ═══ 3b — (PR #50, Codex) o bipe já nasce com a chave da foto: o 1º envio dele leva a chave ═══ */
  { const t5 = tela();
    let chaveNoEnvio = 'nao-enviou';
    Object.assign(t5.x, { syncToServer: () => { chaveNoEnvio = t5.x.scans[0] && t5.x.scans[0].photoKey; }, startColetaTimer: noop, scanPaused: false, lastCode: '' });
    t5.x.packages = [{ blingId: '5', numero: '205', etiqueta: 'ETQ5', date: t5.x.todayStr(), mkt: 'ml', status: 'pendente', destinatario: 'X' }];
    t5.x.activeMkt = 'ml'; t5.x.colSession = []; t5.x.scans = []; t5.x.problemaPkgs = [];
    t5.responde(() => resp(503, {}));
    t5.x.handleScan('ETQ5', 'data:F5'); await vazar();
    assert.ok(/^scan_girassol_S_ETQ5_/.test(chaveNoEnvio || ''), '(PR #50, Codex) o 1º envio do bipe já leva a chave da foto: ' + chaveNoEnvio); }

  /* ═══ 3c — (PR #50, Codex) o IndexedDB ainda abrindo: quem chega espera — nada vai pro localStorage sem ser lido depois ═══ */
  { const dados = new Map();
    const loja = { put(v) { dados.set(v.id, v); }, delete(id) { dados.delete(id); },
      openCursor() { const req = {}, vals = [...dados.values()]; let i = 0; const passo = () => { req.result = i < vals.length ? { value: vals[i], continue() { i++; setImmediate(passo); } } : null; if (req.onsuccess) req.onsuccess(); }; setImmediate(passo); return req; } };
    const db = { transaction() { const tx = { objectStore: () => loja }; setImmediate(() => tx.oncomplete && tx.oncomplete()); return tx; } };
    const idb = { open() { const r = {}; setTimeout(() => { r.result = db; if (r.onupgradeneeded) r.onupgradeneeded(); r.onsuccess(); }, 30); return r; } };
    const t6 = tela({ expv5_fotos_pendentes: JSON.stringify({ 'scan:velha': { id: 'scan:velha', tipo: 'scan', key: 'scan_velha', photo: 'data:V', criado: 1 } }) }, { indexedDB: idb });
    let gravou = [];
    t6.x.fotoGuardar({ id: 'scan:a', tipo: 'scan', key: 'scan_a', photo: 'data:A', criado: 2 }, (ok) => gravou.push(ok));
    t6.x.fotoGuardar({ id: 'scan:b', tipo: 'scan', key: 'scan_b', photo: 'data:B', criado: 3 }, (ok) => gravou.push(ok));
    await new Promise((ok) => setTimeout(ok, 80)); await vazar();
    assert.deepStrictEqual([gravou, [...dados.keys()].sort()], [[true, true], ['scan:a', 'scan:b']], '(PR #50) gravadas no IndexedDB, mesmo chegando durante a abertura');
    let lista = null; t6.x.fotosListar((l) => { lista = Array.from(l, (i) => i.id).sort(); }); await new Promise((ok) => setTimeout(ok, 50));
    assert.deepStrictEqual(lista, ['scan:a', 'scan:b', 'scan:velha'], '(PR #50) a listagem junta o IndexedDB e o que já estava no localStorage'); }

  /* ═══ 3d — (PR #50, Codex) nem o aparelho guardou (cota cheia): a foto fica na memória e segue sendo tentada ═══ */
  { const t7 = tela();
    t7.x.localStorage.setItem = () => { throw new Error('cota'); };
    t7.responde(() => resp(503, {}));
    const s7 = bipe('ETQ7', 7000); t7.x.scans = [s7];
    t7.x.uploadScanPhoto(t7.x.scans[0], 'data:F7'); await vazar();
    assert.ok(t7.avisos.some((x) => /Não consegui guardar a foto/.test(x[0])), 'o aviso de não fechar o app');
    t7.responde(() => resp(200, { ok: true, url: 'https://supa/7' }));
    t7.x.enviarFotosPendentes(); await vazar();
    assert.deepStrictEqual([t7.chamadas.filter((c) => c[0] === '/photos/scan').length, t7.x.scans[0].photoUrl], [2, 'https://supa/7'], '(PR #50, Codex) a foto só na memória é tentada de novo na próxima vez — e vai'); }

  /* ═══ 3e — (PR #50, Codex) o envio que não responde não trava a fila: em 60 s conta como falha e a próxima vez manda de novo ═══ */
  { const timers = [];
    const t8 = tela(undefined, { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } });
    t8.responde(() => new Promise(() => {}));   /* (pendurado) */
    t8.x.scans = [bipe('ETQ8', 8000)];
    t8.x.uploadScanPhoto(t8.x.scans[0], 'data:F8'); await vazar();
    t8.x.enviarFotosPendentes(); await vazar();
    assert.strictEqual(t8.chamadas.filter((c) => c[0] === '/photos/scan').length, 1, 'pendurado: só um envio em andamento');
    timers.filter((x) => x.ms === 60000).forEach((x) => x.fn()); await vazar();
    t8.x.enviarFotosPendentes(); await vazar();
    assert.ok(t8.chamadas.filter((c) => c[0] === '/photos/scan').length >= 2 && Object.keys(t8.fila()).length === 1, '(PR #50, Codex) passado o prazo, a foto continua guardada e é enviada de novo'); }

  /* ═══ 3f — (PR #50, Codex) no localStorage, as fotos não tomam o espaço dos bipes: a grande demais fica na memória ═══ */
  { const t9 = tela();
    t9.responde(() => resp(503, {}));
    t9.x.scans = [bipe('ETQ10', 9000)];
    t9.x.uploadScanPhoto(t9.x.scans[0], 'data:' + 'X'.repeat(1600000)); await vazar();
    assert.ok(!t9.store.expv5_fotos_pendentes && t9.avisos.some((x) => /Não consegui guardar a foto/.test(x[0])), '(PR #50, Codex) acima do teto, não vai pro localStorage (fica na memória, com o aviso)');
    let l9 = null; t9.x.fotosListar((l) => { l9 = l.length; }); await vazar();
    assert.strictEqual(l9, 1, 'e continua na fila de envio'); }

  /* ═══ 4 — O SERVIDOR: o disco (não a memória) quando o Supabase não guarda ═══ */
  const pastas = [];
  const nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let s = null;
  try {
    const pasta = nova();
    s = await T.subir(pasta);
    const tk = await s.entrar('ana');
    let r = await s.pedir('POST', '/photos/scan', { key: 'scan_girassol_S_E1_x-1', photo: 'data:image/jpeg;base64,AAA' }, tk);
    assert.deepStrictEqual([r.st, r.j.ok, r.j.duravel], [200, true, true], 'sem Supabase: confirma só porque gravou no disco');
    assert.ok(fs.existsSync(path.join(pasta, 'fotos-pendentes', 'scan_girassol_S_E1_x-1')), 'Codex A221: a foto está no disco do servidor');
    r = await s.pedir('POST', '/photos/scan', { key: '../segredo', photo: 'x' }, tk);
    assert.strictEqual(r.st, 400, 'chave que não é nome de arquivo: recusada');
    r = await s.pedir('POST', '/photos/lote', { loteId: 'lote_ml_9', fotos: [null, 'data:L1'] }, tk);
    assert.deepStrictEqual([r.st, r.j.ok, fs.existsSync(path.join(pasta, 'fotos-pendentes', 'lote_lote_ml_9_1'))], [200, true, true], 'a foto do veículo também vai pro disco, no índice dela');
    await s.parar();
    s = await T.subir(pasta);
    const tk2 = await s.entrar('ana');
    r = await s.pedir('GET', '/photos/scan/scan_girassol_S_E1_x-1', undefined, tk2);
    assert.deepStrictEqual([r.st, r.j.photo], [200, 'data:image/jpeg;base64,AAA'], 'Codex A221: depois de reiniciar, a foto continua lá (antes: só na memória — perdida)');
    r = await s.pedir('GET', '/photos/lote/lote_ml_9/1', undefined, tk2);
    assert.deepStrictEqual([r.st, r.j.photo], [200, 'data:L1'], 'e a do veículo');
    await s.parar();
    /* com o Supabase configurado mas fora do ar (a ida à internet responde 503 no teste): o disco guarda */
    const pasta2 = nova();
    s = await T.subir(pasta2, { env: { SUPABASE_KEY: 'chave-de-teste' } });
    const tk3 = await s.entrar('ana');
    r = await s.pedir('POST', '/photos/scan', { key: 'scan_girassol_S_E2_x-2', photo: 'data:image/jpeg;base64,BBB' }, tk3);
    assert.deepStrictEqual([r.st, r.j.ok, fs.existsSync(path.join(pasta2, 'fotos-pendentes', 'scan_girassol_S_E2_x-2'))], [200, true, true], 'Codex A221: Supabase falhando — o disco guarda (antes: memória)');
    r = await s.pedir('GET', '/photos/scan/scan_girassol_S_E2_x-2', undefined, tk3);
    assert.strictEqual(r.j.photo, 'data:image/jpeg;base64,BBB', 'e a leitura acha a do disco antes do link do Supabase');
    await s.parar();
    /* (PR #50, Codex) o Supabase PENDURADO (não responde): o prazo solta — a foto vai pro disco e a resposta chega */
    const pasta3 = nova();
    s = await T.subir(pasta3, { env: { SUPABASE_KEY: 'chave-de-teste', EXPEDICAO_TESTE_INTERNET_PENDURA: '1', FOTO_SUPABASE_PRAZO_MS: '400' } });
    const tk4 = await s.entrar('ana');
    const t0 = Date.now();
    r = await Promise.race([s.pedir('POST', '/photos/scan', { key: 'scan_girassol_S_E3_x-3', photo: 'data:image/jpeg;base64,CCC' }, tk4),
      new Promise((ok) => setTimeout(() => ok({ st: 'sem resposta em 8 s', j: {} }), 8000))]);
    assert.ok(r.st === 200 && r.j.ok && fs.existsSync(path.join(pasta3, 'fotos-pendentes', 'scan_girassol_S_E3_x-3')) && Date.now() - t0 < 5000, '(PR #50, Codex) Supabase pendurado: o prazo solta e o disco guarda');
  } finally { if (s) await s.parar(); for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } } }
  assert.ok(/id="fotoPend"/.test(fs.readFileSync(path.join(PUB, 'index.html'), 'utf8')), 'o topo do app tem o aviso das fotos');
  console.log('ok — fotos duráveis (Codex A221/A222): guardadas no aparelho até a confirmação, chave por empresa e bipe, histórico pelo bipe, e o servidor guarda no disco (não na memória)');
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
