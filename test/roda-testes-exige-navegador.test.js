'use strict';
/* test/roda-testes-exige-navegador.test.js — (18/12, auditoria do Codex A348) O EXECUTOR NÃO APROVA O QUE PULOU, quando se pede o
   navegador. Roda o test/roda-testes.js DE VERDADE (só com um teste rápido, pelo filtro RODA_TESTES_SO) num processo em que o
   Playwright não se acha: sem EXIGIR_NAVEGADOR sai 0 e diz executados e pulados em separado; com EXIGIR_NAVEGADOR=1 sai com erro. */
const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

/* uma cópia do executor numa pasta sem node_modules por perto: lá o `require.resolve('playwright')` não acha nada, com ou sem o
   Playwright instalado na máquina (NODE_PATH vazio) */
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'roda-testes-'));
try {
  fs.mkdirSync(path.join(pasta, 'test', 'navegador'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'roda-testes.js'), path.join(pasta, 'test', 'roda-testes.js'));
  fs.writeFileSync(path.join(pasta, 'test', 'rapido.test.js'), "console.log('ok — rapido');\n");
  fs.writeFileSync(path.join(pasta, 'test', 'quebrado.test.js'), "process.exit(1);\n");
  fs.writeFileSync(path.join(pasta, 'test', 'navegador', 'tela.js'), "require('playwright');\n");
  const rodar = (env) => { const r = spawnSync(process.execPath, [path.join(pasta, 'test', 'roda-testes.js')], { encoding: 'utf8', env: Object.assign({}, process.env, { NODE_PATH: '', EXIGIR_NAVEGADOR: '', RODA_TESTES_SO: 'rapido' }, env) }); return { st: r.status, txt: (r.stdout || '') + (r.stderr || '') }; };

  let r = rodar({});
  assert.ok(r.st === 0 && /executados: 1 · pulados: 1 · falharam: 0/.test(r.txt) && /PULADO\(S\), sem o Playwright: test\/navegador\/tela\.js/.test(r.txt), 'sem exigir: passa, dizendo o que rodou e o que pulou — ' + r.txt);
  r = rodar({ EXIGIR_NAVEGADOR: '1' });
  assert.ok(r.st === 1 && /executados: 1 · pulados: 1/.test(r.txt) && /EXIGIR_NAVEGADOR=1 e o Playwright não está instalado/.test(r.txt) && !/✓ 1 teste/.test(r.txt), 'exigindo o navegador: pulado NÃO é aprovado — ' + r.txt);
  /* o teste que falha continua falhando do mesmo jeito (com e sem a exigência), e a conta sai */
  r = rodar({ RODA_TESTES_SO: '' });
  assert.ok(r.st === 1 && /executados: 2 · pulados: 1 · falharam: 1/.test(r.txt) && /FALHOU: test\/quebrado\.test\.js/.test(r.txt), 'a falha de um teste segue sendo erro: ' + r.txt);
  console.log('ok — o executor dos testes diz executados e pulados em separado, e com EXIGIR_NAVEGADOR=1 a falta do Playwright é erro (pulado não é aprovado)');
} finally { try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* segue */ } }
