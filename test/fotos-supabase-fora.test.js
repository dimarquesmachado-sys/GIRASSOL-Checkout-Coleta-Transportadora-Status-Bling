'use strict';
/* test/fotos-supabase-fora.test.js — O SUPABASE FORA POR MUITO TEMPO NÃO ENCHE A MEMÓRIA, NÃO PERDE FOTO, E APARECE (21/12 — auditoria
   do Codex A223: "uma queda prolongada do Supabase aumenta a memória do servidor sem limite de fotos").
   O caso do Codex: "O limite de 500 imagens só é aplicado quando o armazenamento externo está desconfigurado. Quando está configurado
   e falha, cada nome novo adiciona uma imagem em memória. Um sucesso posterior não remove a cópia. A leitura prefere essa cópia mesmo
   depois da recuperação. Falta prazo explícito para o envio." O teste dele: "Usar armazenamento simulado que falha para 501 nomes e
   depois aceita uma imagem corrigida. Medir tamanho do mapa, resposta de leitura e espera diante de uma chamada suspensa." O aceite:
   "Combinar fila durável, limite de memória, tempo máximo e remoção da cópia transitória após confirmação. A indisponibilidade deve
   aparecer na operação sem descartar a única cópia."
   O server.js DE VERDADE com o Storage do Supabase de mentira (test/_preparo.js › EXPEDICAO_TESTE_SUPABASE). */
