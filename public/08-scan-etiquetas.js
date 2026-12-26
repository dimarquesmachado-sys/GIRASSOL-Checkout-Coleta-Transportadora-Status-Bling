// ═══ SCAN ═══
var scanRecuperando=false;        // true enquanto a recuperação de rastreio roda
// Cooldown POR CÓDIGO. Antes era um marcador único: alternar duas etiquetas
// (A, B, A) zerava a marca e permitia recuperações ilimitadas contra o Bling.
var scanRecupPor={};              // codigo -> timestamp da última recuperação
var scanPendentes=[];             // códigos lidos durante o enriquecimento, a repetir
var SCAN_RECUP_TTL=3*60*1000;     // 3 min
// ── Comparação numérica SEGURA (correção 11/08) ────────────────────────────
// Antes usávamos parseInt() nos dois lados. Isso truncava código alfanumérico:
// parseInt('2607096UKDGTQ0') = 2607096 — e QUALQUER outro pedido Shopee do mesmo
// dia com o mesmo prefixo casava, marcando/despachando o PEDIDO ERRADO.
// Agora só compara quando os DOIS lados são exclusivamente dígitos, e compara
// como texto (sem parseInt) para não perder precisão em números de 16+ dígitos.
function soDigitos(s){ return /^[0-9]+$/.test(String(s)); }
function mesmoNumero(a,b){
  a=String(a); b=String(b);
  if(!soDigitos(a)||!soDigitos(b)) return false;
  return a.replace(/^0+/,'')===b.replace(/^0+/,'');
}

// ═══ PEDIDO CANCELADO NO BLING (28/11) ═══
// O servidor manda, a cada sincronização, os pedidos da expedição que estão
// CANCELADOS no Bling (olha o PEDIDO, não a nota: pedido ativo com nota reemitida
// passa normal). Aqui: não deixa bipar, marca na lista e não deixa fechar o lote
// com um deles dentro. Guardado no aparelho pra valer mesmo se a rede cair.
var canceladosIds=ld('expv5_cancelados',{});      // blingId -> 1
var canceladosInfo=ld('expv5_cancelados_info',[]); // códigos dos que já saíram da lista
if(!canceladosIds||typeof canceladosIds!=='object') canceladosIds={};
if(!canceladosInfo||!canceladosInfo.length) canceladosInfo=[];
var canceladosAvisados={};                         // já gritou por este pedido no lote
function pedidoCancelado(p){ return !!(p&&p.blingId!=null&&canceladosIds[String(p.blingId)]); }
function numLimpo(n){ return String(n==null?'':n).replace(/[^0-9A-Za-z\-]/g,'').substring(0,30); }
// Pacotes BIPADOS no lote em andamento cujo pedido está cancelado.
// 15/12 (item E2 da conferência do Codex: A199) — e o pacote da coleta RESTAURADA (recomposta pelos bipes) que SAIU da lista do
// Bling: antes só os pacotes da lista eram conferidos, e o bipe do cancelado que saiu entrava na contagem e ganhava o lote. Agora
// ele é cruzado com os códigos dos cancelados que saíram (canceladosInfo); sem achar de quem é, também trava (foraDaLista,
// semIdentificacao): ninguém sabe o que é esse pacote — confira e tire do carro ("Tirei do carro" registra a retirada do bipe).
function canceladosNoLote(){
  var out=[], i, today=todayStr(), diaColeta=colSessionDate||today;   // (A211) o pacote da coleta de ontem, depois da meia-noite, segue na lista
  for(i=0;i<packages.length;i++){
    if(colSession.indexOf(packages[i].etiqueta)!==-1&&pedidoCancelado(packages[i])) out.push(packages[i]);
  }
  for(var j=0;j<colSession.length;j++){
    var et=colSession[j], naLista=false;
    for(i=0;i<packages.length;i++){ if(packages[i].etiqueta===et&&(packages[i].date===today||packages[i].date===diaColeta)){ naLista=true; break; } }
    if(naLista) continue;
    var c=String(et).toUpperCase().replace(/\s/g,''), info=null;
    for(i=0;i<canceladosInfo.length;i++){ if(codigoDoCancelado(canceladosInfo[i],c)){ info=canceladosInfo[i]; break; } }
    out.push({ etiqueta:et, numero:info&&info.numero!=null?info.numero:et, nf:info&&info.nf?info.nf:'', blingId:info&&info.blingId!=null?info.blingId:null, foraDaLista:true, semIdentificacao:!info });
  }
  return out;
}
function avisoCancelado(p){
  var t=document.getElementById('wrongTitle'); if(t) t.textContent='🚫 PEDIDO CANCELADO!';
  document.getElementById('wrongBody').innerHTML='O pedido <b>'+esc(numLimpo(p.numero))+'</b> está <b>CANCELADO</b> no Bling.<br><span style="font-size:14px">NÃO ENTREGAR — separe o pacote.</span>';
  document.getElementById('wrongAlert').classList.add('show');
  showFb('🚫 CANCELADO: '+numLimpo(p.numero)+' — não entregar','err');
  toast('CANCELADO: '+numLimpo(p.numero)+' — NÃO ENTREGAR!','err');
  beepError();
}
// O código lido é de um pacote que JÁ SAIU da lista? Aqui a comparação é EXATA em
// todos os campos (nada de "contém"/"termina com" do casamento da lista do dia):
// um falso positivo travaria, como cancelado, o pacote de OUTRO pedido.
function codigoDoCancelado(info,c){
  if(!info||!c) return false;
  function igual(v){
    if(v==null||typeof v==='object') return false;
    var t=String(v).toUpperCase().replace(/\s/g,'');
    return t!==''&&(t===c||mesmoNumero(t,c));
  }
  if(igual(info.etiqueta)||igual(info.numero)||igual(info.blingId)) return true;
  if(igual(info.numeracao)||igual(info.numLoja)||igual(info.nf)||igual(info.nfChave)) return true;
  if(info.volumes&&info.volumes.length){ for(var iv=0;iv<info.volumes.length;iv++){ if(igual(info.volumes[iv])) return true; } }   /* 16/12 (A207) */
  if(info.codigosBip&&info.codigosBip.length){
    for(var i=0;i<info.codigosBip.length;i++){ if(igual(info.codigosBip[i])) return true; }
  }
  return false;
}
// Chamado pela sincronização com a resposta do servidor. Servidor antigo (sem o
// campo) não mexe em nada.
function aplicarCancelados(d){
  if(!d||!Array.isArray(d.cancelados)) return;
  var novo={}, mudou=false, i;
  for(i=0;i<d.cancelados.length;i++) novo[String(d.cancelados[i])]=1;
  for(var k in novo){ if(!canceladosIds[k]){ mudou=true; break; } }
  if(!mudou){ for(var k2 in canceladosIds){ if(!novo[k2]){ mudou=true; break; } } }
  canceladosIds=novo;
  canceladosInfo=Array.isArray(d.canceladosInfo)?d.canceladosInfo:[];
  sv('expv5_cancelados',canceladosIds);
  sv('expv5_cancelados_info',canceladosInfo);
  // Cancelou DEPOIS de bipado: avisa uma vez (o fechamento do lote também trava).
  var noLote=canceladosNoLote();
  for(i=0;i<noLote.length;i++){
    var kb=noLote[i].blingId!=null?String(noLote[i].blingId):'et:'+noLote[i].etiqueta;
    if(!canceladosAvisados[kb]){ canceladosAvisados[kb]=1; avisoCancelado(noLote[i]); }
  }
  if(mudou&&activeMkt&&typeof renderPkgList==='function') renderPkgList();
}
// Tira do lote em andamento os pedidos cancelados (o pacote já saiu do carro).
// Mesma limpeza do "cancelar bipagem", sem a pergunta.
function tirarCanceladosDoLote(){
  var lista=canceladosNoLote(), today=todayStr();
  for(var i=0;i<lista.length;i++){
    var et=lista[i].etiqueta, ix=colSession.indexOf(et);
    if(ix!==-1) colSession.splice(ix,1);
    for(var j=scans.length-1;j>=0;j--){
      if(scans[j].etiqueta===et&&scans[j].date===today&&scans[j].tipo!=='lote'&&!scans[j].loteId){
        registrarRemocaoScan(scans[j]);
        registrarRetiradaScan(scans[j]);   // 13/12: retirada de gente — o servidor guarda e outro aparelho não traz de volta
        scans.splice(j,1);
      }
    }
    var ip=problemaPkgs.indexOf(et); if(ip!==-1) problemaPkgs.splice(ip,1);
  }
  svScans();
  salvarSessaoColeta();
  syncToServer();
  document.getElementById('wrongAlert').classList.remove('show');
  document.getElementById('desfazerBar').classList.remove('show');
  if(colSession.length===0) document.getElementById('confirmArea').classList.remove('show');
  toast(lista.length+' cancelado(s) fora do lote','warn');
  renderPkgList();
}

