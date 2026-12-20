'use strict';
/* test/fotos-veiculo-trava.test.js — A TRAVA DAS FOTOS DO VEÍCULO É DO CICLO DA CÂMERA (20/12 — auditoria do Codex A213:
   "interromper as fotos do veículo bloqueia a próxima coleta").
   O caso do Codex: "A primeira foto ativa `_tirando_fotos` e só a terceira desativa. Fechar a câmera antes ou deixar a coleta
   expirar conserva a trava. A próxima escolha de cartão retorna sem aviso." O teste dele: "Tirar uma foto, fechar a câmera e o
   cartão e selecionar outro. Conferir a trava e o cartão ativo. Repetir com três fotos como controle." O aceite: "Vincular a trava
   ao ciclo de abertura e fechamento da câmera, inclusive no abandono. Preservar as fotos já tiradas ao continuar na mesma coleta."
   O app DE VERDADE (public/01…12, no mesmo escopo); a câmera e o DOM de mentira. */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const PUB = path.join(__dirname, '..', 'public');
const noop = () => {};
const vazar = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

function tela() {
  const els = {}, store = {}, avisos = [], timers = [];
  const classes = (nome) => { const c = new Set(); return { add: (k) => c.add(k), remove: (k) => c.delete(k), contains: (k) => c.has(k), toggle: noop, has: (k) => c.has(k) }; };
  const elemento = (id) => ({ id, value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, classList: classes(id), videoWidth: 640, videoHeight: 480,
    getContext: () => ({ drawImage: noop }), toDataURL: () => 'data:VEICULO', scrollIntoView: noop, focus: noop, addEventListener: noop, click: noop,
    querySelectorAll: () => [], querySelector: () => null, removeAttribute: noop, setAttribute: noop });
  const doc = { getElementById: (id) => (els[id] = els[id] || elemento(id)), createElement: () => elemento(''), addEventListener: noop, querySelectorAll: () => [], body: { appendChild: noop }, querySelector: () => null };
  const trilha = { getTracks: () => [{ stop: noop }] };
  const x = { console: { log: noop, warn: noop, error: noop }, document: doc, confirm: () => true, alert: noop,
    navigator: { mediaDevices: { getUserMedia: () => Promise.resolve(trilha) } },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    setInterval: () => 0, clearInterval: noop, clearTimeout: noop, addEventListener: noop, setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; } };
  x.window = x; vm.createContext(x);
  for (const f of fs.readdirSync(PUB).sort().filter((f) => /^(01|02|03|05|06|07|08|09|10|12)-.*\.js$/.test(f))) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), x, { filename: f });
  Object.assign(x, { toast: (m, t) => avisos.push([m, t]), flash: noop, showFb: noop, beepSuccess: noop, beepError: noop, openModal: noop, closeTopModal: noop,
    renderPkgList: noop, renderProgress: noop, renderMktGrid: noop, updateBadge: noop, startColetaTimer: noop, clearColetaTimer: noop, stopCamera: noop, startCamera: noop,
    renderActiveUsers: noop, renderDia: noop, syncToServer: noop, renderProblemaList: noop, renderProblemaSelect: noop, checkAuth: noop,
    currentUser: 'turno', baseConfiavel: true, apiFetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }) });
  x.packages = []; x.scans = []; x.problemaPkgs = []; x.colSession = [];
  const rodar = (c) => vm.runInContext(c, x);
  return { x, els, avisos, timers, rodar,
    trava: () => rodar('_tirando_fotos'),
    cameraAberta: () => doc.getElementById('cameraOverlay').classList.has('show'),
    abrir: async () => { x.abrirCameraFoto(); await vazar(); },
    tirar: () => x.capturarFotoVeiculo(),
    soltarTimers: () => { timers.splice(0).forEach((t) => t.f()); } };
}

