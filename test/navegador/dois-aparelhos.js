'use strict';
/* test/navegador/dois-aparelhos.js — A RETIRADA DE UM BIPE COM DOIS APARELHOS DE VERDADE (13/12 — revisao do Codex de 13/12,
   item 2.2). Dois navegadores Chromium (cada um com o armazenamento dele) contra o server.js de verdade (test/_servidor.js),
   rodando o app inteiro — os 12 arquivos do public/, sem duble no front. O criterio do parecer: "Dois aparelhos, um offline.
   Um retira o pacote. O outro volta, sincroniza e reinicia. A retirada permanece."
     1. dois usuarios: a Ana bipa, a Bia recebe a copia e fica sem rede; a Ana cancela; a Bia volta, manda a copia velha,
        sincroniza e reinicia — o bipe nao volta (no servidor, no /info/expedido e na Bia);
     2. nova bipagem legitima do mesmo pacote, logo depois (o mesmo minuto): vale;
     3. o MESMO usuario em dois celulares: o 2o esta com a coleta restaurada e sem rede; o 1o tira o pacote — o lote em
        andamento do 2o perde o pacote (com o aviso), e a coleta restaurada depois de reiniciar vem sem ele;
     4. "Tirei do carro" (o cancelado no Bling): a mesma retirada duravel;
     5. a limpeza automatica (fechar o card) continua como era: nao vira retirada duravel;
     6. a retirada que chega DURANTE a restauracao da coleta (o app reaplica a lista 1,5 s depois de restaurar) nao volta pro
        lote — com o relogio do navegador parado, pra cair exatamente nesse meio;
     7. (Codex #40) retirou e BIPOU DE NOVO NO MESMO MINUTO com o outro celular do mesmo usuario sem rede: quando ele volta, o
        download traz o bipe novo e a retirada do antigo juntos — fica o bipe novo, e o pacote continua no lote em andamento;
     8. (14/12, revisao do Codex de 14/12) o LOTE FECHADO SOBRE A COPIA VELHA: o 2o celular, sem saber da retirada (o download
        falha), fecha o lote — o servidor diz que o pacote foi tirado e o lote NAO fecha; fechado de novo, vai sem ele. E quando
        nem a conferencia responde (fecha sem ela), o servidor recusa o bipe com lote e o despacho, e o celular devolve o pacote
        pra pendente. Em nenhum dos dois o pedido aparece como expedido. (18/12, A347: com os dados só dele — a Eva);
     9. (18/12, auditoria do Codex A347) a restauracao com pendencia antiga, a parte: o celular novo retoma o pacote que ficou
        no lote em andamento, o app diz o que retomou, e o fechamento o leva;
    10. (19/12, auditoria do Codex A203) a limpeza de sempre (fechar o card) nao apaga o bipe novo do mesmo minuto: a remocao e
        da identidade do bipe, sai da lista quando o servidor confirma, e o bipe novo entra pelo download;
    11. (19/12, Codex #56) a migracao: o celular que fechou a coleta SEM REDE na tela antiga (a remocao so na lista por chave) e
        abre a tela nova — o bipe removido nao volta pelo download, a remocao chega ao servidor, a lista antiga esvazia quando ele
        confirma, e dali em diante o bipe novo do mesmo minuto entra.
    12. (19/12, auditoria do Codex A197) A RETIRADA VAI NA HORA: o X no 1o celular chega ao servidor sem esperar o envio de 30 s —
        o 2o celular da mesma pessoa, que nem sincronizou, tenta fechar o lote e o servidor ja diz que o pacote saiu; a tela do 1o
        diz "em envio" (sem rede), "retirada confirmada" (quando a rede volta, sozinha) e, quando o 2o fechou o lote ANTES de a
        retirada chegar, "ja fechado" — com o aviso (que nao afirma entrega: so "em lote fechado"), o registro do lote de volta e o
        pacote como o servidor tem; e o app reaberto manda
        a retirada que tinha ficado guardada.
   Precisa do Playwright com o Chromium (nao e dependencia do app: `npm test` pula este com um aviso quando nao ha).
   uso: node test/navegador/dois-aparelhos.js [pasta pra gravar os prints] */
