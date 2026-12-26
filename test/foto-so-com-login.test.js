'use strict';
/* test/foto-so-com-login.test.js — A FOTO DA ETIQUETA SÓ COM LOGIN (25/12/2026 — o dono: "e não teria q fazer o mesmo no supabase do
   expedição tb?"). O server.js DE VERDADE com o Storage de mentira FECHADO (test/_preparo.js: só lê com a chave do servidor):
     1. sem login, com cookie mexido, vencido, ou com a sessão no lugar dele: nada; logado: a foto, como imagem;
     2. o cookie nasce no login, ao abrir o app e ao pedir uma foto (nunca nas rotas da operação); não vale como sessão; sair o derruba;
     3. não existe = 404; o depósito fora ou pendurado = 502, no prazo (nunca "não existe"); o que não é imagem não sai; erro não fica guardado;
     4. a foto ainda no disco também sai; e nenhuma resposta traz mais o endereço público;
     5. as telas: o endereço público gravado no bipe antigo vira o do servidor. (No navegador: test/navegador/foto-so-com-login.js) */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const T = require('./_servidor.js');
const { criar } = require('../fotos-com-login.js');
const PUB = path.join(__dirname, '..', 'public');
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('a etiqueta')]), PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(9)]);

const tkBom = () => Buffer.from(JSON.stringify({ u: 'ana', exp: Date.now() + 9e6 })).toString('base64url') + '.x';
(async () => {
  const pasta = T.pastaNova(), sup = path.join(pasta, 'supabase-de-mentira.json'); let s = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  const modo = (m) => fs.writeFileSync(sup, JSON.stringify({ modo: m, fotos: { 'scan_girassol_A': JPG.toString('base64'), 'lote_ml_1_0': PNG.toString('base64'), 'pagina': Buffer.from('<script>1</script>').toString('base64') } }));
  const leituras = () => JSON.parse(fs.readFileSync(sup + '.leituras', 'utf8'));
  modo('aceita');
  try {
    s = await T.subir(pasta, { env: { SUPABASE_KEY: 'chave-de-teste', SUPABASE_URL: 'https://supabase.teste', EXPEDICAO_TESTE_SUPABASE: sup, FOTO_SUPABASE_PRAZO_MS: '400', FOTO_LEITURA_PRAZO_MS: '1500' } });
    const ir = async (c, h, m) => { const r = await fetch(s.url + c, { method: m || 'GET', headers: h || {} }); return { st: r.status, h: r.headers, b: Buffer.from(await r.arrayBuffer()) }; };
    const ver = (k, h) => ir('/photos/ver/' + k, h), biscoito = (r) => (r.h.get('set-cookie') || '').split(';')[0];
    const lg = await fetch(s.url + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-proto': 'https' }, body: JSON.stringify({ usuario: 'ana', senha: 'senha-da-ana' }) });
    const tk = (await lg.json()).token, linha = lg.headers.get('set-cookie') || '', ck = linha.split(';')[0];

    /* 1 e 2 */
    assert.ok(/^exp_foto=[\w-]+\.[\w-]+; Path=\/photos\/ver; Max-Age=(86400|86399); HttpOnly; SameSite=Strict; Secure$/.test(linha), linha);
    let r = await ver('scan_girassol_A', { cookie: ck });
    assert.ok(r.st === 200 && r.b.equals(JPG) && r.h.get('content-type') === 'image/jpeg' && r.h.get('x-content-type-options') === 'nosniff' && r.h.get('cache-control') === 'private, no-cache', 'logado vê a foto: ' + r.st);
    assert.strictEqual((await ver('lote_ml_1_0', { cookie: 'outro=1; ' + ck })).h.get('content-type'), 'image/png', 'a do veículo também');
    assert.strictEqual((await ver('scan_girassol_A', { 'x-session-token': tk })).st, 200, 'a sessão no cabeçalho também vale');
    const segredo = 'segredo-do-teste', falso = (exp, seg) => { let v = ''; criar({ segredo: seg }).dar({ headers: {} }, { append: (_, x) => { v = x.split(';')[0]; } }, Buffer.from(JSON.stringify({ u: 'ana', exp })).toString('base64url') + '.x'); return v; };
    assert.strictEqual((await ver('scan_girassol_A', { cookie: falso(Date.now() + 9e6, segredo) })).st, 200, '(o cookie do teste é igual ao do servidor)');
    for (const [q, h] of [['sem nada', {}], ['mexido', { cookie: ck.slice(0, -2) + 'xx' }], ['de outro segredo', { cookie: falso(Date.now() + 9e6, 'outro') }], ['vencido', { cookie: falso(Date.now() - 1, segredo) }], ['a sessão no lugar do cookie', { cookie: 'exp_foto=' + tk }]]) {
      r = await ver('scan_girassol_A', h); assert.ok(r.st === 401 && !r.b.includes('etiqueta') && r.h.get('cache-control') !== 'private, no-cache', q + ': ' + r.st);
    }
    assert.strictEqual((await s.pedir('GET', '/me', undefined, ck.slice(9))).st, 401, 'o cookie da foto não vale como sessão');
    /* quem já estava logado ganha o cookie ao abrir o app (/me) ou ao pedir uma foto; as rotas da OPERAÇÃO não mexem com ele */
    for (const c of ['/me', '/photos/scan/scan_girassol_A', '/photos/lote/ml_1/0']) { r = await ir(c, { 'x-session-token': tk }); assert.strictEqual((await ver('scan_girassol_A', { cookie: biscoito(r) })).st, 200, c); }
    assert.strictEqual(biscoito(await ir('/sync/data', { 'x-session-token': tk })), '', 'a sincronização fica como sempre foi'); assert.strictEqual(biscoito(await ir('/me', {})), '', 'sem login não ganha');
    /* (Codex #79) saiu: o cookie some, e o que chegar ATRASADO, de uma resposta que já estava a caminho, também não vale; quem entra de novo vê */
    const tkS = await s.entrar('gil'), dele = biscoito(await ir('/me', { 'x-session-token': tkS })); assert.strictEqual((await ver('scan_girassol_A', { cookie: dele })).st, 200);
    assert.ok(/^exp_foto=;.*Max-Age=0/.test((await ir('/logout', { 'x-session-token': tkS }, 'POST')).h.get('set-cookie')), 'sair apaga o cookie');
    assert.strictEqual((await ver('scan_girassol_A', { cookie: dele })).st, 401, 'o cookie da sessão que saiu não vale'); assert.strictEqual((await ver('scan_girassol_A', { cookie: biscoito(await ir('/me', { 'x-session-token': tkS })) })).st, 401, 'nem o que chega depois');
    assert.strictEqual((await ver('scan_girassol_A', { cookie: ck })).st, 200, 'os outros aparelhos seguem'); await new Promise((ok) => setTimeout(ok, 5));
    assert.strictEqual((await ver('scan_girassol_A', { cookie: biscoito(await ir('/me', { 'x-session-token': await s.entrar('gil') })) })).st, 200, 'entrou de novo: vê');
    await ir('/logout', { 'x-session-token': 'qualquer.coisa' }, 'POST'); await ir('/logout', {}, 'POST'); assert.strictEqual((await ver('scan_girassol_A', { cookie: ck })).st, 200, 'sair sem sessão não derruba ninguém');

    /* (Codex #79) o navegador pergunta sempre: logado e recente, 304 sem baixar; sem o login, 401 mesmo com a foto guardada; velha, baixa de novo */
    const et = (await ver('scan_girassol_A', { cookie: ck })).h.get('etag'), pede = (e, c) => ver('scan_girassol_A', Object.assign({ 'if-none-match': e }, c ? { cookie: c } : {}));
    assert.ok(/^W\/"foto-\d{13}"$/.test(et), et); modo('falha');
    r = await pede(et, ck); assert.deepStrictEqual([r.st, r.b.length, r.h.get('etag'), r.h.get('cache-control')], [304, 0, et, 'private, no-cache'], 'recente: nem vai ao depósito');
    assert.strictEqual((await pede(et)).st, 401, 'saiu do app: a foto guardada não vale'); modo('aceita');
    for (const e of ['W/"foto-' + (Date.now() - 3600001) + '"', 'W/"foto-' + (Date.now() + 60000) + '"', '"x"']) assert.strictEqual((await pede(e, ck)).st, 200, e);

    /* 3 */
    r = await ver('nao_tem', { cookie: ck }); assert.ok(r.st === 404 && r.h.get('cache-control') === 'no-store', 'não existe: ' + r.st);
    assert.strictEqual((await ver('..%2fsegredo', { cookie: ck })).st, 400); assert.strictEqual((await ver('pagina', { cookie: ck })).st, 415, 'o que não é imagem não sai');
    modo('falha'); r = await ver('scan_girassol_A', { cookie: ck }); assert.ok(r.st === 502 && r.h.get('cache-control') === 'no-store', 'fora: ' + r.st);

    /* 4 */
    modo('falha');
    r = await s.pedir('POST', '/photos/scan', { key: 'scan_girassol_D', photo: 'data:image/jpeg;base64,' + JPG.toString('base64') }, tk); assert.ok(r.j.ok && !r.j.url);
    assert.ok((await ver('scan_girassol_D', { cookie: ck })).b.equals(JPG), 'a que ainda está no disco');
    modo('aceita');
    assert.deepStrictEqual((await s.pedir('GET', '/photos/scan/scan_girassol_A', undefined, tk)).j, { url: '/photos/ver/scan_girassol_A' });
    assert.deepStrictEqual((await s.pedir('GET', '/photos/lote/ml_1/0', undefined, tk)).j, { url: '/photos/ver/lote_ml_1_0', photo: '/photos/ver/lote_ml_1_0' }, 'a tela antiga, ainda aberta, também abre');

    /* (o dono: "Expedição não pode falhar em hipótese alguma!") 60 fotos de uma vez com o depósito lento: no máximo 4 juntas, todas chegam, e a operação não espera por elas */
    fs.writeFileSync(sup, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(sup, 'utf8')), { demora: 40 })));
    const muitas = Promise.all(Array.from({ length: 60 }, () => ver('scan_girassol_A', { cookie: ck }))); await new Promise((ok) => setTimeout(ok, 100));
    const t0 = Date.now(); assert.strictEqual((await s.pedir('POST', '/sync/scans', { scans: [] }, tk)).st, 200); assert.strictEqual((await s.pedir('GET', '/sync/data', undefined, tk)).st, 200);
    const espera = Date.now() - t0; assert.ok(espera < 400, 'o bipe e o download não esperam as fotos: ' + espera + ' ms');
    assert.ok((await muitas).every((x) => x.st === 200 && x.b.equals(JPG)), 'as 60 chegam'); assert.strictEqual(leituras().maximo, 4, 'no máximo 4 juntas');
    /* o depósito fora no meio da fila não a prende */
    modo('falha'); assert.ok((await Promise.all(Array.from({ length: 12 }, () => ver('scan_girassol_A', { cookie: ck })))).every((x) => x.st === 502)); modo('aceita');
    assert.strictEqual((await ver('scan_girassol_A', { cookie: ck })).st, 200, 'voltou: a fila anda');
    /* o depósito só LENTO, com fila maior que o prazo: as do fim da fila não vêm, mas isso não é "fora" — a seguinte vem */
    fs.writeFileSync(sup, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(sup, 'utf8')), { demora: 400 })));
    { const l = await Promise.all(Array.from({ length: 24 }, () => ver('scan_girassol_A', { cookie: ck }))), n = l.filter((x) => x.st === 200).length; assert.ok(n >= 8 && n < 24 && l.every((x) => x.st === 200 || x.st === 502), 'lento: vieram ' + n); }
    assert.strictEqual((await ver('scan_girassol_A', { cookie: ck })).st, 200, 'lento não é fora');
    /* (Codex #79) o depósito PENDURADO: ninguém espera mais que o prazo (contando a fila), a leitura é cancelada antes de passar a vez (nunca mais de 4
       vivas), e logo depois responde na hora, sem insistir; a operação não sente */
    modo('pendura'); const t1 = Date.now(), presas = Promise.all(Array.from({ length: 30 }, () => ver('scan_girassol_A', { cookie: ck })));
    await new Promise((ok) => setTimeout(ok, 100)); const t2 = Date.now(); assert.strictEqual((await s.pedir('POST', '/sync/scans', { scans: [] }, tk)).st, 200); assert.ok(Date.now() - t2 < 300, 'o bipe não espera');
    assert.ok((await presas).every((x) => x.st === 502)); assert.ok(Date.now() - t1 < 2600, 'todas soltas no prazo: ' + (Date.now() - t1) + ' ms'); assert.strictEqual(leituras().maximo, 4, 'pendurado: nunca mais de 4 vivas');
    const antes = leituras().pedidas, t3 = Date.now(); assert.strictEqual((await ver('scan_girassol_A', { cookie: ck })).st, 502); assert.ok(leituras().pedidas === antes && Date.now() - t3 < 200, 'logo depois: responde na hora, sem insistir');
    assert.strictEqual((await ver('scan_girassol_D', { cookie: ck })).st, 200, 'a que está no disco sai mesmo assim');
  } finally { fim = true; if (s) await s.parar(); fs.rmSync(pasta, { recursive: true, force: true }); }

  /* o cookie da foto com defeito não derruba o login nem a abertura do app; e o requireAuth (por onde passam bipe, lote e despacho) não o conhece */
  { const c = criar({ segredo: 'x' }), quebrado = { append() { throw new Error('quebrado de propósito'); } }, _e = console.error; console.error = () => {}; try { c.dar({ headers: {} }, quebrado, 'x.y'); c.dar({ headers: {} }, quebrado, tkBom()); c.tirar({ headers: {} }, quebrado, 'torto'); } finally { console.error = _e; } }
  { const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), i = srv.indexOf('function requireAuth('), corpo = srv.slice(i, srv.indexOf('\n}\n', i)); assert.ok(i > 0 && corpo.includes('verifyToken') && !/foto/i.test(corpo), 'a porta da operação não depende da foto'); }

  /* 5 */
  const f12 = fs.readFileSync(path.join(PUB, '12-sync-init.js'), 'utf8'), m = {}; vm.createContext(m);
  vm.runInContext(f12.slice(f12.indexOf('function chaveFotoAntiga'), f12.indexOf('// o armazenamento da fila')), m);
  const PUBL = 'https://projeto.supabase.co/storage/v1/object/public/expedicao/';
  assert.deepStrictEqual([m.fotoDoBipe({ photoUrl: PUBL + 'scan_E1_2026-12-01' }), m.fotoDoBipe({ photo: PUBL + 'velha' }), m.fotoDoBipe({ photoKey: 'k1' }), m.fotoDoBipe({ etiqueta: 'E 2', date: '2026-12-01' }), m.fotoDoBipe({ photo: 'data:image/jpeg;base64,AA', photoUrl: PUBL + 'x' })],
    ['/photos/ver/scan_E1_2026-12-01', '/photos/ver/velha', '/photos/ver/k1', '/photos/ver/scan_E%202_2026-12-01', 'data:image/jpeg;base64,AA']);
  for (const f of fs.readdirSync(PUB).filter((n) => /\.(js|html)$/.test(n) && n !== '12-sync-init.js')) assert.ok(!/supabase\.co|object\/public/.test(fs.readFileSync(path.join(PUB, f), 'utf8')), f + ' ainda usa o endereço público');
  console.log('ok — a foto da etiqueta só com login: o cookie só serve pra ela, o depósito pode ficar fechado, "não respondeu" não vira "não existe", e nenhuma tela usa o endereço público');
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
