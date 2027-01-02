// ═══ STORAGE ═══
function sv(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}}
function ld(k,d){try{var v=localStorage.getItem(k);return v?JSON.parse(v):d;}catch(e){return d;}}

// Remove fotos pesadas antes de gravar/sincronizar (ficam no Supabase; localStorage tem quota ~5MB)
// - photo (foto da etiqueta): removida
// - fotosVeiculo (fotos do lote): substituídas por '' mantendo a quantidade (histórico usa fallback do servidor)
function stripPhotos(arr){
  return arr.map(function(item){
    var copy={};
    Object.keys(item).forEach(function(k){
      if(k==='photo') return;
      if(k==='fotosVeiculo'){copy[k]=(item[k]||[]).map(function(){return '';});return;}
      copy[k]=item[k];
    });
    return copy;
  });
}

// Grava scans SEM fotos base64 (evita estourar a quota e perder bipes em silêncio)
function svScans(){
  try{
    localStorage.setItem('expv5_scans',JSON.stringify(stripPhotos(scans)));
  }catch(e){
    console.error('⚠ Falha ao salvar scans no localStorage:',e&&e.message);
    if(typeof toast==='function') toast('⚠ Atenção: falha ao salvar localmente','warn');
  }
}

// Chave única de um scan (mesmo formato no cliente e no servidor)
function scanKeyOf(s){return s&&s.tipo==='lote' ? 'L_'+s.id : 'S_'+(s?s.etiqueta:'')+'_'+(s?s.date:'')+'_'+(s?s.time:'');}

