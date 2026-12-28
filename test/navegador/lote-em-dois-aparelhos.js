'use strict';
/* test/navegador/lote-em-dois-aparelhos.js — O MESMO BIPE FECHADO EM DOIS CELULARES (28/12 — auditoria do Codex A196). Navegadores
   Chromium de verdade contra o server.js de verdade, com o app inteiro (a regra do servidor, sozinha: test/bipe-de-um-lote-so.test.js):
     1. dois celulares da mesma pessoa com a coleta de tres pacotes; o 1o fecha; o 2o, que nao soube (o download falha), toca em fechar:
        o lote NAO fecha, os pacotes saem da coleta com o aviso, e o que ele bipou depois fecha sozinho no lote seguinte;
     2. nem a conferencia responde (fecha sem ela): a resposta do envio corrige o lote do 2o celular — o total na tela e no servidor, o
        bipe no lote certo, o aviso — e o pedido vai pro Bling uma vez so;
     3. o download traz o vinculo: o pacote aberto no 2o celular sai da coleta dele e nao volta quando o app abre de novo;
     4. duas pessoas, cada uma com o bipe dela do mesmo pacote: quem fecha depois fica sabendo;
     5. (Codex #92) o 1o celular RETEVE o pacote com problema: ele continua na coleta do 2o (pela conferencia e pelo download), que o
        entrega — a entrega conta no lote do 2o.
   Precisa do Playwright com o Chromium (`npm test` pula com aviso quando nao ha).
   uso: node test/navegador/lote-em-dois-aparelhos.js [pasta pra gravar os prints] */
