'use strict';
/* test/segunda-instalacao.test.js — ESTA EXPEDIÇÃO É DA GIRASSOL (18/12/2026, auditoria do Codex de 14/12, A337).
   A conta do porteiro (BLING_RITMO_CONTA) é a única chave de empresa do serviço, e só troca a cota: lojas, situações (Despachados
   743515), filas em /data e o que os aparelhos guardam seguem sendo da Girassol. Com o server.js DE VERDADE (test/_servidor.js):
     · sem a variável, ou com um nome da Girassol (qualquer caixa, com espaço), sobe como sempre;
     · com a conta de OUTRA empresa, não sobe — e diz por quê e o que fazer;
     · e não grava nada no disco antes de recusar (os registros da Girassol ficam como estavam). */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { subir, pastaNova } = require('./_servidor');

(async () => {
  /* sobe: sem a variável (o padrão), e com os nomes da Girassol */
  for (const conta of [undefined, 'girassol', ' Gira ', 'GIRASSOL']) {
    const pasta = pastaNova();
    const env = conta === undefined ? {} : { BLING_RITMO_CONTA: conta };
    let s;
    try { s = await subir(pasta, { env }); } catch (e) { assert.fail('a Expedição da Girassol tem que subir com BLING_RITMO_CONTA=' + JSON.stringify(conta) + ': ' + String(e.message).slice(0, 300)); }
    const r = await fetch(s.url + '/health');
    assert.strictEqual(r.status, 200, 'a Expedição da Girassol sobe com BLING_RITMO_CONTA=' + JSON.stringify(conta));
    await s.parar();
  }

  /* outra empresa: não sobe, diz o porquê, e o disco da Girassol fica intacto */
  for (const conta of ['good', 'ambtotal', 'aurora']) {
    const pasta = pastaNova();
    const registro = path.join(pasta, 'shared-scans.json');
    const bipes = JSON.stringify([{ etiqueta: 'ETQ-DA-GIRASSOL', ts: 1 }]);   /* o formato do disco (lerComBackup: uma lista) */
    fs.writeFileSync(registro, bipes);
    let erro = null;
    try { const s = await subir(pasta, { env: { BLING_RITMO_CONTA: conta } }); await s.parar(); } catch (e) { erro = e; }
    assert.ok(erro, 'com a conta "' + conta + '" a Expedição da Girassol NÃO pode subir (misturaria os registros das duas)');
    const msg = String(erro.message);
    assert.ok(msg.indexOf('o servidor de teste caiu ao subir') !== -1, 'tem que cair no boot, não por demora: ' + msg.slice(0, 200));
    assert.ok(msg.indexOf('BLING_RITMO_CONTA="' + conta + '"') !== -1 && msg.indexOf('esta Expedição é da Girassol') !== -1 &&
      msg.indexOf('A337') !== -1 && msg.indexOf('volte pra girassol') !== -1, 'a recusa diz a conta, de quem é a Expedição e o que fazer: ' + msg.slice(0, 400));
    assert.deepStrictEqual(fs.readdirSync(pasta).sort(), ['shared-scans.json'], 'recusar não grava nada no disco');
    assert.strictEqual(fs.readFileSync(registro, 'utf8'), bipes, 'o registro da Girassol fica como estava');
  }

  console.log('ok — segunda instalação (A337): a Expedição sobe só com a conta da Girassol; outra conta é recusada no boot, dizendo por quê, sem mexer no disco');
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
