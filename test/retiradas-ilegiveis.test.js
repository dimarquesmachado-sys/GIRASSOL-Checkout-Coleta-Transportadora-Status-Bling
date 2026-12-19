'use strict';
/* test/retiradas-ilegiveis.test.js — AS RETIRADAS QUE NÃO DERAM PRA LER NÃO VIRAM "NENHUMA RETIRADA" (19/12 — auditoria do Codex
   A216: "um erro ao ler as retiradas desativa a proteção contra cópia antiga").
   O caso do Codex: "Se o arquivo existe mas a leitura falha no reinício, a tabela de retiradas vira vazia. O aparelho antigo
   pode reenviar o bipe. A próxima retirada bem-sucedida grava uma tabela nova sobre o arquivo recuperável."
   O teste pedido: "Gravar duas retiradas, injetar uma falha de leitura só no reinício, publicar a cópia anterior e registrar
   uma terceira retirada. Conferir a proteção das três identidades após novo reinício."
   O aceite: "Distinguir primeira execução de leitura impossível. Sinalizar indisponibilidade, preservar o arquivo e suspender
   apenas as decisões dependentes até recuperar todas as retiradas."
   Aqui, o server.js DE VERDADE (processo à parte, disco numa pasta temporária):
     1. primeira execução (o arquivo não existe): tudo normal;
     2. o caso do Codex — duas retiradas; no reinício o arquivo existe e não dá pra ler: o /health diz, e TUDO que depende
        das retiradas espera (503): o download, os envios (a cópia antiga do bipe NÃO entra; a retirada nova NÃO é gravada
        por cima), o "foi retirado?" antes do lote, o despacho e o "foi expedido?" do Mover. O arquivo fica como estava;
     3. a leitura volta: a cópia antiga é barrada, o bipe retirado que estava no disco dos bipes sai da memória, a terceira
        retirada entra — e depois de outro reinício as TRÊS identidades continuam protegidas;
     4. conteúdo que não é a tabela (lixo, uma lista) também é "não deu pra ler" — não vira tabela vazia;
     5. o despacho (com o Bling de mentira): a fila não manda nada, o plano B e o /despachar esperam — e voltam sozinhos. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('./_servidor.js');
const D = require('./_despacho.js');
const DESPACHADO = D.DESPACHADO;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const pastas = [];
  const nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  const pasta = nova();
  let s = await T.subir(pasta), outro = null;
  let fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    let A = await s.entrar('ana'), B = await s.entrar('bia');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const bipe = (etiqueta, numero, time, ts, extra) => Object.assign({ etiqueta, mkt: 'ml', date: hoje, time, ts, user: 'bia', numero: String(numero) }, extra || {});
    const id = (b) => 'S_' + b.etiqueta + '_' + b.date + '_' + b.time + '|' + b.ts;
    const scn = (t, corpo) => s.pedir('POST', '/sync/scans', corpo, t);
    const saude = async () => (await s.pedir('GET', '/health')).j.retiradas_indisponiveis;
    const etqs = async (t) => (await s.pedir('GET', '/sync/data', undefined, t)).j.scans.filter((x) => x.tipo !== 'lote').map((x) => x.etiqueta).sort();
    const validar = async (t, ids) => (await s.pedir('POST', '/lote/validar', { bipes: ids }, t)).j.retirados;
    const reiniciar = async () => { await s.parar(); s = await T.subir(pasta); A = await s.entrar('ana'); B = await s.entrar('bia'); };
    const arquivo = path.join(pasta, 'scans-retirados.json'), guardado = arquivo + '.guardado', bipesNoDisco = path.join(pasta, 'shared-scans.json');
    const espera503 = (r, oQue) => assert.deepStrictEqual([r.st, !!(r.j && r.j.ok), r.j && r.j.retiradas_indisponiveis], [503, false, true], oQue + ' tem que ESPERAR (503) enquanto as retiradas não são lidas: ' + JSON.stringify(r));

    /* ═══ 1 — primeira execução: o arquivo não existe, e isso é normal ═══ */
    assert.deepStrictEqual([fs.existsSync(arquivo), await saude()], [false, false], 'sem o arquivo (primeira execução) as retiradas estão disponíveis: tabela vazia');
    const R1 = bipe('Q1', 8801, '10:00', 1000), R2 = bipe('Q2', 8802, '10:01', 2000), R3 = bipe('Q3', 8803, '10:02', 3000);
    let r = await scn(B, { scans: [R1, R2, R3], removedKeys: [] });
    assert.deepStrictEqual([r.st, await etqs(A)], [200, ['Q1', 'Q2', 'Q3']], 'os três bipes entram');

    /* ═══ 2 — o caso do Codex: duas retiradas gravadas; no reinício o arquivo EXISTE e não dá pra ler ═══ */
    r = await scn(A, { scans: [], retiradas: [id(R1), id(R2)] });
    assert.deepStrictEqual(r.j.retiradas_recibo.map((x) => x.estado), ['retirada', 'retirada'], 'as duas retiradas guardadas');
    const conteudo = fs.readFileSync(arquivo, 'utf8');
    await s.parar();
    fs.renameSync(arquivo, guardado); fs.mkdirSync(arquivo);   /* (a falha de leitura só no reinício: no lugar do arquivo há uma pasta — ler dá erro) */
    /* e o disco dos bipes ainda tem a cópia do R1 (a gravação dos bipes tinha falhado depois de a retirada ir pro disco) */
    fs.writeFileSync(bipesNoDisco, JSON.stringify(JSON.parse(fs.readFileSync(bipesNoDisco, 'utf8')).concat([R1])));
    s = await T.subir(pasta); A = await s.entrar('ana'); B = await s.entrar('bia');
    const ind = await saude();
    assert.ok(ind && typeof ind === 'object' && ind.motivo && ind.desde, 'Codex A216: o arquivo existe e não deu pra ler — o /health DIZ (antes: a tabela virava vazia em silêncio): ' + JSON.stringify(ind));
    assert.ok(/EXISTEM no disco e não puderam ser lidas/.test(s.saida()), 'e fica dito no log');
    espera503(await s.pedir('GET', '/sync/data', undefined, A), 'o download');
    espera503(await scn(B, { scans: [R2], removedKeys: [] }), 'o envio com a CÓPIA ANTIGA do bipe retirado (antes ela entrava: nada a barrava)');
    espera503(await scn(A, { scans: [], retiradas: [id(R3)] }), 'a retirada nova (antes era gravada numa tabela nova, por cima do arquivo que ainda dava pra recuperar)');
    espera503(await s.pedir('POST', '/sync/packages', { packages: [{ blingId: 8803, numero: '8803', etiqueta: 'Q3', mkt: 'ml', status: 'pendente', date: hoje }] }, A), 'o envio dos pacotes');
    espera503(await s.pedir('POST', '/lote/validar', { bipes: [id(R1)] }, B), 'o "esse bipe foi retirado?" antes de fechar o lote');
    espera503(await s.pedir('POST', '/despachar', { blingIds: ['8803'] }, B), 'o despacho');
    r = await s.pedir('GET', '/info/expedido?ids=8801&k=' + T.ADMIN_KEY);
    assert.deepStrictEqual([r.st, r.j && r.j.ok, r.j && r.j.retiradas_indisponiveis], [503, false, true], 'o "foi expedido?" do Mover não tem resposta confiável: 503 (ele trata como "não sei")');
    assert.strictEqual((await s.pedir('GET', '/info/expedido?k=' + T.ADMIN_KEY)).st, 400, '(a conferência da chave pelo /info/expedido sem ids segue respondendo 400)');
    { const bk = (await s.pedir('GET', '/admin/backup?k=' + T.ADMIN_KEY)).j;
      assert.deepStrictEqual([bk.scansRetirados, bk.scansRetiradosIndisponiveis], [null, true], 'o backup tirado nessa hora NÃO diz "nenhuma retirada": vai nulo, com o aviso'); }
    /* o arquivo fica como estava: nada foi gravado por cima, nem um temporário */
    assert.deepStrictEqual([fs.statSync(arquivo).isDirectory(), fs.readdirSync(arquivo), fs.existsSync(arquivo + '.tmp'), fs.readFileSync(guardado, 'utf8') === conteudo], [true, [], false, true],
      'NADA foi gravado por cima do que não deu pra ler (antes, a retirada seguinte gravava uma tabela nova)');

    /* ═══ 3 — a leitura volta: a proteção volta inteira, sozinha ═══ */
    fs.rmdirSync(arquivo); fs.renameSync(guardado, arquivo);
    await espera(1100);   /* (a leitura é tentada de novo no máximo uma vez por segundo) */
    r = await scn(B, { scans: [R2], removedKeys: [] });
    assert.deepStrictEqual([r.st, r.j && r.j.ok, await saude()], [200, true, false], 'voltou a ler: o envio é aceito e o /health volta ao normal');
    assert.deepStrictEqual(await etqs(A), ['Q3'], 'a cópia antiga do Q2 foi BARRADA, e o Q1 que tinha ficado no disco dos bipes saiu da memória (a limpeza de quando o servidor sobe, agora que há tabela)');
    assert.ok(/voltaram a ser lidas/.test(s.saida()), 'e fica dito no log');
    r = await scn(A, { scans: [], retiradas: [id(R3)] });
    assert.deepStrictEqual(r.j.retiradas_recibo, [{ id: id(R3), estado: 'retirada' }], 'a terceira retirada é guardada');
    { const bk = (await s.pedir('GET', '/admin/backup?k=' + T.ADMIN_KEY)).j;
      assert.deepStrictEqual([Object.keys(bk.scansRetirados).sort(), bk.scansRetiradosIndisponiveis], [[id(R1), id(R2), id(R3)].sort(), false], 'e o backup volta a levar as retiradas'); }
    await reiniciar();
    assert.deepStrictEqual([(await validar(B, [id(R1), id(R2), id(R3)])).sort(), Object.keys(JSON.parse(fs.readFileSync(arquivo, 'utf8'))).sort(), await etqs(A)], [[id(R1), id(R2), id(R3)].sort(), [id(R1), id(R2), id(R3)].sort(), []],
      'depois de novo reinício: as TRÊS identidades continuam protegidas (as duas de antes não foram perdidas)');
    r = await scn(B, { scans: [R1, R2, R3], removedKeys: [] });
    assert.deepStrictEqual([r.st, await etqs(A)], [200, []], 'e a cópia antiga dos três não volta');

    /* ═══ 4 — o conteúdo que não é a tabela (lixo; uma lista) também é "não deu pra ler" ═══ */
    for (const [lixo, oQue] of [['{"S_x', 'o arquivo cortado'], ['[1,2]', 'uma lista no lugar da tabela'], ['null', 'null']]) {
      const bom = fs.readFileSync(arquivo, 'utf8');
      await s.parar();
      fs.writeFileSync(arquivo, lixo);
      s = await T.subir(pasta); A = await s.entrar('ana'); B = await s.entrar('bia');
      assert.ok(await saude(), oQue + ': indisponível (antes virava tabela vazia)');
      espera503(await scn(B, { scans: [R1], removedKeys: [] }), oQue + ': o envio');
      assert.strictEqual(fs.readFileSync(arquivo, 'utf8'), lixo, oQue + ': o arquivo fica como está');
      fs.writeFileSync(arquivo, bom);
      await espera(1100);
      assert.deepStrictEqual([(await scn(B, { scans: [R1], removedKeys: [] })).st, await saude(), await etqs(A)], [200, false, []], oQue + ': consertado o arquivo, volta sozinho — e a cópia antiga continua barrada');
    }
    await s.parar();

    /* ═══ 5 — O DESPACHO espera também: a fila guardada não manda nada, o plano B e o /despachar respondem "tente de novo" ═══ */
    {
      const { montar } = D.criar(() => { const p = nova(); if (pastas.length % 2 === 0) fs.mkdirSync(path.join(p, 'scans-retirados.json')); return p; });   /* (a 1ª pasta que o montar pede é o disco: lá, o arquivo das retiradas é uma pasta) */
      const Bd = await montar({ pedidos: { 5001: 24, 5002: 24, 5003: 24 } }, { despacho: { fila: [{ id: '5001', tentativas: 0, em: Date.now() }], falhas: [] } });
      outro = Bd.sv;
      const discoD = pastas[pastas.length - 2];
      assert.ok(fs.statSync(path.join(discoD, 'scans-retirados.json')).isDirectory() && (await Bd.sv.pedir('GET', '/health')).j.retiradas_indisponiveis, '(o servidor do despacho subiu sem conseguir ler as retiradas)');
      await espera(6000);   /* (a retomada da fila guardada roda 5 s depois de o servidor subir) */
      let f = await Bd.fila();
      assert.deepStrictEqual([f.pendentes, Bd.doPedido(5001), Bd.noBling(5001)], [1, [], 24], 'a fila guardada NÃO despacha sem as retiradas lidas: nem lê o pedido no Bling (cada entrada é conferida contra elas)');
      assert.ok(/Fila de despacho adiada: as retiradas de bipe não puderam ser lidas/.test(Bd.sv.saida()), 'e fica dito no log');
      let pb = await Bd.planoB(5002, false, 'lote_ml_1');
      assert.deepStrictEqual([pb.st, pb.j && pb.j.retiradas_indisponiveis, pb.j && pb.j.pendente, Bd.doPedido(5002), Bd.noBling(5002)], [503, true, true, [], 24], 'o plano B (o PATCH pelo app) espera: 503, sem ler e sem mudar o pedido');
      const dp = await Bd.pedirComo('POST', '/despachar', { blingIds: ['5003'] });
      assert.deepStrictEqual([dp.st, dp.j && dp.j.retiradas_indisponiveis], [503, true], 'o /despachar espera (o aparelho guarda o despacho e manda de novo)');
      /* a leitura volta: o despacho segue sozinho */
      fs.rmdirSync(path.join(discoD, 'scans-retirados.json'));
      fs.writeFileSync(path.join(discoD, 'scans-retirados.json'), '{}');
      await espera(1100);
      await Bd.despachar(['5003']);
      f = await Bd.ate((x) => x.pendentes === 0, 'a fila esvaziar depois que as retiradas voltaram');
      assert.deepStrictEqual([Bd.noBling(5001), Bd.noBling(5003)], [DESPACHADO, DESPACHADO], 'voltou a ler: o que estava guardado na fila e o envio novo são despachados');
      pb = await Bd.planoB(5002, false, 'lote_ml_1');
      assert.notStrictEqual(pb.st, 503, 'e o plano B volta a ser atendido: ' + JSON.stringify(pb));
    }

    fim = true;
    console.log('ok — as retiradas que não deram pra ler (Codex A216): a primeira execução é normal; arquivo que existe e não se lê (erro de leitura, lixo, lista) deixa as retiradas INDISPONÍVEIS — o /health diz, nada é gravado por cima, e o download, os envios, o "foi retirado?", o despacho (fila, plano B, /despachar) e o "foi expedido?" esperam; a leitura voltou, volta tudo sozinho: a cópia antiga é barrada, o bipe retirado sai da memória e as três identidades seguem protegidas depois do reinício');
  } finally {
    await s.parar(); if (outro) await outro.parar();
    for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } }
  }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
