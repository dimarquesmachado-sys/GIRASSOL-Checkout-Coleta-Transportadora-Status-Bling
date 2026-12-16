'use strict';
/* test/_preparo.js — carregado ANTES do server.js nos testes:  node -r ./test/_preparo.js server.js
   O server.js grava em /data (o disco do Render) e fala com o Bling e o Supabase. Aqui, SEM mexer nele:
     · tudo que ele le ou grava em /data vai pra pasta EXPEDICAO_TESTE_DATA (a pasta temporaria do teste);
     · toda ida a internet (node-fetch) responde 503 — o teste nunca chama o Bling nem o Supabase de verdade;
     · com EXPEDICAO_TESTE_BLING (uma pasta), as chamadas ao Bling vao pro Bling DE MENTIRA (abaixo), que o teste roteiriza. */
const fs = require('fs');
const path = require('path');

const DIR = process.env.EXPEDICAO_TESTE_DATA;
if (!DIR) throw new Error('test/_preparo: falta EXPEDICAO_TESTE_DATA');

const troca = (p) => (typeof p === 'string' && (p === '/data' || p.indexOf('/data/') === 0) ? path.join(DIR, p.slice('/data'.length)) : p);
['existsSync', 'readFileSync', 'writeFileSync', 'unlinkSync', 'statSync', 'mkdirSync', 'appendFileSync', 'readdirSync'].forEach((f) => {
  const de = fs[f];
  fs[f] = function (a) { const args = Array.prototype.slice.call(arguments); args[0] = troca(a); return de.apply(fs, args); };
});
['renameSync', 'copyFileSync'].forEach((f) => {
  const de = fs[f];
  fs[f] = function (a, b) { const args = Array.prototype.slice.call(arguments); args[0] = troca(a); args[1] = troca(b); return de.apply(fs, args); };
});

const resposta = (status, corpo) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null },
  text: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)), json: async () => { if (typeof corpo === 'string') throw new Error('nao e JSON'); return corpo; } });

/* O BLING DE MENTIRA (so com EXPEDICAO_TESTE_BLING = uma pasta): o teste escreve em <pasta>/bling.json o que o Bling "tem" e como
   ele responde, e le em <pasta>/bling-chamadas.jsonl cada chamada que o servidor fez (o metodo e o caminho) — os dois arquivos sao
   lidos/gravados A CADA chamada, entao o teste muda o roteiro com o servidor no ar.
     { pedidos: { '<id>': <situacao.id> },      a situacao de cada pedido (o que nao esta aqui: 404)
       get: null | <status> | 'rede' | 'torto' | 'ilegivel' | 'cru',  como responde a leitura de UM pedido (null = 200, com a situacao;
                                                'torto' = 200 sem a situacao; 'ilegivel' = 200 com um corpo que nao e JSON (a leitura do
                                                corpo falha); 'cru' = 200 com o pedido direto, sem o envelope `data`)
       patch: null | <status>,                  como responde a mudanca de situacao (null = 200, e a situacao muda)
       cancelados: null | <status>,             como responde a LISTA dos cancelados (null = 200, os pedidos na situacao 12)
       situacoes: null | <status>,              como responde a descoberta das situacoes de cancelamento
       demora: { '<id>': <ms> } }               a leitura DESTE pedido demora isso pra responder — com o que o Bling tinha quando
                                                ela CHEGOU (o que mudar durante a espera nao entra na resposta)
   As situacoes da conta de mentira: 6 Em aberto, 9 Atendido, 12 Cancelado, 24 Verificado, 743515 Despachados. */