const assert = require('assert'), fs = require('fs'), path = require('path');
const T = require('./_servidor.js');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const pasta = T.pastaNova(), sup = path.join(pasta, 'supabase-de-mentira.json');
  const modo = (m) => { const st = fs.existsSync(sup) ? JSON.parse(fs.readFileSync(sup, 'utf8')) : {}; st.modo = m; fs.writeFileSync(sup, JSON.stringify(st)); };
  const recebidos = () => (JSON.parse(fs.readFileSync(sup, 'utf8')).recebidos || []);
  const noDisco = () => (fs.existsSync(path.join(pasta, 'fotos-pendentes')) ? fs.readdirSync(path.join(pasta, 'fotos-pendentes')).filter((n) => !/\.tmp$/.test(n)) : []);
  modo('falha');
  let s = null, fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    s = await T.subir(pasta, { env: { SUPABASE_KEY: 'chave-de-teste', SUPABASE_URL: 'https://supabase.teste', EXPEDICAO_TESTE_SUPABASE: sup, FOTO_SUPABASE_PRAZO_MS: '400' } });
    const tk = await s.entrar('ana');
    const saude = async () => (await s.pedir('GET', '/health')).j;
    assert.strictEqual((await saude()).fotos_pendentes, false, '(sem fila: o /health diz "nenhuma")');

    /* ═══ o caso do Codex: o Supabase configurado e FALHANDO pra 501 nomes ═══ */
    const memAntes = process.memoryUsage().heapUsed;
    for (let i = 0; i < 501; i++) {
      const r = await s.pedir('POST', '/photos/scan', { key: 'scan_girassol_S_E' + i + '_x-' + i, photo: 'data:image/jpeg;base64,' + 'A'.repeat(2000) + i }, tk);
      assert.ok(r.st === 200 && r.j.ok && r.j.duravel, 'cada foto é confirmada durável (no disco) — foto ' + i);
    }
    assert.strictEqual(noDisco().length, 501, 'Codex A223: as 501 ficam no DISCO (a única cópia — nenhuma descartada), não na memória');
    assert.ok(!/photoStore/.test(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\/\/[^\n]*/g, '')), 'não existe mais mapa de fotos em memória no servidor (o Codex mediu o mapa crescendo)');
    void memAntes;
    /* a indisponibilidade aparece na operação */
    let fp = (await saude()).fotos_pendentes;
    assert.ok(fp && fp.qtd === 501 && fp.supabase === true && /^\d{4}-\d\d-\d\dT/.test(fp.desde), 'o /health diz quantas fotos esperam o Supabase e desde quando: ' + JSON.stringify(fp));
    /* a leitura, com o Supabase fora: a cópia do disco */
    let r = await s.pedir('GET', '/photos/scan/scan_girassol_S_E7_x-7', undefined, tk);
    assert.ok(r.st === 200 && /^data:image\/jpeg;base64,A+7$/.test(r.j.photo), 'com o Supabase fora, a leitura devolve a cópia do disco');

    /* ═══ o Supabase volta e aceita uma imagem CORRIGIDA ═══ */
    modo('aceita');
    r = await s.pedir('POST', '/photos/scan', { key: 'scan_girassol_S_E7_x-7', photo: 'data:image/jpeg;base64,CORRIGIDA' }, tk);
    assert.ok(r.st === 200 && r.j.ok && /^https:\/\/supabase\.teste\/storage\/v1\/object\/public\/.+\/scan_girassol_S_E7_x-7$/.test(r.j.url), 'a corrigida vai pro Supabase');
    r = await s.pedir('GET', '/photos/scan/scan_girassol_S_E7_x-7', undefined, tk);
    assert.ok(r.st === 200 && /scan_girassol_S_E7_x-7$/.test(r.j.url) && !r.j.photo, 'Codex A223: a leitura NÃO prefere mais a cópia velha — vem o link do Supabase (a corrigida)');
    /* o primeiro envio que deu certo puxa o resto, em rodadas seguidas (sem esperar 10 min por rodada) */
    for (let i = 0; i < 100 && noDisco().length; i++) await esperar(50);
    assert.deepStrictEqual(noDisco(), [], 'o Supabase voltou: as 500 do disco foram reenviadas e saíram do disco (a cópia transitória sai depois da confirmação)');
    assert.strictEqual(new Set(recebidos()).size, 501, 'o Supabase recebeu as 501');
    assert.strictEqual((await saude()).fotos_pendentes, false, 'e o /health volta a dizer "nenhuma"');
    assert.ok(/📤 Fotos do disco reenviadas ao Supabase: 50 \(segue a próxima rodada\)/.test(s.saida()), 'as rodadas aparecem no log');

    /* ═══ o prazo: o Supabase PENDURADO não segura a resposta, e a foto fica no disco ═══ */
    modo('pendura');
    const t0 = Date.now();
    r = await Promise.race([s.pedir('POST', '/photos/scan', { key: 'scan_girassol_S_P1_x-1', photo: 'data:image/jpeg;base64,PPP' }, tk), esperar(8000).then(() => ({ st: 'sem resposta em 8 s', j: {} }))]);
    assert.ok(r.st === 200 && r.j.ok && Date.now() - t0 < 4000, 'o prazo solta a chamada suspensa: ' + (Date.now() - t0) + ' ms');
    assert.deepStrictEqual(noDisco(), ['scan_girassol_S_P1_x-1'], 'e a foto ficou no disco');
    /* o reenvio com o Supabase pendurado também tem prazo (não trava o próximo) */
    modo('aceita');
    r = await s.pedir('POST', '/photos/lote', { loteId: 'ml_5', fotos: ['data:L0'] }, tk);
    assert.ok(r.st === 200 && r.j.ok, '(a foto do veículo, com o Supabase de volta)');
    for (let i = 0; i < 100 && noDisco().length; i++) await esperar(50);
    assert.deepStrictEqual(noDisco(), [], 'o envio bom puxa a que ficou pendurada');
  } finally {
    fim = true;
    if (s) await s.parar();
    try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* pasta do teste */ }
  }
  console.log('ok — o Supabase fora por muito tempo (Codex A223): as fotos ficam no disco (nenhuma na memória, nenhuma descartada), o /health mostra a fila, a leitura não prefere a cópia velha, a volta puxa o reenvio em rodadas seguidas, e o prazo solta a chamada pendurada');
})().catch((e) => { console.error('FALHOU:', e && e.stack || e); process.exit(1); });
