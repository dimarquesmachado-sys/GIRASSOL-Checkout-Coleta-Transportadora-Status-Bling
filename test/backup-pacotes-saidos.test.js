'use strict';
/* test/backup-pacotes-saidos.test.js — O BACKUP LEVA OS PEDIDOS QUE ACABARAM DE SAIR DA LISTA (21/12 — auditoria do Codex A235).
   O Codex: "A recuperação só pelo arquivo exportado traz a marca de remoção, mas omite `pacotesSaidos`. Esse é o conjunto que
   permite reconhecer na bancada um cancelado já ausente da lista e informar ao Mover que ele esteve na Expedição." O teste dele:
   "Retirar um pendente pela atualização do Bling, registrar cancelamento, exportar e reconstruir um disco vazio só com as coleções
   exportadas. Comparar `canceladosInfo` e `/info/expedido` antes e depois." O aceite: "Incluir a coleção de códigos e o instante de
   saída no backup, validar sua restauração e preservar o prazo original."
   O server.js DE VERDADE: o disco original e um disco NOVO montado só com o /admin/backup (a lista dos cancelados é do Bling — vai
   igual nos dois, como viria da próxima leitura). */
const assert = require('assert'), fs = require('fs'), path = require('path');
const D = require('./_despacho.js'), T = require('./_servidor.js');

