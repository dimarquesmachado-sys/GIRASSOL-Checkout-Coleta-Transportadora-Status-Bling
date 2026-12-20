'use strict';
/* test/referencias-superadas.test.js — A NOTA/ETIQUETA QUE O BLING TROCOU NÃO VOLTA (20/12 — auditoria do Codex A230:
   "dados antigos de NF e rastreio substituem a atualização do pedido").
   O caso do Codex: "Se o Bling substitui a nota ou reemite a etiqueta no mesmo dia, a atualização restaura número, chave e
   rastreio anteriores sobre os recém-lidos. A busca complementar seleciona os pedidos sem NF. Ao reconstruir o estado
   também se perde `colTs`." O teste dele: "Devolvi uma venda conhecida com novos valores nos três campos. A tela permaneceu
   com os três antigos e `colTs` indefinido. Repetir com retorno que omite um campo para proteger a complementação legítima."
   O aceite: "Diferenciar omissão de substituição confirmada, comparar pelo vínculo atual e retirar a referência superada da
   leitura ativa. Guardar o histórico e preservar a hora da última decisão."

   O app DE VERDADE (public/01…12, no mesmo escopo) e o server.js DE VERDADE:
     0. o bloco das referências é o MESMO no app e no servidor (letra por letra);
     1. o caso do Codex: a lista devolve a venda com NF, chave e rastreio NOVOS — valem os novos, os antigos vão pro
        histórico, e a hora da decisão (`colTs`) fica;
     2. a omissão: a lista que não traz um campo não apaga nem troca nada (a complementação legítima);
     3. o mesmo valor escrito de outro jeito (espaço, minúscula, zeros à esquerda) não é troca;
     4. a leitura ATIVA: o bipe da etiqueta/nota anterior não confirma mais o pedido; o da nova, sim;
     5. o detalhe do pedido e a busca do cartão seguem a mesma regra; a nota trocada sem chave entra na busca complementar,
        e a resposta atrasada do lote de NF não desfaz a troca;
     6. o download: a referência superada não volta do servidor, e o aparelho com a cópia velha adota a troca;
     7. o servidor: a cópia velha de outro aparelho não desfaz a troca (antes valia o último que mandou); A → B → A. */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const T = require('./_servidor.js');
const PUB = path.join(__dirname, '..', 'public');
const noop = () => {};
const vazar = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo, text: async () => JSON.stringify(corpo) });
const bloco = (src) => { const i = src.indexOf('/* ══ referências do pedido: a superada não volta (A230) ══ */'), f = src.indexOf('/* ══ fim das referências ══ */', i); assert.ok(i >= 0 && f > i, 'o bloco das referências existe'); return src.slice(i, f); };

function tela() {
  const els = {}, store = {}, fb = [], timers = [], chamadas = [];
  let responder = () => resp(200, { ok: true });
  const elemento = () => ({ value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, disabled: false, classList: { remove: noop, add: noop, contains: () => false, toggle: noop },
    getContext: () => ({ drawImage: noop }), toDataURL: () => 'foto', scrollIntoView: noop, focus: noop, addEventListener: noop,
    querySelectorAll: () => [], querySelector: () => null, removeAttribute: noop, setAttribute: noop });
  const doc = { getElementById: (id) => (els[id] = els[id] || elemento()), createElement: elemento, addEventListener: noop, querySelectorAll: () => [], body: { appendChild: noop }, querySelector: () => null };
  const x = { console: { log: noop, warn: noop, error: noop }, document: doc, navigator: {}, confirm: () => true, alert: noop, history: { pushState: noop, back: noop, state: null },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    setInterval: noop, clearInterval: noop, clearTimeout: noop, addEventListener: noop, setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; } };
  x.window = x; vm.createContext(x);
  for (const f of fs.readdirSync(PUB).sort().filter((f) => /^(01|02|03|05|06|07|08|09|10|11|12)-.*\.js$/.test(f))) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), x, { filename: f });
  Object.assign(x, { showModal: noop, openModal: noop, closeTopModal: noop, fecharModal: noop, toast: noop, flash: noop, showFb: (m, t) => fb.push([m, t]), beepSuccess: noop, beepError: noop,
    renderPkgList: noop, renderProgress: noop, renderMktGrid: noop, updateBadge: noop, startColetaTimer: noop, closeColeta: noop, stopCamera: noop,
    renderActiveUsers: noop, renderDia: noop, showMagaluPicker: noop, syncToServer: noop, startCamera: noop, renderFotosVeiculo: noop,
    renderProblemaList: noop, renderProblemaSelect: noop, checkAuth: noop, currentUser: 'turno', activeMkt: 'tiktok', baseConfiavel: true,
    detectFlexML(l, cb) { if (cb) cb(); },
    apiFetch: (caminho, opc) => { chamadas.push([String((opc && opc.method) || 'GET'), caminho, opc && opc.body ? JSON.parse(opc.body) : null]); return Promise.resolve().then(() => responder(caminho, opc)); } });
  x.colSession = []; x.scans = []; x.problemaPkgs = [];
  const dia = x.todayStr();
  const rodar = (c) => { const v = vm.runInContext(c, x); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  const bipa = (cod) => { x.lastCode = ''; x.scanPaused = false; x.handleScan(cod); };
  const pac = (id) => rodar('packages.filter(function(p){return String(p.blingId)==="' + id + '";})[0]');
  const refs = (id) => { const p = pac(id); return [p.nf || '', p.nfChave || '', p.numeracao || '', (p.refsSuperadas || []).map((r) => r.c + ':' + r.v).sort()]; };
  return { x, bipa, fb, dia, timers, chamadas, rodar, pac, refs, responde: (f) => { responder = f; } };
}

