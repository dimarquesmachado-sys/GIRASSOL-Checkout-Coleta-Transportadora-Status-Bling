'use strict';
/* test/magalu-escolha.test.js — A ESCOLHA MANUAL DO MAGALU CONCLUI A MESMA LEITURA, UMA VEZ, COM A FOTO (20/12 — auditoria do Codex
   A212: "a escolha manual do Magalu pode deixar o pacote sem bipe e sem foto").
   O caso do Codex: "A leitura do QR já ocupa a janela de dois segundos contra repetição. A seleção manual associa o rastreio e chama
   o leitor outra vez. Se a escolha for rápida, o leitor sai imediatamente. Se for lenta, recebe foto nula." O teste dele: "Li um
   QR sintético com `TAG_CODE`, passei uma foto e selecionei imediatamente um pedido sem rastreio. O número ficou gravado e a
   quantidade de bipes continuou zero." O aceite: "Concluir a mesma leitura uma única vez, com a foto original e nova validação do
   cartão e do pedido. Confirmar em 0,5 s e em 3 s deve produzir um bipe cada."
   O app DE VERDADE (public/01…12, no mesmo escopo; a câmera e o relógio de mentira). */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const PUB = path.join(__dirname, '..', 'public');
const noop = () => {};

function tela() {
  const els = {}, store = {}, fb = [], modais = [];
  let agora = 1766000000000;
  const elemento = () => ({ value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, classList: { remove: noop, add: noop, contains: () => false, toggle: noop },
    getContext: () => ({ drawImage: noop }), toDataURL: () => 'foto', scrollIntoView: noop, focus: noop, addEventListener: noop,
    querySelectorAll: () => [], querySelector: () => null, removeAttribute: noop, setAttribute: noop });
  const doc = { getElementById: (id) => (els[id] = els[id] || elemento()), createElement: elemento, addEventListener: noop, querySelectorAll: () => [], body: { appendChild: noop }, querySelector: () => null };
  const DataFalsa = class extends Date { constructor(...a) { if (a.length) super(...a); else super(agora); } static now() { return agora; } };
  const x = { console: { log: noop, warn: noop, error: noop }, document: doc, navigator: {}, confirm: () => true, alert: noop, Date: DataFalsa,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    setInterval: noop, clearInterval: noop, clearTimeout: noop, addEventListener: noop, setTimeout: () => 0 };
  x.window = x; vm.createContext(x);
  for (const f of fs.readdirSync(PUB).sort().filter((f) => /^(01|02|03|05|06|07|08|09|10|12)-.*\.js$/.test(f))) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), x, { filename: f });
  const fotos = [];
  Object.assign(x, { showModal: noop, openModal: (h) => modais.push(h), closeTopModal: noop, toast: noop, flash: noop, showFb: (m, t) => fb.push([m, t]), beepSuccess: noop, beepError: noop,
    renderPkgList: noop, renderProgress: noop, renderMktGrid: noop, updateBadge: noop, startColetaTimer: noop, stopCamera: noop,
    renderActiveUsers: noop, renderDia: noop, syncToServer: noop, startCamera: noop, renderFotosVeiculo: noop, uploadScanPhoto: (b, f) => fotos.push([b.etiqueta, f]),
    renderProblemaList: noop, renderProblemaSelect: noop, checkAuth: noop, currentUser: 'turno', activeMkt: 'magalu', baseConfiavel: true, detectFlexML: undefined,
    apiFetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '{}' }) });
  x.colSession = []; x.scans = []; x.problemaPkgs = [];
  const dia = x.todayStr();
  const p = (i, o) => Object.assign({ destinatario: 'TESTE', blingId: String(i), numero: String(500 + i), etiqueta: 'ETQ' + i, date: dia, mkt: 'magalu', status: 'pendente' }, o || {});
  const ler = (cod, foto) => { x.scanPaused = false; x.handleScan(cod, foto); };
  return { x, p, ler, fb, fotos, modais, passar: (ms) => { agora += ms; } };
}
const QR = (tag) => '{"TAG_CODE":"' + tag + '","SELLER":"x"}';

