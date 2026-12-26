'use strict';
/* test/roda-testes-em-paralelo.test.js — (26/12, etapa 11 da otimização do Actions) VÁRIOS TESTES DE CADA VEZ SEM PERDER NENHUM. Roda o
   test/roda-testes.js DE VERDADE, copiado pra uma pasta com testes de mentira: até n juntos e nunca mais, todos executados, o vermelho e o
   que passa do prazo são erro, a saída de um não se mistura com a do outro, nada fica rodando depois, e escrever no repositório reprova. */
const assert = require('assert');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'paralelo-')), diario = path.join(base, 'diario'), pids = path.join(base, 'pids'), j = JSON.stringify;
const monta = (nome, testes) => { const d = path.join(base, nome, 'test'); fs.mkdirSync(d, { recursive: true }); for (const f of ['roda-testes.js', '_repo-so-leitura.js']) fs.copyFileSync(path.join(__dirname, f), path.join(d, f)); for (const [n, c] of Object.entries(testes)) fs.writeFileSync(path.join(d, n + '.test.js'), "const fs=require('fs');" + c); return d; };
const env = (e) => Object.assign({}, process.env, { NODE_PATH: '', EXIGIR_NAVEGADOR: '', RODA_TESTES_SO: '', TESTES_PARALELOS: '', NODE_OPTIONS: '' }, e);
const rodar = (d, e) => { fs.writeFileSync(diario, ''); const r = spawnSync(process.execPath, [path.join(d, 'roda-testes.js')], { encoding: 'utf8', timeout: 60000, env: env(e) }); return { st: r.status, txt: r.stdout + r.stderr }; };
const marca = (n) => `const d=(s)=>fs.appendFileSync(${j(diario)},s+' '+require('os').tmpdir()+'\\n');d('+');console.log('${n} linha 1');setTimeout(()=>{console.log('${n} linha 2');d('-');},300);`;
const linhas = () => fs.readFileSync(diario, 'utf8').trim().split('\n').map((l) => l.split(' ')), juntos = () => { let v = 0, m = 0; for (const [s] of linhas()) { v += s === '+' ? 1 : -1; m = Math.max(m, v); } return m; };
const vivo = (p) => { try { process.kill(p, 0); } catch (e) { return false; } try { return !/^State:\s+Z/m.test(fs.readFileSync('/proc/' + p + '/status', 'utf8')); } catch (e) { return true; } };
const ate = async (f) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((ok) => setTimeout(ok, 50)); return f(); };