// ═══ VOLUMES (16/12/2026, auditoria do Codex A207) ═══
// A venda com dois volumes saía pro despacho com UM bipe (o rastreio guardado era só o do 1º volume). Agora:
//  · com o rastreio de cada volume (p.volumes cobre p.qtdVolumes) — cada um tem que ser bipado (o mesmo duas vezes não conta,
//    e o código que não é de volume — número do pedido, NF — pede a etiqueta de cada volume);
//  · sem dar pra distinguir os volumes — conferência assistida: a pessoa confirma que os N estão ali.
// Os volumes já lidos ficam guardados por pedido e dia (sobrevivem a recarregar a tela) até o pedido entrar na coleta.
var VOL_LIDOS_KEY='expv5_volumes_lidos';
function volumesLidos(){ var v=ld(VOL_LIDOS_KEY,{}); return (v&&typeof v==='object')?v:{}; }
/* PR #46 (Codex): o progresso dos volumes é DESTA coleta — fechar/abandonar a coleta (closeColeta, também no fim do lote e na
   limpeza automática) o descarta; recarregar a tela no meio não (closeColeta não roda) */
function limparVolumesLidos(){ sv(VOL_LIDOS_KEY,{}); }
// 21/12/2026 — UMA FOTO POR VOLUME (o dono: "Pra Expedição = é precisa pedir 2 fotos então pra o pedido com 2 volumes. 3 fotos ser
// forem 3 volumes, do mesmo pedido, e assim vai"). Antes cada volume já era bipado, mas só a foto do ÚLTIMO bipe ficava (a dos outros
// se perdia). Agora:
//  · no pedido de N volumes, cada bipe de volume tem que vir pela câmera, com a foto (o digitado não traz foto: não conta);
//  · a foto de cada volume (menos o último) sobe na hora, com chave própria, pela mesma fila durável das outras fotos; a chave fica
//    no progresso do pedido (sobrevive a recarregar a tela) e vai no bipe final (`fotosVolumes`); a do último volume é a foto do bipe;
//  · depois de cada volume a câmera pausa 3 s (a mesma pausa do sucesso), pra a mesma caixa não contar duas vezes;
//  · sem dar pra distinguir os volumes (a mesma etiqueta): N leituras, cada uma com a foto, e no fim a conferência de sempre.
// O produto que vem em mais de uma caixa (GH1T — docs do Mover-Pedidos, PRODUTO-VOLUMES.md) entra aqui pela quantidade de volumes do pedido.
var fotosVolumesConcluidos=null;   // as chaves das fotos dos volumes do pedido que ACABOU de fechar (handleScan põe no bipe)
function chaveFotoDoVolume(k,hoje,i){
  return ('scan_'+EMPRESA_FOTOS+'_vol_'+k+'_'+hoje+'_'+i+'_'+Date.now()).replace(/[^A-Za-z0-9_.-]/g,'-').replace(/\.{2,}/g,'.').slice(0,200);
}
function pausarEntreVolumes(){
  scanPaused=true;
  setTimeout(function(){ scanPaused=false; },3000);
}
function conferirVolumes(pkg,code,photo){
  var n=pkg.qtdVolumes, c=String(code||'').toUpperCase().replace(/\s/g,''), hoje=todayStr();
  fotosVolumesConcluidos=null;
  if(!photo){ showFb('📷 O pedido '+pkg.numero+' tem '+n+' volumes — bipe CADA volume pela câmera (precisa da foto de cada um)','warn'); beepError(); return false; }
  var cods=(pkg.volumes||[]).map(function(v){return String(v).toUpperCase().replace(/\s/g,'');});
  var distintos=cods.length>=n;
  var vol=null;
  if(distintos){
    for(var i=0;i<cods.length;i++){ if(cods[i]===c||mesmoNumero(cods[i],c)){ vol=cods[i]; break; } }
    if(!vol){ showFb('📦 O pedido '+pkg.numero+' tem '+n+' volumes — bipe a etiqueta de CADA volume','warn'); beepError(); return false; }
  }
  var mapa=volumesLidos(), k=String(pkg.blingId||pkg.etiqueta), reg=mapa[k];
  if(!reg||reg.date!==hoje||reg.mkt!==activeMkt) reg={date:hoje,mkt:activeMkt,lidos:[]};
  if(!Array.isArray(reg.fotos)) reg.fotos=[];
  /* (Codex #76) o progresso começado antes da foto por volume (ou com a foto faltando) não fecha o pedido sem as fotos: recomeça */
  if(reg.fotos.length!==reg.lidos.length){
    reg={date:hoje,mkt:activeMkt,lidos:[],fotos:[]};
    showFb('📷 O pedido '+pkg.numero+' tinha volume bipado sem foto — recomece: bipe CADA volume de novo pela câmera','warn');
  }
  if(!distintos) vol='#'+(reg.lidos.length+1);   /* (as etiquetas não dizem qual é qual: conta a leitura) */
  if(reg.lidos.indexOf(vol)!==-1){ showFb('⚠ Este volume do pedido '+pkg.numero+' já foi bipado ('+reg.lidos.length+' de '+n+') — bipe o outro','warn'); beepError(); return false; }
  if(reg.lidos.length+1<n){
    var chave=chaveFotoDoVolume(k,hoje,reg.lidos.length+1);
    guardarEEnviarFoto({ id:'scan:'+chave, tipo:'scan', key:chave, photo:photo, criado:Date.now() });
    reg.lidos.push(vol); reg.fotos.push(chave); mapa[k]=reg; sv(VOL_LIDOS_KEY,mapa);
    pausarEntreVolumes();
    showFb('📦 Volume '+reg.lidos.length+' de '+n+' do pedido '+pkg.numero+' 📷 — agora o OUTRO volume (falta '+(n-reg.lidos.length)+')','warn'); beepSuccess();
    return false;
  }
  if(!distintos&&!confirm('📦 O pedido '+pkg.numero+' tem '+n+' volumes e as etiquetas não dizem qual é qual.\n\nConfira: os '+n+' volumes deste pedido estão aqui (uma foto de cada)?')){
    showFb('Pedido '+pkg.numero+' NÃO entrou: confira os '+n+' volumes','warn'); beepError(); return false;
  }
  delete mapa[k]; sv(VOL_LIDOS_KEY,mapa);
  fotosVolumesConcluidos=reg.fotos.slice();
  return true;
}

