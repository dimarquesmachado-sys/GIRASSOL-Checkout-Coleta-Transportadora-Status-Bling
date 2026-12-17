'use strict';
/* test/segredos-nao-saem.test.js — 17/12/2026. O dono, depois de ver a ADMIN_KEY dele dentro do JSON de uma rota de outro
   serviço: "Tem q ajustar essas configuracoes pra NUNCA LIBERAR A SENHA ADMIN KEY em nenhum acesso, teste, sonda, etc" …
   "Jamais pode entregar a admin key ou outras senhas."

   Sobe o server.js DE VERDADE (test/_servidor.js: disco numa pasta temporária, sem internet) com SENTINELAS no lugar das
   senhas — ADMIN_KEY, SESSION_SECRET, SUPABASE_KEY, o client secret do Bling, a chave do porteiro, a senha de cada usuário
   do USERS e os tokens do Bling no disco — e chama as rotas (as abertas, as do galpão com sessão, as de admin com a chave).
   Nenhuma sentinela, nem o começo de uma, pode aparecer em corpo, cabeçalho ou log.

   A) como roda em produção (a rede da saída ligada — saida-sem-segredo.js): inclusive o que a requisição TRAZ e alguma
      resposta ou log repete (a chave posta no caminho por engano; a consulta de um pedido bloqueado no proxy);
   B) com a rede DESLIGADA (SEGREDOS_SAIDA=desligado): nenhuma rota devolve segredo por conta própria.
   E a chave de admin passa a valer também pelo header x-admin-key (os outros serviços deixam de mandá-la na URL). */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { subir, pastaNova } = require('./_servidor');

const MARCA = 'S3NT-';
const S = { admin: 'S3NT-adminKey-9001x', sessao: 'S3NT-sessionSecret-9002x', supa: 'S3NT-supabaseKey-9003x', blingSegredo: 'S3NT-blingSecret-9004x', ritmo: 'S3NT-ritmoKey-9005x',
  senhaAna: 'S3NT-senhaDaAna-9006x', senhaBia: 'S3NT-senhaDaBia-9007x', acesso: 'S3NT-bling-acesso-0001', refresh: 'S3NT-bling-refresh-0002' };

function pedir(base, metodo, caminho, headers, corpo) {
  return new Promise((ok) => {
    const u = new URL(base + caminho);
    const dados = corpo === undefined ? null : Buffer.from(JSON.stringify(corpo));
    const h = Object.assign({}, headers || {}, dados ? { 'Content-Type': 'application/json', 'Content-Length': dados.length } : {});
    const rq = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: metodo, headers: h, agent: false }, (r) => {
      const p = []; r.on('data', (c) => p.push(c)); r.on('end', () => ok({ st: r.statusCode, h: r.headers, b: Buffer.concat(p).toString('utf8') }));
    });
    rq.on('error', (e) => ok({ st: 0, h: {}, b: 'erro: ' + e.message })); rq.setTimeout(30000, () => rq.destroy());
    if (dados) rq.write(dados);
    rq.end();
  });
}
function semSentinela(r, onde) {
  const tudo = r.b + '\n' + JSON.stringify(r.h);
  const i = tudo.indexOf(MARCA);
  assert.ok(i < 0, '[SEGREDO-NA-SAIDA] ' + onde + ' devolveu um segredo: …' + tudo.slice(Math.max(0, i - 160), i).replace(/\s+/g, ' ') + '«aqui»');
}

async function volta(nome, extraEnv, fn) {
  const pasta = pastaNova();
  fs.writeFileSync(path.join(pasta, 'bling-tokens.json'), JSON.stringify({ accessToken: S.acesso, refreshToken: S.refresh, tokenExpires: Date.now() + 4 * 3600e3, savedAt: new Date().toISOString() }));
  const srv = await subir(pasta, { env: Object.assign({ ADMIN_KEY: S.admin, SESSION_SECRET: S.sessao, SUPABASE_URL: 'https://exemplo.supabase.co', SUPABASE_KEY: S.supa, BLING_CLIENT_ID: 'cid', BLING_CLIENT_SECRET: S.blingSegredo,
    BLING_RITMO_URL: 'https://porteiro.exemplo', BLING_RITMO_KEY: S.ritmo, USERS: 'ana:' + S.senhaAna + ',bia:' + S.senhaBia }, extraEnv || {}) });
  try {
    const get = (c, h) => pedir(srv.url, 'GET', c, h);
    const post = (c, corpo, h) => pedir(srv.url, 'POST', c, h, corpo);
    await fn(get, post, () => srv.saida());
    await new Promise((ok) => setTimeout(ok, 500));
    return srv.saida();
  } finally { await srv.parar(); try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* pasta temporária */ } }
}