// Registro de remoções intencionais (cancelar, fechar card, expirar) p/ o servidor aplicar no merge
// 19/12 (auditoria do Codex A203 — "o aparelho antigo ainda apaga o novo bipe do mesmo minuto"): a remoção era anotada só pela
// CHAVE (etiqueta + dia + hora:minuto), ficava na lista pra sempre (as últimas 300) e ia em TODO envio. O pacote bipado de novo
// no mesmo minuto tem a mesma chave: a limpeza antiga, mandada de novo, apagava o bipe novo no servidor, e o download não
// deixava ele entrar aqui. Agora a remoção é da IDENTIDADE do bipe (chave + ts — scanIdOf, abaixo), em duas listas:
//   · remocoesPend — o que falta o servidor confirmar: vai no envio (`remocoes`) e SAI da lista quando ele confirma
//     (`remocoes_atendidas`, 12-sync-init.js › syncToServer); não fica sendo mandada pra sempre;
//   · removedScanIds — o que foi removido AQUI (as últimas 300): só pra cópia DESSE bipe não voltar pelo download.
// As chaves antigas que já estavam guardadas (removedScanKeys) continuam indo — e barrando o bipe delas no download — até o
// servidor confirmar que aplicou e gravou (`chaves_atendidas`): aí a lista é esvaziada. Nenhuma chave nova entra nela.
var removedScanKeys = ld('expv5_removed_keys',[]);
var removedScanIds = ld('expv5_removed_ids',[]);
var remocoesPend = ld('expv5_remocoes_pend',[]);
function registrarRemocaoScan(s){
  if(!s||s.tipo==='lote') return;
  var id=scanKeyOf(s)+'|'+(Number(s.ts)||0);
  if(removedScanIds.indexOf(id)===-1) removedScanIds.push(id);
  if(removedScanIds.length>300) removedScanIds=removedScanIds.slice(-300);
  sv('expv5_removed_ids',removedScanIds);
  if(remocoesPend.indexOf(id)===-1) remocoesPend.push(id);
  if(remocoesPend.length>300) remocoesPend=remocoesPend.slice(-300);
  sv('expv5_remocoes_pend',remocoesPend);
}
// ═══ RETIRADA DE BIPE QUE NÃO VOLTA (13/12 — revisão do Codex de 13/12, item 2.2) ═══
// O caso: um celular tirava do lote o pacote cancelado, o servidor apagava o bipe — e outro celular, que
// estava sem rede com a cópia antiga, sincronizava e o bipe VOLTAVA (no servidor, e no lote dele ao reabrir).
// Identidade de UM bipe: a chave (etiqueta + dia + hora:minuto) mais o ts (ms) em que foi bipado — mesmo
// formato no servidor (server.js › scanIdOf). Bipar o mesmo pacote de novo é OUTRO bipe (outro ts).
function scanIdOf(s){return scanKeyOf(s)+'|'+(Number(s&&s.ts)||0);}
// O pacote tem um bipe de HOJE, ainda sem lote, DESTE usuário? É o critério da coleta restaurada (08 ›
// restaurarSessaoColeta): é por esses bipes que o pacote está no lote em andamento deste aparelho.
function temBipeAbertoHoje(etiqueta){
  var hoje=todayStr();
  for(var i=0;i<scans.length;i++){
    var s=scans[i];
    if(s&&s.tipo!=='lote'&&!s.loteId&&s.etiqueta===etiqueta&&s.date===hoje&&(!s.user||s.user===currentUser)) return true;
  }
  return false;
}
// A retirada feita por uma PESSOA (cancelar a bipagem; tirar o cancelado do lote): além da remoção de sempre
// (registrarRemocaoScan), a identidade do bipe vai pro servidor GUARDAR — a cópia velha dele em outro aparelho
// não o traz de volta. Fica nesta lista até o RECIBO dela chegar (abaixo — aplicarReciboRetiradas).
// As limpezas AUTOMÁTICAS (coleta parada 25 min, trocar ou fechar o card) NÃO passam por aqui, de propósito:
// um aparelho atrasado que expira a coleta não pode apagar de vez o que outro está bipando agora.
var retiradasScan = ld('expv5_retiradas',[]);
if(!retiradasScan||!retiradasScan.length) retiradasScan=[];
function registrarRetiradaScan(s){
  if(!s||s.tipo==='lote'||s.loteId) return;   // lote fechado é registro: nunca é retirado por aqui
  var id=scanIdOf(s);
  if(retiradasScan.indexOf(id)===-1) retiradasScan.push(id);
  if(retiradasScan.length>300) retiradasScan=retiradasScan.slice(-300);
  sv('expv5_retiradas',retiradasScan);
  if(typeof mostrarRetiradas==='function') mostrarRetiradas();   // (A197) a tela diz que a retirada está "em envio"
}
// ═══ O RECIBO DA RETIRADA (19/12/2026 — auditoria do Codex A197: "Cancelar uma bipagem deixa uma janela de até um ciclo de
// sincronização") ═══
// A retirada sai do aparelho NA HORA do toque (12-sync-init.js › publicarRetiradas) e a intenção fica em `retiradasScan` até
// o RECIBO dela chegar — antes ela esperava o envio de 30 s e saía da lista com qualquer 200. O servidor responde, pra cada
// uma (server.js › /sync/scans, `retiradas_recibo`):
//   · 'retirada' — guardada lá: sai da lista ("retirada confirmada");
//   · 'fechado'  — ESSE bipe já tinha sido fechado num lote em outro aparelho antes de a retirada chegar: nada foi tirado.
//                  Sai da lista (mandar de novo não muda a resposta), a remoção dele DAQUI é desfeita (removedScanIds e
//                  remocoesPend: o registro, com o lote, volta pelo download — lote fechado é registro) e o aviso fica
//                  guardado (`retiradasFechadas`, sobrevive a recarregar) até a pessoa tocar em "Entendi";
//   · 'invalida' — nunca vai valer: sai da lista.
// O recibo de uma retirada que não está mais na lista (outro envio já tratou) não faz nada; o estado que esta tela não
// conhece deixa a intenção onde está. → { confirmadas: quantas, fechadas: [os avisos novos] }
var retiradasFechadas = ld('expv5_retiradas_fechadas',[]);
retiradasFechadas = Array.isArray(retiradasFechadas) ? retiradasFechadas.filter(function(a){ return a&&typeof a==='object'; }) : [];
// a etiqueta de uma identidade de bipe 'S_<etiqueta>_<AAAA-MM-DD>_<HH:MM>|<ts>' (a etiqueta pode ter "_")
function etiquetaDoIdDeBipe(id){
  var t=String(id), k=t.slice(2,t.lastIndexOf('|')), p=k.split('_');
  return p.length>=3 ? p.slice(0,-2).join('_') : k;
}
function aplicarReciboRetiradas(lista){
  var res={confirmadas:0,fechadas:[]};
  if(!Array.isArray(lista)||!lista.length) return res;
  var mudou=false, desfez=false;
  for(var i=0;i<lista.length;i++){
    var x=lista[i];
    if(!x||typeof x.id!=='string') continue;
    var ix=retiradasScan.indexOf(x.id);
    if(ix===-1) continue;
    if(x.estado==='retirada'){ retiradasScan.splice(ix,1); mudou=true; res.confirmadas++; }
    else if(x.estado==='invalida'){ retiradasScan.splice(ix,1); mudou=true; }
    else if(x.estado==='fechado'){
      retiradasScan.splice(ix,1); mudou=true;
      var a=removedScanIds.indexOf(x.id); if(a!==-1){ removedScanIds.splice(a,1); desfez=true; }
      var b=remocoesPend.indexOf(x.id); if(b!==-1){ remocoesPend.splice(b,1); desfez=true; }
      var et=etiquetaDoIdDeBipe(x.id), num=et;
      for(var j=0;j<packages.length;j++){ if(packages[j]&&packages[j].etiqueta===et){ num=packages[j].numero||et; break; } }
      var aviso={id:x.id,etiqueta:et,numero:String(num),lote:String(x.lote||''),em:Date.now()};
      retiradasFechadas.push(aviso); res.fechadas.push(aviso);
    }
  }
  if(retiradasFechadas.length>50) retiradasFechadas=retiradasFechadas.slice(-50);
  if(mudou) sv('expv5_retiradas',retiradasScan);
  if(desfez){ sv('expv5_removed_ids',removedScanIds); sv('expv5_remocoes_pend',remocoesPend); }
  if(res.fechadas.length) sv('expv5_retiradas_fechadas',retiradasFechadas);
  return res;
}
// O que foi RETIRADO em outro aparelho (as retiradas que o servidor manda em /sync/data), em DOIS passos, por causa
// da ordem do loadFromServer (Codex #40):
//   1º — tirarBipesRetirados, ANTES de juntar os bipes que vieram do servidor: a cópia daqui do bipe retirado sai.
//        Se ficasse, o merge de lá (por chave, que só vai até o minuto) jogava fora o bipe NOVO do mesmo pacote no
//        mesmo minuto — e a versão dele já fechada em lote — porque "já tinha" a chave; e a retirada, aplicada depois,
//        deixava o aparelho sem bipe nenhum e o pacote fora do lote em andamento. → os bipes que saíram
//   2º — acertarLoteDepoisDaRetirada, DEPOIS de juntar: o pacote cujo bipe saiu e que não ficou com outro bipe de
//        hoje, sem lote, deste usuário (o que acabou de chegar do servidor conta) sai do lote em andamento daqui,
//        com o aviso. → quantos pacotes saíram do lote
var retiradosVistos={};   // (Codex #94) as retiradas que o servidor contou (voltam a cada download): a busca diz "o bipe foi desfeito", e não "ninguém bipou"
function tirarBipesRetirados(ids){
  var fora=[];
  if(!ids||!ids.length) return fora;
  var mapa={}, i;
  for(i=0;i<ids.length;i++){ mapa[String(ids[i])]=1; retiradosVistos[String(ids[i])]=1; }
  for(i=scans.length-1;i>=0;i--){
    var s=scans[i];
    if(!s||s.tipo==='lote'||s.loteId||!mapa[scanIdOf(s)]) continue;   // lote fechado é registro: fica
    scans.splice(i,1); fora.push(s);
  }
  if(fora.length){
    svScans();
    console.log('↩ '+fora.length+' bipe(s) retirado(s) em outro aparelho saíram daqui também');
  }
  return fora;
}
function acertarLoteDepoisDaRetirada(fora,semAviso){   // (semAviso: quem chamou dá o aviso dele — 09 › conferirLoteNoServidor)
  var doLote=0, hoje=todayStr();
  for(var i=0;i<(fora?fora.length:0);i++){
    var s=fora[i];
    // o bipe de outro dia não mexe no lote de hoje; o pacote bipado DE NOVO por este usuário continua no lote
    if(s.date!==hoje||temBipeAbertoHoje(s.etiqueta)) continue;
    var ix=colSession.indexOf(s.etiqueta);
    if(ix!==-1){ colSession.splice(ix,1); doLote++; }
    var ip=problemaPkgs.indexOf(s.etiqueta); if(ip!==-1) problemaPkgs.splice(ip,1);
  }
  if(!doLote) return 0;
  if(typeof salvarSessaoColeta==='function') salvarSessaoColeta();
  var ca=document.getElementById('confirmArea');
  if(ca&&colSession.length===0) ca.classList.remove('show');
  if(!semAviso&&typeof toast==='function') toast('↩ '+doLote+' pacote(s) retirado(s) do lote em outro aparelho','warn');
  if(activeMkt&&typeof renderPkgList==='function') renderPkgList();
  return doLote;
}

