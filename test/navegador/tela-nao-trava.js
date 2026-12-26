'use strict';
/* test/navegador/tela-nao-trava.js — A TELA NÃO TRAVA COM O HISTÓRICO INTEIRO NA MEMÓRIA (26/12/2026).
   O dono, passando o mouse nas datas do Histórico: "é como se tivesse lerdo travando … demora uns 2seg até virar mãozinha". Com o
   histórico inteiro baixado (12.500 pedidos em produção) a data de hoje era formatada com o fuso — uma conta cara — uma vez POR PEDIDO
   a cada redesenho dos cartões, e a busca do Bling redesenha a cada pedido lido: a tela passava 42% do tempo presa (86% num aparelho
   3x mais lento). O app inteiro, num navegador de verdade:
     1. com 12.500 pedidos na memória e a busca do Bling lendo os pedidos um a um, a data com fuso é montada um punhado de vezes — o que
        se conta é a CONTA CARA (e não o relógio, que muda com a máquina);
     2. o redesenho completo (cartões, contador e Histórico) pergunta a data de hoje um punhado de vezes, não uma por pedido;
     3. a data continua certa na virada do dia em São Paulo, com a tela aberta desde a véspera.
   Precisa do Playwright com o Chromium (`npm test` pula este com um aviso quando não há).   uso: node test/navegador/tela-nao-trava.js */
const assert = require('assert'), fs = require('fs'), path = require('path');
const T = require('../_servidor.js');
const { chromium } = require('playwright');
const QTD = 12500, TETO = 300, DIA = 86400000;
const dia = (n) => new Date(Date.now() - n * DIA).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

