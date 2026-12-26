'use strict';
/* test/corpo-so-com-login.test.js — CORPO GRANDE SÓ DE QUEM ESTÁ LOGADO (corpo-so-com-login.js, 26/12/2026). Com o server.js DE VERDADE:
     1. sem login: 12 envios de 40 MB ao mesmo tempo não enchem a memória (antes: 60 → 1.034 MB) e a operação segue respondendo;
     2. a sessão vencida com um envio grande recebe o MESMO "Sessão expirada" (401) de sempre — é o que manda o aparelho pro login;
     3. logado: a sincronização e o envio grande (15 MB) entram inteiros, como antes;
     4. o login (JSON e formulário) e o corpo torto respondem como antes. */
const assert = require('assert'), fs = require('fs'), http = require('http');
const T = require('./_servidor.js');
const MB = 1024 * 1024;

(async () => {
  let s = null, fim = false; process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    s = await T.subir(T.pastaNova());
    const porta = Number(new URL(s.url).port), tk = await s.entrar('ana');
    const mandar = (caminho, corpo, h) => new Promise((ok) => {
      const b = Buffer.isBuffer(corpo) ? corpo : Buffer.from(corpo);
      const q = http.request({ host: '127.0.0.1', port: porta, method: 'POST', path: caminho, headers: Object.assign({ 'content-type': 'application/json', 'content-length': b.length }, h) }, (r) => { let t = ''; r.on('data', (d) => { t += d; }); r.on('end', () => ok({ st: r.statusCode, t })); });
      q.on('error', (e) => ok({ st: 0, t: e.code })); q.end(b);
    });
    /* a memória do servidor de teste: o processo que escuta na porta (Linux: /proc; fora dele, a conta da memória é pulada) */
    const pid = (() => { try { const alvo = ':' + porta.toString(16).toUpperCase().padStart(4, '0'); const inode = fs.readFileSync('/proc/net/tcp', 'utf8').split('\n').map((l) => l.trim().split(/\s+/)).find((c) => c[1] && c[1].endsWith(alvo) && c[3] === '0A')[9];
      return fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)).find((p) => { try { return fs.readdirSync('/proc/' + p + '/fd').some((f) => { try { return fs.readlinkSync('/proc/' + p + '/fd/' + f) === 'socket:[' + inode + ']'; } catch (e) { return false; } }); } catch (e) { return false; } }); } catch (e) { return null; } })();
    const rss = () => Math.round(Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync('/proc/' + pid + '/status', 'utf8'))[1]) / 1024);

    /* 1 */
    const gigante = Buffer.concat([Buffer.from('{"a":"'), Buffer.alloc(40 * MB, 120), Buffer.from('"}')]);
    const antes = pid ? rss() : 0; let pico = antes; const olho = setInterval(() => { if (pid) pico = Math.max(pico, rss()); }, 40);
    const ondas = Promise.all(Array.from({ length: 12 }, (_, i) => mandar(['/sync/scans', '/login', '/nao-existe', '/photos/scan'][i % 4], gigante)));
    await new Promise((r) => setTimeout(r, 60)); const t0 = Date.now(), vivo = await s.pedir('GET', '/sync/data', undefined, tk), demorou = Date.now() - t0;
    const r1 = await ondas; clearInterval(olho);
    assert.ok(r1.every((x) => [400, 401, 404, 429].includes(x.st)), JSON.stringify(r1.map((x) => x.st)));
    assert.ok(vivo.st === 200 && demorou < 4000, 'a operação no meio do ataque: ' + vivo.st + ' em ' + demorou + ' ms');
    if (pid) assert.ok(pico - antes < 250, 'a memória subiu de ' + antes + ' pra ' + pico + ' MB');
    console.log('ok  sem login: 12 × 40 MB não enchem a memória (' + antes + ' → ' + pico + ' MB) e a tela logada responde em ' + demorou + ' ms');

    /* 2 */
    const grande = JSON.stringify({ scans: [], lixo: 'x'.repeat(3 * MB) });
    for (const h of [{}, { 'x-session-token': 'vencido.mexido' }, { 'x-session-token': tk.slice(0, -2) + 'xx' }]) {
      const r = await mandar('/sync/scans', grande, h);
      assert.ok(r.st === 401 && JSON.parse(r.t).error === 'Sessão expirada.', r.st + ' ' + r.t.slice(0, 100));
    }
    /* em pedaços, sem tamanho anunciado, e comprimido: só dá pra saber lendo — a resposta é a mesma, e a memória não sobe */
    const emPedacos = (n, h, comprimido) => new Promise((ok) => { const q = http.request({ host: '127.0.0.1', port: porta, method: 'POST', path: '/sync/scans', headers: Object.assign({ 'content-type': 'application/json' }, comprimido ? { 'content-encoding': 'gzip' } : {}, h) }, (r) => { let t = ''; r.on('data', (d) => { t += d; }); r.on('end', () => ok({ st: r.statusCode, t })); }); q.on('error', (e) => ok({ st: 0, t: e.code }));
      if (comprimido) return q.end(comprimido); q.write('{"a":"'); let i = 0; const mais = () => { while (i < n) { i++; if (!q.write(Buffer.alloc(64 * 1024, 120))) return q.once('drain', mais); } q.end('"}'); }; mais(); });
    const bomba = require('zlib').gzipSync(Buffer.concat([Buffer.from('{"a":"'), Buffer.alloc(30 * MB, 120), Buffer.from('"}')]));
    for (const [o, r] of [['270 KB', await emPedacos(5, {})], ['6 MB com a sessão vencida', await emPedacos(96, { 'x-session-token': 'vencido.mexido' })], ['30 MB comprimidos em ' + Math.round(bomba.length / 1024) + ' KB', await emPedacos(0, {}, bomba)]]) {
      assert.ok(r.st === 401 && JSON.parse(r.t).error === 'Sessão expirada.', 'em pedaços, ' + o + ': ' + r.st + ' ' + r.t.slice(0, 100));
    }
    if (pid) { const p0 = rss(); await Promise.all(Array.from({ length: 12 }, () => emPedacos(640, {}))); assert.ok(rss() - p0 < 200, 'em pedaços, 12 × 40 MB: a memória subiu ' + (rss() - p0) + ' MB'); }
    console.log('ok  sessão vencida com envio grande (com tamanho, em pedaços ou comprimido): o mesmo 401 "Sessão expirada" de sempre');

    /* 3 */
    const uma = await mandar('/sync/active', JSON.stringify({ ativo: true, lixo: 'x'.repeat(15 * MB) }), { 'x-session-token': tk }), semLixo = await mandar('/sync/active', JSON.stringify({ ativo: true }), { 'x-session-token': tk });
    assert.ok(uma.st === semLixo.st && uma.st < 500 && uma.st !== 413, 'logado com 15 MB: ' + uma.st + ' ' + uma.t.slice(0, 120) + ' × ' + semLixo.st);
    const estourou = await mandar('/sync/active', Buffer.concat([Buffer.from('{"a":"'), Buffer.alloc(51 * MB, 120), Buffer.from('"}')]), { 'x-session-token': tk });
    assert.ok([0, 413].includes(estourou.st), 'o teto de 50 MB do logado continua: ' + estourou.st);
    console.log('ok  logado: 15 MB entram inteiros, e o teto de 50 MB continua');

    /* 4 */
    const f = await mandar('/login', 'usuario=bia&senha=senha-da-bia', { 'content-type': 'application/x-www-form-urlencoded' });
    assert.ok(f.st === 200 && JSON.parse(f.t).token, 'login por formulário: ' + f.st);
    const torto = await mandar('/login', '{"usuario":'), vazio = await mandar('/login', '');
    assert.ok(torto.st === 400 && vazio.st >= 400 && vazio.st < 500, 'torto ' + torto.st + ', vazio ' + vazio.st);
    const semTamanho = await new Promise((ok) => { const q = http.request({ host: '127.0.0.1', port: porta, method: 'POST', path: '/login', headers: { 'content-type': 'application/json' } }, (r) => { let t = ''; r.on('data', (d) => { t += d; }); r.on('end', () => ok({ st: r.statusCode, t })); }); q.write('{"usuario":"eva",'); q.end('"senha":"senha-da-eva"}'); });
    assert.ok(semTamanho.st === 200 && JSON.parse(semTamanho.t).token, 'login em pedaços, sem tamanho anunciado: ' + semTamanho.st);
    console.log('ok  login em JSON, formulário e pedaços entra; corpo torto e vazio respondem como antes');
    fim = true;
  } catch (e) { console.error('FALHOU: ' + (e.stack || e)); process.exitCode = 1; fim = true; } finally { if (s) await s.parar(); }
})();
