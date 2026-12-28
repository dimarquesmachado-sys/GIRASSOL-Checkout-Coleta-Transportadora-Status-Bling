'use strict';
/* 27/12/2026 — AS VERSÕES DAS PEÇAS TRAVADAS (package-lock.json). Sem ele o Render reaproveitava as peças velhas do cache dele ("up to
   date") e o deploy saiu com 3 avisos de segurança que uma instalação do zero não tem. Com ele, todo deploy instala as mesmas versões.
   O teste cobra que ele existe, acompanha o package.json e só busca peça no registro oficial, com a impressão digital de cada uma. */
const assert = require('assert');
const path = require('path');
const raiz = path.join(__dirname, '..');
const pkg = require(path.join(raiz, 'package.json')), lock = require(path.join(raiz, 'package-lock.json'));
assert.strictEqual(lock.lockfileVersion, 3);
assert.deepStrictEqual(lock.packages[''].dependencies, pkg.dependencies, 'o package-lock.json não acompanha o package.json: rode npm install e suba os dois');
const pecas = Object.entries(lock.packages).filter(([onde]) => onde);
for (const nome of Object.keys(pkg.dependencies)) assert.ok(lock.packages['node_modules/' + nome], nome + ' sem versão travada');
for (const [onde, p] of pecas) {
  assert.ok(/^https:\/\/registry\.npmjs\.org\//.test(p.resolved || ''), onde + ': fora do registro oficial');
  assert.ok(/^sha512-/.test(p.integrity || ''), onde + ': sem a impressão digital');
}
console.log('ok — ' + pecas.length + ' peças com a versão travada');
