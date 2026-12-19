'use strict';
/* test/_servidor.js — sobe o server.js DE VERDADE num processo a parte, com o disco numa pasta temporaria e sem internet
   (test/_preparo.js), e devolve como falar com ele. Reiniciar = parar e subir de novo na MESMA pasta: e assim que o teste
   prova o que sobrevive a um deploy/restart do Render. */
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const USERS = 'ana:senha-da-ana,bia:senha-da-bia,eva:senha-da-eva,gil:senha-da-gil,ivo:senha-da-ivo,joana:senha-da-joana';   /* (18/12, A347) a Eva, o Gil e o Ivo: um usuário pra cada cenário que não pode herdar a coleta em andamento de outro */
const ADMIN_KEY = 'chave-do-teste';

function portaLivre() {
  return new Promise((ok, nao) => {
    const s = net.createServer();
    s.on('error', nao);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
  });
}
function pastaNova() { return fs.mkdtempSync(path.join(os.tmpdir(), 'expedicao-teste-')); }

/* `opc.bling`: uma pasta — as chamadas ao Bling vao pro Bling de mentira do test/_preparo.js (com um token de teste) */
async function subir(pasta, opc) {
  const porta = await portaLivre();
  const comBling = opc && opc.bling ? { EXPEDICAO_TESTE_BLING: opc.bling, BLING_ACCESS_TOKEN: 'token-de-teste' } : {};
  const saida = [];
  const proc = spawn(process.execPath, ['-r', path.join(__dirname, '_preparo.js'), path.join(RAIZ, 'server.js')], {
    cwd: RAIZ,
    env: Object.assign({}, process.env, { PORT: String(porta), USERS, ADMIN_KEY, SESSION_SECRET: 'segredo-do-teste', EXPEDICAO_TESTE_DATA: pasta,
      BLING_CLIENT_ID: '', BLING_CLIENT_SECRET: '', BLING_ACCESS_TOKEN: '', BLING_REFRESH_TOKEN: '', SUPABASE_KEY: '', BLING_RITMO_URL: '', BLING_RITMO_KEY: '' }, comBling, (opc && opc.env) || {}),   /* (opc.env: variáveis do teste, ex. SUPABASE_KEY) */
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (d) => saida.push(String(d)));
  proc.stderr.on('data', (d) => saida.push(String(d)));
  let morreu = null;
  proc.on('exit', (c) => { morreu = c == null ? 'sinal' : c; });
  const url = 'http://127.0.0.1:' + porta;
  const fim = Date.now() + 15000;
  for (;;) {
    if (morreu != null) throw new Error('o servidor de teste caiu ao subir (saida ' + morreu + '):\n' + saida.join(''));
    try { const r = await fetch(url + '/health'); if (r.status === 200) break; } catch (e) { /* ainda subindo */ }
    if (Date.now() > fim) { proc.kill('SIGKILL'); throw new Error('o servidor de teste nao subiu em 15 s:\n' + saida.join('')); }
    await new Promise((s) => setTimeout(s, 100));
  }
  async function pedir(metodo, caminho, corpo, token) {
    const r = await fetch(url + caminho, { method: metodo, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { 'x-session-token': token } : {}),
      body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    let j = null; try { j = await r.json(); } catch (e) { /* sem corpo */ }
    return { st: r.status, j };
  }
  async function entrar(usuario) {
    const r = await pedir('POST', '/login', { usuario, senha: 'senha-da-' + usuario });
    if (r.st !== 200 || !r.j || !r.j.token) throw new Error('login de teste falhou: ' + r.st);
    return r.j.token;
  }
  function parar() {
    return new Promise((ok) => {
      if (morreu != null) return ok();
      proc.on('exit', () => ok());
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (e) { /* ja saiu */ } }, 3000);
    });
  }
  return { url, pedir, entrar, parar, saida: () => saida.join(''), pasta };
}

module.exports = { subir, pastaNova, ADMIN_KEY };
