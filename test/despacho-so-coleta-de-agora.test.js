'use strict';
/* test/despacho-so-coleta-de-agora.test.js — O DESPACHO SO SAI DA COLETA DE AGORA (15/12 — item E1 da conferencia do Codex: fichas
   A195, A202, A217 e A229). O server.js DE VERDADE com o Bling DE MENTIRA (test/_despacho.js). Aceite do Codex: "bipe aberto de outra
   coleta, pedido reaberto no mesmo dia e copia antiga da fila nao geram PATCH".
     · A195 — o bipe A e retirado, o pacote e bipado de novo (B) e fica ABERTO; o aparelho atrasado fecha o lote com a copia velha de A:
       o bipe com lote ja era recusado, mas o "coletado" do mesmo fechamento pegava, e a reconciliacao (sem lote) de outro aparelho
       mandava o PATCH. Agora o "coletado" espera o bipe FECHADO do pacote, e a reconciliacao do pacote conhecido so passa com a coleta
       fechada aqui (pendente, sem ler o Bling, pela fila e pelo plano B). Fechado o lote do bipe novo: despacha, uma vez;
     · A202 — despachado (ou ja em Despachado quando a fila leu: a resposta do PATCH que se perdeu), o Mover reabre o pedido no mesmo dia:
       a reconciliacao do MESMO lote (com o lote, sem o lote, pelo plano B, depois de reiniciar) nao repete o PATCH — o recibo da
       operacao. Uma coleta NOVA (outro bipe fechado em outro lote) despacha e tem o recibo dela;
     · A217 — a fila se recuperava do .bak (a versao anterior), de antes da invalidacao: a entrada voltava e despachava. Agora as decisoes
       vao tambem pra um arquivo a parte: a entrada que uma decisao ja consumiu sai sem PATCH. Sem as decisoes, a entrada recuperada fica
       DUVIDOSA (sem PATCH, com o alerta na rota admin) ate uma coleta nova do pedido. Sem ler nem o principal nem o .bak: os dois sao
       guardados a parte (.ilegivel-*) e o alerta fica na rota admin;
     · A229 — o aparelho atrasado (com a copia "pendente") ve o pedido sumir de Verificado porque OUTRO ja o coletou: a baixa por ausencia
       nao apaga o coletado (nem o com problema, nem o pendente com bipe fechado) — o pendente sem bipe sai como sempre. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('./_servidor.js');
const D = require('./_despacho.js');

const DESPACHADO = D.DESPACHADO;
(async () => {
  const pastas = [];
  const nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let B = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const { montar } = D.criar(nova);
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const pacote = (id, etiqueta, extra) => Object.assign({ blingId: id, numero: String(id), etiqueta, mkt: 'ml', status: 'pendente', date: hoje }, extra || {});
    const bipe = (etiqueta, numero, time, ts, extra) => Object.assign({ etiqueta, mkt: 'ml', date: hoje, time, ts, user: 'ana', numero }, extra || {});
    const id = (b) => 'S_' + b.etiqueta + '_' + b.date + '_' + b.time + '|' + b.ts;
    const coletado = (col) => ({ status: 'coletado', colT: '10:30', colTs: col });
    const loteDe = (col) => 'lote_ml_' + (col + 2);   /* (o lote nasce no mesmo toque que poe o coletado no pacote) */
    const pac = (lista, mais) => B.pedirComo('POST', '/sync/packages', Object.assign({ packages: lista }, mais || {}));
    const scans = (lista, mais) => B.pedirComo('POST', '/sync/scans', Object.assign({ scans: lista, removedKeys: [] }, mais || {}));
    const info = async (pid) => (await B.pedirComo('GET', '/info/expedido?ids=' + pid + '&k=' + T.ADMIN_KEY)).j.pedidos[String(pid)];
    const enviar = async (corpo) => { await espera(1100); const r = await B.pedirComo('POST', '/despachar', corpo); assert.strictEqual(r.st, 200, JSON.stringify(r)); return r.j; };
    const patches = (pid) => B.doPedido(pid).filter((c) => /^PATCH/.test(c)).length;

    /* ═══ A195 — o bipe ABERTO de outra coleta nao libera o despacho da coleta recusada ═══ */
    B = await montar({ pedidos: { 7001: 24, 7002: 24, 7004: 24, 7005: 24, 7006: 24, 7007: 24 } });
    await pac([pacote(7001, 'E1')], { confirmado: true, idsBling: [7001] });
    const X = bipe('E1', '7001', '10:00', 1000), Y = bipe('E1', '7001', '10:01', 61000);
    await scans([X]);
    await scans([], { retiradas: [id(X)] });   /* (o aparelho A tira o bipe) */
    await scans([Y]);                          /* (bipado de novo — e o lote dele ainda esta aberto) */
    const col1 = Date.now(), L1 = loteDe(col1);
    let r = await scans([Object.assign({}, X, { loteId: L1 })]);   /* (o aparelho atrasado fecha o lote com a copia velha) */
    assert.deepStrictEqual(r.j.recusados_no_lote, [id(X)], 'a copia com lote do bipe retirado nao entra');
    r = await pac([pacote(7001, 'E1', coletado(col1))]);
    assert.deepStrictEqual([r.j.coleta_esperando_bipe, (await info(7001)).coletado], [['7001'], false], 'o "coletado" do fechamento recusado nao pega (espera o bipe fechado)');
    r = await enviar({ blingIds: ['7001'], lote: L1, bipes: { 7001: id(X) } });
    assert.deepStrictEqual([r.total, r.recusados], [0, [{ id: '7001', motivo: 'retirado' }]], 'o despacho do lote velho: recusado');
    B.zerar();
    r = await enviar({ blingIds: ['7001'], reconciliacao: true });
    assert.deepStrictEqual([r.total, (r.pendentes || []).map((x) => x.id)], [0, ['7001']], 'a reconciliacao sem lote: pendente (sem a coleta fechada aqui)');
    r = await B.planoB(7001, true);
    assert.deepStrictEqual([r.st, r.j.recusado, r.j.pendente_coleta], [409, true, true], 'o plano B da reconciliacao: recusado sem ler');
    r = await enviar({ blingIds: ['7001'], reconciliacao: true, lote: L1 });
    assert.deepStrictEqual(r.total, 0, 'nem dizendo o lote velho');
    await espera(1500);
    assert.deepStrictEqual([B.doPedido(7001), (await B.fila()).pendentes, B.noBling(7001)], [[], 0, 24], 'nenhuma leitura, nenhum PATCH, nada na fila');
    /* fechado o lote do bipe NOVO: o coletado pega, e a reconciliacao (sem lote) leva o lote dele — despacha uma vez */
    const col2 = Date.now(), L2 = loteDe(col2);
    await scans([Object.assign({}, Y, { loteId: L2 })]);
    await pac([pacote(7001, 'E1', coletado(col2))]);
    assert.strictEqual((await info(7001)).coletado, true, 'o coletado do fechamento de verdade pega');
    r = await enviar({ blingIds: ['7001'], reconciliacao: true });
    assert.deepStrictEqual([r.total, r.pendentes], [1, undefined], 'agora a reconciliacao vai');
    await B.ate((f) => f.pendentes === 0 && B.noBling(7001) === DESPACHADO, 'o 7001 despachar');
    assert.deepStrictEqual([patches(7001), (await B.fila()).recibos >= 1], [1, true], 'um PATCH, com recibo');

    /* (Codex #44) o "coletado" que espera o bipe e DURAVEL: o /sync/packages chega, o servidor reinicia, e o bipe fechado chega depois */
    await pac([pacote(7009, 'E9')], { confirmado: true, idsBling: [7009] });
    const col9 = Date.now();
    r = await pac([pacote(7009, 'E9', coletado(col9))]);
    assert.deepStrictEqual(r.j.coleta_esperando_bipe, ['7009']);
    await B.reiniciar();
    await scans([bipe('E9', '7009', '10:40', 7000, { loteId: loteDe(col9) })]);
    assert.strictEqual((await info(7009)).coletado, true, 'depois do restart, o bipe fechado reaplica a coleta guardada');

    /* (Codex #44) dois aparelhos com coletas do mesmo pedido esperando o bipe: a copia VELHA que chega depois nao apaga a nova */
    await pac([pacote(7010, 'E10')], { confirmado: true, idsBling: [7010] });
    const colB = Date.now(), colA = colB - 3600000;
    await pac([pacote(7010, 'E10', coletado(colB))]);
    await pac([pacote(7010, 'E10', coletado(colA))]);
    await scans([bipe('E10', '7010', '10:50', 7100, { loteId: loteDe(colB) })]);
    r = await info(7010);
    assert.deepStrictEqual([r.coletado, r.coletado_em], [true, new Date(colB).toISOString()], 'o bipe da coleta NOVA reaplica a coleta nova');
    /* (Codex #44) a coleta guardada so sai do disco depois de o pacote coletado gravar */
    await pac([pacote(7011, 'E11')], { confirmado: true, idsBling: [7011] });
    const col11 = Date.now();
    await pac([pacote(7011, 'E11', coletado(col11))]);
    const pastaA = B.sv.pasta, travaPac = path.join(pastaA, 'shared-packages.json.tmp');
    fs.mkdirSync(travaPac);   /* (a gravacao dos pacotes passa a falhar) */
    await scans([bipe('E11', '7011', '10:55', 7200, { loteId: loteDe(col11) })]);
    const guardadas = JSON.parse(fs.readFileSync(path.join(pastaA, 'coletas-adiadas.json'), 'utf8'));
    assert.ok(guardadas['7011'], 'o pacote nao gravou: a coleta continua guardada no disco');
    fs.rmdirSync(travaPac);
    await B.reiniciar();
    await scans([]);   /* (o proximo envio de bipes reaplica o que esta guardado) */
    assert.strictEqual((await info(7011)).coletado, true, 'depois do restart, a coleta guardada volta e pega');

    /* ═══ A202 — o pedido reaberto no mesmo dia nao repete o despacho da mesma operacao ═══ */
    await pac([pacote(7002, 'E2')], { confirmado: true, idsBling: [7002] });
    const col3 = Date.now(), L3 = loteDe(col3), Z = bipe('E2', '7002', '11:00', 2000, { loteId: L3 });
    await scans([Z]); await pac([pacote(7002, 'E2', coletado(col3))]);
    await enviar({ blingIds: ['7002'], lote: L3, bipes: { 7002: id(Z) } });
    await B.ate((f) => f.pendentes === 0 && B.noBling(7002) === DESPACHADO, 'o 7002 despachar');
    B.roteiro({ pedidos: { 7002: 24 } });   /* (o Mover reabriu e conferiu de novo: Verificado) */
    B.zerar();
    r = await enviar({ blingIds: ['7002'], reconciliacao: true, lote: L3, bipes: { 7002: id(Z) } });
    assert.deepStrictEqual([r.total, r.ja_despachados], [0, ['7002']], 'a reconciliacao do mesmo lote: ja despachada');
    r = await enviar({ blingIds: ['7002'], reconciliacao: true });
    assert.deepStrictEqual([r.total, r.ja_despachados], [0, ['7002']], 'sem o lote: o do bipe fechado aqui — ja despachada');
    r = await enviar({ blingIds: ['7002'], lote: L3 });
    assert.deepStrictEqual([r.total, r.ja_despachados], [0, ['7002']], 'o mesmo envio de novo: ja despachado');
    r = await B.planoB(7002, false, L3);
    assert.deepStrictEqual([r.st, r.j.recibo], [200, true], 'o plano B do mesmo lote: resolvido pelo recibo');
    r = await B.planoB(7002, true);
    assert.deepStrictEqual([r.st, r.j.recibo], [200, true], 'o plano B da reconciliacao: tambem');
    await B.reiniciar();
    r = await enviar({ blingIds: ['7002'], reconciliacao: true });
    assert.deepStrictEqual([r.total, r.ja_despachados], [0, ['7002']], 'depois de reiniciar: o recibo continua');
    await espera(1500);
    assert.deepStrictEqual([B.doPedido(7002), B.noBling(7002)], [[], 24], 'nenhuma leitura, nenhum PATCH');
    /* a coleta NOVA (outro bipe, fechado em outro lote) despacha — e tem o recibo dela */
    const col4 = Date.now(), L4 = loteDe(col4), Z2 = bipe('E2', '7002', '12:00', 3000, { loteId: L4 });
    await scans([Z2]); await pac([pacote(7002, 'E2', coletado(col4))]);
    r = await enviar({ blingIds: ['7002'], lote: L4, bipes: { 7002: id(Z2) } });
    assert.strictEqual(r.total, 1, 'a coleta nova entra na fila');
    await B.ate((f) => f.pendentes === 0 && B.noBling(7002) === DESPACHADO, 'a coleta nova despachar');
    assert.deepStrictEqual(B.doPedido(7002), ['GET', 'PATCH →' + DESPACHADO], 'uma leitura, um PATCH');
    /* a resposta do PATCH se perdeu: a fila le de novo e acha Despachado — e o recibo fica do mesmo jeito */
    await pac([pacote(7006, 'E6')], { confirmado: true, idsBling: [7006] });
    const col6 = Date.now(), L6 = loteDe(col6), W = bipe('E6', '7006', '13:00', 4000, { loteId: L6 });
    await scans([W]); await pac([pacote(7006, 'E6', coletado(col6))]);
    B.roteiro({ pedidos: { 7006: DESPACHADO } });
    await enviar({ blingIds: ['7006'], lote: L6, bipes: { 7006: id(W) } });
    await B.ate((f) => f.pendentes === 0, 'a fila ler o 7006');
    B.roteiro({ pedidos: { 7006: 24 } });
    B.zerar();
    r = await enviar({ blingIds: ['7006'], reconciliacao: true });
    assert.deepStrictEqual([r.total, r.ja_despachados], [0, ['7006']], 'o ja despachado que a fila achou tambem tem recibo');
    await espera(1500);
    assert.deepStrictEqual(B.doPedido(7006), [], 'nenhuma leitura, nenhum PATCH');

    /* ═══ A229 — a baixa por ausencia nao apaga o que outro aparelho ja coletou ═══ */
    await pac([pacote(7004, 'E4'), pacote(7005, 'E5'), pacote(7007, 'E7'), pacote(7008, 'E8')], { confirmado: true, idsBling: [7004, 7005, 7007, 7008] });
    const col7 = Date.now();
    await scans([bipe('E4', '7004', '14:00', 5000, { loteId: loteDe(col7) }), bipe('E7', '7007', '14:01', 5100, { loteId: loteDe(col7) })]);
    await pac([pacote(7004, 'E4', coletado(col7))]);   /* (o 7007: o bipe fechou, o "coletado" ainda nao chegou) */
    r = await pac([pacote(7008, 'E8', coletado(col7))]);   /* (o 7008: o "coletado" chegou antes do bipe fechado — esperando) */
    assert.deepStrictEqual(r.j.coleta_esperando_bipe, ['7008']);
    r = await pac([], { removidos: ['7004', '7005', '7007', '7008'], confirmado: true, idsBling: [] });   /* (o aparelho atrasado, com a copia "pendente") */
    assert.deepStrictEqual([r.j.removidos, (r.j.remocao_recusada || []).sort()], [1, ['7004', '7007', '7008']], 'so o pendente sem bipe sai');
    await scans([bipe('E8', '7008', '14:02', 5200, { loteId: loteDe(col7) })]);
    assert.strictEqual((await info(7008)).coletado, true, 'e o coletado que esperava o bipe pega quando ele chega');
    assert.deepStrictEqual([(await info(7004)).conhecido, (await info(7004)).coletado, (await info(7007)).lote_fechado, (await info(7005)).saiu_da_lista], [true, true, true, true], 'o coletado e o fechado ficam; o pendente saiu como sempre');

    /* ═══ A217 — a copia antiga da fila nao despacha o que foi invalidado ═══ */
    await B.sv.parar();
    B = await montar({ pedidos: { 7101: 9, 7102: 9 } });
    await B.despachar(['7101']);   /* (a tela antiga, sem o lote: so o registro da decisao separa a entrada velha) */
    await B.ate((f) => f.pendentes === 0 && f.falhas.some((x) => x.id === '7101' && x.mudou), 'o 7101 ser invalidado');
    const pasta = B.sv.pasta, principal = path.join(pasta, 'despacho-fila.json');
    assert.ok(JSON.parse(fs.readFileSync(principal + '.bak', 'utf8')).fila.some((x) => x.id === '7101'), '(o .bak ainda tem a entrada)');
    const gerDec = JSON.parse(fs.readFileSync(path.join(pasta, 'despacho-decisoes.json'), 'utf8')).ger;
    await B.sv.parar();
    fs.writeFileSync(principal, '{"fila":[{"id":');   /* (o principal nao le) */
    B.roteiro({ pedidos: { 7101: 24 } });            /* (e o pedido voltou pra Verificado) */
    B.zerar();
    await B.reiniciar();
    await espera(7000);   /* (a retomada da fila roda 5 s depois de subir) */
    let f = await B.fila();
    assert.deepStrictEqual([f.pendentes, f.alerta, B.doPedido(7101), B.noBling(7101)], [0, null, [], 24], 'o .bak recuperado com as decisoes: a entrada invalidada sai, sem PATCH');
    /* (Codex #44) a geracao segue da maior que existe no disco (o .bak e uma atras das decisoes): a gravacao seguinte nao reusa o numero */
    assert.ok(f.geracao >= gerDec && B.noDisco().ger >= gerDec, 'a geracao depois de recuperar (' + f.geracao + '; regravada ' + B.noDisco().ger + ') nao fica atras da das decisoes (' + gerDec + ') — o principal regravado vira o .bak seguinte');
    await B.despachar(['7102'], 'lote_ml_102');
    await B.ate((x) => x.pendentes === 0 && x.falhas.some((y) => y.id === '7102' && y.mudou), 'o 7102 ser invalidado');
    assert.ok(B.noDisco().ger > gerDec, 'a geracao nova (' + B.noDisco().ger + ') passa da que as decisoes ja tinham (' + gerDec + ')');
    /* sem as decisoes tambem: a entrada recuperada fica DUVIDOSA — sem PATCH, com o alerta */
    await B.sv.parar();
    fs.writeFileSync(principal, 'x');
    fs.unlinkSync(path.join(pasta, 'despacho-decisoes.json'));
    fs.writeFileSync(path.join(pasta, 'cancelados-bling.json'), JSON.stringify({ ids: [], em: Date.now() - 2 * 60 * 1000 }));   /* (a lista velha: uma rodada de verdade a leria) */
    B.roteiro({ pedidos: { 7102: 24 } });
    B.zerar();
    await B.reiniciar();
    await espera(7000);
    f = await B.fila();
    assert.deepStrictEqual([f.pendentes, f.duvidosas, !!(f.alerta && /duvidoso/.test(f.alerta.motivo)), B.doPedido(7102), B.chamadas().filter((c) => c === 'GET /pedidos/vendas').length], [1, 1, true, [], 0],
      'duvidosa: parada, com o alerta, sem ler nem PATCH (e so com duvidosas a rodada nem le a lista de cancelados)');
    /* a coleta NOVA do pedido (outro lote) despacha */
    await B.despachar(['7102'], 'lote_ml_103');
    await B.ate((x) => x.pendentes === 0 && B.noBling(7102) === DESPACHADO, 'a coleta nova despachar');
    /* (Codex #44) o recibo do PLANO B nao consome a entrada inteira: ela pode ter ganho outro lote depois (uma coleta nova) — so sai
       com recibo de TODOS os lotes. A copia recuada: a entrada com os lotes A e B; as decisoes: so o recibo de A, pelo plano B */
    await B.sv.parar();
    const t0 = Date.now() - 60000;
    fs.writeFileSync(principal, 'x');
    /* (e a entrada SEM lote — a tela antiga — que a FILA despachou: o recibo da fila consome a entrada inteira, pelo horario) */
    fs.writeFileSync(principal + '.bak', JSON.stringify({ ger: 50, fila: [{ id: '7103', tentativas: 0, ts: t0, lotes: ['lote_ml_A1', 'lote_ml_B1'] }, { id: '7104', tentativas: 0, ts: t0 }], falhas: [], recibos: [] }));
    fs.writeFileSync(path.join(pasta, 'despacho-decisoes.json'), JSON.stringify({ ger: 51, falhas: [], recibos: [{ id: '7103', em: t0 + 1000, via: 'app', lotes: ['lote_ml_A1'] }, { id: '7104', em: t0 + 2000, via: 'fila' }] }));
    B.roteiro({ pedidos: { 7103: 24, 7104: 24 } });
    await B.reiniciar();
    await B.ate((x) => x.pendentes === 0 && B.noBling(7103) === DESPACHADO, 'a coleta B (sem recibo) despachar');
    assert.deepStrictEqual([(await B.fila()).alerta, patches(7103), B.doPedido(7104)], [null, 1, []], 'a coleta B saiu, uma vez, sem alerta; a entrada que a fila ja despachou, nao');
    /* (Codex #44) a entrada SEM lote que a fila achou ja em Despachado: o recibo diz que foi a FILA (ela tirou a entrada inteira) */
    B.roteiro({ pedidos: { 7105: DESPACHADO, 7106: DESPACHADO } });
    await B.despachar(['7105']);
    await B.ate((x) => x.pendentes === 0 && x.recibos > 0, 'a fila achar o 7105 em Despachado');
    await B.despachar(['7106']);   /* (mais gravacoes depois) */
    await B.ate((x) => x.pendentes === 0, 'a fila ler o 7106');
    await B.sv.parar();
    const bakDe = () => JSON.parse(fs.readFileSync(principal + '.bak', 'utf8'));
    const bk = bakDe(); bk.fila = bk.fila.concat([{ id: '7105', tentativas: 0, ts: Date.now() - 120000 }]);   /* (a copia recuada, de quando o 7105 ainda estava na fila) */
    fs.writeFileSync(principal + '.bak', JSON.stringify(bk));
    fs.writeFileSync(principal, 'x');
    B.roteiro({ pedidos: { 7105: 24 } });
    B.zerar();
    await B.reiniciar();
    await espera(7000);
    assert.deepStrictEqual([(await B.fila()).pendentes, B.doPedido(7105)], [0, []], 'o recibo da fila (achou Despachado) consome a entrada recuperada: sem leitura nem PATCH');
    /* (Codex #44) o .bak e SEMPRE a geracao imediatamente anterior: sem conseguir guarda-lo, a gravacao falha (e o aparelho fica sabendo) */
    fs.renameSync(principal + '.bak', principal + '.bak.velho'); fs.mkdirSync(principal + '.bak');   /* (o .bak vira uma pasta: a copia falha) */
    r = await B.pedirComo('POST', '/despachar', { blingIds: ['7107'], lote: 'lote_ml_107' });
    assert.strictEqual(r.st, 500, 'sem o .bak, a fila nao confirma');
    fs.rmdirSync(principal + '.bak'); fs.renameSync(principal + '.bak.velho', principal + '.bak');
    /* (Codex #44) o plano B so confirma com o recibo GRAVADO: o disco recusa, o PATCH sai e o app recebe 503 (pendente); a tentativa
       seguinte (o disco voltou) grava o recibo antes de confirmar — e depois de reiniciar e reabrir o pedido, o mesmo lote nao repete */
    B.roteiro({ pedidos: { 7201: 24 } });
    B.zerar();
    try { fs.unlinkSync(principal + '.tmp'); } catch (e) { /* (a gravacao que falhou na copia do .bak deixou o temporario) */ }
    B.travarDisco(true);
    r = await B.planoB(7201, false, 'lote_ml_201');
    assert.deepStrictEqual([r.st, r.j.pendente, B.noBling(7201)], [503, true, DESPACHADO], 'o PATCH saiu, mas sem o recibo gravado o app nao recebe a confirmacao');
    r = await B.planoB(7201, false, 'lote_ml_201');
    assert.deepStrictEqual([r.st, r.j.pendente], [503, true], 'o disco ainda recusa: segue pendente (sem outro PATCH)');
    B.roteiro({ pedidos: { 7202: DESPACHADO } });
    r = await B.planoB(7202, false);
    assert.deepStrictEqual([r.st, r.j.pendente], [503, true], 'o ja em Despachado tambem so confirma com o recibo gravado');
    B.travarDisco(false);
    r = await B.planoB(7201, false, 'lote_ml_201');
    assert.deepStrictEqual([r.st, r.j.recibo], [200, true], 'o disco voltou: grava o recibo e confirma');
    await B.reiniciar();
    B.roteiro({ pedidos: { 7201: 24 } });   /* (reaberto) */
    r = await B.planoB(7201, false, 'lote_ml_201');
    assert.deepStrictEqual([r.st, r.j.recibo, B.doPedido(7201).filter((c) => /^PATCH/.test(c)).length], [200, true, 1], 'depois de reiniciar e reabrir: o mesmo lote nao repete o PATCH');
    /* (Codex #44) e o /despachar tambem: o "ja despachado" so sai com o recibo no disco — o da fila ficou so na memoria (a gravacao
       falhou depois do PATCH); o mesmo lote de novo grava o recibo antes de responder, e sem gravar responde 500 */
    B.roteiro({ pedidos: { 7203: 24 }, demora: { 7203: 1500 } });
    try { fs.unlinkSync(principal + '.tmp'); } catch (e) { /* (sem temporario velho) */ }
    await B.despachar(['7203'], 'lote_ml_203');
    B.travarDisco(true);   /* (durante a leitura da fila: a gravacao depois do PATCH falha) */
    await B.ate(() => B.noBling(7203) === DESPACHADO, 'a fila despachar o 7203');
    await espera(500);
    assert.ok(!(B.noDisco().recibos || []).some((x) => x.id === '7203'), '(o recibo nao chegou ao disco)');
    r = await B.pedirComo('POST', '/despachar', { blingIds: ['7203'], lote: 'lote_ml_203' });
    assert.strictEqual(r.st, 500, 'o disco ainda recusa: nao confirma');
    B.travarDisco(false);
    B.roteiro({ demora: {} });
    r = await B.pedirComo('POST', '/despachar', { blingIds: ['7203'], lote: 'lote_ml_203' });
    assert.deepStrictEqual([r.st, r.j.ja_despachados, (B.noDisco().recibos || []).some((x) => x.id === '7203')], [200, ['7203'], true], 'o disco voltou: grava o recibo e so entao diz ja despachado');
    /* nem o principal nem o .bak leem: guardados a parte, e o alerta */
    await B.sv.parar();
    fs.writeFileSync(principal, 'x'); fs.writeFileSync(principal + '.bak', 'y');
    await B.reiniciar();
    f = await B.fila();
    const guardados = fs.readdirSync(pasta).filter((n) => /^despacho-fila\.json(\.bak)?\.ilegivel-\d+$/.test(n));
    assert.deepStrictEqual([guardados.length, !!(f.alerta && /não leram/.test(f.alerta.motivo))], [2, true], 'os dois arquivos guardados a parte, e o alerta');

    fim = true;
    console.log('ok — o despacho so sai da coleta de agora: o bipe aberto de outra coleta nao libera o "coletado" nem a reconciliacao; o pedido reaberto no mesmo dia nao repete o PATCH da mesma operacao (recibo, tambem depois de reiniciar e quando a fila achou Despachado), e a coleta nova despacha; a copia antiga da fila nao traz o invalidado (sem as decisoes: duvidosa, com alerta; sem ler nada: arquivos guardados e alerta); e a baixa por ausencia nao apaga o que outro aparelho coletou');
  } finally {
    if (B) await B.sv.parar();
    pastas.forEach((p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } });
  }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