function blingDeMentira(pasta) {
  const arq = path.join(pasta, 'bling.json'), log = path.join(pasta, 'bling-chamadas.jsonl');
  const ler = fs.readFileSync, gravar = fs.writeFileSync, juntar = fs.appendFileSync;   /* (os de verdade: a troca de /data nao mexe nestes caminhos) */
  return async function (url, opc) {
    const u = new URL(String(url)), metodo = String((opc && opc.method) || 'GET').toUpperCase(), cam = u.pathname.replace(/^\/Api\/v3/, '');
    let st; try { st = JSON.parse(ler(arq, 'utf8')); } catch (e) { st = {}; }
    st.pedidos = st.pedidos || {};
    juntar(log, JSON.stringify({ m: metodo, c: cam + (u.search || '') }) + '\n');
    if (u.hostname !== 'api.bling.com.br') return resposta(503, 'teste: sem internet');
    if (metodo === 'GET' && cam === '/situacoes/modulos') return st.situacoes ? resposta(st.situacoes, 'x') : resposta(200, { data: [{ id: 98310, nome: 'Vendas' }] });
    if (metodo === 'GET' && cam === '/situacoes/modulos/98310') return st.situacoes ? resposta(st.situacoes, 'x')
      : resposta(200, { data: [{ id: 6, nome: 'Em aberto' }, { id: 9, nome: 'Atendido' }, { id: 12, nome: 'Cancelado' }, { id: 24, nome: 'Verificado' }, { id: 743515, nome: 'Despachados' }] });
    if (metodo === 'GET' && cam === '/pedidos/vendas') {
      if (st.cancelados) return resposta(st.cancelados, 'teste: a lista nao veio');
      const sit = Number(u.searchParams.get('idsSituacoes'));
      return resposta(200, { data: Object.keys(st.pedidos).filter((id) => st.pedidos[id] === sit).map((id) => ({ id: Number(id), situacao: { id: sit } })) });
    }
    let m = /^\/pedidos\/vendas\/(\d+)$/.exec(cam);
    if (m && metodo === 'GET') {
      if (st.demora && st.demora[m[1]]) await new Promise((r) => setTimeout(r, Number(st.demora[m[1]])));   /* (o `st` ja foi lido: responde o de quando chegou) */
      if (st.get === 'rede') throw new Error('teste: a rede caiu');
      if (st.get === 'torto') return resposta(200, { data: { id: Number(m[1]), numero: 1 } });   /* (200, sem a situacao) */
      if (st.get === 'ilegivel') return resposta(200, '{"data":{"id":' + m[1] + ',"situacao":{"id":2');   /* (200, o JSON cortado no meio: r.json() falha) */
      if (st.get === 'cru') return resposta(200, { id: Number(m[1]), numero: 1, situacao: { id: st.pedidos[m[1]], valor: 1 } });
      if (st.get) return resposta(st.get, 'teste: o pedido nao veio');
      if (!(m[1] in st.pedidos)) return resposta(404, { error: { type: 'RESOURCE_NOT_FOUND' } });
      return resposta(200, { data: { id: Number(m[1]), numero: 70000 + (Number(m[1]) % 1000), situacao: { id: st.pedidos[m[1]], valor: 1 } } });
    }
    m = /^\/pedidos\/vendas\/(\d+)\/situacoes\/(\d+)$/.exec(cam);
    if (m && metodo === 'PATCH') {
      if (st.patch) return resposta(st.patch, 'teste: a mudanca nao foi');
      if (!(m[1] in st.pedidos)) return resposta(404, { error: { type: 'RESOURCE_NOT_FOUND' } });
      if (st.pedidos[m[1]] === Number(m[2])) return resposta(400, { error: { description: 'A venda possui a mesma situação' } });
      st.pedidos[m[1]] = Number(m[2]);
      gravar(arq, JSON.stringify(st));
      return resposta(200, {});
    }
    return resposta(503, 'teste: sem internet');
  };
}
/* (EXPEDICAO_TESTE_INTERNET_PENDURA=1: a ida à internet nunca responde — o teste do prazo do Supabase) */
const semInternet = process.env.EXPEDICAO_TESTE_INTERNET_PENDURA === '1' ? function () { return new Promise(() => {}); } : async function () { return resposta(503, 'teste: sem internet'); };
const alvo = require.resolve('node-fetch');
require.cache[alvo] = { id: alvo, filename: alvo, loaded: true, exports: process.env.EXPEDICAO_TESTE_BLING ? blingDeMentira(process.env.EXPEDICAO_TESTE_BLING) : semInternet, children: [], paths: [] };
