'use strict';
/* test/roda-testes.js — `npm test`: roda cada test/*.test.js num processo a parte (com o server.js DE VERDADE, o disco numa
   pasta temporaria e sem internet — ver test/_servidor.js) e, quando o Playwright esta instalado, os de test/navegador/
   (dois navegadores de verdade). Sai com erro se algum falhar; o que foi pulado e DITO (pulado nao e aprovado).
   (18/12, auditoria do Codex A348) Sem o Playwright o comando passava com um teste a menos — e um dos dois erros da auditoria
   so aparecia no navegador. Agora: o fim diz EXECUTADOS e PULADOS em separado, e com EXIGIR_NAVEGADOR=1 (a verificacao de
   mudanca na coleta; o CI) a falta do Playwright e ERRO, nao aviso. Sem a variavel segue como era (o `npm test` rapido de
   quem nao tem o navegador instalado). */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const aqui = __dirname;
/* RODA_TESTES_SO: so pros testes do proprio executor (um filtro no nome do arquivo) */
const SO = process.env.RODA_TESTES_SO || '';
const testes = fs.readdirSync(aqui).filter((f) => /\.test\.js$/.test(f) && (!SO || f.indexOf(SO) !== -1)).sort().map((f) => path.join(aqui, f));
let temPlaywright = true;
try { require.resolve('playwright'); } catch (e) { temPlaywright = false; }
const nav = path.join(aqui, 'navegador');
const doNavegador = fs.existsSync(nav) ? fs.readdirSync(nav).filter((f) => /\.js$/.test(f)).sort().map((f) => path.join(nav, f)) : [];

let falhas = 0;
for (const t of testes.concat(temPlaywright ? doNavegador : [])) {
  const r = spawnSync(process.execPath, [t], { stdio: 'inherit', timeout: 300000 });
  if (r.status !== 0) { falhas++; console.error('✗ FALHOU: ' + path.relative(path.join(aqui, '..'), t)); }
}
const executados = testes.length + (temPlaywright ? doNavegador.length : 0);
const pulados = temPlaywright ? 0 : doNavegador.length;
if (pulados) console.warn('⚠ PULADO(S), sem o Playwright: ' + doNavegador.map((t) => path.relative(path.join(aqui, '..'), t)).join(', '));
console.log('executados: ' + executados + ' · pulados: ' + pulados + ' · falharam: ' + falhas);
if (falhas) { console.error('✗ ' + falhas + ' teste(s) falharam'); process.exit(1); }
if (pulados && process.env.EXIGIR_NAVEGADOR === '1') { console.error('✗ EXIGIR_NAVEGADOR=1 e o Playwright não está instalado: ' + pulados + ' teste(s) de navegador NÃO rodaram — pulado não é aprovado'); process.exit(1); }
console.log('✓ ' + executados + ' teste(s) passaram' + (pulados ? ' (' + pulados + ' pulado(s))' : ''));