function handleScan(rawCode,photo){
  if(!rawCode||!activeMkt) return;
  /* PR #46 (Codex): a leitura que fica esperando (detalhe/enriquecimento) é DESTA coleta — fechar a coleta (closeColeta) troca a
     geração, e a leitura guardada da coleta abandonada não é reaplicada na próxima */
  var _ger=geracaoColeta, _mkt=activeMkt;   // (A208) e do card em que foi lida
  var _repetir=function(){ if(_ger!==geracaoColeta||_mkt!==activeMkt) return; lastCode=''; handleScan(rawCode, photo); };
  // 16/12/2026 (auditoria do Codex A211): a coleta tem um dia só. Coleta aberta sem bipe acompanha o relógio; com bipe, depois
  // da meia-noite não entra bipe de outro dia — fecha esta coleta (com os bipes dela) e abre outra pra bipar.
  if(colSession.length===0) colSessionDate=todayStr();
  else if(colSessionDate&&colSessionDate!==todayStr()){
    showFb('⚠ Virou o dia: esta coleta é de '+colSessionDate.split('-').reverse().slice(0,2).join('/')+'. Finalize ou feche a coleta antes de bipar de novo','err');
    beepError(); return;
  }
  var code=rawCode.trim().replace(/\s/g,'');
  var isMagaluQR=false;

  // ── QR MAGALU: {"EXTERNAL_GROUPER_CODE":"1526...","TAG_CODE":"191372159-01",...}
  // Detecta por regex (mais robusto que indexOf com caracteres especiais)
  var magaluMatch=code.match(/EXTERNAL.GROUPER.CODE[^0-9]*(\d{10,20})/i)||rawCode.match(/EXTERNAL.GROUPER.CODE[^0-9]*(\d{10,20})/i);
  if(!magaluMatch) magaluMatch=code.match(/TAG.CODE[^0-9]*(\d{6,15})/i)||rawCode.match(/TAG.CODE[^0-9]*(\d{6,15})/i);
  
  if(magaluMatch){
    isMagaluQR=true;
    code=magaluMatch[1];
    toast('QR→'+code,'ok');
    console.log('🔵 QR MAGALU extraído:', code);
  }

  // ── Formato 1: JSON ML antigo {"id":"12345","t":"lm"}
  if(!isMagaluQR){
    try{
      var qr=JSON.parse(rawCode);
      if(qr.id) code=String(qr.id).trim().replace(/\s/g,'');
    }catch(e){}
  }

  // ── Formato 2: QR FLEX ML  `^id^Ç^46767751180^,^sender_id^...
  // Extrai o número depois de ^id^ (ignora caracteres especiais entre a chave e o valor)
  if(!code.match(/^[0-9]+$/)&&rawCode.indexOf('^id^')!==-1){
    var flexMatch=rawCode.match(/\^id\^[^0-9]*([0-9]+)/);
    if(flexMatch) code=flexMatch[1];
  }

  // ── Formato 3: QR FLEX ML alternativo com "id" sem acento
  if(!code.match(/^[0-9A-Z]+$/)&&rawCode.toLowerCase().indexOf('"id"')!==-1){
    var altMatch=rawCode.match(/"id"\s*:\s*"?([0-9]+)"?/i);
    if(altMatch) code=altMatch[1];
  }

  code=code.toUpperCase();
  console.log('🔍 Código lido:', code, '| packages:', packages.filter(function(p){return p.date===todayStr();}).map(function(p){return p.numero+'→'+p.numeracao;}).join(', '));
  if(code===lastCode&&Date.now()-lastCodeAt<2000) return;
  lastCode=code; lastCodeAt=Date.now();
  var today=todayStr();
  document.getElementById('wrongAlert').classList.remove('show');

  function match(p){
    var c=code.toUpperCase().replace(/\s/g,'');
    if(String(p.etiqueta).toUpperCase()===c) return true;
    if(String(p.numero)===c) return true;
    if(String(p.blingId)===c) return true;
    // Número do pedido como string com e sem zeros
    if(String(p.numero)===c||mesmoNumero(p.numero,c)) return true;
    /* 16/12/2026 (auditoria do Codex A205 — a regra nº 5 do AGENTS.md): o identificador INTEIRO, nunca um pedaço. Antes um
       sufixo, um trecho ou os 13 últimos dígitos da chave da DANFE confirmavam — com um único pendente carregado, "123456789"
       confirmava "ABC123456789", e uma chave com só os 13 finais iguais confirmava outra nota. Zeros à esquerda de um código
       só de dígitos seguem iguais (mesmoNumero). */
    /* 20/12 (A230): a referência que o Bling trocou (rastreio, volume, código de envio, NF, chave) fica no histórico do
       pacote e NÃO casa mais — a etiqueta/nota anterior não confirma o pedido, venha ela de onde vier */
    var hSup=(p.refsSuperadas&&p.refsSuperadas.length)?refsDe(p):null;
    if(hSup&&(refSuperadaEm(hSup,'rastreio',c)||refSuperadaEm(hSup,'nf',c)||refSuperadaEm(hSup,'chave',c))){
      return !!p.numLoja&&(String(p.numLoja).replace(/\s/g,'').toUpperCase()===c||mesmoNumero(String(p.numLoja).replace(/\s/g,'').toUpperCase(),c));
    }
    if(p.numeracao){
      var pnum=String(p.numeracao).toUpperCase().replace(/\s/g,'');
      if(pnum===c) return true;                                   // exato
      if(mesmoNumero(pnum,c)) return true;                        // zeros à esquerda
    }
    if(p.volumes&&p.volumes.length){                              // (A207) o rastreio de cada volume
      for(var vi=0;vi<p.volumes.length;vi++){ var vv=String(p.volumes[vi]).toUpperCase().replace(/\s/g,''); if(vv===c||mesmoNumero(vv,c)) return true; }
    }
    if(p.numLoja){
      var ploja=String(p.numLoja).replace(/\s/g,'').toUpperCase();
      if(ploja===c) return true;
      if(mesmoNumero(ploja,c)) return true;
    }
    // Chave DANFE completa (44 dígitos) — câmera TikTok lê o código de barras da NF
    if(p.nfChave&&p.nfChave===c) return true;
    // Número da NF (ex: "12345")
    if(p.nf&&String(p.nf).trim()===c) return true;
    // Números de envio capturados do Bling (shipment/pack) — reconhece o QR do ML
    // (ex: QR {"id":"47384104092"}) e o código de barras de envio da etiqueta.
    // Só correspondência exata (por número) — evita falso positivo entre pedidos.
    if(p.codigosBip&&p.codigosBip.length&&c.length>=8){
      for(var ci=0;ci<p.codigosBip.length;ci++){
        var cb=String(p.codigosBip[ci]);
        if(cb===c) return true;
        if(mesmoNumero(cb,c)) return true;
      }
    }
    return false;
  }
  // 13/08: o laço volta a PARAR no primeiro pedido que serve — varrer a lista
  // inteira a cada leitura (a câmera lê várias vezes por segundo) travou o app
  // no galpão. A proteção contra código ambíguo continua existindo, mas só é
  // paga QUANDO ALGO CASA (uma vez por bipe), não a cada quadro da câmera.
  var pkg=null, wrongPkg=null, already=null;
  for(var i=0;i<packages.length;i++){
    var p=packages[i];
    if(!match(p)||p.date!==today) continue;
    if(p.status==='coletado'){already=p;break;}
    // Quando mkt normal, exclui urgentes (FLEX só é bipado pelo card FLEX)
    var mktMatch=activeMkt==='flex'?p.urgente:(p.mkt===activeMkt&&!p.urgente);
    if(mktMatch){if(p.status==='pendente'){pkg=p;break;}}
    else if(activeMkt!=='flex'&&p.mkt!==activeMkt&&p.status==='pendente'){wrongPkg=p;}
  }
  // AMBIGUIDADE — só entra aqui se ALGO casou (1x por bipe, não por quadro).
  // Se o mesmo código serve a dois pedidos diferentes do dia, a ordem da lista
  // decidiria qual sai despachado: bloqueia e manda conferir a etiqueta.
  var escolhido = pkg || already || wrongPkg;
  if(escolhido){
    var vistos={}, distintos=0, nums=[];
    for(var j=0;j<packages.length;j++){
      var q=packages[j];
      if(q.date!==today||!match(q)) continue;
      var kq=String(q.blingId||q.etiqueta);
      if(!vistos[kq]){ vistos[kq]=true; distintos++; if(nums.length<4) nums.push(q.numero); }
      if(distintos>1) break;   // já basta pra saber que é ambíguo
    }
    if(distintos>1){
      console.warn('⛔ Código ambíguo "'+code+'" casou com mais de um pedido: '+nums.join(', '));
      showFb('⛔ Código ambíguo — casou com '+distintos+' pedidos ('+nums.join(', ')+'). Confira a etiqueta.','err');
      beepError(); return;
    }
  }

  // PEDIDO CANCELADO NO BLING (28/11): não entra no lote. Vale pro pacote que ainda
  // está na lista e pro que já saiu dela (o Bling tira o cancelado de Verificado,
  // mas o pacote continua na bancada) — este só quando o código não é de mais ninguém.
  var cancP=null;
  if(pkg&&pedidoCancelado(pkg)) cancP=pkg;
  else if(!pkg&&wrongPkg&&pedidoCancelado(wrongPkg)) cancP=wrongPkg;
  else if(!pkg&&!already&&!wrongPkg){
    for(var ci2=0;ci2<canceladosInfo.length;ci2++){
      if(codigoDoCancelado(canceladosInfo[ci2],code)){ cancP=canceladosInfo[ci2]; break; }
    }
  }
  if(cancP){ avisoCancelado(cancP); return; }

  // inSession: verifica pela etiqueta canônica
  var inSession=false;
  if(pkg&&colSession.indexOf(pkg.etiqueta)!==-1) inSession=true;
  if(!pkg&&already&&colSession.indexOf(already.etiqueta)!==-1) inSession=true;

  if(inSession||already){
    showFb('⚠ Já bipado: '+((pkg||already)||{numero:code}).numero,'warn');
    beepError(); return;
  }
  if(wrongPkg){
    var wInfo=MKT[wrongPkg.mkt]||{icon:'?',n:wrongPkg.mkt};
    var _wt=document.getElementById('wrongTitle'); if(_wt) _wt.textContent='🚫 MARKETPLACE ERRADO!';
    document.getElementById('wrongBody').innerHTML='Este pacote é de <b>'+wInfo.icon+' '+esc(wInfo.n)+'</b><br><span style="font-size:14px">'+esc(wrongPkg.numero)+'</span>';
    document.getElementById('wrongAlert').classList.add('show');
    toast('ERRADO: '+wrongPkg.numero+' é '+wInfo.n+'!','err');
    beepError(); return;
  }
  if(!pkg){
    // ═══ FALLBACK MAGALU VAPT/FLEX ═══
    // Só mostra picker se for QR Magalu detectado (VAPT/FLEX usa QR, não código de barras)
    if(isMagaluQR){
      var magaluPend=packages.filter(function(p){
        return p.mkt==='magalu'&&p.status==='pendente'&&!p.numeracao&&colSession.indexOf(p.etiqueta)===-1&&!pedidoCancelado(p);
      });
      if(magaluPend.length>0){
        showMagaluPicker(magaluPend,code,photo);
        return;
      }
    }
    // ═══ AUTO-RECUPERAÇÃO DO RASTREIO (09/09) ═══
    // O rastreio de cada pedido vem de uma consulta ao Bling feita pedido a pedido
    // (detectFlexML). Se essa consulta falhar — como no dia em que o Bling recusou
    // chamadas por limite — o pedido fica SEM o código e a etiqueta não casa,
    // mesmo com o pacote presente na lista. Antes disso só sobrava o operador
    // digitar. Agora: completa os rastreios que faltam e tenta o mesmo código de novo.
    // Enquanto a recuperação roda, a câmera segue lendo a mesma etiqueta: não
    // alarmar o operador com "não encontrado" antes da busca terminar.
    if(scanRecuperando){ showFb('Buscando rastreio... aguarde','warn'); return; }
    // Falta o detalhe do pedido quando não há rastreio OU não há os códigos de
    // envio (o QR do ML casa por codigosBip, não por numeracao).
    // `codigosBip` (shipment/pack do QR) só é usado pelo Mercado Livre — exigir
    // esse campo dos outros marketplaces colocaria quase todos os pedidos do dia
    // na fila a cada leitura inválida, travando a bipagem por minutos.
    // Usa a MESMA regra de rastreio válido do enriquecimento: um GUID, um JSON ou
    // "[object Object]" preservado pelo merge contava como preenchido, e o pedido
    // nunca era recuperado — a etiqueta ficava sem casar para sempre.
    var temTrack = (typeof rastreioValido==='function')
      ? function(p){ return rastreioValido(p.numeracao); }
      : function(p){ return !!p.numeracao; };
    var semDetalhe = packages.filter(function(p){
      if(p.date!==today || p.status!=='pendente') return false;
      if(!temTrack(p)) return true;
      return p.mkt==='ml' && !(p.codigosBip && p.codigosBip.length);
    });
    // UMA recuperação por código — mas a marca EXPIRA em 3 min. Sem prazo, uma
    // recuperação que caísse numa pausa do Bling marcaria o código como "já
    // tentei" para sempre: mesmo com o Bling normalizado, aquela etiqueta nunca
    // mais buscaria o detalhe. Com o prazo, o laço continua impossível (uma
    // tentativa a cada 3 min) e a falha transitória se recupera sozinha.
    var jaTentou = (Date.now() - (scanRecupPor[code]||0)) < SCAN_RECUP_TTL;
    // E não abre uma segunda fila por cima do enriquecimento do pull — as duas
    // juntas dobrariam as chamadas e estourariam o limite do Bling.
    var pullEnriquecendo = (typeof enriquecendoDetalhe!=='undefined' && enriquecendoDetalhe);
    // O pull ainda está buscando os detalhes: a etiqueta pode casar daqui a
    // instantes. Não alarmar o operador — espera o fim da fila e repete a leitura.
    if(pullEnriquecendo && typeof aoFimEnriquecimento!=='undefined'){
      // Enfileira ESTA leitura (deduplicada por código) pra ser repetida quando o
      // enriquecimento acabar. Antes só a primeira era guardada: a segunda
      // etiqueta lida na janela sumia sem aviso e podia ficar fora da coleta.
      if(scanPendentes.indexOf(code)===-1){
        scanPendentes.push(code);
        aoFimEnriquecimento.push(function(){
          var ix=scanPendentes.indexOf(code); if(ix!==-1) scanPendentes.splice(ix,1);
          _repetir();                        // é a MESMA leitura, de propósito (e só na mesma coleta)
        });
      }
      showFb('Carregando dados... '+scanPendentes.length+' leitura(s) na fila','warn');
      return;
    }
    if(semDetalhe.length>0 && !jaTentou && !pullEnriquecendo && typeof detectFlexML==='function'){
      scanRecuperando = true;
      scanRecupPor[code] = Date.now();
      if(scanPendentes.indexOf(code)===-1) scanPendentes.push(code);   // (A208) a leitura em espera: se a coleta mudar, o aviso de bipar de novo
      // poda simples pra o mapa não crescer sem fim ao longo do dia
      var _ks=Object.keys(scanRecupPor);
      if(_ks.length>300){ _ks.slice(0,100).forEach(function(k){ delete scanRecupPor[k]; }); }
      showFb('Buscando rastreio de '+semDetalhe.length+' pedido(s)...','warn');
      console.log('🔁 Código não casou — completando detalhe de '+semDetalhe.length+' pedido(s) e tentando de novo');
      var _destrava = setTimeout(function(){ scanRecuperando=false; }, 90000);
      detectFlexML(semDetalhe, function(){
        clearTimeout(_destrava);
        scanRecuperando = false;
        var ixR=scanPendentes.indexOf(code); if(ixR!==-1) scanPendentes.splice(ixR,1);
        _repetir();                  // ignora o debounce: é a MESMA leitura, de propósito (e só na mesma coleta)
      });
      return;
    }
    showFb('Código não encontrado: '+code.substring(0,50),'warn');
    beepError(); return;
  }
  // PR #46 (Codex): o detalhe dos pedidos ainda está chegando e o DESTE ainda não veio — a quantidade de volumes pode não estar
  // na listagem: espera o fim do enriquecimento e repete a leitura (antes, "sem quantidade" valia como um volume só)
  if(!(pkg.qtdVolumes>1)&&typeof naFilaDetalhe!=='undefined'&&naFilaDetalhe[String(pkg.blingId)]&&typeof aoFimEnriquecimento!=='undefined'){
    if(scanPendentes.indexOf(code)===-1){
      scanPendentes.push(code);
      aoFimEnriquecimento.push(function(){
        var ix=scanPendentes.indexOf(code); if(ix!==-1) scanPendentes.splice(ix,1);
        _repetir();
      });
    }
    showFb('Carregando os dados do pedido '+pkg.numero+'... '+scanPendentes.length+' leitura(s) na fila','warn');
    return;
  }
  // 16/12/2026 (auditoria do Codex A207): venda com MAIS DE UM VOLUME só entra na coleta com todos eles conferidos
  if(pkg.qtdVolumes>1&&!conferirVolumes(pkg,code,photo)) return;
  var fotosVolumes=pkg.qtdVolumes>1&&fotosVolumesConcluidos&&fotosVolumesConcluidos.length?fotosVolumesConcluidos:null;   /* (21/12) as dos volumes antes do último */
  fotosVolumesConcluidos=null;
  // SUCESSO
  scanPaused=true;
  document.getElementById('camStatus').textContent='✓ Bipado! Aguarde...';
  document.getElementById('camStatus').style.background='rgba(46,204,138,.7)';
  setTimeout(function(){
    scanPaused=false;
    document.getElementById('camStatus').textContent='Aponte para o código de barras';
    document.getElementById('camStatus').style.background='rgba(0,0,0,.6)';
  },3000);
  var chave=pkg.etiqueta;
  // Remove scan anterior desta etiqueta hoje (evita duplicata ao re-bipar após desfazer).
  // Preserva scans com loteId (histórico de lote já finalizado — ex: devolução no mesmo dia)
  // e registra a remoção p/ o servidor não ressuscitar o scan antigo no merge.
  for(var _si=scans.length-1;_si>=0;_si--){
    if(scans[_si].etiqueta===chave&&scans[_si].date===today&&scans[_si].tipo!=='lote'&&!scans[_si].loteId){
      registrarRemocaoScan(scans[_si]);
      scans.splice(_si,1);
    }
  }
  if(colSession.indexOf(chave)===-1) colSession.push(chave);
  startColetaTimer(); // Inicia timer de 20 min no primeiro bip
  var novoBipe={etiqueta:chave,mkt:activeMkt,date:today,time:nowTS(),ts:Date.now(),user:currentUser,photo:photo,destinatario:pkg.destinatario,numero:pkg.numero};
  if(fotosVolumes){ novoBipe.fotosVolumes=fotosVolumes; novoBipe.qtdVolumes=pkg.qtdVolumes; }   /* (21/12) uma foto por volume: a do último é a `photo` */
  if(photo&&typeof chaveFotoDoBipe==='function') novoBipe.photoKey=chaveFotoDoBipe(novoBipe);   // (PR #50, Codex) a chave da foto vai já no 1º envio do bipe
  scans.unshift(novoBipe);
  svScans();
  salvarSessaoColeta(); // Salva sessão (colSession+mkt) p/ restaurar se o app recarregar
  syncToServer();
  // Upload da foto para o servidor (permite acesso de qualquer dispositivo)
  if(photo) uploadScanPhoto(scans[0], photo);   // (A221/A222) o registro DESTE bipe: a foto vai pela identidade dele, guardada até o envio
  if(photo){var fl=document.getElementById('photoFlash');fl.classList.add('flash');setTimeout(function(){fl.classList.remove('flash');},150);}
  beepSuccess();
  showFb('✓ '+pkg.numero+' · '+pkg.destinatario,'ok');
  toast('✓ '+pkg.numero,'ok');
  // Mostra barra de desfazer com o último scan
  var bar=document.getElementById('desfazerBar');
  bar.classList.add('show');
  document.getElementById('desfazerInfo').textContent='↩ Último: '+pkg.numero+' · '+pkg.destinatario.split(' ')[0];
  clearTimeout(bar._t);
  bar._t=setTimeout(function(){bar.classList.remove('show');},8000);
  renderPkgList();
}