(async () => {
  /* ═══ o caso do Codex: uma foto, fechar a câmera, fechar o card, abrir outro ═══ */
  let t = tela();
  t.x.selectMkt('ml');
  assert.strictEqual(t.x.activeMkt, 'ml', '(o card ML abriu)');
  await t.abrir();
  assert.deepStrictEqual([t.cameraAberta(), t.trava()], [true, true], 'a câmera aberta liga a trava (não dá pra trocar de card com a câmera na frente)');
  t.tirar();
  assert.strictEqual(t.x.fotosVeiculo.length, 1, '(uma foto)');
  t.x.fecharCameraVeiculo();
  assert.deepStrictEqual([t.cameraAberta(), t.trava()], [false, false], 'Codex A213: fechar a câmera com 1 foto DESLIGA a trava (antes ficava ligada até a 3ª foto)');
  assert.strictEqual(t.x.fotosVeiculo.length, 1, 'e a foto tirada fica pra esta coleta');
  t.x.selectMkt('ml');   /* (o toque no card ativo fecha a coleta) */
  assert.strictEqual(t.x.activeMkt, '', '(o card fechou)');
  t.x.selectMkt('shopee');
  assert.strictEqual(t.x.activeMkt, 'shopee', 'Codex A213: o próximo card ABRE (o Codex mediu o retorno sem aviso, com o card anterior)');

  /* ═══ continuar na MESMA coleta: as fotos ficam, e reabrir a câmera segue de onde parou ═══ */
  t = tela();
  t.x.selectMkt('ml');
  await t.abrir(); t.tirar(); t.x.fecharCameraVeiculo();
  await t.abrir();
  assert.deepStrictEqual([t.cameraAberta(), t.trava(), t.x.fotosVeiculo.length], [true, true, 1], 'reabrir a câmera na mesma coleta: a trava volta, a 1ª foto continua');
  t.tirar(); t.tirar();
  assert.strictEqual(t.x.fotosVeiculo.length, 3, '(as 3 fotos)');
  assert.strictEqual(t.trava(), true, 'a 3ª foto: a câmera ainda está na tela (fecha em seguida) — a trava continua até ela fechar');
  t.soltarTimers();
  assert.deepStrictEqual([t.cameraAberta(), t.trava()], [false, false], 'o controle do Codex: com 3 fotos, a câmera fecha sozinha e a trava sai');
  t.x.selectMkt('ml'); t.x.selectMkt('magalu');
  assert.strictEqual(t.x.activeMkt, 'magalu', 'e o próximo card abre');

  /* ═══ o abandono: a coleta acaba com a câmera aberta (expirar, fechar pela tela) ═══ */
  t = tela();
  t.x.selectMkt('ml');
  await t.abrir(); t.tirar();
  t.x.closeColeta();
  assert.deepStrictEqual([t.cameraAberta(), t.trava()], [false, false], 'Codex A213: a coleta acabou com a câmera aberta — a câmera fecha e a trava sai');
  t.x.selectMkt('shopee');
  assert.strictEqual(t.x.activeMkt, 'shopee', 'e o próximo card abre');
  assert.deepStrictEqual(Array.from(t.x.fotosVeiculo), [], 'a coleta nova começa sem as fotos da anterior (como sempre)');

  /* ═══ com a câmera aberta, trocar de card avisa (antes voltava calado) ═══ */
  t = tela();
  t.x.selectMkt('ml');
  await t.abrir();
  t.x.selectMkt('shopee');
  assert.deepStrictEqual([t.x.activeMkt, t.avisos.some((a) => /Feche a câmera das fotos do veículo/.test(a[0]))], ['ml', true], 'com a câmera aberta o card não troca — e a tela diz por quê');

  /* ═══ a câmera que não abriu (sem permissão: vai pro modo alternativo) não liga a trava ═══ */
  t = tela();
  t.x.navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error('negado'));
  t.x.selectMkt('ml');
  await t.abrir();
  assert.deepStrictEqual([t.cameraAberta(), t.trava()], [false, false], 'a câmera recusada não deixa trava');

  console.log('ok — a trava das fotos do veículo é do ciclo da câmera (Codex A213): fechar a câmera com 1 foto, ou a coleta acabar com ela aberta, solta a trava e o próximo card abre; as fotos ficam na mesma coleta; com a câmera aberta, trocar de card avisa');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