(async () => {
  /* ═══ o caso do Codex: escolher em 0,5 s e em 3 s — um bipe cada, com a foto ═══ */
  for (const espera of [500, 3000]) {
    const t = tela();
    t.x.packages = [t.p(1), t.p(2)];
    t.ler(QR('191372159'), 'data:FOTO1');
    assert.strictEqual(t.modais.length, 1, '(a leitura sem casamento abre a escolha)');
    assert.strictEqual(t.x.scanPaused, true, '(a câmera pausa durante a escolha)');
    t.passar(espera);
    t.x.selectMagaluPkg('ETQ2', '191372159');
    assert.deepStrictEqual(Array.from(t.x.colSession), ['ETQ2'], 'Codex A212: escolher em ' + espera + ' ms conclui a leitura — o pedido entra na coleta (o Codex mediu zero bipes)');
    assert.deepStrictEqual(t.x.scans.map((s) => [s.etiqueta, s.photo]), [['ETQ2', 'data:FOTO1']], 'um bipe só, com a foto ORIGINAL da leitura (' + espera + ' ms)');
    assert.deepStrictEqual(t.fotos, [['ETQ2', 'data:FOTO1']], 'e a foto vai pra fila de envio');
    assert.strictEqual(t.x.packages.filter((q) => q.etiqueta === 'ETQ2')[0].numeracao, '191372159', 'o rastreio fica associado');
    /* a escolha não é concluída duas vezes (dois toques) */
    t.x.selectMagaluPkg('ETQ2', '191372159');
    assert.strictEqual(t.x.scans.length, 1, 'o segundo toque não faz outro bipe');
    t.x.selectMagaluPkg('ETQ1', '191372159');
    assert.deepStrictEqual([t.x.scans.length, t.x.packages[0].numeracao], [1, undefined], 'nem o toque em OUTRO pedido da mesma lista (a leitura já foi concluída: a mesma etiqueta não vira dois pedidos)');
    assert.strictEqual(t.x.scanPaused, false, 'a câmera volta');
  }

  /* ═══ a nova validação: o cartão, a coleta e o pedido na hora da escolha ═══ */
  const casos = [
    ['o card mudou', (t) => { t.x.activeMkt = 'ml'; }, /coleta mudou/],
    ['a coleta foi fechada/trocada', (t) => { t.x.novaGeracaoColeta(); }, /coleta mudou/],
    ['o pedido saiu de pendente', (t) => { t.x.packages[1].status = 'coletado'; }, /não está mais disponível/],
    ['o pedido ganhou OUTRO rastreio', (t) => { t.x.packages[1].numeracao = 'OUTRO9999'; }, /não está mais disponível/],
    ['o pedido já está na coleta', (t) => { t.x.colSession.push('ETQ2'); }, /não está mais disponível/],
    ['o pedido foi cancelado', (t) => { t.x.pedidoCancelado = (q) => q.etiqueta === 'ETQ2'; }, /não está mais disponível/],
    ['o pedido sumiu da lista', (t) => { t.x.packages.splice(1, 1); }, /não está mais disponível/],
  ];
  for (const [nome, muda, aviso] of casos) {
    const t = tela();
    t.x.packages = [t.p(1), t.p(2)];
    t.ler(QR('191372159'), 'data:F');
    muda(t);
    const antes = t.x.colSession.length;
    t.x.selectMagaluPkg('ETQ2', '191372159');
    assert.strictEqual(t.x.scans.length, 0, nome + ': nenhum bipe');
    assert.strictEqual(t.x.colSession.length, antes, nome + ': a coleta não muda');
    assert.ok(t.fb.some((f) => aviso.test(f[0])), nome + ': a tela avisa — ' + JSON.stringify(t.fb.slice(-1)));
    const p2 = t.x.packages.filter((q) => q.etiqueta === 'ETQ2')[0];
    if (p2 && nome !== 'o pedido ganhou OUTRO rastreio') assert.ok(!p2.numeracao, nome + ': o rastreio não é associado');
    if (nome === 'o pedido ganhou OUTRO rastreio') assert.strictEqual(p2.numeracao, 'OUTRO9999', nome + ': o rastreio dele não é trocado');
  }
  /* o pedido que ganhou o MESMO rastreio enquanto a escolha estava aberta (a lista do Bling trouxe) continua valendo */
  { const t = tela();
    t.x.packages = [t.p(1), t.p(2)];
    t.ler(QR('191372159'), 'data:F');
    t.x.packages[1].numeracao = '0191372159';
    t.x.selectMagaluPkg('ETQ2', '191372159');
    assert.deepStrictEqual(Array.from(t.x.colSession), ['ETQ2'], 'o mesmo rastreio (zeros à esquerda) não impede'); }

  /* ═══ cancelar descarta a leitura; a escolha sem leitura guardada não faz nada ═══ */
  { const t = tela();
    t.x.packages = [t.p(1), t.p(2)];
    t.ler(QR('191372159'), 'data:F');
    assert.ok(/magaluEscolha=null;closeTopModal\(\);scanPaused=false;/.test(t.modais[0]), 'o Cancelar da escolha descarta a leitura guardada');
    vm.runInContext('magaluEscolha=null; scanPaused=false;', t.x);
    t.x.selectMagaluPkg('ETQ2', '191372159');
    assert.deepStrictEqual([t.x.scans.length, t.x.packages[1].numeracao, t.fb.some((f) => /expirou/.test(f[0]))], [0, undefined, true], 'sem a leitura guardada: nada é associado nem bipado, e a tela avisa');
    /* a escolha de uma leitura com OUTRO código (a escolha antiga, depois de uma nova leitura) não conclui a nova com o código velho */
    t.ler(QR('222222222'), 'data:G');
    t.x.selectMagaluPkg('ETQ2', '191372159');
    assert.deepStrictEqual([t.x.scans.length, t.x.packages[1].numeracao], [0, undefined], 'o toque numa escolha antiga (outro código) não conclui a leitura nova'); }

  console.log('ok — a escolha manual do Magalu conclui a mesma leitura uma vez, com a foto original (Codex A212): 0,5 s e 3 s dão um bipe cada; card, coleta e pedido são conferidos de novo; cancelar descarta');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