function showFb(msg,type){
  var el=document.getElementById('coletaFb');
  clearTimeout(el._t);
  el.className='fb '+type+' show';
  el.textContent=msg;
  // Sucesso fica até próximo bip, erros somem após 3.5s
  if(type!=='ok'){
    el._t=setTimeout(function(){el.className='fb';},3500);
  }
}

// ═══ PICKER MAGALU ═══
// 20/12/2026 (auditoria do Codex A212 — "a escolha manual do Magalu pode deixar o pacote sem bipe e sem foto"): a escolha chamava o
// leitor de novo com o código e SEM a foto — feita em menos de 2 s, a trava contra leitura repetida (lastCode) engolia o bipe; feita
// depois, o bipe saía sem a foto da etiqueta. Agora a leitura fica guardada (o código, a foto, a coleta e o card em que foi lida) e
// a escolha a CONCLUI uma vez: confere de novo a coleta, o card e o pedido (pendente, Magalu, sem rastreio, fora da coleta, não
// cancelado), associa o rastreio e passa pela mesma leitura com a foto original. Cancelar descarta a leitura guardada.
var magaluEscolha=null;
function showMagaluPicker(pendentes,code,photo){
  scanPaused=true;
  magaluEscolha={ code:String(code), photo:photo||null, ger:geracaoColeta, mkt:activeMkt };
  var html='<div style="padding:20px;max-height:70vh;overflow-y:auto">'+
    '<div style="font-size:15px;font-weight:700;color:var(--am);margin-bottom:12px">🔵 Qual pedido Magalu?</div>'+
    '<div style="font-size:11px;color:var(--tm);margin-bottom:16px">Código lido: '+esc(code.substring(0,20))+'...</div>';
  pendentes.forEach(function(p){
    html+='<div onclick="selectMagaluPkg(\''+escJs(p.etiqueta)+'\',\''+escJs(code)+'\')" style="background:var(--s1);border:1px solid var(--b2);border-radius:8px;padding:12px;margin-bottom:8px;cursor:pointer">'+
      '<div style="font-weight:700;color:var(--th)">#'+esc(p.numero)+'</div>'+
      '<div style="font-size:11px;color:var(--tm)">'+esc(p.destinatario)+'</div>'+
      (p.numLoja?'<div style="font-size:10px;color:var(--bl);margin-top:4px">🛒 '+esc(p.numLoja)+'</div>':'')+
      '</div>';
  });
  html+='<button onclick="magaluEscolha=null;closeTopModal();scanPaused=false;" style="width:100%;padding:12px;background:var(--b2);color:var(--tm);border:none;border-radius:8px;margin-top:8px;cursor:pointer">Cancelar</button>';
  html+='</div>';
  openModal(html);
}
function selectMagaluPkg(etiqueta,code){
  closeTopModal();
  var lida=magaluEscolha; magaluEscolha=null;   // (A212) a leitura guardada é concluída UMA vez
  scanPaused=false;
  if(!lida||lida.code!==String(code)){ showFb('⚠ A leitura expirou — bipe a etiqueta de novo','warn'); beepError(); return; }
  if(lida.ger!==geracaoColeta||lida.mkt!==activeMkt){ showFb('⚠ A coleta mudou desde a leitura — bipe a etiqueta de novo','warn'); beepError(); return; }
  var pkg=null;
  for(var i=0;i<packages.length;i++){
    if(packages[i].etiqueta===etiqueta){pkg=packages[i];break;}
  }
  // (A212) o pedido escolhido tem que continuar elegível — o mesmo filtro que montou a lista
  if(!pkg||pkg.mkt!=='magalu'||pkg.status!=='pendente'||(pkg.numeracao&&!refIgual(pkg.numeracao,lida.code))||colSession.indexOf(pkg.etiqueta)!==-1||pedidoCancelado(pkg)){
    showFb('⚠ Este pedido não está mais disponível pra esta etiqueta — bipe de novo','warn'); beepError(); return;
  }
  pkg.numeracao=lida.code;
  if(pkg.refsSuperadas){ pkg.refsSuperadas=refSem(refsDe(pkg),'rastreio',lida.code); }   // (A230) a pessoa associou: volta a valer
  sv('expv5_pkgs',packages);
  toast('✓ Associado: #'+pkg.numero,'ok');
  lastCode='';   // (A212) a trava de 2 s é contra a MESMA leitura repetida pela câmera, não contra a conclusão dela
  handleScan(lida.code,lida.photo);
}