const K = '?k=' + encodeURIComponent(S.admin);
const KE = '&k=' + encodeURIComponent(S.admin);

/* nas duas voltas: nenhuma rota devolve segredo por conta própria */
async function rotas(get, post, rotulo) {
  /* o login devolve o token da SESSÃO (é dele mesmo) — e nada mais */
  let r = await post('/login', { usuario: 'ana', senha: S.senhaAna });
  const sessao = JSON.parse(r.b).token;
  assert.ok(r.st === 200 && sessao && JSON.parse(r.b).usuario === 'ana', rotulo + ': o login da ana tinha que entrar: ' + r.st);
  semSentinela(r, rotulo + ' › /login');
  semSentinela(await post('/login', { usuario: 'ana', senha: 'errada' }), rotulo + ' › /login (senha errada)');
  const SES = { 'x-session-token': sessao };

  /* as abertas */
  for (const c of ['/health', '/', '/callback', '/callback?code=codigo-de-teste', '/logout']) semSentinela(c === '/logout' ? await post(c, {}) : await get(c), rotulo + ' › ' + c.split('?')[0]);
  /* as do galpão, com a sessão */
  for (const c of ['/me', '/sync/data', '/nf-pedido/1', '/bling/pedidos/vendas?limite=1', '/bling/pedidos/vendas/1', '/photos/list']) {
    r = await get(c, SES);
    assert.ok(r.st > 0, rotulo + ': ' + c + ' não respondeu');
    semSentinela(r, rotulo + ' › ' + c.split('?')[0]);
  }
  /* as de admin, com a chave na URL */
  for (const c of ['/admin/backup' + K, '/admin/despacho-fila' + K, '/info/expedido?ids=1' + KE, '/info/situacoes' + K, '/info/count24' + K, '/info/pedido/1' + K, '/info/servico/1' + K, '/bling-nf/1' + K, '/info/teste-filtro' + K, '/info/teste-data' + K]) {
    r = await get(c);
    assert.ok(r.st !== 404, rotulo + ': ' + c.split('?')[0] + ' tinha que abrir com a chave (veio 404)');
    semSentinela(r, rotulo + ' › ' + c.split('?')[0]);
  }
  /* o backup leva os dados da operação — e nenhum token (os do Bling ficam de fora, como o comentário da rota promete) */
  r = await get('/admin/backup' + K);
  assert.ok(r.st === 200 && 'packages' in JSON.parse(r.b) && !/accessToken|refreshToken/.test(r.b), rotulo + ': o backup não leva os tokens do Bling');

  /* a chave de admin pelo HEADER: vale igual; a errada, e a chave da sessão no lugar dela, não abrem */
  r = await get('/admin/despacho-fila', { 'x-admin-key': S.admin });
  assert.strictEqual(r.st, 200, rotulo + ': a chave de admin no header x-admin-key tinha que abrir: ' + r.st);
  semSentinela(r, rotulo + ' › /admin/despacho-fila (chave no header)');
  assert.strictEqual((await get('/admin/despacho-fila', { 'x-admin-key': S.admin + 'x' })).st, 404, rotulo + ': chave errada no header');
  assert.strictEqual((await get('/admin/despacho-fila', { 'x-admin-key': '' })).st, 404, rotulo + ': header vazio');
  assert.strictEqual((await get('/admin/despacho-fila', SES)).st, 404, rotulo + ': a sessão do galpão não abre rota de admin');
  assert.strictEqual((await get('/admin/despacho-fila')).st, 404, rotulo + ': sem chave');
  assert.strictEqual((await get('/info/expedido?ids=1', { 'x-admin-key': S.admin })).st, 200, rotulo + ': o /info/expedido (que o Mover chama) abre pelo header');
}