(async () => {
  /* ═══ 0 — o MESMO bloco no app e no servidor ═══ */
  assert.strictEqual(bloco(fs.readFileSync(path.join(PUB, '05-bling-api.js'), 'utf8')), bloco(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8')), 'o bloco das referências do app e o do servidor são iguais, letra por letra');

  const K1 = '3'.repeat(43) + '1', K2 = '3'.repeat(43) + '2', K3 = '3'.repeat(43) + '3';
  const t = tela(), hoje = t.dia;
  const P = (id, o) => Object.assign({ id, blingId: id, numero: 'N' + id, etiqueta: 'N' + id, destinatario: 'TESTE', mkt: 'tiktok', status: 'pendente', date: hoje, colT: null, obs: '' }, o || {});
  const venda = (id, o) => Object.assign({ id, numero: 'N' + id, situacao: { id: 24, valor: 1 }, data: hoje, contato: { nome: 'TESTE' } }, o || {});
  const comRefs = (nf, chave, rastreio) => Object.assign({}, nf || chave ? { notaFiscal: Object.assign({}, nf ? { numero: nf } : {}, chave ? { chave } : {}) } : {}, rastreio ? { transporte: { volumes: [{ numeracao: rastreio }] } } : {});
  const buscar = async (lista) => { t.responde((c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24&dataEmissaoInicial=') === 0 ? resp(200, { data: lista }) : resp(200, { ok: true, nfs: {} }))); t.x.pullFromBling(); await vazar(); };

  /* ═══ 1 — O CASO DO CODEX: a venda conhecida volta com os três campos NOVOS ═══ */
  t.x.packages = [P(1, { nf: '1001', nfChave: K1, numeracao: 'BR111111111AA', status: 'coletado', colT: '10:00', colTs: 1766000000000 })];
  await buscar([venda(1, comRefs('1002', K2, 'BR222222222BB'))]);
  assert.deepStrictEqual(t.refs(1), ['1002', K2, 'BR222222222BB', ['chave:' + K1, 'nf:1001', 'rastreio:BR111111111AA']], 'Codex A230: valem a NF, a chave e o rastreio NOVOS, e os três antigos vão pro histórico (o Codex mediu: "a tela permaneceu com os três antigos")');
  assert.deepStrictEqual([t.pac(1).status, t.pac(1).colTs], ['coletado', 1766000000000], 'e a hora da última decisão (colTs) fica (o Codex mediu "colTs indefinido")');

  /* ═══ 2 — A OMISSÃO: a lista que não traz o campo não mexe nele ═══ */
  for (const [nome, lido] of [['nada', {}], ['só a NF', comRefs('1002')], ['só o rastreio', comRefs('', '', 'BR222222222BB')], ['só a chave', comRefs('', K2)]]) {
    await buscar([venda(1, lido)]);
    assert.deepStrictEqual(t.refs(1), ['1002', K2, 'BR222222222BB', ['chave:' + K1, 'nf:1001', 'rastreio:BR111111111AA']], 'a lista que traz ' + nome + ': o que o pacote já tinha fica (complementação legítima), sem troca nova');
  }
  /* o pacote que ainda não tinha: a leitura completa (como sempre) */
  t.x.packages = [P(2)];
  await buscar([venda(2, comRefs('2001', K1, 'BR333333333CC'))]);
  assert.deepStrictEqual(t.refs(2), ['2001', K1, 'BR333333333CC', []], 'o pacote sem NF/rastreio ganha os da leitura, sem histórico');

  /* ═══ 3 — o MESMO valor escrito de outro jeito não é troca ═══ */
  t.x.packages = [P(3, { nf: '00301', nfChave: K1, numeracao: '0046625715803' })];
  await buscar([venda(3, comRefs('301', K1.slice(0, 20) + ' ' + K1.slice(20), '46625715803'))]);
  assert.deepStrictEqual(t.refs(3)[3], [], 'zeros à esquerda e espaços: é a mesma referência — nada vai pro histórico');
  t.x.packages = [P(3, { numeracao: 'br444444444dd' })];
  await buscar([venda(3, comRefs('', '', 'BR444444444DD'))]);
  assert.deepStrictEqual(t.refs(3)[3], [], 'maiúscula/minúscula: a mesma referência');

  /* a nota é número + chave JUNTOS: outra nota que vem só com o número não fica com a chave da antiga */
  t.x.packages = [P(4, { nf: '4001', nfChave: K1 })];
  await buscar([venda(4, comRefs('4002'))]);
  assert.deepStrictEqual([t.refs(4), t.pac(4).nfIncompleta], [['4002', '', '', ['chave:' + K1, 'nf:4001']], true], 'outra nota, só com o número: a chave da antiga sai junto, e o pacote fica marcado pra completar');
  /* …e ela entra na busca complementar (o Codex: "a busca complementar seleciona os pedidos sem NF") */
  t.timers.filter((x) => x.ms === 10000).slice(-1)[0].fn(); await vazar();
  const lote = t.chamadas.filter((c) => c[1] === '/nfs-batch').slice(-1)[0];
  assert.ok(lote && lote[2].pedidos.some((p) => String(p.blingId) === '4'), 'a nota trocada que veio sem a chave entra na busca complementar');
  /* a resposta do lote com a nota ANTERIOR (o cache do servidor) não desfaz a troca; a da MESMA nota completa a chave */
  t.responde(() => resp(200, { nfs: { 4: { numero: '4001', chave: K1 } } }));
  t.x.detectNF([t.x.packages[0]], null); await vazar();
  assert.deepStrictEqual(t.refs(4).slice(0, 2), ['4002', ''], 'o lote de NF que responde a nota anterior não desfaz a troca');
  t.x.nfBuscaEmAndamento = false;
  t.responde(() => resp(200, { nfs: { 4: { numero: '4002', chave: K2 } } }));
  t.x.detectNF([t.x.packages[0]], null); await vazar();
  assert.deepStrictEqual([t.refs(4).slice(0, 2), t.pac(4).nfIncompleta], [['4002', K2], undefined], 'o lote com a MESMA nota completa a chave');

  /* (Codex #65) dois volumes trocados de uma vez na lista: os ANTIGOS vão pro histórico, os NOVOS valem (o 2º novo não pode sair como superado) */
  { const v = tela();
    v.x.packages = [P(15, { numeracao: 'BR150000001AA', qtdVolumes: 2, volumes: ['BR150000001AA', 'BR150000002AA'] })];
    v.responde((c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24&dataEmissaoInicial=') === 0 ? resp(200, { data: [venda(15, { transporte: { volumes: [{ numeracao: 'BR150000001BB' }, { numeracao: 'BR150000002BB' }] } })] }) : resp(200, { ok: true, nfs: {} })));
    v.x.pullFromBling(); await vazar();
    const p15 = v.pac(15), h15 = (p15.refsSuperadas || []).map((r) => r.v).sort();
    assert.deepStrictEqual([p15.numeracao, p15.volumes, h15], ['BR150000001BB', ['BR150000001BB', 'BR150000002BB'], ['BR150000001AA', 'BR150000002AA']], 'Codex #65: [ANT1, ANT2] → [NOVO1, NOVO2] — os dois antigos no histórico, nenhum dos novos (o Codex mediu o NOVO2 como superado)');
    /* só o 1º volume trocou: o 2º, que continua o mesmo, não fica como superado */
    v.x.packages = [P(19, { numeracao: 'BR190000001AA', qtdVolumes: 2, volumes: ['BR190000001AA', 'BR190000002AA'] })];
    v.responde((c) => (c.indexOf('/bling/pedidos/vendas?idSituacao=24&dataEmissaoInicial=') === 0 ? resp(200, { data: [venda(19, { transporte: { volumes: [{ numeracao: 'BR190000001BB' }, { numeracao: 'BR190000002AA' }] } })] }) : resp(200, { ok: true, nfs: {} })));
    v.x.pullFromBling(); await vazar();
    assert.deepStrictEqual([v.pac(19).volumes, (v.pac(19).refsSuperadas || []).map((r) => r.v)], [['BR190000001BB', 'BR190000002AA'], ['BR190000001AA']], 'o volume que continua o mesmo não vai pro histórico');
    v.x.packages = [P(15, { numeracao: 'BR150000001BB', qtdVolumes: 2, volumes: ['BR150000001BB', 'BR150000002BB'], refsSuperadas: [{ c: 'rastreio', v: 'BR150000002AA', em: 5 }] })];
    v.x.activeMkt = 'tiktok'; v.bipa('BR150000002AA');
    assert.strictEqual(v.x.colSession.length, 0, 'o volume antigo não entra'); }
  /* (Codex #65) o lote de NF atrasado com o pacote SEM número local (a lista trouxe só a chave nova) */
  { const n = tela();
    n.x.packages = [P(16, { nf: '1601', nfChave: K1 })];
    n.x.refsAplicarLeitura(n.x.packages[0], { nfChave: K2 }, 5);
    assert.deepStrictEqual(n.refs(16), ['', K2, '', ['chave:' + K1, 'nf:1601']], '(só a chave nova: a nota anterior sai, o número fica a completar)');
    n.responde(() => resp(200, { nfs: { 16: { numero: '1601', chave: K1 } } }));
    n.x.detectNF([n.x.packages[0]], null); await vazar();
    assert.deepStrictEqual(n.refs(16).slice(0, 2), ['', K2], 'Codex #65: o lote com a nota SUPERADA não volta nem com o número local vazio');
    n.x.nfBuscaEmAndamento = false;
    n.responde(() => resp(200, { nfs: { 16: { numero: '1601' } } }));
    n.x.detectNF([n.x.packages[0]], null); await vazar();
    assert.deepStrictEqual(n.refs(16).slice(0, 2), ['', K2], 'nem o número superado sozinho (resposta sem chave)');
    n.x.nfBuscaEmAndamento = false; n.rodar('delete packages[0].refsSuperadas; true;');
    n.responde(() => resp(200, { nfs: { 16: { numero: '1699', chave: K3 } } }));
    n.x.detectNF([n.x.packages[0]], null); await vazar();
    assert.deepStrictEqual(n.refs(16).slice(0, 2), ['', K2], 'e a resposta com OUTRA chave que a do pacote não entra (mesmo sem histórico)');
    n.x.nfBuscaEmAndamento = false;
    n.responde(() => resp(200, { nfs: { 16: { numero: '1602', chave: K2 } } }));
    n.x.detectNF([n.x.packages[0]], null); await vazar();
    assert.deepStrictEqual(n.refs(16).slice(0, 2), ['1602', K2], 'a resposta da MESMA chave completa o número'); }

  { const m = tela();   /* sem histórico nenhum: o pacote que tem a nota 4002 não aceita o lote que responde outra */
    m.x.packages = [P(20, { nf: '4002', nfIncompleta: true })];
    m.responde(() => resp(200, { nfs: { 20: { numero: '4001', chave: K1 } } }));
    m.x.detectNF([m.x.packages[0]], null); await vazar();
    assert.deepStrictEqual(m.refs(20).slice(0, 2), ['4002', ''], 'o lote com OUTRO número que o do pacote não entra (mesmo sem histórico)'); }
  /* ═══ 4 — A LEITURA ATIVA: a etiqueta/nota anterior não confirma mais o pedido ═══ */
  { const b = tela();
    b.x.packages = [P(5, { nf: '5001', nfChave: K1, numeracao: 'BR555555555EE', codigosBip: ['47384104092'], qtdVolumes: 2, volumes: ['BR555555555EE', 'BR555555556EE'] })];
    b.x.refsAplicarLeitura(b.x.packages[0], { numeracao: 'BR777777777GG', nf: '5002', nfChave: K2 }, 5);
    const p5 = b.pac(5);
    assert.deepStrictEqual(p5.refsEm, { rastreio: 5, nf: 5, chave: 5 }, 'e a troca grava QUANDO a referência ativa foi adotada (a versão dela, pra decidir entre aparelhos)');
    assert.deepStrictEqual([p5.numeracao, p5.codigosBip, p5.volumes, p5.qtdVolumes], ['BR777777777GG', [], [], 2], 'com o rastreio trocado, os códigos da etiqueta anterior saem (os de envio e os dos volumes); a exigência dos volumes continua');
    for (const velho of ['BR555555555EE', 'BR555555556EE', '47384104092', K1, '5001']) b.bipa(velho);
    assert.deepStrictEqual(b.x.colSession.length, 0, 'o bipe da etiqueta/nota ANTERIOR (rastreio, volume, código de envio, chave, número) não confirma o pedido: ' + JSON.stringify(b.x.colSession));
    /* mesmo que um caminho qualquer ponha o código velho de volta nos campos, o histórico segura a leitura */
    b.rodar('packages[0].codigosBip=["47384104092"]; packages[0].volumes=["BR555555555EE"]; true;');
    b.bipa('47384104092'); b.bipa('BR555555555EE');
    assert.deepStrictEqual(b.x.colSession.length, 0, 'o código superado não casa nem se voltar pros campos do pacote');
    /* o número da loja não é referência da etiqueta: continua valendo mesmo igual a um código antigo */
    const c = tela();
    c.x.packages = [P(6, { numeracao: 'BR666666666FF', numLoja: '2000012345678901', codigosBip: ['2000012345678901', '47384100000'] })];
    c.x.refsAplicarLeitura(c.x.packages[0], { numeracao: 'BR888888888HH' }, 5);
    assert.deepStrictEqual(c.pac(6).codigosBip, ['2000012345678901'], 'o número da loja fica nos códigos de bipe (não é da etiqueta)');
    c.bipa('2000012345678901');
    assert.deepStrictEqual(Array.from(c.x.colSession), ['N6'], 'e o bipe pelo número da loja segue valendo'); }
  { const e = tela();   /* o rastreio antigo ERA o número da loja: sai como rastreio, mas o número da loja continua confirmando */
    e.x.packages = [P(13, { numeracao: '2000099999999999', numLoja: '2000099999999999' })];
    e.x.refsAplicarLeitura(e.x.packages[0], { numeracao: 'BR131313131AA' }, 5);
    e.bipa('2000099999999999');
    assert.deepStrictEqual(Array.from(e.x.colSession), ['N13'], 'o código que saiu como rastreio mas é o número da loja segue confirmando');
    /* a marca de "nota incompleta" sai quando a chave da nota chega por qualquer leitura */
    e.x.packages = [P(14, { nf: '1402', nfIncompleta: true })];
    e.x.refsAplicarLeitura(e.x.packages[0], { nfChave: K2 }, 5);
    assert.deepStrictEqual([e.pac(14).nfChave, e.pac(14).nfIncompleta], [K2, undefined], 'a chave chegou: a nota não está mais incompleta'); }
  { const b = tela();
    b.x.packages = [P(5, { numeracao: 'BR555555555EE' })];
    b.x.refsAplicarLeitura(b.x.packages[0], { numeracao: 'BR777777777GG' }, 5);
    b.bipa('BR777777777GG');
    assert.deepStrictEqual(Array.from(b.x.colSession), ['N5'], 'o bipe da etiqueta NOVA confirma'); }

  /* ═══ 5 — o DETALHE e o CARTÃO seguem a mesma regra ═══ */
  { const d = tela();
    d.x.packages = [P(7, { nf: '7001', nfChave: K1, numeracao: 'BR700000000AA', codigosBip: ['47000000001'] })];
    d.responde((c) => (c.indexOf('/bling/pedidos/vendas/7') === 0 ? resp(200, { data: { id: 7, notaFiscal: { numero: '7002', chave: K2 }, transporte: { volumes: [{ numeracao: 'BR700000000BB', shipmentId: '47000000002' }] } } }) : resp(200, { ok: true })));
    d.x.detectTrackingPkgs([{ blingId: 7, numero: 'N7', mkt: 'tiktok' }]);
    for (let i = 0; i < 6; i++) { d.timers.splice(0).forEach((x) => { if (x.ms <= 1500) x.fn(); }); await vazar(); }
    const r7 = d.refs(7);
    assert.deepStrictEqual([r7.slice(0, 3), r7[3].indexOf('rastreio:BR700000000AA') !== -1, r7[3].indexOf('nf:7001') !== -1, r7[3].indexOf('chave:' + K1) !== -1], [['7002', K2, 'BR700000000BB'], true, true, true], 'o detalhe com outra nota e outro rastreio: valem os novos, os antigos no histórico (antes a NF do detalhe só entrava se faltasse)');
    assert.ok(d.pac(7).codigosBip.indexOf('47000000001') === -1, 'e o código de envio da etiqueta anterior sai dos códigos de bipe: ' + JSON.stringify(d.pac(7).codigosBip)); }
  { const c = tela(); const LOJA = c.rodar('MKT_TO_LOJA.ml');
    c.x.packages = [P(8, { mkt: 'ml', nf: '8001', nfChave: K1, numeracao: 'BR800000000AA' }), P(9, { mkt: 'ml', nf: '9001', numeracao: 'BR900000000AA' })];
    c.responde((cam) => (cam.indexOf('/bling/pedidos/vendas?idSituacao=24&idLoja=') === 0 ? resp(200, { data: [venda(8, Object.assign({ loja: { id: Number(LOJA) } }, comRefs('8002', K2, 'BR800000000BB'))), venda(9, { loja: { id: Number(LOJA) } })] }) : resp(200, { ok: true })));
    c.x.pullFromBlingMkt('ml'); await vazar();
    assert.deepStrictEqual([c.refs(8), c.refs(9)], [['8002', K2, 'BR800000000BB', ['chave:' + K1, 'nf:8001', 'rastreio:BR800000000AA']], ['9001', '', 'BR900000000AA', []]], 'a busca do cartão: o que veio diferente troca (com histórico); o que veio omitido fica'); }

  /* (Codex #65) a busca do cartão com [NOVO1, ANTIGO2] sobre [ANTIGO1, ANTIGO2]: o 2º, que continua na resposta, vale (não fica superado) */
  { const c = tela(); const LOJA = c.rodar('MKT_TO_LOJA.ml');
    c.x.packages = [P(20, { mkt: 'ml', numeracao: 'BR200000001AA', qtdVolumes: 2, volumes: ['BR200000001AA', 'BR200000002AA'] })];
    c.responde((cam) => (cam.indexOf('/bling/pedidos/vendas?idSituacao=24&idLoja=') === 0 ? resp(200, { data: [venda(20, { loja: { id: Number(LOJA) }, transporte: { volumes: [{ numeracao: 'BR200000001BB' }, { numeracao: 'BR200000002AA' }] } })] }) : resp(200, { ok: true })));
    c.x.pullFromBlingMkt('ml'); await vazar();
    assert.deepStrictEqual([c.pac(20).volumes, (c.pac(20).refsSuperadas || []).map((r) => r.v)], [['BR200000001BB', 'BR200000002AA'], ['BR200000001AA']], 'Codex #65: busca do cartão [NOVO1, ANTIGO2] — o ANTIGO2 que continua na resposta não fica superado (o Codex mediu o handleScan recusando o 2º volume)'); }

  /* (Codex #65 r3) o DETALHE com [NOVO1, ANTIGO2] sobre [ANTIGO1, ANTIGO2] — nas duas leituras de detalhe: o 2º volume continua valendo */
  for (const [qual, mkt] of [['detectFlexML', 'ml'], ['detectTrackingPkgs', 'tiktok']]) {
    const d = tela(); const flexDeVerdade = vm.runInContext('detectFlexML', d.x); void flexDeVerdade;
    for (const f of ['05-bling-api.js']) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), d.x, { filename: f });   /* (devolve o detectFlexML de produção, que a tela de teste troca) */
    d.x.packages = [P(23, { mkt, numeracao: 'BR230000001AA', qtdVolumes: 2, volumes: ['BR230000001AA', 'BR230000002AA'] })];
    d.responde((c) => (c.indexOf('/bling/pedidos/vendas/23') === 0 ? resp(200, { data: { id: 23, transporte: { volumes: [{ numeracao: 'BR230000001BB' }, { numeracao: 'BR230000002AA' }] } } }) : resp(200, { ok: true })));
    d.x[qual]([{ blingId: 23, numero: 'N23', mkt }]);
    for (let i = 0; i < 6; i++) { d.timers.splice(0).forEach((x) => { if (x.ms <= 1500) x.fn(); }); await vazar(); }
    assert.deepStrictEqual([d.pac(23).numeracao, d.pac(23).volumes, (d.pac(23).refsSuperadas || []).map((r) => r.v)], ['BR230000001BB', ['BR230000001BB', 'BR230000002AA'], ['BR230000001AA']], 'Codex #65 (' + qual + '): o volume que continua na resposta do detalhe não fica superado');
  }

  /* ═══ 6 — o DOWNLOAD: a superada não volta, e a cópia velha adota a troca ═══ */
  const baixar = async (locais, doServidor) => { const a = tela(); a.x.packages = locais; a.x.baseConfiavel = false;
    a.responde((c) => (c.indexOf('/sync/data') === 0 ? resp(200, { ok: true, packages: doServidor, scans: [], removidos: [], retirados: [], cancelados: [], completo: true, escopo: { dias: 3 }, coletaAtiva: [], usuarios: [] }) : resp(200, { ok: true })));
    let ok = null; a.x.loadFromServer((v) => { ok = v; }); await vazar(); return { a, ok }; };
  let dl = await baixar([P(10, { nf: '1002', nfChave: '', numeracao: 'BR222222222BB', codigosBip: [], refsSuperadas: [{ c: 'nf', v: '1001', em: 9 }, { c: 'chave', v: K1, em: 9 }, { c: 'rastreio', v: '47000000001', em: 9 }] })],
    [P(10, { nf: '1001', nfChave: K1, numeracao: 'BR222222222BB', codigosBip: ['47000000001', '47000000002'] })]);
  if (dl.ok === true) {
    assert.deepStrictEqual([dl.a.refs(10).slice(0, 3), dl.a.pac(10).codigosBip], [['1002', '', 'BR222222222BB'], ['47000000002']], 'download: a chave e o código de envio SUPERADOS não voltam do servidor (antes "completavam" o que estava vazio); o que não é superado completa');
    dl = await baixar([P(11, { nf: '1001', nfChave: K1, numeracao: 'BR111111111AA' })],
      [P(11, { nf: '1002', nfChave: K2, numeracao: 'BR222222222BB', refsSuperadas: [{ c: 'nf', v: '1001', em: 9 }, { c: 'chave', v: K1, em: 9 }, { c: 'rastreio', v: 'BR111111111AA', em: 9 }] })]);
    assert.deepStrictEqual(dl.a.refs(11), ['1002', K2, 'BR222222222BB', ['chave:' + K1, 'nf:1001', 'rastreio:BR111111111AA']], 'download: o aparelho com a cópia velha ADOTA a troca que outro aparelho leu (e o histórico)');
    /* (Codex #65) a troca adotada que veio SEM a chave: a marca de nota incompleta vem junto (senão ninguém busca a chave) */
    dl = await baixar([P(17, { nf: '1001', nfChave: K1 })], [P(17, { nf: '1002', nfChave: '', nfIncompleta: true, refsSuperadas: [{ c: 'nf', v: '1001', em: 9 }, { c: 'chave', v: K1, em: 9 }] })]);
    assert.deepStrictEqual([dl.a.refs(17).slice(0, 2), dl.a.pac(17).nfIncompleta], [['1002', ''], true], 'Codex #65: o download que adota a nota nova sem chave marca a nota como incompleta');
    dl = await baixar([P(18, { nf: '1002', nfIncompleta: true })], [P(18, { nf: '1002', nfChave: K2 })]);
    assert.deepStrictEqual([dl.a.refs(18).slice(0, 2), dl.a.pac(18).nfIncompleta], [['1002', K2], undefined], 'e a chave que chega pelo download tira a marca');
    /* (Codex #65) o aparelho com 2 volumes antigos recebe a troca com 2 volumes NOVOS: os novos entram (e os antigos não ficam) */
    dl = await baixar([P(21, { numeracao: 'BR210000001AA', qtdVolumes: 2, volumes: ['BR210000001AA', 'BR210000002AA'], codigosBip: [] })],
      [P(21, { numeracao: 'BR210000001BB', qtdVolumes: 2, volumes: ['BR210000001BB', 'BR210000002BB'], codigosBip: ['47000000099'], refsSuperadas: [{ c: 'rastreio', v: 'BR210000001AA', em: 9 }, { c: 'rastreio', v: 'BR210000002AA', em: 9 }] })]);
    assert.deepStrictEqual([dl.a.pac(21).numeracao, dl.a.pac(21).volumes, dl.a.pac(21).codigosBip], ['BR210000001BB', ['BR210000001BB', 'BR210000002BB'], ['47000000099']], 'Codex #65: o download que adota o rastreio novo adota os volumes e códigos ATIVOS dele (o Codex mediu volumes: [] e codigosBip: [])');
    dl = await baixar([P(12, { nf: '1001', numeracao: 'BR111111111AA' })], [P(12, { nf: '1009', nfChave: K3, numeracao: 'BR999999999ZZ' })]);
    assert.deepStrictEqual(dl.a.refs(12), ['1001', '', 'BR111111111AA', []], 'download sem histórico: o que o aparelho tem fica — e a chave de OUTRA nota (a 1009) não completa a 1001 daqui');
    dl = await baixar([P(12, { nf: '1001' })], [P(12, { nf: '01001', nfChave: K3, numeracao: 'BR999999999ZZ' })]);
    assert.deepStrictEqual(dl.a.refs(12), ['1001', K3, 'BR999999999ZZ', []], 'download sem histórico, a MESMA nota: completa a chave e o rastreio que faltam, como sempre');
  } else {
    throw new Error('o download de mentira não valeu — ajustar a resposta do /sync/data do teste');
  }

  /* ═══ 7 — o SERVIDOR de verdade: a cópia velha não desfaz a troca ═══ */
  const pasta = T.pastaNova();
  let s = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    s = await T.subir(pasta);
    const A = await s.entrar('ana'), B = await s.entrar('bia');
    const pk = (o) => Object.assign({ blingId: 9001, numero: '9001', etiqueta: 'E9001', mkt: 'tiktok', status: 'pendente', date: hoje }, o);
    const manda = (tk, o) => s.pedir('POST', '/sync/packages', { packages: [pk(o)] }, tk);
    const la = async () => { const p = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9001')[0]; return [p.nf || '', p.nfChave || '', p.numeracao || '', (p.codigosBip || []).join(','), (p.refsSuperadas || []).map((r) => r.c + ':' + r.v).sort().join(',')]; };
    await manda(A, { nf: '1001', nfChave: K1, numeracao: 'BR111111111AA', codigosBip: ['47000000001'] });
    /* o aparelho A leu a troca no Bling */
    await manda(A, { nf: '1002', nfChave: K2, numeracao: 'BR222222222BB', codigosBip: ['47000000002'], refsSuperadas: [{ c: 'nf', v: '1001', em: 100 }, { c: 'chave', v: K1, em: 100 }, { c: 'rastreio', v: 'BR111111111AA', em: 100 }, { c: 'rastreio', v: '47000000001', em: 100 }] });
    const trocado = ['1002', K2, 'BR222222222BB', '47000000002', 'chave:' + K1 + ',nf:1001,rastreio:47000000001,rastreio:BR111111111AA'];
    assert.deepStrictEqual(await la(), trocado, '(o servidor com a troca e o histórico)');
    /* o aparelho B, com a cópia velha (e a tela antiga: sem histórico), manda os valores antigos */
    await manda(B, { nf: '1001', nfChave: K1, numeracao: 'BR111111111AA', codigosBip: ['47000000001'] });
    assert.deepStrictEqual(await la(), trocado, 'Codex A230, no servidor: a cópia velha de outro aparelho NÃO desfaz a troca (antes valia o último que mandou) — o código de envio superado não entra, e o da referência vencedora fica');
    /* sem histórico de nenhum lado, vale o último que mandou (como sempre foi) */
    await s.pedir('POST', '/sync/packages', { packages: [pk({ blingId: 9002, numero: '9002', etiqueta: 'E9002', nf: '1', numeracao: 'BR000000001AA' })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk({ blingId: 9002, numero: '9002', etiqueta: 'E9002', nf: '2', numeracao: 'BR000000002AA' })] }, B);
    const p2 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9002')[0];
    assert.deepStrictEqual([p2.nf, p2.numeracao, p2.refsSuperadas], ['2', 'BR000000002AA', undefined], 'sem histórico: o último que mandou vale, como era');
    /* A → B → A: o Bling voltou pra referência anterior (leitura mais nova) — vale a decisão mais recente */
    await manda(B, { nf: '1002', nfChave: K2, numeracao: 'BR111111111AA', refsSuperadas: [{ c: 'rastreio', v: 'BR222222222BB', em: 200 }] });
    const volta = await la();
    assert.deepStrictEqual([volta[2], /rastreio:BR222222222BB/.test(volta[4]), /rastreio:BR111111111AA/.test(volta[4])], ['BR111111111AA', true, false], 'A → B → A: a troca mais NOVA vale (o rastreio volta a ser o primeiro, e o segundo é que fica no histórico)');
    await manda(A, { numeracao: 'BR222222222BB', refsSuperadas: [{ c: 'rastreio', v: 'BR111111111AA', em: 100 }] });
    assert.strictEqual((await la())[2], 'BR111111111AA', '…e a cópia com a decisão mais ANTIGA não a desfaz');
    /* (Codex #65) o teto corta as decisões mais ANTIGAS, não a troca mais nova: a cópia anterior com 24 referências velhas não expulsa a marca do rastreio trocado */
    const velhas = Array.from({ length: 24 }, (_, i) => ({ c: 'rastreio', v: 'BRV' + (100000 + i), em: 10 + i }));
    const pk3 = (o) => pk(Object.assign({ blingId: 9003, numero: '9003', etiqueta: 'E9003' }, o));
    await s.pedir('POST', '/sync/packages', { packages: [pk3({ numeracao: 'LABELA', refsSuperadas: velhas })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk3({ numeracao: 'LABELB', refsSuperadas: velhas.slice(1).concat([{ c: 'rastreio', v: 'LABELA', em: 5000 }]) })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk3({ numeracao: 'LABELA', refsSuperadas: velhas.slice().reverse() })] }, B);
    const p3 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9003')[0];
    assert.deepStrictEqual([p3.refsSuperadas.some((r) => r.v === 'BRV100000'), p3.refsSuperadas.some((r) => r.v === 'BRV100023')], [false, true], 'o teto corta a marca mais ANTIGA (por data), não a que chegou primeiro');
    assert.deepStrictEqual([p3.numeracao, p3.refsSuperadas.length, p3.refsSuperadas.some((r) => r.v === 'LABELA')], ['LABELB', 24, true], 'Codex #65: com o histórico cheio, a cópia anterior não expulsa a troca mais nova (o Codex mediu o servidor voltando pro LABEL-A)');
    dl = await baixar([P(22, { numeracao: 'BR220000001AA', qtdVolumes: 2, volumes: ['BR220000001AA', 'BR220000002AA'] })],
      [P(22, { numeracao: 'BR220000001BB', qtdVolumes: 2, volumes: ['BR220000001BB', 'BR220000002AA'], refsSuperadas: [{ c: 'rastreio', v: 'BR220000001AA', em: 9 }, { c: 'rastreio', v: 'BR220000002AA', em: 9 }] })]);
    assert.deepStrictEqual(dl.a.pac(22).volumes, ['BR220000001BB'], 'e o volume que o histórico diz superado não é adotado, nem vindo na lista do servidor');
    dl = await baixar([P(24, { numeracao: '', refsSuperadas: [{ c: 'rastreio', v: 'BR240000001AA', em: 9 }] })], [P(24, { numeracao: 'BR240000001AA' })]);
    assert.deepStrictEqual(dl.a.refs(24)[2], '', 'o rastreio SUPERADO não completa o campo vazio daqui');
    /* o mesmo com o rastreio: T2 (instante 200) e depois a cópia T1 (instante 100), os dois saídos do T0 */
    const pk6 = (o) => pk(Object.assign({ blingId: 9006, numero: '9006', etiqueta: 'E9006' }, o));
    await s.pedir('POST', '/sync/packages', { packages: [pk6({ numeracao: 'BRT2', refsSuperadas: [{ c: 'rastreio', v: 'BRT0', em: 200 }], refsEm: { rastreio: 200 } })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk6({ numeracao: 'BRT1', refsSuperadas: [{ c: 'rastreio', v: 'BRT0', em: 100 }], refsEm: { rastreio: 100 } })] }, B);
    assert.strictEqual((await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9006')[0].numeracao, 'BRT2', 'rastreio: a cópia da decisão mais antiga, chegando depois, não desfaz a mais nova');
    await s.pedir('POST', '/sync/packages', { packages: [pk6({ numeracao: 'BRT3', refsSuperadas: [{ c: 'rastreio', v: 'BRT0', em: 300 }], refsEm: { rastreio: 300 } })] }, B);
    assert.strictEqual((await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9006')[0].numeracao, 'BRT3', '…e a mais nova ainda entra');
    /* (Codex #65 r5) o download em que a nota do SERVIDOR vence: a nota daqui (a perdedora) tem que ir pro histórico */
    dl = await baixar([P(25, { nf: '1002', nfChave: K2, numeracao: 'BR250000001AA', refsEm: { nf: 100, chave: 100, rastreio: 100 } })],
      [P(25, { nf: '1003', nfChave: K3, numeracao: 'BR250000001BB', refsEm: { nf: 200, chave: 200, rastreio: 200 } })]);
    assert.deepStrictEqual(dl.a.refs(25), ['1003', K3, 'BR250000001BB', ['chave:' + K2, 'nf:1002', 'rastreio:BR250000001AA']], 'Codex #65: no download a nota (e o rastreio) perdedores daqui vão pro histórico (o Codex mediu o download sem arquivar a 1002/KEY2)');
    /* (Codex #65) dois aparelhos partem da NF 1001: um lê 1002 (instante 100), o outro 1003 (instante 200); o envio de 1002 chega ATRASADO — vale a decisão mais nova */
    const pk4 = (o) => pk(Object.assign({ blingId: 9004, numero: '9004', etiqueta: 'E9004' }, o));
    await s.pedir('POST', '/sync/packages', { packages: [pk4({ nf: '1003', nfChave: K3, refsSuperadas: [{ c: 'nf', v: '1001', em: 200 }, { c: 'chave', v: K1, em: 200 }], refsEm: { nf: 200, chave: 200 } })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk4({ nf: '1002', nfChave: K2, refsSuperadas: [{ c: 'nf', v: '1001', em: 100 }, { c: 'chave', v: K1, em: 100 }], refsEm: { nf: 100, chave: 100 } })] }, B);
    const p4 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9004')[0];
    assert.deepStrictEqual([p4.nf, p4.nfChave], ['1003', K3], 'Codex #65: a cópia 1002 (instante 100) que chega depois da 1003 (instante 200) não a desfaz (o Codex mediu o servidor ficando com a 1002)');
    /* (Codex #65 r3) a nota é um PAR: 1003 sem chave (instante 200) não ganha a chave da 1002 (instante 100) que chega atrasada */
    const pk5 = (o) => pk(Object.assign({ blingId: 9005, numero: '9005', etiqueta: 'E9005' }, o));
    await s.pedir('POST', '/sync/packages', { packages: [pk5({ nf: '1003', nfIncompleta: true, refsSuperadas: [{ c: 'nf', v: '1001', em: 200 }, { c: 'chave', v: K1, em: 200 }], refsEm: { nf: 200, chave: 200 } })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk5({ nf: '1002', nfChave: K2, refsSuperadas: [{ c: 'nf', v: '1001', em: 100 }, { c: 'chave', v: K1, em: 100 }], refsEm: { nf: 100, chave: 100 } })] }, B);
    const p5s = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9005')[0];
    assert.deepStrictEqual([p5s.nf, p5s.nfChave || '', p5s.refsSuperadas.some((r) => r.c === 'chave' && r.v === K2), p5s.refsSuperadas.some((r) => r.c === 'nf' && r.v === '1002')], ['1003', '', true, true], 'Codex #65: número e chave são da MESMA nota — a chave da 1002 não completa a 1003 (o Codex mediu nf 1003 com a CHAVE2), e a nota perdedora vai pro histórico');
    /* a MESMA nota: a chave que falta é completada (como sempre) */
    await s.pedir('POST', '/sync/packages', { packages: [pk5({ nf: '1003', nfChave: K3 })] }, B);
    const p5t = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9005')[0];
    assert.deepStrictEqual([p5t.nf, p5t.nfChave], ['1003', K3], 'a chave da MESMA nota completa');
    /* (Codex #65 r4) duas trocas INCOMPLETAS de versões diferentes: uma só com o número (instante 100), outra só com a chave (200) */
    const pk7 = (o) => pk(Object.assign({ blingId: 9007, numero: '9007', etiqueta: 'E9007' }, o));
    const h7 = (em) => [{ c: 'nf', v: '1001', em }, { c: 'chave', v: K1, em }];
    await s.pedir('POST', '/sync/packages', { packages: [pk7({ nf: '1002', nfIncompleta: true, refsSuperadas: h7(100), refsEm: { nf: 100, chave: 100 } })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk7({ nfChave: K3, refsSuperadas: h7(200), refsEm: { nf: 200, chave: 200 } })] }, B);
    let p7 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9007')[0];
    assert.deepStrictEqual([p7.nf || '', p7.nfChave || ''], ['', K3], 'Codex #65: só-número (100) × só-chave (200) são notas diferentes — vale a mais nova inteira (o Codex mediu nf 1002 com a CHAVE3)');
    await s.pedir('POST', '/sync/packages', { packages: [pk7({ nf: '1002', nfIncompleta: true, refsSuperadas: h7(100), refsEm: { nf: 100, chave: 100 } })] }, A);
    p7 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9007')[0];
    assert.deepStrictEqual([p7.nf || '', p7.nfChave || ''], ['', K3], '…na outra ordem de chegada também');
    /* a complementação da MESMA versão continua: o número da nota cuja chave já se tem */
    await s.pedir('POST', '/sync/packages', { packages: [pk7({ nf: '1003', nfChave: K3, refsEm: { nf: 200, chave: 200 } })] }, B);
    p7 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9007')[0];
    assert.deepStrictEqual([p7.nf, p7.nfChave], ['1003', K3], 'a mesma versão da nota completa o número');
    /* …e versões diferentes da MESMA nota (dois aparelhos leram a 1009; só um tem a chave): um completa o outro */
    const pk9 = (o) => pk(Object.assign({ blingId: 9009, numero: '9009', etiqueta: 'E9009' }, o));
    await s.pedir('POST', '/sync/packages', { packages: [pk9({ nf: '1009', nfIncompleta: true, refsEm: { nf: 200, chave: 200 } })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk9({ nf: '1009', nfChave: K3, refsEm: { nf: 100, chave: 100 } })] }, B);
    const p9 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9009')[0];
    assert.deepStrictEqual([p9.nf, p9.nfChave, p9.refsSuperadas], ['1009', K3, undefined], 'a MESMA nota lida em instantes diferentes: a chave completa (não é conflito, nada vai pro histórico)');
    /* (Codex #65 r4) o servidor com NOVO1 e [NOVO1, NOVO2] recebe a cópia atrasada [ANTIGO1, ANTIGO2]: as listas da vencedora ficam */
    const pk8 = (o) => pk(Object.assign({ blingId: 9008, numero: '9008', etiqueta: 'E9008', qtdVolumes: 2 }, o));
    await s.pedir('POST', '/sync/packages', { packages: [pk8({ numeracao: 'BRNOVO1', volumes: ['BRNOVO1', 'BRNOVO2'], codigosBip: ['47000000777'], refsSuperadas: [{ c: 'rastreio', v: 'BRANTIGO1', em: 100 }, { c: 'rastreio', v: 'BRANTIGO2', em: 100 }], refsEm: { rastreio: 100 } })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk8({ numeracao: 'BRANTIGO1', volumes: ['BRANTIGO1', 'BRANTIGO2'], codigosBip: ['47000000666'] })] }, B);
    const p8 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9008')[0];
    assert.deepStrictEqual([p8.numeracao, p8.volumes, p8.codigosBip], ['BRNOVO1', ['BRNOVO1', 'BRNOVO2'], ['47000000777']], 'Codex #65: a cópia atrasada não esvazia os volumes e códigos da referência vencedora (o Codex mediu as duas listas vazias)');
    /* (Codex #65 r5) a superação ANTERIOR à adoção não veta: NEW (versão 300) × a cópia atrasada OLD (150) que arquivou NEW em 150 */
    const pk10 = (o) => pk(Object.assign({ blingId: 9010, numero: '9010', etiqueta: 'E9010' }, o));
    await s.pedir('POST', '/sync/packages', { packages: [pk10({ numeracao: 'LABELNEW', nf: '3003', nfChave: K3, refsSuperadas: [{ c: 'rastreio', v: 'LABELBASE', em: 300 }, { c: 'nf', v: '3000', em: 300 }], refsEm: { rastreio: 300, nf: 300, chave: 300 } })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk10({ numeracao: 'LABELOLD', nf: '3001', nfChave: K1, refsSuperadas: [{ c: 'rastreio', v: 'LABELNEW', em: 150 }, { c: 'nf', v: '3003', em: 150 }, { c: 'chave', v: K3, em: 150 }], refsEm: { rastreio: 150, nf: 150, chave: 150 } })] }, B);
    const p10 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9010')[0];
    assert.deepStrictEqual([p10.numeracao, p10.nf, p10.nfChave, p10.refsEm, p10.refsSuperadas.some((r) => r.v === 'LABELNEW' || r.v === '3003' || r.v === K3)], ['LABELNEW', '3003', K3, { rastreio: 300, nf: 300, chave: 300 }, false],
      'Codex #65: a marca de superada mais ANTIGA que a adoção não veta — fica a referência da versão 300, sem regredir a versão e sem marcá-la superada (o Codex mediu o servidor voltando pro LABEL-OLD)');
    /* …mas a marca POSTERIOR à adoção continua vetando: X adotado em 300 e arquivado em 400 perde, seja qual for a versão do outro */
    const pk11 = (o) => pk(Object.assign({ blingId: 9011, numero: '9011', etiqueta: 'E9011' }, o));
    await s.pedir('POST', '/sync/packages', { packages: [pk11({ numeracao: 'LABELX', refsEm: { rastreio: 300 } })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk11({ numeracao: 'LABELY', refsSuperadas: [{ c: 'rastreio', v: 'LABELX', em: 400 }], refsEm: { rastreio: 200 } })] }, B);
    assert.strictEqual((await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9011')[0].numeracao, 'LABELY', 'a marca de superada posterior à adoção veta');
    /* (Codex #65 r6) o rastreio PERDEDOR também vai pro histórico: BASE → B (100) e BASE → C (200); depois a cópia B sem versão */
    const pk12 = (o) => pk(Object.assign({ blingId: 9012, numero: '9012', etiqueta: 'E9012' }, o));
    const hb = (em) => [{ c: 'rastreio', v: 'LABELBASE', em }];
    await s.pedir('POST', '/sync/packages', { packages: [pk12({ numeracao: 'LABELB', codigosBip: ['47000000111'], refsSuperadas: hb(100), refsEm: { rastreio: 100 } })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk12({ numeracao: 'LABELC', codigosBip: ['47000000222'], refsSuperadas: hb(200), refsEm: { rastreio: 200 } })] }, B);
    let p12 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9012')[0];
    assert.deepStrictEqual([p12.numeracao, p12.codigosBip, p12.refsSuperadas.map((r) => r.v).sort()], ['LABELC', ['47000000222'], ['47000000111', 'LABELB', 'LABELBASE']], 'Codex #65: o rastreio que perdeu (e o código só dele) vai pro histórico');
    await s.pedir('POST', '/sync/packages', { packages: [pk12({ numeracao: 'LABELB', codigosBip: ['47000000111'] })] }, A);
    p12 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9012')[0];
    assert.deepStrictEqual([p12.numeracao, p12.codigosBip], ['LABELC', ['47000000222']], 'e a cópia dele que chega depois, sem versão, não o reativa (o Codex mediu o LABEL-B voltando)');
    /* (Codex #65 r6) o volume REUSADO pela etiqueta nova (adotada em 300) não cai por uma marca antiga (150) da cópia atrasada */
    const pk13 = (o) => pk(Object.assign({ blingId: 9013, numero: '9013', etiqueta: 'E9013', qtdVolumes: 2 }, o));
    await s.pedir('POST', '/sync/packages', { packages: [pk13({ numeracao: 'BRNEW1', volumes: ['BRNEW1', 'BRREUSED2'], refsSuperadas: [{ c: 'rastreio', v: 'BROLD1', em: 300 }], refsEm: { rastreio: 300 } })] }, A);
    await s.pedir('POST', '/sync/packages', { packages: [pk13({ numeracao: 'BRMID1', volumes: ['BRMID1'], refsSuperadas: [{ c: 'rastreio', v: 'BRREUSED2', em: 150 }, { c: 'rastreio', v: 'BROLD1', em: 150 }], refsEm: { rastreio: 150 } })] }, B);
    const p13 = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9013')[0];
    assert.deepStrictEqual([p13.numeracao, p13.volumes, p13.refsSuperadas.some((r) => r.v === 'BRREUSED2'), p13.refsSuperadas.some((r) => r.v === 'BRMID1')], ['BRNEW1', ['BRNEW1', 'BRREUSED2'], false, true], 'Codex #65: o volume da etiqueta mais nova não sai por uma marca anterior à adoção dela (o Codex mediu volumes: [NEW1])');
    /* o histórico não cresce sem fim */
    await manda(A, { refsSuperadas: Array.from({ length: 60 }, (_, i) => ({ c: 'rastreio', v: 'BRX' + (100000 + i), em: 300 + i })) });
    const q = (await s.pedir('GET', '/sync/data', undefined, B)).j.packages.filter((x) => String(x.blingId) === '9001')[0].refsSuperadas.length;
    assert.ok(q <= 24, 'o histórico tem teto (24): ' + q);
  } finally {
    fim = true;
    if (s) await s.parar();
    try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* pasta do teste */ }
  }
  console.log('ok — a nota/etiqueta que o Bling trocou não volta (Codex A230): valem os valores lidos, os anteriores vão pro histórico e saem da leitura do bipe; a omissão não mexe; o download e o servidor não trazem a superada de volta; colTs fica');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