(async () => {
  const pastas = [], nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let B = null, S2 = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const { montar } = D.criar(nova);
    B = await montar({ pedidos: { 8401: 12, 8402: 24 } }, { cancelados: ['8401'] });
    const tk = await B.sv.entrar('ana');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const pacote = (id, et) => ({ blingId: id, numero: String(id), etiqueta: et, mkt: 'ml', status: 'pendente', date: hoje, numeracao: '4662571' + id, nf: '9' + id, destinatario: 'Cliente ' + id });
    await B.sv.pedir('POST', '/sync/packages', { packages: [pacote(8401, 'Q1'), pacote(8402, 'Q2')], confirmado: true, idsBling: [8401, 8402] }, tk);
    /* o pendente 8401 sai da lista (a atualização do Bling: cancelado, não está mais em Verificado) */
    const rm = await B.sv.pedir('POST', '/sync/packages', { packages: [pacote(8402, 'Q2')], removidos: ['8401'], confirmado: true, idsBling: [8402] }, tk);
    assert.strictEqual(rm.st, 200, 'a remoção entrou');
    const antes = {
      canc: (await B.sv.pedir('GET', '/sync/data', undefined, tk)).j,
      info: (await B.sv.pedir('GET', '/info/expedido?ids=8401,8402&k=' + T.ADMIN_KEY)).j.pedidos,
    };
    assert.deepStrictEqual([antes.canc.cancelados, antes.canc.canceladosInfo.map((x) => x.blingId), antes.info['8401'].saiu_da_lista], [['8401'], [8401], true], 'antes: o cancelado que saiu é reconhecido');

    /* ═══ o backup leva a coleção, com o instante de saída, e só códigos ═══ */
    const bk = (await B.sv.pedir('GET', '/admin/backup?k=' + T.ADMIN_KEY)).j;
    const saido = bk.pacotesSaidos && bk.pacotesSaidos['8401'];
    assert.ok(saido && saido.p && saido.p.blingId === 8401 && saido.p.numeracao === '46625718401' && Number.isFinite(saido.em) && saido.em <= Date.now(), 'Codex A235: o backup leva os códigos e o instante de saída — ' + JSON.stringify(bk.pacotesSaidos));
    assert.ok(!('destinatario' in saido.p), 'só códigos: nada do cliente');

    /* ═══ o disco NOVO, só com as coleções exportadas (o instante de saída recuado pra conferir que o prazo é o original) ═══ */
    const disco = nova();
    const gravar = (nome, v) => fs.writeFileSync(path.join(disco, nome), JSON.stringify(v));
    gravar('shared-packages.json', bk.packages); gravar('shared-scans.json', bk.scans); gravar('pacotes-removidos.json', bk.pacotesRemovidos);
    gravar('scans-retirados.json', bk.scansRetirados); gravar('scans-fechados-fora.json', bk.fechadosFora); gravar('pacotes-saidos.json', bk.pacotesSaidos);
    fs.copyFileSync(path.join(B.sv.pasta, 'cancelados-bling.json'), path.join(disco, 'cancelados-bling.json'));   /* (do Bling, não do backup) */
    S2 = await T.subir(disco);
    const tk2 = await S2.entrar('ana');
    const depois = { canc: (await S2.pedir('GET', '/sync/data', undefined, tk2)).j, info: (await S2.pedir('GET', '/info/expedido?ids=8401,8402&k=' + T.ADMIN_KEY)).j.pedidos };
    assert.deepStrictEqual([depois.canc.cancelados, depois.canc.canceladosInfo], [antes.canc.cancelados, antes.canc.canceladosInfo], 'depois de restaurar: o mesmo canceladosInfo (a bancada reconhece o cancelado que saiu)');
    assert.deepStrictEqual(depois.info, antes.info, 'e o mesmo /info/expedido (o Mover sabe que ele esteve na Expedição)');
    await S2.parar(); S2 = null;

    /* ═══ o PRAZO é o original (7 dias, REMOVIDO_TTL): saído há 6 dias ainda vale; há 8, não — restaurar não renova ═══ */
    for (const [dias, vale] of [[6, true], [8, false]]) {
      const d2 = nova();
      const so = JSON.parse(JSON.stringify(bk.pacotesSaidos)); so['8401'].em -= dias * 86400000;
      fs.writeFileSync(path.join(d2, 'pacotes-saidos.json'), JSON.stringify(so));
      fs.writeFileSync(path.join(d2, 'pacotes-removidos.json'), JSON.stringify(bk.pacotesRemovidos));
      fs.copyFileSync(path.join(B.sv.pasta, 'cancelados-bling.json'), path.join(d2, 'cancelados-bling.json'));
      S2 = await T.subir(d2);
      const i = (await S2.pedir('GET', '/info/expedido?ids=8401&k=' + T.ADMIN_KEY)).j.pedidos['8401'];
      assert.strictEqual(!!i.saiu_da_lista, vale, 'saído há ' + dias + ' dias: ' + (vale ? 'ainda reconhecido' : 'vencido (o prazo original conta)'));
      const bk2 = (await S2.pedir('GET', '/admin/backup?k=' + T.ADMIN_KEY)).j;
      if (vale) assert.strictEqual(bk2.pacotesSaidos['8401'].em, so['8401'].em, 'o backup do disco restaurado leva o MESMO instante (não renova)');
      await S2.parar(); S2 = null;
    }
    /* ═══ a restauração descarta o que está fora do formato (não derruba o boot) ═══ */
    const d3 = nova();
    fs.writeFileSync(path.join(d3, 'pacotes-saidos.json'), JSON.stringify({ 1: { em: Date.now() }, 2: 'x', 3: { em: Date.now(), p: { blingId: 4, numero: '4' } } }));
    S2 = await T.subir(d3);
    const i3 = (await S2.pedir('GET', '/info/expedido?ids=1,2,3&k=' + T.ADMIN_KEY)).j.pedidos;
    assert.deepStrictEqual([i3['1'].conhecido, i3['2'].conhecido, i3['3'].conhecido], [false, false, false], 'o registro sem códigos, torto, ou de outro pedido não vale');
  } finally {
    fim = true;
    if (S2) await S2.parar();
    if (B && B.sv) await B.sv.parar();
    for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* pasta do teste */ } }
  }
  console.log('ok — o backup leva os pedidos que acabaram de sair da lista (Codex A235): os códigos e o instante de saída vão no /admin/backup; o disco refeito só com o backup dá o mesmo canceladosInfo e o mesmo /info/expedido; o prazo é o original; o registro torto é descartado');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