(async () => {
  /* ── A) como em produção ── */
  const logA = await volta('A', {}, async (get, post, log) => {
    assert.ok(/\[segredos\] saída protegida: \d+ valor\(es\) de variável e 2 de arquivo de token \(1 arquivo\(s\)\)/.test(log()), 'a rede da saída tinha que subir com o servidor e ler o arquivo de token do Bling: ' + (/\[segredos\][^\n]*/.exec(log()) || ['(sem a linha)'])[0]);
    await rotas(get, post, 'A');
    /* o que a requisição TRAZ e a resposta repete: a chave posta no caminho por engano (o 404 do Express escreve o caminho) */
    let r = await get('/' + S.admin);
    assert.ok(r.st === 404 && /Cannot GET \/\*{6,}/.test(r.b), 'o 404 repete o caminho — com a chave coberta: ' + r.b.replace(/S3NT-[^\s<]*/g, '«SEGREDO»').slice(0, 200));
    semSentinela(r, 'A › 404 com a chave no caminho');
    /* SEM ORÁCULO (Codex, 17/12, neste PR): o que quem está de fora manda como PALPITE volta como veio — o começo da
       chave e a senha de um usuário. Se a resposta mudasse conforme o palpite acerta ou erra, dava pra descobrir a chave
       letra por letra, e testar senha sem passar pelo freio do login. */
    const palpite = '/apikey=' + S.admin.slice(0, 4) + '/' + S.admin.slice(0, 4);
    r = await get(palpite + '?k=' + S.admin.slice(0, 4));
    assert.ok(r.st === 404 && r.b.indexOf('Cannot GET ' + palpite + '<') >= 0, 'o começo de uma chave refletido no 404 não pode ser coberto: ' + r.b.slice(0, 300));
    r = await get('/' + S.senhaBia);
    assert.ok(r.st === 404 && r.b.indexOf('Cannot GET /' + S.senhaBia + '<') >= 0, 'a senha de um usuário refletida no 404 volta como veio (a resposta é a mesma pro palpite certo e pro errado)');
    /* …e o que o LOG repete: o proxy do Bling escreve o caminho bloqueado, com a consulta */
    const s = JSON.parse((await post('/login', { usuario: 'bia', senha: S.senhaBia })).b).token;
    r = await get('/bling/contatos?x=1' + KE, { 'x-session-token': s });
    assert.strictEqual(r.st, 403, 'caminho fora da lista do proxy é recusado');
    semSentinela(r, 'A › proxy bloqueado');
    for (let i = 0; i < 40 && !/Proxy Bling bloqueado: GET \/contatos/.test(log()); i++) await new Promise((ok) => setTimeout(ok, 100));
    assert.ok(/Proxy Bling bloqueado: GET \/contatos\?x=1&k=\*{6,}/.test(log()), 'o log do proxy bloqueado tinha que ter a consulta, com a chave coberta: ' + (/Proxy Bling bloqueado[^\n]*/.exec(log()) || ['(sem a linha)'])[0].replace(/S3NT-\S*/g, '«SEGREDO»'));
  });
  { const i = logA.indexOf(MARCA);
    assert.ok(i < 0, '[SEGREDO-NA-SAIDA] o log do servidor tem um segredo: …' + logA.slice(Math.max(0, i - 220), i).replace(/\n/g, ' ⏎ ') + '«aqui»'); }

  /* ── B) a rede desligada: nenhuma rota devolve segredo por conta própria, nem escreve no log ── */
  const logB = await volta('B', { SEGREDOS_SAIDA: 'desligado' }, async (get, post, log) => {
    assert.ok(/a proteção da saída está DESLIGADA/.test(log()), 'a volta B roda sem a rede da saída');
    await rotas(get, post, 'B (sem a rede)');
  });
  { const i = logB.indexOf(MARCA);
    assert.ok(i < 0, '[SEGREDO-NA-SAIDA] sem a rede da saída, o log tem um segredo: …' + logB.slice(Math.max(0, i - 220), i).replace(/\n/g, ' ⏎ ') + '«aqui»'); }

  console.log('✓ segredos-nao-saem: nenhuma rota devolve chave, senha nem token (com a rede da saída e sem ela); a rede cobre o que a requisição traz e a resposta ou o log repetem; a chave de admin vale pelo header x-admin-key');
})().catch((e) => { console.error('✗ segredos-nao-saem FALHOU:', e && (e.stack || e.message)); process.exit(1); });
