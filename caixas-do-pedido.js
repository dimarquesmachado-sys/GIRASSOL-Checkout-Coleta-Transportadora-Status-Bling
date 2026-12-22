'use strict';
/* caixas-do-pedido.js — 22/12/2026 — UMA FOTO POR VOLUME TAMBÉM NO PEDIDO DE PRODUTO EM MAIS DE UMA CAIXA.

   O dono (21/12): "Pra Expedição = é precisa pedir 2 fotos então pra o pedido com 2 volumes. 3 fotos ser forem 3 volumes, do mesmo
   pedido, e assim vai" — e (22/12) "Nao tenho um pedido do gh1t agora". O app conta os volumes pelo transporte do pedido no Bling
   (`volumesDoPedido`, public/05-bling-api.js), e o pedido de 1 GH1T (1 item, 2 caixas) pode vir de lá com 1 volume. A lista de
   pedidos do Bling não traz os itens, e ler o detalhe de todo pedido gastaria a cota da conta. Quem já lê os itens de cada pedido
   é o checkout do Mover-Pedidos: ele anota quantas CAIXAS o pedido tem pelos produtos de 2+ volumes, e aqui só se consulta:

     GET <BLING_RITMO_URL>/servico/pedidos-volumes?conta=<conta>      header x-ritmo-key (a chave que este serviço já tem, a do
     porteiro do Bling — nunca na URL)  →  { ok: true, pedidos: { "<id do pedido no Bling>": <caixas> } }

   Com a lista em mãos, a resposta do Bling que passa pelo proxy (a LISTA de pedidos e o DETALHE de um pedido) sai com
   `transporte.quantidadeVolumes` = o MAIOR entre o que o Bling disse e as caixas anotadas — e o app, sem mudar nada, pede um bipe
   com foto por volume (as etiquetas não dizem qual é qual: N leituras e a conferência no fim). Nunca DIMINUI o que o Bling disse.

   "Não sei" não vira "1 volume" calado: sem conseguir consultar (o Mover fora, a chave recusada, resposta torta), vale a ÚLTIMA
   lista lida (as caixas de um pedido não mudam) e o /health diz desde quando falha; sem nenhuma lista lida ainda, o pedido segue
   como o Bling disse — e o /health diz isso também. Uma consulta por vez; a que falha não é repetida antes de 30 s.

     criar({ fetch, url, chave, conta, agora?, intervaloMs?, prazoMs? }) →
       garantir()            → Promise (renova a lista se passou do intervalo; nunca lança)
       aplicar(corpo)        → o corpo do Bling (lista ou detalhe) com os volumes ajustados (cópia; o original não é mexido)
       estado()              → pro /health: { ligado, pedidos, lida_em, erro, erro_desde } */

function criar(o) {
  const fetch = o.fetch, url = String(o.url || '').replace(/\/$/, ''), chave = String(o.chave || ''), conta = String(o.conta || '');
  const agora = o.agora || (() => Date.now());
  const INTERVALO = o.intervaloMs || 2 * 60 * 1000, PRAZO = o.prazoMs || 2500, ESPERA_ERRO = 30 * 1000;
  const ligado = !!(url && chave && conta);
  let mapa = null, lidaEm = 0, erro = null, erroDesde = 0, tentadaEm = 0, emCurso = null;

  async function consultar() {
    const r = await fetch(url + '/servico/pedidos-volumes?conta=' + encodeURIComponent(conta), { method: 'GET', timeout: PRAZO, headers: { 'x-ritmo-key': chave } });
    if (!r.ok) throw new Error('o Mover-Pedidos respondeu ' + r.status);
    const d = await r.json();
    if (!d || d.ok !== true || !d.pedidos || typeof d.pedidos !== 'object' || Array.isArray(d.pedidos)) throw new Error('resposta sem a lista dos pedidos');
    const novo = {};
    for (const id of Object.keys(d.pedidos)) { const n = d.pedidos[id]; if (/^\d{1,20}$/.test(id) && Number.isInteger(n) && n >= 2 && n <= 999) novo[id] = n; }
    return novo;
  }

  function garantir() {
    if (!ligado) return Promise.resolve();
    const t = agora();
    if (emCurso) return emCurso;
    if (mapa && t - lidaEm < INTERVALO) return Promise.resolve();
    if (erro && t - tentadaEm < ESPERA_ERRO) return Promise.resolve();
    tentadaEm = t;
    emCurso = consultar().then((novo) => { mapa = novo; lidaEm = agora(); erro = null; erroDesde = 0; })
      .catch((e) => { if (!erro) { erroDesde = agora(); console.warn('⚠ Caixas dos pedidos (produto em mais de um volume): não consegui consultar o Mover-Pedidos (' + String((e && e.message) || e).slice(0, 120) + ') — sigo com ' + (mapa ? 'a última lista lida' : 'os volumes do Bling')); } erro = String((e && e.message) || e).slice(0, 160); })
      .then(() => { emCurso = null; });
    return emCurso;
  }

  function pedidoAjustado(ped) {
    if (!mapa || !ped || typeof ped !== 'object' || ped.id == null) return ped;
    const n = mapa[String(ped.id)];
    if (!n) return ped;
    const t = ped.transporte && typeof ped.transporte === 'object' ? ped.transporte : {};
    const doBling = Math.max(Array.isArray(t.volumes) ? t.volumes.length : 0, Number(t.quantidadeVolumes) || 0);
    if (n <= doBling) return ped;
    return Object.assign({}, ped, { transporte: Object.assign({}, t, { quantidadeVolumes: n, caixasDoProduto: n }) });
  }

  function aplicar(corpo) {
    if (!mapa || !corpo || typeof corpo !== 'object') return corpo;
    if (Array.isArray(corpo.data)) {
      let mudou = false;
      const lista = corpo.data.map((p) => { const a = pedidoAjustado(p); if (a !== p) mudou = true; return a; });
      return mudou ? Object.assign({}, corpo, { data: lista }) : corpo;
    }
    if (corpo.data && typeof corpo.data === 'object') { const a = pedidoAjustado(corpo.data); return a === corpo.data ? corpo : Object.assign({}, corpo, { data: a }); }
    return corpo;
  }

  function estado() {
    if (!ligado) return { ligado: false };
    return { ligado: true, pedidos: mapa ? Object.keys(mapa).length : null, lida_em: lidaEm ? new Date(lidaEm).toISOString() : null, erro: erro || false, erro_desde: erroDesde ? new Date(erroDesde).toISOString() : null };
  }

  return { garantir, aplicar, estado };
}

module.exports = { criar };