// ═══ VER FOTO DO SCAN ═══
// (16/12/2026, auditoria do Codex A222) `sid` (a identidade do bipe, scanIdOf): o histórico abre a foto DAQUELE bipe — antes
// achava o primeiro bipe da etiqueta, de qualquer dia
function verFotoScan(etiqueta,sid){
  var today=todayStr();
  var scanItem=null;
  if(sid) for(var j=0;j<scans.length;j++){ if(scans[j]&&scans[j].tipo!=='lote'&&scanIdOf(scans[j])===sid){ scanItem=scans[j]; break; } }
  if(!scanItem) for(var i=0;i<scans.length;i++){
    if(scans[i].etiqueta===etiqueta&&scans[i].tipo!=='lote'){
      scanItem=scans[i]; break;
    }
  }
  // Tenta buscar foto: 1) localStorage, 2) servidor
  var localPhoto=scanItem&&scanItem.photo?enderecoDaFoto(scanItem.photo):null;   // (25/12) o bipe antigo trazia o endereço público aqui
  var scanDate=scanItem?scanItem.date:today;
  if(!localPhoto){
    // Busca no servidor
    var key=scanItem?chaveFotoScan(scanItem):'scan_'+etiqueta+'_'+scanDate;   // (A222) a chave do bipe (a antiga, no bipe antigo)
    getPhotoFromServer(key, function(serverPhoto){
      if(serverPhoto){
        _showScanPhotoModal(serverPhoto, scanItem);
      } else {
        var msg=scanItem?'Bipado em '+formatDate(scanItem.date)+' às '+scanItem.time:'';
        openModal('<div class="modal-img-wrap" style="text-align:center;padding:24px 20px">'+
          '<div style="font-size:52px;margin-bottom:14px">📷</div>'+
          '<div style="color:var(--tx);font-size:15px;font-weight:700;margin-bottom:8px">Foto não disponível</div>'+
          '<div style="color:var(--tm);font-size:12px;line-height:1.8">'+
            (msg?'<div style="color:var(--tm);margin-bottom:8px">'+esc(msg)+'</div>':'')+
            'Fotos bipadas antes de 02/04/2026<br>não foram sincronizadas com o servidor.<br><br>'+
            '📱 Acesse pelo celular da expedição<br>para ver imagens antigas.'+
          '</div>'+
          '<button class="modal-close" onclick="closeTopModal()">✕</button>'+
          '</div>'+
          '<button class="modal-back" onclick="closeTopModal()">← Fechar</button>');
      }
    });
    return;
  }
  _showScanPhotoModal(localPhoto, scanItem);
}

