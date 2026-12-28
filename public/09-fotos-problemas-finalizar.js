// ═══ FOTOS VEÍCULO ═══
var cameraStream = null;

function abrirCameraFoto(){
  var overlay = document.getElementById('cameraOverlay');
  var video = document.getElementById('cameraVideo');
  
  // Se já tem 3 fotos, não abre mais
  if(fotosVeiculo.length >= 3){
    toast('Já tem 3 fotos!','warn');
    return;
  }
  
  // Se overlay já está aberto, não reabre
  if(overlay.classList.contains('show')){
    return;
  }
  
  // Atualiza contador
  atualizarCameraUI();
  
  // Tenta abrir câmera nativa
  if(navigator.mediaDevices && navigator.mediaDevices.getUserMedia){
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    })
    .then(function(stream){
      cameraStream = stream;
      video.srcObject = stream;
      overlay.classList.add('show');
      // 20/12/2026 (auditoria do Codex A213 — "interromper as fotos do veículo bloqueia a próxima coleta"): a trava contra trocar
      // de card vale ENQUANTO a câmera está aberta — liga aqui e desliga ao fechar a câmera por qualquer caminho
      // (fecharCameraVeiculo: o ✕, a 3ª foto, o fim da coleta). Antes ligava na 1ª foto e só a 3ª desligava: fechar a câmera
      // antes, ou a coleta expirar, deixava a trava ligada e o próximo card não abria, sem aviso.
      _tirando_fotos = true;
    })
    .catch(function(err){
      console.error('Erro ao acessar câmera:', err);
      toast('Usando modo alternativo...','warn');
      abrirCameraFallback();
    });
  } else {
    abrirCameraFallback();
  }
}

function abrirCameraFallback(){
  var inp=document.createElement('input');
  inp.type='file'; inp.accept='image/*'; inp.capture='environment';
  inp.style.display='none';
  inp.onchange=function(){onFotoSelecionadaFallback(inp);};
  document.body.appendChild(inp);
  inp.click();
}

function onFotoSelecionadaFallback(input){
  var file=input.files[0];
  if(!file) return;
  var reader=new FileReader();
  reader.onload=function(e){
    fotosVeiculo.push(e.target.result);
    renderFotosVeiculo();
    atualizarBotaoFoto();
    toast('Foto '+fotosVeiculo.length+'/3 salva ✓','ok');
    if(fotosVeiculo.length<3){
      setTimeout(function(){abrirCameraFallback();}, 400);
    }
  };
  reader.readAsDataURL(file);
  input.value='';
  setTimeout(function(){if(input.parentNode) input.parentNode.removeChild(input);}, 100);
}

function capturarFotoVeiculo(){
  var video = document.getElementById('cameraVideo');
  var canvas = document.getElementById('cameraCanvas');
  canvas.width = video.videoWidth || 640;
  canvas.height = video.videoHeight || 480;
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  var dataUrl = canvas.toDataURL('image/jpeg', 0.8);
  
  fotosVeiculo.push(dataUrl);
  var total = fotosVeiculo.length;
  
  // Atualiza contador no overlay
  var counter = document.getElementById('cameraCounter');
  counter.textContent = total >= 3 ? '✅ 3 fotos!' : '📸 Foto '+(total+1)+' de 3';
  
  // Atualiza thumbs no overlay
  document.getElementById('cameraThumbs').innerHTML = fotosVeiculo.map(function(f){
    return '<img src="'+esc(f)+'" style="width:50px;height:50px;margin:4px;border:2px solid lime;border-radius:6px">';
  }).join('');
  
  // Atualiza área de confirmação
  renderFotosVeiculo();
  atualizarBotaoFoto();
  
  toast('Foto '+total+'/3 ✓','ok');
  
  if(total >= 3){
    setTimeout(fecharCameraVeiculo, 600);   // (A213) a trava desliga ao fechar
  }
}

function atualizarCameraUI(){
  var counter = document.getElementById('cameraCounter');
  var thumbs = document.getElementById('cameraThumbs');
  var capture = document.getElementById('cameraCapture');
  
  if(fotosVeiculo.length >= 3){
    counter.textContent = '✅ 3 fotos tiradas!';
    counter.style.color = 'var(--gr)';
    capture.classList.add('done');
  } else {
    counter.textContent = '📸 Foto '+(fotosVeiculo.length+1)+' de 3';
    counter.style.color = 'var(--gr)';
    capture.classList.remove('done');
  }
  
  // Thumbnails
  var html = '';
  fotosVeiculo.forEach(function(f, i){
    html += '<img class="camera-thumb" src="'+esc(f)+'" alt="foto '+(i+1)+'">';
  });
  thumbs.innerHTML = html;
}

function fecharCameraVeiculo(){
  var overlay = document.getElementById('cameraOverlay');
  var video = document.getElementById('cameraVideo');
  _tirando_fotos = false;   // (A213) fechou a câmera, por qualquer caminho: a trava sai (as fotos tiradas ficam pra esta coleta)
  
  if(cameraStream){
    cameraStream.getTracks().forEach(function(track){ track.stop(); });
    cameraStream = null;
  }
  video.srcObject = null;
  overlay.classList.remove('show');
}

function atualizarBotaoFoto(){
  var btn = document.getElementById('btnFotoVeiculo');
  if(fotosVeiculo.length >= 3){
    btn.className = 'foto-btn done';
    btn.textContent = '✓ 3 fotos tiradas';
    document.getElementById('fotoAlert').style.display = 'none';
  } else {
    btn.className = 'foto-btn';
    btn.innerHTML = '📷 Tirar Foto '+(fotosVeiculo.length+1)+' de 3';
  }
}

function renderFotosVeiculo(){
  var container=document.getElementById('veiculoFotos');
  if(!container) return;
  container.innerHTML=fotosVeiculo.map(function(f,i){
    return '<div class="vthumb-wrap">'+
      '<img src="'+esc(f)+'" onclick="verFoto('+i+')" alt="foto '+(i+1)+'">'+
      '<button class="vthumb-del" onclick="delFoto('+i+')">✕</button>'+
      '</div>';
  }).join('');
}

function delFoto(i){
  fotosVeiculo.splice(i,1);
  renderFotosVeiculo();
  atualizarBotaoFoto();
}
function verFoto(i){
  var src=fotosVeiculo[i];
  if(!src) return;
  openModal('<div class="modal-img-wrap"><img src="'+esc(src)+'" alt="foto" style="max-width:100%;max-height:82vh;border-radius:8px;display:block"><button class="modal-close" onclick="closeTopModal()">✕</button></div><button class="modal-back" onclick="closeTopModal()">← Voltar</button>');
}

