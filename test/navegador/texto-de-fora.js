'use strict';
/* test/navegador/texto-de-fora.js — O TEXTO DE FORA NÃO VIRA CÓDIGO (26/12/2026). O nome do cliente, o nº da loja, o rastreio, a nota e a observação vêm de fora
   (quem compra escreve o próprio nome) e entravam direto no HTML: um nome escrito de propósito rodava com o login de quem está na coleta. O app inteiro num navegador
   de verdade, com TODO campo de texto trocado por código, passando pelas telas, janelas e botões: nada roda, e o texto aparece escrito como veio.
   Precisa do Playwright com o Chromium.   uso: node test/navegador/texto-de-fora.js */
const assert = require('assert'), fs = require('fs'), path = require('path');
const T = require('../_servidor.js'); const { chromium } = require('playwright');
const RUIM = "Zé');window.__x=(window.__x||0)+1;('\"><img src=\"x\" onerror=\"window.__x=(window.__x||0)+1\"><b class=\"invasor\">";
const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
(async () => {
  const pasta = T.pastaNova(), s = await T.subir(pasta), b = await chromium.launch(), erros = [];
  try {
    const token = await s.entrar('ana'), ctx = await b.newContext({ viewport: { width: 1366, height: 800 } });
    await ctx.route((u) => !/^(http:\/\/127\.0\.0\.1|data:)/.test(u.href), (r) => r.abort());
    await ctx.addInitScript((tk) => { localStorage.setItem('expv5_session', JSON.stringify(tk)); localStorage.setItem('expv5_user', JSON.stringify('ana')); localStorage.setItem('expv5_login_time', String(Date.now())); }, token);
    const p = await ctx.newPage(); p.on('pageerror', (e) => erros.push(String(e)));
    await p.route(/\/bling\//, (r) => r.fulfill({ json: { data: [] } })); await p.route(/\/photos\//, (r) => r.fulfill({ json: { photo: RUIM_FOTO() } }));
    await p.goto(s.url + '/'); await p.waitForFunction(() => typeof renderHistorico === 'function' && typeof packages !== 'undefined');
    await p.waitForTimeout(1500);
    const limpo = async (onde) => { await p.waitForTimeout(150); const v = await p.evaluate(() => ({ rodou: window.__x || 0, dentro: document.querySelectorAll('.invasor').length })); assert.deepStrictEqual(v, { rodou: 0, dentro: 0 }, onde + ': o texto de fora virou código'); };
    const passos = await p.evaluate(({ RUIM, hoje }) => {
      const R = RUIM, pk = (i, o) => Object.assign({ id: i, blingId: i, numero: R + i, etiqueta: R + i, nf: R, numLoja: R, numeracao: R, servico: R, obs: R, destinatario: R, mkt: 'ml', date: hoje, status: 'pendente', colT: R, urgente: false }, o);
      window.__pk = [pk(1), pk(2, { status: 'coletado' }), pk(3, { status: 'problema' }), pk(4, { mkt: 'magalu', numeracao: '' }), pk(5, { urgente: true }), pk(6, { mkt: R, status: 'coletado' }), pk(7, { mkt: R })];
      const lote = { tipo: 'lote', id: 'lote_' + R, mkt: 'ml', date: hoje, time: R, qtd: 1, problemas: 0, obs: R, ts: Date.now(), user: R, fotos: [R], fotosCount: 1, nFotos: 1 };
      window.__sc = [lote, { etiqueta: R + 2, numero: R, destinatario: R, mkt: 'ml', date: hoje, time: R, ts: Date.now(), loteId: lote.id, photo: R, user: R, fotosVolumes: [R] }, { etiqueta: R + 6, numero: R, destinatario: R, mkt: R, date: hoje, time: R, ts: Date.now() - 5, user: R, photo: R },
        { etiqueta: 'fora' + R, numero: R, destinatario: R, mkt: R, date: R, time: R, ts: Date.now() - 9, user: R }];
      window.__poe = () => { packages = window.__pk.map((x) => Object.assign({}, x)); scans = window.__sc.map((x) => Object.assign({}, x)); invalidarIndicePkgs(); };
      const PASSOS = {
        cartoes: () => renderMktGrid(), coleta: () => { selectMkt('ml'); renderPkgList(); renderProgress(); }, flex: () => { selectMkt('flex'); renderPkgList(); }, desconhecido: () => { selectMkt(R); renderPkgList(); },
        problemas: () => { selectMkt('ml'); problemaPkgs = [R + 1, R + 3]; renderProblemaSelect(); renderProblemaList(); }, encerrar: () => { selectMkt('ml'); showEncerrar(); }, confirmar: () => { selectMkt('ml'); showConfirm(); },
        dia: () => { showPage('dia'); renderDia(); }, historico: () => { showPage('historico'); renderHistorico(); renderHistContent(); }, busca: () => { document.getElementById('histSearch').value = 'zé'; renderHistContent(); document.getElementById('histSearch').value = ''; },
        achado: () => mostrarResultadoBusca(packages[0], null, R), achadoBipado: () => mostrarResultadoBusca(packages[1], scans[1], R), doBling: () => mostrarResultadoBling({ id: R, numero: R, contato: { nome: R }, situacao: { id: 9, valor: R }, loja: { id: 1 }, data: R }),
        magalu: () => showMagaluPicker([packages[3]], R, null), foto: () => _showScanPhotoModal(R, scans[1]), fotoLote: () => _showLotePhotoModal(R), veiculo: () => { fotosVeiculo = [R]; renderFotosVeiculo(); atualizarCameraUI(); }, destaque: () => { const d = document.createElement('div'); d.innerHTML = highlight(R, 'zé') + highlight(R, 'img') + highlight(R, ''); document.body.appendChild(d); },
        cancelado: () => avisoCancelado(packages[0]), calendario: () => { showPage('dia'); toggleCalDia(); }, aviso: () => toast(R, 'err'),
      };
      window.__PASSOS = PASSOS; return Object.keys(PASSOS);
    }, { RUIM, hoje });
    const falhas = [];
    for (const n of passos) {
      const e = await p.evaluate((k) => { window.__poe(); try { window.__PASSOS[k](); return null; } catch (x) { return String(x && x.stack || x).split('\n').slice(0, 2).join(' '); } }, n);
      if (e) falhas.push(n + ': ' + e); await limpo(n);
      /* os botões com o valor de fora dentro do onclick: tocar neles também não roda nada */
      await p.evaluate(() => { for (const x of [...document.querySelectorAll('[onclick]')]) { const c = x.getAttribute('onclick'); if (/Z(é|\\u00e9)/.test(c)) { try { new Function(c); } catch (y) { window.__quebrado = c.slice(0, 120); } if (!/Zé'\)/.test(c)) continue; window.__x = 99; } } });
      await limpo(n + ' (botões)');
    }
    assert.deepStrictEqual(falhas, [], 'as telas abriram'); assert.strictEqual(await p.evaluate(() => window.__quebrado || ''), '', 'o botão continua sendo um comando inteiro');
    const v = await p.evaluate((R) => { window.__poe(); showMagaluPicker([packages[3]], R, null); let g = null; const o = selectMagaluPkg; selectMagaluPkg = (a, b) => { g = [a, b]; }; document.querySelector('[onclick^="selectMagaluPkg"]').click(); selectMagaluPkg = o; return [g, document.body.innerText.includes(R)]; }, RUIM);
    assert.deepStrictEqual(v, [[RUIM + 4, RUIM], true], 'o botão recebe o valor certo e o texto aparece escrito como veio'); await limpo('fim');
    console.log('✓ texto-de-fora: ' + passos.length + ' telas e janelas com código no lugar do nome, do nº e da observação — nada roda');
  } finally { await b.close(); await s.parar(); fs.rmSync(pasta, { recursive: true, force: true }); }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
function RUIM_FOTO() { return RUIM; }