function _showScanPhotoModal(photo, scanItem){
  var p=null;
  if(scanItem) for(var i=0;i<packages.length;i++){if(packages[i].etiqueta===scanItem.etiqueta){p=packages[i];break;}}
  var infoBar='<div class="modal-info">';
  // Ordem: NF | #Bling | #Marketplace | destinatário | data/hora
  if(p&&p.nf)   infoBar+='<div style="font-size:13px;font-weight:700;color:var(--gr)">NF '+esc(p.nf)+'</div>';
  infoBar+='<div style="font-size:12px;font-family:var(--mono);color:#fff;margin-top:2px">';
  infoBar+='Pedido '+esc(scanItem.numero);
  if(p&&p.numLoja) infoBar+=' · <span style="color:var(--bl)">🛒 '+esc(p.numLoja)+'</span>';
  infoBar+='</div>';
  infoBar+='<div style="font-size:11px;color:var(--tm);margin-top:2px">'+esc(scanItem.destinatario)+'</div>';
  infoBar+='<div style="font-size:10px;color:var(--th);margin-top:2px">📅 '+esc(formatDate(scanItem.date))+' às '+esc(scanItem.time)+'</div>';
  infoBar+='</div>';
  var fv=scanItem&&Array.isArray(scanItem.fotosVolumes)?scanItem.fotosVolumes:[];
  /* (Codex #76) o quadro é DESTE modal (id único): a resposta atrasada de um modal já fechado não cai no seguinte (o fechado sai do DOM) */
  var idFotosVol='fotosVolumesModal_'+Date.now()+'_'+Math.floor(Math.random()*1e6);
  if(fv.length) infoBar+='<div style="font-size:11px;color:#fff;margin-top:6px">📦 '+(fv.length+1)+' volumes — esta é a foto do volume '+(fv.length+1)+'; as outras:</div><div id="'+idFotosVol+'" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px"></div>';
  openModal('<div class="modal-img-wrap">'+
    '<img src="'+esc(photo)+'" alt="etiqueta">'+
    infoBar+
    '<button class="modal-close" onclick="closeTopModal()">✕</button>'+
    '</div>'+
    '<button class="modal-back" onclick="closeTopModal()">← Voltar</button>');
  /* (21/12) a foto de cada volume, pela chave dela (a que ainda está só no aparelho aparece quando subir) */
  fv.forEach(function(key,i){
    getPhotoFromServer(key,function(src){
      var box=document.getElementById(idFotosVol); if(!box) return;
      box.innerHTML+=src?'<a href="'+esc(src)+'" target="_blank" rel="noopener"><img src="'+esc(src)+'" alt="volume '+(i+1)+'" title="Volume '+(i+1)+'" style="width:72px;height:72px;object-fit:cover;border-radius:6px"></a>'
        :'<span style="font-size:11px;color:var(--tm)">volume '+(i+1)+': foto ainda subindo</span>';
    });
  });
}

