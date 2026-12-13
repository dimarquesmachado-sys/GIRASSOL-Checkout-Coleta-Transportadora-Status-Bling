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
var removedScanKeys = ld('expv5_removed_keys',[]);
function registrarRemocaoScan(s){
  var k=scanKeyOf(s);
  if(!k) return;
  if(removedScanKeys.indexOf(k)===-1) removedScanKeys.push(k);
  if(removedScanKeys.length>300) removedScanKeys=removedScanKeys.slice(-300);
  sv('expv5_removed_keys',removedScanKeys);
}
// ═══ RETIRADA DE BIPE QUE NÃO VOLTA (13/12 — revisão do Codex de 13/12, item 2.2) ═══
// O caso: um celular tirava do lote o pacote cancelado, o servidor apagava o bipe — e outro celular, que
// estava sem rede com a cópia antiga, sincronizava e o bipe VOLTAVA (no servidor, e no lote dele ao reabrir).
// Identidade de UM bipe: a chave (etiqueta + dia + hora:minuto) mais o ts (ms) em que foi bipado — mesmo
// formato no servidor (server.js › scanIdOf). Bipar o mesmo pacote de novo é OUTRO bipe (outro ts).
function scanIdOf(s){return scanKeyOf(s)+'|'+(Number(s&&s.ts)||0);}
// O pacote tem um bipe de HOJE ainda sem lote (está no lote em andamento de alguém)?
function temBipeAbertoHoje(etiqueta){
  var hoje=todayStr();
  for(var i=0;i<scans.length;i++){
    var s=scans[i];
    if(s&&s.tipo!=='lote'&&!s.loteId&&s.etiqueta===etiqueta&&s.date===hoje) return true;
  }
  return false;
}
// A retirada feita por uma PESSOA (cancelar a bipagem; tirar o cancelado do lote): além da remoção de sempre
// (registrarRemocaoScan), a identidade do bipe vai pro servidor GUARDAR — a cópia velha dele em outro aparelho
// não o traz de volta. Fica nesta lista até o servidor confirmar que guardou (12-sync-init.js › syncToServer).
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
}
// O que foi RETIRADO em outro aparelho (as retiradas que o servidor manda em /sync/data): a cópia daqui sai
// também, e o pacote sai do lote em andamento deste aparelho. → quantos bipes saíram
function aplicarRetiradasDoServidor(ids){
  if(!ids||!ids.length) return 0;
  var mapa={}, i, n=0, doLote=0, hoje=todayStr();
  for(i=0;i<ids.length;i++) mapa[String(ids[i])]=1;
  for(i=scans.length-1;i>=0;i--){
    var s=scans[i];
    if(!s||s.tipo==='lote'||s.loteId||!mapa[scanIdOf(s)]) continue;   // lote fechado é registro: fica
    scans.splice(i,1); n++;
    // o pacote que foi bipado DE NOVO (outro bipe de hoje, sem lote) continua no lote
    if(s.date!==hoje||temBipeAbertoHoje(s.etiqueta)) continue;
    var ix=colSession.indexOf(s.etiqueta);
    if(ix!==-1){ colSession.splice(ix,1); doLote++; }
    var ip=problemaPkgs.indexOf(s.etiqueta); if(ip!==-1) problemaPkgs.splice(ip,1);
  }
  if(!n) return 0;
  svScans();
  console.log('↩ '+n+' bipe(s) retirado(s) em outro aparelho saíram daqui também');
  if(doLote){
    if(typeof salvarSessaoColeta==='function') salvarSessaoColeta();
    var ca=document.getElementById('confirmArea');
    if(ca&&colSession.length===0) ca.classList.remove('show');
    if(typeof toast==='function') toast('↩ '+doLote+' pacote(s) retirado(s) do lote em outro aparelho','warn');
    if(activeMkt&&typeof renderPkgList==='function') renderPkgList();
  }
  return n;
}

// ═══ HELPERS ═══
function todayStr(){return new Date().toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'});}
function nowTS(){return new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});}
function todayPkgs(){return packages.filter(function(p){return p.date===todayStr();});}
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
