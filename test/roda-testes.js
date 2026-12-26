'use strict';
/* test/roda-testes.js — `npm test`: roda cada test/*.test.js num processo a parte (com o server.js DE VERDADE, o disco numa
   pasta temporaria e sem internet — ver test/_servidor.js) e, quando o Playwright esta instalado, os de test/navegador/
   (dois navegadores de verdade). Sai com erro se algum falhar; o que foi pulado e DITO (pulado nao e aprovado).
   (18/12, auditoria do Codex A348) Sem o Playwright o comando passava com um teste a menos — e um dos dois erros da auditoria
   so aparecia no navegador. Agora: o fim diz EXECUTADOS e PULADOS em separado, e com EXIGIR_NAVEGADOR=1 (a verificacao de
   mudanca na coleta; o CI) a falta do Playwright e ERRO, nao aviso. Sem a variavel segue como era (o `npm test` rapido de
   quem nao tem o navegador instalado).
   (26/12) TESTES_PARALELOS=n roda n de cada vez (no CI, 6): dos 10 min e meio, quase tudo era teste ESPERANDO, nao processando.
   Cada um no processo e na pasta temporaria dele, e a saida sai inteira quando ele termina (dois testes nao se misturam no log).
   Sem a variavel segue um por vez. Os do navegador, os mais longos, saem na frente. */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const aqui = __dirname;
/* RODA_TESTES_SO: so pros testes do proprio executor (um filtro no nome do arquivo) */
const SO = process.env.RODA_TESTES_SO || '';
const testes = fs.readdirSync(aqui).filter((f) => /\.test\.js$/.test(f) && (!SO || f.indexOf(SO) !== -1)).sort().map((f) => path.join(aqui, f));
let temPlaywright = true;
try { require.resolve('playwright'); } catch (e) { temPlaywright = false; }
const nav = path.join(aqui, 'navegador');
const doNavegador = fs.existsSync(nav) ? fs.readdirSync(nav).filter((f) => /\.js$/.test(f)).sort().map((f) => path.join(nav, f)) : [];

const N = Math.max(1, Math.min(8, Math.trunc(Number(process.env.TESTES_PARALELOS)) || 1));
const PRAZO = Number(process.env.RODA_TESTES_PRAZO_MS) || 300000;   /* RODA_TESTES_PRAZO_MS: so pros testes do proprio executor */
const rodando = new Set();
/* o repositorio e so leitura pros testes: o que um escrevesse nele, outro leria no meio (test/_repo-so-leitura.js) */
const trava = path.join(aqui, '_repo-so-leitura.js');
const OPCOES = ((process.env.NODE_OPTIONS || '') + (fs.existsSync(trava) ? ' --require ' + JSON.stringify(trava) : '')).trim();
/* o teste e tudo o que ele abriu (servidor, navegador): cada um lidera o grupo dele */
const encerrar = (f) => { try { process.kill(-f.pid, 'SIGKILL'); } catch (e) { /* ja saiu */ } };
for (const [sinal, codigo] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(sinal, () => { for (const f of rodando) encerrar(f); process.exit(codigo); });

function rodar(t) {
  return new Promise((pronto) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exp-')), partes = [];
    const f = spawn(process.execPath, [t], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { TMPDIR: tmp, TMP: tmp, TEMP: tmp, NODE_OPTIONS: OPCOES }) });
    rodando.add(f);
    const sai = (b) => { if (N === 1) process.stdout.write(b); else partes.push(b); };
    f.stdout.on('data', sai); f.stderr.on('data', sai);
    let parado = false, feito = false;
    const relogio = setTimeout(() => { parado = true; encerrar(f); }, PRAZO);
    const fim = (ok, extra) => {
      if (feito) return; feito = true; clearTimeout(relogio); rodando.delete(f);
      if (partes.length) process.stdout.write(Buffer.concat(partes));
      if (!ok) console.error('✗ FALHOU: ' + path.relative(path.join(aqui, '..'), t) + (parado ? ' (parado: passou de ' + Math.round(PRAZO / 1000) + ' s)' : '') + (extra || ''));
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* segue */ }
      pronto(ok);
    };
    f.on('error', (e) => fim(false, ' (' + e.message + ')'));
    f.on('exit', () => encerrar(f));   /* o que ele deixou aberto nao fica rodando, nem segura a saida */
    f.on('close', (codigo) => fim(codigo === 0 && !parado));
  });
}

(async () => {
const fila = N === 1 ? testes.concat(temPlaywright ? doNavegador : []) : (temPlaywright ? doNavegador : []).concat(testes);
const total = fila.length;
let falhas = 0, executados = 0;
const trabalhar = async () => { for (let t = fila.shift(); t; t = fila.shift()) { const ok = await rodar(t); executados++; if (!ok) falhas++; } };
await Promise.all(Array.from({ length: N }, trabalhar));
const pulados = temPlaywright ? 0 : doNavegador.length;
if (pulados) console.warn('⚠ PULADO(S), sem o Playwright: ' + doNavegador.map((t) => path.relative(path.join(aqui, '..'), t)).join(', '));
console.log('executados: ' + executados + ' · pulados: ' + pulados + ' · falharam: ' + falhas);
if (executados !== total) { console.error('✗ só ' + executados + ' de ' + total + ' testes rodaram'); process.exit(1); }
if (falhas) { console.error('✗ ' + falhas + ' teste(s) falharam'); process.exit(1); }
if (pulados && process.env.EXIGIR_NAVEGADOR === '1') { console.error('✗ EXIGIR_NAVEGADOR=1 e o Playwright não está instalado: ' + pulados + ' teste(s) de navegador NÃO rodaram — pulado não é aprovado'); process.exit(1); }
console.log('✓ ' + executados + ' teste(s) passaram' + (pulados ? ' (' + pulados + ' pulado(s))' : ''));
})();
