'use strict';
/* test/despacho-lote-antigo.test.js — 16/12/2026 (revisão do Codex no PR #48): o aparelho guarda o despacho do lote SEM prazo e o
   reenvia quando volta a ter rede. Os recibos do servidor (o que diz "esta operação já foi despachada") são podados (45 dias ou
   5.000): reenviar um lote mais velho que a poda despacharia de novo o pedido reaberto em Verificado. O server.js DE VERDADE,
   com o Bling de mentira:
     · o lote fechado antes do recibo mais novo já podado (`recibosPodadosAte`, gravado no disco) — ou há mais de 45 dias — vai em
       `expirados`: não entra na fila, não lê, não manda PATCH (no envio do fechamento e na reconciliação);
     · o lote de depois da poda segue como sempre;
     · a poda grava a marca no disco, e ela volta depois de reiniciar. */
const assert = require('assert');
const fs = require('fs');
const T = require('./_servidor.js');
const D = require('./_despacho.js');

(async () => {
  const pastas = [];
  const nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let s = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const { montar } = D.criar(nova);
    const agora = Date.now(), DIA = 86400000;
    const lote = (ms) => 'lote_ml_' + ms;
    /* o servidor já tinha podado até 2 h atrás (e guarda um recibo de 46 dias, que a próxima poda tira) */
    const B = await montar({ pedidos: { 9401: 24, 9402: 24, 9403: 24, 9404: 24, 9405: 24 } },
      { despacho: { fila: [], falhas: [], recibos: [{ id: '9300', em: agora - 46 * DIA, via: 'fila', lotes: ['lote_ml_1'] }], recibosPodadosAte: agora - 2 * 3600000 } });
    s = B.sv;
    let r = await B.despachar(['9401'], lote(agora - 46 * DIA));
    assert.deepStrictEqual([r.total, r.expirados], [0, ['9401']], 'lote de 46 dias: expirado (não dá pra saber se já foi)');
    r = await B.despachar(['9402'], lote(agora - 3 * 3600000));
    assert.deepStrictEqual([r.total, r.expirados], [0, ['9402']], 'lote fechado antes do recibo mais novo já podado: expirado');
    r = await B.reconciliar(['9403'], lote(agora - 3 * 3600000));
    assert.deepStrictEqual([r.total, r.expirados], [0, ['9403']], 'na reconciliação também');
    /* (PR #49, Codex) e o plano B do app (o PATCH pelo proxy) obedece a mesma regra */
    let pb = await B.planoB(9403, true, lote(agora - 3 * 3600000));
    assert.deepStrictEqual([pb.st, pb.j && pb.j.expirado, pb.j && pb.j.recusado], [409, true, true], 'plano B (reconciliação) do lote velho: recusado como expirado');
    pb = await B.planoB(9402, false, lote(agora - 3 * 3600000));
    assert.deepStrictEqual([pb.st, pb.j && pb.j.expirado], [409, true], 'plano B do fechamento também');
    await new Promise((ok) => setTimeout(ok, 1500));
    assert.deepStrictEqual([B.doPedido(9401), B.doPedido(9402), B.doPedido(9403), B.noBling(9401)], [[], [], [], 24], 'nada lido nem despachado');
    r = await B.despachar(['9404'], lote(agora - 3600000));
    assert.deepStrictEqual([r.total, r.expirados], [1, undefined], 'o lote de depois da poda segue como sempre');
    await B.ate((x) => x.pendentes === 0 && B.noBling(9404) === D.DESPACHADO, 'o 9404 sair');
    /* a poda (o recibo do 9404 dispara) tirou o de 46 dias: a marca sobe pra hora dele? não — a marca é a MAIOR já podada, e a de
       2 h atrás é maior que a de 46 dias: fica. No disco, com a marca. */
    const disco = B.noDisco();
    assert.deepStrictEqual([disco.recibosPodadosAte, disco.recibos.some((x) => x.id === '9300')], [agora - 2 * 3600000, false], 'a poda grava a marca no disco (e tirou o recibo velho)');
    await B.reiniciar(); s = B.sv;
    r = await B.despachar(['9405'], lote(agora - 3 * 3600000));
    assert.deepStrictEqual(r.expirados, ['9405'], 'depois de reiniciar, a marca continua valendo');
    /* sem marca ainda: a poda do recibo de 46 dias vira a marca */
    await s.parar(); s = null;
    const B2 = await montar({ pedidos: { 9501: 24 } }, { despacho: { fila: [], falhas: [], recibos: [{ id: '9300', em: agora - 46 * DIA, via: 'fila', lotes: ['lote_ml_1'] }] } });
    s = B2.sv;
    await B2.despachar(['9501'], lote(Date.now()));
    await B2.ate((x) => x.pendentes === 0 && B2.noBling(9501) === D.DESPACHADO, 'o 9501 sair');
    assert.strictEqual(B2.noDisco().recibosPodadosAte, agora - 46 * DIA, 'a poda marca a hora do recibo que tirou');
    /* (PR #49, Codex) a reconciliação de um despacho guardado cujo pacote o servidor ainda tem PENDENTE (a sincronização do
       fechamento não chegou): o que o lote informado já decide vem antes — invalidado, já despachado — e não só `pendentes` */
    await s.parar(); s = null;
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const L1 = lote(Date.now() - 3600000), L2 = lote(Date.now() - 1800000), quando = new Date(Date.now() - 600000).toISOString();
    const B3 = await montar({ pedidos: { 9601: 24, 9602: 24 } }, { despacho: { fila: [], falhas: [{ id: '9601', tentativas: 0, tentativasPerm: 0, mudou: true, situacao: 9, ultimoErro: 'x', em: quando, lotes: [L1] }],
      recibos: [{ id: '9602', em: Date.now() - 900000, via: 'fila', fila: true, lotes: [L2] }] } });
    s = B3.sv;
    const pac = (id) => ({ blingId: id, numero: 'N' + id, etiqueta: 'E' + id, mkt: 'ml', status: 'pendente', date: hoje, destinatario: 'X' });
    const sy = await B3.pedirComo('POST', '/sync/packages', { packages: [pac(9601), pac(9602)], confirmado: true, idsBling: [9601, 9602] });
    assert.strictEqual(sy.st, 200, JSON.stringify(sy.j));
    r = await B3.reconciliar(['9601'], L1);
    assert.deepStrictEqual([r.total, r.invalidados, r.pendentes], [0, ['9601'], undefined], '(PR #49) invalidado pelo lote, mesmo com o pacote pendente no servidor');
    r = await B3.reconciliar(['9602'], L2);
    assert.deepStrictEqual([r.total, r.ja_despachados, r.pendentes], [0, ['9602'], undefined], '(PR #49) já despachado pelo lote, idem');
    pb = await B3.planoB(9601, true, L1);
    assert.deepStrictEqual([pb.st, pb.j && pb.j.mudou], [409, true], '(PR #49) e o plano B, na mesma ordem');
    pb = await B3.planoB(9601, true, L2);
    assert.deepStrictEqual([pb.st, pb.j && pb.j.pendente_coleta], [409, true], 'outro lote, sem a coleta fechada aqui: segue esperando a coleta, como sempre');
    fim = true;
    console.log('ok — lote mais velho que a poda dos recibos não é despachado de novo (expirados), no fechamento e na reconciliação; a marca da poda fica no disco');
  } finally { if (s) await s.parar(); for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
