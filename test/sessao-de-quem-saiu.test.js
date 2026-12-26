'use strict';
/* 26/12/2026 — SÓ ENTRA, E SÓ CONTINUA, QUEM ESTÁ NA LISTA. O dono: "quem me garante q o mesmo erro de acesso não ta no dashboard, no checkout,
   no devolucoes etc?!". Com o server.js de verdade: nome de fora da lista não entra, seja qual for; quem saiu da lista (USERS) perde a
   sessão na hora, inclusive pra foto, e os outros continuam; trocar o x-forwarded-for não escapa do limite de senhas erradas, nem trocar de
   rede a cada tentativa. */
const assert = require('assert');
const fs = require('fs');
const { subir, pastaNova } = require('./_servidor');

const pede = async (url, metodo, caminho, corpo, cab) => { const r = await fetch(url + caminho, { method: metodo, headers: Object.assign({ 'Content-Type': 'application/json' }, cab || {}), body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* */ } return { st: r.status, j, cookie: (r.headers.get('set-cookie') || '').split(';')[0] }; };

(async () => {
  const pasta = pastaNova();
  let srv = await subir(pasta);
  try {
    for (const n of Object.getOwnPropertyNames(Object.prototype).concat(['fulano', '', 'ANA'])) for (const s of [String(({})[n]), '', 'undefined', null, ['senha-da-ana']]) {
      const r = await pede(srv.url, 'POST', '/login', { usuario: n, senha: s }, { 'cf-connecting-ip': '10.0.' + n.length + '.' + String(s).length });
      assert.ok(r.st === 401 && !(r.j && r.j.token), JSON.stringify([n, s]) + ' não entra: ' + r.st);
    }
    const login = (usuario, senha, cab) => pede(srv.url, 'POST', '/login', { usuario, senha }, cab);
    const ana = await login('ana', 'senha-da-ana', { 'cf-connecting-ip': '1.1.1.1' }), bia = await login('bia', 'senha-da-bia', { 'cf-connecting-ip': '1.1.1.1' });
    assert.ok(ana.j.token && bia.j.token && ana.cookie);

    /* o limite: o x-forwarded-for trocado a cada vez não escapa */
    for (let i = 0; i < 10; i++) assert.strictEqual((await login('eva', 'x' + i, { 'cf-connecting-ip': '2.2.2.2', 'x-forwarded-for': '9.9.9.' + i })).st, 401);
    assert.strictEqual((await login('eva', 'senha-da-eva', { 'cf-connecting-ip': '2.2.2.2', 'x-forwarded-for': '9.9.9.99' })).st, 429, 'o mesmo aparelho, mesmo trocando o x-forwarded-for');
    assert.strictEqual((await login('eva', 'senha-da-eva', { 'cf-connecting-ip': '3.3.3.3' })).st, 200, 'de outro lugar ela entra');
    /* …nem trocar de rede a cada tentativa */
    for (let i = 0; i < 30; i++) assert.strictEqual((await login('gil', 'x' + i, { 'cf-connecting-ip': '4.4.4.' + i })).st, 401, 'gil ' + i);
    assert.strictEqual((await login('gil', 'senha-da-gil', { 'cf-connecting-ip': '4.4.4.99' })).st, 429, 'o mesmo nome, de qualquer lugar');
    assert.strictEqual((await login('ivo', 'senha-da-ivo', { 'cf-connecting-ip': '4.4.4.99' })).st, 200, 'os outros nomes seguem');

    const me = (t) => pede(srv.url, 'GET', '/me', undefined, { 'x-session-token': t }), foto = (cab) => pede(srv.url, 'GET', '/photos/ver/nao-existe.jpg', undefined, cab);
    assert.strictEqual((await me(ana.j.token)).st, 200);
    const fotoAntes = (await foto({ cookie: ana.cookie })).st;
    assert.notStrictEqual(fotoAntes, 401, 'com o login a foto não pede pra entrar');
    await srv.parar();

    /* a Ana saiu da lista (o Render reinicia o serviço ao trocar a variável) */
    srv = await subir(pasta, { env: { USERS: 'bia:senha-da-bia' } });
    const me2 = (t) => pede(srv.url, 'GET', '/me', undefined, { 'x-session-token': t }), foto2 = (cab) => pede(srv.url, 'GET', '/photos/ver/nao-existe.jpg', undefined, cab);
    assert.strictEqual((await me2(ana.j.token)).st, 401, 'quem saiu da lista perde a sessão na hora');
    assert.strictEqual((await foto2({ cookie: ana.cookie })).st, 401, '…e a foto');
    assert.strictEqual((await me2(bia.j.token)).st, 200, 'quem continua na lista segue logado');
    assert.strictEqual((await foto2({ cookie: bia.cookie })).st, fotoAntes);
  } finally { await srv.parar(); fs.rmSync(pasta, { recursive: true, force: true }); }
  console.log('ok — só entra e só continua quem está na lista; o limite de senhas não se escapa trocando o endereço');
})().catch((e) => { console.error(e); process.exit(1); });
