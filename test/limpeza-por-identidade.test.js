'use strict';
/* test/limpeza-por-identidade.test.js — A LIMPEZA ANTIGA NAO APAGA O BIPE NOVO DO MESMO MINUTO (19/12 — auditoria do Codex A203,
   "R12. O aparelho antigo ainda apaga o novo bipe do mesmo minuto").
   O caso medido pelo Codex: um bipe e retirado; o pacote e bipado de novo 50 ms depois, no mesmo minuto (a chave so vai ate o
   minuto: e a mesma); a limpeza antiga chega de novo, sem bipe vivo no corpo — e o servidor apagava o bipe NOVO (o Mover passava
   de `lote_aberto` pra `nao_expedido`).
   Com o server.js DE VERDADE (processo a parte, disco numa pasta temporaria, sem internet):
     · a limpeza pela IDENTIDADE (`remocoes`: chave|ts — o aparelho atual) tira ESSE bipe e so ele, nas duas ordens de chegada;
     · o servidor CONFIRMA o que atendeu (`remocoes_atendidas`) — tenha ou nao o que tirar —, pro aparelho parar de mandar;
     · continua sendo a limpeza de sempre: NAO e guardada como retirada (a copia do bipe em outro aparelho volta) — a retirada
       feita por uma pessoa (`retiradas`) segue sendo a que nao volta;
     · bipe com lote (registro) nunca sai por limpeza; o bipe que o proprio envio ainda traz, tambem nao;
     · a limpeza por CHAVE (`removedKeys`: o aparelho com a tela antiga) continua limpando — mas a mesma chave, de novo, nao tira
       o bipe MAIS NOVO do minuto;
     · novo envio do bipe novo, e o lote ja fechado: nada se perde. */
const assert = require('assert');
const T = require('./_servidor.js');