// ═══ PROBLEMAS ═══
function toggleProblemaSelect(){
  var el=document.getElementById('problemaSelect');
  el.style.display=el.style.display==='none'||el.style.display===''?'block':'none';
}
function renderProblemaSelect(){
  var pkgs=getPkgsAtivos().filter(function(p){return problemaPkgs.indexOf(p.etiqueta)===-1;});
  document.getElementById('problemaSelect').innerHTML=pkgs.length===0?
    '<div style="padding:12px;font-size:12px;color:var(--tm);text-align:center">Nenhum disponível</div>':
    pkgs.map(function(p){return '<div class="problema-select-item" data-et="'+esc(p.etiqueta)+'" onclick="addProblema(this.dataset.et)">'+esc(p.numero)+' · '+esc(p.destinatario)+'</div>';}).join('');
}
function addProblema(et){
  if(problemaPkgs.indexOf(et)===-1) problemaPkgs.push(et);
  if(typeof salvarSessaoColeta==='function') salvarSessaoColeta();   // (15/12, A204) a retenção é guardada na hora de marcar
  document.getElementById('problemaSelect').style.display='none';
  renderProblemaList(); renderProblemaSelect();
}
function delProblema(et){
  problemaPkgs=problemaPkgs.filter(function(e){return e!==et;});
  if(typeof salvarSessaoColeta==='function') salvarSessaoColeta();   // (A204) e a retirada da retenção também
  renderProblemaList(); renderProblemaSelect();
}
function renderProblemaList(){
  document.getElementById('problemaList').innerHTML=problemaPkgs.map(function(et){
    var p=null;
    for(var i=0;i<packages.length;i++){if(packages[i].etiqueta===et){p=packages[i];break;}}
    return '<div class="problema-item">'+
      '<div><b>🚫 '+esc((p?p.numero:et))+'</b>'+(p&&p.nf?' <span style="font-size:10px">NF '+esc(p.nf)+'</span>':'')+(p&&p.numLoja?' <span style="font-size:10px;color:var(--bl)">🛒'+esc(p.numLoja)+'</span>':'')+'<br><span style="font-size:10px;opacity:.7">'+esc((p?p.destinatario:''))+'</span></div>'+
      '<button onclick="delProblema(\''+escJs(et)+'\')">✕</button>'+
      '</div>';
  }).join('');
}

// ═══ ENCERRAR PARCIAL ═══
function showEncerrar(){
  var pend=getPkgsAtivos().filter(function(p){return p.status==='pendente'&&colSession.indexOf(p.etiqueta)===-1&&!pedidoCancelado(p);});
  document.getElementById('encerrarBtn').classList.remove('show');
  document.getElementById('motivoArea').classList.add('show');
  document.getElementById('motivoText').value='';
  document.getElementById('motivoAlert').style.display='none';
  document.getElementById('motivoPendList').innerHTML=
    '<div style="font-size:11px;color:var(--am);margin-bottom:8px;font-family:var(--mono)">'+pend.length+' pacote(s) que NÃO serão despachados:</div>'+
    pend.map(function(p){return '<div style="font-size:11px;font-family:var(--mono);color:var(--tm);padding:4px 0;border-bottom:1px solid var(--b1)">• '+esc(p.numero)+(p.nf?' · NF '+esc(p.nf):'')+(p.numLoja?' · 🛒'+esc(p.numLoja):'')+'<br><span style="color:var(--th);font-size:10px">'+esc(p.destinatario)+'</span></div>';}).join('');
  document.getElementById('motivoArea').scrollIntoView({behavior:'smooth',block:'start'});
}

function confirmarEncerrarParcial(){
  var motivo=document.getElementById('motivoText').value.trim();
  if(!motivo){
    document.getElementById('motivoAlert').style.display='block';
    document.getElementById('motivoText').focus();
    return;
  }
  // Guarda motivo e abre o painel de confirmação (fotos + obs)
  encerrandoParcial=true; // permite finalizar mesmo com pendentes
  document.getElementById('motivoArea').classList.remove('show');
  document.getElementById('encerrarBtn').classList.remove('show');
  // Coloca o motivo já preenchido no campo de obs do lote
  document.getElementById('confirmArea').classList.add('show');
  var pend=getPkgsAtivos().filter(function(p){return p.status==='pendente'&&colSession.indexOf(p.etiqueta)===-1&&!pedidoCancelado(p);});
  document.getElementById('confirmText').innerHTML=
    '<b style="color:var(--am)">⚠ Encerramento parcial</b><br>'+
    '<span style="color:var(--gr)">'+colSession.length+' bipados</span> · '+
    '<span style="color:var(--am)">'+pend.length+' pendentes (não despachados)</span><br>'+
    '<span style="color:var(--tm);font-size:12px">Tire as fotos do veículo e finalize.</span>';
  document.getElementById('fotoAlert').style.display='none';
  document.getElementById('obsLote').value='MOTIVO ENCERRAMENTO PARCIAL: '+motivo;
  renderFotosVeiculo();
  renderProblemaList();
  renderProblemaSelect();
  // Só reseta fotos se ainda não começou a tirar (15/12, A204: os problemas não — a retenção é da coleta, ver showConfirm)
  if(fotosVeiculo.length === 0){
    document.getElementById('btnFotoVeiculo').className='foto-btn';
    document.getElementById('btnFotoVeiculo').textContent='📷 Tirar foto (0/3)';
  }
  document.getElementById('confirmArea').scrollIntoView({behavior:'smooth',block:'start'});
}

function voltarDoEncerrar(){
  document.getElementById('motivoArea').classList.remove('show');
  document.getElementById('confirmArea').classList.remove('show');
  document.getElementById('encerrarBtn').classList.add('show');
  encerrandoParcial=false;
}

