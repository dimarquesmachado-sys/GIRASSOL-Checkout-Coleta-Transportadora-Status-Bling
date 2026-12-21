'use strict';
/* test/card-todos-coletados.test.js — "TODOS COLETADOS" SÓ COM TODOS COLETADOS (20/12 — auditoria do Codex A214: "'Todos coletados'
   inclui pacotes com problema").
   O caso do Codex: "O cartão comum fica verde quando não há pendência. O FLEX acrescenta a condição de ao menos uma coleta. Ambos
   podem afirmar que todos foram coletados apesar das retenções." O teste dele: "No fechamento com uma entrega e um problema, o HTML
   do cartão comum continha 'todos coletados'. Conferir também um problema único e o caso FLEX." O aceite: "Exibir a contagem de
   problemas no cartão e reservar a conclusão integral para todos entregues. As quantidades devem bater com a aba Dia."
   O app DE VERDADE (public/01…12, no mesmo escopo) desenhando os cards (06 › renderMktGrid) e a aba Dia (10 › renderDia). */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const PUB = path.join(__dirname, '..', 'public');
const noop = () => {};

function tela() {
  const els = {}, store = {};
  const elemento = (id) => ({ id, value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, classList: { remove: noop, add: noop, contains: () => false, toggle: noop },
    scrollIntoView: noop, focus: noop, addEventListener: noop, querySelectorAll: () => [], querySelector: () => null, removeAttribute: noop, setAttribute: noop });
  const doc = { getElementById: (id) => (els[id] = els[id] || elemento(id)), createElement: () => elemento(''), addEventListener: noop, querySelectorAll: () => [], body: { appendChild: noop }, querySelector: () => null };
  const x = { console: { log: noop, warn: noop, error: noop }, document: doc, navigator: {}, confirm: () => true, alert: noop,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    setInterval: () => 0, clearInterval: noop, clearTimeout: noop, addEventListener: noop, setTimeout: () => 0 };
  x.window = x; vm.createContext(x);
  for (const f of fs.readdirSync(PUB).sort().filter((f) => /^(01|02|03|05|06|07|08|09|10|12)-.*\.js$/.test(f))) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), x, { filename: f });
  Object.assign(x, { toast: noop, flash: noop, showFb: noop, syncToServer: noop, renderActiveUsers: noop, currentUser: 'turno', activeMkt: '', apiFetch: async () => ({ ok: true, status: 200, json: async () => ({}) }) });
  x.scans = []; x.problemaPkgs = []; x.colSession = [];
  const hoje = x.todayStr();
  const P = (id, mkt, status, extra) => Object.assign({ id, blingId: id, numero: 'N' + id, etiqueta: 'E' + id, mkt, status, date: hoje, destinatario: 'T', servico: 'x' }, extra || {});
  /* o card de um marketplace (pelo nome dele no chip) → { done, sub, conta } */
  const card = (rotulo) => {
    const h = els.mktGrid.innerHTML, i = h.indexOf(rotulo); assert.ok(i >= 0, 'o card ' + rotulo + ' existe');
    const ini = h.lastIndexOf('<div class="mkt-card', i), fim = h.indexOf('<div class="mkt-card', i);
    const c = h.slice(ini, fim < 0 ? h.length : fim);
    return { done: /class="mkt-card[^"]*\bdone\b/.test(c), sub: String((/<div class="mkt-sub">([^<]*)<\/div>/.exec(c) || [])[1]).replace(/\u00a0/g, ' '), cru: (/<div class="mkt-sub">([^<]*)<\/div>/.exec(c) || [])[1], conta: Number((/<div class="mkt-count"[^>]*>(\d+)<\/div>/.exec(c) || [])[1]) };
  };
  /* a aba Dia: os números por marketplace ("N exp. · N pend. · N prob.") */
  const dia = () => { x.renderDia(); return els.dayByMkt.innerHTML; };
  return { x, P, card, dia, desenhar: (lista) => { x.packages = lista; x.renderMktGrid(); } };
}

