'use strict';
/* test/detalhe-compartilhado.test.js — O DETALHE DO PEDIDO DIVIDIDO ENTRE OS APARELHOS (21/12 — auditoria do Codex A233).
   O Codex: "Mesmo com NF e rastreio completos, cada tela ociosa prepara uma busca a cada dez minutos e solicita o detalhe de cada
   pedido ML ou Shopee sem marca FLEX. […] os aparelhos não compartilham esse trabalho." O teste dele: "Com três telas e 100
   vendas elegíveis em cada uma, contar as chamadas solicitadas por rodada […]. O caminho agenda até 300 consultas de detalhe para
   os mesmos 100 pedidos." O aceite: "Consolidar por empresa e pedido, com prazo curto de atualização e prioridade para lacunas
   de uma leitura ativa. Compartilhar a resposta entre aparelhos sem perder mudanças de serviço nem bloquear despachos."
   Parte 1 — o server.js DE VERDADE com o Bling de mentira: três telas (três sessões) pedem o detalhe dos mesmos pedidos.
   Parte 2 — o app DE VERDADE (public/01, 02, 03 e 05) num vm: a busca automática marca o pedido e põe a lacuna primeiro; o
   completar do bipe não compartilha. */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const D = require('./_despacho.js'), T = require('./_servidor.js');
const PUB = path.join(__dirname, '..', 'public');
const N = 40;

