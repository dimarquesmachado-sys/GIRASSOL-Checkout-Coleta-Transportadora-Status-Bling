'use strict';
/* test/_preparo.js — carregado ANTES do server.js nos testes:  node -r ./test/_preparo.js server.js
   O server.js grava em /data (o disco do Render) e fala com o Bling e o Supabase. Aqui, SEM mexer nele:
     · tudo que ele le ou grava em /data vai pra pasta EXPEDICAO_TESTE_DATA (a pasta temporaria do teste);
     · toda ida a internet (node-fetch) responde 503 — o teste nunca chama o Bling nem o Supabase de verdade. */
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

const semInternet = async function () {
  return { ok: false, status: 503, headers: { get: () => null }, text: async () => 'teste: sem internet', json: async () => ({}) };
};
const alvo = require.resolve('node-fetch');
require.cache[alvo] = { id: alvo, filename: alvo, loaded: true, exports: semInternet, children: [], paths: [] };
