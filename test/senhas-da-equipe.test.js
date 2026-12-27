'use strict';
/* 27/12/2026 — A SENHA DA EQUIPE NUM LUGAR SÓ (EQUIPE_SENHAS, senhas-da-equipe.js), com o server.js de verdade: troca a senha de quem está
   no USERS, a antiga para de abrir, e quem não está no USERS continua fora ("muito cuidado com as permissões", o dono). */
const assert = require('assert');
const { subir, pastaNova } = require('./_servidor');
const S = require('../senhas-da-equipe');
{ const env = { EQUIPE_SENHAS: 'ana:x:admin,bia:meia,senha,eva:nova', USERS: 'ana:v,bia:v,eva:v,gil:' }, t = [];
  S.aplicar(env, { log: (x) => t.push(x), warn: (x) => t.push(x) });
  assert.strictEqual(env.USERS, 'ana:v,bia:v,eva:nova,gil:'); assert.ok(!/nova|meia/.test(t.join()));
  const e2 = { EQUIPE_SENHAS: 'ana:nova', USERS: 'ana::admin' }; S.aplicar(e2, { log() {}, warn() {} }); assert.strictEqual(e2.USERS, 'ana::admin', 'sem senha pro login (Codex #89): continua sem entrar'); }
(async () => {
  const s = await subir(pastaNova(), { env: { EQUIPE_SENHAS: 'Ana:nova-da-ana,estranho:nova-do-estranho' } });
  try {
    const st = async (usuario, senha) => (await s.pedir('POST', '/login', { usuario, senha })).st;
    assert.strictEqual(await st('ana', 'nova-da-ana'), 200, 'a senha nova entra');
    assert.notStrictEqual(await st('ana', 'senha-da-ana'), 200, 'a antiga não abre mais');
    assert.notStrictEqual(await st('estranho', 'nova-do-estranho'), 200, 'quem não está no USERS continua fora');
    assert.strictEqual(await st('bia', 'senha-da-bia'), 200, 'quem não está em EQUIPE_SENHAS segue com a senha dele');
    assert.ok(/\[senhas\] EQUIPE_SENHAS/.test(s.saida()) && !/nova-d/.test(s.saida()), 'o log diz que trocou, sem senha');
  } finally { await s.parar(); }
  console.log('ok — a senha da equipe num lugar só');
})().catch((e) => { console.error(e); process.exit(1); });