// ═══ FINALIZAR ═══
// 14/12 (revisão do Codex de 14/12, P1 "Um aparelho fecha o lote depois de outro ter retirado o pacote"): ANTES DE FECHAR,
// o servidor confere a identidade dos bipes deste lote (conferirLoteNoServidor). O caso: o aparelho A tirou o pacote do
// lote; o B, com a cópia velha (o download falhou), fechava — a tela contava a entrega e o pedido ia pra Despachado. Agora
// o pacote tirado em outro aparelho sai do lote daqui, com o aviso, e o lote NÃO fecha nesse toque: pra mandar o pacote, é
// bipar de novo (outro bipe). Sem resposta do servidor (sem rede), fecha como antes — e o servidor barra depois.
var _conferindoLote=false;
// as identidades dos bipes de HOJE, sem lote, dos pacotes desta sessão (o que este fechamento vai fechar)
function bipesDoLoteAberto(){
  var hoje=colSessionDate||todayStr(), ids=[];   // (A211) o dia da coleta, não o do relógio
  for(var i=0;i<scans.length;i++){
    var s=scans[i];
    if(s&&s.tipo!=='lote'&&!s.loteId&&s.date===hoje&&colSession.indexOf(s.etiqueta)!==-1) ids.push(scanIdOf(s));
  }
  return ids;
}
function conferirLoteNoServidor(){
  if(_conferindoLote) return;
  var ids=bipesDoLoteAberto();
  if(!ids.length){ finalizeColeta(true); return; }
  _conferindoLote=true;
  var feito=false;
  // (Codex #42) o lote como estava quando a conferência começou: se ele MUDAR durante a espera (cancelaram uma bipagem, voltaram
  // da confirmação, trocaram o card), a resposta não fecha o lote que ninguém confirmou — a pessoa confere e fecha de novo. O
  // que o servidor disse que foi retirado sai do lote daqui do mesmo jeito.
  var revisao=function(){ return String(activeMkt)+'#'+colSession.join('|')+'#'+problemaPkgs.join('|')+'#'+bipesDoLoteAberto().join('|')+'#'+(encerrandoParcial?1:0); };
  var naConferencia=revisao();
  function seguir(retirados,fechados){
    if(feito) return;
    feito=true; _conferindoLote=false;
    var mudouAntes=revisao()!==naConferencia;
    // 28/12/2026 (auditoria do Codex A196) o bipe que outro aparelho JÁ FECHOU num lote: é daquele lote — sai deste, com o aviso
    var jaLa=(fechados&&fechados.length)?adotarLoteDoServidor(fechados):null, numsLa=jaLa?jaLa.abertos:[];
    if(mudouAntes){
      if(retirados&&retirados.length) acertarLoteDepoisDaRetirada(tirarBipesRetirados(retirados),true);
      toast('⚠ O lote mudou durante a conferência — confira e feche de novo','err'); beepError();
      return;
    }
    if(numsLa.length){
      if(retirados&&retirados.length) acertarLoteDepoisDaRetirada(tirarBipesRetirados(retirados),true);
      toast('⚠ Lote NÃO fechado: '+jaFechadosEmOutro(numsLa)+' deste lote'+(retirados&&retirados.length?' (e '+retirados.length+' foi tirado em outro aparelho)':'')+' — confira e feche de novo','err');
      beepError();
      // a lista daqui ainda o mostra pendente (este aparelho não soube do outro lote): busca agora, pra ninguém bipar de novo
      if(typeof loadFromServer==='function') loadFromServer(function(){ if(activeMkt&&typeof renderPkgList==='function') renderPkgList(); });
      return;
    }
    if(retirados&&retirados.length){
      var fora=tirarBipesRetirados(retirados), nums=[];
      acertarLoteDepoisDaRetirada(fora,true);
      fora.forEach(function(sf){ var n=sf.numero||sf.etiqueta; for(var k=0;k<packages.length;k++){ if(packages[k].etiqueta===sf.etiqueta){ n=packages[k].numero||n; break; } } if(nums.indexOf(n)===-1) nums.push(n); });
      toast('⚠ Lote NÃO fechado: '+(nums.length?nums.join(', '):retirados.length+' pacote(s)')+' foi tirado deste lote em outro aparelho — confira e feche de novo (pra mandar, bipe de novo)','err');
      beepError();
      return;
    }
    finalizeColeta(true);
  }
  var prazo=setTimeout(function(){ seguir(null); },6000);   // o servidor não respondeu em 6 s: fecha (ele barra depois)
  apiFetch('/lote/validar',{method:'POST',body:JSON.stringify({bipes:ids})})
  .then(function(r){ return r&&r.ok ? r.json() : null; })
  .then(function(d){ clearTimeout(prazo); seguir(d&&Array.isArray(d.retirados)?d.retirados:null,d&&Array.isArray(d.fechados)?d.fechados:null); })
  .catch(function(){ clearTimeout(prazo); seguir(null); });
}
function finalizeColeta(conferido){
  if(!activeMkt||colSession.length===0) return;
  // 28/11 — TRAVA: lote com pedido CANCELADO no Bling não fecha. Fechar marcaria o
  // pacote como entregue e mandaria o pedido pra "Despachado" (tirando do cancelamento).
  // O estoquista tira o pacote do carro, toca no botão e fecha o lote com os demais.
  var cancLote=canceladosNoLote();
  if(cancLote.length>0){
    openModal('<div style="padding:20px">'+
      '<div style="font-size:17px;font-weight:800;color:var(--rd);margin-bottom:10px">🚫 '+cancLote.length+' pedido(s) CANCELADO(S) neste lote</div>'+
      '<div style="font-size:13px;color:var(--th);margin-bottom:12px">Foram cancelados no Bling. <b>NÃO ENTREGAR</b> — tire do carro:</div>'+
      cancLote.map(function(p){return '<div style="font-family:var(--mono);font-size:15px;font-weight:700;color:var(--rd);padding:6px 0;border-bottom:1px solid var(--b1)">• '+esc(numLimpo(p.numero))+(p.nf?' · NF '+numLimpo(p.nf):'')+(p.semIdentificacao?' <span style="font-size:11px;font-weight:600">(saiu da lista do Bling — confira)</span>':'')+'</div>';}).join('')+
      '<button onclick="closeTopModal();tirarCanceladosDoLote();" style="width:100%;padding:14px;background:var(--rd);color:#fff;border:none;border-radius:8px;margin-top:16px;font-weight:800;font-size:14px;cursor:pointer">Tirei do carro — tirar do lote</button>'+
      '<button onclick="closeTopModal();" style="width:100%;padding:12px;background:var(--b2);color:var(--tm);border:none;border-radius:8px;margin-top:8px;cursor:pointer">Voltar</button>'+
      '</div>');
    toast(cancLote.length+' pedido(s) CANCELADO(S) no lote!','err'); beepError(); return;
  }
  var pend=getPkgsAtivos().filter(function(p){
    return p.status==='pendente'&&colSession.indexOf(p.etiqueta)===-1&&problemaPkgs.indexOf(p.etiqueta)===-1&&!pedidoCancelado(p);
  });
  // Só bloqueia se NÃO for encerramento parcial (com motivo já informado)
  if(pend.length>0&&!encerrandoParcial){
    document.getElementById('missingArea').classList.add('show');
    document.getElementById('missingList').innerHTML=pend.map(function(p){return '<div class="missing-item">⚠ '+esc(p.numero)+(p.nf?' · NF '+esc(p.nf):'')+(p.numLoja?' · 🛒'+esc(p.numLoja):'')+'<br><span style="font-size:10px;color:#F09090">'+esc(p.destinatario)+'</span></div>';}).join('');
    document.getElementById('confirmArea').classList.remove('show');
    toast(pend.length+' pacote(s) faltando!','err'); beepError(); return;
  }
  if(fotosVeiculo.length<3){
    document.getElementById('fotoAlert').style.display='block';
    document.getElementById('fotoAlert').textContent='⚠ Faltam '+(3-fotosVeiculo.length)+' foto(s) do veículo.';
    document.getElementById('btnFotoVeiculo').scrollIntoView({behavior:'smooth',block:'center'});
    toast('Tire mais '+(3-fotosVeiculo.length)+' foto(s) do veículo!','err'); beepError(); return;
  }
  if(conferido!==true){ conferirLoteNoServidor(); return; }   // 14/12: o servidor confere os bipes antes (acima)
  // 16/12/2026 (auditoria do Codex A211: "Na virada de dia a tela registra entrega sem pedido para despachar"): o lote é do
  // DIA DA COLETA (não do relógio na hora de fechar), e cada entrega precisa ter o pacote pendente E o bipe aberto dela.
  // Antes, passar da meia-noite entre o bipe e o fechamento contava a entrega no lote sem mandar pedido nenhum pro despacho.
  // O pacote vale com o dia da coleta ou com o de hoje (a lista atualizada depois da meia-noite traz o pendente pra hoje).
  var loteDate = colSessionDate||todayStr(), hojeF=todayStr();
  var pacoteDe={}, semPar=[];
  colSession.forEach(function(chave){
    var pk=null, bp=null;
    for(var i=0;i<packages.length;i++){
      var pi=packages[i];
      if(pi.etiqueta===chave&&pi.status==='pendente'&&(pi.date===loteDate||pi.date===hojeF)&&(!pk||pi.date===loteDate)) pk=pi;
    }
    for(var j=0;j<scans.length;j++){
      var sj=scans[j];
      if(sj&&sj.tipo!=='lote'&&!sj.loteId&&sj.etiqueta===chave&&sj.date===loteDate){ bp=sj; break; }
    }
    if(problemaPkgs.indexOf(chave)!==-1){ if(pk) pacoteDe[chave]=pk; return; }   // o retido não precisa de bipe
    if(pk&&bp) pacoteDe[chave]=pk; else semPar.push((pk&&pk.numero)||(bp&&bp.numero)||chave);
  });
  problemaPkgs.forEach(function(chave){
    if(pacoteDe[chave]) return;
    for(var i=0;i<packages.length;i++){ var pi=packages[i]; if(pi.etiqueta===chave&&(pi.date===loteDate||pi.date===hojeF)&&(!pacoteDe[chave]||pi.date===loteDate)) pacoteDe[chave]=pi; }
  });
  if(semPar.length){
    toast('⚠ Lote NÃO fechado: '+semPar.join(', ')+' sem o pedido pendente ou sem o bipe desta coleta — feche a coleta e bipe de novo','err');
    beepError(); return;
  }
var now=nowTS();
var nowMs=Date.now(); // timestamp real (colT é só "HH:MM" p/ exibição — não serve p/ contas de tempo)
var obs=document.getElementById('obsLote').value.trim();
  colSession.forEach(function(chave){
    if(problemaPkgs.indexOf(chave)!==-1) return;
    var pk=pacoteDe[chave];   // (A211) o pacote conferido acima
    if(pk){ pk.status='coletado'; pk.colT=now; pk.colTs=nowMs; if(obs) pk.obs=obs; delete pk.protegidoDespacho; }
  });
  problemaPkgs.forEach(function(chave){
    var pk=pacoteDe[chave];
    if(pk){ pk.status='problema'; pk.colT=now; pk.colTs=nowMs; pk.obs=obs||'Problema na coleta'; }
  });
  sv('expv5_pkgs',packages);
  var loteId='lote_'+activeMkt+'_'+Date.now();
  var qtdEntregues=colSession.length-problemaPkgs.filter(function(e){return colSession.indexOf(e)!==-1;}).length;
  // Marca loteId em cada scan da sessão para associação correta no histórico
  // IMPORTANTE: NÃO filtra por mkt — quando lote é FLEX, scans podem ter mkt='ml','shopee', etc.
  // A combinação etiqueta+date+tipo já é única o suficiente.
  colSession.forEach(function(chave){
  for(var i=0;i<scans.length;i++){
    if(
      scans[i].etiqueta===chave &&
      scans[i].date===loteDate &&
      scans[i].tipo!=='lote' &&
      !scans[i].loteId
    ){
      scans[i].loteId = loteId;
    }
  }
});
scans.unshift({tipo:'lote',id:loteId,mkt:activeMkt,date:loteDate,time:now,qtd:qtdEntregues,problemas:problemaPkgs.length,obs:obs,fotosVeiculo:fotosVeiculo.slice(),retidos:problemaPkgs.map(function(c){ return String((pacoteDe[c]&&pacoteDe[c].numero)||c); }),vinculo:1});   // (A196) retidos: os que NÃO entraram no qtd — é por eles que o total se corrige sem descontar duas vezes · (A234) vinculo: os bipes vão pelo loteId (o histórico nunca deduz pelo horário)
  svScans();
  svScans(); // salva loteId nos scans antes de sync
  syncToServer();
  // Upload das fotos do veículo para o servidor
  uploadLotePhotos(loteId, fotosVeiculo);
  // Atualiza Bling com delay para evitar rate limit (1100ms entre cada)
  var toUpdate=colSession.filter(function(c){return problemaPkgs.indexOf(c)===-1;});
  var blingIds=[], bipesDoLote={};
  toUpdate.forEach(function(chave){
    var pk=pacoteDe[chave];   // (A211) toda entrega tem o pacote conferido — e vai pro despacho
    if(!pk) return;
    blingIds.push(pk.blingId);
    // 14/12: a identidade do bipe de cada pedido vai junto — o servidor confere de novo antes de enfileirar
    for(var j=0;j<scans.length;j++){ var sj=scans[j]; if(sj&&sj.tipo!=='lote'&&sj.etiqueta===chave&&sj.date===loteDate&&sj.loteId===loteId){ bipesDoLote[String(pk.blingId)]=scanIdOf(sj); break; } }
  });
  // Despacho pelo SERVIDOR (robusto: completa mesmo se o app fechar / iPhone descarregar).
  // Antes era setTimeout no cliente — se o funcionário saísse antes dos timers dispararem,
  // os pedidos ficavam presos em VERIFICADO. Fallback local automático se o servidor não responder.
  // (A220) GUARDA o despacho no aparelho ANTES de mandar: sem recibo do servidor ele é reenviado sozinho
  var guardou = blingIds.length>0 ? guardarDespachoPendente(loteId,blingIds,bipesDoLote,loteDate) : true;
  var mktInfo=MKT[activeMkt]||{n:activeMkt};
  // (A220) a entrega física (os pacotes no carro) — o envio ao servidor vem no aviso seguinte, separado
  var msgFinal='Entrega '+mktInfo.n+': '+qtdEntregues+' no carro'+(problemaPkgs.length>0?', '+problemaPkgs.length+' problema(s)':'')+' ✓'+(blingIds.length>0?' · enviando o despacho…':'');
  toast(msgFinal,'ok');
  if(!guardou) toast('⚠ Não consegui guardar o despacho neste aparelho — NÃO feche o app até aparecer "o servidor recebeu"','err');
  if(blingIds.length>0) despacharNoServidor(blingIds,false,loteId,bipesDoLote);   // 13/12: o despacho é DESTE lote (o servidor guarda — a operação invalidada não volta por outro caminho)
  beepSuccess();
  // Sincroniza imediatamente para outros dispositivos verem o histórico
  syncToServer();
  closeColeta(); renderMktGrid(); updateBadge();
}
// O lote em que o pacote foi coletado: o `loteId` do bipe dele no dia do pacote (o fechamento do lote grava o id nos
// bipes da sessão). null = este aparelho ainda não tem o bipe com o lote.
function loteDoBipeDeHoje(p){
  if(!p||!p.etiqueta) return null;
  var achou=null, tsMax=-1;   // (Codex #42) o bipe MAIS RECENTE com lote — o do histórico anterior não é a coleta de agora
  for(var i=0;i<scans.length;i++){
    var s=scans[i];
    if(s&&s.etiqueta===p.etiqueta&&s.date===p.date&&s.loteId&&(Number(s.ts)||0)>tsMax){ tsMax=Number(s.ts)||0; achou=String(s.loteId); }
  }
  return achou;
}
// Envia os IDs ao servidor, que faz os PATCHs em background (sobrevive ao app fechar).
// Se o servidor não responder (ex: deploy ainda sem a rota /despachar), cai no
// despacho local pelo cliente (comportamento antigo, melhor que não despachar).
// 13/12 (Codex #41) — `reconciliacao` (true só na chamada do 05-bling-api.js, o pedido "coletado" hoje que o Bling
// ainda mostra em Verificado): a marca vai pro servidor — e pro plano B também —, que NÃO traz de volta o despacho
// que ele invalidou (o pedido saiu de Verificado depois da coleta). O fechamento do lote manda sem a marca: é coleta nova —
// e manda o `lote` dele (também no plano B): o servidor sabe de que lote é cada despacho, e o que ele invalidou não volta
// pelo plano B que ainda estava tentando aqui. A reconciliação também diz o lote (o do bipe de hoje — loteDoBipeDeHoje):
// é por ele que o servidor separa o despacho antigo (barrado) da coleta nova do mesmo pedido (passa).
// 14/12 (revisão do Codex de 14/12) — `bipes` ({ <blingId>: identidade do bipe }, o fechamento do lote manda): o servidor
// confere de novo e devolve em `recusados` o pedido cujo bipe foi TIRADO do lote em outro aparelho (aplicarRecusaDoLote).
// ═══ O DESPACHO DO LOTE FICA GUARDADO ATÉ O SERVIDOR RECEBER (16/12/2026) ═══
// Auditoria do Codex A220: "O fechamento sem rede confirma a entrega antes de guardar o despacho". O fechamento sem rede
// continua valendo (decisão de sempre), mas antes o despacho só existia na memória: o aviso verde saía antes do recibo, o
// plano B eram temporizadores da página aberta, e com o celular fechado sem rede o pedido ficava em Verificado — no dia
// seguinte a lista do Bling o devolvia pra "pendente", pra uma coleta nova. Agora o fechamento GRAVA no aparelho o despacho
// (lote, pedidos e a identidade do bipe de cada um) ANTES de mandar, e ele só sai daqui com o recibo do servidor (2xx).
// Sem recibo, ele é reenviado a cada sincronização (e ao abrir o app), atravessando a meia-noite; o servidor não repete a
// operação já concluída (o recibo por lote, A202) — então reenviar é seguro. O pedido de um despacho guardado não volta
// pra "pendente" pela lista do Bling (05 › despachoAguardando). A tela diz separado: a entrega (no carro), o envio (o
// servidor recebeu ou ficou guardado) e, no topo, quantos despachos ainda esperam o servidor.
// (PR #48, Codex) Sem prazo de validade: o aparelho desligado nas férias retoma quando voltar. E o recibo do servidor é o da
// FILA (o Bling ainda vai ser atualizado): o registro fica como `recebido` e continua protegendo o pedido de voltar pra
// "pendente" até a lista do Bling (completa) não trazer mais o pedido em Verificado (05 › limparDespachosRecebidos). Enquanto
// isso, o pedido recebido e ainda em Verificado entra na reconciliação (com o lote e o bipe), como o coletado de hoje.
var DESP_PEND_KEY='expv5_despachos_pendentes';
function despachosPendentes(){   // todos: os a enviar e os recebidos que o Bling ainda não confirmou
  var l=ld(DESP_PEND_KEY,[]);
  return (Array.isArray(l)?l:[]).filter(function(x){ return x&&typeof x.lote==='string'&&x.lote&&Array.isArray(x.blingIds)&&x.blingIds.length; });
}
function despachosAEnviar(l){ return (l||despachosPendentes()).filter(function(x){ return !x.recebido; }); }
function gravarDespachosPendentes(l){
  try{ localStorage.setItem(DESP_PEND_KEY,JSON.stringify(l)); mostrarDespachosPendentes(l); return true; }
  catch(e){ console.error('⚠ não gravou o despacho pendente:',e&&e.message); return false; }
}
// → gravou? (sem gravar, o aviso pede pra não fechar o app até o servidor receber)
function guardarDespachoPendente(lote,blingIds,bipes,dia){
  var l=despachosPendentes().filter(function(x){ return x.lote!==String(lote); });
  l.push({ lote:String(lote), blingIds:blingIds.map(String), bipes:bipes||{}, dia:dia, criado:Date.now(), user:currentUser });
  return gravarDespachosPendentes(l);
}
function tirarDespachoPendente(lote){
  var l=despachosPendentes(), r=l.filter(function(x){ return x.lote!==String(lote); });
  if(r.length!==l.length) gravarDespachosPendentes(r);
}
// o recibo do servidor: o despacho entrou na fila dele — deixa de ser reenviado, mas segue protegendo os pedidos até o Bling
// confirmar. Os pedidos que o servidor disse já despachados (o recibo da operação) ou recusados saem do registro.
// `soTirar` (a resposta da RECONCILIAÇÃO): só tira os pedidos já despachados/recusados, sem marcar o resto como recebido — o
// pedido de operação concluída que voltou pra Verificado (devolução de verdade) deixa de ser protegido e volta pra pendente.
function receberDespachoPendente(lote,fora,soTirar){
  var tirar={}; (fora||[]).forEach(function(id){ if(id!=null) tirar[String(id)]=true; });
  if(soTirar&&!Object.keys(tirar).length) return;
  var l=despachosPendentes(), mudou=false;
  l=l.map(function(x){
    if(x.lote!==String(lote)) return x;
    var ids=x.blingIds.filter(function(id){ return !tirar[String(id)]; });
    if(soTirar&&ids.length===x.blingIds.length) return x;
    mudou=true;
    return Object.assign({},x,soTirar?{}:{ recebido:x.recebido||Date.now() },{ blingIds:ids });
  }).filter(function(x){ return x.blingIds.length; });
  if(mudou) gravarDespachosPendentes(l);
}
// (PR #48, 5ª revisão) o despacho guardado que o servidor INVALIDOU (ou que ficou velho demais pra saber — `expirados`): o
// pacote que só estava coletado por causa da proteção (protegerDespachosGuardados) volta pra pendente, livre pra coleta nova.
// A coleta de verdade (o fechamento do lote) não tem a marca — não muda. → quantos voltaram
function liberarProtegidos(lote,ids){
  var m={}, n=0; (ids||[]).forEach(function(id){ if(id!=null) m[String(id)]=true; });
  packages.forEach(function(p){
    if(!p||p.protegidoDespacho!==String(lote)||!m[String(p.blingId)]) return;
    delete p.protegidoDespacho;
    // (PR #49, Codex) a liberação é uma transição NOVA (colTs da hora): o download não traz de volta o coletado da proteção
    if(p.status==='coletado'){ p.status='pendente'; p.colT=null; p.colTs=Date.now(); p.obs=''; n++; }
  });
  if(n){ sv('expv5_pkgs',packages); if(typeof syncToServer==='function') syncToServer(); }
  return n;
}
// (05, a lista COMPLETA do Bling) o pedido recebido que não está mais em Verificado: o Bling confirmou — sai do registro
function limparDespachosRecebidos(emVerificado){
  var l=despachosPendentes(), mudou=false;
  l=l.map(function(x){
    if(!x.recebido) return x;
    var ids=x.blingIds.filter(function(id){ return emVerificado[String(id)]; });
    if(ids.length===x.blingIds.length) return x;
    mudou=true; return Object.assign({},x,{ blingIds:ids });
  }).filter(function(x){ return x.blingIds.length; });
  if(mudou) gravarDespachosPendentes(l);
}
function despachoAguardando(blingId){
  return despachosPendentes().some(function(x){ return x.blingIds.indexOf(String(blingId))!==-1; });
}
// (PR #48, Codex) o pacote que veio como "pendente" — do servidor (outro aparelho republicou: o fechamento daqui nunca chegou
// lá) ou da lista do Bling sem o pacote no cache — e cujo despacho está guardado aqui JÁ SAIU no carro: fica coletado, pra
// não ir numa coleta nova. → quantos mudou
function protegerDespachosGuardados(lista){
  var m={}, n=0;
  despachosPendentes().forEach(function(x){ x.blingIds.forEach(function(id){ m[String(id)]=x; }); });
  (lista||packages).forEach(function(p){
    var x=p&&m[String(p.blingId)];
    if(!x||p.status!=='pendente') return;
    p.status='coletado'; p.colT=p.colT||nowTS(); p.colTs=p.colTs||Date.now();
    p.protegidoDespacho=x.lote;   // (PR #48, 5ª revisão) o coletado é DESTA proteção: se o despacho for invalidado, volta pendente
    p.obs='despacho guardado neste aparelho (lote fechado em '+String(x.dia||'').split('-').reverse().join('/')+')';
    n++;
  });
  return n;
}
function mostrarDespachosPendentes(l){
  var el=document.getElementById('despPend'); if(!el) return;
  var n=despachosAEnviar(l).length;
  el.style.display=n?'inline-block':'none';
  el.textContent=n?'📤 '+n+' a enviar':'';
  el.title=n?n+' despacho(s) de lote guardado(s) neste aparelho, esperando o servidor receber':'';
}
var _enviandoDesp={};   // lote → o envio dele está em andamento (não manda duas vezes ao mesmo tempo)
function retomarDespachosPendentes(){
  var l=despachosPendentes();
  mostrarDespachosPendentes(l);
  despachosAEnviar(l).forEach(function(x){ if(!_enviandoDesp[x.lote]) despacharNoServidor(x.blingIds,false,x.lote,x.bipes,true); });
}
// `retomada` (o reenvio de um despacho guardado): sem resposta, ele só continua guardado — o plano B local (temporizadores
// desta página) já rodou no fechamento e não é disparado de novo a cada sincronização.
function despacharNoServidor(blingIds,reconciliacao,lote,bipes,retomada){
  var corpo={blingIds:blingIds};
  if(reconciliacao===true) corpo.reconciliacao=true;
  if(lote) corpo.lote=String(lote);
  if(bipes&&typeof bipes==='object'&&Object.keys(bipes).length) corpo.bipes=bipes;
  var guardado=!!lote&&reconciliacao!==true;   // (A220) o despacho de um fechamento: é ele que fica guardado até o recibo
  if(guardado) _enviandoDesp[String(lote)]=true;
  var invalido=false;
  apiFetch('/despachar',{method:'POST',body:JSON.stringify(corpo)})
  .then(function(r){
    if(guardado) delete _enviandoDesp[String(lote)];
    if(r.status===400&&guardado){ invalido=true; tirarDespachoPendente(lote); throw new Error('status 400 (pedido inválido — não adianta reenviar)'); }
    if(!r.ok) throw new Error('status '+r.status);
    return r.json();
  })
  .then(function(d){
    console.log('🚚 Despacho enviado ao servidor: '+(d&&d.total)+' pedido(s)');
    // (o já despachado, o recusado e — PR #48, Codex — o de operação INVALIDADA no servidor e o velho demais pra saber
    // (`expirados`): estes não vão mais, e o pedido fica livre pra uma coleta nova)
    var soltar=[].concat(Array.isArray(d&&d.invalidados)?d.invalidados:[],Array.isArray(d&&d.expirados)?d.expirados:[]);
    var foraD=[].concat(Array.isArray(d&&d.ja_despachados)?d.ja_despachados:[],Array.isArray(d&&d.recusados)?d.recusados.map(function(x){ return x&&x.id; }):[],soltar);
    // (PR #49, Codex) e o JÁ DESPACHADO: a operação acabou — o pacote que só estava coletado pela proteção (sem coleta de verdade)
    // não fica preso; se o Bling ainda o mostra em Verificado, é ele que decide na próxima lista
    if(lote) liberarProtegidos(lote,soltar.concat(Array.isArray(d&&d.ja_despachados)?d.ja_despachados:[]));
    if(Array.isArray(d&&d.expirados)&&d.expirados.length) toast('⚠ Despacho antigo'+(function(){ var ms=Number((/_(\d{13})$/.exec(String(lote))||[])[1]); return ms?' (lote fechado em '+new Date(ms).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})+')':''; })()+' NÃO reenviado ('+d.expirados.length+' pedido(s)): passou do tempo em que o servidor sabe se já foi — confira no Bling','err');
    if(reconciliacao===true&&lote) receberDespachoPendente(lote,foraD,true);   // (PR #48) a reconciliação também diz o que já foi
    if(guardado){
      // o recibo: o servidor gravou (ou já tinha) a operação deste lote — o já despachado e o recusado saem do registro
      receberDespachoPendente(lote,foraD);
      toast('📤 Envio: o servidor recebeu o despacho'+(retomada?' guardado':'')+' de '+blingIds.length+' pedido(s) — o Bling é atualizado pela fila','ok');
    }
    if(d&&Array.isArray(d.recusados)&&d.recusados.length) aplicarRecusaDoLote(d.recusados.map(function(x){ return x&&x.id; }),bipes);
  })
  .catch(function(e){
    if(guardado) delete _enviandoDesp[String(lote)];
    if(invalido){ console.error('❌ /despachar recusou o pedido do lote '+lote+': '+e.message); return; }
    if(retomada===true){ console.warn('⏳ Despacho guardado do lote '+lote+' ainda sem recibo ('+e.message+') — tenta de novo na próxima sincronização'); return; }
    console.warn('⚠ /despachar indisponível ('+e.message+') — usando fallback local');
    if(guardado&&despachosPendentes().some(function(x){ return x.lote===String(lote); }))
      toast('⚠ Envio: sem resposta do servidor — o despacho ficou GUARDADO neste aparelho e é reenviado sozinho','warn');
    // plano B local: pedido cancelado no Bling nunca é movido pra Despachado
    blingIds.filter(function(id){ return !canceladosIds[String(id)]; }).forEach(function(id,idx){ setTimeout(function(){updateBlingStatus(id,reconciliacao===true,lote,bipes&&bipes[String(id)]);},idx*1200); });
  });
}
// 14/12 (revisão do Codex de 14/12): o servidor RECUSOU o despacho destes pedidos — o bipe deles tinha sido TIRADO do lote
// em outro aparelho (este fechou sobre a cópia velha). O pacote volta pra pendente aqui (pra mandar, é bipar de novo: outro
// bipe), o bipe velho sai deste aparelho e o aviso diz quais. → quantos voltaram
// (Codex #42) A recusa é de UM bipe (`bipes[id]`, a identidade): ela só desfaz a coleta que é desse bipe. Se o pacote tem outro
// bipe (bipado de novo e coletado em outro lote — a recusa velha chegando depois), só o bipe recusado sai; a coleta nova fica.
// Sem a identidade não se sabe de que bipe é a recusa: nada muda aqui (o servidor já não despachou). E o lote do bipe recusado
// fica com o total certo — o registro dele continua, com o pedido que foi recusado (`recusados`).
// (Codex #42, 6ª revisão) `bipes[pedido]`: a identidade recusada — ou TODAS elas (uma lista): o /sync/scans pode recusar dois bipes
// fechados do mesmo pedido no dia (fechamentos acumulados sem rede, sincronizados juntos). Cada pedido é visto UMA vez, com todas as
// identidades dele (o pedido repetido na lista não muda nada na 2ª vez): todas saem, e a coleta posterior é a que vem depois da MAIS NOVA recusada (antes, só a última identidade da
// resposta valia — a outra ficava, contando a entrega, e por ser mais nova segurava o "coletado")
function aplicarRecusaDoLote(ids,bipes){
  var n=0, nums=[], mexeu=false;
  (ids||[]).forEach(function(id){
    if(id==null) return;
    var b=bipes&&bipes[String(id)], rec=(Array.isArray(b)?b:[b]).filter(function(x){ return typeof x==='string'&&x; });
    if(!rec.length) return;
    for(var i=0;i<packages.length;i++){
      var p=packages[i];
      if(String(p.blingId)!==String(id)) continue;
      var outro=false, lotesDele=[], tsRec=0;
      rec.forEach(function(r){ var t=Number(String(r).slice(String(r).lastIndexOf('|')+1))||0; if(t>tsRec) tsRec=t; });
      for(var j=scans.length-1;j>=0;j--){
        var s=scans[j];
        if(!s||s.tipo==='lote'||s.etiqueta!==p.etiqueta||s.date!==p.date) continue;
        if(rec.indexOf(scanIdOf(s))!==-1){ if(s.loteId) lotesDele.push(s.loteId); scans.splice(j,1); mexeu=true; }
        else if((Number(s.ts)||0)>tsRec) outro=true;   // (Codex #42) só bipe POSTERIOR ao recusado (ao MAIS NOVO deles) é coleta nova; o histórico anterior não segura o estado
      }
      lotesDele.forEach(function(l){
        for(var k=0;k<scans.length;k++){
          var L=scans[k];
          if(L&&L.tipo==='lote'&&L.id===l&&(L.recusados||[]).map(String).indexOf(String(p.numero))===-1){
            if(p.status!=='problema'){ L.qtd=Math.max(0,(Number(L.qtd)||0)-1); L.descontados=(L.descontados||[]).concat([String(p.numero)]); }   // (Codex #42) pacote com problema não entrou no qtd do lote; (7ª revisão) o descontado fica dito — é por ele que a recusa se soma nos outros aparelhos (juntarRecusasDoLote)
            L.recusados=(L.recusados||[]).concat([String(p.numero)]); delete L._sv; mexeu=true;
          }
        }
      });
      if(!outro&&p.status==='coletado'){
        p.status='pendente'; p.colT=null; p.colTs=Date.now(); p.obs='tirado do lote em outro aparelho — não foi despachado';
        n++; nums.push(p.numero); mexeu=true;
      }
      break;
    }
  });
  if(mexeu){ sv('expv5_pkgs',packages); svScans(); }
  if(!n) return 0;
  toast('⚠ '+n+' pedido(s) NÃO despachado(s) — tirado(s) do lote em outro aparelho: '+nums.join(', ')+'. Confira; pra mandar, bipe de novo','err');
  if(typeof renderMktGrid==='function') renderMktGrid();
  if(typeof updateBadge==='function') updateBadge();
  return n;
}
// (Codex #42, 7ª revisão — "propague o total corrigido aos clientes que já possuem esse lote") o lote que ESTE aparelho já tem e o
// servidor tem com mais recusas (outro aparelho recusou depois que este baixou): as recusas se somam aqui também — o loadFromServer
// só juntava o lote que o aparelho não tinha, e a cópia velha daqui continuava com o total de antes. Cada pedido descontado lá e
// não aqui é descontado do qtd daqui. → mexeu?
function juntarRecusasDoLote(loc, srv){
  if(!loc||!srv||loc.tipo!=='lote'||srv.tipo!=='lote') return false;
  var lista=function(v){ return Array.isArray(v)?v.map(String):[]; };
  var rl=lista(loc.recusados), dl=lista(loc.descontados);
  var rF=lista(srv.recusados).filter(function(x){ return rl.indexOf(x)===-1; }), dF=lista(srv.descontados).filter(function(x){ return dl.indexOf(x)===-1; });
  if(!rF.length&&!dF.length) return false;
  loc.recusados=rl.concat(rF);
  if(dF.length){ loc.descontados=dl.concat(dF); loc.qtd=Math.max(0,(Number(loc.qtd)||0)-dF.length); }
  return true;
}
// ═══ O BIPE É DE UM LOTE SÓ (28/12/2026 — auditoria do Codex A196: "Dois aparelhos fecham o mesmo bipe em dois lotes") ═══
// O servidor diz em que lote cada bipe está fechado (`lista`: [{ id, lote }] — do /lote/validar, do /sync/scans e do download): vale o
// primeiro fechamento que chegou lá. Aqui:
//   · o bipe ABERTO passa a ser desse lote e sai da coleta em andamento (antes este aparelho ignorava o vínculo, porque já "tinha" a
//     chave do minuto, e fechava o mesmo pacote de novo);
//   · o bipe que este aparelho fechou em OUTRO lote troca de lote, e o lote daqui fica com o total certo (o registro dele continua, com
//     as fotos). O pacote continua coletado: a entrega é uma só, a do primeiro lote.
// `corrigidos`: os cabeçalhos que o servidor já corrigiu. → { abertos: [números], trocados: [números] }
function jaFechadosEmOutro(nums){ return nums.join(', ')+(nums.length>1?' já foram fechados em outro aparelho e saíram':' já foi fechado em outro aparelho e saiu'); }
function numeroDoBipe(s){
  for(var i=0;i<packages.length;i++){ if(packages[i]&&packages[i].etiqueta===s.etiqueta&&packages[i].date===s.date&&packages[i].numero) return String(packages[i].numero); }
  return String(s.numero||s.etiqueta);
}
function tirarDoLoteAqui(loteId,s){
  var n=numeroDoBipe(s);
  for(var i=0;i<scans.length;i++){
    var L=scans[i];
    if(!L||L.tipo!=='lote'||L.id!==loteId) continue;
    if((L.recusados||[]).map(String).indexOf(n)!==-1) return;   // já saiu deste lote: não desconta de novo
    var rt=Array.isArray(L.retidos)?L.retidos.map(String):null;
    var retido=rt?(rt.indexOf(n)!==-1||rt.indexOf(String(s.etiqueta))!==-1):packages.some(function(p){ return p&&p.etiqueta===s.etiqueta&&p.date===s.date&&p.status==='problema'; });
    if(!retido){ L.qtd=Math.max(0,(Number(L.qtd)||0)-1); L.descontados=(L.descontados||[]).concat([n]); }
    L.recusados=(L.recusados||[]).concat([n]); delete L._sv;
    return;
  }
}
function adotarLoteDoServidor(lista,corrigidos){
  var r={abertos:[],trocados:[]}, abertos=[], mexeu=false, onde={};
  (Array.isArray(corrigidos)?corrigidos:[]).forEach(function(srv){
    for(var i=0;i<scans.length;i++){ if(srv&&scans[i]&&scans[i].tipo==='lote'&&scans[i].id===srv.id&&juntarRecusasDoLote(scans[i],srv)) mexeu=true; }
  });
  (Array.isArray(lista)?lista:[]).forEach(function(x){ if(x&&typeof x.id==='string'&&typeof x.lote==='string'&&x.lote) onde[x.id]=x.lote; });
  for(var j=0;j<scans.length;j++){
    var s=scans[j];
    if(!s||s.tipo==='lote') continue;
    var certo=onde[scanIdOf(s)];
    if(!certo||s.loteId===certo) continue;
    var era=s.loteId;
    s.loteId=certo; mexeu=true;
    if(era){ tirarDoLoteAqui(era,s); r.trocados.push(numeroDoBipe(s)); }
    else abertos.push(s);
  }
  if(mexeu) svScans();
  // o aberto que estava na coleta em andamento daqui (a do dia dela, não a do relógio) sai dela — a não ser que o pacote tenha outro
  // bipe aberto nesta coleta: aí quem decide é a conferência do fechamento (o servidor sabe se é a mesma entrega)
  var dia=colSessionDate||todayStr();
  abertos.forEach(function(s){
    var ix=colSession.indexOf(s.etiqueta);
    if(ix===-1||s.date!==dia) return;
    if(scans.some(function(x){ return x&&x.tipo!=='lote'&&!x.loteId&&x.etiqueta===s.etiqueta&&x.date===dia&&(!x.user||x.user===currentUser); })) return;
    colSession.splice(ix,1);
    var ip=problemaPkgs.indexOf(s.etiqueta); if(ip!==-1) problemaPkgs.splice(ip,1);
    r.abertos.push(numeroDoBipe(s));
  });
  if(r.abertos.length){
    if(typeof salvarSessaoColeta==='function') salvarSessaoColeta();
    var ca=document.getElementById('confirmArea'); if(ca&&!colSession.length) ca.classList.remove('show');
    if(activeMkt&&typeof renderPkgList==='function') renderPkgList();
  }
  return r;
}
// o /sync/scans disse que bipes deste aparelho já eram de outro lote: troca e avisa
function trocarLotesDoRecibo(d){
  if(!d||!Array.isArray(d.fechados_em_outro_lote)||!d.fechados_em_outro_lote.length) return;
  var r=adotarLoteDoServidor(d.fechados_em_outro_lote,d.lotes_corrigidos);
  if(r.trocados.length) toast('⚠ '+r.trocados.join(', ')+(r.trocados.length>1?' já estavam fechados em outro aparelho: contam':' já estava fechado em outro aparelho: conta')+' só naquele lote. O total do lote daqui foi corrigido','warn');
}

