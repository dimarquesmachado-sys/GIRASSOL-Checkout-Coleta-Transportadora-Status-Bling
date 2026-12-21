'use strict';
/* test/nf-consulta-falha.test.js — FALHA NA CONSULTA DA NF NÃO É "SEM NF" POR DUAS HORAS (21/12 — auditoria do Codex A231).
   O caso do Codex: "O detalhe do pedido ilegível vira objeto vazio. Se existe relação com a NF, mas falta o número e a segunda consulta
   falha, o retorno também pode ficar vazio ou só com a chave. A busca em lote grava espera de duas horas." O teste dele: "Simular pedido
   com NF vinculada só por ID, detalhe da nota em 503 e resposta normal um minuto depois. Contar se o segundo lote volta a consultar.
   Repetir com JSON truncado." O aceite: "Aplicar a espera longa apenas à ausência comprovada. Diferenciar consulta indisponível,
   vínculo incompleto e NF confirmada. Repetir falhas transitórias respeitando a cota."
   O server.js DE VERDADE (a rota /nfs-batch e o /nf-pedido) com o Bling de mentira. */
const assert = require('assert'), fs = require('fs');
const D = require('./_despacho.js'), T = require('./_servidor.js');
const K = '3'.repeat(44);

(async () => {
  const pastas = [], nova = () => { const p = T.pastaNova(); pastas.push(p); return p; };
  let B = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    const { montar } = D.criar(nova);
    B = await montar({ pedidos: { 8001: 24, 8002: 24, 8003: 24, 8004: 24, 8005: 24 }, notas: { 8001: { id: 9001 } }, nfe: { 9001: { numero: '5001', chaveAcesso: K } }, nfeGet: 503 });
    const lote = async (ids) => (await B.pedirComo('POST', '/nfs-batch', { pedidos: ids.map((blingId) => ({ blingId })) })).j.nfs;
    const consultasDe = (id) => B.chamadas().filter((c) => c === 'GET /pedidos/vendas/' + id).length;
    const notasLidas = () => B.chamadas().filter((c) => /^GET \/nfe\/\d+$/.test(c)).length;

    /* ═══ o caso do Codex: o vínculo só pelo id da nota, e a consulta da nota em 503 ═══ */
    let r = await lote([8001]);
    assert.deepStrictEqual([r, consultasDe(8001), notasLidas()], [{}, 1, 1], '(1º lote: o pedido e a nota consultados, a nota em 503)');
    B.roteiro({ nfeGet: null });   /* "resposta normal um minuto depois" */
    r = await lote([8001]);
    assert.deepStrictEqual([consultasDe(8001), r['8001']], [2, { numero: '5001', chave: K }], 'Codex A231: o 2º lote VOLTA a consultar e acha a NF (antes: 2 h de espera como "sem NF")');
    /* e o JSON truncado da nota */
    B.roteiro({ notas: { 8002: { id: 9002 } }, nfe: { 9001: { numero: '5001', chaveAcesso: K }, 9002: { numero: '5002', chaveAcesso: K } }, nfeGet: 'ilegivel' });
    await lote([8002]);
    B.roteiro({ nfeGet: null });
    r = await lote([8002]);
    assert.deepStrictEqual([consultasDe(8002), r['8002'] && r['8002'].numero], [2, '5002'], 'o JSON truncado da nota também não vira "sem NF"');
    /* o 200 sem `data` na nota */
    B.roteiro({ notas: { 8003: { id: 9003 } }, nfe: { 9003: { numero: '5003', chaveAcesso: K } }, nfeGet: 'semData' });
    await lote([8003]);
    B.roteiro({ nfeGet: null });
    r = await lote([8003]);
    assert.deepStrictEqual([consultasDe(8003), r['8003'] && r['8003'].numero], [2, '5003'], 'a nota respondida sem dados também não');

    /* ═══ o detalhe do PEDIDO ilegível, torto ou de outro pedido ═══ */
    for (const [nome, muda, id] of [['o detalhe do pedido truncado', { get: 'ilegivel' }, 8011], ['o detalhe sem `data`', { get: 'cru' }, 8012], ['o detalhe de OUTRO pedido', { outroPedido: true }, 8013]]) {
      B.roteiro(Object.assign({ get: null, outroPedido: false, pedidos: { [id]: 24 }, notas: { [id]: { id: id + 1000, numero: '6' + id, chaveAcesso: K } } }, muda));
      await lote([id]);
      B.roteiro({ get: null, outroPedido: false });
      const r2 = await lote([id]);
      assert.deepStrictEqual([consultasDe(id), r2[id] && r2[id].numero], [2, '6' + id], nome + ': a falha não guarda espera — o lote seguinte consulta de novo e acha a NF');
    }
    /* ═══ a AUSÊNCIA comprovada continua com a espera longa ═══ */
    const antes5 = consultasDe(8005);
    await lote([8005]); await lote([8005]); await lote([8005]);
    assert.strictEqual(consultasDe(8005) - antes5, 1, 'o pedido SEM nota (o Bling respondeu o próprio pedido sem vínculo) espera 2 h: uma consulta só em três lotes');
    /* `notaFiscal: { id: 0 }` também é "sem nota" */
    B.roteiro({ pedidos: { 8006: 24 }, notas: { 8006: { id: 0 } } });
    await lote([8006]);
    const linhas = B.sv.saida().split('\n').filter((l) => /✅ NFs: /.test(l));
    assert.ok(/sem NF: 1 \| nota sem número: 0 /.test(linhas[linhas.length - 1]), 'notaFiscal { id: 0 }: conta como SEM nota (a espera longa), não como nota sem número — ' + linhas[linhas.length - 1]);
    await lote([8006]);
    assert.strictEqual(consultasDe(8006), 1, 'notaFiscal { id: 0 }: sem nota (espera longa)');

    /* ═══ o VÍNCULO INCOMPLETO: a nota existe, ainda sem número → espera CURTA (não as 2 h), e o lote não a mostra ═══ */
    B.roteiro({ pedidos: { 8007: 24 }, notas: { 8007: { id: 9007 } }, nfe: { 9007: { chaveAcesso: K } } });
    r = await lote([8007]);
    assert.strictEqual(r['8007'], undefined, 'a nota sem número não vai pro aparelho');
    await lote([8007]);
    assert.strictEqual(consultasDe(8007), 1, 'e espera (curta) — não reconsulta no lote seguinte');
    assert.ok(/nota sem número: 1/.test(B.sv.saida()), 'o log separa "nota sem número" de "sem NF"');
    assert.ok(/falha \(tenta de novo\): [1-9]/.test(B.sv.saida()), 'e conta as falhas');

    /* ═══ a COTA: a falha que repete continua dentro do orçamento global (25 por minuto) ═══ */
    B.roteiro({ nfeGet: 503, pedidos: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [String(8100 + i), 24])), notas: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [String(8100 + i), { id: 9100 + i }])) });
    const t0 = B.chamadas().filter((c) => /^GET \/pedidos\/vendas\/81\d\d$/.test(c)).length;
    await lote(Array.from({ length: 40 }, (_, i) => 8100 + i));
    await lote(Array.from({ length: 40 }, (_, i) => 8100 + i));
    assert.ok(B.chamadas().filter((c) => /^GET \/pedidos\/vendas\/81\d\d$/.test(c)).length - t0 <= 25, 'as falhas repetidas não passam do orçamento global de consultas por minuto');

    /* ═══ o /nf-pedido (o caminho de UM pedido) no formato de sempre ═══ */
    B.roteiro({ nfeGet: null, notas: { 8001: { id: 9001 }, 8007: { id: 9007 } }, nfe: { 9001: { numero: '5001', chaveAcesso: K }, 9007: { chaveAcesso: K } } });   /* (o roteiro troca `notas` inteiro) */
    r = (await B.pedirComo('GET', '/nf-pedido/8007')).j;
    assert.deepStrictEqual(r, { numero: '', chave: K }, '/nf-pedido com a nota sem número: o formato de sempre (número vazio, a chave)');
    r = (await B.pedirComo('GET', '/nf-pedido/8001')).j;
    assert.deepStrictEqual(r, { numero: '5001', chave: K }, '/nf-pedido com a NF');
  } finally {
    fim = true;
    if (B && B.sv) await B.sv.parar();
    for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* pasta do teste */ } }
  }
  console.log('ok — falha na consulta da NF não é "sem NF" (Codex A231): a nota em 503/truncada/sem dados e o detalhe ilegível ou de outro pedido consultam de novo no lote seguinte; só a ausência comprovada espera 2 h; a nota sem número espera pouco; tudo dentro do orçamento');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