(async () => {
  try {
    const sete = monta('sete', Object.fromEntries([...'abcdefg'].map((n) => [n, marca(n)])));
    let r = rodar(sete, { TESTES_PARALELOS: '3' });
    assert.ok(r.st === 0 && /executados: 7 · pulados: 0 · falharam: 0/.test(r.txt), r.txt);
    assert.strictEqual(juntos(), 3, 'três de cada vez, nunca mais');
    assert.strictEqual(new Set(linhas().map((l) => l[1])).size, 7, 'cada um na pasta temporária dele');
    for (const n of 'abcdefg') assert.ok(r.txt.includes(n + ' linha 1\n' + n + ' linha 2\n'), 'a saída de um não se mistura com a de outro: ' + r.txt);
    for (const v of ['', 'x', '0', '-3']) { rodar(sete, { TESTES_PARALELOS: v }); assert.strictEqual(juntos(), 1, 'sem número bom, um por vez: ' + v); }

    /* o vermelho, o que não termina, e o que deixa um processo aberto */
    r = rodar(monta('ruins', { a: '', b: "console.log('motivo do b');process.exit(1);", c: `fs.appendFileSync(${j(pids)},process.pid+'\\n');setInterval(()=>{},1e3);`,
      d: `const f=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e3)'],{stdio:'inherit'});fs.appendFileSync(${j(pids)},f.pid+'\\n');process.exit(0);` }), { TESTES_PARALELOS: '4', RODA_TESTES_PRAZO_MS: '2500' });
    assert.ok(r.st === 1 && /executados: 4 · pulados: 0 · falharam: 2/.test(r.txt) && /motivo do b\n/.test(r.txt) && /FALHOU: test\/b\.test\.js\n/.test(r.txt) && /FALHOU: test\/c\.test\.js \(parado: passou de 3 s\)/.test(r.txt), r.txt);
    assert.ok(await ate(() => fs.readFileSync(pids, 'utf8').trim().split('\n').every((p) => !vivo(+p))), 'ficou processo de teste rodando');

    /* interrompido: nada fica rodando */
    fs.writeFileSync(pids, ''); const preso = `fs.appendFileSync(${j(pids)},process.pid+'\\n');setInterval(()=>{},1e3);`;
    const f = spawn(process.execPath, [path.join(monta('presos', { a: preso, b: preso, c: preso }), 'roda-testes.js')], { stdio: 'ignore', env: env({ TESTES_PARALELOS: '3' }) }), saiu = new Promise((ok) => f.on('exit', ok)), lista = () => fs.readFileSync(pids, 'utf8').trim().split('\n').filter(Boolean);
    assert.ok(await ate(() => lista().length === 3)); f.kill('SIGTERM'); assert.strictEqual(await saiu, 143); assert.ok(await ate(() => lista().every((p) => !vivo(+p))), 'interrompido, deixou teste rodando');

    /* o repositório é só leitura pros testes — criar e esvaziar pelo número também contam; ler e escrever na temporária, pode */
    const dir = path.join(base, 'escreve'), alvo = path.join(dir, 'dado.json'), novo = path.join(dir, 'novo'); fs.mkdirSync(dir); fs.writeFileSync(alvo, 'original');
    r = rodar(monta('escreve', { a: `fs.writeFileSync(${j(alvo)},'x')`, b: `fs.promises.writeFile(${j(alvo)},'x').catch((e)=>{console.error(e);process.exit(1);})`, c: `fs.openSync(${j(alvo)},fs.constants.O_TRUNC)`, d: `fs.renameSync(${j(alvo)},require('os').tmpdir()+'/x')`,
      e: `const r=require('child_process').spawnSync(process.execPath,['-e',"require('fs').writeFileSync(process.argv[1],'x')",${j(novo)}],{encoding:'utf8'});console.error(r.stderr);process.exit(r.status)`, livre: `fs.writeFileSync(require('os').tmpdir()+'/y',fs.readFileSync(${j(alvo)}))` }), { TESTES_PARALELOS: '3' });
    assert.ok(r.st === 1 && /executados: 6 · pulados: 0 · falharam: 5/.test(r.txt) && !/FALHOU: test\/livre/.test(r.txt) && /o teste escreve no repositório \(writeFile dado\.json\)/.test(r.txt), r.txt);
    assert.ok(fs.readFileSync(alvo, 'utf8') === 'original' && !fs.existsSync(novo), 'nada foi escrito');

    /* o CI: tudo, seis de cada vez, exigindo o navegador; e a rodada depois do merge nunca é cancelada */
    const y = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'testes.yml'), 'utf8').replace(/^\s*#.*\n/gm, '');
    assert.ok(/\n      - run: npm test\n        env:\n          EXIGIR_NAVEGADOR: '1'\n          TESTES_PARALELOS: '6'\n/.test(y) && !/continue-on-error|\|\| true/.test(y) && /\n  push:\n    branches: \[main\]\n/.test(y) && /group: testes-\$\{\{ github\.event_name == 'pull_request' && github\.event\.pull_request\.number \|\| github\.run_id \}\}\n  cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}\n/.test(y), 'o testes.yml mudou');
    console.log('ok — vários testes de cada vez: nunca mais que o pedido, todos executados, vermelho e prazo são erro, saída inteira de cada um, nada fica rodando, e o repositório é só leitura');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { fs.rmSync(base, { recursive: true, force: true }); }
})();