// ═══ CANCELAR / DESFAZER SCAN ═══
function cancelarScan(etiqueta){
  var idx=colSession.indexOf(etiqueta);
  if(idx===-1) return;
  var p=null;
  for(var i=0;i<packages.length;i++){if(packages[i].etiqueta===etiqueta){p=packages[i];break;}}
  if(!confirm('Cancelar bipagem de '+(p?p.numero:etiqueta)+'?')) return;
  colSession.splice(idx,1);
  // Remove do array de scans também
  for(var j=0;j<scans.length;j++){
    if(scans[j].etiqueta===etiqueta&&scans[j].date===todayStr()&&scans[j].tipo!=='lote'){
      registrarRemocaoScan(scans[j]); // p/ o servidor remover no merge
      registrarRetiradaScan(scans[j]); // 13/12: retirada de gente — o servidor guarda e outro aparelho não traz de volta
      scans.splice(j,1); break;
    }
  }
  svScans();
  // 19/12 (auditoria do Codex A197): a retirada vai pro servidor NA HORA (12 › publicarRetiradas) — antes só ia no envio de
  // 30 s, e nesse meio outro aparelho ainda fechava o lote com o pacote (o servidor não sabia da retirada). A intenção já
  // está guardada no aparelho (registrarRetiradaScan, acima): se o envio não chegar, ela vai de novo até o recibo.
  if(typeof publicarRetiradas==='function') publicarRetiradas();
  document.getElementById('confirmArea').classList.remove('show');
  document.getElementById('desfazerBar').classList.remove('show');
  beepError();
  showFb('↩ Cancelado: '+(p?p.numero:etiqueta),'warn');
  renderPkgList();
}

function desfazerUltimo(){
  if(colSession.length===0) return;
  var etiqueta=colSession[colSession.length-1];
  cancelarScan(etiqueta);
}

