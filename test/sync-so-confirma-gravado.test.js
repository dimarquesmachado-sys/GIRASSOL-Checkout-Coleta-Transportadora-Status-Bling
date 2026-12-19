'use strict';
/* test/sync-so-confirma-gravado.test.js — O SERVIDOR SÓ CONFIRMA O QUE FOI PRO DISCO (19/12 — auditoria do Codex A215: "o
   servidor confirma pacotes e bipes que o disco rejeitou").
   O caso medido pelo Codex: "Transformei os dois caminhos temporários de escrita em diretórios no disco de teste. Recebi 200 e
   ok=true nas duas sincronizações. O pedido apareceu como lote aberto. Recarregado o servidor sobre o mesmo disco, apareceu como
   desconhecido." A gravação devolvia falha e ninguém olhava: o servidor publicava o que estava só na memória, e o aparelho
   tirava as remoções da fila e marcava os bipes como confirmados.
   O aceite: "confirmar só as operações persistidas. Manter o último estado confirmado disponível e as alterações sem recibo
   pendentes no aparelho. Testar falha em cada arquivo separadamente, reinício e repetição sem duplicatas."
   Aqui, o server.js DE VERDADE (processo à parte, disco numa pasta temporária — test/_servidor.js):
     1. PACOTES — o disco recusa: erro, e o servidor continua mostrando a última lista gravada (nem o pacote novo, nem a
        alteração do que já existia); o reinício mostra a MESMA coisa; a repetição do envio grava, sem duplicar, e sobrevive ao
        reinício. Idem a baixa por ausência (`removidos`);
     2. BIPES — idem: o bipe novo e o lote fechado que o disco recusou não aparecem pra ninguém; a repetição grava uma vez só;
     3. cada arquivo por si: com os pacotes travados os bipes gravam, e vice-versa;
     4. a retirada feita por uma pessoa tem o arquivo dela: com os BIPES travados ela fica guardada (o bipe sai da lista, como
        no reinício), mas a resposta é erro — o aparelho manda de novo e recebe o recibo quando o disco volta;
   e o app DE VERDADE (os arquivos do public/, com a rede de mentira):
     5. com o erro do servidor, o aparelho não marca bipe como confirmado nem tira nada das filas (pacotes saídos, remoções,
        retiradas); com o 200, marca e tira. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const T = require('./_servidor.js');

(async () => {
  const pasta = T.pastaNova();
  let s = await T.subir(pasta);
  let fim = false;
  process.on('exit', (c) => { if (!fim && c === 0) { console.error('FALHOU: parou no meio'); process.exitCode = 1; } });
  try {
    let A = await s.entrar('ana'), B = await s.entrar('bia');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const pacote = (id, etiqueta, extra) => Object.assign({ blingId: id, numero: String(id), etiqueta, mkt: 'ml', status: 'pendente', date: hoje }, extra || {});
    const bipe = (etiqueta, numero, time, ts, extra) => Object.assign({ etiqueta, mkt: 'ml', date: hoje, time, ts, user: 'bia', numero: String(numero) }, extra || {});
    const chave = (b) => 'S_' + b.etiqueta + '_' + b.date + '_' + b.time, id = (b) => chave(b) + '|' + b.ts;
    const pac = (t, pacotes, extra) => s.pedir('POST', '/sync/packages', Object.assign({ packages: pacotes }, extra || {}), t);
    const scn = (t, corpo) => s.pedir('POST', '/sync/scans', corpo, t);
    const dados = async (t) => (await s.pedir('GET', '/sync/data', undefined, t)).j;
    const pacs = async (t) => (await dados(t)).packages.map((p) => p.blingId + (p.nf ? ':nf' + p.nf : '')).sort();
    const bips = async (t) => (await dados(t)).scans.map((x) => (x.tipo === 'lote' ? 'LOTE ' + x.id : x.etiqueta + '|' + x.ts + (x.loteId ? '>' + x.loteId : ''))).sort();
    const travar = (arq) => { const t = path.join(pasta, arq + '.tmp'); fs.mkdirSync(t); return () => fs.rmdirSync(t); };   /* (o temporário virou pasta: a gravação falha) */
    const reiniciar = async () => { await s.parar(); s = await T.subir(pasta); A = await s.entrar('ana'); B = await s.entrar('bia'); };
    const erro = (r) => [r.st, !!(r.j && r.j.ok)];

    /* ═══ 1 — PACOTES. O disco recusa: erro, e o servidor segue mostrando a última lista GRAVADA ═══ */
    let r = await pac(A, [pacote(8001, 'E1')], { confirmado: true, idsBling: [8001] });
    assert.deepStrictEqual([r.st, r.j.ok, await pacs(B)], [200, true, ['8001']], 'o envio normal grava');
    let soltar = travar('shared-packages.json');
    const envio1 = [[pacote(8001, 'E1', { nf: '123' }), pacote(8002, 'E2')], { confirmado: true, idsBling: [8001, 8002] }];
    r = await pac(A, envio1[0], envio1[1]);
    assert.deepStrictEqual(erro(r), [500, false], 'Codex A215: o disco recusou os pacotes — a resposta é ERRO (antes: 200 e ok=true): ' + JSON.stringify(r));
    assert.deepStrictEqual(await pacs(B), ['8001'], 'e o servidor continua com a última lista gravada: nem o pacote novo (8002), nem a alteração do 8001 (antes o 8002 aparecia pros outros aparelhos e sumia no reinício)');
    assert.ok(/os pacotes NÃO foram pro disco/.test(s.saida()), 'e fica dito no log');
    /* (3) cada arquivo por si: com os pacotes travados, os bipes gravam */
    const X1 = bipe('E1', 8001, '10:00', 1000);
    r = await scn(B, { scans: [X1], removedKeys: [] });
    assert.deepStrictEqual([r.st, r.j.ok, await bips(A)], [200, true, ['E1|1000']], 'com os PACOTES travados, os bipes gravam (um arquivo não derruba o outro)');
    /* o reinício mostra o MESMO que o servidor mostrava */
    soltar(); await reiniciar();
    assert.deepStrictEqual([await pacs(B), await bips(A)], [['8001'], ['E1|1000']], 'depois do reinício: a mesma lista que o servidor mostrava antes (nada "apareceu e sumiu")');
    /* a repetição do MESMO envio grava — uma vez só */
    r = await pac(A, envio1[0], envio1[1]);
    assert.deepStrictEqual([r.st, r.j.ok, r.j.total, await pacs(B)], [200, true, 2, ['8001:nf123', '8002']], 'o aparelho manda de novo: agora grava, sem duplicar');
    r = await pac(A, envio1[0], envio1[1]);
    assert.deepStrictEqual([r.j.total, await pacs(B)], [2, ['8001:nf123', '8002']], 'e mandar mais uma vez não duplica');
    await reiniciar();
    assert.deepStrictEqual(await pacs(B), ['8001:nf123', '8002'], 'o que foi confirmado sobrevive ao reinício');

    /* a baixa por ausência (o pedido saiu do Bling) que o disco recusou: o pacote continua na lista e a resposta é erro */
    soltar = travar('shared-packages.json');
    const baixa = [[pacote(8001, 'E1')], { confirmado: true, idsBling: [8001], removidos: [8002] }];
    r = await pac(A, baixa[0], baixa[1]);
    assert.deepStrictEqual([erro(r), (await pacs(B)).indexOf('8002') !== -1], [[500, false], true], 'a baixa que não gravou não é confirmada (o aparelho guarda a lista dele e manda de novo), e o pacote segue na lista');
    soltar();
    r = await pac(A, baixa[0], baixa[1]);
    assert.deepStrictEqual([r.st, r.j.ok, r.j.removidos, await pacs(B)], [200, true, 1, ['8001:nf123']], 'a repetição dá a baixa');
    await reiniciar();
    assert.deepStrictEqual(await pacs(B), ['8001:nf123'], 'e a baixa confirmada sobrevive ao reinício');

    /* ═══ 2 — BIPES. O disco recusa: erro, e o servidor segue com os bipes GRAVADOS ═══ */
    soltar = travar('shared-scans.json');
    const X2 = bipe('E2', 8002, '10:05', 2000);
    r = await scn(B, { scans: [X1, X2], removedKeys: [] });
    assert.deepStrictEqual(erro(r), [500, false], 'Codex A215: o disco recusou os bipes — a resposta é ERRO (antes: 200 e ok=true, e o aparelho marcava o bipe como confirmado): ' + JSON.stringify(r));
    assert.deepStrictEqual(await bips(A), ['E1|1000'], 'e o bipe que não gravou não aparece pra ninguém');
    assert.ok(/os bipes NÃO foram pro disco/.test(s.saida()), 'e fica dito no log');
    /* (3) com os BIPES travados, os pacotes gravam */
    r = await pac(A, [pacote(8003, 'E3')], { confirmado: true, idsBling: [8001, 8003] });
    assert.deepStrictEqual([r.st, r.j.ok, await pacs(B)], [200, true, ['8001:nf123', '8003']], 'com os BIPES travados, os pacotes gravam');
    /* o lote fechado que o disco recusou: o bipe segue ABERTO aqui e o registro do lote não existe */
    const L = 'lote_ml_' + Date.now(), lote = { tipo: 'lote', id: L, mkt: 'ml', date: hoje, time: '10:10', qtd: 1 };
    const fechar = { scans: [Object.assign({}, X1, { loteId: L }), lote], removedKeys: [] };
    r = await scn(B, fechar);
    assert.deepStrictEqual([erro(r), await bips(A)], [[500, false], ['E1|1000']], 'o lote que o disco recusou não fecha aqui: o bipe continua aberto e não há registro do lote');
    soltar(); await reiniciar();
    assert.deepStrictEqual(await bips(A), ['E1|1000'], 'depois do reinício: os mesmos bipes que o servidor mostrava');
    r = await scn(B, { scans: [X1, X2], removedKeys: [] });
    assert.deepStrictEqual([r.st, r.j.ok, await bips(A)], [200, true, ['E1|1000', 'E2|2000']], 'o aparelho manda de novo: agora grava');
    r = await scn(B, fechar);
    assert.deepStrictEqual([r.st, r.j.ok, await bips(A)], [200, true, ['E1|1000>' + L, 'E2|2000', 'LOTE ' + L]], 'e o lote fecha — um bipe de cada, um registro do lote');
    r = await scn(B, fechar);
    assert.deepStrictEqual(await bips(A), ['E1|1000>' + L, 'E2|2000', 'LOTE ' + L], 'a repetição não duplica');
    await reiniciar();
    assert.deepStrictEqual(await bips(A), ['E1|1000>' + L, 'E2|2000', 'LOTE ' + L], 'o que foi confirmado sobrevive ao reinício');

    /* ═══ 4 — A RETIRADA tem o arquivo DELA. Com os BIPES travados: ela fica guardada (o bipe sai da lista, como no reinício), mas
       a resposta é erro, sem recibo — o aparelho manda de novo e recebe o recibo quando o disco volta ═══ */
    soltar = travar('shared-scans.json');
    /* (junto vai a retirada que chegou TARDE pro X1, que já está fechado no lote: lote fechado é registro — ele nunca sai) */
    r = await scn(A, { scans: [], retiradas: [id(X2), id(X1)] });
    assert.deepStrictEqual([erro(r), r.j && r.j.retiradas_recibo], [[500, false], undefined], 'os bipes não gravaram: nada é confirmado, nem o recibo da retirada (o aparelho manda de novo)');
    assert.deepStrictEqual([await bips(A), (await dados(B)).retirados.sort(), (await s.pedir('POST', '/lote/validar', { bipes: [id(X2)] }, B)).j.retirados], [['E1|1000>' + L, 'LOTE ' + L], [id(X1), id(X2)].sort(), [id(X2)]],
      'mas a retirada ESTÁ guardada (o arquivo dela gravou): o bipe ABERTO sai da lista e o servidor já diz aos outros aparelhos que ele foi retirado — e o bipe FECHADO no lote fica (é registro)');
    soltar(); await reiniciar();
    assert.deepStrictEqual([await bips(A), (await dados(B)).retirados.sort()], [['E1|1000>' + L, 'LOTE ' + L], [id(X1), id(X2)].sort()], 'depois do reinício: a mesma coisa (a retirada guardada tira o bipe aberto ao subir; o fechado fica)');
    r = await scn(A, { scans: [], retiradas: [id(X2), id(X1)] });
    assert.deepStrictEqual([r.st, r.j.ok, r.j.retiradas_recibo], [200, true, [{ id: id(X2), estado: 'retirada' }, { id: id(X1), estado: 'fechado', lote: L }]], 'o aparelho manda de novo: agora vêm os recibos (a do bipe aberto, "retirada"; a do fechado, "fechado" com o lote)');
    /* e a remoção comum (não deixa rastro): a que não gravou não vale — o bipe continua */
    const X3 = bipe('E3', 8003, '10:20', 3000);
    await scn(B, { scans: [X3], removedKeys: [] });
    soltar = travar('shared-scans.json');
    r = await scn(B, { scans: [], removedKeys: [], remocoes: [id(X3)] });
    assert.deepStrictEqual([erro(r), r.j && r.j.remocoes_atendidas, (await bips(A)).indexOf('E3|3000') !== -1], [[500, false], undefined, true], 'a remoção comum que não gravou: erro, sem recibo, e o bipe continua no servidor');
    soltar();
    r = await scn(B, { scans: [], removedKeys: [], remocoes: [id(X3)] });
    assert.deepStrictEqual([r.st, r.j.remocoes_atendidas, (await bips(A)).indexOf('E3|3000')], [200, [id(X3)], -1], 'a repetição tira e confirma');

    /* ═══ 5 — O APARELHO (o app de verdade, a rede de mentira): com o ERRO não confirma nada; com o 200, confirma ═══ */
    {
      const PUB = path.join(__dirname, '..', 'public'), noop = () => {};
      const store = {}, chamadas = [];
      let responder = () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });
      const elemento = () => ({ value: '', textContent: '', innerHTML: '', title: '', dataset: {}, style: {}, classList: { remove: noop, add: noop, contains: () => false, toggle: noop },
        scrollIntoView: noop, focus: noop, addEventListener: noop, querySelectorAll: () => [], querySelector: () => null, removeAttribute: noop, setAttribute: noop });
      const els = {};
      const x = { console: { log: noop, warn: noop, error: noop }, navigator: {}, confirm: () => true, alert: noop, history: { pushState: noop, back: noop, state: null },
        document: { getElementById: (i) => (els[i] = els[i] || elemento()), createElement: elemento, addEventListener: noop, querySelectorAll: () => [], querySelector: () => null, body: { appendChild: noop } },
        localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
        setInterval: noop, clearInterval: noop, clearTimeout: noop, addEventListener: noop, setTimeout: noop };
      x.window = x; vm.createContext(x);
      for (const f of fs.readdirSync(PUB).sort().filter((f) => /^(01|02|03|05|06|07|08|09|10|11|12)-.*\.js$/.test(f))) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8'), x, { filename: f });
      Object.assign(x, { toast: noop, showFb: noop, renderPkgList: noop, renderMktGrid: noop, updateBadge: noop, openModal: noop, closeTopModal: noop,
        apiFetch: (c, o) => { chamadas.push(c); return Promise.resolve().then(() => responder(c, o)); } });
      const rodar = (codigo) => { const v = vm.runInContext(codigo, x); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
      const vazar = async () => { for (let i = 0; i < 25; i++) await new Promise(setImmediate); };
      const velho = '2020-01-01';   /* (um bipe antigo: só é reenviado enquanto não tem a marca de confirmado) */
      const Y1 = bipe('F1', 9001, '09:00', 5000), Y2 = Object.assign(bipe('F2', 9002, '09:01', 6000), { date: velho });
      rodar('currentUser="ana"; sessionToken="tok"; activeMkt=null; baseConfiavel=true;'
        + 'packages=' + JSON.stringify([pacote(9001, 'F1')]) + '; scans=' + JSON.stringify([Y1, Y2]) + ';'
        + 'pkgsRemovidos=["7777"]; removedScanKeys=["S_velha"]; remocoesPend=["' + id(Y1).replace('|5000', '|4000') + '"]; retiradasScan=["' + id(Y2).replace('|6000', '|5500') + '"]; true;');
      const estado = () => rodar('({ confirmados: scans.filter(function(b){ return b._sv; }).length, saidos: pkgsRemovidos.slice(), chaves: removedScanKeys.slice(), remocoes: remocoesPend.length, retiradas: retiradasScan.length })');
      const antes = estado();
      assert.deepStrictEqual(antes, { confirmados: 0, saidos: ['7777'], chaves: ['S_velha'], remocoes: 1, retiradas: 1 });
      /* o servidor responde o ERRO do disco, nas duas rotas */
      responder = () => ({ ok: false, status: 500, json: async () => ({ ok: false, erro: 'não consegui gravar os pacotes — tente de novo' }) });
      x.syncToServer(true, false, ['9001']); await vazar();
      assert.ok(chamadas.indexOf('/sync/packages') !== -1 && chamadas.indexOf('/sync/scans') !== -1, '(o envio foi feito nas duas rotas)');
      assert.deepStrictEqual(estado(), antes, 'com o ERRO do servidor o aparelho não confirma NADA: nenhum bipe marcado como recebido, e as filas (pacotes saídos, remoções, chaves, retiradas) ficam como estavam — vai tudo de novo');
      /* e o bipe antigo sem a marca continua indo no próximo envio */
      let corpo = null;
      x.apiFetch = (c, o) => { if (c === '/sync/scans') corpo = JSON.parse(o.body); return Promise.resolve().then(() => responder(c, o)); };
      x.syncToServer(true, false, ['9001']); await vazar();
      assert.deepStrictEqual(corpo.scans.map((b) => b.etiqueta).sort(), ['F1', 'F2'], 'o bipe antigo que o servidor não confirmou vai de novo');
      /* o 200 com os recibos: aí sim confirma e esvazia */
      responder = (c) => ({ ok: true, status: 200, json: async () => (c === '/sync/scans'
        ? { ok: true, remocoes_atendidas: rodar('remocoesPend.slice()'), chaves_atendidas: true, retiradas_recibo: rodar('retiradasScan.slice()').map((i) => ({ id: i, estado: 'retirada' })) } : { ok: true, total: 1, removidos: 1 }) });
      x.syncToServer(true, false, ['9001']); await vazar();
      assert.deepStrictEqual(estado(), { confirmados: 2, saidos: [], chaves: [], remocoes: 0, retiradas: 0 }, 'com o 200 (e os recibos) o aparelho confirma os bipes e esvazia as filas');
    }

    fim = true;
    console.log('ok — o servidor só confirma o que foi pro disco (Codex A215): pacotes e bipes que o disco recusou respondem erro e não aparecem pra ninguém (o servidor segue com a última lista gravada, igual à do reinício); cada arquivo falha por si; a repetição grava uma vez só e sobrevive ao reinício; a retirada guardada continua valendo; e o aparelho, com o erro, não confirma bipe nem esvazia fila nenhuma');
  } finally { await s.parar(); try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* segue */ } }
})().catch((e) => { console.error('FALHOU:', (e && e.stack) || e); process.exit(1); });
