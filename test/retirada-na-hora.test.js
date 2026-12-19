'use strict';
/* test/retirada-na-hora.test.js — A RETIRADA VAI PRO SERVIDOR NA HORA DO TOQUE (19/12 — auditoria do Codex A197: "Cancelar uma
   bipagem deixa uma janela de até um ciclo de sincronização").
   O caso medido pelo Codex: "com base carregada e único bipe publicado, chamar cancelarScan e confirmar. Registrei uma retirada
   local e ZERO envios de scans" — o servidor só ficava sabendo no envio de 30 s, e nesse meio outro aparelho fechava o lote com
   o pacote. O aceite: "publicar a retirada imediatamente, manter a intenção até o recibo e distinguir na tela 'em envio',
   'retirada confirmada' e 'já fechado em outro aparelho'. Cobrir também suspensão do celular logo após o toque."
   Aqui, o código do app DE VERDADE (os arquivos do public/, no mesmo escopo global, como o navegador carrega), com a rede, o
   armazenamento e a tela de mentira:
     1. o X manda a retirada na hora — só ela (nenhum bipe, nenhum pacote), keepalive, mesmo sem o download ter acontecido —,
        com a intenção JÁ guardada no aparelho; a tela diz "em envio";
     2. o recibo 'retirada' tira da lista e a tela diz "retirada confirmada"; sem recibo (200 sem ele, 500, sem rede) a
        intenção FICA e vai de novo quando a tela volta, a rede volta, a página reaparece ou o app reabre — um envio por vez;
     3. o recibo 'fechado' (o pacote já tinha sido fechado num lote em outro aparelho): a intenção sai, a remoção DAQUI é
        desfeita (o registro volta pelo download), o aviso fica guardado e na tela até o "Entendi" — que só vale pro que o aviso
        mostrou;
     4. 'invalida' sai calada; o estado desconhecido e o recibo de quem não está na lista não mexem em nada;
     5. o envio de 30 s (syncToServer) continua levando a retirada junto dos bipes — e também só larga com o recibo;
     6. o ciclo de 30 s manda a retirada mesmo sem base confiável; sem sessão (a tela de login) nada sai. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PUB = path.join(__dirname, '..', 'public');
const noop = () => {};
const vazar = async () => { for (let i = 0; i < 25; i++) await new Promise(setImmediate); };
const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo });

function tela(jaGuardado) {
  const els = {}, store = Object.assign({}, jaGuardado), avisos = [], chamadas = [], modais = [], ouvintes = {}, relogios = [], ciclos = [], baixou = [];
  let responder = () => resp(200, { ok: true });
  const elemento = () => ({ value: '', textContent: '', innerHTML: '', title: '', dataset: {}, style: {}, classList: { remove: noop, add: noop, contains: () => false, toggle: noop },
    scrollIntoView: noop, focus: noop, addEventListener: noop, querySelectorAll: () => [], querySelector: () => null, removeAttribute: noop, setAttribute: noop });
  const ouvir = (ev, fn) => { (ouvintes[ev] = ouvintes[ev] || []).push(fn); };
  const doc = { getElementById: (id) => (els[id] = els[id] || elemento()), createElement: elemento, addEventListener: ouvir, querySelectorAll: () => [], body: { appendChild: noop },
    querySelector: (sel) => (sel === '[data-retiradas-fechadas]' && modais.length && modais[modais.length - 1].aberto ? {} : null) };
  const x = { console: { log: noop, warn: noop, error: noop }, document: doc, navigator: {}, confirm: () => true, alert: noop, history: { pushState: noop, back: noop, state: null },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    setInterval: (fn, ms) => { ciclos.push([fn, ms]); }, clearInterval: noop, clearTimeout: noop, addEventListener: ouvir, setTimeout: (fn, ms) => { relogios.push([fn, ms]); } };
  x.window = x; vm.createContext(x);
  for (const f of fs.readdirSync(PUB).sort().filter((f) => /^(01|02|03|05|06|07|08|09|10|11|12)-.*\.js$/.test(f))) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), x, { filename: f });
  const real = { loadFromServer: x.loadFromServer };
  Object.assign(x, { toast: (m, t) => avisos.push([m, t]), showFb: noop, beepError: noop, beepSuccess: noop, renderPkgList: noop, renderMktGrid: noop, updateBadge: noop,
    openModal: (html) => modais.push({ html, aberto: true }), closeTopModal: () => { if (modais.length) modais[modais.length - 1].aberto = false; },
    loadFromServer: (cb) => { baixou.push(1); if (cb) cb(true, false); },
    apiFetch: (c, o) => { chamadas.push([c, o && o.body ? JSON.parse(o.body) : null, !!(o && o.keepalive)]); return Promise.resolve().then(() => responder(c, o)); } });
  const rodar = (codigo) => { const v = vm.runInContext(codigo, x); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  return { x, store, els, avisos, chamadas, modais, relogios, ciclos, baixou, real, rodar, responde: (f) => { responder = f; },
    evento: (ev) => (ouvintes[ev] || []).forEach((fn) => fn()), ouvintes,
    salvo: (k) => (store[k] == null ? null : JSON.parse(store[k])), pill: () => ({ texto: els.retPend ? els.retPend.textContent : null, mostra: els.retPend ? els.retPend.style.display : null, fundo: els.retPend ? els.retPend.style.background : null, cursor: els.retPend ? els.retPend.style.cursor : null }) };
}

(async () => {
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const bipe = (etq, time, ts, extra) => Object.assign({ etiqueta: etq, mkt: 'ml', date: hoje, time, ts, user: 'ana', numero: 'N' + etq }, extra || {});
  const id = (b) => 'S_' + b.etiqueta + '_' + b.date + '_' + b.time + '|' + b.ts;
  const pac = (n, etq) => ({ blingId: n, numero: String(70000 + n), etiqueta: etq, mkt: 'ml', status: 'pendente', date: hoje, destinatario: 'Cliente' });
  /* um aparelho com dois pacotes bipados na coleta aberta — como depois do download, ou sem ele (confiavel=false) */
  const comColeta = (guardado, confiavel) => {
    const t = tela(guardado);
    t.rodar('currentUser="ana"; sessionToken="tok"; activeMkt="ml"; baseConfiavel=' + (confiavel === false ? 'false' : 'true') + ';'
      + 'packages=' + JSON.stringify([pac(1, 'E1'), pac(2, 'E2')]) + '; scans=' + JSON.stringify([bipe('E1', '10:00', 1000), bipe('E2', '10:01', 2000)]) + '; colSession=["E1","E2"]; true;');
    return t;
  };
  const B1 = bipe('E1', '10:00', 1000), B2 = bipe('E2', '10:01', 2000);

  /* ═══ 1 — o caso do Codex: o X manda a retirada NA HORA — só ela, keepalive, e mesmo sem base confiável ═══ */
  let t = comColeta(null, false);
  let noMeio = null;
  t.responde(() => { noMeio = { lista: t.rodar('retiradasScan.slice()'), guardado: t.salvo('expv5_retiradas'), pill: t.pill() }; return resp(200, { ok: true, retiradas_recibo: [{ id: id(B1), estado: 'retirada' }] }); });
  t.x.cancelarScan('E1');
  assert.deepStrictEqual(t.chamadas, [['/sync/scans', { scans: [], retiradas: [id(B1)] }, true]],
    'Codex A197: cancelar manda a retirada na hora (antes: zero envios) — só a identidade dela, sem bipe nem pacote, keepalive, e sem esperar o download (base ainda não confiável)');
  assert.deepStrictEqual([t.rodar('retiradasScan.slice()'), t.salvo('expv5_retiradas'), t.pill()], [[id(B1)], [id(B1)], { texto: '↩ 1 em envio', mostra: 'inline-block', fundo: 'var(--am2)', cursor: 'default' }],
    'a intenção já está guardada no aparelho quando o envio sai, e a tela diz "em envio"');
  await vazar();
  assert.deepStrictEqual(noMeio.lista, [id(B1)], 'enquanto o servidor não responde, a intenção continua na lista');
  /* ═══ 2 — o recibo 'retirada': sai da lista, e a tela diz "retirada confirmada" ═══ */
  assert.deepStrictEqual([t.rodar('retiradasScan.slice()'), t.salvo('expv5_retiradas'), t.pill().texto, t.pill().fundo, t.avisos.map((a) => a[1] + ':' + a[0])], [[], [], '✓ confirmada', 'var(--gr2)', ['ok:✓ Retirada confirmada no servidor']],
    'com o recibo a intenção sai da lista (no aparelho também) e a tela diz "retirada confirmada"');
  assert.deepStrictEqual([t.modais.length, t.baixou.length], [0, 0], 'retirada confirmada não abre aviso nem baixa nada');
  /* (o "confirmada" some sozinho: o relógio que o apaga foi armado — e, vencido o prazo, a etiqueta some) */
  assert.ok(t.relogios.some((r) => r[1] > 8000 && r[1] < 9000), 'o "retirada confirmada" tem prazo pra sair da tela');
  t.rodar('_retiradaConfirmadaAte=0; mostrarRetiradas(); true;');
  assert.deepStrictEqual([t.pill().mostra, t.pill().texto], ['none', ''], 'passado o prazo, a etiqueta some');

  /* ═══ 2b — SEM RECIBO a intenção fica: 200 sem o recibo (antes bastava o 200), 500, e sem rede ═══ */
  for (const [nome, resposta] of [['200 sem recibo', () => resp(200, { ok: true })], ['500', () => resp(500, { ok: false })], ['sem rede', () => { throw new Error('offline'); }],
    ['recibo de OUTRA retirada', () => resp(200, { ok: true, retiradas_recibo: [{ id: id(B2), estado: 'retirada' }] })], ['estado que a tela não conhece', () => resp(200, { ok: true, retiradas_recibo: [{ id: id(B1), estado: 'sei-la' }] })]]) {
    t = comColeta();
    t.responde(resposta);
    t.x.cancelarScan('E1'); await vazar();
    assert.deepStrictEqual([t.rodar('retiradasScan.slice()'), t.salvo('expv5_retiradas'), t.pill().texto, t.avisos.length, t.modais.length], [[id(B1)], [id(B1)], '↩ 1 em envio', 0, 0], nome + ': a intenção FICA guardada e a tela continua "em envio"');
  }
  /* …e vai de novo, sem esperar os 30 s: quando a tela volta (ou apaga), a página reaparece (ou some) e a rede volta */
  for (const ev of ['visibilitychange', 'pageshow', 'pagehide', 'online']) {
    t = comColeta();
    t.responde(() => { throw new Error('offline'); });
    t.x.cancelarScan('E1'); await vazar();
    t.responde(() => resp(200, { ok: true, retiradas_recibo: [{ id: id(B1), estado: 'retirada' }] }));
    assert.ok((t.ouvintes[ev] || []).length >= 1, 'o app escuta o ' + ev);
    t.evento(ev); await vazar();
    assert.deepStrictEqual([t.chamadas.length, t.chamadas[1], t.rodar('retiradasScan.slice()'), t.pill().texto], [2, ['/sync/scans', { scans: [], retiradas: [id(B1)] }, true], [], '✓ confirmada'],
      'a suspensão logo depois do toque: no ' + ev + ' a retirada guardada vai de novo, e confirma');
  }
  /* reabrir o app (só o que estava guardado volta): a retirada pendente vai logo ao abrir, antes do download */
  t = comColeta(); t.responde(() => { throw new Error('offline'); }); t.x.cancelarScan('E1'); await vazar();
  { const r2 = tela(Object.assign({}, t.store));
    r2.rodar('currentUser="ana"; sessionToken="tok"; true;');
    assert.deepStrictEqual([r2.rodar('retiradasScan.slice()'), r2.chamadas.length], [[id(B1)], 0], 'recarregou: a intenção voltou do aparelho');
    r2.responde(() => resp(200, { ok: true, retiradas_recibo: [{ id: id(B1), estado: 'retirada' }] }));
    r2.x.loadFromServer = noop;   /* (o download do init não interessa aqui) */
    r2.x.initApp(); await vazar();
    assert.deepStrictEqual([r2.chamadas[0], r2.rodar('retiradasScan.slice()')], [['/sync/scans', { scans: [], retiradas: [id(B1)] }, true], []], 'ao abrir o app, a retirada guardada é a primeira coisa a ir — e confirma');
    /* 6 — o ciclo de 30 s: sem base confiável o syncToServer não manda nada, e a retirada vai mesmo assim */
    r2.rodar('retiradasScan=[' + JSON.stringify(id(B2)) + ']; baseConfiavel=false; true;');
    const antes = r2.chamadas.length, ciclo = r2.ciclos.filter((c) => c[1] === 30000)[0];
    assert.ok(ciclo, 'o ciclo de 30 s existe');
    r2.responde(() => resp(200, { ok: true, retiradas_recibo: [{ id: id(B2), estado: 'retirada' }] }));
    ciclo[0](); await vazar();
    assert.deepStrictEqual([r2.chamadas.slice(antes).filter((c) => c[0] === '/sync/scans'), r2.rodar('retiradasScan.slice()')], [[['/sync/scans', { scans: [], retiradas: [id(B2)] }, true]], []],
      'o ciclo de 30 s sem base confiável: só a retirada vai (nenhum bipe, nenhum pacote), e confirma');
    r2.rodar('baseConfiavel=true; true;');
    const antes2 = r2.chamadas.length; ciclo[0](); await vazar();
    assert.deepStrictEqual(r2.chamadas.slice(antes2).filter((c) => c[0] === '/sync/scans' && c[1].scans.length === 0 && !('removedKeys' in c[1])).length, 0, 'com a base confiável o ciclo não manda o envio à parte (o syncToServer já leva as retiradas)'); }
  /* um envio por vez: os toques que chegam com um envio no ar não disparam outro junto — vão num só, logo depois */
  t = comColeta();
  { let soltar = null; const presos = [];
    t.responde(() => new Promise((ok) => { presos.push(ok); soltar = () => presos.shift()(resp(200, { ok: true })); }));
    t.x.cancelarScan('E1'); await vazar();
    t.x.cancelarScan('E2'); t.evento('visibilitychange'); t.evento('online'); await vazar();
    assert.deepStrictEqual(t.chamadas.map((c) => c[1].retiradas), [[id(B1)]], 'com um envio no ar, nada sai em paralelo');
    soltar(); await vazar();
    assert.deepStrictEqual(t.chamadas.map((c) => c[1].retiradas), [[id(B1)], [id(B1), id(B2)]], 'terminou: o que entrou no meio vai num envio só, com tudo que falta');
    soltar(); await vazar();
    assert.strictEqual(t.chamadas.length, 2, 'e para aí (não fica mandando sozinho sem recibo)'); }
  /* o "Tirei do carro" (a outra retirada de gente) chama o syncToServer: sem base confiável ele não manda a base — mas a retirada vai */
  t = comColeta(null, false);
  t.rodar('canceladosIds={"1":1}; true;');
  t.responde(() => resp(200, { ok: true, retiradas_recibo: [{ id: id(B1), estado: 'retirada' }] }));
  t.x.tirarCanceladosDoLote(); await vazar();
  assert.deepStrictEqual([t.chamadas, t.rodar('retiradasScan.slice()')], [[['/sync/scans', { scans: [], retiradas: [id(B1)] }, true]], []],
    '"Tirei do carro" sem base confiável: nenhum bipe ou pacote é publicado, só a retirada — e confirma');
  /* …e com a base confiável ele vai pelo envio de sempre: enquanto o recibo não chega, a tela já diz "em envio" */
  t = comColeta();
  t.rodar('canceladosIds={"1":1}; true;');
  t.responde(() => new Promise(noop));   /* (o servidor não respondeu ainda) */
  t.x.tirarCanceladosDoLote(); await vazar();
  assert.deepStrictEqual([t.chamadas.filter((c) => c[0] === '/sync/scans').map((c) => [c[1].retiradas, c[1].scans.map((b) => b.etiqueta)]), t.pill().texto], [[[[id(B1)], ['E2']]], '↩ 1 em envio'],
    '"Tirei do carro" com a base confiável: a retirada vai no envio de sempre, e a tela diz "em envio" até o recibo');
  /* sem sessão (a tela de login) nada sai — vai ao entrar */
  t = comColeta(); t.rodar('sessionToken=""; true;'); t.x.cancelarScan('E1'); t.evento('online'); await vazar();
  assert.deepStrictEqual([t.chamadas.length, t.rodar('retiradasScan.slice()'), t.pill().texto], [0, [id(B1)], '↩ 1 em envio'], 'sem sessão: não manda, e a intenção fica');
  /* a lista enorme não vai como keepalive (o navegador recusaria o corpo acima de 64 KB): vai como pedido comum */
  t = comColeta();
  t.rodar('retiradasScan=[]; for(var i=0;i<300;i++) retiradasScan.push("S_' + 'X'.repeat(240) + '"+i+"_' + hoje + '_10:00|"+i); true;');
  t.x.publicarRetiradas(); await vazar();
  assert.deepStrictEqual([t.chamadas[0][1].retiradas.length, t.chamadas[0][2]], [300, false], 'corpo grande demais pro keepalive: vai sem ele (em vez de o navegador recusar)');

  /* ═══ 3 — 'fechado': o pacote JÁ TINHA SIDO FECHADO num lote em outro aparelho quando a retirada chegou ═══ */
  t = comColeta();
  const LOTE = 'lote_ml_' + Date.UTC(2026, 11, 19, 17, 5, 0);   /* 14:05 em São Paulo */
  t.responde(() => resp(200, { ok: true, retiradas_recibo: [{ id: id(B1), estado: 'fechado', lote: LOTE }] }));
  t.x.cancelarScan('E1');
  assert.deepStrictEqual([t.rodar('removedScanIds.slice()'), t.rodar('remocoesPend.slice()')], [[id(B1)], [id(B1)]], '(ao cancelar, a remoção do bipe fica anotada aqui, como sempre)');
  await vazar();
  assert.deepStrictEqual([t.rodar('retiradasScan.slice()'), t.salvo('expv5_retiradas')], [[], []], 'já fechado: a intenção sai da lista (mandar de novo não muda a resposta)');
  assert.deepStrictEqual([t.rodar('removedScanIds.slice()'), t.salvo('expv5_removed_ids'), t.rodar('remocoesPend.slice()'), t.salvo('expv5_remocoes_pend')], [[], [], [], []],
    'a remoção DAQUI é desfeita: o registro do bipe, com o lote, volta pelo download (lote fechado é registro)');
  const av = t.rodar('retiradasFechadas.slice()');
  assert.deepStrictEqual([av.length, av[0].id, av[0].etiqueta, av[0].numero, av[0].lote, t.salvo('expv5_retiradas_fechadas').length], [1, id(B1), 'E1', '70001', LOTE, 1], 'o aviso fica guardado no aparelho, com o número do pedido e o lote');
  assert.deepStrictEqual([t.pill(), t.baixou.length], [{ texto: '⚠ 1 já fechado', mostra: 'inline-block', fundo: 'var(--rd2)', cursor: 'pointer' }, 1], 'a tela diz "já fechado" (em vermelho, tocável) e o app baixa o que o servidor tem');
  assert.ok(t.avisos.some((a) => a[1] === 'err' && /70001/.test(a[0]) && /JÁ ESTAVA FECHADO/.test(a[0])), 'e avisa na hora: ' + JSON.stringify(t.avisos));
  assert.ok(t.modais.length === 1 && /70001/.test(t.modais[0].html) && /1 pacote NÃO retirado</.test(t.modais[0].html) && /fechado em outro aparelho/.test(t.modais[0].html) && /lote fechado às 14:05/.test(t.modais[0].html) && /confira no Bling/.test(t.modais[0].html) && !/ENTREGUE/.test(t.modais[0].html),
    'o aviso abre sozinho, com o pedido, a hora do lote e o que significa: ' + (t.modais[0] && t.modais[0].html));
  /* outro "já fechado" chega com o aviso aberto: entra na etiqueta, sem abrir outro aviso por cima */
  t.responde(() => resp(200, { ok: true, retiradas_recibo: [{ id: id(B2), estado: 'fechado', lote: LOTE }] }));
  t.x.cancelarScan('E2'); await vazar();
  assert.deepStrictEqual([t.modais.length, t.pill().texto, t.rodar('retiradasFechadas.length')], [1, '⚠ 2 já fechados', 2], 'o segundo entra na conta; o aviso aberto não é empilhado');
  /* "Entendi" vale pro que ESTE aviso mostrou (o primeiro): o que chegou depois continua avisando */
  const botao = /entendiRetiradasFechadas\((\d+)\)/.exec(t.modais[0].html);
  assert.ok(botao, 'o botão "Entendi" leva o instante do aviso');
  t.rodar('retiradasFechadas[0].em=' + (Number(botao[1]) - 5) + '; retiradasFechadas[1].em=' + (Number(botao[1]) + 5) + '; true;');
  t.x.entendiRetiradasFechadas(Number(botao[1]));
  assert.deepStrictEqual([t.rodar('retiradasFechadas.map(function(a){return a.etiqueta;})'), t.salvo('expv5_retiradas_fechadas').length, t.modais[0].aberto, t.pill().texto], [['E2'], 1, false, '⚠ 1 já fechado'], '"Entendi": sai o que o aviso mostrou, fecha o aviso; o que chegou depois fica');
  /* recarregar não perde o aviso: ao abrir, a etiqueta volta, e o toque nela reabre */
  { const r3 = tela(Object.assign({}, t.store));
    r3.rodar('sessionToken="tok"; mostrarRetiradas(); true;');
    assert.deepStrictEqual([r3.pill().texto, r3.modais.length], ['⚠ 1 já fechado', 0], 'recarregou: o aviso que a pessoa ainda não viu continua na tela');
    r3.x.verRetiradasFechadas();
    assert.ok(r3.modais.length === 1 && /70002/.test(r3.modais[0].html), 'tocou na etiqueta: o aviso abre, com o pedido: ' + (r3.modais[0] && r3.modais[0].html));
    r3.x.entendiRetiradasFechadas(Date.now() + 1000);
    assert.deepStrictEqual([r3.rodar('retiradasFechadas.length'), r3.pill().mostra], [0, 'none'], 'entendi: some'); }
  /* o aviso guardado que veio torto do aparelho (não é um registro) não derruba a tela */
  { const r4 = tela({ expv5_retiradas_fechadas: JSON.stringify([null, 7, 'x', { id: id(B1), etiqueta: 'E1', numero: '70001', lote: LOTE, em: 5 }]) });
    r4.rodar('sessionToken="tok"; mostrarRetiradas(); true;'); r4.x.verRetiradasFechadas();
    assert.deepStrictEqual([r4.rodar('retiradasFechadas.length'), r4.pill().texto, r4.modais.length], [1, '⚠ 1 já fechado', 1], 'só o que é aviso de verdade conta'); }
  /* "já fechado" e "em envio" juntos: os dois na etiqueta, o vermelho na frente */
  t = comColeta();
  t.responde(() => resp(200, { ok: true, retiradas_recibo: [{ id: id(B1), estado: 'fechado', lote: LOTE }] }));
  t.x.cancelarScan('E1'); await vazar();
  t.responde(() => { throw new Error('offline'); });
  t.x.cancelarScan('E2'); await vazar();
  assert.deepStrictEqual([t.pill().texto, t.pill().fundo, /1 retirada\(s\) ainda em envio/.test(t.els.retPend.title)], ['⚠ 1 já fechado', 'var(--rd2)', true], 'um estado por vez no topo, o mais grave na frente (o outro vai no title)');
  t.x.entendiRetiradasFechadas(Date.now() + 1000);
  assert.deepStrictEqual([t.pill().texto, t.pill().fundo], ['↩ 1 em envio', 'var(--am2)'], 'entendido o "já fechado", aparece o que ainda está em envio');

  /* ═══ 4 — 'invalida' sai calada ═══ */
  t = comColeta();
  t.responde(() => resp(200, { ok: true, retiradas_recibo: [{ id: id(B1), estado: 'invalida' }, null, { estado: 'retirada' }, { id: 7, estado: 'retirada' }] }));
  t.x.cancelarScan('E1'); await vazar();
  assert.deepStrictEqual([t.rodar('retiradasScan.slice()'), t.avisos.length, t.modais.length, t.pill().mostra], [[], 0, 0, 'none'], 'a identidade que o servidor nunca vai aceitar sai da lista, sem aviso (e o recibo torto não quebra nada)');

  /* ═══ 5 — o envio de 30 s (syncToServer) leva a retirada junto dos bipes — e também só larga com o recibo ═══ */
  t = comColeta();
  t.responde(() => { throw new Error('offline'); });
  t.x.cancelarScan('E1'); await vazar();
  t.chamadas.length = 0;
  t.responde((c) => resp(200, { ok: true }));   /* (o servidor respondeu 200, sem o recibo — antes isso bastava pra largar a intenção) */
  t.x.syncToServer(); await vazar();
  const envio = t.chamadas.filter((c) => c[0] === '/sync/scans')[0];
  assert.deepStrictEqual([envio[1].retiradas, envio[1].scans.map((s) => s.etiqueta), t.rodar('retiradasScan.slice()')], [[id(B1)], ['E2'], [id(B1)]],
    'o envio de sempre leva a retirada junto dos bipes; com 200 SEM recibo a intenção fica (antes saía da lista)');
  t.responde((c) => resp(200, c === '/sync/scans' ? { ok: true, retiradas_recibo: [{ id: id(B1), estado: 'retirada' }] } : { ok: true }));
  t.x.syncToServer(); await vazar();
  assert.deepStrictEqual([t.rodar('retiradasScan.slice()'), t.pill().texto], [[], '✓ confirmada'], 'com o recibo dele, larga — e a tela diz');

  /* (a etiqueta do id com "_" no meio — e o pedido que não está na lista de pacotes: mostra a etiqueta) */
  assert.deepStrictEqual([t.x.etiquetaDoIdDeBipe('S_ML_44_BR_' + hoje + '_10:00|5'), t.x.etiquetaDoIdDeBipe('S_E9_' + hoje + '_10:00|5')], ['ML_44_BR', 'E9']);
  assert.deepStrictEqual([t.x.horaDoLote(LOTE), t.x.horaDoLote('lote_ml_x'), t.x.horaDoLote('')], ['14:05', '', '']);

  console.log('ok — a retirada vai na hora (Codex A197): o X manda só a retirada, keepalive, sem esperar os 30 s nem o download; a intenção fica guardada até o recibo (200 sem recibo, 500 e sem rede não largam) e vai de novo quando a tela ou a rede voltam e ao reabrir, um envio por vez; a tela diz "em envio", "retirada confirmada" e "já fechado" — este com a remoção desfeita, o aviso guardado até o "Entendi" e o registro de volta pelo download; o envio de 30 s também só larga com o recibo');
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
