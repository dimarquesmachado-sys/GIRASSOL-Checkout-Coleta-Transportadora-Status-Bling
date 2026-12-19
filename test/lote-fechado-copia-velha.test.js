'use strict';
/* test/lote-fechado-copia-velha.test.js — O LOTE FECHADO SOBRE A COPIA VELHA (14/12 — revisao do Codex de 14/12, P1 "Um aparelho
   fecha o lote depois de outro ter retirado o pacote").
   O caso dele: o pedido 9801 no lote; o aparelho A tira o pacote (a retirada fica guardada); o B, com a copia velha (o download
   do /sync/data falhou), fecha o lote. A tela do B contava a entrega, o servidor gravava o bipe COM lote, o pedido ia pra fila e
   o Bling recebia o PATCH pra Despachado (743515) — e o /info/expedido (o que o Mover le) dizia expedido, ate depois de reiniciar.
   Aqui, com o server.js DE VERDADE (processo a parte, disco temporario, Bling de mentira):
     · /lote/validar diz, antes de fechar, quais bipes do lote ja foram retirados;
     · /sync/scans recusa a copia COM lote do bipe retirado (e diz qual) — o que ja fechou aqui continua sendo registro;
     · /sync/packages nao aceita o "coletado" do pacote que so tem bipe retirado (o resto do pacote entra);
     · /despachar nao enfileira o pedido do bipe retirado (pela identidade do bipe; sem ela — a tela antiga —, pelo pacote) e
       devolve `recusados`; o plano B (o PATCH pelo proxy) responde 409 `retirado` sem chamar o Bling;
     · bipar de novo (outro bipe) e a "nova acao explicita": esse lote fecha, o coletado pega e o despacho vai;
     · tudo vale depois de reiniciar; e o /info/expedido continua dizendo NAO expedido do retirado. */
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
    const pacote = (id, etiqueta, extra) => Object.assign({ blingId: id, numero: String(id), etiqueta, mkt: 'ml', status: 'pendente', date: hoje }, extra || {});
    const bipe = (etiqueta, numero, time, ts, extra) => Object.assign({ etiqueta, mkt: 'ml', date: hoje, time, ts, user: 'bia', numero }, extra || {});
    const id = (b) => 'S_' + b.etiqueta + '_' + b.date + '_' + b.time + '|' + b.ts;
    const info = async (pid) => (await s.pedir('GET', '/info/expedido?ids=' + pid + '&k=' + T.ADMIN_KEY)).j.pedidos[String(pid)];
    const fila = async () => ((await s.pedir('GET', '/admin/despacho-fila?k=' + T.ADMIN_KEY)).j.fila || []).map((x) => String(x.id)).sort();
    /* o Bling de mentira (test/_preparo.js): os quatro pedidos em Verificado; cada chamada fica anotada */
    fs.writeFileSync(path.join(bling, 'bling.json'), JSON.stringify({ pedidos: { 9801: 24, 9802: 24, 9803: 24, 9804: 24 } }));
    const chamadasBling = () => { try { return fs.readFileSync(path.join(bling, 'bling-chamadas.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { return []; } };
    const patchesDe = (pid) => chamadasBling().filter((c) => c.m === 'PATCH' && c.c.indexOf('/pedidos/vendas/' + pid + '/') === 0).length;
    const situacao = (pid) => JSON.parse(fs.readFileSync(path.join(bling, 'bling.json'), 'utf8')).pedidos[pid];
    const esperar = async (cond, ms) => { const ate = Date.now() + (ms || 8000); while (Date.now() < ate) { if (await cond()) return true; await new Promise((ok) => setTimeout(ok, 100)); } return false; };

    await s.pedir('POST', '/sync/packages', { packages: [pacote(9801, 'E1'), pacote(9802, 'E2'), pacote(9803, 'E3'), pacote(9804, 'E4')], confirmado: true, idsBling: [9801, 9802, 9803, 9804] }, A);
    const X1 = bipe('E1', '9801', '10:00', 1000), X2 = bipe('E2', '9802', '10:01', 1100), X3 = bipe('E3', '9803', '10:02', 1200);
    await s.pedir('POST', '/sync/scans', { scans: [X1, X2, X3], removedKeys: [] }, B);
    /* o A tira o 9801 do lote */
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X1)] }, A);
    assert.strictEqual((await info(9801)).bipado, false, 'retirado');

    /* ═══ 1 — ANTES DE FECHAR: o servidor diz qual bipe do lote ja foi retirado ═══ */
    let r = await s.pedir('POST', '/lote/validar', { bipes: [id(X1), id(X2), id(X3)] }, B);
    assert.deepStrictEqual([r.st, r.j], [200, { ok: true, retirados: [id(X1)] }], 'o B pergunta antes de fechar: o 9801 foi retirado');
    assert.strictEqual((await s.pedir('POST', '/lote/validar', {}, B)).st, 400, 'sem a lista: 400');
    assert.strictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(X1)] })).st, 401, 'sem sessao: nao responde');

    /* ═══ 2 — o B fechou mesmo assim (sem rede na conferencia, a tela antiga): o servidor recusa o que vem da copia velha ═══ */
    const L = 'lote_ml_777', comLote = (b) => Object.assign({}, b, { loteId: L });
    r = await s.pedir('POST', '/sync/scans', { scans: [comLote(X1), comLote(X2), comLote(X3)], removedKeys: [] }, B);
    assert.deepStrictEqual([r.st, r.j], [200, { ok: true, recusados_no_lote: [id(X1)] }], 'a copia COM lote do bipe retirado nao entra — e o aparelho fica sabendo');
    assert.deepStrictEqual([await info(9801), (await info(9802)).lote_fechado], [{ conhecido: true, status: 'pendente', coletado: false, coletado_em: null, bipado: false, lote_fechado: null , retido: false, ciclo: hoje, bipes_de_antes: 0 }, true], 'o 9801 continua fora; o 9802 fechou');
    const ts = Date.now();
    r = await s.pedir('POST', '/sync/packages', { packages: [pacote(9801, 'E1', { status: 'coletado', colT: '10:05', colTs: ts }), pacote(9802, 'E2', { status: 'coletado', colT: '10:05', colTs: ts }), pacote(9803, 'E3', { status: 'coletado', colT: '10:05', colTs: ts, nf: '555' })] }, B);
    assert.deepStrictEqual([r.st, r.j.ok, r.j.coleta_recusada], [200, true, ['9801']], 'o coletado do 9801 (so com bipe retirado) nao pega');
    assert.deepStrictEqual([(await info(9801)).coletado, (await info(9801)).status, (await info(9802)).coletado, (await info(9803)).coletado], [false, 'pendente', true, true], 'o Mover le: o 9801 NAO foi expedido');
    /* o despacho do lote: com a identidade de cada bipe */
    r = await s.pedir('POST', '/despachar', { blingIds: ['9801', '9802', '9803'], lote: L, bipes: { 9801: id(X1), 9802: id(X2), 9803: id(X3) } }, B);
    assert.deepStrictEqual([r.st, r.j.ok, r.j.total, r.j.recusados], [200, true, 2, [{ id: '9801', motivo: 'retirado' }]], 'o 9801 nao vai pra fila: volta em recusados');
    assert.deepStrictEqual((await fila()).filter((x) => x === '9801'), [], 'e nao esta na fila');
    assert.ok(await esperar(() => situacao(9802) === 743515 && situacao(9803) === 743515), 'a fila despachou o 9802 e o 9803 (os do lote que valiam)');
    /* a tela antiga (sem a identidade do bipe): conferido pelo pacote — o dia dele so tem bipe retirado */
    r = await s.pedir('POST', '/despachar', { blingIds: ['9801'], lote: L }, B);
    assert.deepStrictEqual([r.j.total, r.j.recusados], [0, [{ id: '9801', motivo: 'retirado' }]], 'sem a identidade: recusado pelo pacote');
    r = await s.pedir('POST', '/despachar', { blingIds: ['9801'], reconciliacao: true, lote: L }, B);
    assert.deepStrictEqual([r.j.total, r.j.recusados], [0, [{ id: '9801', motivo: 'retirado' }]], 'nem pela reconciliacao');
    /* o plano B (o PATCH pelo proxy): 409 sem chamar o Bling — com e sem a identidade */
    r = await s.pedir('PATCH', '/bling/pedidos/vendas/9801/situacoes/743515?lote=' + L + '&bipe=' + encodeURIComponent(id(X1)), undefined, B);
    assert.deepStrictEqual([r.st, r.j.recusado, r.j.retirado], [409, true, true], 'plano B: recusado');
    r = await s.pedir('PATCH', '/bling/pedidos/vendas/9801/situacoes/743515', undefined, B);
    assert.deepStrictEqual([r.st, r.j.retirado], [409, true], 'plano B sem a identidade: recusado pelo pacote');
    assert.deepStrictEqual([patchesDe(9801), situacao(9801)], [0, 24], 'o Bling nao recebeu PATCH do 9801: continua em Verificado');

    /* ═══ 3 — reiniciar (o deploy do Render): continua recusando ═══ */
    await s.parar();
    s = await T.subir(pasta, { bling });
    A = await s.entrar('ana'); B = await s.entrar('bia');
    r = await s.pedir('POST', '/sync/scans', { scans: [comLote(X1)], removedKeys: [] }, B);
    assert.deepStrictEqual(r.j, { ok: true, recusados_no_lote: [id(X1)] }, 'depois do restart: a copia com lote continua de fora');
    r = await s.pedir('POST', '/sync/packages', { packages: [pacote(9801, 'E1', { status: 'coletado', colT: '10:05', colTs: ts })] }, B);
    assert.deepStrictEqual([r.j.coleta_recusada, (await info(9801)).coletado], [['9801'], false], 'e o coletado tambem');
    r = await s.pedir('POST', '/despachar', { blingIds: ['9801'], lote: L, bipes: { 9801: id(X1) } }, B);
    assert.deepStrictEqual(r.j.recusados, [{ id: '9801', motivo: 'retirado' }]);

    /* ═══ 4 — a NOVA ACAO EXPLICITA: bipar o 9801 de novo (outro bipe) — esse lote fecha, o coletado pega e o despacho vai ═══ */
    const X1b = bipe('E1', '9801', '10:20', 5000);
    assert.deepStrictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(X1b)] }, B)).j.retirados, [], 'o bipe novo nao foi retirado');
    /* (o despacho com a identidade nova passa mesmo antes de o bipe novo chegar ao servidor: e outro bipe) */
    r = await s.pedir('POST', '/despachar', { blingIds: ['9801'], lote: 'lote_ml_778', bipes: { 9801: id(X1b) } }, B);
    assert.deepStrictEqual([r.j.total, r.j.recusados], [1, undefined], 'o despacho do bipe novo passa');
    r = await s.pedir('POST', '/sync/scans', { scans: [Object.assign({}, X1b, { loteId: 'lote_ml_778' })], removedKeys: [] }, B);
    assert.deepStrictEqual(r.j, { ok: true }, 'o bipe novo com lote entra');
    r = await s.pedir('POST', '/sync/packages', { packages: [pacote(9801, 'E1', { status: 'coletado', colT: '10:21', colTs: Date.now() })] }, B);
    assert.deepStrictEqual([r.j.coleta_recusada, (await info(9801)).coletado, (await info(9801)).lote_fechado], [undefined, true, true], 'agora o 9801 foi expedido de verdade');
    assert.ok(await esperar(() => situacao(9801) === 743515), 'e o despacho do bipe novo chegou no Bling');

    /* ═══ 5 — o que NAO muda: o pacote sem retirada nenhuma (e o despacho antes de o bipe chegar, a corrida normal) passa ═══ */
    r = await s.pedir('POST', '/despachar', { blingIds: ['9804'], lote: 'lote_ml_779' }, B);
    assert.deepStrictEqual([r.j.total, r.j.recusados], [1, undefined], 'sem retirada: passa (o bipe ainda pode estar chegando)');
    const col4 = Date.now();
    r = await s.pedir('POST', '/sync/packages', { packages: [pacote(9804, 'E4', { status: 'coletado', colT: '10:30', colTs: col4 })] }, B);
    /* (15/12, item E1: A195) o "coletado" sem o bipe fechado do pacote aqui ESPERA o bipe (nao e recusa: o aparelho nao muda nada) */
    assert.deepStrictEqual([r.j.coleta_recusada, r.j.coleta_esperando_bipe, (await info(9804)).coletado], [undefined, ['9804'], false], 'o coletado dele espera o bipe');
    await s.pedir('POST', '/sync/scans', { scans: [bipe('E4', '9804', '10:29', 5500, { loteId: 'lote_ml_' + (col4 + 3) })   /* (o lote nasce no mesmo toque do coletado) */], removedKeys: [] }, B);
    assert.strictEqual((await info(9804)).coletado, true, 'e pega quando o bipe fechado chega');

    /* ═══ 6 — o bipe que FECHOU num lote aqui antes da retirada chegar (o B fechou primeiro; a retirada do A, de uma copia velha,
       chegou depois): e registro — a retirada nao o desfaz, e o despacho, o coletado e a conferencia dele seguem valendo ═══ */
    await s.pedir('POST', '/sync/packages', { packages: [pacote(9805, 'E5')], confirmado: true, idsBling: [9805] }, A);
    const X5 = bipe('E5', '9805', '10:40', 6000, { loteId: 'lote_ml_780' });
    assert.deepStrictEqual((await s.pedir('POST', '/sync/scans', { scans: [X5], removedKeys: [] }, B)).j, { ok: true });
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X5)] }, A);
    assert.deepStrictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(X5)] }, B)).j.retirados, [], 'fechado aqui antes: nao conta como retirado');
    r = await s.pedir('POST', '/sync/packages', { packages: [pacote(9805, 'E5', { status: 'coletado', colT: '10:41', colTs: Date.now() })] }, B);
    assert.deepStrictEqual([r.j.coleta_recusada, (await info(9805)).coletado], [undefined, true], 'o coletado dele pega');
    r = await s.pedir('POST', '/despachar', { blingIds: ['9805'], lote: 'lote_ml_780', bipes: { 9805: id(X5) } }, B);
    assert.deepStrictEqual([r.j.total, r.j.recusados], [1, undefined], 'e o despacho vai');

    /* ═══ 7 — o coletado recusado nao passa por cima do que o servidor tinha: o A marcou PROBLEMA e tirou o bipe; o "coletado" mais
       novo da copia velha do B nao vira pendente nem coletado — fica o problema ═══ */
    await s.pedir('POST', '/sync/packages', { packages: [pacote(9806, 'E6')], confirmado: true, idsBling: [9806] }, A);
    const X6 = bipe('E6', '9806', '10:50', 7000);
    await s.pedir('POST', '/sync/scans', { scans: [X6], removedKeys: [] }, B);
    await s.pedir('POST', '/sync/packages', { packages: [pacote(9806, 'E6', { status: 'problema', colT: '10:51', colTs: Date.now() - 60000, obs: 'caixa amassada' })] }, A);
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X6)] }, A);
    r = await s.pedir('POST', '/sync/packages', { packages: [pacote(9806, 'E6', { status: 'coletado', colT: '10:55', colTs: Date.now() })] }, B);
    assert.deepStrictEqual([r.j.coleta_recusada, (await info(9806)).status], [['9806'], 'problema'], 'o coletado da copia velha nao apaga o problema que o A marcou');

    /* ═══ 8 — (Codex #42) A FILA: o /despachar enfileirou (com o Bling sem responder, a entrada espera) e SÓ DEPOIS o bipe foi
       retirado. A rodada da fila larga a operação sem PATCH; o plano B que chega com a recusa tira a entrada dela, gravada, antes de
       responder; e a entrada com o bipe de uma coleta NOVA segue ═══ */
    await s.pedir('POST', '/sync/packages', { packages: [pacote(9807, 'E7'), pacote(9808, 'E8'), pacote(9809, 'E9')], confirmado: true, idsBling: [9807, 9808, 9809] }, A);
    const bj = JSON.parse(fs.readFileSync(path.join(bling, 'bling.json'), 'utf8'));
    Object.assign(bj.pedidos, { 9807: 24, 9808: 24, 9809: 24 }); bj.get = 503;   /* (a leitura do pedido falha: a fila espera) */
    fs.writeFileSync(path.join(bling, 'bling.json'), JSON.stringify(bj));
    const X7 = bipe('E7', '9807', '11:00', 8000), X8 = bipe('E8', '9808', '11:01', 8100), X9 = bipe('E9', '9809', '11:02', 8200);
    await s.pedir('POST', '/sync/scans', { scans: [X7, X8, X9], removedKeys: [] }, B);
    r = await s.pedir('POST', '/despachar', { blingIds: ['9807', '9808', '9809'], lote: 'lote_ml_790', bipes: { 9807: id(X7), 9808: id(X8), 9809: id(X9) } }, B);
    assert.deepStrictEqual([r.j.total, r.j.recusados], [3, undefined], 'enfileirados (nenhum retirado ainda)');
    await new Promise((ok) => setTimeout(ok, 600));
    assert.deepStrictEqual((await fila()).filter((x) => /^980[789]$/.test(x)), ['9807', '9808', '9809'], 'esperando na fila (o Bling não respondeu)');
    /* agora o A tira os três; o 9809 é bipado DE NOVO e vai num lote novo */
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X7), id(X8), id(X9)] }, A);
    /* o plano B do 9807 chega com a recusa (antes de qualquer rodada da fila): a entrada dele sai da fila, gravada — a do 9808, não
       (o plano B é de um pedido) */
    r = await s.pedir('PATCH', '/bling/pedidos/vendas/9807/situacoes/743515?lote=lote_ml_790&bipe=' + encodeURIComponent(id(X7)), undefined, B);
    assert.deepStrictEqual([r.st, r.j.retirado, (await fila()).filter((x) => /^980[789]$/.test(x))], [409, true, ['9808', '9809']], 'plano B recusado E a entrada da fila largada');
    const X9b = bipe('E9', '9809', '11:10', 8900);
    r = await s.pedir('POST', '/despachar', { blingIds: ['9809'], lote: 'lote_ml_791', bipes: { 9809: id(X9b) } }, B);
    assert.deepStrictEqual([r.j.total, r.j.recusados], [1, undefined], 'a coleta nova do 9809 passa (e soma na entrada dele)');
    /* o Bling volta: a rodada larga o 9808 sem PATCH, e despacha o 9809 (a coleta nova) */
    bj.get = null; fs.writeFileSync(path.join(bling, 'bling.json'), JSON.stringify(bj));
    await s.pedir('POST', '/despachar', { blingIds: ['9804'], lote: 'lote_ml_792' }, B);   /* (qualquer envio acorda a fila) */
    assert.ok(await esperar(() => situacao(9809) === 743515), 'o 9809 (bipe novo) foi despachado');
    assert.ok(await esperar(async () => (await fila()).filter((x) => /^980[789]$/.test(x)).length === 0), 'a fila ficou sem eles');
    assert.deepStrictEqual([patchesDe(9807), patchesDe(9808), situacao(9807), situacao(9808)], [0, 0, 24, 24], 'o 9807 e o 9808 (bipes retirados) nunca receberam o PATCH');
    /* reiniciar com a entrada no disco: a regra vale da fila gravada (a identidade dos bipes vai junto) */
    bj.get = 503; fs.writeFileSync(path.join(bling, 'bling.json'), JSON.stringify(bj));
    await s.pedir('POST', '/sync/packages', { packages: [pacote(9810, 'E10')], confirmado: true, idsBling: [9810] }, A);
    bj.pedidos[9810] = 24; fs.writeFileSync(path.join(bling, 'bling.json'), JSON.stringify(bj));
    const X10 = bipe('E10', '9810', '11:20', 9100);
    await s.pedir('POST', '/despachar', { blingIds: ['9810'], lote: 'lote_ml_793', bipes: { 9810: id(X10) } }, B);
    await s.pedir('POST', '/sync/scans', { scans: [X10], removedKeys: [] }, B);
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X10)] }, A);
    await s.parar();
    bj.get = null; fs.writeFileSync(path.join(bling, 'bling.json'), JSON.stringify(bj));
    s = await T.subir(pasta, { bling });
    A = await s.entrar('ana'); B = await s.entrar('bia');
    await s.pedir('POST', '/despachar', { blingIds: ['9804'], lote: 'lote_ml_794' }, B);
    assert.ok(await esperar(async () => (await fila()).indexOf('9810') === -1), 'depois do restart: a entrada do bipe retirado sai da fila');
    assert.deepStrictEqual([patchesDe(9810), situacao(9810)], [0, 24], 'sem PATCH');

    /* ═══ 9 — (Codex #42, 2ª revisão) A COLETA ADIADA É DO FECHAMENTO QUE A MANDOU: o "coletado" recusado (o pacote só tinha bipe
       retirado) fica guardado uns minutos — o /sync/packages e o /sync/scans de um fechamento chegam em ordem qualquer. Só o bipe
       novo FECHADO no lote desse fechamento (o lote nasce no mesmo toque do coletado: a hora dele e o colTs diferem de milissegundos)
       o reaplica; o bipe novo ainda ABERTO (a bipagem em andamento) não — nem o fechado num lote de outra hora ═══ */
    await s.pedir('POST', '/sync/packages', { packages: [pacote(9811, 'E11'), pacote(9812, 'E12')], confirmado: true, idsBling: [9811, 9812] }, A);
    const X11 = bipe('E11', '9811', '11:30', 9500), X12 = bipe('E12', '9812', '11:31', 9510);
    await s.pedir('POST', '/sync/scans', { scans: [X11, X12], removedKeys: [] }, B);
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X11), id(X12)] }, A);
    const t11 = Date.now();
    r = await s.pedir('POST', '/sync/packages', { packages: [pacote(9811, 'E11', { status: 'coletado', colT: '11:32', colTs: t11 })] }, B);
    assert.deepStrictEqual([r.j.coleta_recusada, (await info(9811)).coletado], [['9811'], false], 'o coletado da cópia velha: recusado (e guardado)');
    const X11b = bipe('E11', '9811', '11:33', 9600);
    await s.pedir('POST', '/sync/scans', { scans: [X11b], removedKeys: [] }, A);
    assert.deepStrictEqual([(await info(9811)).bipado, (await info(9811)).coletado, (await info(9811)).status], [true, false, 'pendente'], 'bipado de novo, ainda SEM fechar: não vira coletado (o achado do Codex)');
    await s.pedir('POST', '/sync/scans', { scans: [Object.assign({}, X11b, { loteId: 'lote_ml_' + (t11 - 3600000) })], removedKeys: [] }, A);
    assert.deepStrictEqual([(await info(9811)).lote_fechado, (await info(9811)).coletado], [true, false], 'fechado num lote de OUTRA hora: também não (não é o fechamento daquele coletado)');
    /* o coletado sem a hora (colTs vazio, de uma tela antiga) e o bipe novo aberto: também não (o bipe sem lote não "bate" com a hora 0) */
    await s.pedir('POST', '/sync/packages', { packages: [pacote(9813, 'E13')], confirmado: true, idsBling: [9813] }, A);
    const X13 = bipe('E13', '9813', '11:35', 9550);
    await s.pedir('POST', '/sync/scans', { scans: [X13], removedKeys: [] }, B);
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X13)] }, A);
    r = await s.pedir('POST', '/sync/packages', { packages: [pacote(9813, 'E13', { status: 'coletado', colT: '11:36', colTs: null })] }, B);
    assert.deepStrictEqual(r.j.coleta_recusada, ['9813']);
    await s.pedir('POST', '/sync/scans', { scans: [bipe('E13', '9813', '11:37', 9650)], removedKeys: [] }, A);
    assert.deepStrictEqual([(await info(9813)).bipado, (await info(9813)).coletado], [true, false], 'sem a hora do coletado: o bipe aberto não reaplica');
    /* o caso de verdade: o aparelho bipou de novo e fechou — o coletado chegou ANTES do bipe novo (recusado: ainda só o retirado)… */
    const X12b = bipe('E12', '9812', '11:40', 9700), t12 = Date.now();
    r = await s.pedir('POST', '/sync/packages', { packages: [pacote(9812, 'E12', { status: 'coletado', colT: '11:40', colTs: t12 })] }, B);
    assert.deepStrictEqual([r.j.coleta_recusada, (await info(9812)).coletado], [['9812'], false], 'o coletado chegou antes do bipe novo');
    /* …e o bipe novo, fechado no lote daquele toque, chega depois: o coletado guardado é reaplicado */
    await s.pedir('POST', '/sync/scans', { scans: [Object.assign({}, X12b, { loteId: 'lote_ml_' + (t12 + 4) })], removedKeys: [] }, B);
    assert.deepStrictEqual([(await info(9812)).coletado, (await info(9812)).lote_fechado], [true, true], 'o bipe do mesmo fechamento chegou: o coletado vale');

    /* ═══ 10 — (Codex #42, 3ª revisão) A RETIRADA QUE CHEGA DURANTE A LEITURA DO PEDIDO: a fila e o plano B conferem o bipe antes de
       ler o Bling — e a leitura demora. A retirada que chega nesse meio é conferida de novo logo antes de o PATCH sair: ele não sai ═══ */
    const bj10 = JSON.parse(fs.readFileSync(path.join(bling, 'bling.json'), 'utf8'));
    Object.assign(bj10.pedidos, { 9814: 24, 9815: 24, 9816: 24 }); bj10.get = null; bj10.demora = { 9814: 1500, 9815: 1500, 9816: 800 };
    fs.writeFileSync(path.join(bling, 'bling.json'), JSON.stringify(bj10));
    await s.pedir('POST', '/sync/packages', { packages: [pacote(9814, 'E14'), pacote(9815, 'E15'), pacote(9816, 'E16')], confirmado: true, idsBling: [9814, 9815, 9816] }, A);
    const X14 = bipe('E14', '9814', '12:00', 9800), X15 = bipe('E15', '9815', '12:01', 9810), X16 = bipe('E16', '9816', '12:02', 9820);
    await s.pedir('POST', '/sync/scans', { scans: [X14, X15, X16], removedKeys: [] }, B);
    const lendo = (pid) => esperar(() => chamadasBling().some((c) => c.m === 'GET' && c.c === '/pedidos/vendas/' + pid), 10000);
    /* a fila: enfileirado (nenhum retirado), a leitura começa — e a retirada chega durante ela */
    r = await s.pedir('POST', '/despachar', { blingIds: ['9814'], lote: 'lote_ml_800', bipes: { 9814: id(X14) } }, B);
    assert.deepStrictEqual([r.j.total, r.j.recusados], [1, undefined], 'enfileirado');
    assert.ok(await lendo(9814), 'a fila está lendo o 9814 no Bling');
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X14)] }, A);
    assert.ok(await esperar(async () => (await fila()).indexOf('9814') === -1, 10000), 'a fila largou o 9814');
    assert.deepStrictEqual([patchesDe(9814), situacao(9814)], [0, 24], 'a fila: a retirada chegou durante a leitura — o PATCH não saiu (o achado do Codex)');
    /* (18/12, auditoria A346) e saiu NESTE processamento, como desfecho — não como "falha temporária" que a rodada seguinte
       (5 min) limparia: o servidor diz que largou durante a leitura e nunca contou tentativa pra ele */
    assert.ok(/Despacho do #9814 largado da fila: o bipe dele foi retirado em outro aparelho durante a leitura do pedido/.test(s.saida()), 'a entrada saiu no mesmo processamento em que o PATCH foi vetado');
    assert.ok(!/Falha despacho #9814/.test(s.saida()), 'a retirada não é contada como falha temporária do despacho');
    /* o plano B: o PATCH pelo proxy lê o pedido (no veto) — e a retirada chega durante a leitura */
    const planoB = s.pedir('PATCH', '/bling/pedidos/vendas/9815/situacoes/743515?lote=lote_ml_801&bipe=' + encodeURIComponent(id(X15)), undefined, B);
    assert.ok(await lendo(9815), 'o plano B está lendo o 9815 no Bling');
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X15)] }, A);
    r = await planoB;
    assert.deepStrictEqual([r.st, r.j.retirado, patchesDe(9815), situacao(9815)], [409, true, 0, 24], 'o plano B: recusado, sem o PATCH');
    /* o que NÃO muda: sem retirada, a leitura que demora termina no despacho */
    r = await s.pedir('PATCH', '/bling/pedidos/vendas/9816/situacoes/743515?lote=lote_ml_802&bipe=' + encodeURIComponent(id(X16)), undefined, B);
    assert.deepStrictEqual([r.st, situacao(9816)], [200, 743515], 'sem retirada: despachado');

    /* ═══ 11 — (Codex #42, 4ª revisão) O FECHADO AQUI CONTINUA REGISTRO DEPOIS DA RE-BIPAGEM: o bipe fechou no lote; a retirada
       atrasada de outro aparelho chega (não desfaz: é registro); o pacote é bipado e fechado DE NOVO no dia — o dedup fica com o
       mais novo e tira o primeiro da lista. O primeiro, mandado de novo pelo aparelho que o fechou, era recusado no lote (o
       aparelho apagava o registro e descontava a entrega). E na outra ordem: o dedup primeiro, a retirada atrasada depois ═══ */
    await s.pedir('POST', '/sync/packages', { packages: [pacote(9817, 'E17'), pacote(9818, 'E18')], confirmado: true, idsBling: [9817, 9818] }, A);
    const X17 = bipe('E17', '9817', '13:00', 10000, { loteId: 'lote_ml_900' }), Y17 = bipe('E17', '9817', '13:10', 10100, { loteId: 'lote_ml_901' });
    assert.deepStrictEqual((await s.pedir('POST', '/sync/scans', { scans: [X17], removedKeys: [] }, B)).j, { ok: true });
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X17)] }, A);   /* (a retirada atrasada) */
    assert.deepStrictEqual((await s.pedir('POST', '/lote/validar', { bipes: [id(X17)] }, B)).j.retirados, [], 'fechado aqui antes da retirada: registro');
    assert.deepStrictEqual((await s.pedir('POST', '/sync/scans', { scans: [Y17], removedKeys: [] }, B)).j, { ok: true }, 'bipado e fechado de novo no dia');
    r = await s.pedir('POST', '/sync/scans', { scans: [X17, Y17], removedKeys: [] }, B);
    assert.deepStrictEqual(r.j, { ok: true }, 'o primeiro, mandado de novo: NÃO é recusado no lote (o achado do Codex)');
    assert.deepStrictEqual([(await s.pedir('POST', '/lote/validar', { bipes: [id(X17)] }, B)).j.retirados, (await s.pedir('POST', '/despachar', { blingIds: ['9817'], lote: 'lote_ml_900', bipes: { 9817: id(X17) } }, B)).j.recusados],
      [[], undefined], 'nem na conferência, nem no despacho');
    /* a outra ordem: fechado, fechado de novo (o dedup tira o primeiro), e só DEPOIS a retirada atrasada do primeiro */
    const X18 = bipe('E18', '9818', '13:20', 10200, { loteId: 'lote_ml_902' }), Y18 = bipe('E18', '9818', '13:30', 10300, { loteId: 'lote_ml_903' });
    await s.pedir('POST', '/sync/scans', { scans: [X18], removedKeys: [] }, B);
    await s.pedir('POST', '/sync/scans', { scans: [Y18], removedKeys: [] }, B);
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X18)] }, A);
    assert.deepStrictEqual((await s.pedir('POST', '/sync/scans', { scans: [X18, Y18], removedKeys: [] }, B)).j, { ok: true }, 'a retirada atrasada depois do dedup: também não recusa');
    /* e depois de reiniciar (fica no disco) */
    await s.parar();
    s = await T.subir(pasta, { bling });
    A = await s.entrar('ana'); B = await s.entrar('bia');
    assert.deepStrictEqual([(await s.pedir('POST', '/sync/scans', { scans: [X17, X18], removedKeys: [] }, B)).j, (await s.pedir('POST', '/lote/validar', { bipes: [id(X17), id(X18)] }, B)).j.retirados],
      [{ ok: true }, []], 'depois do restart: os dois continuam registro');
    /* (Codex #42, 5ª revisão) A PROTEÇÃO QUE NÃO GRAVOU: o fechado NÃO sai da lista (fica nos bipes, no disco) — antes, ele saía e a
       proteção ficava só na memória: depois de reiniciar, o primeiro era recusado no lote. Voltando a gravar, a próxima sincronização tira */
    await s.pedir('POST', '/sync/packages', { packages: [pacote(9819, 'E19')], confirmado: true, idsBling: [9819] }, A);
    const X19 = bipe('E19', '9819', '13:40', 10400, { loteId: 'lote_ml_904' }), Y19 = bipe('E19', '9819', '13:50', 10500, { loteId: 'lote_ml_905' });
    await s.pedir('POST', '/sync/scans', { scans: [X19], removedKeys: [] }, B);
    const tmpFF = path.join(pasta, 'scans-fechados-fora.json.tmp');
    fs.mkdirSync(tmpFF);   /* (a gravação da proteção falha) */
    assert.deepStrictEqual((await s.pedir('POST', '/sync/scans', { scans: [Y19], removedKeys: [] }, B)).j, { ok: true }, 'fechado de novo, com a proteção sem gravar');
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X19)] }, A);
    await s.parar();
    s = await T.subir(pasta, { bling });
    A = await s.entrar('ana'); B = await s.entrar('bia');
    assert.deepStrictEqual((await s.pedir('POST', '/sync/scans', { scans: [X19, Y19], removedKeys: [] }, B)).j, { ok: true }, 'reiniciado: o primeiro continua registro (ficou na lista, no disco)');
    fs.rmdirSync(tmpFF);
    await s.pedir('POST', '/sync/scans', { scans: [X19, Y19], removedKeys: [] }, B);   /* (voltou a gravar: a proteção vai pro disco e ele sai da lista) */
    assert.ok(JSON.parse(fs.readFileSync(path.join(pasta, 'scans-fechados-fora.json'), 'utf8'))[id(X19)], 'a proteção gravada');
    await s.parar();
    s = await T.subir(pasta, { bling });
    A = await s.entrar('ana'); B = await s.entrar('bia');
    assert.deepStrictEqual([(await s.pedir('POST', '/sync/scans', { scans: [X19], removedKeys: [] }, B)).j, (await s.pedir('POST', '/lote/validar', { bipes: [id(X19)] }, B)).j.retirados], [{ ok: true }, []], 'e reiniciado de novo: registro');
    /* (Codex #42, 6ª revisão) o backup leva os fechados que o dedup tirou — sem eles, o volume recuperado recusava o primeiro no lote */
    const bk = (await s.pedir('GET', '/admin/backup?k=' + T.ADMIN_KEY)).j;
    assert.ok(bk && bk.fechadosFora && bk.fechadosFora[id(X19)] && bk.fechadosFora[id(X17)], 'o /admin/backup leva os bipes fechados que saíram da lista');

    /* ═══ 12 — (Codex #42, 6ª revisão) A ENTRADA ANTIGA DA FILA (sem a identidade dos bipes: a tela antiga, ou gravada antes deste deploy):
       a retirada confirmada depois de enfileirar segura o PATCH — conferida pelo pacote, como o /despachar e o plano B ═══ */
    const bj12 = JSON.parse(fs.readFileSync(path.join(bling, 'bling.json'), 'utf8'));
    Object.assign(bj12.pedidos, { 9820: 24, 9821: 24 }); bj12.demora = { 9820: 1500, 9821: 300 };
    fs.writeFileSync(path.join(bling, 'bling.json'), JSON.stringify(bj12));
    await s.pedir('POST', '/sync/packages', { packages: [pacote(9820, 'E20'), pacote(9821, 'E21')], confirmado: true, idsBling: [9820, 9821] }, A);
    const X20 = bipe('E20', '9820', '14:00', 10600), X21 = bipe('E21', '9821', '14:01', 10610);
    await s.pedir('POST', '/sync/scans', { scans: [X20, X21], removedKeys: [] }, B);
    r = await s.pedir('POST', '/despachar', { blingIds: ['9820'], lote: 'lote_ml_906' }, B);   /* (sem `bipes`: a tela antiga) */
    assert.deepStrictEqual([r.j.total, r.j.recusados], [1, undefined], 'enfileirado sem a identidade');
    assert.ok(await esperar(() => chamadasBling().some((c) => c.m === 'GET' && c.c === '/pedidos/vendas/9820'), 10000), 'a fila está lendo o 9820');
    await s.pedir('POST', '/sync/scans', { scans: [], removedKeys: [], retiradas: [id(X20)] }, A);
    assert.ok(await esperar(async () => (await fila()).indexOf('9820') === -1, 10000), 'a fila largou o 9820');
    assert.deepStrictEqual([patchesDe(9820), situacao(9820)], [0, 24], 'a entrada sem a identidade: a retirada segurou o PATCH (o achado do Codex)');
    /* o que NÃO muda: a entrada antiga com o bipe vivo despacha */
    r = await s.pedir('POST', '/despachar', { blingIds: ['9821'], lote: 'lote_ml_907' }, B);
    assert.ok(await esperar(() => situacao(9821) === 743515, 10000), 'sem retirada: a entrada antiga despacha');

    /* ═══ 13 — (Codex #42, 7ª revisão) A CORREÇÃO DO LOTE SOBREVIVE À CÓPIA VELHA DE OUTRO APARELHO: o lote de 3 foi corrigido pela
       recusa (qtd 2, recusados ['9822']); o aparelho que baixou o lote antes manda a cópia dele (qtd 3, sem recusados) — antes, ela
       trocava o registro inteiro: qtd 3 de volta e a recusa apagada ═══ */
    const lote13 = (extra) => Object.assign({ tipo: 'lote', id: 'lote_ml_950', mkt: 'ml', date: hoje, time: '15:00', qtd: 3, user: 'bia' }, extra || {});
    const doServidor = async () => ((await s.pedir('GET', '/sync/data', undefined, A)).j.scans || []).find((x) => x && x.tipo === 'lote' && x.id === 'lote_ml_950');
    await s.pedir('POST', '/sync/scans', { scans: [lote13()], removedKeys: [] }, B);
    await s.pedir('POST', '/sync/scans', { scans: [lote13({ qtd: 2, recusados: ['9822'], descontados: ['9822'] })], removedKeys: [] }, B);
    await s.pedir('POST', '/sync/scans', { scans: [lote13({ obs: 'caixa amassada' })], removedKeys: [] }, A);   /* (a cópia velha, com uma obs nova) */
    let L13 = await doServidor();
    assert.deepStrictEqual([L13.qtd, L13.recusados, L13.descontados, L13.obs], [2, ['9822'], ['9822'], 'caixa amassada'], 'a cópia velha não desfaz a recusa (e a obs nova dela vale)');
    /* outro aparelho, também da cópia de 3, recusa OUTRO pedido: as duas se somam */
    await s.pedir('POST', '/sync/scans', { scans: [lote13({ qtd: 2, recusados: ['9823'], descontados: ['9823'] })], removedKeys: [] }, A);
    L13 = await doServidor();
    assert.deepStrictEqual([L13.qtd, L13.recusados.slice().sort(), L13.descontados.slice().sort()], [1, ['9822', '9823'], ['9822', '9823']], 'duas recusas de aparelhos diferentes: as duas valem');
    /* a recusa do pacote com problema (não entrou no qtd): não desconta */
    await s.pedir('POST', '/sync/scans', { scans: [lote13({ qtd: 1, recusados: ['9822', '9823', '9824'], descontados: ['9822', '9823'] })], removedKeys: [] }, B);
    await s.pedir('POST', '/sync/scans', { scans: [lote13()], removedKeys: [] }, A);
    L13 = await doServidor();
    assert.deepStrictEqual([L13.qtd, L13.recusados.slice().sort()], [1, ['9822', '9823', '9824']], 'o com problema é recusado sem descontar');
    await s.pedir('POST', '/sync/scans', { scans: [lote13({ qtd: 1, recusados: ['9822', '9823'], descontados: ['9822', '9823'] })], removedKeys: [] }, A);   /* (a cópia que só não tem a do problema) */
    L13 = await doServidor();
    assert.deepStrictEqual([L13.qtd, L13.recusados.slice().sort()], [1, ['9822', '9823', '9824']], 'a cópia sem a recusa do problema não a apaga');
    /* e depois de reiniciar (está no disco) */
    await s.parar();
    s = await T.subir(pasta, { bling });
    A = await s.entrar('ana'); B = await s.entrar('bia');
    await s.pedir('POST', '/sync/scans', { scans: [lote13()], removedKeys: [] }, A);
    assert.strictEqual((await doServidor()).qtd, 1, 'reiniciado: a cópia velha continua sem desfazer');

    /* o que NÃO muda: o bipe retirado que nunca fechou aqui, mandado com lote, continua recusado */
    assert.deepStrictEqual((await s.pedir('POST', '/sync/scans', { scans: [comLote(X1)], removedKeys: [] }, B)).j, { ok: true, recusados_no_lote: [id(X1)] }, 'o da cópia velha continua recusado');

    fim = true;
    console.log('ok — o lote fechado sobre a copia velha: o servidor diz antes de fechar o que foi retirado, recusa o bipe com lote, o coletado e o despacho (fila e plano B) do pacote retirado — tambem depois de reiniciar —, e o bipe novo (a acao explicita) passa');
  } finally { await s.parar(); }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
