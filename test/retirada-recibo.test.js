'use strict';
/* test/retirada-recibo.test.js — O RECIBO DE CADA RETIRADA (19/12 — auditoria do Codex A197: "Cancelar uma bipagem deixa uma
   janela de até um ciclo de sincronização").
   O aparelho passou a mandar a retirada NA HORA do toque, sozinha (`{ scans: [], retiradas: [...] }`), e a guardar a intenção
   até o servidor responder por ELA — e a tela mostra o que houve (test/retirada-na-hora.test.js).
   Aqui, com o server.js DE VERDADE (processo à parte, disco numa pasta temporária, sem internet):
     · o envio só com a retirada tira o bipe aberto, guarda a retirada COM o resumo dele e responde 'retirada' — sem mexer em
       mais nada (os outros bipes ficam); repetido, a mesma resposta;
     · o critério do aceite: fechar no SEGUNDO aparelho logo depois do toque — a conferência do lote (/lote/validar) já diz que
       o bipe foi retirado (antes: só depois do envio de 30 s);
     · a retirada de um bipe que o servidor não tem: 'retirada' (fica guardada: a cópia dele não entra);
     · a retirada que chega TARDE — ESSE bipe já fechou num lote aqui: 'fechado', com o lote; nada é tirado, o pacote continua
       expedido; e também quando o bipe fechado saiu da lista pelo dedup (o pacote fechado de novo no dia);
     · o que não é identidade de bipe: 'invalida' (pro aparelho parar de mandar) — sem recibo pro que nem texto é, nem pro
       texto gigante; a identidade repetida no mesmo envio, um recibo só;
     · a retirada que o disco recusou: 500, SEM recibo (o aparelho manda de novo) — e gravando, 'retirada'. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('./_servidor.js');

(async () => {
  const pasta = T.pastaNova();
  const s = await T.subir(pasta);
  let fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const A = await s.entrar('ana'), B = await s.entrar('bia');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const pacote = (n, etq) => ({ blingId: n, numero: String(n), etiqueta: etq, mkt: 'ml', status: 'pendente', date: hoje });
    const bipe = (etq, n, time, ts, extra) => Object.assign({ etiqueta: etq, mkt: 'ml', date: hoje, time, ts, user: 'bia', numero: String(n) }, extra || {});
    const id = (b) => 'S_' + b.etiqueta + '_' + b.date + '_' + b.time + '|' + b.ts;
    const info = async (pid) => (await s.pedir('GET', '/info/expedido?ids=' + pid + '&k=' + T.ADMIN_KEY)).j.pedidos[String(pid)];
    const mandar = async (t, corpo) => { const r = await s.pedir('POST', '/sync/scans', corpo, t); assert.strictEqual(r.st, 200, JSON.stringify(r.j)); return r.j; };
    const noServidor = async () => (await s.pedir('GET', '/sync/data', undefined, A)).j.scans.filter((x) => x.tipo !== 'lote').map((x) => x.etiqueta + '#' + x.ts + (x.loteId ? '+' + x.loteId : '')).sort();
    const guardada = async (i) => ((await s.pedir('GET', '/admin/backup?k=' + T.ADMIN_KEY)).j.scansRetirados || {})[i];
    const validar = async (t, ids) => (await s.pedir('POST', '/lote/validar', { bipes: ids }, t)).j.retirados;
    await s.pedir('POST', '/sync/packages', { packages: [1, 2, 3, 4, 5].map((n) => pacote(8800 + n, 'R' + n)), confirmado: true, idsBling: [1, 2, 3, 4, 5].map((n) => 8800 + n) }, A);

    /* ═══ 1 — o caso do Codex: o bipe publicado, o X no aparelho A — e o envio SÓ com a retirada ═══ */
    const X = bipe('R1', 8801, '10:00', 1000), V = bipe('R2', 8802, '10:01', 1100);
    await mandar(B, { scans: [X, V], removedKeys: [] });
    assert.deepStrictEqual([await validar(B, [id(X), id(V)]), (await info(8801)).bipado], [[], true], 'antes do toque: o servidor não sabe de retirada nenhuma (o outro aparelho fecharia o lote com o pacote)');
    let r = await mandar(A, { scans: [], retiradas: [id(X)] });
    assert.deepStrictEqual(r, { ok: true, retiradas_recibo: [{ id: id(X), estado: 'retirada' }] }, 'o envio só com a retirada: recibo "retirada"');
    assert.deepStrictEqual([await validar(B, [id(X), id(V)]), await noServidor(), (await info(8801)).bipado, (await info(8802)).bipado], [[id(X)], ['R2#1100'], false, true],
      'Codex A197: logo depois do toque o servidor JÁ diz ao segundo aparelho que o bipe foi retirado (o lote dele não fecha com o pacote) — e o envio só com a retirada não mexeu no outro bipe');
    const g = await guardada(id(X));
    assert.deepStrictEqual([g.por, g.bipe && g.bipe.numero, g.bipe && g.bipe.user], ['ana', '8801', 'bia'], 'a retirada ficou guardada com quem retirou e o resumo do bipe');
    /* repetida (o aparelho manda de novo enquanto o recibo não chega — os dois envios levam a mesma retirada): a mesma resposta */
    assert.deepStrictEqual((await mandar(A, { scans: [], retiradas: [id(X)] })).retiradas_recibo, [{ id: id(X), estado: 'retirada' }], 'de novo: o mesmo recibo');
    assert.deepStrictEqual((await mandar(A, { scans: [V], removedKeys: [], remocoes: [id(X)], retiradas: [id(X)] })).retiradas_recibo, [{ id: id(X), estado: 'retirada' }], 'e junto do envio de sempre (bipes + remoções): também');
    assert.deepStrictEqual(await noServidor(), ['R2#1100']);

    /* ═══ 2 — a retirada de um bipe que o servidor não tem (bipou e cancelou antes de qualquer envio) ═══ */
    const N = bipe('R3', 8803, '10:05', 2000);
    assert.deepStrictEqual((await mandar(A, { scans: [], retiradas: [id(N)] })).retiradas_recibo, [{ id: id(N), estado: 'retirada' }], 'o servidor não tinha: guardada — "retirada"');
    await mandar(B, { scans: [N], removedKeys: [] });
    assert.deepStrictEqual([(await info(8803)).bipado, (await guardada(id(N))).bipe], [false, null], 'e a cópia dele, que chega depois, não entra');

    /* ═══ 3 — A RETIRADA QUE CHEGA TARDE: o outro aparelho já fechou o lote com ESSE bipe ═══ */
    const F = bipe('R4', 8804, '10:10', 3000, { loteId: 'lote_ml_1766150000000' });
    await mandar(B, { scans: [F, { tipo: 'lote', id: 'lote_ml_1766150000000', mkt: 'ml', date: hoje, time: '10:11', qtd: 1 }], removedKeys: [] });
    r = await mandar(A, { scans: [], retiradas: [id(F)] });
    assert.deepStrictEqual(r, { ok: true, retiradas_recibo: [{ id: id(F), estado: 'fechado', lote: 'lote_ml_1766150000000' }] }, 'já fechado num lote aqui: "fechado", com o lote — não "retirada"');
    assert.deepStrictEqual([(await noServidor()).filter((x) => /^R4/.test(x)), (await info(8804)).bipado, await validar(B, [id(F)])], [['R4#3000+lote_ml_1766150000000'], true, []],
      'nada foi tirado: lote fechado é registro (o bipe fica, o pacote continua expedido, e a conferência não o dá por retirado)');
    assert.deepStrictEqual((await mandar(A, { scans: [], retiradas: [id(F)] })).retiradas_recibo, [{ id: id(F), estado: 'fechado', lote: 'lote_ml_1766150000000' }], 'de novo: a mesma resposta');
    /* "fechado" é DESSE bipe (chave + ts): a retirada de OUTRO bipe do mesmo pacote e minuto (que o servidor nunca teve) é "retirada" */
    const viz = bipe('R4', 8804, '10:10', 3050);
    assert.deepStrictEqual([(await mandar(A, { scans: [], retiradas: [id(viz)] })).retiradas_recibo, (await noServidor()).filter((x) => /^R4/.test(x))], [[{ id: id(viz), estado: 'retirada' }], ['R4#3000+lote_ml_1766150000000']],
      'o vizinho de mesma chave, outro ts: "retirada" (não "fechado") — e o fechado continua lá');
    /* o bipe fechado que o DEDUP tirou da lista (o pacote bipado e fechado de novo no dia): continua "fechado", com o lote DELE */
    const F2 = bipe('R4', 8804, '11:00', 3900, { loteId: 'lote_ml_1766153000000' });
    await mandar(B, { scans: [F2], removedKeys: [] });
    assert.deepStrictEqual((await noServidor()).filter((x) => /^R4/.test(x)), ['R4#3900+lote_ml_1766153000000'], '(o dedup ficou com o fechado mais novo)');
    assert.deepStrictEqual((await mandar(A, { scans: [], retiradas: [id(F)] })).retiradas_recibo, [{ id: id(F), estado: 'fechado', lote: 'lote_ml_1766150000000' }], 'o fechado que saiu da lista pelo dedup: "fechado", com o lote dele');

    /* ═══ 4 — o que não é identidade de bipe ═══ */
    const gigante = 'S_' + 'x'.repeat(1200) + '|1', longo = 'S_' + 'y'.repeat(400) + '|1';
    r = await mandar(A, { scans: [], retiradas: ['L_lote_ml_9|0', 'S_a_b_c|abc', longo, gigante, 7, null, { a: 1 }, id(X), id(X), 'S_a_b_c|abc'] });
    assert.deepStrictEqual(r.retiradas_recibo, [{ id: 'L_lote_ml_9|0', estado: 'invalida' }, { id: 'S_a_b_c|abc', estado: 'invalida' }, { id: longo, estado: 'invalida' }, { id: id(X), estado: 'retirada' }],
      'o que não é identidade de bipe: "invalida" (o aparelho para de mandar); sem recibo pro que nem texto é, nem pro texto gigante; a repetida, um recibo só');
    assert.deepStrictEqual(await mandar(A, { scans: [], retiradas: 'S_a_b_c|1' }), { ok: true }, 'o que não é lista: sem recibo');
    assert.deepStrictEqual(await mandar(A, { scans: [V], removedKeys: [] }), { ok: true }, 'o envio sem retirada nenhuma: a resposta de sempre');

    /* ═══ 5 — a retirada que o disco recusou: 500 e SEM recibo; gravando, "retirada" ═══ */
    const D = bipe('R5', 8805, '10:20', 5000);
    await mandar(B, { scans: [D], removedKeys: [] });
    const tmp = path.join(pasta, 'scans-retirados.json.tmp');
    fs.mkdirSync(tmp);   /* (o arquivo temporário virou pasta: a gravação da retirada falha) */
    const r5 = await s.pedir('POST', '/sync/scans', { scans: [], retiradas: [id(D)] }, A);
    assert.deepStrictEqual([r5.st, r5.j && r5.j.ok, r5.j && r5.j.retiradas_recibo, (await info(8805)).bipado, await validar(B, [id(D)])], [500, false, undefined, true, []],
      'o disco recusou a retirada: 500, sem recibo — o bipe fica e ninguém a dá por feita (o aparelho manda de novo)');
    fs.rmdirSync(tmp);
    assert.deepStrictEqual([(await mandar(A, { scans: [], retiradas: [id(D)] })).retiradas_recibo, (await info(8805)).bipado, await validar(B, [id(D)])], [[{ id: id(D), estado: 'retirada' }], false, [id(D)]], 'gravou: "retirada"');

    fim = true;
    console.log('ok — o recibo de cada retirada (Codex A197): o envio só com a retirada tira o bipe e o servidor já diz ao segundo aparelho que ele saiu (o lote não fecha com o pacote); "retirada" pro que ficou guardado, "fechado" (com o lote) pro que chegou tarde — sem tirar nada —, "invalida" pro que não é bipe; o que o disco recusou não tem recibo');
  } finally { await s.parar(); try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* segue */ } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
