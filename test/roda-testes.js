'use strict';
/* test/roda-testes.js — `npm test`: roda cada test/*.test.js num processo a parte (com o server.js DE VERDADE, o disco numa
   pasta temporaria e sem internet — ver test/_servidor.js) e, quando o Playwright esta instalado, os de test/navegador/
   (dois navegadores de verdade). Sai com erro se algum falhar; o que foi pulado e DITO (pulado nao e aprovado). */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const aqui = __dirname;
const testes = fs.readdirSync(aqui).filter((f) => /\.test\.js$/.test(f)).sort().map((f) => path.join(aqui, f));
let temPlaywright = true;
try { require.resolve('playwright'); } catch (e) { temPlaywright = false; }
const nav = path.join(aqui, 'navegador');
const doNavegador = fs.existsSync(nav) ? fs.readdirSync(nav).filter((f) => /\.js$/.test(f)).sort().map((f) => path.join(nav, f)) : [];

let falhas = 0;
for (const t of testes.concat(temPlaywright ? doNavegador : [])) {
  const r = spawnSync(process.execPath, [t], { stdio: 'inherit', timeout: 300000 });
  if (r.status !== 0) { falhas++; console.error('✗ FALHOU: ' + path.relative(path.join(aqui, '..'), t)); }
}
if (!temPlaywright && doNavegador.length) console.warn('⚠ PULADO(S), sem o Playwright: ' + doNavegador.map((t) => path.relative(path.join(aqui, '..'), t)).join(', '));
if (falhas) { console.error('✗ ' + falhas + ' teste(s) falharam'); process.exit(1); }
console.log('✓ ' + (testes.length + (temPlaywright ? doNavegador.length : 0)) + ' teste(s) passaram' + (!temPlaywright && doNavegador.length ? ' (' + doNavegador.length + ' pulado(s))' : ''));