const path = require('path'), fs = require('fs');
const OUT = process.argv[2] || null;
const T = require('../_servidor.js');
const { chromium } = require('playwright');
const assert = require('assert');
if (OUT) fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const pasta = T.pastaNova(), bling = T.pastaNova();
  const ids = [6001, 6002, 6003, 6004, 6005, 6006, 6007, 6008, 6009, 6010];
  fs.writeFileSync(path.join(bling, 'bling.json'), JSON.stringify({ pedidos: ids.reduce((o, i) => Object.assign(o, { [i]: 24 }), {}) }));
  const s = await T.subir(pasta, { bling });
  const b = await chromium.launch();
  const erros = [];
  try {
    const tAna = await s.entrar('ana'), tBia = await s.entrar('bia'), tEva = await s.entrar('eva');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const pac = (id) => ({ blingId: id, numero: '8' + id, etiqueta: 'ETQ-' + id, mkt: 'ml', status: 'pendente', date: hoje, destinatario: 'Cliente ' + id, nf: String(40000 + id) });
    await s.pedir('POST', '/sync/packages', { packages: ids.map(pac), confirmado: true, idsBling: ids }, tAna);
    const patches = (pid) => { try { return fs.readFileSync(path.join(bling, 'bling-chamadas.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.m === 'PATCH' && c.c.indexOf('/pedidos/vendas/' + pid + '/') === 0).length; } catch (e) { return 0; } };
    const noServidor = async () => (await s.pedir('GET', '/sync/data', undefined, tAna)).j.scans;
    const esperar = async (cond, ms) => { const ate = Date.now() + (ms || 12000); while (Date.now() < ate) { if (await cond()) return true; await new Promise((ok) => setTimeout(ok, 150)); } return false; };

    async function aparelho(usuario, token, largura, guardado, antesDeAbrir) {
      const ctx = await b.newContext({ viewport: { width: largura || 390, height: 800 }, deviceScaleFactor: 2 });
      await ctx.route((u) => !/^http:\/\/127\.0\.0\.1/.test(u.href), (r) => r.abort());   /* (nada de fora: a lib do leitor cai no arquivo local) */
      await ctx.addInitScript(([tk, us, guardado]) => { if (!localStorage.getItem('expv5_session')) { localStorage.setItem('expv5_session', JSON.stringify(tk)); localStorage.setItem('expv5_user', JSON.stringify(us)); localStorage.setItem('expv5_login_time', JSON.stringify(Date.now())); for (const k of Object.keys(guardado || {})) localStorage.setItem(k, JSON.stringify(guardado[k])); } }, [token, usuario, guardado || null]);   /* (`guardado`: o que o aparelho já tinha no localStorage — o cenário 11) */
      await ctx.route('**/bling/**', (r) => r.abort());   /* (a lista do Bling não interessa aqui: os pacotes vêm do servidor; o despacho sai da fila dele) */
      const p = await ctx.newPage();
      p.on('dialog', (d) => d.accept());
      p.on('pageerror', (e) => erros.push(usuario + ': ' + e));
      const abrir = async () => { await p.goto(s.url + '/'); await p.waitForFunction(() => typeof baseConfiavel !== 'undefined' && baseConfiavel === true, null, { timeout: 20000 }); await p.waitForTimeout(700); };
      if (antesDeAbrir) await antesDeAbrir(ctx);
      await abrir();
      const sincronizar = () => p.evaluate(() => new Promise((ok) => { syncToServer(); setTimeout(() => loadFromServer(() => ok()), 400); }));
      const estado = () => p.evaluate(() => ({ scans: scans.filter((x) => x.tipo !== 'lote').map((x) => x.etiqueta + '/' + x.user), sessao: colSession.slice(), mkt: activeMkt, retiradas: retiradasScan.slice(), versao: (document.querySelector('.hdr-title span') || {}).textContent }));
      return { ctx, p, abrir, sincronizar, estado, bipar: (cod) => p.evaluate((c) => { handleScan(c, ''); }, cod), card: (m) => p.evaluate((mm) => { if (activeMkt !== mm) selectMkt(mm); }, m) };   /* (tocar no card que já está aberto FECHA ele) */
    }

    const bipar = async (X, lista) => { await X.card('ml'); await X.p.waitForTimeout(300); for (const c of lista) { await X.p.evaluate(() => { lastCode = ''; }); await X.bipar('ETQ-' + c); await X.p.waitForTimeout(300); } await X.sincronizar(); };
    const fechar = async (X) => { await X.p.evaluate(() => { document.querySelectorAll('#toasts .toast').forEach((t) => t.remove()); encerrandoParcial = true; fotosVeiculo = ['f1', 'f2', 'f3']; finalizeColeta(); }); await X.p.waitForTimeout(900); };
    const avisos = (X) => X.p.evaluate(() => Array.from(document.querySelectorAll('#toasts .toast')).map((t) => t.textContent).join(' | '));
    const lotes = (X) => X.p.evaluate(() => scans.filter((x) => x.tipo === 'lote').map((x) => [x.id, x.qtd]));
    const loteDo = (X, c) => X.p.evaluate((et) => scans.filter((x) => x.tipo !== 'lote' && x.etiqueta === et).map((x) => x.loteId || null), 'ETQ-' + c);
    const semDownload = (X) => X.ctx.route('**/sync/data*', (r) => r.abort());

    /* ═══ 1 — o 1º celular fecha; o 2º, sem saber, toca em fechar ═══ */
    const A = await aparelho('ana', tAna); await A.p.waitForTimeout(2300);
    await bipar(A, [6001, 6002]);
    const B = await aparelho('ana', tAna); await B.p.waitForTimeout(2500);
    assert.deepStrictEqual((await B.estado()).sessao.slice().sort(), ['ETQ-6001', 'ETQ-6002'], 'o 2º celular restaurou a coleta com os dois');
    await semDownload(B);
    await bipar(B, [6003]);
    await fechar(A);
    const [[loteA]] = await lotes(A);
    assert.deepStrictEqual(await lotes(A), [[loteA, 2]], 'o 1º fechou com dois');
    await esperar(async () => (await noServidor()).some((x) => x.id === loteA));
    await fechar(B);
    let av = await avisos(B);
    assert.deepStrictEqual([await lotes(B), (await B.estado()).sessao, /Lote NÃO fechado: 86001, 86002 já foram fechados em outro aparelho e saíram deste lote/.test(av)], [[], ['ETQ-6003'], true], 'o 2º não fechou: os dois saíram da coleta — ' + av);
    assert.deepStrictEqual([await loteDo(B, 6001), await loteDo(B, 6002), await loteDo(B, 6003)], [[loteA], [loteA], [null]], 'e o bipe passou a ser do lote do 1º');
    if (OUT) await B.p.screenshot({ path: path.join(OUT, '1-lote-nao-fechou.png') });
    await fechar(B);
    const [[loteB, qB]] = await lotes(B);
    assert.deepStrictEqual([qB, await loteDo(B, 6003), (await B.estado()).sessao], [1, [loteB], []], 'fechado de novo: só o que é dele');

    /* ═══ 2 — nem a conferência responde: quem corrige é a resposta do envio ═══ */
    await B.ctx.unroute('**/sync/data*'); await B.sincronizar(); await A.sincronizar();
    await bipar(A, [6004, 6005]);
    const C = await aparelho('ana', tAna); await C.p.waitForTimeout(2500);
    assert.deepStrictEqual((await C.estado()).sessao.slice().sort(), ['ETQ-6004', 'ETQ-6005']);
    await semDownload(C); await C.ctx.route('**/lote/validar', (r) => r.abort());
    await bipar(C, [6006]);
    await fechar(A);
    const loteA2 = (await lotes(A)).map((x) => x[0]).filter((l) => l !== loteA && l !== loteB)[0];
    await esperar(async () => (await noServidor()).some((x) => x.id === loteA2));
    await fechar(C); await C.p.waitForTimeout(900);
    av = await avisos(C);
    const loteC = (await lotes(C)).filter((x) => [loteA, loteB, loteA2].indexOf(x[0]) === -1)[0];
    assert.deepStrictEqual([loteC && loteC[1], await loteDo(C, 6004), await loteDo(C, 6005), await loteDo(C, 6006), /já estavam fechados em outro aparelho: contam só naquele lote/.test(av)],
      [1, [loteA2], [loteA2], [loteC && loteC[0]], true], 'o lote do 3º celular ficou com um — ' + av);
    if (OUT) await C.p.screenshot({ path: path.join(OUT, '2-total-corrigido.png') });
    const sv = (await noServidor()).filter((x) => x.tipo === 'lote').reduce((o, x) => Object.assign(o, { [x.id]: x.qtd }), {});
    assert.deepStrictEqual(sv, { [loteA]: 2, [loteB]: 1, [loteA2]: 2, [loteC[0]]: 1 }, 'no servidor: seis pacotes, seis entregas');
    assert.ok(await esperar(() => [6001, 6002, 6003, 6004, 6005, 6006].every((x) => patches(x) >= 1), 25000), 'todos despachados');
    await C.p.waitForTimeout(1500);
    assert.deepStrictEqual([6001, 6002, 6003, 6004, 6005, 6006].map(patches), [1, 1, 1, 1, 1, 1], 'uma vez cada');

    /* ═══ 3 — o download traz o vínculo ═══ */
    await A.sincronizar(); await bipar(A, [6007]);
    const D = await aparelho('ana', tAna); await D.p.waitForTimeout(2500);
    assert.deepStrictEqual((await D.estado()).sessao, ['ETQ-6007']);
    await fechar(A);
    const loteA3 = (await lotes(A)).map((x) => x[0]).filter((l) => Object.keys(sv).indexOf(l) === -1)[0];
    await esperar(async () => (await noServidor()).some((x) => x.id === loteA3));
    await D.p.evaluate(() => { document.querySelectorAll('#toasts .toast').forEach((t) => t.remove()); });
    await D.sincronizar();
    av = await avisos(D);
    assert.deepStrictEqual([(await D.estado()).sessao, await loteDo(D, 6007), /já foi fechado em outro aparelho e saiu desta coleta/.test(av)], [[], [loteA3], true], 'saiu da coleta do 2º, com o aviso — ' + av);
    if (OUT) await D.p.screenshot({ path: path.join(OUT, '3-saiu-da-coleta.png') });
    await D.abrir(); await D.p.waitForTimeout(2500);
    assert.deepStrictEqual((await D.estado()).sessao, [], 'e não volta quando o app abre de novo');

    /* ═══ 4 — duas pessoas, cada uma com o bipe dela ═══ */
    const E = await aparelho('eva', tEva), F = await aparelho('bia', tBia);
    await E.p.waitForTimeout(2300);
    await semDownload(F);
    await bipar(E, [6008]); await bipar(F, [6008]);
    await fechar(E);
    const loteE = (await lotes(E)).filter((x) => x[0] !== loteA3 && Object.keys(sv).indexOf(x[0]) === -1)[0][0];
    await esperar(async () => (await noServidor()).some((x) => x.id === loteE));
    const antesF = (await lotes(F)).map((x) => x[0]), na = () => F.p.evaluate(() => packages.filter((x) => String(x.blingId) === '6008')[0].status);
    assert.strictEqual(await na(), 'pendente', 'na tela da Bia ele ainda está pendente');
    await F.ctx.unroute('**/sync/data*');
    await fechar(F);
    av = await avisos(F);
    assert.ok(await esperar(async () => (await na()) === 'coletado', 4000), 'e a lista dela é buscada na hora: ninguém bipa de novo o que já foi');
    assert.deepStrictEqual([(await lotes(F)).map((x) => x[0]).filter((l) => antesF.indexOf(l) === -1 && l !== loteE).length, (await F.estado()).sessao, await loteDo(F, 6008), /Lote NÃO fechado: 86008 já foi fechado em outro aparelho/.test(av)], [0, [], [loteE], true], 'a Bia fica sabendo — ' + av);

    /* ═══ 5 — retido no 1º, entregue pelo 2º ═══ */
    const tGil = await s.entrar('gil');
    const G = await aparelho('gil', tGil); await G.p.waitForTimeout(2300);
    await bipar(G, [6009, 6010]);
    const H = await aparelho('gil', tGil); await H.p.waitForTimeout(2500);
    assert.deepStrictEqual((await H.estado()).sessao.slice().sort(), ['ETQ-6009', 'ETQ-6010']);
    await G.p.evaluate(() => { problemaPkgs = ['ETQ-6009']; });
    const antesG = (await lotes(G)).map((x) => x[0]);
    await fechar(G);
    const [loteG, qG] = (await lotes(G)).filter((x) => antesG.indexOf(x[0]) === -1)[0];
    assert.strictEqual(qG, 1, 'o 1º entregou um e reteve o outro');
    await esperar(async () => (await noServidor()).some((x) => x.id === loteG));
    /* só os bipes vêm (o pacote segue pendente na tela do 2º): o entregue sai da coleta, o retido fica */
    await H.ctx.route('**/sync/data*', async (rt) => { const x = await rt.fetch(); const j = await x.json(); j.packages = []; await rt.fulfill({ response: x, json: j }); });
    await H.sincronizar();
    assert.deepStrictEqual([(await H.estado()).sessao, await loteDo(H, 6010), await loteDo(H, 6009)], [['ETQ-6009'], [loteG], [null]], 'pelo download');
    const antesH = (await lotes(H)).map((x) => x[0]);
    await fechar(H); await H.p.waitForTimeout(700);
    const [loteH, qH] = (await lotes(H)).filter((x) => antesH.indexOf(x[0]) === -1)[0] || [];
    assert.deepStrictEqual([qH, await loteDo(H, 6009)], [1, [loteH]], 'o 2º fechou com ele — ' + await avisos(H));
    const svF = await noServidor();
    assert.deepStrictEqual([svF.filter((x) => x.tipo === 'lote' && [loteG, loteH].indexOf(x.id) !== -1).map((x) => [x.id, x.qtd]).sort(), svF.filter((x) => x.tipo !== 'lote' && x.etiqueta === 'ETQ-6009').map((x) => x.loteId)], [[[loteG, 1], [loteH, 1]].sort(), [loteH]], 'dois pacotes, duas entregas, cada uma no lote de quem entregou');

    assert.deepStrictEqual(erros, [], 'nenhum erro de script nas telas');
    console.log('ok — o mesmo bipe em dois celulares (Codex A196): um lote só; o segundo fica sabendo antes de fechar, ou tem o total corrigido depois; o pacote sai da coleta pelo download; e o Bling recebe uma vez');
  } finally { await b.close(); await s.parar(); for (const d of [pasta, bling]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* segue */ } } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