const path = require('path'), fs = require('fs');
const OUT = process.argv[2] || null;
const T = require('../_servidor.js');
const { chromium } = require('playwright');
const assert = require('assert');
if (OUT) fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const pasta = T.pastaNova();
  const s = await T.subir(pasta);
  const b = await chromium.launch();
  const erros = [];
  try {
    const tAna = await s.entrar('ana'), tBia = await s.entrar('bia');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const pac = (id, numero, etiqueta, nome) => ({ blingId: id, numero, etiqueta, mkt: 'ml', status: 'pendente', date: hoje, destinatario: nome, nf: String(40000 + id) });
    await s.pedir('POST', '/sync/packages', { packages: [pac(5001, '70001', 'ETQ-1', 'Maria Souza'), pac(5002, '70002', 'ETQ-2', 'João Lima'), pac(5003, '70003', 'ETQ-3', 'Ana Paula')], confirmado: true, idsBling: [5001, 5002, 5003] }, tAna);
    const expedido = async (pid) => (await s.pedir('GET', '/info/expedido?ids=' + pid + '&k=' + T.ADMIN_KEY)).j.pedidos[String(pid)].bipado;
    const noServidor = async () => (await s.pedir('GET', '/sync/data', undefined, tAna)).j.scans.filter((x) => x.tipo !== 'lote').map((x) => x.etiqueta + '/' + x.user).sort();

    async function aparelho(usuario, token, largura, guardado, antesDeAbrir) {
      const ctx = await b.newContext({ viewport: { width: largura || 390, height: 800 }, deviceScaleFactor: 2 });
      await ctx.route((u) => !/^http:\/\/127\.0\.0\.1/.test(u.href), (r) => r.abort());   /* (nada de fora: a lib do leitor cai no arquivo local) */
      await ctx.addInitScript(([tk, us, guardado]) => { if (!localStorage.getItem('expv5_session')) { localStorage.setItem('expv5_session', JSON.stringify(tk)); localStorage.setItem('expv5_user', JSON.stringify(us)); localStorage.setItem('expv5_login_time', JSON.stringify(Date.now())); for (const k of Object.keys(guardado || {})) localStorage.setItem(k, JSON.stringify(guardado[k])); } }, [token, usuario, guardado || null]);   /* (`guardado`: o que o aparelho já tinha no localStorage — o cenário 11) */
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

    /* ═══ 1 — dois usuários: a Ana bipa, a Bia recebe a cópia e fica sem rede; a Ana cancela; a Bia volta ═══ */
    const A = await aparelho('ana', tAna), B = await aparelho('bia', tBia);
    console.log('versão na tela:', (await A.estado()).versao);
    await A.card('ml'); await A.p.waitForTimeout(300);
    await A.bipar('ETQ-1'); await A.p.waitForTimeout(300); await A.bipar('ETQ-2'); await A.p.waitForTimeout(300);
    await A.sincronizar();
    assert.deepStrictEqual([await noServidor(), await expedido(5001), (await A.estado()).sessao], [['ETQ-1/ana', 'ETQ-2/ana'], true, ['ETQ-1', 'ETQ-2']], 'a Ana bipou dois');
    await B.sincronizar();
    assert.deepStrictEqual((await B.estado()).scans.sort(), ['ETQ-1/ana', 'ETQ-2/ana'], 'a Bia tem a cópia dos bipes');
    await B.ctx.setOffline(true);
    if (OUT) await A.p.screenshot({ path: path.join(OUT, '1-ana-bipou.png') });
    /* (19/12, A197: o envio da retirada agora sai NA HORA — a lista é olhada no mesmo instante do toque, antes de o recibo chegar) */
    assert.deepStrictEqual(await A.p.evaluate(() => { cancelarScan('ETQ-1'); return retiradasScan.length; }), 1, 'a retirada ficou na lista do que falta o servidor confirmar');   /* (a pergunta "Cancelar bipagem?" é aceita) */
    await A.sincronizar();
    assert.deepStrictEqual([await noServidor(), await expedido(5001), (await A.estado()).retiradas, (await A.estado()).sessao], [['ETQ-2/ana'], false, [], ['ETQ-2']], 'a Ana cancelou: saiu do servidor, não está mais bipado, e o servidor confirmou a retirada');
    await B.ctx.setOffline(false);
    await B.p.evaluate(() => new Promise((ok) => { syncToServer(); setTimeout(ok, 600); }));   /* (a Bia MANDA a cópia velha) */
    assert.deepStrictEqual([await noServidor(), await expedido(5001)], [['ETQ-2/ana'], false], 'a cópia velha da Bia NÃO trouxe o bipe de volta');
    await B.sincronizar();
    assert.deepStrictEqual((await B.estado()).scans, ['ETQ-2/ana'], 'e a Bia largou a cópia dela');
    await B.abrir();   /* (reinicia) */
    await B.sincronizar();
    assert.deepStrictEqual([(await B.estado()).scans, await noServidor(), await expedido(5001)], [['ETQ-2/ana'], ['ETQ-2/ana'], false], 'reiniciou: a retirada permanece');

    /* ═══ 2 — nova bipagem legítima do mesmo pacote: entra ═══ */
    await A.p.evaluate(() => { lastCode = ''; });
    await A.bipar('ETQ-1'); await A.p.waitForTimeout(300); await A.sincronizar();
    assert.deepStrictEqual([await noServidor(), await expedido(5001), (await A.estado()).sessao], [['ETQ-1/ana', 'ETQ-2/ana'], true, ['ETQ-2', 'ETQ-1']], 'bipou de novo: é outro bipe, vale');

    /* ═══ 3 — o MESMO usuário em dois celulares: o 2º está com o lote restaurado e sem rede; o 1º tira o pacote ═══ */
    const C = await aparelho('ana', tAna);
    await C.p.waitForTimeout(2500);   /* (a restauração da coleta: 300 ms + o reaplicar de 1,5 s) */
    assert.deepStrictEqual([(await C.estado()).sessao.slice().sort(), (await C.estado()).mkt], [['ETQ-1', 'ETQ-2'], 'ml'], 'o 2º celular da Ana restaurou a coleta dela');
    await C.ctx.setOffline(true);
    await A.p.evaluate(() => cancelarScan('ETQ-2'));
    await A.sincronizar();
    assert.deepStrictEqual([await noServidor(), await expedido(5002)], [['ETQ-1/ana'], false]);
    await C.ctx.setOffline(false);
    await C.p.evaluate(() => new Promise((ok) => { syncToServer(); setTimeout(ok, 600); }));
    assert.deepStrictEqual([await noServidor(), await expedido(5002)], [['ETQ-1/ana'], false], 'o 2º celular mandou a cópia: não voltou');
    await C.sincronizar();
    const eC = await C.estado();
    assert.deepStrictEqual([eC.scans, eC.sessao], [['ETQ-1/ana'], ['ETQ-1']], 'e o pacote saiu do lote em andamento do 2º celular');
    const aviso = await C.p.evaluate(() => { const t = document.getElementById('toast') || document.querySelector('.toast'); return t ? t.textContent : null; });
    console.log('aviso no 2º celular:', aviso);
    if (OUT) { await C.p.waitForTimeout(350); await C.p.screenshot({ path: path.join(OUT, '2-segundo-celular-avisado.png') }); }   /* (o aviso termina de aparecer) */
    await C.abrir(); await C.p.waitForTimeout(2500);
    assert.deepStrictEqual([(await C.estado()).sessao, await expedido(5002)], [['ETQ-1'], false], 'reiniciou: a coleta restaurada vem SEM o pacote retirado');

    /* ═══ 4 — "Tirei do carro" (o pacote cancelado no Bling): a mesma retirada durável ═══ */
    await A.p.evaluate(() => { canceladosIds['5001'] = 1; });   /* (o servidor de teste não fala com o Bling: o cancelado é posto à mão) */
    await C.ctx.setOffline(true);
    await A.p.evaluate(() => tirarCanceladosDoLote());
    await A.sincronizar();
    assert.deepStrictEqual([await noServidor(), await expedido(5001)], [[], false], 'tirou o cancelado do lote');
    await C.ctx.setOffline(false);
    await C.p.evaluate(() => new Promise((ok) => { syncToServer(); setTimeout(ok, 600); }));
    assert.deepStrictEqual([await noServidor(), await expedido(5001)], [[], false], 'a cópia velha do outro celular não trouxe o cancelado de volta');
    await C.sincronizar();
    assert.deepStrictEqual([(await C.estado()).scans, (await C.estado()).sessao], [[], []], 'e ele saiu do outro celular também');

    /* ═══ 5 — a limpeza AUTOMÁTICA (fechar o card) continua como era: não vira retirada durável ═══ */
    await A.p.evaluate(() => { lastCode = ''; canceladosIds = {}; });
    await A.card('ml'); await A.p.waitForTimeout(300);
    await A.bipar('ETQ-3'); await A.p.waitForTimeout(300); await A.sincronizar();
    assert.deepStrictEqual([(await A.estado()).sessao, await noServidor()], [['ETQ-3'], ['ETQ-3/ana']], 'bipou o ETQ-3');
    const antes = (await s.pedir('GET', '/sync/data?full=1', undefined, tAna)).j.retirados.length;
    await A.p.evaluate(() => closeColeta());
    assert.deepStrictEqual([(await A.estado()).scans, (await A.estado()).retiradas], [[], []], 'fechou o card: os bipes dele saíram daqui, sem virar retirada');
    await A.sincronizar();
    assert.deepStrictEqual([await noServidor(), (await s.pedir('GET', '/sync/data?full=1', undefined, tAna)).j.retirados.length], [[], antes], 'saíram do servidor (a limpeza de sempre) e nenhuma retirada foi guardada');
    /* ═══ 6 — a retirada que chega DURANTE a restauração da coleta: o "reaplicar" de 1,5 s não traz o pacote de volta ═══ */
    await A.card('ml'); await A.p.waitForTimeout(300);
    await A.p.evaluate(() => { lastCode = ''; });
    await A.bipar('ETQ-3'); await A.p.waitForTimeout(300); await A.sincronizar();
    const D = await aparelho('ana', tAna);   /* (outro celular da Ana, com a cópia do bipe) */
    await D.p.waitForTimeout(2500);
    assert.deepStrictEqual((await D.estado()).sessao, ['ETQ-3'], 'o outro celular restaurou a coleta com o pacote');
    await A.p.evaluate(() => cancelarScan('ETQ-3')); await A.sincronizar();
    assert.strictEqual(await expedido(5003), false);
    /* o D reinicia com o relógio parado e o 1º download falhando (a rede oscilou): a coleta é restaurada da cópia velha */
    const t0 = Date.now();
    await D.p.clock.install({ time: new Date(t0) }); await D.p.clock.pauseAt(new Date(t0 + 1000));
    let semDownload = true;
    await D.ctx.route('**/sync/data*', (r) => (semDownload ? r.abort() : r.continue()));
    await D.p.goto(s.url + '/');
    await new Promise((r) => setTimeout(r, 1500));   /* (o /me, o initApp e o download que falha — sem relógio) */
    await D.p.clock.runFor(350);                      /* (a restauração, 300 ms depois) */
    assert.deepStrictEqual((await D.estado()).sessao, ['ETQ-3'], 'restaurou com a cópia velha (ainda não soube da retirada)');
    semDownload = false;
    await D.p.evaluate(() => new Promise((ok) => loadFromServer(() => ok())));   /* (a retirada chegou, antes do reaplicar) */
    assert.deepStrictEqual((await D.estado()).sessao, [], 'a retirada tirou o pacote do lote');
    await D.p.clock.runFor(1600);                     /* (o reaplicar de 1,5 s) */
    assert.deepStrictEqual([(await D.estado()).sessao, (await D.estado()).scans], [[], []], 'o reaplicar não trouxe o pacote de volta');

    /* ═══ 7 — (Codex #40) retirou e BIPOU DE NOVO NO MESMO MINUTO, com o outro celular do mesmo usuário sem rede. Quando ele volta, o
       download traz o bipe novo E a retirada do antigo juntos — e os dois têm a MESMA chave (ela só vai até o minuto). Antes: o
       bipe novo era jogado fora ("já tenho" a chave), a retirada tirava o antigo — o celular ficava sem bipe nenhum e o pacote,
       fora do lote em andamento ═══ */
    const T1 = Math.floor(Date.now() / 60000) * 60000 + 5000;   /* (o relógio da Ana FIXO: os dois bipes caem no mesmo minuto; os temporizadores seguem) */
    await A.p.clock.setFixedTime(new Date(T1));
    await A.card('ml'); await A.p.waitForTimeout(300);
    await A.p.evaluate(() => { lastCode = ''; });
    await A.bipar('ETQ-2'); await A.p.waitForTimeout(300); await A.sincronizar();
    await C.sincronizar(); await C.abrir(); await C.p.waitForTimeout(2500);   /* (o 2º celular pega a cópia e restaura a coleta) */
    assert.deepStrictEqual((await C.estado()).sessao, ['ETQ-2'], 'o 2º celular está com o pacote no lote em andamento');
    await C.ctx.setOffline(true);
    await A.p.evaluate(() => cancelarScan('ETQ-2'));
    await A.p.clock.setFixedTime(new Date(T1 + 20000));
    await A.p.evaluate(() => { lastCode = ''; });
    await A.bipar('ETQ-2'); await A.p.waitForTimeout(300); await A.sincronizar();
    const doPacote = (ap) => ap.p.evaluate(() => scans.filter((x) => x.tipo !== 'lote' && x.etiqueta === 'ETQ-2').map((x) => x.ts));
    assert.deepStrictEqual([await doPacote(A), await noServidor(), await expedido(5002)], [[T1 + 20000], ['ETQ-2/ana'], true], 'a Ana retirou e bipou de novo, 20 s depois: o servidor está com o bipe novo');
    assert.deepStrictEqual(await doPacote(C), [T1], 'o 2º celular, sem rede, ainda está com o bipe antigo');
    await C.ctx.setOffline(false);
    await C.sincronizar();
    assert.deepStrictEqual([await doPacote(C), (await C.estado()).sessao, await noServidor(), await expedido(5002)], [[T1 + 20000], ['ETQ-2'], ['ETQ-2/ana'], true],
      'o 2º celular ficou com o bipe NOVO (o antigo saiu) e o pacote continua no lote em andamento dele');
    await C.abrir(); await C.p.waitForTimeout(2500);
    assert.deepStrictEqual([await doPacote(C), (await C.estado()).sessao], [[T1 + 20000], ['ETQ-2']], 'e reiniciando, também');
    /* ═══ 8 — (14/12, revisão do Codex de 14/12) O LOTE FECHADO SOBRE A CÓPIA VELHA. Dois celulares da MESMA pessoa: o E bipa três; o F
       restaura a coleta com os três; o E tira o 5011; o F volta com o download falhando e fecha o lote.
       (18/12, auditoria do Codex A347) A pessoa aqui é a EVA, que não tem nada em andamento: o cenário 7 termina com o pacote 5002
       no lote da Ana (de propósito), e um celular novo da Ana o restaurava — o fechamento levava o 5002 junto com o 5012 e o 5013,
       e o teste comparava só as etiquetas novas. Agora o cenário tem os dados dele, e compara a coleta INTEIRA antes de fechar.
       A restauração com pendência antiga é o cenário 9, à parte ═══ */
    const tEva = await s.entrar('eva');
    await s.pedir('POST', '/sync/packages', { packages: [pac(5011, '70011', 'ETQ-11', 'Rui Alves'), pac(5012, '70012', 'ETQ-12', 'Lia Rocha'), pac(5013, '70013', 'ETQ-13', 'Davi Neri')], confirmado: true, idsBling: [5011, 5012, 5013] }, tAna);
    const info = async (pid) => (await s.pedir('GET', '/info/expedido?ids=' + pid + '&k=' + T.ADMIN_KEY)).j.pedidos[String(pid)];
    const E = await aparelho('eva', tEva);
    await E.p.waitForTimeout(2500);   /* (o tempo da restauração — 300 ms + o reaplicar de 1,5 s — antes de mexer) */
    assert.deepStrictEqual([(await E.estado()).sessao, (await E.estado()).mkt || ''], [[], ''], 'a Eva começa sem coleta nenhuma em andamento (nada herdado dos cenários de antes)');
    await E.p.evaluate(() => { lastCode = ''; });
    await E.card('ml'); await E.p.waitForTimeout(300);
    for (const c of ['ETQ-11', 'ETQ-12', 'ETQ-13']) { await E.p.evaluate(() => { lastCode = ''; }); await E.bipar(c); await E.p.waitForTimeout(300); }
    await E.sincronizar();
    const F = await aparelho('eva', tEva);
    await F.p.waitForTimeout(2500);
    assert.deepStrictEqual((await F.estado()).sessao.slice().sort(), ['ETQ-11', 'ETQ-12', 'ETQ-13'], 'o F restaurou a coleta com os três — e só eles (a coleta inteira)');
    await F.ctx.setOffline(true);
    await E.p.evaluate(() => cancelarScan('ETQ-11')); await E.sincronizar();
    assert.strictEqual((await info(5011)).bipado, false, 'o E tirou o 5011');
    await F.ctx.setOffline(false);
    await F.ctx.route('**/sync/data*', (r) => r.abort());   /* (o download falha: o F não fica sabendo da retirada) */
    const despachos = [];
    F.p.on('request', (rq) => { if (/\/despachar$/.test(rq.url())) despachos.push(JSON.parse(rq.postData() || '{}')); });
    const fechar = () => F.p.evaluate(() => { encerrandoParcial = true; fotosVeiculo = ['f1', 'f2', 'f3']; finalizeColeta(); });
    const lotesF = () => F.p.evaluate(() => scans.filter((x) => x.tipo === 'lote').length);
    const nLotes = await lotesF();
    await fechar(); await F.p.waitForTimeout(800);
    const avisoF = await F.p.evaluate(() => Array.from(document.querySelectorAll('#toasts .toast')).map((t) => t.textContent).join(' | '));
    assert.deepStrictEqual([await lotesF(), despachos.length, (await F.estado()).sessao.slice().sort(), /Lote NÃO fechado/.test(avisoF)], [nLotes, 0, ['ETQ-12', 'ETQ-13'], true],
      'o lote NÃO fechou sobre o pacote tirado: ele saiu do lote do F, com o aviso — ' + avisoF);
    if (OUT) await F.p.screenshot({ path: path.join(OUT, '8-lote-nao-fechou.png') });
    await fechar(); await F.p.waitForTimeout(1200);
    assert.deepStrictEqual([await lotesF(), despachos.map((d) => d.blingIds.map(String).sort())], [nLotes + 1, [['5012', '5013']]], 'fechado de novo: foi sem o 5011');
    assert.deepStrictEqual([(await info(5011)).coletado, (await info(5011)).bipado], [false, false], 'o 5011 não aparece como expedido');
    /* 8b — nem a conferência responde: o F fecha sobre a cópia velha; o servidor recusa o bipe com lote e o despacho, e o F devolve o pacote */
    await s.pedir('POST', '/sync/packages', { packages: [pac(5014, '70014', 'ETQ-14', 'Bia Melo')], confirmado: true, idsBling: [5014] }, tAna);
    await E.sincronizar(); await E.card('ml'); await E.p.waitForTimeout(300);
    await E.p.evaluate(() => { lastCode = ''; }); await E.bipar('ETQ-14'); await E.p.waitForTimeout(300); await E.sincronizar();
    await F.ctx.unroute('**/sync/data*'); await F.sincronizar(); await F.card('ml'); await F.p.waitForTimeout(300);
    await F.p.evaluate(() => { if (colSession.indexOf('ETQ-14') === -1) { colSession.push('ETQ-14'); salvarSessaoColeta(); } });   /* (o F com o 14 no lote, como na restauração) */
    await F.ctx.setOffline(true);
    await E.p.evaluate(() => cancelarScan('ETQ-14')); await E.sincronizar();
    await F.ctx.setOffline(false);
    await F.ctx.route('**/sync/data*', (r) => r.abort());
    await F.ctx.route('**/lote/validar', (r) => r.abort());   /* (a conferência não responde: fecha sem ela) */
    /* (e o despacho também não chega — nem o plano B: quem avisa o F é a RESPOSTA DO /sync/scans, com o bipe com lote que ele barrou;
       a recusa do /despachar e do plano B estão em test/despacho-no-aparelho.test.js) */
    await F.ctx.route('**/despachar', (r) => r.abort()); await F.ctx.route('**/bling/**', (r) => r.abort());
    despachos.length = 0;
    await fechar(); await F.p.waitForTimeout(1500);
    await F.p.evaluate(() => new Promise((ok) => { syncToServer(); setTimeout(ok, 900); }));
    const p14 = await F.p.evaluate(() => { const p = packages.filter((x) => String(x.blingId) === '5014')[0]; return { status: p && p.status, bipes: scans.filter((x) => x.tipo !== 'lote' && x.etiqueta === 'ETQ-14').length }; });
    assert.deepStrictEqual([p14, (await info(5014)).coletado, (await info(5014)).bipado], [{ status: 'pendente', bipes: 0 }, false, false],
      'sem a conferência o lote fechou — e o servidor recusou o bipe com lote: o F devolveu o 5014 pra pendente, largou o bipe velho, e ele não aparece como expedido');
    if (OUT) await F.p.screenshot({ path: path.join(OUT, '8b-recusado-volta.png') });

    /* ═══ 9 — (18/12, auditoria do Codex A347) A RESTAURAÇÃO COM PENDÊNCIA ANTIGA, à parte: o pacote 5002 ficou no lote em andamento
       da Ana no cenário 7 (bipado, sem fechar). Um celular NOVO dela abre o app: a coleta volta com ele, o app DIZ o que está
       retomando, e o fechamento leva esse pacote — é a regra do galpão (a limpeza automática não é retirada: AGENTS.md) ═══ */
    assert.deepStrictEqual([await noServidor().then((l) => l.filter((x) => x === 'ETQ-2/ana')), await expedido(5002)], [['ETQ-2/ana'], true], 'o 5002 segue bipado e aberto no servidor, da Ana');
    const G = await aparelho('ana', tAna);
    const avisosG = () => G.p.evaluate(() => Array.from(document.querySelectorAll('#toasts .toast')).map((t) => t.textContent).join(' | '));
    let avisoG = await avisosG();
    await G.p.waitForTimeout(2500);
    avisoG += ' | ' + await avisosG();
    assert.deepStrictEqual([(await G.estado()).sessao, (await G.estado()).mkt], [['ETQ-2'], 'ml'], 'o celular novo da Ana retomou a coleta em andamento, com o pacote que estava nela');
    assert.ok(/Coleta restaurada: 1 pacotes bipados/.test(avisoG), 'o app diz o que está retomando: ' + avisoG);
    const despachosG = [];
    G.p.on('request', (rq) => { if (/\/despachar$/.test(rq.url())) despachosG.push(JSON.parse(rq.postData() || '{}')); });
    await G.p.evaluate(() => { encerrandoParcial = true; fotosVeiculo = ['f1', 'f2', 'f3']; finalizeColeta(); });
    await G.p.waitForTimeout(1500);
    assert.deepStrictEqual(despachosG.map((d) => d.blingIds.map(String).sort()), [['5002']], 'e o fechamento leva o pacote retomado — e só ele');

    /* ═══ 10 — (19/12, auditoria do Codex A203) A LIMPEZA DE SEMPRE NÃO APAGA O BIPE NOVO DO MESMO MINUTO. O Gil bipa o pacote e fecha o
       card (a limpeza automática: não é retirada); o pacote é bipado de novo, no mesmo minuto, em outro aparelho. Antes: a chave da
       limpeza (que só vai até o minuto) ficava na lista do celular pra sempre, ia em todo envio e apagava o bipe novo no servidor —
       e o download não deixava ele entrar no celular. Agora a limpeza é da identidade do bipe, e sai da lista quando o servidor confirma ═══ */
    const tGil = await s.entrar('gil');
    await s.pedir('POST', '/sync/packages', { packages: [pac(5020, '70020', 'ETQ-20', 'Caio Reis')], confirmado: true, idsBling: [5020] }, tGil);
    const H = await aparelho('gil', tGil);
    await H.p.waitForTimeout(2500);
    const T2 = Math.floor(Date.now() / 60000) * 60000 + 5000;
    await H.p.clock.setFixedTime(new Date(T2));
    await H.card('ml'); await H.p.waitForTimeout(300);
    await H.p.evaluate(() => { lastCode = ''; }); await H.bipar('ETQ-20'); await H.p.waitForTimeout(300); await H.sincronizar();
    const doGil = async () => (await s.pedir('GET', '/sync/data', undefined, tGil)).j.scans.filter((x) => x.tipo !== 'lote' && x.etiqueta === 'ETQ-20').map((x) => x.ts);
    const antigo = await H.p.evaluate(() => scans.filter((x) => x.etiqueta === 'ETQ-20')[0]);
    assert.deepStrictEqual([await doGil(), antigo.ts], [[T2], T2], 'o Gil bipou: o servidor tem o bipe');
    await H.p.evaluate(() => closeColeta());   /* (fechar o card com bipes: a pergunta é aceita — a limpeza de sempre) */
    const pendH = () => H.p.evaluate(() => ({ pend: remocoesPend.slice(), ids: removedScanIds.slice(), chaves: removedScanKeys.slice(), bipes: scans.filter((x) => x.etiqueta === 'ETQ-20').map((x) => x.ts) }));
    const idAntigo = 'S_ETQ-20_' + antigo.date + '_' + antigo.time + '|' + T2;
    assert.deepStrictEqual(await pendH(), { pend: [idAntigo], ids: [idAntigo], chaves: [], bipes: [] }, 'fechou o card: a remoção ficou anotada pela identidade do bipe (nada na lista antiga, por chave)');
    await H.sincronizar(); await H.p.waitForTimeout(400);
    assert.deepStrictEqual([await doGil(), (await pendH()).pend, (await pendH()).ids, await expedido(5020)], [[], [], [idAntigo], false], 'o servidor limpou e CONFIRMOU: a remoção saiu da lista do que falta mandar');
    /* o pacote é bipado de novo, no MESMO minuto (a mesma chave), em outro aparelho — chega ao servidor */
    await s.pedir('POST', '/sync/scans', { scans: [Object.assign({}, antigo, { ts: T2 + 20000, _sv: undefined })], removedKeys: [] }, tGil);
    assert.deepStrictEqual(await doGil(), [T2 + 20000], 'o bipe novo, do mesmo minuto, está no servidor');
    await H.sincronizar(); await H.p.waitForTimeout(400); await H.sincronizar();
    assert.deepStrictEqual([await doGil(), (await pendH()).bipes, await expedido(5020)], [[T2 + 20000], [T2 + 20000], true],
      'o celular que tinha limpado o antigo sincroniza duas vezes: o bipe NOVO continua no servidor (o achado do Codex) e ENTROU nele pelo download');

    /* ═══ 11 — (19/12, Codex #56) A MIGRAÇÃO DA TELA ANTIGA. O Ivo fechou a coleta SEM REDE na tela antiga: a remoção ficou só na lista
       por chave (`expv5_removed_keys`) e o bipe continua no servidor. O celular abre a tela nova (que baixa ANTES de mandar). Antes do
       conserto: o bipe voltava pelo download (a lista nova, por identidade, nasce vazia), ia junto no envio seguinte — o servidor não
       tira o bipe que o próprio envio traz —, a lista antiga era esvaziada e a limpeza se perdia ═══ */
    const tIvo = await s.entrar('ivo');
    await s.pedir('POST', '/sync/packages', { packages: [pac(5021, '70021', 'ETQ-21', 'Davi Luz')], confirmado: true, idsBling: [5021] }, tIvo);
    const T3 = Math.floor(Date.now() / 60000) * 60000 + 7000;
    const velho = Object.assign({}, antigo, { etiqueta: 'ETQ-21', numero: '70021', blingId: 5021, user: 'ivo', ts: T3, _sv: undefined });
    const chaveVelha = 'S_ETQ-21_' + velho.date + '_' + velho.time;
    await s.pedir('POST', '/sync/scans', { scans: [velho], removedKeys: [] }, tIvo);
    const doIvo = async () => (await s.pedir('GET', '/sync/data', undefined, tIvo)).j.scans.filter((x) => x.tipo !== 'lote' && x.etiqueta === 'ETQ-21').map((x) => x.ts);
    assert.deepStrictEqual(await doIvo(), [T3], 'o bipe que a tela antiga removeu sem rede ainda está no servidor');
    /* (o servidor que aplicou mas NÃO confirmou — o disco dele recusou os bipes: a resposta chega sem recibo nenhum) */
    let semRecibo = true;
    const I = await aparelho('ivo', tIvo, 390, { expv5_removed_keys: [chaveVelha] }, (ctx) => ctx.route(/\/sync\/scans$/, async (rota) => {
      const resp = await rota.fetch();
      if (semRecibo) return rota.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
      return rota.fulfill({ response: resp });
    }));
    const noIvo = () => I.p.evaluate(() => ({ bipes: scans.filter((x) => x.etiqueta === 'ETQ-21').map((x) => x.ts), chaves: removedScanKeys.slice(), sessao: colSession.slice() }));
    assert.deepStrictEqual([(await noIvo()).bipes, (await noIvo()).sessao], [[], []], 'abriu a tela nova: o bipe removido NÃO voltou pelo download (a lista antiga ainda barra o que falta mandar)');
    await I.sincronizar(); await I.p.waitForTimeout(400);
    assert.deepStrictEqual(await noIvo(), { bipes: [], chaves: [chaveVelha], sessao: [] }, 'o servidor respondeu SEM o recibo: a lista antiga NÃO esvazia (vai de novo no próximo envio) e o bipe continua barrado');
    semRecibo = false;
    await I.sincronizar(); await I.p.waitForTimeout(400);
    assert.deepStrictEqual([await doIvo(), await noIvo(), await expedido(5021)], [[], { bipes: [], chaves: [], sessao: [] }, false], 'a remoção chegou ao servidor, ele confirmou, e a lista antiga esvaziou');
    /* …e o bloqueio não é pra sempre: o pacote bipado de novo no mesmo minuto (a mesma chave), em outro aparelho, entra */
    await s.pedir('POST', '/sync/scans', { scans: [Object.assign({}, velho, { ts: T3 + 20000 })], removedKeys: [] }, tIvo);
    await I.sincronizar(); await I.p.waitForTimeout(400); await I.sincronizar();
    assert.deepStrictEqual([await doIvo(), (await noIvo()).bipes, await expedido(5021)], [[T3 + 20000], [T3 + 20000], true], 'depois da migração o bipe novo do mesmo minuto fica no servidor e entra no celular');

    /* ═══ 12 — (19/12, auditoria do Codex A197: "Cancelar uma bipagem deixa uma janela de até um ciclo de sincronização") A RETIRADA
       VAI NA HORA. A Joana em dois celulares: o J1 bipa três; o J2 restaura a coleta com os três. Antes: o X no J1 só chegava ao
       servidor no envio de 30 s — e nesse meio o J2 fechava o lote com o pacote ═══ */
    const tJoa = await s.entrar('joana');
    await s.pedir('POST', '/sync/packages', { packages: [pac(5031, '70031', 'ETQ-31', 'Ivo Sá'), pac(5032, '70032', 'ETQ-32', 'Lia Cruz'), pac(5033, '70033', 'ETQ-33', 'Rui Paz'), pac(5034, '70034', 'ETQ-34', 'Edu Luz')], confirmado: true, idsBling: [5031, 5032, 5033, 5034] }, tJoa);
    const J1 = await aparelho('joana', tJoa);
    await J1.p.waitForTimeout(2500);
    await J1.card('ml'); await J1.p.waitForTimeout(300);
    for (const c of ['ETQ-31', 'ETQ-32', 'ETQ-33']) { await J1.p.evaluate(() => { lastCode = ''; }); await J1.bipar(c); await J1.p.waitForTimeout(300); }
    await J1.sincronizar();
    const J2 = await aparelho('joana', tJoa);
    await J2.p.waitForTimeout(2500);
    assert.deepStrictEqual((await J2.estado()).sessao.slice().sort(), ['ETQ-31', 'ETQ-32', 'ETQ-33'], 'o 2º celular da Joana restaurou a coleta com os três');
    const etiquetaTopo = (ap) => ap.p.evaluate(() => { const e = document.getElementById('retPend'); return e && e.style.display !== 'none' ? e.textContent : ''; });
    const envios = [];
    J1.p.on('request', (rq) => { if (/\/sync\/scans$/.test(rq.url()) && rq.method() === 'POST') envios.push(JSON.parse(rq.postData() || '{}')); });
    /* 12a — o X no J1: SEM sincronizar à mão, o servidor já sabe — e o J2 (que não sincronizou depois) não fecha o lote com o pacote */
    envios.length = 0;
    const idDo = (etq) => J1.p.evaluate((e) => { const b = scans.filter((x) => x.tipo !== 'lote' && x.etiqueta === e)[0]; return b ? scanIdOf(b) : null; }, etq);
    const id31 = await idDo('ETQ-31');
    await J1.p.evaluate(() => cancelarScan('ETQ-31'));
    await J1.p.waitForTimeout(700);
    assert.deepStrictEqual([envios[0], (await info(5031)).bipado, (await J1.estado()).retiradas, await etiquetaTopo(J1)], [{ scans: [], retiradas: [id31] }, false, [], '✓ confirmada'],
      'Codex A197: o X mandou a retirada NA HORA (só ela), o servidor tirou o bipe e confirmou — sem esperar o envio de 30 s — e a tela diz "retirada confirmada"');
    if (OUT) await J1.p.screenshot({ path: path.join(OUT, '12a-retirada-confirmada-celular.png') });
    const despachosJ = [];
    J2.p.on('request', (rq) => { if (/\/despachar$/.test(rq.url())) despachosJ.push(JSON.parse(rq.postData() || '{}')); });
    const fecharJ2 = () => J2.p.evaluate(() => { encerrandoParcial = true; fotosVeiculo = ['f1', 'f2', 'f3']; finalizeColeta(); });
    const lotesJ2 = () => J2.p.evaluate(() => scans.filter((x) => x.tipo === 'lote').length);
    const nJ = await lotesJ2();
    await fecharJ2(); await J2.p.waitForTimeout(800);
    const avisoJ2 = await J2.p.evaluate(() => Array.from(document.querySelectorAll('#toasts .toast')).map((t) => t.textContent).join(' | '));
    assert.deepStrictEqual([await lotesJ2(), despachosJ.length, (await J2.estado()).sessao.slice().sort(), /Lote NÃO fechado/.test(avisoJ2)], [nJ, 0, ['ETQ-32', 'ETQ-33'], true],
      'o critério do aceite: o 2º celular tentou fechar logo depois do toque — o lote NÃO fechou com o pacote retirado: ' + avisoJ2);
    /* 12b — sem rede: "em envio"; a rede volta e a retirada vai sozinha (o celular que ficou sem sinal, ou suspenso, logo depois do toque) */
    await J1.ctx.setOffline(true);
    assert.deepStrictEqual(await J1.p.evaluate(() => { cancelarScan('ETQ-32'); return retiradasScan.length; }), 1);
    await J1.p.waitForTimeout(500);
    assert.deepStrictEqual([await etiquetaTopo(J1), (await J1.estado()).retiradas.length, (await info(5032)).bipado], ['↩ 1 em envio', 1, true], 'sem rede: a intenção fica guardada e a tela diz "em envio" (o servidor ainda não sabe)');
    if (OUT) { await J1.p.screenshot({ path: path.join(OUT, '12b-em-envio-celular.png') });
      for (const w of [320, 360, 412]) { await J1.p.setViewportSize({ width: w, height: 700 }); await J1.p.waitForTimeout(150); await J1.p.screenshot({ path: path.join(OUT, '12b-topo-em-envio-' + w + '.png'), clip: { x: 0, y: 0, width: w, height: 64 } }); }
      await J1.p.setViewportSize({ width: 390, height: 800 }); }
    /* o topo NÃO QUEBRA em duas linhas com a etiqueta (celular estreito): o título e o usuário ficam numa linha só */
    for (const w of [320, 360, 390]) {
      await J1.p.setViewportSize({ width: w, height: 700 }); await J1.p.waitForTimeout(120);
      const topo = await J1.p.evaluate(() => { const alt = (e) => Math.round(e.getBoundingClientRect().height); const h = document.querySelector('header'), r = document.getElementById('retPend').getBoundingClientRect();
        return { cabecalho: alt(h), titulo: alt(document.querySelector('.hdr-title')), usuario: alt(document.getElementById('userChip')), cabe: Math.round(document.querySelector('.logout-btn').getBoundingClientRect().right) <= window.innerWidth, etiqueta: r.width > 40 && r.left >= 0 }; });
      assert.ok(topo.cabecalho <= 60 && topo.titulo <= 24 && topo.usuario <= 32 && topo.cabe && topo.etiqueta, 'a ' + w + ' px o topo fica numa linha só, com a etiqueta inteira e o "Sair" dentro da tela: ' + JSON.stringify(topo));
    }
    await J1.p.setViewportSize({ width: 390, height: 800 });
    await J1.ctx.setOffline(false);
    await J1.p.evaluate(() => { window.dispatchEvent(new Event('online')); });   /* (a rede voltou) */
    await J1.p.waitForTimeout(800);
    assert.deepStrictEqual([await etiquetaTopo(J1), (await J1.estado()).retiradas, (await info(5032)).bipado], ['✓ confirmada', [], false], 'a rede voltou: a retirada foi sozinha (sem esperar os 30 s) e confirmou');
    /* …e o app REABERTO manda a retirada que ficou guardada (o envio da hora não saiu: o servidor fora do ar no toque) */
    await J1.ctx.route(/\/sync\/scans$/, (r) => r.abort());
    await J1.p.evaluate(() => cancelarScan('ETQ-33'));
    await J1.p.waitForTimeout(500);
    assert.deepStrictEqual([(await J1.estado()).retiradas.length, (await info(5033)).bipado], [1, true], 'o envio da hora não saiu: a intenção está guardada');
    await J1.ctx.unroute(/\/sync\/scans$/);
    envios.length = 0;
    await J1.abrir();   /* (fechou e abriu o app) */
    await J1.p.waitForTimeout(500);
    assert.deepStrictEqual([envios.length > 0 && envios[0].scans.length === 0 && envios[0].retiradas.length === 1, (await J1.estado()).retiradas, (await info(5033)).bipado], [true, [], false],
      'reabriu o app: a retirada guardada foi a primeira coisa a ir, e confirmou');
    /* 12c — "JÁ FECHADO EM OUTRO APARELHO": o J2 fecha o lote com o 5034 enquanto o J1 está sem rede; o J1 cancela o 5034 depois */
    await J1.card('ml'); await J1.p.waitForTimeout(300);
    await J1.p.evaluate(() => { lastCode = ''; }); await J1.bipar('ETQ-34'); await J1.p.waitForTimeout(300); await J1.sincronizar();
    await J2.sincronizar(); await J2.card('ml'); await J2.p.waitForTimeout(300);
    await J2.p.evaluate(() => { if (colSession.indexOf('ETQ-34') === -1) { colSession.push('ETQ-34'); salvarSessaoColeta(); } });   /* (o J2 com o 34 no lote, como na restauração) */
    assert.deepStrictEqual((await J2.estado()).sessao, ['ETQ-34'], 'o 2º celular está com o 5034 no lote (os outros saíram: retirados no 1º)');
    await J1.ctx.setOffline(true);
    despachosJ.length = 0;
    await fecharJ2(); await J2.p.waitForTimeout(1500);
    await J2.p.evaluate(() => new Promise((ok) => { syncToServer(); setTimeout(ok, 700); }));
    assert.deepStrictEqual([despachosJ.map((d) => d.blingIds.map(String)), (await info(5034)).bipado, (await info(5034)).coletado], [[['5034']], true, true], 'o 2º celular fechou o lote com o 5034 (o 1º, sem rede, não sabe)');
    const id34 = await idDo('ETQ-34');
    assert.deepStrictEqual(await J1.p.evaluate(() => { cancelarScan('ETQ-34'); return retiradasScan.length; }), 1, 'o 1º celular cancela o 5034, sem saber que ele já foi fechado');
    await J1.ctx.setOffline(false);
    await J1.p.evaluate(() => { window.dispatchEvent(new Event('online')); });
    await J1.p.waitForTimeout(1500);
    const tela34 = await J1.p.evaluate(() => { const m = document.querySelector('[data-retiradas-fechadas]'); const b = scans.filter((x) => x.tipo !== 'lote' && x.etiqueta === 'ETQ-34')[0]; const p = packages.filter((x) => String(x.blingId) === '5034')[0];
      return { aviso: m ? m.textContent : null, retiradas: retiradasScan.slice(), fechadas: retiradasFechadas.map((a) => a.numero + '/' + (a.lote ? 'lote' : '')), removidos: removedScanIds.slice(), bipeComLote: !!(b && b.loteId), pacote: p && p.status }; });
    assert.ok(tela34.aviso && /70034/.test(tela34.aviso) && /NÃO retirado/.test(tela34.aviso) && /fechado em outro aparelho/.test(tela34.aviso) && /lote fechado às \d\d:\d\d/.test(tela34.aviso) && !/ENTREGUE/i.test(tela34.aviso),
      'o aviso abre sozinho, com o pedido e a hora do lote — sem afirmar que foi entregue (Codex #57: o retido com problema também fica em lote fechado): ' + tela34.aviso);
    assert.deepStrictEqual([tela34.retiradas, tela34.fechadas, tela34.removidos.indexOf(id34), tela34.bipeComLote, tela34.pacote, await etiquetaTopo(J1), (await info(5034)).bipado],
      [[], ['70034/lote'], -1, true, 'coletado', '⚠ 1 já fechado', true],
      '"já fechado em outro aparelho": nada foi tirado no servidor; no 1º celular a intenção saiu, a remoção foi desfeita, o registro do bipe (com o lote) voltou, o pacote está como entregue e a tela diz');
    if (OUT) { await J1.p.screenshot({ path: path.join(OUT, '12c-ja-fechado-celular.png') }); await J1.p.setViewportSize({ width: 1280, height: 800 }); await J1.p.waitForTimeout(200); await J1.p.screenshot({ path: path.join(OUT, '12c-ja-fechado-notebook.png') }); await J1.p.setViewportSize({ width: 390, height: 800 }); }
    await J1.abrir(); await J1.p.waitForTimeout(600);
    assert.deepStrictEqual(await etiquetaTopo(J1), '⚠ 1 já fechado', 'reabriu o app sem ter tocado em "Entendi": o aviso continua na tela');
    await J1.p.evaluate(() => { document.getElementById('retPend').click(); });
    await J1.p.waitForTimeout(200);
    if (OUT) { await J1.p.setViewportSize({ width: 320, height: 640 }); await J1.p.waitForTimeout(200); await J1.p.screenshot({ path: path.join(OUT, '12c-aviso-320.png') }); await J1.p.setViewportSize({ width: 390, height: 800 }); }
    await J1.p.evaluate(() => { const b = document.querySelector('[data-retiradas-fechadas] button'); b.click(); });
    await J1.p.waitForTimeout(200);
    assert.deepStrictEqual([await etiquetaTopo(J1), await J1.p.evaluate(() => [retiradasFechadas.length, !!document.querySelector('[data-retiradas-fechadas]')])], ['', [0, false]], 'tocou na etiqueta, leu e tocou em "Entendi": o aviso sai');

    assert.deepStrictEqual(erros, [], 'nenhum erro de script nas telas');
    console.log('ok — dois aparelhos de verdade: a retirada permanece (com o outro sem rede, depois de sincronizar e de reiniciar), a nova bipagem vale, o lote em andamento do segundo celular perde o pacote, o "tirei do carro" também, a limpeza automática continua como era, a retirada que chega no meio da restauração da coleta não volta, e o pacote retirado e bipado de novo no mesmo minuto fica com o bipe novo no segundo celular; (14/12) o lote não fecha sobre a cópia velha, e o fechado sem a conferência é recusado e volta pra pendente');
  } finally { await b.close(); await s.parar(); try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* segue */ } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
