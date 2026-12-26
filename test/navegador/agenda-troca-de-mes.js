'use strict';
/* test/navegador/agenda-troca-de-mes.js — A AGENDA FICA ABERTA AO TROCAR DE MÊS (26/12/2026).
   O dono, procurando no Histórico um pacote de novembro: "abro a janela de período, mostra dezembro, aí clico na setinha pra esquerda
   pra ir pra Novembro, a agendinha fecha". A setinha redesenha a agenda, o botão tocado sai da página, e o "clicou fora, fecha" via um
   alvo que não estava mais dentro dela. O app inteiro, num navegador de verdade (o clique tem que passar pelo caminho todo), nas DUAS
   agendas (Histórico e Dia):
     1. a setinha troca o mês e a agenda continua aberta — ida, volta e várias seguidas, virando o ano;
     2. escolher o dia fecha a agenda e filtra aquele dia; tocar fora e tocar no botão continuam fechando;
     3. janeiro abre: o mês 0 era lido como "sem mês escolhido" e a agenda pulava pro mês do dia marcado.
   Precisa do Playwright com o Chromium (`npm test` pula este com um aviso quando não há).
   uso: node test/navegador/agenda-troca-de-mes.js [pasta pra gravar os prints] */
const path = require('path'), fs = require('fs'), assert = require('assert');
const OUT = process.argv[2] || null;
const T = require('../_servidor.js');
const { chromium } = require('playwright');
if (OUT) fs.mkdirSync(OUT, { recursive: true });

const AGENDAS = [
  { nome: 'Histórico', aba: '#navHist', botao: '#pageHist .cal-btn', agenda: '#calHist', dia: () => histFilterDate, marcar: (d) => { histFilterDate = d; } },
  { nome: 'Dia', aba: '#navDia', botao: '#diaDateLabel', agenda: '#calDia', dia: () => getDiaDate(), marcar: (d) => { diaSelectedDate = d; } }
];

const AGORA = Date.parse('2027-02-10T15:00:00Z');   /* fevereiro: a volta passa por janeiro (o mês 0) e vira o ano */

(async () => {
  const s = await T.subir(T.pastaNova()), b = await chromium.launch(), erros = [];
  try {
    const token = await s.entrar('ana');
    for (const largura of [390, 1366]) for (const A of AGENDAS) {
      const quem = A.nome + ' ' + largura + ' px: ';
      const ctx = await b.newContext({ viewport: { width: largura, height: 800 } });
      await ctx.route((u) => !/^http:\/\/127\.0\.0\.1/.test(u.href), (r) => r.abort());
      await ctx.addInitScript(([tk, agora]) => { localStorage.setItem('expv5_session', JSON.stringify(tk)); localStorage.setItem('expv5_user', JSON.stringify('ana')); localStorage.setItem('expv5_login_time', JSON.stringify(agora)); }, [token, AGORA]);
      const p = await ctx.newPage();
      p.on('pageerror', (e) => erros.push(quem + e));
      await p.clock.setFixedTime(new Date(AGORA));
      await p.goto(s.url + '/'); await p.waitForFunction(() => typeof baseConfiavel !== 'undefined' && baseConfiavel === true, null, { timeout: 20000 });
      await p.click(A.aba);
      const aberta = () => p.isVisible(A.agenda), titulo = () => p.textContent(A.agenda + ' .cal-title');
      const seta = (dir) => p.click(A.agenda + ' .cal-nav[data-dir="' + dir + '"]');

      await p.click(A.botao);
      assert.deepStrictEqual([await aberta(), await titulo()], [true, 'Fevereiro 2027'], quem + 'abre no mês do dia marcado');
      for (const mes of ['Janeiro 2027', 'Dezembro 2026', 'Novembro 2026']) {
        await seta(-1);
        assert.strictEqual(await aberta(), true, quem + 'a setinha não fecha a agenda (indo pra ' + mes + ')');
        assert.strictEqual(await titulo(), mes, quem + 'e troca o mês');
      }
      if (OUT && A.nome === 'Histórico') await p.screenshot({ path: path.join(OUT, 'agenda-novembro-' + largura + '.png') });
      for (const mes of ['Dezembro 2026', 'Janeiro 2027', 'Fevereiro 2027']) { await seta(1); assert.deepStrictEqual([await aberta(), await titulo()], [true, mes], quem + 'a volta também'); }
      await seta(-1); await seta(-1); await seta(-1);
      await p.click(A.agenda + ' .cal-day[data-date="2026-11-23"]');
      assert.deepStrictEqual([await aberta(), await p.evaluate(A.dia)], [false, '2026-11-23'], quem + 'escolher o dia fecha a agenda e filtra o dia');

      await p.click(A.botao);
      assert.deepStrictEqual([await aberta(), await titulo()], [true, 'Novembro 2026'], quem + 'reabre no mês do dia escolhido');
      await p.mouse.click(5, 300);
      assert.strictEqual(await aberta(), false, quem + 'tocar fora continua fechando');
      await p.click(A.botao); await seta(-1); await p.mouse.click(5, 300);
      assert.strictEqual(await aberta(), false, quem + 'e fecha também depois de trocar de mês');
      await p.click(A.botao); await p.click(A.botao);
      assert.strictEqual(await aberta(), false, quem + 'tocar no botão com ela aberta fecha');

      await p.evaluate(A.marcar, '2027-01-15'); await p.click(A.botao);
      assert.strictEqual(await titulo(), 'Janeiro 2027', quem + 'o dia marcado em janeiro abre janeiro');
      await ctx.close();
    }
    assert.deepStrictEqual(erros, [], 'nenhum erro de JavaScript na tela');
    console.log('✓ agenda-troca-de-mes: a setinha troca o mês sem fechar, no Histórico e no Dia');
  } finally { await b.close(); await s.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