(async () => {
  const t = tela();
  const nomeML = t.x.MKT.ml.n;

  /* ═══ o caso do Codex: uma entrega e um problema ═══ */
  t.desenhar([t.P(1, 'ml', 'coletado'), t.P(2, 'ml', 'problema')]);
  let c = t.card(nomeML);
  assert.deepStrictEqual([c.done, c.sub, c.conta], [false, '1 col · 1 prob', 0], 'Codex A214: 1 coletado + 1 problema NÃO é "todos coletados" (o Codex mediu o HTML com "todos coletados") — o card diz quantos problemas');
  assert.strictEqual(c.cru, '1\u00a0col · 1\u00a0prob', 'o número grudado na palavra (no celular estreito a linha quebra no " · ")');
  /* um problema único */
  t.desenhar([t.P(3, 'ml', 'problema')]);
  c = t.card(nomeML);
  assert.deepStrictEqual([c.done, c.sub], [false, '0 col · 1 prob'], 'um problema único: nada de "todos coletados", nem verde');
  /* pendente e problema juntos */
  t.desenhar([t.P(4, 'ml', 'pendente'), t.P(5, 'ml', 'coletado'), t.P(6, 'ml', 'problema')]);
  c = t.card(nomeML);
  assert.deepStrictEqual([c.done, c.sub, c.conta], [false, '1 pend · 1 col · 1 prob', 1], 'com pendente: a contagem de problemas vai junto');
  /* o controle: todos coletados */
  t.desenhar([t.P(7, 'ml', 'coletado'), t.P(8, 'ml', 'coletado')]);
  c = t.card(nomeML);
  assert.deepStrictEqual([c.done, c.sub], [true, '✓ todos coletados'], 'todos coletados: verde e "todos coletados", como sempre');
  t.desenhar([t.P(9, 'ml', 'pendente'), t.P(10, 'ml', 'coletado')]);
  assert.deepStrictEqual([t.card(nomeML).done, t.card(nomeML).sub], [false, '1 pend · 1 col'], 'sem problema: o texto de sempre');

  /* o card SEM pedido (os que aparecem sempre) não fica verde */
  t.desenhar([t.P(15, 'ml', 'coletado')]);
  { const vazio = t.x.ALWAYS_SHOW.filter((m) => m !== 'ml')[0];
    if (vazio) { const k = t.card(t.x.MKT[vazio].n); assert.deepStrictEqual([k.done, k.sub], [false, 'nenhum hoje'], 'card sem pedido: "nenhum hoje", sem verde'); } }
  /* status que não é nenhum dos três (fora do lote do dia) não conta como pendente — como na aba Dia */
  t.desenhar([t.P(16, 'ml', 'coletado'), t.P(17, 'ml', 'despachado')]);
  assert.deepStrictEqual([t.card(nomeML).done, t.card(nomeML).sub], [false, '0 pend · 1 col'], 'outro status: nem pendente, nem "todos coletados"');

  /* ═══ o FLEX ═══ */
  t.desenhar([t.P(11, 'ml', 'coletado', { urgente: true }), t.P(12, 'ml', 'problema', { urgente: true })]);
  c = t.card('FLEX URGENTE');
  assert.deepStrictEqual([c.done, c.sub], [false, '1 col · 1 prob'], 'Codex A214, FLEX: 1 coletado + 1 problema não é "todos coletados"');
  t.desenhar([t.P(13, 'ml', 'coletado', { urgente: true })]);
  assert.deepStrictEqual([t.card('FLEX URGENTE').done, t.card('FLEX URGENTE').sub], [true, '✓ todos coletados'], 'FLEX todo coletado: verde');
  t.desenhar([t.P(14, 'ml', 'problema', { urgente: true })]);
  assert.deepStrictEqual([t.card('FLEX URGENTE').done, t.card('FLEX URGENTE').sub], [false, '0 col · 1 prob'], 'FLEX só com problema');

  /* ═══ as quantidades batem com a aba Dia ═══ */
  const lista = [t.P(20, 'ml', 'coletado'), t.P(21, 'ml', 'coletado'), t.P(22, 'ml', 'problema'), t.P(23, 'ml', 'pendente'), t.P(24, 'shopee', 'problema'), t.P(25, 'shopee', 'coletado'),
    t.P(26, 'ml', 'coletado', { urgente: true }), t.P(27, 'ml', 'problema', { urgente: true })];
  t.desenhar(lista);
  const d = t.dia();
  const nums = (rotulo) => { const i = d.indexOf(rotulo); const trecho = d.slice(i, i + 600); return [Number((/(\d+) exp\./.exec(trecho) || [])[1] || 0), Number((/(\d+) pend\./.exec(trecho) || [])[1] || 0), Number((/(\d+) prob\./.exec(trecho) || [])[1] || 0)]; };
  const doCard = (rotulo) => { const k = t.card(rotulo); const m = /(?:(\d+) pend · )?(\d+) col(?: · (\d+) prob)?/.exec(k.sub) || []; return k.done ? null : [Number(m[2] || 0), Number(m[1] || 0), Number(m[3] || 0)]; };
  assert.deepStrictEqual([doCard(nomeML), nums(nomeML)], [[2, 1, 1], [2, 1, 1]], 'ML: o card e a aba Dia dizem as mesmas quantidades (coletados, pendentes, problemas)');
  assert.deepStrictEqual([doCard(t.x.MKT.shopee.n), nums(t.x.MKT.shopee.n)], [[1, 0, 1], [1, 0, 1]], 'Shopee: idem');
  assert.deepStrictEqual([doCard('FLEX URGENTE'), nums('FLEX')], [[1, 0, 1], [1, 0, 1]], 'FLEX: idem');

  console.log('ok — "todos coletados" só com todos coletados (Codex A214): com problema o card não fica verde e diz quantos; FLEX também; as quantidades batem com a aba Dia');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