(async () => {
  const pasta = T.pastaNova(), lojas = ['ml', 'shopee', 'tiktok', 'magalu', 'amazon'];
  const datas = []; for (let n = 0; n < 200; n++) datas.push(dia(20 + n));
  fs.writeFileSync(path.join(pasta, 'shared-packages.json'), JSON.stringify(Array.from({ length: QTD }, (_, i) => ({ id: 2e10 + i, blingId: 2e10 + i, numero: 'N' + i, etiqueta: 'N' + i, nf: 'NF' + i,
    mkt: lojas[i % 5], date: datas[i % 200], status: 'coletado', colT: '11:00', colTs: Date.now() - (20 + i % 200) * DIA, destinatario: 'Cliente De Teste', numeracao: 'RASTRO' + i, servico: 'Teste', urgente: false, obs: '' }))));
  const s = await T.subir(pasta), b = await chromium.launch(), erros = [];
  try {
    const token = await s.entrar('ana'), ctx = await b.newContext({ viewport: { width: 1366, height: 800 } });
    await ctx.route((u) => !/^http:\/\/127\.0\.0\.1/.test(u.href), (r) => r.abort());
    await ctx.addInitScript((tk) => {
      localStorage.setItem('expv5_session', JSON.stringify(tk)); localStorage.setItem('expv5_user', JSON.stringify('ana')); localStorage.setItem('expv5_login_time', String(Date.now()));
      window.__caras = 0;   /* a conta cara: montar o formatador — o `toLocale…` monta um a cada chamada */
      ['toLocaleDateString', 'toLocaleTimeString', 'toLocaleString'].forEach((n) => { const o = Date.prototype[n]; Date.prototype[n] = function () { window.__caras++; return o.apply(this, arguments); }; });
      const F = Intl.DateTimeFormat; Intl.DateTimeFormat = function (a, b) { window.__caras++; return new F(a, b); };
    }, token);
    const p = await ctx.newPage(); p.on('pageerror', (e) => erros.push(String(e)));
    /* o Bling: 40 vendas em Verificado, e o detalhe de cada uma (a fila que a tela lê uma por segundo) */
    let detalhes = 0; const venda = (i) => ({ id: 3e10 + i, numero: 200000 + i, data: dia(0), situacao: { id: 24 }, loja: { id: i % 2 ? 203146903 : 203583169 }, contato: { id: 1, nome: 'Cliente De Teste' }, numeroLoja: 'LOJA' + i });
    await p.route(/\/bling\/pedidos\/vendas/, (r) => {
      const m = /vendas\/(\d+)/.exec(r.request().url()); if (!m) return r.fulfill({ json: { data: Array.from({ length: 40 }, (_, i) => venda(i)) } });
      detalhes++; return r.fulfill({ json: { data: Object.assign(venda(Number(m[1]) - 3e10), { transporte: { volumes: [{ servico: 'Teste', codigoRastreamento: 'RASTRO' + m[1] }] } }) } });
    });
    await p.goto(s.url + '/'); await p.waitForFunction(() => typeof baseConfiavel !== 'undefined' && baseConfiavel === true, null, { timeout: 30000 });
    await p.click('#navHist');
    await p.waitForFunction((n) => packages.length >= n + 40 && document.querySelectorAll('#filterDateRow .filter-chip').length > 5, QTD, { timeout: 60000 });

    const de = detalhes; await p.evaluate(() => { window.__caras = 0; });
    const fim = Date.now() + 60000; while (detalhes < de + 4) { assert.ok(Date.now() < fim, 'a fila do Bling anda (leu ' + (detalhes - de) + ')'); await p.waitForTimeout(200); }
    const naFila = await p.evaluate(() => window.__caras);
    assert.ok(naFila < TETO, '1. a busca do Bling com ' + QTD + ' pedidos na memória montou a data com fuso ' + naFila + ' vezes em 4 pedidos lidos (o teto é ' + TETO + '): é a conta feita por pedido, e a tela trava');

    const r = await p.evaluate(() => {
      const o = todayStr; let n = 0; window.__caras = 0; todayStr = function () { n++; return o(); };
      try { renderMktGrid(); updateBadge(); renderHistorico(); } finally { todayStr = o; }
      return { n, caras: window.__caras, hoje: todayPkgs().length, chips: document.querySelectorAll('#filterDateRow .filter-chip').length };
    });
    assert.ok(r.n < TETO && r.caras < TETO, '2. o redesenho pergunta a data um punhado de vezes, não uma por pedido: ' + JSON.stringify(r));
    assert.ok(r.hoje === 40 && r.chips > 5, 'e a tela continua com o conteúdo: os 40 de hoje e as datas do Histórico ' + JSON.stringify(r));
    /* …e a própria pergunta é barata: a busca do Bling ainda a faz pedido por pedido em outros laços (quem saiu da lista, quem está sem nota) */
    const mil = await p.evaluate(() => { window.__caras = 0; for (let i = 0; i < 1000; i++) todayStr(); return window.__caras; });
    assert.ok(mil < 5, '2. perguntar a data 1.000 vezes montou o formatador ' + mil + ' vezes: tem que ser um só');
    await ctx.close();

    /* 3. a tela aberta desde a véspera: 23h59 e 00h00 em São Paulo (02h59 e 03h00 em UTC) */
    const c2 = await b.newContext(); await c2.route((u) => !/^http:\/\/127\.0\.0\.1/.test(u.href), (x) => x.abort()); const v = await c2.newPage(); v.on('pageerror', (e) => erros.push(String(e)));
    await v.clock.setFixedTime(new Date('2027-01-01T02:59:59Z')); await v.goto(s.url + '/'); await v.waitForFunction(() => typeof todayStr === 'function' && typeof initApp === 'function');
    assert.strictEqual(await v.evaluate(() => todayStr()), '2026-12-31', '3. às 23h59 em São Paulo ainda é a véspera');
    await v.clock.setFixedTime(new Date('2027-01-01T03:00:00Z')); assert.strictEqual(await v.evaluate(() => todayStr()), '2027-01-01', '3. à meia-noite de São Paulo vira o dia, sem recarregar a tela');
    assert.deepStrictEqual(erros, [], 'nenhum erro de script');
    console.log('✓ tela-nao-trava: com ' + QTD + ' pedidos, 4 lidos do Bling custam ' + naFila + ' contas de data (e o redesenho, ' + r.caras + '); a data vira certa à meia-noite');
  } finally { await b.close(); await s.parar(); fs.rmSync(pasta, { recursive: true, force: true }); }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
