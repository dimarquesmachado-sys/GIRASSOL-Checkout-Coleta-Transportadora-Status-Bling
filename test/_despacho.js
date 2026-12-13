'use strict';
/* test/_despacho.js — o que os testes do despacho usam pra subir o server.js DE VERDADE falando com o Bling DE MENTIRA
   (test/_preparo.js › blingDeMentira): o teste escreve o que o Bling "tem" e le cada chamada que o servidor fez. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('./_servidor.js');

const DESPACHADO = 743515;
/* `nova()` devolve uma pasta temporaria nova (quem chama apaga todas no fim) */
function criar(nova) {
  /* um servidor com o Bling de mentira: `roteiro` = o que o Bling tem; a lista de cancelados JA LIDA ha 2 min (velha pra regra de 1 min) */
  async function montar(roteiro0, opc) {
    const pasta = nova(), bl = nova(), arq = path.join(bl, 'bling.json'), log = path.join(bl, 'bling-chamadas.jsonl');
    fs.writeFileSync(arq, JSON.stringify(roteiro0)); fs.writeFileSync(log, '');
    if (!(opc && opc.semLista)) fs.writeFileSync(path.join(pasta, 'cancelados-bling.json'), JSON.stringify({ ids: (opc && opc.cancelados) || [], em: Date.now() - 2 * 60 * 1000 }));
    if (opc && opc.despacho) fs.writeFileSync(path.join(pasta, 'despacho-fila.json'), JSON.stringify(opc.despacho));   /* (o que o servidor ja tinha guardado ao subir) */
    let sv = await T.subir(pasta, { bling: bl });
    let tk = await sv.entrar('ana');
    const fila = async () => (await sv.pedir('GET', '/admin/despacho-fila?k=' + T.ADMIN_KEY)).j;
    const ate = async (cond, oque) => { const lim = Date.now() + 20000; for (;;) { const f = await fila(); if (cond(f)) return f; if (Date.now() > lim) throw new Error('nao chegou: ' + oque + ' — ' + JSON.stringify(f).slice(0, 400) + '\n' + sv.saida().slice(-600)); await new Promise((r) => setTimeout(r, 150)); } };
    return { get sv() { return sv; }, fila, ate,
      /* o servidor cai e sobe de novo, com o MESMO disco e o mesmo Bling (o deploy do Render) */
      reiniciar: async () => { await sv.parar(); sv = await T.subir(pasta, { bling: bl }); tk = await sv.entrar('ana'); },
      /* a gravacao da fila de despacho passa a falhar (o arquivo temporario dela vira uma pasta) — e volta */
      travarDisco: (sim) => { const t = path.join(pasta, 'despacho-fila.json.tmp'); if (sim) fs.mkdirSync(t); else fs.rmdirSync(t); },
      roteiro: (muda) => { const st = JSON.parse(fs.readFileSync(arq, 'utf8')); fs.writeFileSync(arq, JSON.stringify(Object.assign(st, muda, muda.pedidos ? { pedidos: Object.assign({}, st.pedidos, muda.pedidos) } : {}))); },
      noBling: (id) => JSON.parse(fs.readFileSync(arq, 'utf8')).pedidos[String(id)],
      chamadas: () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((c) => c.m + ' ' + c.c.replace(/\?.*$/, '')),
      cruas: (id) => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.c.indexOf('/pedidos/vendas/' + id) === 0).map((c) => c.m + ' ' + c.c),
      /* a reconciliacao do app (05-bling-api.js): o mesmo /despachar, com a marca — e o `lote` do bipe de hoje, quando o aparelho sabe */
      reconciliar: async (ids, lote) => { await new Promise((r) => setTimeout(r, 1100)); const r = await sv.pedir('POST', '/despachar', Object.assign({ blingIds: ids, reconciliacao: true }, lote ? { lote } : {}), tk); assert.deepStrictEqual([r.st, r.j && r.j.ok], [200, true], JSON.stringify(r)); return r.j; },
      /* o plano B do app (09-fotos-problemas-finalizar.js › updateBlingStatus): o PATCH pelo proxy, como o apiFetch manda (com o anti-cache) */
      planoB: (id, rec, lote) => sv.pedir('PATCH', '/bling/pedidos/vendas/' + id + '/situacoes/' + DESPACHADO + '?' + (rec ? 'reconciliacao=1&' : '') + (lote ? 'lote=' + encodeURIComponent(lote) + '&' : '') + '_=' + Date.now(), {}, tk),
      doPedido: (id) => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.c.indexOf('/pedidos/vendas/' + id) === 0).map((c) => c.m + (/situacoes/.test(c.c) ? ' →' + c.c.split('/').pop() : '')),
      zerar: () => fs.writeFileSync(log, ''),
      /* o que esta GRAVADO da fila de despacho (o arquivo, nao a memoria do servidor) */
      noDisco: () => JSON.parse(fs.readFileSync(path.join(pasta, 'despacho-fila.json'), 'utf8')),
      pedirComo: (m, c, corpo, semToken) => sv.pedir(m, c, corpo, semToken ? undefined : tk),
      /* (a rodada de antes ainda pode estar no intervalo de 700 ms depois do ultimo pedido — e o POST que chega com ela rodando
         nao dispara outra: espera ela acabar) */
      /* (`lote`: o lote que o app manda ao fechar — o id que ele cria, lote_<marketplace>_<ms>) */
      despachar: async (ids, lote) => { await new Promise((r) => setTimeout(r, 1100)); const r = await sv.pedir('POST', '/despachar', Object.assign({ blingIds: ids }, lote ? { lote } : {}), tk); assert.deepStrictEqual([r.st, r.j && r.j.ok], [200, true], JSON.stringify(r)); return r.j; } };
  }
  const falhaDe = (f, id) => f.falhas.filter((x) => x.id === String(id)).map((x) => ({ cancelado: x.cancelado === true, mudou: x.mudou === true, situacao: x.situacao == null ? null : x.situacao, erro: x.ultimoErro }));
  const naFila = (f, id) => f.fila.filter((x) => x.id === String(id)).map((x) => ({ tentativas: x.tentativas, perm: x.tentativasPerm || 0, transitorio: x.transitorio === true, erro: String(x.ultimoErro || '') }));

  return { montar, falhaDe, naFila };
}
module.exports = { criar, DESPACHADO };