// (o /sync/scans devolve a identidade do bipe com lote que ele barrou: o pedido dele volta também)
function recusaPorBipes(ids){
  var porPedido={}, lista=[];
  (ids||[]).forEach(function(id){
    for(var j=0;j<scans.length;j++){
      var s=scans[j];
      if(!s||s.tipo==='lote'||scanIdOf(s)!==id) continue;
      for(var i=0;i<packages.length;i++){ if(packages[i].etiqueta===s.etiqueta&&packages[i].date===s.date){ var k=String(packages[i].blingId); if(!porPedido[k]){ porPedido[k]=[]; lista.push(packages[i].blingId); } if(porPedido[k].indexOf(id)===-1) porPedido[k].push(id); break; } }   // (Codex #42: todas as identidades de cada pedido)
      break;
    }
  });
  return lista.length ? aplicarRecusaDoLote(lista,porPedido) : 0;
}

function updateBlingStatus(id,reconciliacao,lote,bipe){
  // Bling v3: PATCH /pedidos/vendas/{id}/situacoes/{idSituacao} sem body
  console.log('🚚 Movendo para DESPACHADOS: #'+id);
  // 13/12: este PATCH passa pelo servidor, que antes de mandar pro Bling lê o pedido — a mesma regra da fila
  // (server.js › vetoDoDespachoPeloApp). 409 = RECUSADO de vez (cancelado, ou saiu de Verificado): insistir não
  // muda a resposta, só gasta leitura no Bling — pára. 503 = não deu pra ler agora: segue a tabela de esperas.
  // Plano B local (só entra quando o servidor não conseguiu enfileirar). As esperas
  // precisam ser MAIORES que a pausa do freio de 429 no servidor, que começa em 15s:
  // com a repetição antiga de 3s, a tentativa morria antes de chegar ao Bling e o
  // pedido ficava em Verificado sem ninguém saber.
  // Cobre até a pausa MÁXIMA do freio (300s): com [20,60,180] a última tentativa
  // caía em t=260s e ainda pegava a pausa, e o pedido era abandonado.
  var ESPERAS = [20000, 60000, 180000, 420000];   // 20s, 1min, 3min, 7min
  // o recado pro servidor (não vai pro Bling): a marca da reconciliação e/ou o lote da coleta
  var recado = [reconciliacao===true ? 'reconciliacao=1' : '', lote ? 'lote='+encodeURIComponent(lote) : '', bipe ? 'bipe='+encodeURIComponent(bipe) : ''].filter(Boolean).join('&');
  if(recado) recado = '?'+recado;
  function tentarDespacho(tentativa){
    apiFetch('/bling/pedidos/vendas/'+id+'/situacoes/743515'+recado,{method:'PATCH'})
    .then(function(r){
      if(r.ok){ console.log('✅ DESPACHADO: #'+id+(tentativa?' (tentativa '+(tentativa+1)+')':'')); return; }
      return r.text().then(function(txt){
        if(r.status===409){
          console.warn('🚫 Despacho #'+id+' RECUSADO pelo servidor — não insiste: '+txt.substring(0,200));
          // 14/12: recusado porque o pacote foi tirado do lote em outro aparelho — volta pra pendente aqui (aplicarRecusaDoLote)
          var j409=null; try{ j409=JSON.parse(txt); }catch(e409){}
          if(j409&&j409.retirado===true){ var mb={}; if(bipe) mb[String(id)]=bipe; aplicarRecusaDoLote([id],bipe?mb:null); }
          return;
        }
        var espera = ESPERAS[tentativa];
        // Se o servidor informou QUANTO falta da pausa (503 com pausaSegundos),
        // espera esse tempo real +5s. Tabela fixa podia esgotar antes da liberação
        // quando o Bling pede um prazo longo (ex: cota diária).
        var pausa = 0;
        try { pausa = (JSON.parse(txt) || {}).pausaSegundos || 0; } catch(e) {}
        if(pausa > 0){
          espera = Math.max(espera || 0, (pausa + 5) * 1000);
          console.warn('⏸ Bling em pausa ('+pausa+'s) — despacho #'+id+' aguarda o prazo informado');
          setTimeout(function(){ tentarDespacho(tentativa); }, espera);   // não gasta tentativa
          return;
        }
        if(espera==null){
          console.error('❌ Despacho #'+id+' falhou após '+ESPERAS.length+' tentativas: status='+r.status+' resp='+txt.substring(0,200));
          return;
        }
        console.warn('⚠ Falha PATCH blingId='+id+' status='+r.status+' — nova tentativa em '+(espera/1000)+'s: '+txt.substring(0,150));
        setTimeout(function(){ tentarDespacho(tentativa+1); }, espera);
      });
    })
    .catch(function(e){
      var espera = ESPERAS[tentativa];
      if(espera==null){ console.error('❌ Despacho #'+id+' erro final:',e.message); return; }
      console.warn('⚠ Erro no despacho #'+id+' ('+e.message+') — nova tentativa em '+(espera/1000)+'s');
      setTimeout(function(){ tentarDespacho(tentativa+1); }, espera);
    });
  }
  tentarDespacho(0);
}
