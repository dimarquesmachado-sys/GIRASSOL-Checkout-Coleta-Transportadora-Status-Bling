'use strict';
/* test/bipe-de-um-lote-so.test.js — O BIPE E DE UM LOTE SO (28/12 — auditoria do Codex A196, "Dois aparelhos fecham o mesmo bipe
   em dois lotes"). O caso: o A fecha o bipe no lote X; o B, com o mesmo bipe ainda aberto, fecha no Y. O servidor guardava o bipe em
   X e aceitava o lote Y com a entrega contada — um pacote, duas entregas no historico.
   Aqui, com o server.js DE VERDADE (processo a parte, disco temporario, Bling de mentira):
     1. /lote/validar diz, antes de fechar, os bipes que ja estao fechados e em que lote;
     2. /sync/scans: o segundo lote perde o pacote (o qtd corrigido, uma vez so), o bipe fica no primeiro, e o aparelho recebe o
        vinculo certo; repetir o mesmo fechamento nao e conflito; repetir o errado nao desconta de novo; vale depois de reiniciar;
     3. o despacho do segundo lote e a operacao do primeiro: UM PATCH, e o recibo dele responde "ja despachado";
     4. duas pessoas com o MESMO pacote (cada uma com o bipe dela) e as duas coletas abertas ao mesmo tempo: a mesma entrega;
        o pacote bipado DE NOVO depois do fechamento, ou o fechamento atrasado de uma coleta anterior: entregas diferentes;
     5. o pacote RETIDO com problema no primeiro lote e entregue no segundo: o bipe vai pro lote que entregou;
     6. o disco recusou: nada e confirmado e nada muda. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('./_servidor.js');

(async () => {
  const pasta = T.pastaNova(), bling = T.pastaNova();
  let s = await T.subir(pasta, { bling });
  let fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    let A = await s.entrar('ana'), B = await s.entrar('bia');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const ids = [9701, 9702, 9703, 9704, 9705, 9706, 9707, 9708, 9709, 9710, 9711, 9712, 9713, 9714, 9715];
    const pacote = (id, extra) => Object.assign({ blingId: id, numero: String(id), etiqueta: 'E' + id, mkt: 'ml', status: 'pendente', date: hoje }, extra || {});
    const M = Date.now() - 3 * 3600 * 1000, min = 60000;   /* (o relogio da historia: 3 h atras) */
    const bipe = (pid, time, ts, extra) => Object.assign({ etiqueta: 'E' + pid, mkt: 'ml', date: hoje, time, ts, user: 'ana', numero: String(pid) }, extra || {});
    const lote = (id, qtd, extra) => Object.assign({ tipo: 'lote', id, mkt: 'ml', date: hoje, time: '10:30', qtd, problemas: 0, vinculo: 1, retidos: [], fotosVeiculo: ['', '', ''] }, extra || {});
    const id = (b) => 'S_' + b.etiqueta + '_' + b.date + '_' + b.time + '|' + b.ts;
    const com = (b, l) => Object.assign({}, b, { loteId: l });
    const mandar = async (scans, quem) => (await s.pedir('POST', '/sync/scans', { scans, removedKeys: [] }, quem));
    const dados = async () => (await s.pedir('GET', '/sync/data', undefined, A)).j.scans;
    const loteDe = async (pid) => (await dados()).filter((x) => x.tipo !== 'lote' && x.etiqueta === 'E' + pid).map((x) => x.loteId || null);
    const cabecalho = async (l) => { const x = (await dados()).find((y) => y.tipo === 'lote' && y.id === l); return x ? [x.qtd, x.recusados || [], x.descontados || []] : null; };
    fs.writeFileSync(path.join(bling, 'bling.json'), JSON.stringify({ pedidos: ids.reduce((o, i) => Object.assign(o, { [i]: 24 }), {}) }));
    const chamadas = () => { try { return fs.readFileSync(path.join(bling, 'bling-chamadas.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { return []; } };
    const patchesDe = (pid) => chamadas().filter((c) => c.m === 'PATCH' && c.c.indexOf('/pedidos/vendas/' + pid + '/') === 0).length;
    const situacao = (pid) => JSON.parse(fs.readFileSync(path.join(bling, 'bling.json'), 'utf8')).pedidos[pid];
    const esperar = async (cond, ms) => { const ate = Date.now() + (ms || 12000); while (Date.now() < ate) { if (await cond()) return true; await new Promise((ok) => setTimeout(ok, 100)); } return false; };
    /* os lotes do recibo do despacho (gravado depois do PATCH: espera por ele) */
    const recibosDe = async (pid) => { let l = []; await esperar(() => { try { l = JSON.parse(fs.readFileSync(path.join(pasta, 'despacho-fila.json'), 'utf8')).recibos.filter((x) => String(x.id) === String(pid)).map((x) => x.lotes); } catch (e) { l = []; } return l.length > 0; }); return l; };
    await s.pedir('POST', '/sync/packages', { packages: ids.map((i) => pacote(i)), confirmado: true, idsBling: ids }, A);

    /* os dois celulares da mesma pessoa tem os bipes 9701 e 9702 abertos; o 9703 so o B tem */
    const b1 = bipe(9701, '10:00', M), b2 = bipe(9702, '10:01', M + min), b3 = bipe(9703, '10:02', M + 2 * min, { user: 'bia' });
    await mandar([b1, b2], A);
    const X = 'lote_ml_' + (M + 10 * min), Y = 'lote_ml_' + (M + 20 * min);
    let r = await s.pedir('POST', '/lote/validar', { bipes: [id(b1), id(b2)] }, B);
    assert.deepStrictEqual(r.j, { ok: true, retirados: [] }, 'nada fechado: a resposta de sempre');

    /* ═══ 1 — o A fecha no X; antes de fechar, o B fica sabendo ═══ */
    r = await mandar([lote(X, 2), com(b1, X), com(b2, X)], A);
    assert.deepStrictEqual([r.st, r.j], [200, { ok: true }], 'o primeiro fechamento entra sem conflito');
    r = await s.pedir('POST', '/lote/validar', { bipes: [id(b1), id(b2), id(b3)] }, B);
    assert.deepStrictEqual([r.st, r.j], [200, { ok: true, retirados: [], fechados: [{ id: id(b1), lote: X }, { id: id(b2), lote: X }] }], 'o B pergunta: dois ja estao no X, o 9703 nao');

    /* ═══ 2 — o B fechou mesmo assim (sem rede na conferencia) ═══ */
    const envioB = [lote(Y, 3), com(b1, Y), com(b2, Y), com(b3, Y)];
    r = await mandar(envioB, B);
    assert.deepStrictEqual([r.st, r.j], [200, { ok: true, fechados_em_outro_lote: [{ id: id(b1), lote: X }, { id: id(b2), lote: X }],
      lotes_corrigidos: [{ tipo: 'lote', id: Y, recusados: ['9701', '9702'], descontados: ['9701', '9702'] }] }], 'o conflito volta com o lote certo e o cabecalho corrigido');
    const certo = async (msg) => assert.deepStrictEqual([await loteDe(9701), await loteDe(9702), await loteDe(9703), await cabecalho(X), await cabecalho(Y)],
      [[X], [X], [Y], [2, [], []], [1, ['9701', '9702'], ['9701', '9702']]], msg);
    await certo('o X com 2, o Y com 1: tres pacotes, tres entregas');
    r = await mandar(envioB, B);
    assert.deepStrictEqual(r.j.fechados_em_outro_lote.length, 2, 'a tela antiga repete o envio inteiro: a mesma resposta');
    await certo('e nao desconta de novo');
    r = await mandar([lote(X, 2), com(b1, X), com(b2, X)], A);
    assert.deepStrictEqual(r.j, { ok: true }, 'repetir o MESMO fechamento nao e conflito');
    await s.parar(); s = await T.subir(pasta, { bling }); A = await s.entrar('ana'); B = await s.entrar('bia');
    await certo('depois de reiniciar, igual');

    /* ═══ 3 — o despacho: a operacao e a do X, uma so ═══ */
    const col = (pid, ms) => pacote(pid, { status: 'coletado', colT: '10:10', colTs: ms });
    await s.pedir('POST', '/sync/packages', { packages: [col(9701, M + 10 * min), col(9702, M + 10 * min), col(9703, M + 20 * min)] }, A);
    r = await s.pedir('POST', '/despachar', { blingIds: ['9701', '9702'], lote: X, bipes: { 9701: id(b1), 9702: id(b2) } }, A);
    assert.deepStrictEqual([r.st, r.j.total], [200, 2], 'o despacho do X');
    assert.ok(await esperar(() => situacao(9701) === 743515 && situacao(9702) === 743515), 'despachados');
    assert.deepStrictEqual([await recibosDe(9701), await recibosDe(9702)], [[[X]], [[X]]]);
    r = await s.pedir('POST', '/despachar', { blingIds: ['9701', '9702', '9703'], lote: Y, bipes: { 9701: id(b1), 9702: id(b2), 9703: id(b3) } }, B);
    assert.deepStrictEqual([r.st, r.j.total, r.j.ja_despachados], [200, 1, ['9701', '9702']], 'o do Y: os dois ja foram (o recibo do X); so o 9703 entra');
    assert.ok(await esperar(() => situacao(9703) === 743515), 'o 9703 saiu');
    r = await s.pedir('POST', '/despachar', { blingIds: ['9701'], reconciliacao: true, lote: Y, bipes: { 9701: id(b1) } }, B);
    assert.deepStrictEqual([r.j.total, r.j.ja_despachados], [0, ['9701']], 'a reconciliacao do despacho guardado no B tambem');
    r = await s.pedir('PATCH', '/bling/pedidos/vendas/9702/situacoes/743515?lote=' + Y + '&bipe=' + encodeURIComponent(id(b2)), undefined, B);
    assert.deepStrictEqual([r.st, r.j.jaDespachado, r.j.recibo], [200, true, true], 'e o plano B');
    r = await s.pedir('PATCH', '/bling/pedidos/vendas/9701/situacoes/743515?reconciliacao=1&lote=' + Y + '&bipe=' + encodeURIComponent(id(b1)), undefined, B);
    assert.deepStrictEqual([r.st, r.j.jaDespachado, r.j.recibo], [200, true, true], 'e o plano B da reconciliacao');
    assert.deepStrictEqual([patchesDe(9701), patchesDe(9702), patchesDe(9703)], [1, 1, 1], 'UM PATCH por pacote');

    /* ═══ 4 — duas pessoas, cada uma com o bipe dela ═══ */
    const cA = bipe(9704, '10:05', M + 5 * min), cB = bipe(9704, '10:06', M + 6 * min, { user: 'bia' });
    r = await mandar([com(cA, X)], A);
    r = await s.pedir('POST', '/lote/validar', { bipes: [id(cB)] }, B);
    assert.deepStrictEqual(r.j.fechados, [{ id: id(cB), lote: X }], 'o B bipou antes de o X fechar: e a mesma entrega');
    r = await mandar([lote(Y, 4), com(b3, Y), com(cB, Y)], B);
    assert.deepStrictEqual([r.j.fechados_em_outro_lote, r.j.lotes_corrigidos[0].descontados], [[{ id: id(cB), lote: X }], ['9704', '9701', '9702'].sort((a, b) => ['9701', '9702', '9704'].indexOf(a) - ['9701', '9702', '9704'].indexOf(b))], 'o bipe do B vai pro X');
    assert.deepStrictEqual([await loteDe(9704), (await cabecalho(Y))[0]], [[X], 1], 'um bipe na lista, no X; o Y com 4 - 3');
    assert.deepStrictEqual((await dados()).filter((x) => x.etiqueta === 'E9704').map((x) => [x.user, x.ts]), [['bia', cB.ts]], 'o bipe do B ficou guardado (o dedup mostra o mais novo dos dois, os dois do X)');
    r = await s.pedir('POST', '/despachar', { blingIds: ['9704'], lote: Y, bipes: { 9704: id(cB) } }, B);
    assert.ok(await esperar(() => situacao(9704) === 743515), 'despachado uma vez');
    assert.deepStrictEqual(await recibosDe(9704), [[X]], 'a operacao ficou no lote X');
    /* a reconciliacao do B chega antes dos bipes dele: a coleta fechada e a do X, com o bipe do A */
    await mandar([com(bipe(9710, '10:03', M + 3 * min), X), com(bipe(9711, '10:04', M + 4 * min), X)], A);
    await s.pedir('POST', '/sync/packages', { packages: [col(9710, M + 10 * min), col(9711, M + 10 * min)] }, A);
    const b10 = bipe(9710, '10:06', M + 6 * min, { user: 'bia' }), b11 = bipe(9711, '10:06', M + 6 * min, { user: 'bia' });
    r = await s.pedir('POST', '/despachar', { blingIds: ['9710'], reconciliacao: true, lote: Y, bipes: { 9710: id(b10) } }, B);
    assert.deepStrictEqual([r.j.total, r.j.pendentes], [1, undefined], 'reconciliacao: nao fica esperando um bipe que ja tem dono');
    r = await s.pedir('PATCH', '/bling/pedidos/vendas/9711/situacoes/743515?reconciliacao=1&lote=' + Y + '&bipe=' + encodeURIComponent(id(b11)), undefined, B);
    assert.strictEqual(r.st, 200, 'o plano B da reconciliacao: idem — ' + JSON.stringify(r.j));
    /* o B tirou o dele, e o A entregou o pacote: e retirado, nao "fechado" (o aparelho nao liga um bipe retirado a um lote) */
    const cR = bipe(9704, '10:07', M + 7 * min, { user: 'bia' });
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(cR)] }, B);
    assert.deepStrictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(cR)] }, B)).j, { ok: true, retirados: [id(cR)] });
    /* bipado DE NOVO depois de o X fechar: acao nova */
    const d1 = bipe(9705, '10:07', M + 7 * min), d2 = bipe(9705, '10:40', M + 40 * min), Z = 'lote_ml_' + (M + 50 * min);
    await mandar([com(d1, X)], A);
    assert.strictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(d2)] }, B)).j.fechados, undefined, 'o bipe de depois do fechamento nao esta em lote nenhum');
    r = await mandar([lote(Z, 1), com(d2, Z)], B);
    assert.deepStrictEqual([r.j, await loteDe(9705), (await cabecalho(Z))[0]], [{ ok: true }, [Z], 1], 'e fecha no lote dele');
    /* a coleta de ANTES chega atrasada (o aparelho estava sem rede): e outra entrega, a de antes */
    const e1 = bipe(9706, '10:08', M + 8 * min), e2 = bipe(9706, '10:41', M + 41 * min);
    await mandar([com(e2, Z)], B);
    r = await mandar([com(e1, X)], A);
    assert.deepStrictEqual([r.j, (await cabecalho(X))[0]], [{ ok: true }, 2], 'nao e conflito: o X fechou antes de o segundo bipe existir');
    /* lote sem a hora no id (muito antigo): sem adivinhar */
    r = await mandar([com(bipe(9707, '10:09', M + 9 * min), 'lote_ml_777')], A);
    r = await mandar([com(bipe(9707, '10:10', M + 9.5 * min), Z)], B);
    assert.deepStrictEqual(r.j, { ok: true }, 'sem a hora do fechamento nao da pra dizer que e a mesma entrega');

    /* ═══ 5 — retido com problema num lote, entregue no outro ═══ */
    const f = bipe(9708, '11:00', M + 60 * min), P = 'lote_ml_' + (M + 65 * min), Q = 'lote_ml_' + (M + 70 * min);
    await mandar([lote(P, 0, { problemas: 1, retidos: ['9708'] }), com(f, P)], A);
    r = await s.pedir('POST', '/despachar', { blingIds: ['9708'], lote: Q, bipes: { 9708: id(f) } }, B);
    assert.strictEqual(r.j.total, 1, 'o despacho do Q chega antes dos bipes: e do Q (o P nao entregou)');
    r = await mandar([lote(Q, 1), com(f, Q)], B);
    assert.deepStrictEqual([r.j, await loteDe(9708), await cabecalho(P), await cabecalho(Q)], [{ ok: true }, [Q], [0, ['9708'], []], [1, [], []]], 'o bipe vai pro Q, que entregou; o P nao desconta (nao tinha contado)');
    r = await mandar([lote(P, 0, { problemas: 1, retidos: ['9708'] }), com(f, P)], A);
    assert.deepStrictEqual([r.j.fechados_em_outro_lote, await cabecalho(P), await loteDe(9708)], [[{ id: id(f), lote: Q }], [0, ['9708'], []], [Q]], 'o A repete a copia dele: fica sabendo, e nada muda');
    assert.ok(await esperar(() => situacao(9708) === 743515));
    assert.deepStrictEqual(await recibosDe(9708), [[Q]], 'a operacao e a do Q');
    /* duas pessoas: uma reteve com problema, a outra entregou — cada bipe fica no lote dele, e a entrega e de quem entregou */
    const h1 = bipe(9712, '11:02', M + 62 * min), h2 = bipe(9712, '11:03', M + 63 * min, { user: 'bia' });
    await mandar([lote(P, 0, { problemas: 2, retidos: ['9708', '9712'] }), com(h1, P)], A);
    assert.strictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(h2)] }, B)).j.fechados, undefined, 'o P nao entregou: o B pode fechar');
    r = await mandar([lote(Q, 2), com(f, Q), com(h2, Q)], B);
    assert.deepStrictEqual([r.j, await loteDe(9712), (await cabecalho(Q))[0]], [{ ok: true }, [Q], 2], 'a entrega e a do Q');
    /* (Codex #92) RETIDO no P, ENTREGUE no Q, e um terceiro aparelho ainda com a entrega aberta: ela e do Q, nao do P. O terceiro com o
       mesmo bipe do P (que o dedup ja tirou da lista) e com um bipe dele */
    const i1 = bipe(9713, '11:04', M + 63.2 * min), i2 = bipe(9713, '11:05', M + 63.5 * min, { user: 'bia' }), i3 = bipe(9713, '11:06', M + 64 * min, { user: 'eva' });
    const RT = ['9708', '9712', '9713'], S3 = 'lote_ml_' + (M + 75 * min);
    await mandar([lote(P, 0, { problemas: 3, retidos: RT }), com(i1, P)], A);
    await mandar([lote(Q, 3), com(f, Q), com(h2, Q), com(i2, Q)], B);
    assert.deepStrictEqual([await loteDe(9713), (await dados()).filter((x) => x.etiqueta === 'E9713').map((x) => x.ts)], [[Q], [i2.ts]], 'na lista ficou o do Q (o do P saiu pelo dedup)');
    assert.deepStrictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(i3), id(i1)] }, B)).j.fechados, [{ id: id(i3), lote: Q }, { id: id(i1), lote: Q }], 'antes de fechar: e do Q');
    r = await s.pedir('POST', '/despachar', { blingIds: ['9713'], lote: S3, bipes: { 9713: id(i3) } }, B);
    assert.ok(await esperar(() => situacao(9713) === 743515));
    assert.deepStrictEqual(await recibosDe(9713), [[Q]], 'a operacao e a do Q');
    r = await mandar([lote(S3, 2), com(i3, S3), com(i1, S3)], B);
    assert.deepStrictEqual([r.j.fechados_em_outro_lote, await cabecalho(S3), (await cabecalho(Q))[0]], [[{ id: id(i3), lote: Q }, { id: id(i1), lote: Q }], [1, ['9713'], ['9713']], 3], 'o terceiro lote perde o pacote, uma vez');
    /* o bipe retido no P que ja estava FORA da lista (o pacote bipado de novo, outra entrega) e entregue no S4: passa pro S4 */
    const j1 = bipe(9714, '11:05', M + 64.5 * min), j2 = bipe(9714, '13:00', M + 170 * min, { user: 'bia' }), S4 = 'lote_ml_' + (M + 76 * min), S5 = 'lote_ml_' + (M + 172 * min);
    await mandar([lote(P, 0, { problemas: 4, retidos: RT.concat(['9714']) }), com(j1, P)], A);
    await mandar([lote(S5, 1), com(j2, S5)], B);
    /* (Codex #92) os bipes não gravam no meio da troca: nada muda — nem na memória, nem no disco */
    const fora = () => JSON.parse(fs.readFileSync(path.join(pasta, 'scans-fechados-fora.json'), 'utf8')), travados = path.join(pasta, 'shared-scans.json.tmp');
    const valida = async () => (await s.pedir('POST', '/lote/validar', { bipes: [id(j1)] }, B)).j.fechados, antesV = await valida();
    assert.deepStrictEqual(antesV, [{ id: id(j1), lote: S5 }], 'quem ainda o tivesse aberto agora: ja saiu no S5');
    fs.mkdirSync(travados);
    r = await mandar([lote(S4, 1), com(j1, S4)], A);
    assert.deepStrictEqual([r.st, fora()[id(j1)].lote, await cabecalho(S4), await valida()], [500, P, null, antesV], 'o S4 nao entrou: o bipe continua como o P o reteve');
    const W0 = 'lote_ml_' + (M + 21 * min);   /* (o 9703 está no Y, com o b3: este perde o dedup e sairia da lista) */
    r = await mandar([lote(W0, 1), com(bipe(9703, '10:01', M + min), W0)], A);
    assert.deepStrictEqual([r.st, Object.keys(fora()).filter((k) => /_E9703_/.test(k))], [500, []], 'e a protecao do que ia sair da lista volta');
    fs.rmdirSync(travados);
    /* (Codex #92) os bipes gravam, a troca de lote nao: erro — com o 200 o aparelho dava o bipe por recebido */
    const travada = path.join(pasta, 'scans-fechados-fora.json.tmp');
    fs.mkdirSync(travada);
    for (let i = 0; i < 2; i++) {
      r = await mandar([lote(S4, 1), com(j1, S4)], A);
      assert.deepStrictEqual([r.st, r.j.ok, fora()[id(j1)].lote, await valida()], [500, false, P, antesV], 'a troca nao gravou: nao confirma');
    }
    fs.rmdirSync(travada);
    r = await mandar([lote(S4, 1), com(j1, S4)], A);
    assert.deepStrictEqual([r.j, await cabecalho(S4), await loteDe(9714)], [{ ok: true }, [1, [], []], [S5]], 'o disco voltou: o S4 entregou, conta');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(pasta, 'scans-fechados-fora.json'), 'utf8'))[id(j1)].lote, S4, 'e a protecao do bipe diz o lote que entregou');
    assert.deepStrictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(f)] }, B)).j.fechados, [{ id: id(f), lote: Q }]);
    const k1 = bipe(9709, '10:59', M + 59 * min);
    await mandar([lote(P, 0, { problemas: 5, retidos: RT.concat(['9714', '9709']) }), com(k1, P)], A);
    assert.strictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(k1)] }, B)).j.fechados, undefined, 'o bipe que o P so reteve: o B pode fechar com ele');
    /* o contrario: entregue no primeiro e retido no segundo — o segundo nao tinha contado: nao desconta */
    const g = bipe(9709, '11:01', M + 61 * min);
    await mandar([lote(Q, 4), com(f, Q), com(h2, Q), com(i2, Q), com(g, Q)], B);
    const R = 'lote_ml_' + (M + 72 * min);
    await mandar([lote(R, 0, { problemas: 1, retidos: ['9709'] }), com(g, R)], A);
    assert.deepStrictEqual([await loteDe(9709), await cabecalho(R), (await cabecalho(Q))[0]], [[Q], [0, ['9709'], []], 4]);

    /* ═══ 6 — o disco recusa: nada confirmado, nada muda ═══ */
    const antes = await dados();
    const W = 'lote_ml_' + (M + 80 * min);
    fs.mkdirSync(path.join(pasta, 'shared-scans.json.tmp'), { recursive: true });
    r = await mandar([lote(W, 1), com(g, W)], A);
    assert.deepStrictEqual([r.st, r.j.fechados_em_outro_lote, await dados()], [500, undefined, antes], 'erro, sem recibo');
    fs.rmdirSync(path.join(pasta, 'shared-scans.json.tmp'));
    r = await mandar([lote(W, 1), com(g, W)], A);
    assert.deepStrictEqual([r.st, await cabecalho(W)], [200, [0, ['9709'], ['9709']]], 'o disco voltou: agora sim');
    assert.strictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(g)] })).st, 401, 'sem sessao: nao responde');
    /* (Codex #92) o servidor caiu entre as duas gravacoes: a protecao diz "fechado", e o bipe esta ABERTO na lista — a lista manda */
    const z = bipe(9715, '11:30', Date.now() - 5 * min);
    await mandar([z], A);
    await s.parar();
    const arqFora = path.join(pasta, 'scans-fechados-fora.json');
    fs.writeFileSync(arqFora, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(arqFora, 'utf8')), { [id(z)]: { em: Date.now(), lote: W } })));
    s = await T.subir(pasta, { bling }); B = await s.entrar('bia');
    assert.deepStrictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(z), id(g)] }, B)).j.fechados, [{ id: id(g), lote: Q }], 'o aberto continua aberto');
    fim = true;
    console.log('OK bipe-de-um-lote-so');
  } finally { s.parar(); }
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