(async () => {
  const pastas = [], nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let B = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const { montar } = D.criar(nova);
    const ids = Array.from({ length: N }, (_, i) => 3000 + i);
    B = await montar({ pedidos: Object.fromEntries(ids.map((id) => [String(id), 24])) });
    const telas = [await B.sv.entrar('ana'), await B.sv.entrar('bia'), await B.sv.entrar('eva')];
    const detalhe = (tk, id, recado) => B.sv.pedir('GET', '/bling/pedidos/vendas/' + id + (recado === undefined ? '?compartilhar=1' : recado) + (recado === '' ? '?' : '&') + '_=' + Date.now(), undefined, tk);
    const lidas = () => B.chamadas().filter((c) => /^GET \/pedidos\/vendas\/\d+$/.test(c)).length;

    /* ═══ o caso do Codex: três telas, os mesmos pedidos, a mesma rodada → uma consulta por pedido ═══ */
    B.zerar();
    for (const tk of telas) {
      const rs = await Promise.all(ids.map((id) => detalhe(tk, id)));
      assert.ok(rs.every((r, i) => r.st === 200 && r.j.data.id === ids[i] && r.j.data.situacao.id === 24), 'cada tela recebe o detalhe do pedido certo');
    }
    assert.strictEqual(lidas(), N, 'Codex A233: três telas × ' + N + ' pedidos = ' + N + ' consultas ao Bling (antes: ' + 3 * N + ')');
    const comQuery = ids.flatMap((id) => B.cruas(id));
    assert.ok(comQuery.length === N && comQuery.every((c) => /^GET \/pedidos\/vendas\/\d+$/.test(c)), 'o recado do app não vai pro Bling (a URL que chegou lá, com a query): ' + comQuery.slice(0, 2));

    /* ═══ duas telas pedindo JUNTAS o mesmo pedido: uma consulta só (a segunda espera a primeira) ═══ */
    B.roteiro({ pedidos: { 3100: 24 }, demora: { 3100: 400 } });
    B.zerar();
    const [r1, r2, r3] = await Promise.all(telas.map((tk) => detalhe(tk, 3100)));
    assert.deepStrictEqual([r1.st, r2.st, r3.st, r1.j.data.id, r3.j.data.id, lidas()], [200, 200, 200, 3100, 3100, 1], 'pedidos juntos: uma consulta ao Bling, a mesma resposta pras três');

    /* ═══ o que NÃO é guardado: a falha, o ilegível, a resposta de outro pedido — a próxima tela consulta de novo ═══ */
    for (const [nome, muda, st] of [['o 503', { get: 503 }, 503], ['o corpo ilegível', { get: 'ilegivel' }, 502], ['o detalhe de OUTRO pedido', { outroPedido: true }, 200]]) {
      const id = 3200 + ['o 503', 'o corpo ilegível', 'o detalhe de OUTRO pedido'].indexOf(nome);
      B.roteiro(Object.assign({ pedidos: { [id]: 24 }, get: null, outroPedido: false, demora: {} }, muda));
      B.zerar();
      const a = await detalhe(telas[0], id);
      B.roteiro({ get: null, outroPedido: false });
      const b = await detalhe(telas[1], id);
      assert.deepStrictEqual([a.st, b.st, b.j.data && b.j.data.id, lidas()], [st, 200, id, 2], nome + ': não é guardado — a tela seguinte consulta o Bling de novo e recebe o certo');
    }

    /* ═══ sem o recado (o completar do bipe, a busca do rastreio que falta): lê o Bling na hora, sempre ═══ */
    B.zerar();
    await detalhe(telas[0], ids[0], ''); await detalhe(telas[1], ids[0], '');
    assert.strictEqual(lidas(), 2, 'sem `compartilhar`: cada pedido vai ao Bling (a leitura ativa não espera prazo)');

    /* ═══ os PRAZOS: a lacuna renova em 1 min; o completo, só depois de 8 ═══ */
    B.roteiro({ pedidos: { [ids[1]]: 9, [ids[2]]: 9 } });   /* (o Bling mudou — a tela só vê depois do prazo) */
    await new Promise((r) => setTimeout(r, 61 * 1000));
    B.zerar();
    const com = await detalhe(telas[2], ids[1]);
    const lac = await detalhe(telas[2], ids[2], '?compartilhar=1&lacuna=1');
    assert.deepStrictEqual([com.j.data.situacao.id, lac.j.data.situacao.id, lidas()], [24, 9, 1], 'depois de 61 s: o completo ainda vem guardado (prazo de 8 min); o com lacuna é lido de novo (prazo de 1 min) e traz a mudança');

    /* ═══ (Codex #72) o guardado MAIS VELHO que a lista que a tela acabou de ler não serve: `idade` menor que a idade da consulta ═══ */
    B.zerar();
    const velho = await detalhe(telas[0], ids[3], '?compartilhar=1&idade=1');   /* guardado há > 61 s: mais velho que a lista */
    const novo = await detalhe(telas[1], ids[3], '?compartilhar=1&idade=600000');   /* a lista é mais velha que o guardado (agora refeito): serve */
    assert.deepStrictEqual([velho.st, novo.st, lidas()], [200, 200, 1], 'idade menor que a do guardado: lê o Bling de novo; maior: usa o guardado');

    /* ═══ o despacho não passa pelo guardado: lê o pedido na hora (e o guardado diz 24 do ids[1], que agora está em 9) ═══ */
    B.zerar();
    const pb = await B.planoB(ids[1]);
    assert.deepStrictEqual([pb.st, pb.j.mudou, B.noBling(ids[1])], [409, true, 9], 'o plano B lê o Bling na hora — não o detalhe guardado');
  } finally {
    fim = true;
    if (B && B.sv) await B.sv.parar();
    for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* pasta do teste */ } }
  }

  /* ═══ PARTE 2 — o app: a busca automática marca, a lacuna vai primeiro; o completar do bipe não marca ═══ */
  const urls = [];
  const el = () => ({ classList: { remove() {}, add() {}, contains() { return false; }, toggle() {} }, style: {}, dataset: {}, value: '', innerHTML: '', textContent: '', disabled: false, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, setAttribute() {}, removeAttribute() {} });
  const mundo = { console: { log() {}, warn() {}, error() {} }, navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { getElementById: el, createElement: el, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, body: { appendChild() {} } },
    setTimeout: (f) => { Promise.resolve().then(f); return 0; }, clearTimeout() {}, setInterval() { return 0; }, addEventListener() {} };
  mundo.window = mundo; vm.createContext(mundo);
  for (const f of ['01-constantes.js', '02-state.js', '03-storage-helpers-som.js', '05-bling-api.js']) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), mundo, { filename: f });
  Object.assign(mundo, { toast() {}, flash() {}, renderMktGrid() {}, renderPkgList() {}, updateBadge() {}, syncToServer() {}, detectNF() {},
    apiFetch: (u) => { urls.push(u); return Promise.resolve({ ok: false, status: 503, json: async () => ({}) }); } });
  const esperar = () => new Promise((r) => setTimeout(r, 30));
  vm.runInContext('packages=[{blingId:1,numero:1,mkt:"ml",numeracao:"46625715803",nf:"10",numLoja:"2000"},{blingId:2,numero:2,mkt:"ml",numeracao:"46625715804",nf:"",numLoja:"2001"},{blingId:3,numero:3,mkt:"shopee",numeracao:"BR123456789012",nf:"12"}];', mundo);
  assert.deepStrictEqual(JSON.parse(vm.runInContext('JSON.stringify(packages.map(lacunaDoDetalhe))', mundo)), [false, true, false], 'a lacuna: sem NF (ou sem rastreio, ou ML sem o número da venda)');
  vm.runInContext('detectFlexML(packages, null, true)', mundo); await esperar();
  assert.deepStrictEqual(urls.splice(0), ['/bling/pedidos/vendas/1?compartilhar=1', '/bling/pedidos/vendas/2?compartilhar=1&lacuna=1', '/bling/pedidos/vendas/3?compartilhar=1'], 'a busca automática pede o compartilhado, com a lacuna marcada');
  /* (Codex #72) depois de ler a lista, a busca manda a IDADE da lista: o servidor não serve detalhe mais velho que ela */
  vm.runInContext('_listaLidaDesde=Date.now()-5000; detectFlexML([packages[0]], null, true)', mundo); await esperar();
  const comIdade = urls.splice(0)[0], idade = Number((/&idade=(\d+)$/.exec(comIdade) || [])[1]);
  assert.ok(comIdade.indexOf('/bling/pedidos/vendas/1?compartilhar=1&idade=') === 0 && idade >= 5000 && idade < 7000, 'a idade da lista vai junto: ' + comIdade);
  vm.runInContext('_listaLidaDesde=0;', mundo);
  vm.runInContext('detectFlexML(packages, null)', mundo); await esperar();
  assert.deepStrictEqual(urls.splice(0), ['/bling/pedidos/vendas/1', '/bling/pedidos/vendas/2', '/bling/pedidos/vendas/3'], 'o completar do bipe (sem o 3º argumento) lê o Bling na hora');
  /* a busca automática de verdade (pullFromBling): a lacuna primeiro, e compartilhada */
  const fonte = fs.readFileSync(path.join(PUB, '05-bling-api.js'), 'utf8');
  const ini = fonte.indexOf('var mlParaDetectar='), fimT = fonte.indexOf('} else if(semTracking.length>0){', ini);
  assert.ok(ini > 0 && fimT > ini, 'os marcadores da busca automática existem');
  const trecho = fonte.slice(ini, fimT);
  const iniP = fonte.indexOf('function pullFromBling(){'), fimP = fonte.indexOf('var btn=', iniP);
  assert.ok(iniP > 0 && fimP > iniP && /_listaLidaDesde=Date\.now\(\);/.test(fonte.slice(iniP, fimP)), '(Codex #72) a busca automática marca o início da leitura da lista');
  assert.ok(/mlParaDetectar=mlParaDetectar\.filter\(lacunaDoDetalhe\)\.concat\(/.test(trecho) && /\}, true\);\s*$/.test(trecho), 'a busca automática ordena pela lacuna e compartilha');
  fim = true;
  console.log('ok — o detalhe do pedido dividido entre os aparelhos (Codex A233): três telas e os mesmos pedidos = uma consulta por pedido; pedidos juntos esperam a mesma; falha, ilegível e outro pedido não são guardados; a lacuna renova em 1 min, o completo em 8; o completar do bipe e o despacho leem o Bling na hora');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