// ═══ HELPERS ═══
// 26/12/2026 (o dono: "é como se tivesse lerdo travando … demora uns 2seg até virar mãozinha"): `toLocaleDateString` com fuso monta um
// formatador novo A CADA chamada, e quem filtra os pedidos de hoje a chamava uma vez POR PEDIDO. Com o histórico inteiro na memória
// (12.500 pedidos) cada redesenho prendia a tela 0,7 s (2 s num aparelho 3x mais lento) — e a busca do Bling redesenha a cada pedido lido. O formatador agora é um
// só (o texto que sai é o mesmo: AAAA-MM-DD em São Paulo) e a lista de hoje pergunta a data uma vez.
var FORMATO_DIA_SP=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'});
function todayStr(){return FORMATO_DIA_SP.format(new Date());}
function nowTS(){return new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});}
function todayPkgs(){var hoje=todayStr();return packages.filter(function(p){return p.date===hoje;});}
function lojaToMkt(id){return LOJA_MAP[String(id)]||null;}
function svcToMkt(s){
  if(!s) return 'melhorenvio';
  var n=s.toLowerCase();
  var keys=Object.keys(MKT);
  for(var i=0;i<keys.length;i++){
    var id=keys[i];
    if(id==='outro'||id==='melhorenvio'||id==='flex') continue;
    var m=MKT[id];
    if(m.svcMatch&&m.svcMatch.some(function(k){return n.indexOf(k)!==-1;})) return id;
  }
  return 'melhorenvio';
}

// ═══ SOM ═══
function beepSuccess(){
  try{
    var ctx=new(window.AudioContext||window.webkitAudioContext)();
    var o=ctx.createOscillator(),g=ctx.createGain();
    o.connect(g);g.connect(ctx.destination);
    o.type='sine';
    o.frequency.setValueAtTime(880,ctx.currentTime);
    o.frequency.setValueAtTime(1320,ctx.currentTime+0.1);
    g.gain.setValueAtTime(0.3,ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001,ctx.currentTime+0.4);
    o.start(ctx.currentTime);o.stop(ctx.currentTime+0.4);
  }catch(e){}
}
function beepError(){
  try{
    var ctx=new(window.AudioContext||window.webkitAudioContext)();
    var o=ctx.createOscillator(),g=ctx.createGain();
    o.connect(g);g.connect(ctx.destination);
    o.type='sawtooth';
    o.frequency.setValueAtTime(200,ctx.currentTime);
    g.gain.setValueAtTime(0.3,ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001,ctx.currentTime+0.4);
    o.start(ctx.currentTime);o.stop(ctx.currentTime+0.4);
  }catch(e){}
}