(async () => {
  const pasta = T.pastaNova();
  const s = await T.subir(pasta);
  let fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const A = await s.entrar('ana'), B = await s.entrar('bia');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const pacote = (id, numero, etiqueta) => ({ blingId: id, numero, etiqueta, mkt: 'ml', status: 'pendente', date: hoje });
    const bipe = (etiqueta, numero, time, ts, extra) => Object.assign({ etiqueta, mkt: 'ml', date: hoje, time, ts, user: 'bia', numero }, extra || {});
    const chave = (b) => 'S_' + b.etiqueta + '_' + b.date + '_' + b.time, id = (b) => chave(b) + '|' + b.ts;
    const info = async (pid) => (await s.pedir('GET', '/info/expedido?ids=' + pid + '&k=' + T.ADMIN_KEY)).j.pedidos[String(pid)];
    const mandar = async (t, corpo) => { const r = await s.pedir('POST', '/sync/scans', corpo, t); assert.strictEqual(r.st, 200, JSON.stringify(r.j)); return r.j; };
    const tsNoServidor = async (etq) => (await s.pedir('GET', '/sync/data', undefined, A)).j.scans.filter((x) => x.tipo !== 'lote' && x.etiqueta === etq).map((x) => x.ts);
    await s.pedir('POST', '/sync/packages', { packages: [1, 2, 3, 4, 5, 6, 7].map((n) => pacote(9900 + n, String(9900 + n), 'L' + n)), confirmado: true, idsBling: [1, 2, 3, 4, 5, 6, 7].map((n) => 9900 + n) }, A);

    /* ═══ 1 — o caso do Codex, pela identidade: limpa o X; o Y (50 ms depois, mesmo minuto) chega; a limpeza do X chega DE NOVO,
       sem bipe vivo no corpo — o Y fica ═══ */
    const X1 = bipe('L1', '9901', '10:00', 1000), Y1 = bipe('L1', '9901', '10:00', 1050);
    await mandar(B, { scans: [X1], removedKeys: [] });
    let r = await mandar(B, { scans: [], removedKeys: [], remocoes: [id(X1)] });
    assert.deepStrictEqual([r.remocoes_atendidas, await tsNoServidor('L1'), (await info(9901)).bipado], [[id(X1)], [], false], 'a limpeza pela identidade tirou o bipe, e o servidor confirmou');
    await mandar(A, { scans: [Y1], removedKeys: [] });
    r = await mandar(B, { scans: [], removedKeys: [], remocoes: [id(X1)] });
    assert.deepStrictEqual([r.remocoes_atendidas, await tsNoServidor('L1'), (await info(9901)).bipado], [[id(X1)], [1050], true], 'a limpeza do bipe antigo, de novo: o bipe NOVO do mesmo minuto fica (o achado do Codex)');
    /* novo envio do bipe novo, e mais uma limpeza do antigo: igual */
    await mandar(A, { scans: [Y1], removedKeys: [] });
    await mandar(B, { scans: [], removedKeys: [], remocoes: [id(X1)] });
    assert.deepStrictEqual(await tsNoServidor('L1'), [1050], 'novo envio: continua lá');

    /* ═══ 2 — a outra ordem: o bipe novo chega ANTES de a limpeza do antigo chegar pela primeira vez ═══ */
    const X2 = bipe('L2', '9902', '10:05', 2000), Y2 = bipe('L2', '9902', '10:05', 2050);
    await mandar(B, { scans: [X2], removedKeys: [] });
    await mandar(A, { scans: [Y2], removedKeys: [] });
    r = await mandar(B, { scans: [], removedKeys: [], remocoes: [id(X2)] });
    assert.deepStrictEqual([r.remocoes_atendidas, await tsNoServidor('L2'), (await info(9902)).bipado], [[id(X2)], [2050], true], 'a limpeza do antigo chegou depois do novo: o novo fica, e a intenção é confirmada (nada a tirar)');

    /* ═══ 3 — continua sendo a limpeza de sempre: NÃO é retirada guardada (a cópia do outro aparelho volta); a retirada de uma
       pessoa é que não volta ═══ */
    const X3 = bipe('L3', '9903', '10:10', 3000);
    await mandar(B, { scans: [X3], removedKeys: [] });
    await mandar(B, { scans: [], removedKeys: [], remocoes: [id(X3)] });
    assert.deepStrictEqual(await tsNoServidor('L3'), []);
    await mandar(A, { scans: [X3], removedKeys: [] });
    assert.deepStrictEqual([await tsNoServidor('L3'), ((await s.pedir('GET', '/sync/data', undefined, A)).j.retirados || []).indexOf(id(X3))], [[3000], -1], 'limpeza automática não vira retirada durável: a cópia de outro aparelho entra (AGENTS.md)');
    await mandar(A, { scans: [], removedKeys: [], retiradas: [id(X3)] });
    await mandar(B, { scans: [X3], removedKeys: [] });
    assert.deepStrictEqual(await tsNoServidor('L3'), [], 'a retirada feita por uma pessoa continua sendo a que não volta');

    /* ═══ 4 — o que a limpeza NÃO tira: bipe com lote (registro); o bipe que o próprio envio ainda traz; e o que não é identidade ═══ */
    const X4 = bipe('L4', '9904', '10:15', 4000, { loteId: 'lote_ml_4000' }), X5 = bipe('L5', '9905', '10:16', 5000);
    await mandar(B, { scans: [X4, X5], removedKeys: [] });
    r = await mandar(B, { scans: [X5], removedKeys: [], remocoes: [id(X4), id(X5), chave(X5), 'L_lote_ml_4000|0', 7, null, { a: 1 }, 'S_' + 'x'.repeat(400) + '|1'] });
    assert.deepStrictEqual([r.remocoes_atendidas, await tsNoServidor('L4'), await tsNoServidor('L5'), (await info(9904)).lote_fechado], [[id(X4), id(X5)], [4000], [5000], true],
      'lote fechado é registro; o bipe que veio no mesmo envio fica; o que não é identidade de bipe é ignorado (nem confirmado)');
    r = await mandar(B, { scans: [], removedKeys: [], remocoes: 'S_a_b_c|1' });
    assert.strictEqual(r.remocoes_atendidas, undefined, 'o que não é lista é ignorado');

    /* ═══ 5 — a tela ANTIGA (só `removedKeys`, pela chave do minuto): limpa como sempre — e a mesma chave, de novo, não tira o
       bipe MAIS NOVO do minuto (o roteiro do Codex, com o aparelho que ainda não atualizou) ═══ */
    const X6 = bipe('L6', '9906', '10:20', 6000), Y6 = bipe('L6', '9906', '10:20', 6050);
    await mandar(B, { scans: [X6], removedKeys: [] });
    await mandar(B, { scans: [], removedKeys: [chave(X6)] });
    assert.deepStrictEqual(await tsNoServidor('L6'), [], 'a limpeza por chave continua limpando');
    await mandar(A, { scans: [Y6], removedKeys: [] });
    await mandar(B, { scans: [], removedKeys: [chave(X6)] });
    await mandar(B, { scans: [], removedKeys: [chave(X6)] });
    assert.deepStrictEqual([await tsNoServidor('L6'), (await info(9906)).bipado], [[6050], true], 'a chave que já limpou não tira o bipe mais novo do mesmo minuto');
    /* …e o bipe do MESMO instante (a cópia velha que outro aparelho devolveu) ela continua limpando, como sempre */
    const X7 = bipe('L7', '9907', '10:25', 7000);
    await mandar(B, { scans: [X7], removedKeys: [] });
    await mandar(B, { scans: [], removedKeys: [chave(X7)] });
    await mandar(A, { scans: [X7], removedKeys: [] });
    await mandar(B, { scans: [], removedKeys: [chave(X7)] });
    assert.deepStrictEqual(await tsNoServidor('L7'), [], 'a limpeza por chave do mesmo bipe segue igual');

    fim = true;
    console.log('ok — a limpeza pela identidade do bipe tira só ESSE bipe (nas duas ordens), é confirmada pro aparelho parar de mandar, não vira retirada guardada, não toca em lote fechado nem no bipe do próprio envio; e a limpeza antiga por chave não tira mais o bipe novo do mesmo minuto');
  } finally { await s.parar(); }
})().catch((e) => { console.error('FALHOU:', e && (e.stack || e.message)); process.exit(1); });