// ═══ PERSISTÊNCIA DE SESSÃO DE COLETA ═══
// Salva a sessão atual (colSession + activeMkt) para sobreviver a recarregamentos
// acidentais do app (ex: funcionário esbarra no celular durante a bipagem).
function salvarSessaoColeta(){
  if(!activeMkt || colSession.length===0){ limparSessaoColeta(); return; }
  sv('expv5_sessao_coleta', {
    mkt: activeMkt,
    colSession: colSession,
    problemas: problemaPkgs.slice(),   // (15/12, auditoria do Codex A204) a retenção vai junto: recarregar não pode mandar o retido pro despacho
    date: colSessionDate||todayStr(),   // (A211) o dia da coleta
    ts: Date.now()
  });
}

function limparSessaoColeta(){
  sv('expv5_sessao_coleta', null);
  sv('expv5_coleta_deadline', null);
}

// Restaura a sessão se o app recarregou no meio de uma coleta.
// ROBUSTO: reconstrói a partir dos próprios bipes salvos (scans), que sempre
// sobrevivem ao reload. Um bipe de HOJE sem loteId = pacote bipado mas não finalizado.
// O prazo de 25 min é POR MARKETPLACE (cada card é uma sessão própria) — assim,
// restos órfãos de uma tentativa antiga (ex: erro ao finalizar de manhã) NÃO
// contaminam nem expiram a coleta atual de outro card.
function restaurarSessaoColeta(){
  var hoje = todayStr();
  // Bipes de hoje, não finalizados, do PRÓPRIO usuário logado
  var orfaos = scans.filter(function(s){
    return s && s.tipo!=='lote' && s.date===hoje && !s.loteId && s.etiqueta
      && (!s.user || s.user===currentUser);
  });
  if(orfaos.length===0) return false;

  // Agrupa por marketplace — cada card tem o próprio prazo de 25 min
  var porMkt={};
  orfaos.forEach(function(s){
    var m=s.mkt||'';
    if(!porMkt[m]) porMkt[m]=[];
    porMkt[m].push(s);
  });

  var agora=Date.now();
  var candidatoMkt=null, candidatoUltimo=0, candidatoDeadline=0;
  var descartados=0, mktsExpirados=[];

  Object.keys(porMkt).forEach(function(m){
    var lst=porMkt[m];
    var tsL=lst.map(function(s){return s.ts||0;}).filter(function(t){return t>0;});
    if(tsL.length===0) return; // bipes antigos sem timestamp: não restaura nem mexe
    // Prazo de INATIVIDADE: 25 min contados do ÚLTIMO bipe (não do primeiro).
    // Coleta longa ativa (bipando) nunca expira; só expira se ficou 25 min parada.
    var ult=Math.max.apply(null,tsL);
    var dl=ult+25*60*1000;
    if(agora>dl){
      // Ficou 25 min sem bipar → coleta abandonada → descarta SÓ os bipes deste card
      lst.forEach(function(s){
        registrarRemocaoScan(s); // p/ o servidor remover no merge
        var ix=scans.indexOf(s);
        if(ix!==-1){ scans.splice(ix,1); descartados++; }
      });
      mktsExpirados.push(m);
    } else {
      // Card ainda válido — candidato a restaurar (escolhe o de bipe mais recente)
      if(!candidatoMkt || ult>candidatoUltimo){
        candidatoMkt=m; candidatoUltimo=ult; candidatoDeadline=dl;
      }
    }
  });

  if(descartados>0){
    svScans();
    if(typeof syncToServer==='function') syncToServer();
    if(typeof toast==='function') toast('⏰ '+descartados+' bipe(s) de coleta(s) antiga(s) expirou(aram) (25 min)','warn');
    console.log('⏰ Expirados e descartados: '+descartados+' bipes de ['+mktsExpirados.join(', ')+']');
  }

  if(!candidatoMkt){ limparSessaoColeta(); return false; }

  // Restaura o card válido mais recente
  var etiquetas = porMkt[candidatoMkt]
    .filter(function(s){ return scans.indexOf(s)!==-1; })
    .map(function(s){ return s.etiqueta; });
  if(etiquetas.length===0){ limparSessaoColeta(); return false; }

  // (15/12, auditoria do Codex A204: "Reiniciar a tela perde o problema e manda o pacote retido para despacho") os pacotes
  // marcados com problema nesta coleta voltam junto — antes só os bipes voltavam, e o fechamento despachava o retido.
  var salva = ld('expv5_sessao_coleta', null);
  var problemasSalvos = (salva && salva.mkt===candidatoMkt && salva.date===hoje && Array.isArray(salva.problemas))
    ? salva.problemas.filter(function(et){ return typeof et==='string' && et; }) : [];   // (o retido pode ser pacote ainda não bipado: vale também)
  if(typeof selectMkt === 'function'){
    selectMkt(candidatoMkt);        // selectMkt zera colSession e roda limpeza de órfãos
    colSession = etiquetas.slice(); // restaura DEPOIS (senão a limpeza apaga)
    colSessionDate = hoje;          // (A211) os bipes restaurados são de hoje
    problemaPkgs = problemasSalvos.slice();   // (A204) idem — e ANTES de salvar a sessão, que grava os problemas
    salvarSessaoColeta();
    if(typeof startColetaTimer==='function') startColetaTimer(candidatoDeadline); // retoma com tempo restante
    if(typeof renderPkgList === 'function') renderPkgList();
    if(typeof renderProgress === 'function') renderProgress();
    // Reaplica após o pullFromBlingMkt do selectMkt terminar (recarrega pacotes)
    // 16/12/2026 (auditoria do Codex A209: "A restauração substitui a lista de bipes feita logo após reabrir"): antes o
    // temporizador TROCAVA a lista pela foto da restauração — o bipe feito nesse 1,5 s sumia da lista que fecha o lote (e
    // ficava no histórico). Agora ele só tira da lista ATUAL as restauradas que perderam o bipe, e só se a coleta ainda for a
    // mesma (fechou ou trocou de card nesse meio: não reabre nada).
    var _gerR=geracaoColeta;
    setTimeout(function(){
      if(_gerR!==geracaoColeta||activeMkt!==candidatoMkt) return;
      // (13/12) só as que AINDA têm o bipe: a retirada que chegou do servidor nesse meio não volta pro lote
      colSession = colSession.filter(function(et){ return etiquetas.indexOf(et)===-1 || temBipeAbertoHoje(et); });
      if(typeof renderPkgList === 'function') renderPkgList();
      if(typeof renderProgress === 'function') renderProgress();
    }, 1500);
  } else {
    colSession = etiquetas.slice();
    problemaPkgs = problemasSalvos.slice();
  }
  if(typeof toast === 'function') toast('↩ Coleta restaurada: '+etiquetas.length+' pacotes bipados'+(problemasSalvos.length?' ('+problemasSalvos.length+' com problema, retido'+(problemasSalvos.length>1?'s':'')+')':''),'ok');
  return true;
}
