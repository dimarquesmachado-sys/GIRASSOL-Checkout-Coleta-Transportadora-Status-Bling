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
       get: null | <status> | 'rede' | 'torto' | 'ilegivel' | 'cru' | 'outro' | 'semId' (A232: outro pedido / sem o id, em Verificado),  como responde a leitura de UM pedido (null = 200, com a situacao;
                                                'torto' = 200 sem a situacao; 'ilegivel' = 200 com um corpo que nao e JSON (a leitura do
                                                corpo falha); 'cru' = 200 com o pedido direto, sem o envelope `data`)
       notas: { '<id>': { id, numero?, chaveAcesso? } }, a nota vinculada no detalhe do pedido (A231); nfe: { '<idNota>': { numero, chaveAcesso } } e
       nfeGet: null | <status> | 'ilegivel' | 'semData', a consulta da NF por id; outroPedido: true, o detalhe vem de OUTRO pedido
       patch: null | <status> | 'sem_corpo',    como responde a mudanca de situacao (null = 200, e a situacao muda; 'sem_corpo' = a
                                                situacao muda e a resposta e 204 SEM corpo, como o Bling de verdade responde)
       cancelados: null | <status>,             como responde a LISTA dos cancelados (null = 200, os pedidos na situacao 12)
       lista: null | 'ok' | <status> | 'ilegivel' | 'erro200',  como responde a LISTA da busca do app (`idSituacao`, no singular — A227):
                                                'ok' = 200, os pedidos naquela situacao; <status> = esse erro; 'ilegivel' = 200 com o JSON
                                                cortado no meio; 'erro200' = 200 com um objeto de erro (sem `data`); null = como sempre foi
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
    /* (22/12) O MOVER-PEDIDOS DE MENTIRA (BLING_RITMO_URL=http://mover.teste): as caixas dos pedidos — st.mover = { '<id>': caixas }
       (a lista) | <status> | 'torto' (200 sem a lista) | nada (503). A chave vem SÓ no header (na URL: 400, como lá). O porteiro
       (/bling-ritmo) segue fora: 503 — o servidor cai no ritmo local, como na vida real. */
    if (u.hostname === 'mover.teste') {
      if (cam !== '/servico/pedidos-volumes' || metodo !== 'GET' || st.mover == null) return resposta(503, 'teste: o mover fora');
      if (u.searchParams.get('k')) return resposta(400, { ok: false });
      if (((opc && opc.headers) || {})['x-ritmo-key'] !== 'chave-ritmo-teste') return resposta(404, { error: 'not found' });
      if (st.mover === 'torto') return resposta(200, { ok: true });
      if (typeof st.mover === 'number') return resposta(st.mover, 'teste: o mover com erro');
      return resposta(200, { ok: true, conta: u.searchParams.get('conta'), pedidos: st.mover });
    }
    if (u.hostname !== 'api.bling.com.br') return resposta(503, 'teste: sem internet');
    if (metodo === 'GET' && cam === '/situacoes/modulos') return st.situacoes ? resposta(st.situacoes, 'x') : resposta(200, { data: [{ id: 98310, nome: 'Vendas' }] });
    if (metodo === 'GET' && cam === '/situacoes/modulos/98310') return st.situacoes ? resposta(st.situacoes, 'x')
      : resposta(200, { data: [{ id: 6, nome: 'Em aberto' }, { id: 9, nome: 'Atendido' }, { id: 12, nome: 'Cancelado' }, { id: 24, nome: 'Verificado' }, { id: 743515, nome: 'Despachados' }] });
    if (metodo === 'GET' && cam === '/pedidos/vendas' && st.lista && u.searchParams.get('idSituacao') != null) {
      if (st.lista === 'ilegivel') return resposta(200, '{"data":[{"id":1,"situacao":{"id":2');   /* (200, o JSON cortado no meio: r.json() falha) */
      if (st.lista === 'erro200') return resposta(200, { error: { type: 'UNKNOWN_ERROR', description: 'teste: erro com status 200' } });
      if (st.lista !== 'ok') return resposta(st.lista, 'teste: a lista nao veio');
      const s1 = Number(u.searchParams.get('idSituacao'));
      return resposta(200, { data: Object.keys(st.pedidos).filter((id) => st.pedidos[id] === s1).map((id) => ({ id: Number(id), numero: 70000 + (Number(id) % 1000), situacao: { id: s1, valor: 1 } })) });
    }
    if (metodo === 'GET' && cam === '/pedidos/vendas') {
      if (st.cancelados) return resposta(st.cancelados, 'teste: a lista nao veio');
      const sit = Number(u.searchParams.get('idsSituacoes'));
      return resposta(200, { data: Object.keys(st.pedidos).filter((id) => st.pedidos[id] === sit).map((id) => ({ id: Number(id), situacao: { id: sit } })) });
    }
    /* (A231) a NF por id: st.nfe = { '<id>': { numero, chaveAcesso } }; st.nfeGet = <status> | 'ilegivel' | 'semData' */
    let mn = /^\/nfe\/(\d+)$/.exec(cam);
    if (mn && metodo === 'GET') {
      if (st.nfeGet === 'ilegivel') return resposta(200, '{"data":{"id":' + mn[1] + ',"numero":"1');
      if (st.nfeGet === 'semData') return resposta(200, { error: { type: 'X' } });
      if (st.nfeGet) return resposta(st.nfeGet, 'teste: a nota nao veio');
      const n = st.nfe && st.nfe[mn[1]];
      return n ? resposta(200, { data: Object.assign({ id: Number(mn[1]) }, n) }) : resposta(404, { error: { type: 'RESOURCE_NOT_FOUND' } });
    }
    let m = /^\/pedidos\/vendas\/(\d+)$/.exec(cam);
    if (m && metodo === 'GET') {
      if (st.demora && st.demora[m[1]]) await new Promise((r) => setTimeout(r, Number(st.demora[m[1]])));   /* (o `st` ja foi lido: responde o de quando chegou) */
      if (st.get === 'rede') throw new Error('teste: a rede caiu');
      if (st.get === 'torto') return resposta(200, { data: { id: Number(m[1]), numero: 1 } });   /* (200, sem a situacao) */
      if (st.get === 'ilegivel') return resposta(200, '{"data":{"id":' + m[1] + ',"situacao":{"id":2');   /* (200, o JSON cortado no meio: r.json() falha) */
      if (st.get === 'outro') return resposta(200, { data: { id: Number(m[1]) + 1, numero: 1, situacao: { id: 24, valor: 1 } } });   /* (A232) o detalhe de OUTRO pedido, em Verificado */
      if (st.get === 'semId') return resposta(200, { data: { numero: 1, situacao: { id: 24, valor: 1 } } });   /* (A232) sem o id do pedido, em Verificado */
      if (st.get === 'cru') return resposta(200, { id: Number(m[1]), numero: 1, situacao: { id: st.pedidos[m[1]], valor: 1 } });
      if (st.get) return resposta(st.get, 'teste: o pedido nao veio');
      if (!(m[1] in st.pedidos)) return resposta(404, { error: { type: 'RESOURCE_NOT_FOUND' } });
      if (st.outroPedido) return resposta(200, { data: { id: Number(m[1]) + 1, numero: 1, situacao: { id: st.pedidos[m[1]], valor: 1 } } });   /* (A231) o detalhe de OUTRO pedido */
      const nfDele = st.notas && st.notas[m[1]];   /* (A231) a nota vinculada: { id, numero?, chaveAcesso? } — ou nada */
      return resposta(200, { data: Object.assign({ id: Number(m[1]), numero: 70000 + (Number(m[1]) % 1000), situacao: { id: st.pedidos[m[1]], valor: 1 } }, nfDele ? { notaFiscal: nfDele } : {}) });
    }
    m = /^\/pedidos\/vendas\/(\d+)\/situacoes\/(\d+)$/.exec(cam);
    if (m && metodo === 'PATCH') {
      if (st.patch && st.patch !== 'sem_corpo') return resposta(st.patch, 'teste: a mudanca nao foi');
      if (!(m[1] in st.pedidos)) return resposta(404, { error: { type: 'RESOURCE_NOT_FOUND' } });
      if (st.pedidos[m[1]] === Number(m[2])) return resposta(400, { error: { description: 'A venda possui a mesma situação' } });
      st.pedidos[m[1]] = Number(m[2]);
      gravar(arq + '.novo', JSON.stringify(st)); fs.renameSync(arq + '.novo', arq);   /* (inteiro de uma vez: o teste le este arquivo enquanto o Bling de mentira grava) */
      if (st.patch === 'sem_corpo') return resposta(204, '');   /* (o Bling de verdade: 204, sem corpo — r.json() falha) */
      return resposta(200, {});
    }
    return resposta(503, 'teste: sem internet');
  };
}
/* (EXPEDICAO_TESTE_INTERNET_PENDURA=1: a ida à internet nunca responde — o teste do prazo do Supabase) */
const semInternet0 = process.env.EXPEDICAO_TESTE_INTERNET_PENDURA === '1' ? function () { return new Promise(() => {}); } : async function () { return resposta(503, 'teste: sem internet'); };
/* (A223) EXPEDICAO_TESTE_SUPABASE=<arquivo>: o Storage do Supabase de mentira. O arquivo diz o modo ('falha' | 'aceita' | 'pendura') e
   registra o que ele recebeu ({ modo, recebidos: [nome] }) — o teste muda o modo no meio */
