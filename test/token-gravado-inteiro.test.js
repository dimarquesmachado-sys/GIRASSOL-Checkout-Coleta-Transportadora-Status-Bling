'use strict';
/* 26/12/2026 — uma queda no meio da gravação não estraga o login do Bling (ele é de uso único: estragado, só autorizando de novo). O server.js de verdade, com o
   Bling de mentira renovando o login e o disco parando no meio da escrita: o arquivo de antes fica inteiro. */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), { spawn } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exp-token-')), TOKEN = path.join(dir, 'bling-tokens.json'), CAI = path.join(dir, 'cai'), PRE = path.join(dir, 'pre.js');
fs.writeFileSync(PRE, `const fs=require('fs'),path=require('path'),M=require('module'),D=${JSON.stringify(dir)};const t=(p)=>typeof p==='string'&&p.startsWith('/data')?path.join(D,p.slice(5)):p;
const g=fs.writeFileSync;for(const n of ['existsSync','readFileSync','unlinkSync','statSync','mkdirSync','appendFileSync','readdirSync']){const o=fs[n];fs[n]=(a,...r)=>o.call(fs,t(a),...r);}
const rn=fs.renameSync;fs.renameSync=(a,b)=>rn.call(fs,t(a),t(b));
fs.writeFileSync=(a,x,...r)=>{if(/bling-tokens/.test(String(a))&&fs.existsSync(${JSON.stringify(CAI)})){g.call(fs,t(a),String(x).slice(0,12));throw new Error('ENOSPC');}return g.call(fs,t(a),x,...r);};
let n=0;const f=async(u)=>{const ok=/oauth\\/token/.test(String(u));const c=ok?{access_token:'A'+(++n),refresh_token:'R'+n,expires_in:1}:{};return{ok,status:ok?200:503,headers:{get:()=>null},json:async()=>c,text:async()=>JSON.stringify(c)}};
const l=M._load;M._load=function(q,...r){return q==='node-fetch'?Object.assign(f,{default:f}):l.call(this,q,...r)};`);
(async () => {
  const porta = await new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  fs.writeFileSync(TOKEN, JSON.stringify({ accessToken: 'A0', refreshToken: 'R0', tokenExpires: 1 }));
  const srv = spawn(process.execPath, ['-r', PRE, path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT: String(porta), USERS: 'ana:s', SESSION_SECRET: 's'.repeat(32), BLING_CLIENT_ID: 'c', BLING_CLIENT_SECRET: 's', SUPABASE_KEY: '', BLING_RITMO_URL: '', BLING_RITMO_KEY: '' }), stdio: 'ignore' });
  const ler = () => { try { return JSON.parse(fs.readFileSync(TOKEN, 'utf8')).refreshToken; } catch (e) { return 'estragado'; } };
  const url = 'http://127.0.0.1:' + porta;
  try {
    let no = false; for (let i = 0; i < 80 && !no; i++) { try { no = (await fetch(url + '/health')).ok; } catch (e) { await new Promise((r) => setTimeout(r, 200)); } } assert.ok(no, 'o servidor subiu');
    const token = (await (await fetch(url + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'ana', senha: 's' }) })).json()).token;
    const usa = () => fetch(url + '/bling/pedidos/vendas?limite=1', { headers: { 'x-session-token': token }, signal: AbortSignal.timeout(4000) }).catch(() => null);
    const espera = async (cond) => { for (let i = 0; i < 40; i++) { if (cond()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
    await usa(); assert.ok(await espera(() => /^R[1-9]/.test(ler())), 'o login renovado vai pro disco: ' + ler());
    assert.ok(!fs.readdirSync(dir).some((x) => /tokens.*tmp/.test(x)), 'e o arquivo ao lado não sobra');
    fs.writeFileSync(CAI, '1'); const antes = ler(); for (let i = 0; i < 3; i++) await usa();
    assert.ok(fs.existsSync(TOKEN + '.tmp') || ler() === 'estragado', 'a gravação caiu mesmo no meio');
    assert.strictEqual(ler(), antes, 'o login de antes fica inteiro');
    console.log('ok — o login do Bling é gravado inteiro');
  } finally { srv.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); }
  process.exit(0);
})().catch((e) => { console.error('FALHA', e); process.exit(1); });
