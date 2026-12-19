'use strict';
/* test/retirada-de-bipe.test.js — A RETIRADA DE UM BIPE NAO VOLTA (13/12 — revisao do Codex de 13/12, item 2.2).
   O caso: o celular A tira do lote o pacote cancelado; o servidor apaga o bipe e o /info/expedido passa a dizer
   bipado=false. O celular B, que estava sem rede com a copia antiga do bipe, sincroniza — e o bipe VOLTAVA.
   Aqui, com o server.js DE VERDADE (num processo a parte, disco numa pasta temporaria, sem internet):
     · a retirada (o `retiradas` do /sync/scans, a identidade do bipe: chave|ts) tira o bipe e fica guardada;
     · a copia velha do mesmo bipe, de outro aparelho, nao entra — nem depois de o servidor reiniciar;
     · bipar o pacote de novo e OUTRO bipe (outro ts): entra, ate no mesmo minuto;
     · o bipe que ja tem lote NO SERVIDOR nunca e barrado nem apagado (lote fechado e registro); a copia com lote de um bipe
       retirado, que chega depois (o lote fechou sobre a versao velha), e recusada (14/12, revisao do Codex de 14/12);
     · a limpeza de sempre (so `removedKeys`, o aparelho com a versao antiga) continua igual: apaga, sem guardar;
     · o pacote bipado DE NOVO no mesmo minuto do bipe cancelado (a chave so vai ate o minuto: e a mesma) nao e mais
       apagado pela remocao antiga, que vem em todo envio — nem depois de o lote fechar e o bipe sair da janela de envio;
     · o que nao e identidade de bipe e ignorado; a retirada que nao gravou no disco NAO e confirmada;
     · o /sync/data manda as retiradas pro aparelho (so a identidade), e o backup leva junto;
     · a retirada guarda QUANDO, QUEM retirou e o que o bipe ERA (sem o nome do cliente; a foto, so o endereco dela — o
       `photoUrl` que o aparelho manda: o `photo` em base64 ele tira antes de sincronizar, test/retirada-no-aparelho.test.js);
     · (Codex #40) o bipe retirado que VOLTA DO DISCO ao subir (o arquivo dos bipes nao gravou na hora da retirada) sai de novo,
       sem depender de aparelho nenhum sincronizar; o de lote fechado fica;
     · (Codex #41) a ORDEM: a retirada vai pro disco ANTES de o bipe sair. Se o disco recusar a retirada, o bipe FICA (na
       memoria e no disco, nem a limpeza antiga do mesmo envio tira), a retirada nao e anunciada pros aparelhos, o resto do
       envio entra, e a nova tentativa — ate depois de um restart — guarda a retirada COM o resumo do bipe. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('./_servidor.js');

(async () => {
  const pasta = T.pastaNova();
  let s = await T.subir(pasta);
  let fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    let A = await s.entrar('ana'), B = await s.entrar('bia');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const pacote = (id, numero, etiqueta) => ({ blingId: id, numero, etiqueta, mkt: 'ml', status: 'pendente', date: hoje });
    const bipe = (etiqueta, numero, time, ts, extra) => Object.assign({ etiqueta, mkt: 'ml', date: hoje, time, ts, user: 'bia', numero }, extra || {});
    const chave = (b) => 'S_' + b.etiqueta + '_' + b.date + '_' + b.time, id = (b) => chave(b) + '|' + b.ts;
    const expedido = async (pid) => (await s.pedir('GET', '/info/expedido?ids=' + pid + '&k=' + T.ADMIN_KEY)).j.pedidos[String(pid)].bipado;
    const dados = async (t) => (await s.pedir('GET', '/sync/data', undefined, t || A)).j;
    const noServidor = async () => (await dados()).scans.filter((x) => x.tipo !== 'lote').map((x) => x.etiqueta + '@' + x.time + '#' + x.ts + (x.loteId ? '+lote' : '')).sort();
    const mandar = async (token, corpo) => { const r = await s.pedir('POST', '/sync/scans', corpo, token); r.comChaves = !!(corpo && Array.isArray(corpo.removedKeys) && corpo.removedKeys.length); r.retiradas = corpo && corpo.retiradas; return r; };
    /* (19/12, A197) O RECIBO DAS RETIRADAS: o envio que traz `retiradas` recebe, uma a uma, o que houve — 'retirada' (guardada: o
       normal), 'fechado' (ESSE bipe ja estava fechado num lote aqui: com o lote) ou 'invalida' (nao e identidade de bipe). Sem
       repetir a mesma, e sem recibo pro que nem texto e. */
    const reciboPadrao = (l) => { const visto = new Set(), o = []; (Array.isArray(l) ? l : []).forEach((i) => { if (typeof i !== 'string' || visto.has(i)) return; visto.add(i); o.push({ id: i, estado: (i.length <= 300 && /^S_.+\|\d{1,16}$/.test(i)) ? 'retirada' : 'invalida' }); }); return o; };
    const guardada = async (i) => ((await s.pedir('GET', '/admin/backup?k=' + T.ADMIN_KEY)).j.scansRetirados || {})[i];
    /* (19/12, A203) o envio que traz a lista antiga (`removedKeys` com chave) recebe o recibo dela (`chaves_atendidas`) — e só esse */
    const ok = (r, recibo) => { const rr = recibo || reciboPadrao(r.retiradas);
      assert.deepStrictEqual([r.st, r.j], [200, Object.assign({ ok: true }, r.comChaves ? { chaves_atendidas: true } : {}, rr.length ? { retiradas_recibo: rr } : {})], JSON.stringify(r)); return r; };

    ok(await s.pedir('POST', '/sync/packages', { packages: [pacote(5001, '70001', 'ETQ-1'), pacote(5002, '70002', 'ETQ-2'), pacote(5003, '70003', 'ETQ-3'), pacote(5004, '70004', 'ETQ-4'), pacote(5005, '70005', 'ETQ-5'), pacote(5006, '70006', 'ETQ-6'), pacote(5007, '70007', 'ETQ-7')], confirmado: true, idsBling: [5001, 5002, 5003, 5004, 5005, 5006, 5007] }, A)
      .then((r) => ({ st: r.st, j: { ok: r.j.ok } })));

    /* ═══ 1 — o caso do parecer: B bipou, A retirou, B manda a copia velha ═══ */
    const FOTO = 'https://exemplo.supabase.co/storage/v1/object/public/expedicao/etq-1.jpg';
    const X = bipe('ETQ-1', '70001', '10:00', 1000, { destinatario: 'Cliente De Teste', photoUrl: FOTO });   /* (o bipe como o aparelho manda: sem `photo`, com o endereco da foto em `photoUrl`) */
    ok(await mandar(B, { scans: [X], removedKeys: [] }));
    assert.deepStrictEqual([await noServidor(), await expedido(5001), (await dados()).retirados], [['ETQ-1@10:00#1000'], true, []], 'B bipou: esta no servidor, bipado');
    ok(await mandar(A, { scans: [], removedKeys: [chave(X)], retiradas: [id(X)] }));
    assert.deepStrictEqual([await noServidor(), await expedido(5001)], [[], false], 'A retirou: saiu, nao esta mais bipado');
    /* o que fica guardado: quando, QUEM retirou (a ana) e o que o bipe era (o da bia) — sem o nome do cliente */
    const antesDe = Date.now() - 60000, gX = await guardada(id(X));
    assert.ok(gX && gX.em > antesDe && gX.em <= Date.now() + 1000, 'guardou quando: ' + JSON.stringify(gX));
    assert.deepStrictEqual([gX.por, gX.bipe], ['ana', { etiqueta: 'ETQ-1', numero: '70001', mkt: 'ml', user: 'bia', date: hoje, time: '10:00', photo: FOTO }], 'quem retirou e o que era');
    assert.strictEqual(JSON.stringify(gX).indexOf('Cliente'), -1, 'o nome do cliente nao vai junto');
    ok(await mandar(B, { scans: [X], removedKeys: [] }));
    assert.deepStrictEqual([await noServidor(), await expedido(5001)], [[], false], 'B mandou a copia velha: o bipe NAO volta');
    assert.deepStrictEqual([(await dados(B)).retirados, (await s.pedir('GET', '/sync/data?full=1', undefined, B)).j.retirados], [[id(X)], [id(X)]], 'o servidor manda a retirada pro aparelho (o B larga a copia)');
    /* a retirada repetida (o aparelho manda ate o servidor confirmar), ate por OUTRA pessoa: nada muda — vale quem retirou primeiro */
    ok(await mandar(A, { scans: [], removedKeys: [chave(X)], retiradas: [id(X)] }));
    ok(await mandar(B, { scans: [], removedKeys: [], retiradas: [id(X)] }));
    assert.deepStrictEqual([(await dados()).retirados, await guardada(id(X))], [[id(X)], gX]);

    /* ═══ 2 — sobrevive ao restart (o deploy do Render): a copia velha continua de fora ═══ */
    await s.parar();
    assert.ok(fs.existsSync(path.join(pasta, 'scans-retirados.json')), 'a retirada esta no disco');
    s = await T.subir(pasta);
    A = await s.entrar('ana'); B = await s.entrar('bia');
    ok(await mandar(B, { scans: [X], removedKeys: [] }));
    assert.deepStrictEqual([await noServidor(), await expedido(5001), (await dados()).retirados], [[], false, [id(X)]], 'depois do restart: a copia velha nao volta');

    /* ═══ 2b — (Codex #40) o arquivo dos bipes (shared-scans.json) que NAO gravou na hora da retirada (a gravacao dele nao avisa quando falha): ao subir, o
       bipe retirado VOLTA do disco — e tem que sair de novo, antes de qualquer consulta, sem aparelho nenhum sincronizar.
       O bipe de lote fechado, mesmo com a identidade nas retiradas, fica: e registro ═══ */
    await s.parar();
    { const arqScans = path.join(pasta, 'shared-scans.json'), arqRet = path.join(pasta, 'scans-retirados.json');
      const guardados = JSON.parse(fs.readFileSync(arqScans, 'utf8')), ret = JSON.parse(fs.readFileSync(arqRet, 'utf8'));
      assert.strictEqual(guardados.some((x) => x.etiqueta === 'ETQ-1'), false, 'o disco esta sem o bipe retirado');
      const Q = bipe('ETQ-5', '70005', '09:30', 500, { loteId: 'lote_ml_0' });
      ret[id(Q)] = { em: Date.now(), por: 'ana', bipe: null };
      fs.writeFileSync(arqScans, JSON.stringify(guardados.concat([X, Q])));   /* (como se a gravacao sem o X nao tivesse acontecido) */
      fs.writeFileSync(arqRet, JSON.stringify(ret));
      s = await T.subir(pasta);
      A = await s.entrar('ana'); B = await s.entrar('bia');
      assert.deepStrictEqual([await expedido(5001), await expedido(5005), await noServidor()], [false, true, ['ETQ-5@09:30#500+lote']], 'subiu: o retirado que voltou do disco saiu; o de lote fechado ficou');
      /* e a sincronizacao seguinte de quem nao tem nada a ver nao o traz de volta */
      ok(await mandar(B, { scans: [], removedKeys: [] }));
      assert.deepStrictEqual([await expedido(5001), await noServidor()], [false, ['ETQ-5@09:30#500+lote']]); }
    const semO5 = (l) => l.filter((x) => !/ETQ-5/.test(x));   /* (o bipe de lote fechado do 2b continua la ate o fim) */

    /* ═══ 3 — bipar de novo e OUTRO bipe: entra (em outro minuto, e no MESMO minuto com outro ts) ═══ */
    const X2 = bipe('ETQ-1', '70001', '10:07', 2000);
    ok(await mandar(B, { scans: [X, X2], removedKeys: [] }));
    assert.deepStrictEqual([semO5(await noServidor()), await expedido(5001)], [['ETQ-1@10:07#2000'], true], 'o bipe novo entra; a copia velha, no mesmo envio, nao');
    ok(await mandar(B, { scans: [], removedKeys: [chave(X2)], retiradas: [id(X2)] }));
    const X3 = bipe('ETQ-1', '70001', '10:07', 3000);   /* (a mesma chave do X2 — o mesmo minuto —, outro bipe) */
    ok(await mandar(B, { scans: [X2, X3], removedKeys: [] }));
    assert.deepStrictEqual([semO5(await noServidor()), await expedido(5001)], [['ETQ-1@10:07#3000'], true], 'no mesmo minuto: o bipe novo (outro ts) entra, o retirado nao');
    /* a retirada do bipe ANTIGO mandada de novo (o aparelho repete ate o servidor confirmar): nao apaga o bipe novo de mesma chave */
    ok(await mandar(A, { scans: [], removedKeys: [], retiradas: [id(X2)] }));
    assert.deepStrictEqual([semO5(await noServidor()), await expedido(5001)], [['ETQ-1@10:07#3000'], true], 'a retirada e daquele bipe (chave + ts), nao da chave');
    /* a retirada de um bipe que o servidor NAO tem (so o vizinho de mesma chave, outro ts): guardada sem o resumo do bipe ERRADO */
    const X4 = bipe('ETQ-1', '70001', '10:07', 2500);
    ok(await mandar(A, { scans: [], removedKeys: [], retiradas: [id(X4)] }));
    assert.deepStrictEqual([semO5(await noServidor()), (await guardada(id(X4))).bipe], [['ETQ-1@10:07#3000'], null], 'nao e esse bipe: fica, e o resumo dele nao e copiado');

    /* ═══ 4 — o bipe com LOTE e registro: nao e barrado nem apagado ═══ */
    const Y = bipe('ETQ-2', '70002', '11:00', 4000, { photo: 'data:image/jpeg;base64,' + 'A'.repeat(64), photoUrl: 'data:image/jpeg;base64,' + 'A'.repeat(64) });
    ok(await mandar(B, { scans: [Y], removedKeys: [] }));
    ok(await mandar(B, { scans: [], removedKeys: [chave(Y)], retiradas: [id(Y)] }));
    assert.strictEqual(await expedido(5002), false, 'retirado');
    assert.deepStrictEqual([(await guardada(id(Y))).por, (await guardada(id(Y))).bipe.photo], ['bia', null], 'quem retirou foi a bia; o que nao e endereco de foto (base64) nao e copiado, venha em que campo vier');
    /* 14/12 (revisao do Codex de 14/12): o B, sem saber da retirada, FECHOU o lote com ele — a copia vem com loteId. NAO entra:
       e o lote fechado sobre a versao velha, nao o registro do que aconteceu (o caso inteiro: test/lote-fechado-copia-velha.test.js).
       Antes entrava ("a copia COM lote entra") e o pacote voltava a contar como bipado num lote fechado */
    const rY = await mandar(B, { scans: [Object.assign({}, Y, { loteId: 'lote_ml_1' })], removedKeys: [] });
    assert.deepStrictEqual([rY.st, rY.j], [200, { ok: true, recusados_no_lote: [id(Y)] }], 'a copia COM lote do bipe retirado e recusada — e o aparelho fica sabendo');
    assert.deepStrictEqual([(await noServidor()).filter((x) => /ETQ-2/.test(x)), await expedido(5002)], [[], false], 'a copia COM lote do bipe retirado nao entra');
    /* e a retirada de um bipe que ja FECHOU num lote no servidor nao apaga nada — e a copia dele com lote continua entrando (e o mesmo) */
    const Y2 = bipe('ETQ-2', '70002', '11:30', 4500, { loteId: 'lote_ml_1b' });
    ok(await mandar(B, { scans: [Y2], removedKeys: [] }));
    /* (A197) …e o aparelho que mandou a retirada FICA SABENDO: 'fechado', com o lote — nao 'retirada' (nada foi tirado) */
    ok(await mandar(A, { scans: [], removedKeys: [], retiradas: [id(Y2)] }), [{ id: id(Y2), estado: 'fechado', lote: 'lote_ml_1b' }]);
    assert.deepStrictEqual((await noServidor()).filter((x) => /ETQ-2/.test(x)), ['ETQ-2@11:30#4500+lote'], 'o bipe de lote fechado fica');
    ok(await mandar(A, { scans: [], removedKeys: [], retiradas: [id(Y2)] }), [{ id: id(Y2), estado: 'fechado', lote: 'lote_ml_1b' }]);   /* (de novo: a mesma resposta) */
    ok(await mandar(B, { scans: [Y2], removedKeys: [] }));
    assert.deepStrictEqual([(await noServidor()).filter((x) => /ETQ-2/.test(x)), await expedido(5002)], [['ETQ-2@11:30#4500+lote'], true], 'a copia do bipe que ja fechou aqui continua entrando (nao e recusada)');

    /* ═══ 5 — a limpeza de sempre (o aparelho com a versao antiga: so removedKeys) continua igual — apaga, sem guardar ═══ */
    const Z = bipe('ETQ-3', '70003', '12:00', 5000, { photoUrl: 'https://exemplo.supabase.co/' + 'a'.repeat(600), photo: 'https://exemplo.supabase.co/' + 'b'.repeat(600) });
    ok(await mandar(B, { scans: [Z], removedKeys: [] }));
    const antes = (await dados()).retirados.slice().sort();
    ok(await mandar(A, { scans: [], removedKeys: [chave(Z)] }));
    assert.deepStrictEqual([(await noServidor()).filter((x) => /ETQ-3/.test(x)), await expedido(5003), (await dados()).retirados.slice().sort()], [[], false, antes], 'apagou; nenhuma retirada nova guardada');

    /* a retirada SOZINHA (sem a chave removida junto) tira o bipe: ela nao depende da limpeza antiga */
    ok(await mandar(B, { scans: [Z], removedKeys: [] }));
    assert.strictEqual(await expedido(5003), true);
    ok(await mandar(A, { scans: [], retiradas: [id(Z)] }));
    assert.deepStrictEqual([(await noServidor()).filter((x) => /ETQ-3/.test(x)), await expedido(5003)], [[], false], 'so com a retirada: saiu');
    assert.deepStrictEqual([(await guardada(id(Z))).bipe.numero, (await guardada(id(Z))).bipe.photo], ['70003', null], 'o endereco de foto grande demais nao e copiado');

    /* ═══ 6 — a retirada que chega ANTES do bipe (o servidor ainda nao tinha): guardada — a copia nao entra ═══ */
    const W = bipe('ETQ-3', '70003', '12:30', 6000);
    ok(await mandar(A, { scans: [], removedKeys: [], retiradas: [id(W)] }));
    ok(await mandar(B, { scans: [W], removedKeys: [] }));
    assert.deepStrictEqual([(await noServidor()).filter((x) => /ETQ-3/.test(x)), await expedido(5003)], [[], false]);
    assert.deepStrictEqual([(await guardada(id(W))).por, (await guardada(id(W))).bipe], ['ana', null], 'o servidor nao tinha o bipe: guarda a retirada sem inventar o que ele era');
    /* a foto do bipe ANTIGO, que trazia o endereco no `photo` (sem o `photoUrl`): aproveitado */
    const F = bipe('ETQ-6', '70006', '12:40', 6500, { photo: FOTO });
    ok(await mandar(B, { scans: [F], removedKeys: [] }));
    ok(await mandar(A, { scans: [], removedKeys: [], retiradas: [id(F)] }));
    assert.deepStrictEqual([(await guardada(id(F))).bipe.photo, await expedido(5006)], [FOTO, false]);

    /* ═══ 7 — o que nao e identidade de bipe e ignorado (lote, chave sem ts, numero, objeto, texto enorme) ═══ */
    const lote = { tipo: 'lote', id: 'lote_ml_9', mkt: 'ml', date: hoje, time: '13:00', qtd: 1 };
    ok(await mandar(B, { scans: [lote], removedKeys: [] }));
    const n0 = (await s.pedir('GET', '/sync/data?full=1', undefined, A)).j.retirados.length;
    ok(await mandar(A, { scans: [], removedKeys: [], retiradas: ['L_lote_ml_9|0', 'L_lote_ml_9', chave(Z), 7, null, { a: 1 }, 'S_' + 'x'.repeat(400) + '|1', 'S_a_b_c|abc', '|1'] }));
    const d7 = (await s.pedir('GET', '/sync/data?full=1', undefined, A)).j;
    assert.deepStrictEqual([d7.retirados.length, d7.scans.some((x) => x.tipo === 'lote' && x.id === 'lote_ml_9')], [n0, true], 'nada disso virou retirada; o lote continua');
    ok(await mandar(A, { scans: [], removedKeys: [], retiradas: 'S_a_b_c|1' }));   /* (nao e lista: ignorado) */
    assert.strictEqual((await s.pedir('GET', '/sync/data?full=1', undefined, A)).j.retirados.length, n0);

    /* ═══ 8 — a retirada que NAO gravou no disco nao e confirmada (o aparelho manda de novo); gravando, e ═══ */
    const V = bipe('ETQ-2', '70002', '14:00', 7000);
    const tmp = path.join(pasta, 'scans-retirados.json.tmp');
    fs.mkdirSync(tmp);   /* (o arquivo temporario virou pasta: a gravacao falha) */
    let r = await mandar(A, { scans: [], removedKeys: [], retiradas: [id(V)] });
    assert.deepStrictEqual([r.st, r.j && r.j.ok], [500, false], 'nao gravou: nao confirma');
    r = await mandar(A, { scans: [], removedKeys: [], retiradas: [id(V)] });
    assert.strictEqual(r.st, 500, 'de novo com o disco ruim: continua sem confirmar (nao vale o que esta so na memoria)');
    fs.rmdirSync(tmp);
    ok(await mandar(A, { scans: [], removedKeys: [], retiradas: [id(V)] }));
    await s.parar();
    assert.ok(Object.prototype.hasOwnProperty.call(JSON.parse(fs.readFileSync(path.join(pasta, 'scans-retirados.json'), 'utf8')), id(V)), 'agora esta no disco');
    s = await T.subir(pasta);
    A = await s.entrar('ana'); B = await s.entrar('bia');
    ok(await mandar(B, { scans: [V], removedKeys: [] }));
    assert.strictEqual((await noServidor()).some((x) => /14:00/.test(x)), false, 'e vale depois do restart');

    /* ═══ 8c — (Codex #41) A ORDEM: a retirada vai pro disco ANTES de o bipe sair. Antes o bipe saia (e a saida era gravada) e
       a retirada era gravada depois: com ESSA gravacao falhando e o servidor reiniciando antes de o aparelho mandar de novo, a
       nova tentativa nao achava mais o bipe e guardava a retirada sem o resumo (bipe: null) — perdia o pedido, quem bipou e a foto ═══ */
    { const G = bipe('ETQ-7', '70007', '14:30', 7500, { destinatario: 'Cliente De Teste', photoUrl: FOTO }), N = bipe('ETQ-3', '70003', '14:31', 7600);
      const so = async () => (await noServidor()).filter((x) => /ETQ-7|14:31/.test(x));
      const noDisco = () => JSON.parse(fs.readFileSync(path.join(pasta, 'shared-scans.json'), 'utf8')).some((x) => x.etiqueta === 'ETQ-7');
      ok(await mandar(B, { scans: [G], removedKeys: [] }));
      assert.deepStrictEqual([await expedido(5007), noDisco()], [true, true]);
      fs.mkdirSync(tmp);   /* (o disco recusa a retirada) */
      /* o envio do A como o app manda: a retirada do G (duas vezes, de proposito), a chave removida junto (a limpeza antiga) e um bipe novo dele (N) */
      const envio = { scans: [N], removedKeys: [chave(G)], retiradas: [id(G), id(G)] };
      r = await mandar(A, envio);
      assert.deepStrictEqual([r.st, r.j && r.j.ok], [500, false], 'a retirada nao gravou: nao confirma');
      assert.deepStrictEqual([await expedido(5007), noDisco(), await so()], [true, true, ['ETQ-3@14:31#7600', 'ETQ-7@14:30#7500']], 'o bipe FICA (memoria e disco), e o resto do envio entrou');
      assert.deepStrictEqual([(await dados(B)).retirados.indexOf(id(G)), await guardada(id(G))], [-1, undefined], 'a retirada que nao gravou nao fica na memoria nem e anunciada pros aparelhos');
      /* de novo com o disco ruim (o aparelho repete a cada envio): continua tudo igual */
      r = await mandar(A, envio);
      assert.deepStrictEqual([r.st, await expedido(5007), noDisco()], [500, true, true]);
      /* o servidor REINICIA antes de a retirada conseguir gravar (o caso do Codex) */
      await s.parar();
      s = await T.subir(pasta);
      A = await s.entrar('ana'); B = await s.entrar('bia');
      assert.deepStrictEqual([await expedido(5007), (await dados()).retirados.indexOf(id(G))], [true, -1], 'depois do restart: o bipe continua, sem retirada');
      fs.rmdirSync(tmp);
      ok(await mandar(A, envio));
      const gG = await guardada(id(G));
      assert.deepStrictEqual([await expedido(5007), noDisco(), await so()], [false, false, ['ETQ-3@14:31#7600']], 'gravou: agora o bipe saiu');
      assert.deepStrictEqual([gG.por, gG.bipe], ['ana', { etiqueta: 'ETQ-7', numero: '70007', mkt: 'ml', user: 'bia', date: hoje, time: '14:30', photo: FOTO }], 'e a retirada ficou COM o resumo do bipe (nao bipe: null)');
      /* a retirada JA guardada (gravada antes) continua tirando o bipe mesmo com o disco ruim de novo: ela ja vale */
      ok(await mandar(B, { scans: [G], removedKeys: [] }));
      assert.strictEqual(await expedido(5007), false, 'a copia velha nao volta'); }

    /* ═══ 8b — BIPADO DE NOVO NO MESMO MINUTO (a chave e a mesma), no aparelho da versao ANTIGA (so removedKeys). Antes: a remocao
       antiga, que o aparelho manda em TODO envio, apagava o bipe novo a cada sincronizacao — o servidor nunca ficava com ele ═══ */
    const so4 = async () => (await noServidor()).filter((x) => /ETQ-4/.test(x));
    const P1 = bipe('ETQ-4', '70004', '15:00', 8000), P2 = bipe('ETQ-4', '70004', '15:00', 8500);
    ok(await mandar(B, { scans: [P1], removedKeys: [] }));
    /* cancelou o P1 e bipou de novo (P2) antes de sincronizar: o envio traz o bipe novo E a chave removida (que e a mesma) */
    ok(await mandar(B, { scans: [P2], removedKeys: [chave(P1)] }));
    assert.deepStrictEqual([await so4(), await expedido(5004)], [['ETQ-4@15:00#8500'], true], 'fica o bipe novo (o ts mais novo), e nao e apagado pela chave removida');
    ok(await mandar(B, { scans: [P2], removedKeys: [chave(P1)] }));
    assert.deepStrictEqual(await so4(), ['ETQ-4@15:00#8500'], 'no envio seguinte, com a mesma chave na lista: continua');
    /* a copia MAIS VELHA com a mesma chave (outro aparelho, atrasado) nao passa por cima do bipe novo */
    ok(await mandar(A, { scans: [P1], removedKeys: [] }));
    assert.deepStrictEqual(await so4(), ['ETQ-4@15:00#8500'], 'o ts mais velho nao substitui o mais novo');
    /* o lote fechou com ele; dias depois o bipe ja nao vem no envio (fora da janela), mas a chave removida continua vindo */
    ok(await mandar(B, { scans: [Object.assign({}, P2, { loteId: 'lote_ml_4' })], removedKeys: [chave(P1)] }));
    ok(await mandar(B, { scans: [], removedKeys: [chave(P1)] }));
    assert.deepStrictEqual([await so4(), await expedido(5004)], [['ETQ-4@15:00#8500+lote'], true], 'o bipe de lote fechado nao e apagado por chave removida (e registro)');
    /* e um bipe SEM lote, mais novo, com a mesma chave nao passa por cima do que ja tem lote */
    ok(await mandar(A, { scans: [bipe('ETQ-4', '70004', '15:00', 9000)], removedKeys: [] }));
    assert.deepStrictEqual(await so4(), ['ETQ-4@15:00#8500+lote']);

    /* ═══ 9 — o backup leva as retiradas (sem elas, restaurar traria os bipes retirados de volta) ═══ */
    const bk = (await s.pedir('GET', '/admin/backup?k=' + T.ADMIN_KEY)).j;
    assert.ok(bk.scansRetirados && bk.scansRetirados[id(X)].em > 0 && bk.scansRetirados[id(V)].em > 0, 'no backup');

    /* ═══ 10 — a retirada vencida (mais de 45 dias) sai sozinha ao subir; a de dentro do prazo fica ═══ */
    await s.parar();
    const arq = path.join(pasta, 'scans-retirados.json'), g = JSON.parse(fs.readFileSync(arq, 'utf8'));
    g[id(X)].em = Date.now() - 46 * 86400000; g[id(V)].em = Date.now() - 44 * 86400000;
    g['S_ETQ-9_' + hoje + '_09:00|1'] = Date.now();   /* (o que nao e um registro de retirada — sem o `em` — sai na leitura) */
    fs.writeFileSync(arq, JSON.stringify(g));
    s = await T.subir(pasta);
    A = await s.entrar('ana'); B = await s.entrar('bia');
    const todas = (await s.pedir('GET', '/sync/data?full=1', undefined, A)).j.retirados, quentes = (await dados()).retirados;
    assert.deepStrictEqual([todas.indexOf(id(X)), todas.indexOf(id(V)) >= 0, quentes.indexOf(id(V)), todas.indexOf('S_ETQ-9_' + hoje + '_09:00|1')], [-1, true, -1, -1], 'a vencida saiu; a de 44 dias fica guardada, mas fora da janela quente do aparelho; o registro torto saiu');
    fim = true;
    console.log('ok — a retirada de um bipe nao volta: a copia velha de outro aparelho fica de fora (tambem depois do restart), o bipe novo entra (ate no mesmo minuto), o de lote fechado fica, a limpeza antiga continua igual, o que nao e bipe e ignorado, o disco que falha nao confirma (e o bipe fica ate a retirada gravar, com o resumo dele), o backup leva (com quem retirou e o que o bipe era, sem o nome do cliente), a vencida sai');
  } finally { await s.parar(); try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* segue */ } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
