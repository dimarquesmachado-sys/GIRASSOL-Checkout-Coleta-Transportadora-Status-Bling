'use strict';
/* test/despacho-confere-o-pedido.test.js — A CONSULTA DECISIVA ANTES DO DESPACHO (13/12 — revisao do Codex de 13/12, item 2.4).
   Os dois casos do parecer:
     · "Com cache de cancelados de dois minutos, o servico tentou atualizar a lista, recebeu 503 e prosseguiu com o pedido de
       mudanca para Despachado. O pedido ficticio ja estava cancelado."
     · "o Mover reabriu o pedido de Verificado (24) para Atendido (9) e uma operacao antiga da Expedicao ainda pediu a mudanca
       para 743515."
   Aqui, com o server.js DE VERDADE (processo a parte, disco numa pasta temporaria) falando com um Bling DE MENTIRA
   (test/_preparo.js › blingDeMentira: o teste escreve o que o Bling "tem" e le cada chamada que o servidor fez):
     · a lista de cancelados velha e sem conseguir renovar NAO decide mais sozinha: antes do PATCH a fila le a situacao de agora
       do proprio pedido — o cancelado e recusado, sem PATCH (mesmo sem saber quais sao as situacoes de cancelamento);
     · o pedido que SAIU de Verificado (reaberto pelo Mover): o despacho antigo perde a validade — sai da fila, fica registrado;
     · o que esta em Verificado e despachado; o que ja esta em Despachado e resolvido sem repetir o PATCH;
     · nao consegui ler o pedido (5xx, a rede): PENDENTE, sem PATCH, sem contar como desistencia — e sai quando a leitura volta;
     · o pedido que nao existe (404): tentativa permanente, sem PATCH;
     · o Bling que responde sem a situacao (formato desconhecido): segue como antes desta peca (so pela lista); o pedido que
       vem sem o envelope `data` e lido do mesmo jeito;
     · a lista de cancelados continua recusando sozinha, antes de qualquer leitura do pedido; o PATCH que falha continua na fila. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('./_servidor.js');

const DESPACHADO = 743515;
(async () => {
  const pastas = [];
  const nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let s = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    /* um servidor com o Bling de mentira: `roteiro` = o que o Bling tem; a lista de cancelados JA LIDA ha 2 min (velha pra regra de 1 min) */
    async function montar(roteiro0, opc) {
      const pasta = nova(), bl = nova(), arq = path.join(bl, 'bling.json'), log = path.join(bl, 'bling-chamadas.jsonl');
      fs.writeFileSync(arq, JSON.stringify(roteiro0)); fs.writeFileSync(log, '');
      if (!(opc && opc.semLista)) fs.writeFileSync(path.join(pasta, 'cancelados-bling.json'), JSON.stringify({ ids: (opc && opc.cancelados) || [], em: Date.now() - 2 * 60 * 1000 }));
      const sv = await T.subir(pasta, { bling: bl });
      const tk = await sv.entrar('ana');
      const fila = async () => (await sv.pedir('GET', '/admin/despacho-fila?k=' + T.ADMIN_KEY)).j;
      const ate = async (cond, oque) => { const lim = Date.now() + 20000; for (;;) { const f = await fila(); if (cond(f)) return f; if (Date.now() > lim) throw new Error('nao chegou: ' + oque + ' — ' + JSON.stringify(f).slice(0, 400) + '\n' + sv.saida().slice(-600)); await new Promise((r) => setTimeout(r, 150)); } };
      return { sv, fila, ate,
        roteiro: (muda) => { const st = JSON.parse(fs.readFileSync(arq, 'utf8')); fs.writeFileSync(arq, JSON.stringify(Object.assign(st, muda, muda.pedidos ? { pedidos: Object.assign({}, st.pedidos, muda.pedidos) } : {}))); },
        noBling: (id) => JSON.parse(fs.readFileSync(arq, 'utf8')).pedidos[String(id)],
        chamadas: () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((c) => c.m + ' ' + c.c.replace(/\?.*$/, '')),
        doPedido: (id) => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.c.indexOf('/pedidos/vendas/' + id) === 0).map((c) => c.m + (/situacoes/.test(c.c) ? ' →' + c.c.split('/').pop() : '')),
        zerar: () => fs.writeFileSync(log, ''),
        /* (a rodada de antes ainda pode estar no intervalo de 700 ms depois do ultimo pedido — e o POST que chega com ela rodando
           nao dispara outra: espera ela acabar) */
        despachar: async (ids) => { await new Promise((r) => setTimeout(r, 1100)); const r = await sv.pedir('POST', '/despachar', { blingIds: ids }, tk); assert.deepStrictEqual([r.st, r.j && r.j.ok], [200, true], JSON.stringify(r)); } };
    }
    const falhaDe = (f, id) => f.falhas.filter((x) => x.id === String(id)).map((x) => ({ cancelado: x.cancelado === true, mudou: x.mudou === true, situacao: x.situacao == null ? null : x.situacao, erro: x.ultimoErro }));
    const naFila = (f, id) => f.fila.filter((x) => x.id === String(id)).map((x) => ({ tentativas: x.tentativas, perm: x.tentativasPerm || 0, transitorio: x.transitorio === true, erro: String(x.ultimoErro || '') }));

    /* ═══ 1 — o caso do parecer: a lista de cancelados tem 2 min, a renovacao da 503 — e o pedido JA ESTA cancelado no Bling ═══ */
    let B = await montar({ pedidos: { 5001: 12 }, cancelados: 503 });
    s = B.sv;
    await B.despachar(['5001']);
    let f = await B.ate((x) => x.pendentes === 0 && x.falhas.length === 1, 'o 5001 sair da fila');
    assert.deepStrictEqual([B.doPedido(5001), B.noBling(5001), falhaDe(f, 5001)], [['GET'], 12, [{ cancelado: true, mudou: false, situacao: 12, erro: 'pedido CANCELADO no Bling — não foi despachado' }]],
      'a lista velha nao decidiu sozinha: a fila leu o pedido, viu o cancelamento e NAO mandou o PATCH (antes: Despachado por cima do cancelamento)');
    assert.ok(B.chamadas().some((c) => c === 'GET /pedidos/vendas'), 'tentou renovar a lista (e ela nao veio)');

    /* ═══ 2 — o Mover REABRIU o pedido (Verificado 24 → Atendido 9): o despacho antigo, que ainda estava na fila, perde a validade ═══ */
    B.zerar(); B.roteiro({ pedidos: { 5002: 9 } });
    await B.despachar(['5002']);
    f = await B.ate((x) => x.pendentes === 0 && x.falhas.length === 2, 'o 5002 sair da fila');
    assert.deepStrictEqual([B.doPedido(5002), B.noBling(5002), falhaDe(f, 5002)], [['GET'], 9,
      [{ cancelado: false, mudou: true, situacao: 9, erro: 'o pedido saiu de Verificado (situação 9 no Bling) — o despacho antigo não vale mais, não foi despachado' }]], 'reaberto: nao foi pra Despachado, e ficou registrado');

    /* ═══ 3 — em Verificado: despacha (le e manda o PATCH); ja em Despachado: resolvido sem repetir ═══ */
    B.zerar(); B.roteiro({ pedidos: { 5003: 24, 5004: DESPACHADO } });
    await B.despachar(['5003', '5004']);
    f = await B.ate((x) => x.pendentes === 0, 'os dois sairem da fila');
    assert.deepStrictEqual([B.doPedido(5003), B.noBling(5003), B.doPedido(5004), B.noBling(5004), f.falhas.length], [['GET', 'PATCH →' + DESPACHADO], DESPACHADO, ['GET'], DESPACHADO, 2],
      'o de Verificado foi despachado; o que ja estava, nao repetiu o PATCH; nenhuma desistencia nova');

    /* ═══ 4 — NAO CONSEGUI LER o pedido (o Bling da 503; depois, a rede cai): PENDENTE — sem PATCH, sem virar desistencia ═══ */
    B.zerar(); B.roteiro({ pedidos: { 5005: 24 }, get: 503 });
    await B.despachar(['5005']);
    f = await B.ate((x) => naFila(x, 5005).length === 1 && naFila(x, 5005)[0].tentativas === 1, 'a 1a tentativa do 5005');
    assert.deepStrictEqual([B.doPedido(5005), B.noBling(5005), naFila(f, 5005)[0].perm, naFila(f, 5005)[0].transitorio, /^o Bling não devolveu o pedido antes de despachar: 503/.test(naFila(f, 5005)[0].erro)],
      [['GET'], 24, 0, true, true], 'nao leu: fica na fila, temporario, sem PATCH — ' + JSON.stringify(naFila(f, 5005)));
    B.roteiro({ get: 'rede' });
    await B.despachar(['5005']);   /* (o mesmo id nao duplica: so dispara outra rodada) */
    f = await B.ate((x) => naFila(x, 5005).length === 1 && naFila(x, 5005)[0].tentativas === 2, 'a 2a tentativa do 5005');
    assert.deepStrictEqual([B.doPedido(5005), naFila(f, 5005)[0].perm, naFila(f, 5005)[0].transitorio, /^não consegui ler o pedido no Bling antes de despachar: /.test(naFila(f, 5005)[0].erro), f.falhas.length],
      [['GET', 'GET'], 0, true, true, 2], 'a rede caiu: continua pendente (nunca vira desistencia)');
    /* a leitura voltou: sai */
    B.roteiro({ get: null });
    await B.despachar(['5005']);
    f = await B.ate((x) => x.pendentes === 0, 'o 5005 sair');
    assert.deepStrictEqual([B.doPedido(5005), B.noBling(5005)], [['GET', 'GET', 'GET', 'PATCH →' + DESPACHADO], DESPACHADO], 'a leitura voltou: despachado');

    /* ═══ 5 — o pedido que NAO EXISTE no Bling (404): tentativa PERMANENTE (como era com o PATCH), sem PATCH ═══ */
    B.zerar();
    await B.despachar(['5006']);
    f = await B.ate((x) => naFila(x, 5006).length === 1 && naFila(x, 5006)[0].tentativas === 1, 'a tentativa do 5006');
    assert.deepStrictEqual([B.doPedido(5006), naFila(f, 5006)[0].perm, naFila(f, 5006)[0].transitorio], [['GET'], 1, false], 'nao existe: conta como falha permanente, sem PATCH');

    /* ═══ 6 — o PATCH que falha (o Bling da 503 na mudanca) continua na fila, temporario; e sai quando ele volta ═══ */
    B.zerar(); B.roteiro({ pedidos: { 5006: 24, 5007: 24 }, patch: 503 });
    await B.despachar(['5007']);
    f = await B.ate((x) => naFila(x, 5007).length === 1 && naFila(x, 5007)[0].tentativas === 1 && naFila(x, 5006)[0].tentativas === 2, 'a rodada com o PATCH falhando');
    assert.deepStrictEqual([B.doPedido(5007), naFila(f, 5007)[0].transitorio, naFila(f, 5007)[0].perm, B.noBling(5007)], [['GET', 'PATCH →' + DESPACHADO], true, 0, 24]);
    B.roteiro({ patch: null });
    await B.despachar(['5007']);
    f = await B.ate((x) => x.pendentes === 0, 'os dois sairem');
    assert.deepStrictEqual([B.noBling(5006), B.noBling(5007), f.desistencias_abertas], [DESPACHADO, DESPACHADO, 2], 'o Bling voltou: despachados (o 5006, que antes "nao existia", tambem)');

    /* ═══ 7 — o Bling responde 200 SEM a situacao (formato que eu nao conheco): segue como antes desta peca — manda o PATCH ═══ */
    B.zerar(); B.roteiro({ pedidos: { 5008: 24 }, get: 'torto' });
    await B.despachar(['5008']);
    f = await B.ate((x) => x.pendentes === 0, 'o 5008 sair');
    assert.deepStrictEqual([B.doPedido(5008), B.noBling(5008)], [['GET', 'PATCH →' + DESPACHADO], DESPACHADO], 'sem a situacao na resposta: uma surpresa de formato nao para a expedicao');
    assert.ok(/sem a situação — despachando como antes/.test(B.sv.saida()), 'e avisa no log');
    /* o pedido que vem direto, sem o envelope `data` (o servidor ja le assim em outras rotas): a situacao e lida do mesmo jeito */
    B.zerar(); B.roteiro({ pedidos: { 5009: 9 }, get: 'cru' });
    await B.despachar(['5009']);
    f = await B.ate((x) => x.pendentes === 0 && falhaDe(x, 5009).length === 1, 'o 5009 sair');
    assert.deepStrictEqual([B.doPedido(5009), falhaDe(f, 5009)[0].mudou, falhaDe(f, 5009)[0].situacao], [['GET'], true, 9], 'sem o envelope: leu a situacao (reaberto) e nao despachou');
    await B.sv.parar();

    /* ═══ 8 — a LISTA de cancelados continua recusando sozinha, antes de qualquer leitura do pedido; e o que cancelou DEPOIS da
       leitura da lista (ela esta fresca, nao renova) e pego pela leitura do pedido ═══ */
    B = await montar({ pedidos: { 6001: 12, 6002: 24 } });   /* (a lista vai renovar: o Bling responde) */
    s = B.sv;
    await B.despachar(['6001']);
    f = await B.ate((x) => x.pendentes === 0 && x.falhas.length === 1, 'o 6001 sair');
    assert.deepStrictEqual([B.doPedido(6001), falhaDe(f, 6001)], [[], [{ cancelado: true, mudou: false, situacao: null, erro: 'pedido CANCELADO no Bling — não foi despachado' }]], 'pela lista (renovada agora): recusado sem nem ler o pedido');
    B.roteiro({ pedidos: { 6002: 12 } });   /* (cancelou agora: a lista, lida ha segundos, ainda nao sabe) */
    B.zerar();
    await B.despachar(['6002']);
    f = await B.ate((x) => x.pendentes === 0 && x.falhas.length === 2, 'o 6002 sair');
    assert.deepStrictEqual([B.chamadas().indexOf('GET /pedidos/vendas'), B.doPedido(6002), B.noBling(6002), falhaDe(f, 6002)], [-1, ['GET'], 12, [{ cancelado: true, mudou: false, situacao: 12, erro: 'pedido CANCELADO no Bling — não foi despachado' }]],
      'a lista fresca nao foi relida e nao sabia: a leitura do pedido pegou o cancelamento');
    await B.sv.parar();

    /* ═══ 9 — SEM SABER quais sao as situacoes de cancelamento (a descoberta nunca respondeu): o cancelado nao esta em Verificado —
       nao e despachado do mesmo jeito (fica registrado como "saiu de Verificado", com a situacao) ═══ */
    B = await montar({ pedidos: { 7001: 12, 7002: 24 }, situacoes: 503, cancelados: 503 });
    s = B.sv;
    await B.despachar(['7001', '7002']);
    f = await B.ate((x) => x.pendentes === 0, 'os dois sairem');
    assert.deepStrictEqual([B.doPedido(7001), B.noBling(7001), falhaDe(f, 7001), B.doPedido(7002), B.noBling(7002)],
      [['GET'], 12, [{ cancelado: false, mudou: true, situacao: 12, erro: 'o pedido saiu de Verificado (situação 12 no Bling) — o despacho antigo não vale mais, não foi despachado' }], ['GET', 'PATCH →' + DESPACHADO], DESPACHADO],
      'sem a lista e sem as situacoes: o cancelado nao sai mesmo assim; o de Verificado sai');
    fim = true;
    console.log('ok — a consulta decisiva antes do despacho: a lista de cancelados velha nao decide sozinha (o cancelado e recusado sem PATCH), o pedido reaberto invalida o despacho antigo, o de Verificado sai, o ja despachado nao repete, o que nao deu pra ler fica pendente e sai depois, o inexistente conta como permanente, o formato desconhecido segue como antes, a lista continua recusando sozinha');
  } finally { if (s) await s.parar(); for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
