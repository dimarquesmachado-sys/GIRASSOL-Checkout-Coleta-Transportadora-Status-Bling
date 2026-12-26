'use strict';
/* test/navegador/foto-so-com-login.js — 25/12/2026 — as telas com o depósito das fotos FECHADO, no Chromium: o histórico (os bipes de
   um lote, o bipe antigo com o endereço público gravado, a busca), a foto do veículo e a ampliada carregam pelo servidor; nenhum pedido
   vai ao Supabase. E o celular que já estava logado (sem o cookie) não precisa entrar de novo. */
const assert = require('assert'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const T = require('../_servidor.js');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
(async () => {
  const pasta = T.pastaNova(), sup = path.join(pasta, 'supabase-de-mentira.json'); const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const antiga = 'scan_ETQ-VELHA_' + hoje; fs.writeFileSync(sup, JSON.stringify({ modo: 'aceita', fotos: { scan_girassol_N: PNG, [antiga]: PNG, lote_ml_77_0: PNG } }));
  const s = await T.subir(pasta, { env: { SUPABASE_KEY: 'chave-de-teste', SUPABASE_URL: 'https://supabase.teste', EXPEDICAO_TESTE_SUPABASE: sup } }), b = await chromium.launch();
  try {
    const tk = await s.entrar('ana'), ts = Date.now(), bipe = (e, x) => Object.assign({ etiqueta: e, numero: '70001', destinatario: 'Cliente De Teste', mkt: 'ml', date: hoje, time: '10:00', ts, user: 'ana', loteId: 'ml_77' }, x);
    const r = await s.pedir('POST', '/sync/scans', { scans: [bipe('ETQ-NOVA', { photoKey: 'scan_girassol_N' }), bipe('ETQ-VELHA', { photoUrl: 'https://x.supabase.co/storage/v1/object/public/expedicao/' + antiga }), { id: 'ml_77', tipo: 'lote', mkt: 'ml', date: hoje, time: '10:05', ts: ts + 1, qtd: 2, vinculo: 1, user: 'ana', fotosVeiculo: [''] }] }, tk);
    assert.strictEqual(r.st, 200, JSON.stringify(r));
    const ctx = await b.newContext({ viewport: { width: 360, height: 760 } });
    /* o celular que já estava logado antes da mudança: a sessão guardada, sem cookie nenhum */
    await ctx.addInitScript((t) => { localStorage.setItem('expv5_session', JSON.stringify(t)); localStorage.setItem('expv5_user', JSON.stringify('ana')); localStorage.setItem('expv5_login_time', String(Date.now())); }, tk);
    const p = await ctx.newPage(), publicos = [], erros = []; p.on('pageerror', (e) => erros.push(String(e)));
    await p.route(/supabase/, (x) => { publicos.push(x.request().url()); return x.abort(); });
    await p.goto(s.url + '/'); await p.waitForFunction(() => typeof baseConfiavel !== 'undefined' && baseConfiavel === true && scans.length >= 3, null, { timeout: 20000 });
    const boas = (sel, n) => p.waitForFunction(([q, k]) => { const l = [...document.querySelectorAll(q)]; return l.length === k && l.every((i) => i.complete && i.naturalWidth > 0); }, [sel, n], { timeout: 8000 }).catch(async () => { throw new Error('não carregou: ' + sel + ' → ' + JSON.stringify(await p.evaluate((q) => [...document.querySelectorAll(q)].map((i) => [i.getAttribute('src'), i.naturalWidth]), sel))); });
    await p.evaluate((d) => { document.getElementById('appWrap').querySelectorAll('[id^=page]').forEach((x) => { x.style.display = x.id === 'pageHist' ? 'block' : 'none'; }); histFilterDate = d; renderHistContent(); toggleHistLote('lh_ml_77', null); }, hoje);
    await boas('#histContent img[data-sid]', 2); await boas('#histContent img[data-idx]', 1);
    if (process.env.OUT) await p.screenshot({ path: path.join(process.env.OUT, 'expedicao-historico.png') });
    for (const sel of ['#histContent img[data-sid]', '#histContent img[data-idx]']) { await p.evaluate((q) => document.querySelector(q).click(), sel); await boas('.modal-img-wrap img', 1); await p.evaluate(() => closeTopModal()); await p.waitForTimeout(150); }
    /* (Codex #79) saiu do app no mesmo navegador: o endereço da foto já vista não abre mais */
    const abre = (pg) => pg.evaluate(async () => (await fetch('/photos/ver/scan_girassol_N')).status), p2 = await ctx.newPage(); await p2.goto(s.url + '/health');
    assert.strictEqual(await abre(p2), 200, 'logado, abre'); await p.evaluate(() => fetch('/logout', { method: 'POST' })); assert.strictEqual(await abre(p2), 401, 'depois de sair, a foto guardada no navegador não aparece'); await p2.close();
    assert.deepStrictEqual([publicos, erros], [[], []], 'nada vai ao endereço público, e nenhum erro de script');
    console.log('ok — com o depósito fechado, o histórico, a foto do veículo e a ampliada aparecem no celular, sem entrar de novo e sem o endereço público');
  } finally { await b.close(); await s.parar(); fs.rmSync(pasta, { recursive: true, force: true }); }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