let emCurso = 0, maximo = 0, pedidas = 0;
const supabaseDeMentira = (arq) => async function (url, opc) {
  const m = /\/storage\/v1\/object\/[^/]+\/([^?]+)$/.exec(String(url));
  /* (25/12) a LEITURA, com o depósito FECHADO: só com a chave do servidor; st.fotos = { '<nome>': base64 }; o que não existe é 400 com o 404 dentro, como o Storage */
  if (m && String((opc && opc.method) || 'GET').toUpperCase() === 'GET') {
    const st = JSON.parse(fs.readFileSync(arq, 'utf8')), sinal = opc && opc.signal;
    /* (quantas leituras vivas ao mesmo tempo, e quantas foram pedidas: a que não é CANCELADA continua viva) */
    emCurso++; maximo = Math.max(maximo, emCurso); pedidas++; fs.writeFileSync(arq + '.leituras', JSON.stringify({ maximo, pedidas }));
    const cancelada = new Promise((_, nao) => { if (sinal) sinal.addEventListener('abort', () => nao(new Error('The user aborted a request.'))); });
    try { await Promise.race([cancelada, st.modo === 'pendura' ? new Promise(() => {}) : new Promise((r) => setTimeout(r, st.demora || 0))]); } finally { emCurso--; }
    if (st.modo !== 'aceita') return resposta(503, 'teste: supabase fora');
    if (((opc && opc.headers) || {}).Authorization !== 'Bearer ' + process.env.SUPABASE_KEY || !(st.fotos || {})[m[1]]) return resposta(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
    return Object.assign(resposta(200, ''), { buffer: async () => Buffer.from(st.fotos[m[1]], 'base64') });
  }
  if (!m || String((opc && opc.method) || 'GET').toUpperCase() !== 'POST') return semInternet0(url, opc);
  const st = JSON.parse(fs.readFileSync(arq, 'utf8'));
  if (st.modo === 'pendura') return new Promise(() => {});
  if (st.modo !== 'aceita') return resposta(503, 'teste: supabase fora');
  st.recebidos = (st.recebidos || []).concat([m[1]]);
  fs.writeFileSync(arq, JSON.stringify(st));
  return resposta(200, { Key: m[1] });
};
const semInternet = process.env.EXPEDICAO_TESTE_SUPABASE ? supabaseDeMentira(process.env.EXPEDICAO_TESTE_SUPABASE) : semInternet0;
const alvo = require.resolve('node-fetch');
require.cache[alvo] = { id: alvo, filename: alvo, loaded: true, exports: process.env.EXPEDICAO_TESTE_BLING ? blingDeMentira(process.env.EXPEDICAO_TESTE_BLING) : semInternet, children: [], paths: [] };
