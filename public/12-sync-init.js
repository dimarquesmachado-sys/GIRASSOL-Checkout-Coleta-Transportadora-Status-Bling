// ═══ SYNC SERVIDOR ═══
// (stripPhotos agora vive no 03-storage-helpers-som.js, junto com svScans)

// ─── Upload de fotos para o servidor ────────────────────────────────────────
// 16/12/2026 (auditoria do Codex A221: "Fotos obrigatórias não sobrevivem ao recarregamento antes do envio"; A222: "A segunda
// foto da mesma etiqueta pode substituir a primeira"):
//   · a foto (da etiqueta e do veículo) vai pra uma FILA no aparelho (IndexedDB — o localStorage só se não houver) ANTES do envio,
//     e só sai dela com o servidor dizendo que guardou num lugar durável (Supabase ou o disco dele). Antes ela vivia só na memória
//     da página: as 4 tentativas morriam com um recarregamento, e o aviso final ia pro console;
//   · a fila é enviada ao abrir o app, a cada sincronização e logo depois de cada foto — e o topo mostra quantas faltam (📷 N);
//   · a foto da etiqueta é gravada pela EMPRESA e pela identidade do bipe (scanIdOf — muda a cada bipe): a 2ª foto da mesma
//     etiqueta no mesmo dia não grava mais por cima da 1ª, em qualquer ordem de chegada. A chave fica no bipe (`photoKey`), e o
//     histórico abre a foto DAQUELE bipe. Os bipes antigos (sem `photoKey`) seguem com a chave de antes (etiqueta + dia).
var FOTOS_PEND_LS='expv5_fotos_pendentes';
function chaveFotoDoBipe(s){
  return ('scan_'+EMPRESA_FOTOS+'_'+scanIdOf(s)).replace(/[^A-Za-z0-9_.-]/g,'-').replace(/\.{2,}/g,'.').slice(0,200);
}
function chaveFotoAntiga(s){ return 'scan_'+(s&&s.etiqueta)+'_'+(s&&s.date); }
function chaveFotoScan(s){ return (s&&s.photoKey)||chaveFotoAntiga(s); }
// 25/12/2026 — a foto sai pelo NOSSO servidor, com o login (antes: o endereço público do Supabase, que abria sem login). O bipe antigo
// tem o endereço público gravado nele: a chave é tirada de lá. O que não é endereço de foto (a foto em si, base64) fica como está.
function fotoDoServidor(key){ return '/photos/ver/'+encodeURIComponent(key); }
function enderecoDaFoto(u){
  var m=/^https?:\/\/[^\/]+\/storage\/v1\/object\/public\/expedicao\/([^\/?#]+)/.exec(String(u||''));
  if(!m) return u||'';
  try{ return fotoDoServidor(decodeURIComponent(m[1])); }catch(e){ return fotoDoServidor(m[1]); }
}
function fotoDoBipe(s){ return enderecoDaFoto(s.photo||s.photoUrl)||fotoDoServidor(chaveFotoScan(s)); }
// o armazenamento da fila: IndexedDB (cabe muita foto) — sem ele (navegador antigo, aba privada), o localStorage; e a foto que nem
// assim gravou fica numa lista em MEMÓRIA, que entra nos envios e tenta gravar de novo a cada vez (PR #50, Codex: antes ela tinha
// uma tentativa só). Quem pede o banco enquanto ele ainda está abrindo ESPERA a abertura (antes recebia "sem banco" e a foto ia
// pro localStorage, que a listagem depois não lia). A listagem junta os três lugares.
var _fotosDb=null, _fotosDbEstado=0, _fotosDbEspera=[], _fotosMem={};
function fotosDb(cb){
  if(_fotosDbEstado===2) return cb(_fotosDb);
  _fotosDbEspera.push(cb);
  if(_fotosDbEstado===1) return;
  _fotosDbEstado=1;
  var fim=function(db){
    if(_fotosDbEstado===2) return;
    _fotosDb=db; _fotosDbEstado=2;
    _fotosDbEspera.splice(0).forEach(function(f){ try{ f(db); }catch(e){} });
  };
  try{
    if(typeof indexedDB==='undefined'||!indexedDB) return fim(null);
    var r=indexedDB.open('expv5_fotos',1);
    r.onupgradeneeded=function(){ try{ r.result.createObjectStore('pendentes',{keyPath:'id'}); }catch(e){} };
    r.onsuccess=function(){ fim(r.result); };
    r.onerror=function(){ fim(null); };
    setTimeout(function(){ fim(null); },5000);   // (a abertura travou: segue com o localStorage)
  }catch(e){ fim(null); }
}
function fotosLS(){ var o=ld(FOTOS_PEND_LS,{}); return (o&&typeof o==='object'&&!Array.isArray(o))?o:{}; }
// (PR #50, Codex) no localStorage as fotos dividem a cota (~5 MB) com os bipes e pacotes: elas não passam de FOTOS_LS_MAX, pra
// sobrar espaço pros registros da operação — o que não cabe fica na memória (com o aviso de não fechar o app)
var FOTOS_LS_MAX=1500000;
function fotoGuardarLS(item){
  try{
    var o=fotosLS(); o[item.id]=item;
    var txt=JSON.stringify(o);
    if(txt.length>FOTOS_LS_MAX) return false;
    localStorage.setItem(FOTOS_PEND_LS,txt); return true;
  }catch(e){ return false; }
}
// → cb(gravou?) — no IndexedDB; se ele falhar, no localStorage
function fotoGuardar(item,cb){
  fotosDb(function(db){
    if(db){
      try{ var tx=db.transaction('pendentes','readwrite'); tx.objectStore('pendentes').put(item); tx.oncomplete=function(){ cb(true); }; tx.onerror=tx.onabort=function(){ cb(fotoGuardarLS(item)); }; return; }
      catch(e){ return cb(fotoGuardarLS(item)); }
    }
    cb(fotoGuardarLS(item));
  });
}
function fotoTirar(id,cb){
  delete _fotosMem[id];
  try{ var o=fotosLS(); if(o[id]){ delete o[id]; localStorage.setItem(FOTOS_PEND_LS,JSON.stringify(o)); } }catch(e2){}
  fotosDb(function(db){
    if(db){ try{ var tx=db.transaction('pendentes','readwrite'); tx.objectStore('pendentes').delete(id); tx.oncomplete=function(){ cb&&cb(); }; tx.onerror=function(){ cb&&cb(); }; return; }catch(e){} }
    if(cb) cb();
  });
}
function fotosListar(cb){
  var junta=function(daDb){
    var vistos={}, out=[];
    var por=function(it){ if(it&&it.id&&!vistos[it.id]){ vistos[it.id]=1; out.push(it); } };
    daDb.forEach(por);
    var o=fotosLS(); Object.keys(o).forEach(function(k){ por(o[k]); });
    Object.keys(_fotosMem).forEach(function(k){ por(_fotosMem[k]); });
    cb(out);
  };
  fotosDb(function(db){
    if(db){
      try{ var out=[], req=db.transaction('pendentes','readonly').objectStore('pendentes').openCursor();
        req.onsuccess=function(){ var c=req.result; if(c){ out.push(c.value); c.continue(); } else junta(out); };
        req.onerror=function(){ junta([]); }; return; }catch(e){ return junta([]); }
    }
    junta([]);
  });
}
function mostrarFotosPendentes(n){
  var el=document.getElementById('fotoPend'); if(!el) return;
  el.style.display=n?'inline-block':'none';
  el.textContent=n?'📷 '+n:'';
  el.title=n?n+' foto(s) guardada(s) neste aparelho, esperando o servidor receber':'';
}
function guardarEEnviarFoto(item){
  fotoGuardar(item,function(ok){
    if(!ok){ _fotosMem[item.id]=item; toast('⚠ Não consegui guardar a foto neste aparelho — não feche o app até ela ser enviada','err'); }
    enviarFotosPendentes();
  });
}
// a foto da etiqueta DESTE bipe (o registro do bipe, com a identidade) — a chave fica nele
function uploadScanPhoto(scan, photo){
  if(!photo||!scan||!scan.etiqueta) return;
  if(!scan.photoKey){ scan.photoKey=chaveFotoDoBipe(scan); svScans(); }   // (PR #50) o bipe já nasce com a chave (08 › handleScan)
  guardarEEnviarFoto({ id:'scan:'+scan.photoKey, tipo:'scan', key:scan.photoKey, photo:photo, criado:Date.now() });
}
function uploadLotePhotos(loteId, fotos){
  if(!loteId||!fotos||!fotos.length){ console.warn('uploadLotePhotos: sem fotos para enviar', loteId, fotos&&fotos.length); return; }
  fotos.forEach(function(f,idx){ if(f) guardarEEnviarFoto({ id:'lote:'+loteId+':'+idx, tipo:'lote', loteId:loteId, idx:idx, photo:f, criado:Date.now() }); });
}
// manda a fila, uma por vez; pára na 1ª que falhar (sem rede, o resto espera a próxima vez). A da memória tenta gravar de novo.
var _enviandoFotos=false, _fotosDeNovo=false;
function enviarFotosPendentes(){
  if(_enviandoFotos){ _fotosDeNovo=true; return; }
  _enviandoFotos=true; _fotosDeNovo=false;
  Object.keys(_fotosMem).forEach(function(k){ var it=_fotosMem[k]; fotoGuardar(it,function(ok){ if(ok&&_fotosMem[k]===it) delete _fotosMem[k]; }); });
  fotosListar(function(lista){
    lista.sort(function(a,b){ return (a.criado||0)-(b.criado||0); });
    mostrarFotosPendentes(lista.length);
    var i=0, restam=lista.length;
    (function proxima(){
      if(i>=lista.length){ _enviandoFotos=false; mostrarFotosPendentes(restam); if(_fotosDeNovo) enviarFotosPendentes(); return; }
      var it=lista[i++];
      enviarUmaFoto(it,function(ok){
        if(!ok){ _enviandoFotos=false; mostrarFotosPendentes(restam); return; }
        restam--; mostrarFotosPendentes(restam);
        fotoTirar(it.id,proxima);
      });
    })();
  });
}
// → cb(o servidor guardou num lugar durável?)
// (PR #50, Codex) o envio que não responde em 60 s conta como falha: a foto continua guardada e a fila não fica travada
function enviarUmaFoto(it,cbFim){
  var acabou=false, cb=function(ok){ if(acabou) return; acabou=true; clearTimeout(prazo); cbFim(ok); };
  var prazo=setTimeout(function(){ console.warn('⏳ Foto '+(it.key||it.loteId+'#'+it.idx)+' sem resposta em 60 s — tenta de novo depois'); cb(false); },60000);
  var url, corpo;
  if(it.tipo==='lote'){ var ft=[]; ft[it.idx]=it.photo; url='/photos/lote'; corpo={ loteId:it.loteId, fotos:ft }; }
  else { url='/photos/scan'; corpo={ key:it.key, photo:it.photo }; }
  apiFetch(url,{method:'POST',body:JSON.stringify(corpo)})
  .then(function(r){ if(!r||!r.ok) throw new Error('HTTP '+(r&&r.status)); return r.json(); })
  .then(function(d){
    if(!(d&&d.ok)) throw new Error('o servidor não confirmou');
    if(it.tipo==='scan'&&d.url){
      for(var i=0;i<scans.length;i++){ if(scans[i]&&scans[i].photoKey===it.key){ scans[i].photoUrl=d.url; svScans(); break; } }   // (A222) o bipe DESTA foto
    }
    cb(true);
  })
  .catch(function(e){ console.warn('⏳ Foto '+(it.key||it.loteId+'#'+it.idx)+' ainda não enviada ('+e.message+') — fica guardada no aparelho'); cb(false); });
}

function getPhotoFromServer(key, cb){
  apiFetch('/photos/scan/'+encodeURIComponent(key))
  .then(function(r){return r.ok?r.json():null;})
  .then(function(d){
    if(!d) return cb(null);
    // o endereço dela no servidor, ou a foto em si (a que ainda está no disco dele)
    cb(enderecoDaFoto(d.url||d.photo)||null);
  })
  .catch(function(){cb(null);});
}

// Só publica no servidor DEPOIS de um download bem-sucedido. Enquanto o app não
// souber o que existe lá, publicar a base local pode apagar o trabalho dos outros
// aparelhos (vale para o envio do startup E para o timer de 30s).
// Janela de pacotes que o celular guarda e envia. O servidor mantém o histórico
// completo (ele mescla e nunca apaga por ausência), então o aparelho não precisa
// carregar nem devolver tudo — era o que inchava cada sincronização.
var SYNC_DIAS = 3;
var baseConfiavel = false;
// Bipe que o servidor já tem recebe a marca `_sv` no próprio registro.
// (Antes era uma LISTA separada de chaves, que era truncada ao passar de 8.000 —
// as chaves descartadas voltavam a contar como pendentes e o histórico inteiro
// era reenviado de novo, em ciclo. A marca no registro não trunca nunca.)
function marcarSincronizados(lista){
  var mudou=false;
  lista.forEach(function(x){ if(x && !x._sv){ x._sv=1; mudou=true; } });
  if(mudou) svScans();
}
// Pedidos que o Bling confirmou que saíram (fantasmas). O servidor só remove o
// que estiver nesta lista — ausência na lista enviada não apaga mais nada.
var pkgsRemovidos = ld('expv5_pkgs_removidos',[]);   // sobrevive ao recarregar
// 19/12/2026 (auditoria do Codex A228 — "lista realmente vazia conserva os IDs da busca anterior"): os IDs que o Bling
// devolveu ficavam numa variável solta (`ultimosIdsBling`), que cada busca tinha que lembrar de trocar — e a busca que vinha
// VAZIA de verdade não trocava: mandava a remoção do último pendente JUNTO com os IDs da busca anterior (o mesmo pedido nas
// duas listas). O servidor ficava com a confirmação ("o Bling devolveu: não remove"), o aparelho tirava a remoção da fila
// com o 200, e o download seguinte trazia o pendente de volta. Agora a confirmação e os IDs vêm da MESMA consulta: quem
// confirma ENTREGA a lista que o Bling devolveu naquela consulta (`idsDaConsulta` — vazia, se veio vazia), e confirmação
// sem a lista não é confirmação. O envio comum (o de 30 s, o do bipe) não leva lista nenhuma.
// (obsoleto desde o merge por pedido no servidor — mantido vazio só para não
// quebrar referências antigas; nada mais o preenche nem o envia)
var packagesHistorico = [];
function syncToServer(confirmadoPeloBling,listaParcial,idsDaConsulta){
  // (A228) só é "confirmado pelo Bling" o envio que traz a lista da consulta que confirmou
  var idsConfirmados = (confirmadoPeloBling && Array.isArray(idsDaConsulta)) ? idsDaConsulta.map(String) : null;
  if(confirmadoPeloBling && !idsConfirmados) console.warn('⚠ syncToServer: confirmação sem a lista da consulta — vai como envio comum (nada confirmado, nada removido)');
  confirmadoPeloBling = !!idsConfirmados;
  if(!baseConfiavel){
    console.warn('⚠ syncToServer ignorado: ainda não houve download bem-sucedido do servidor');
    publicarRetiradas();   // (19/12, A197) a base não vai — mas a retirada feita por uma pessoa vai mesmo assim, sozinha (abaixo)
    return;
  }
  // ENVIA SÓ OS PACOTES RECENTES (13/08). Antes ia a lista inteira + o histórico
  // devolvido — chegou a 6.656 pacotes POR SINCRONIZAÇÃO, a cada 30s, em cada
  // celular: era o que estava deixando o galpão lento e travando.
  // Devolver histórico só fazia sentido quando o servidor SUBSTITUÍA a lista.
  // Desde o merge por pedido ele nunca apaga o que não veio, então mandar os
  // dias antigos de volta é peso puro, sem função.
  var _lim=new Date(); _lim.setDate(_lim.getDate()-SYNC_DIAS);
  var limiteEnvio=_lim.toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'});
  var pkgHoje = packages.filter(function(p){ return !p.date || p.date >= limiteEnvio; });
  if(packages.length - pkgHoje.length > 50) console.log('📤 enviando '+pkgHoje.length+' de '+packages.length+' pacotes (só os últimos '+SYNC_DIAS+' dias)');
  // Vai em TODO envio, não só no do pull: se aquele POST falhar, os timers de 30s
  // continuariam mandando sem a lista e a remoção se perderia.
  // A lista de fantasmas SÓ vai quando a busca foi confirmada — o servidor ignora
  // sem confirmação, e mandar assim fazia a fila local ser limpa à toa.
  // (A226, Codex #62) a busca de UM cartão — ou de UM pedido (listaParcial) — só viu uma parte: o servidor remove os
  // `removidos` que não estão em `idsBling`, então a fila global de fantasmas NÃO vai nela — fica pra uma busca geral
  // completa. E o envio DIZ que a lista é parcial (`parcial`): o servidor só trata como "confirmado pelo Bling" os pedidos
  // que ela trouxe (`idsBling`) — o resto da carga entra como num envio comum.
  var parcial = !!(confirmadoPeloBling && listaParcial);
  var removidosEnviados = (confirmadoPeloBling && !parcial) ? pkgsRemovidos.slice(0, 500) : [];
  // Envia só os bipes recentes — o servidor mescla e nunca apaga o que não veio,
  // então mandar os 10 mil de todo o histórico a cada 30s era peso puro (mesma
  // causa do incidente de 13/08, que eu tinha corrigido só do lado dos pedidos).
  // Envia os bipes recentes E qualquer bipe antigo que o servidor ainda NÃO
  // confirmou ter recebido. Sem a segunda parte, um aparelho que ficasse offline
  // por mais de SYNC_DIAS perderia esses registros para sempre — eles seriam
  // excluídos de todos os envios só por causa da data.
  var scanPend = scans.filter(function(x){
    if(!x.date || x.date >= limiteEnvio) return true;
    return !x._sv;                      // antigo e ainda não confirmado pelo servidor
  });
  var antigosPend = scanPend.length - scans.filter(function(x){ return !x.date || x.date >= limiteEnvio; }).length;
  if(antigosPend > 0) console.log('📤 reenviando '+antigosPend+' bipe(s) antigo(s) ainda não confirmado(s) pelo servidor');
  var scanHoje = stripPhotos(scanPend);

  // Inclui estado ativo: quem está fazendo expedição de qual loja
  var activeState = activeMkt
    ? { user: currentUser, mkt: activeMkt, ts: Date.now() }
    : null;

  apiFetch('/sync/packages', {
    method: 'POST',
    body: JSON.stringify({ packages: pkgHoje, confirmado: !!confirmadoPeloBling, parcial: parcial,
                           removidos: removidosEnviados, idsBling: idsConfirmados || [] })
  }).then(function(r){
    // Só tira da lista o que o servidor confirmou ter recebido. Se a rede falhar,
    // os fantasmas continuam pendentes e vão junto no próximo envio.
    if(r && r.ok && removidosEnviados.length){
      pkgsRemovidos = pkgsRemovidos.filter(function(id){ return removidosEnviados.indexOf(id) === -1; });
      sv('expv5_pkgs_removidos', pkgsRemovidos);
    }
  }).catch(function(){});

  // 13/12 — as retiradas feitas por uma pessoa neste aparelho (03-storage-helpers-som.js): vão até o servidor
  // confirmar que guardou; o que não foi confirmado vai de novo no próximo envio.
  // 19/12 (A197): elas também vão sozinhas, na hora do toque (publicarRetiradas, abaixo); aqui continuam indo junto com os
  // bipes (o servidor guarda a retirada ANTES de juntar o envio, com o resumo do bipe), e só saem da lista com o RECIBO.
  var retiradasEnviadas = retiradasScan.slice();
  // 19/12 (A203): as remoções vão pela identidade do bipe (`remocoes`) e saem da lista quando o servidor confirma; as chaves
  // antigas (`removedKeys`) vão até o servidor confirmar que aplicou E gravou (`chaves_atendidas`) — aí a lista delas esvazia
  // (03-storage-helpers-som.js). Sem a confirmação (o disco do servidor recusou), tudo vai de novo no próximo envio.
  var chavesEnviadas = removedScanKeys.slice();
  apiFetch('/sync/scans', {
    method: 'POST',
    body: JSON.stringify({ scans: scanHoje, removedKeys: chavesEnviadas, remocoes: remocoesPend.slice(), retiradas: retiradasEnviadas })
  }).then(function(r){
    if(!(r && r.ok)) return;
    // 14/12 (revisão do Codex de 14/12): o bipe COM lote que o servidor barrou (tinha sido tirado do lote em outro
    // aparelho: este fechou sobre a cópia velha) — o pedido dele volta pra pendente aqui (09 › recusaPorBipes)
    if(typeof r.json==='function') r.json().then(function(d){
      if(d&&Array.isArray(d.recusados_no_lote)&&d.recusados_no_lote.length&&typeof recusaPorBipes==='function') recusaPorBipes(d.recusados_no_lote);
      if(typeof trocarLotesDoRecibo==='function') trocarLotesDoRecibo(d);   // (28/12, A196) o bipe que já era de outro lote (09)
      // (A203) o recibo das remoções: o que o servidor atendeu (e gravou) não é mandado de novo
      if(d&&Array.isArray(d.remocoes_atendidas)&&d.remocoes_atendidas.length){
        remocoesPend = remocoesPend.filter(function(id){ return d.remocoes_atendidas.indexOf(id) === -1; });
        sv('expv5_remocoes_pend', remocoesPend);
      }
      // (A203, Codex #56) a lista antiga, por chave: só esvazia com o recibo DELA — e só as chaves que foram neste envio
      if(d&&d.chaves_atendidas===true&&chavesEnviadas.length){
        removedScanKeys = removedScanKeys.filter(function(k){ return chavesEnviadas.indexOf(k) === -1; });
        sv('expv5_removed_keys', removedScanKeys);
      }
      // (A197) o recibo das retiradas: sai da lista só a que o servidor respondeu — e a tela mostra o que houve
      if(d) tratarReciboRetiradas(d.retiradas_recibo);
    }).catch(function(){});
    marcarSincronizados(scanPend);   // o servidor confirmou: não reenviar mais
  }).catch(function(){});

  if(activeState){
    apiFetch('/sync/active', {
      method: 'POST',
      body: JSON.stringify(activeState)
    }).catch(function(){});
  } else {
    apiFetch('/sync/active', {
      method: 'POST',
      body: JSON.stringify({
        user: currentUser,
        mkt: null,
        ts: Date.now()
      })
    }).catch(function(){});
  }
}

// ═══ A RETIRADA VAI NA HORA (19/12/2026 — auditoria do Codex A197: "Cancelar uma bipagem deixa uma janela de até um ciclo
// de sincronização") ═══
// O caso: o X (ou o Desfazer) tirava o pacote da tela e guardava a intenção no aparelho — mas ela só ia pro servidor no
// envio de 30 s. Nesse meio o servidor não sabia da retirada, e outro aparelho fechava o lote COM o pacote.
// Agora:
//   · publicarRetiradas — manda SÓ as identidades das retiradas pendentes, na hora do toque (08 › cancelarScan). É um envio
//     pequeno e `keepalive` (o navegador termina de mandar mesmo se a tela apagar logo depois do toque). Não publica a base
//     deste aparelho (bipes e pacotes continuam esperando o download — `baseConfiavel`): só a retirada, que é de UM bipe;
//   · a intenção fica guardada até o RECIBO dela (03 › aplicarReciboRetiradas); sem recibo vai de novo: quando a tela
//     volta, quando a rede volta, ao abrir o app e em cada ciclo de sincronização;
//   · a tela diz em que pé está (a etiqueta `retPend`, no topo, e o aviso que passa embaixo): "em envio", "confirmada" e,
//     quando o pacote já tinha sido fechado num lote em outro aparelho antes de a retirada chegar, "já fechado" — com o
//     aviso que fica até a pessoa tocar em "Entendi" (o pacote consta em lote fechado, sem afirmar entrega: pode ser problema/retido).
var _retiradaIndo=false, _retiradaDeNovo=false, _retiradaConfirmadaAte=0;
function publicarRetiradas(){
  if(!retiradasScan.length||!sessionToken){ mostrarRetiradas(); return; }   // (sem sessão — a tela de login: vai ao entrar)
  if(_retiradaIndo){ _retiradaDeNovo=true; return; }   // um envio por vez; o que entrou no meio vai no seguinte
  _retiradaIndo=true;
  var corpo=JSON.stringify({ scans: [], retiradas: retiradasScan.slice() });
  var fim=function(){ _retiradaIndo=false; if(_retiradaDeNovo){ _retiradaDeNovo=false; publicarRetiradas(); } };
  mostrarRetiradas();
  // (o corpo de um pedido keepalive tem teto de 64 KB no navegador: a lista inteira de 300 não chega perto)
  apiFetch('/sync/scans', { method: 'POST', keepalive: corpo.length < 60000, body: corpo })
  .then(function(r){ return (r && r.ok && typeof r.json==='function') ? r.json() : null; })
  .then(function(d){ if(d) tratarReciboRetiradas(d.retiradas_recibo); fim(); })
  .catch(function(){ fim(); });
}
// o recibo (de qualquer um dos dois envios): acerta as listas (03) e diz na tela o que houve
function tratarReciboRetiradas(lista){
  var r=aplicarReciboRetiradas(lista);
  if(r.confirmadas){
    _retiradaConfirmadaAte=Date.now()+8000;
    setTimeout(mostrarRetiradas,8200);
    if(typeof toast==='function') toast('✓ '+(r.confirmadas>1?r.confirmadas+' retiradas confirmadas':'Retirada confirmada')+' no servidor','ok');
  }
  if(r.fechadas.length){
    if(typeof beepError==='function') beepError();
    if(typeof toast==='function') toast('⚠ '+r.fechadas.map(function(a){ return a.numero; }).join(', ')+': JÁ ESTAVA FECHADO em lote em outro aparelho — NÃO foi retirado','err');
    verRetiradasFechadas();
    // o registro do lote e o pacote como o servidor tem (coletado) voltam pra cá
    loadFromServer(function(){ if(typeof renderMktGrid==='function') renderMktGrid(); if(typeof updateBadge==='function') updateBadge(); if(activeMkt&&typeof renderPkgList==='function') renderPkgList(); });
  }
  mostrarRetiradas();
}
function mostrarRetiradas(){
  if(typeof document==='undefined') return;
  var el=document.getElementById('retPend'); if(!el||!el.style) return;
  // UMA coisa por vez, a mais grave na frente, em poucas letras (o topo do celular não tem espaço — "sem exagero de espaço"):
  // o "já fechado" (pede o toque) > o "em envio" > o "confirmada" (some sozinho). O texto inteiro vai no aviso e no title.
  var nF=retiradasFechadas.length, nE=retiradasScan.length;
  var txt=nF?'⚠ '+nF+' já fechado'+(nF>1?'s':''):(nE?'↩ '+nE+' em envio':(Date.now()<_retiradaConfirmadaAte?'✓ confirmada':''));
  var cor=nF?'rd':(nE?'am':'gr');
  el.style.display=txt?'inline-block':'none';
  el.textContent=txt;
  el.style.background='var(--'+cor+'2)'; el.style.color='var(--'+cor+')'; el.style.borderColor='var(--'+cor+'3)';
  el.style.cursor=nF?'pointer':'default';
  el.title=nF?'Toque pra ver: '+nF+' pacote(s) que já estavam fechados em lote em outro aparelho quando a sua retirada chegou'+(nE?' (e '+nE+' retirada(s) ainda em envio)':'')
    :(nE?nE+' retirada(s) de bipe em envio: esperando o servidor confirmar':(txt?'Retirada confirmada: o servidor guardou':''));
}
function horaDoLote(lote){   // 'lote_<mkt>_<ms>' → "HH:MM" (o que não tem a hora: '')
  var t=String(lote||''), ms=Number(t.slice(t.lastIndexOf('_')+1));
  if(!(ms>0)) return '';
  try{ return new Date(ms).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}); }catch(e){ return ''; }
}
function verRetiradasFechadas(){
  if(!retiradasFechadas.length||typeof openModal!=='function') return;
  if(document.querySelector&&document.querySelector('[data-retiradas-fechadas]')) return;   // o aviso já está aberto (o que chegou depois fica na etiqueta)
  var ate=Date.now();   // o "Entendi" vale pro que ESTE aviso mostrou — o que chegar depois continua avisando
  var esc=function(v){ return String(v==null?'':v).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); };
  var n=retiradasFechadas.length;
  // (o quadro é estreito também no notebook, e o botão é do tamanho do texto: "sem exagero de espaço")
  openModal('<div style="padding:20px;max-width:440px;margin:0 auto" data-retiradas-fechadas="1">'+
    '<div style="font-size:16px;font-weight:800;color:var(--rd);margin-bottom:8px">⚠ '+n+(n>1?' pacotes NÃO retirados':' pacote NÃO retirado')+'</div>'+
    '<div style="font-size:13px;color:var(--tm);margin-bottom:10px">Quando a sua retirada chegou, o lote já tinha sido <b>fechado em outro aparelho</b> com '+(n>1?'eles. Constam':'ele. Consta')+' em <b>lote fechado</b> (confira no Bling se foi despachado):</div>'+
    retiradasFechadas.map(function(a){ var h=horaDoLote(a.lote); return '<div style="font-family:var(--mono);font-size:15px;font-weight:700;color:var(--rd);padding:6px 0;border-bottom:1px solid var(--b1)">• '+esc(a.numero)+(h?' <span style="font-size:11px;font-weight:400;color:var(--tm)">lote fechado às '+esc(h)+'</span>':'')+'</div>'; }).join('')+
    '<div style="font-size:12px;color:var(--tm);margin-top:10px">Se o pacote NÃO foi no carro, avise o responsável.</div>'+
    '<div style="text-align:right;margin-top:14px"><button onclick="entendiRetiradasFechadas('+ate+')" style="padding:10px 26px;background:var(--rd);color:#fff;border:none;border-radius:8px;font-weight:800;font-size:14px;cursor:pointer">Entendi</button></div>'+
    '</div>');
}
function entendiRetiradasFechadas(ate){
  retiradasFechadas=retiradasFechadas.filter(function(a){ return Number(a&&a.em)>Number(ate); });   // fica só o que chegou depois
  sv('expv5_retiradas_fechadas',retiradasFechadas);
  if(typeof closeTopModal==='function') closeTopModal();
  mostrarRetiradas();
}
// O celular suspenso logo depois do toque: o envio da hora é keepalive (sai mesmo com a tela apagada); e se não saiu (sem
// rede, o sistema congelou a página antes), a intenção guardada vai assim que a tela ou a rede voltam — sem esperar o ciclo
// de 30 s, que o navegador atrasa (ou para) com a tela apagada.
if(typeof document!=='undefined'&&document.addEventListener) document.addEventListener('visibilitychange',function(){ publicarRetiradas(); });
if(typeof window!=='undefined'&&window.addEventListener){
  window.addEventListener('pagehide',function(){ publicarRetiradas(); });
  window.addEventListener('pageshow',function(){ publicarRetiradas(); });
  window.addEventListener('online',function(){ publicarRetiradas(); });
}

// 16/12/2026 (auditoria do Codex A218: "O aparelho dá por confiável uma resposta HTTP de erro"): só é download a resposta 200
// com as listas do servidor. Antes um 503 (ou um objeto de erro) virava "baixou": as listas que faltavam viravam vazias,
// `baseConfiavel` ligava (a base antiga do aparelho ia pro servidor), a busca no Bling seguia e o histórico ficava marcado como
// completo. Agora status fora de 2xx, corpo que não é objeto, lista que falta ou sem dizer o escopo = falhou (cb(false)) — e
// nada é mexido. O escopo vai junto: só é histórico INTEIRO a resposta que diz `completo: true`.
function respostaSyncValida(d){
  return !!d && typeof d==='object' && !Array.isArray(d)
    && Array.isArray(d.packages) && Array.isArray(d.scans) && Array.isArray(d.removidos) && Array.isArray(d.retirados)
    && typeof d.completo==='boolean';
}
// (PR #49, Codex) adotou a coleta de OUTRO aparelho: a marca da proteção daqui (protegidoDespacho, 09) é do evento antigo — vale a
// do servidor (a coleta de verdade não tem). Sem isso, a invalidação do lote antigo desfazia a coleta nova.
function adotarMarcaProtecao(lp,sp){
  if(sp&&sp.protegidoDespacho) lp.protegidoDespacho=sp.protegidoDespacho; else delete lp.protegidoDespacho;
}
// ═══ A VERSÃO DO PACOTE QUE VALE — UMA DECISÃO SÓ (19/12/2026 — auditoria do Codex A219: "um download atrasado troca o estado
// mais recente e herda a hora dele") ═══
// O download decidia o estado do pacote em DUAS passagens: a 1ª promovia o pendente daqui a coletado/problema (o estado e a
// hora de exibição do servidor — sem o instante `colTs`, e sem olhar o dia); a 2ª comparava os instantes com o estado já
// trocado. O pacote ficava com o estado de uma versão e a hora de outra, e o envio seguinte levava a decisão ANTIGA com o
// instante NOVO — que ganhava o desempate no servidor. E o pendente de HOJE (o pedido voltou pra Verificado: ciclo novo)
// virava "coletado" pela coleta de ONTEM que o servidor ainda tinha: sumia da lista de quem ia despachar.
// Agora a versão é resolvida UMA vez, com a mesma régua do servidor (server.js › mesclarPacote), e o que vale é copiado
// INTEIRO — estado, dia, hora, instante e observação:
//   · dias diferentes = ciclos diferentes: vale o mais novo (o de hoje não é desfeito pela coleta de ontem);
//   · mesmo dia: a transição mais RECENTE (`colTs`) — o pacote devolvido a pendente depois da coleta continua pendente;
//   · sem instante (ou no empate): pendente < problema < coletado.
// → true = vale a versão do servidor
function versaoDoServidorVale(lp,sp){
  var dL=lp.date||'', dS=sp.date||'';
  if(dL&&dS&&dL!==dS) return dS>dL;
  var tL=Number(lp.colTs)||0, tS=Number(sp.colTs)||0;
  if(tL!==tS) return tS>tL;
  var ordem={pendente:0,problema:1,coletado:2};
  return (ordem[sp.status]||0)>(ordem[lp.status]||0);
}
function adotarVersaoDoServidor(lp,sp){
  lp.status=sp.status; if(sp.date) lp.date=sp.date;
  lp.colT=sp.colT||null; lp.colTs=sp.colTs||0; lp.obs=sp.obs||'';
  adotarMarcaProtecao(lp,sp);
}
function loadFromServer(cb, completo){
  // Por padrão baixa só a janela recente. O histórico inteiro só vem quando a tela
  // de Histórico pede (completo=true) — antes vinha em TODO ciclo de 30s.
  apiFetch('/sync/data' + (completo ? '?full=1' : ''))
  .then(function(r){ if(!r||!r.ok) throw new Error('sync/data HTTP '+(r&&r.status)); return r.json(); })
  .then(function(d){
    if(!respostaSyncValida(d)) throw new Error('sync/data: resposta sem as listas do servidor');
    var serverPkgs=d.packages||[];
    var serverScans=d.scans||[];
    var _lim=new Date(); _lim.setDate(_lim.getDate()-SYNC_DIAS);
    var limiteHistorico=_lim.toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'});

    // Merge packages: server tem prioridade para campos que o cliente pode não ter
    if(serverPkgs.length>0){
      var localMap={};
      packages.forEach(function(p){localMap[p.blingId]=p;});
      serverPkgs.forEach(function(sp){
        if(localMap[sp.blingId]){
          // Pega campos do servidor se mais completos
          if(sp.codigosBip&&sp.codigosBip.length&&!(localMap[sp.blingId].codigosBip&&localMap[sp.blingId].codigosBip.length)) localMap[sp.blingId].codigosBip=sp.codigosBip;
          /* PR #46 (Codex, A207): os volumes que outro aparelho descobriu valem aqui também — a exigência de bipar cada volume não
             pode depender de este aparelho consultar o Bling de novo */
          if(sp.qtdVolumes>1&&!(localMap[sp.blingId].qtdVolumes>1)){ localMap[sp.blingId].qtdVolumes=sp.qtdVolumes; localMap[sp.blingId].volumes=Array.isArray(sp.volumes)?sp.volumes:[]; }
          if(sp.numLoja&&!localMap[sp.blingId].numLoja) localMap[sp.blingId].numLoja=sp.numLoja;
          // (20/12, A230) NF, chave e rastreio: completa o que falta, como antes — mas a referência que o histórico (daqui
          // ou do servidor) diz SUPERADA não volta, e a cópia velha deste aparelho dá lugar à troca que outro aparelho leu
          refsMesclar(localMap[sp.blingId], localMap[sp.blingId], sp, false);
          { var lm=localMap[sp.blingId];   // (Codex #65) a marca de nota incompleta acompanha a referência adotada
            if(refNorm(lm.nf)!==''&&refNorm(lm.nfChave)==='') lm.nfIncompleta=true; else if(refNorm(lm.nf)!==''&&refNorm(lm.nfChave)!=='') delete lm.nfIncompleta; }
          // (19/12, A219) o ESTADO não é decidido aqui: esta passagem só completa os campos de identificação (NF, rastreio,
          // volumes). Quem decide estado, dia, hora e observação é a passagem única lá embaixo (versaoDoServidorVale) —
          // completar o rastreio ou a NF não pode desfazer a volta do pacote pra pendente.
        } else if(!completo && sp.date && sp.date < limiteHistorico){
          // Mais antigo que a janela: IGNORA. O servidor guarda o histórico e não
          // apaga o que não veio (merge por pedido), então o celular não precisa
          // carregar nem devolver dias antigos — era isso que inchava cada
          // sincronização (chegou a 6.656 pacotes por envio).
        } else {
          // Pacote do servidor que não está local — adiciona.
          // CORRIGIDO (11/08): antes só adicionava os de HOJE, então um aparelho
          // sem cache ficava só com os de hoje e, ao republicar, apagava o
          // histórico do servidor. Agora incorpora a janela de 45 dias (mesma
          // retenção dos scans) — sem crescer o localStorage indefinidamente,
          // o que faria sv() estourar a cota e parar de salvar em silêncio.
          packages.push(sp);
          if(typeof invalidarIndicePkgs==='function') invalidarIndicePkgs();
        }
      });
      sv('expv5_pkgs',packages);
    }

    // 13/12 (Codex #40): bipes RETIRADOS em outro aparelho — o 1º passo, ANTES de juntar os bipes do servidor: a
    // cópia velha daqui sai (03 › tirarBipesRetirados). Com ela aqui, o merge abaixo (por chave) descartava o bipe
    // NOVO do mesmo pacote no mesmo minuto e a versão já fechada em lote. Servidor antigo (sem o campo): nada muda.
    var retiradosFora=[];
    if(Array.isArray(d.retirados)&&d.retirados.length){
      try{ retiradosFora=tirarBipesRetirados(d.retirados); }catch(eR){ console.warn('⚠ retiradas:',eR&&eR.message); }
    }

    // Merge scans: adiciona scans do servidor que não existem localmente
    if(serverScans.length>0){
      // (Codex #42, 7ª revisão) o lote que este aparelho já tem: as recusas que o servidor sabe e este não se somam aqui (09 › juntarRecusasDoLote)
      try{
        var lotesAqui={}, juntou=false;
        scans.forEach(function(s){ if(s&&s.tipo==='lote') lotesAqui[s.id]=s; });
        serverScans.forEach(function(L){ if(L&&L.tipo==='lote'&&lotesAqui[L.id]&&juntarRecusasDoLote(lotesAqui[L.id],L)) juntou=true; });
        if(juntou) console.log('📥 recusas de lote vindas do servidor juntadas aqui');
      }catch(eJ){ console.warn('⚠ recusas do lote:',eJ&&eJ.message); }
      // 28/12/2026 (auditoria do Codex A196) o bipe que este aparelho tem ABERTO (ou fechou em outro lote) e o servidor tem fechado: o
      // vínculo do servidor entra ANTES de juntar — a comparação por chave, abaixo, "já tinha" o minuto e jogava o vínculo fora
      try{
        var fechadosLa=[], meus={}, retidosEm={};
        scans.forEach(function(s){ if(s&&s.tipo!=='lote') meus[scanIdOf(s)]=s; });
        serverScans.forEach(function(L){ if(L&&L.tipo==='lote'&&Array.isArray(L.retidos)) retidosEm[L.id]=L.retidos.map(String); });
        serverScans.forEach(function(s){
          if(!s||s.tipo==='lote'||!s.loteId) return;
          var id=scanIdOf(s), m=meus[id], rt=retidosEm[s.loteId]||[];
          if(!m||m.loteId===s.loteId) return;
          // (o lote de lá só RETEVE o pacote com problema: quem entrega pode ser este aparelho — aberto aqui, continua na coleta; fechado
          // aqui, o envio daqui decide. Codex #92: valia só pro fechado, e o aberto saía da coleta que ia entregá-lo)
          if(rt.indexOf(numeroDoBipe(m))!==-1||rt.indexOf(String(m.etiqueta))!==-1) return;
          fechadosLa.push({id:id,lote:String(s.loteId)});
        });
        if(fechadosLa.length){
          var ad=adotarLoteDoServidor(fechadosLa);
          if(ad.abertos.length) toast('↩ '+jaFechadosEmOutro(ad.abertos)+' desta coleta','warn');
        }
      }catch(eF){ console.warn('⚠ bipes fechados em outro aparelho:',eF&&eF.message); }
      var localIds={};
      scans.forEach(function(s){
        var key=(s.tipo==='lote'?s.id:s.etiqueta+'_'+s.date+'_'+s.time);
        localIds[key]=true;
      });
      var novos=serverScans.filter(function(s){
        var key=(s.tipo==='lote'?s.id:s.etiqueta+'_'+s.date+'_'+s.time);
        if(localIds[key]) return false;
        // Não ressuscita scans removidos NESTE aparelho (cancelar/fechar/expirar) —
        // fecha a janela de corrida em que o servidor ainda não processou a remoção.
        // (A203) pela IDENTIDADE do bipe: o bipe NOVO do mesmo pacote e minuto (outro ts) entra
        if(s.tipo!=='lote' && removedScanIds.indexOf(scanIdOf(s))!==-1) return false;
        // (A203, Codex #56) A MIGRAÇÃO: a remoção anotada pela tela ANTIGA (só a chave) que ainda não chegou ao servidor continua
        // barrando o bipe dela aqui — senão ele voltava no primeiro download depois de atualizar, ia junto no envio seguinte
        // (o servidor não tira o bipe que o próprio envio traz) e a limpeza se perdia. Não é pra sempre: a lista antiga esvazia
        // quando o servidor confirma (`chaves_atendidas`, syncToServer) e nenhuma chave nova entra nela.
        if(s.tipo!=='lote' && removedScanKeys.indexOf(scanKeyOf(s))!==-1) return false;
        return true;
      });
      if(novos.length>0){
        // Veio DO servidor, logo o servidor já tem: nasce marcado. Sem isso, abrir
        // Histórico/Dia trazia milhares de bipes antigos que o app devolveria no
        // envio seguinte — justamente a carga pesada que estamos eliminando.
        novos.forEach(function(x){ x._sv=1; });
        scans=scans.concat(novos);
        console.log('📥 '+novos.length+' scans novos do servidor (incluindo lotes)');
      }
      // Dedup local por etiqueta+date (re-bipagem): prefere o que tem loteId, senão o mais recente.
      // APENAS local — NÃO sincroniza aqui (o servidor já faz o próprio dedup no merge).
      var dM={};
      scans.forEach(function(s){
        if(!s) return;
        if(s.tipo==='lote') return;
        var k2=s.etiqueta+'_'+s.date;
        var cur=dM[k2];
        if(!cur) dM[k2]=s;
        else if(s.loteId&&!cur.loteId) dM[k2]=s;
        else if(!s.loteId&&cur.loteId){/* mantém cur */}
        else if((s.ts||0)>(cur.ts||0)) dM[k2]=s;
      });
      // Filtra preservando a ORDEM original do array (restauração depende do índice 0 = mais novo)
      var antes=scans.length;
      scans=scans.filter(function(s){
        if(!s) return false;
        if(s.tipo==='lote') return true;
        return dM[s.etiqueta+'_'+s.date]===s; // só mantém o vencedor de cada chave
      });
      if(scans.length!==antes){
        console.log('🧹 Dedup local: '+(antes-scans.length)+' scans duplicados removidos da exibição');
      }
      svScans();
    }
    // Merge packages: o estado de cada pacote que existe aqui e no servidor — a versão que vale, resolvida UMA vez e copiada
    // inteira (versaoDoServidorVale / adotarVersaoDoServidor, acima — A219). Vale pra qualquer dia (antes, a comparação dos
    // instantes só olhava os pacotes de hoje, e o resto ficava com a promoção cega da 1ª passagem).
    if(serverPkgs.length>0){
      var localPkgMap={};
      packages.forEach(function(p){localPkgMap[p.blingId]=p;});
      serverPkgs.forEach(function(sp){
        var lp=localPkgMap[sp.blingId];
        if(!lp) return;
        if(versaoDoServidorVale(lp,sp)) adotarVersaoDoServidor(lp,sp);
        if(sp.urgente===true) lp.urgente=true;   // FLEX detectado por outro aparelho
      });
      sv('expv5_pkgs',packages);
    }

    // Atualiza indicador de quem está fazendo expedição
    if(d.activeUsers) renderActiveUsers(d.activeUsers);
    // 28/11: pedidos cancelados no Bling (trava da bipagem e do fechamento do lote)
    if(typeof aplicarCancelados==='function'){ try{ aplicarCancelados(d); }catch(eC){ console.warn('⚠ cancelados:',eC&&eC.message); } }
    // Lápides do servidor: pedido removido lá some daqui também, senão este
    // celular continuaria mostrando (e deixando bipar) um pedido que já saiu.
    // FORA do if de serverPkgs: quando a remoção zera a lista, o servidor devolve
    // packages vazio COM a lápide, e o tratamento não podia ser pulado.
    if(Array.isArray(d.removidos)&&d.removidos.length){
      var tomb={}; d.removidos.forEach(function(id){tomb[String(id)]=true;});
      var antesT=packages.length;
      packages=packages.filter(function(p){
        return !(tomb[String(p.blingId)] && p.status==='pendente' && colSession.indexOf(p.etiqueta)===-1);
      });
      if(packages.length!==antesT){
        console.log('👻 '+(antesT-packages.length)+' removido(s) no servidor saíram daqui também');
        sv('expv5_pkgs',packages);
      }
    }
    // 13/12: bipes RETIRADOS em outro aparelho — o 2º passo, DEPOIS de juntar (e antes de publicar): o pacote que
    // ficou sem bipe aberto deste usuário sai do lote em andamento daqui, com o aviso (03 › acertarLoteDepoisDaRetirada).
    if(retiradosFora.length){
      try{ acertarLoteDepoisDaRetirada(retiradosFora); }catch(eR2){ console.warn('⚠ retiradas (lote):',eR2&&eR2.message); }
    }
    // (A220, PR #48 — Codex) o pedido do despacho guardado aqui que o servidor trouxe como pendente: fica coletado
    if(typeof protegerDespachosGuardados==='function' && protegerDespachosGuardados()) sv('expv5_pkgs',packages);
    baseConfiavel = true;  // a partir daqui é seguro publicar
    if(cb) cb(true, d.completo===true);   // baixou com sucesso (e se veio o histórico inteiro — A218)
  })
  .catch(function(e){ console.warn('⚠ loadFromServer: '+((e&&e.message)||e)+' — base local fica pendente (não publica)'); if(cb) cb(false, false); });   // falhou: quem chamou decide
}

function renderActiveUsers(activeUsers){
  var outros=activeUsers.filter(function(u){
    return u.user!==currentUser&&u.mkt&&(Date.now()-u.ts)<1800000; // ativo nos últimos 2min
  });
  var banner=document.getElementById('activeBanner');
  if(!banner) return;
  if(outros.length>0){
    var html=outros.map(function(u){
      var info=MKT[u.mkt]||{icon:'📦',n:u.mkt};
      return '👤 '+u.user+' está expedindo '+info.icon+' '+info.n;
    }).join(' · ');
    banner.textContent=html;
    banner.style.display='block';
  } else {
    banner.style.display='none';
  }
}

// ═══ INIT ═══
function initApp(){
  packages=ld('expv5_pkgs',[]); scans=ld('expv5_scans',[]);

  // AQUI, e não no carregamento do arquivo: em 02-state.js `packages` e `scans`
  // nascem vazios e só são preenchidos nesta linha acima. Rodando antes, a poda e
  // a migração operavam sobre arrays vazios e não faziam nada.
  (function(){
    try{
      var l=new Date(); l.setDate(l.getDate()-SYNC_DIAS);
      var lim=l.toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'});
      // Poda o cache de pacotes: o servidor guarda o histórico e o devolve sob
      // demanda, então o aparelho não precisa carregar milhares de registros.
      var antes=packages.length;
      packages=packages.filter(function(p){ return !p.date || p.date >= lim; });
      if(packages.length!==antes){
        sv('expv5_pkgs',packages);
        console.log('🧹 cache podado: '+antes+' → '+packages.length+' pacotes (janela de '+SYNC_DIAS+' dias)');
      }
      // Migração única: a versão anterior guardava as confirmações numa lista
      // separada. Sem trazer essa informação para o campo `_sv`, o aparelho
      // reenviaria todo o histórico no primeiro envio depois de atualizar.
      var antigos = ld('expv5_scans_confirmados', null);
      if(antigos && antigos.length){
        var mapa={}; antigos.forEach(function(k){ mapa[k]=true; });
        var n=0;
        scans.forEach(function(x){ if(!x._sv && mapa[scanKeyOf(x)]){ x._sv=1; n++; } });
        if(n) svScans();
        try{ localStorage.removeItem('expv5_scans_confirmados'); }catch(e){}
        console.log('🔁 migração: '+n+' bipe(s) marcados como já sincronizados');
      }
    }catch(e){ console.warn('poda/migração:', e.message); }
  })();
  
  // ═══ PEDIDOS PENDENTES DE DIAS ANTERIORES → APARECEM HOJE ═══
  // Se ainda está pendente (não foi bipado), atualiza date para hoje
  // Assim aparece na tela de expedição atual
  var hoje = todayStr();
  var atualizados = 0;
  packages.forEach(function(p){
    if(p.status === 'pendente' && p.date && p.date !== hoje){
      p.date = hoje;
      atualizados++;
    }
  });
  if(atualizados > 0){
    sv('expv5_pkgs', packages);
    console.log('📦 '+atualizados+' pedidos pendentes de dias anteriores atualizados para hoje');
  }
  
  // Limpa valores incorretos no localStorage
  var cleaned=false;
  packages.forEach(function(p){
    if(p.numeracao&&String(p.numeracao).toLowerCase().indexOf('object')!==-1){
      p.numeracao=''; cleaned=true;
    }
    if(p.numLoja&&String(p.numLoja).toLowerCase().indexOf('object')!==-1){
      p.numLoja=''; cleaned=true;
    }
    // Remove urgente indevido de TODOS os pedidos (não só Shopee)
    // Só é urgente se o serviço contém uma das FLEX_KEYWORDS
    if(p.urgente){
      var svcLow=(p.servico||'').toLowerCase();
      var validFlex=FLEX_KEYWORDS.some(function(f){return svcLow.indexOf(f)!==-1;});
      if(!validFlex){
        p.urgente=false;
        console.log('🧹 Removendo urgente indevido: #'+p.numero+' mkt='+p.mkt+' servico='+(p.servico||'vazio'));
        cleaned=true;
      }
    }
  });
  if(cleaned){sv('expv5_pkgs',packages); console.log('🧹 localStorage limpo');}
  document.getElementById('userChip').textContent='👤 '+currentUser;
  if(typeof mostrarDespachosPendentes==='function') mostrarDespachosPendentes();   // (A220) o despacho guardado aparece mesmo sem rede
  publicarRetiradas();   // (A197) a retirada guardada sem recibo (o app fechou ou a tela apagou antes): vai agora, e a tela diz
  enviarFotosPendentes();   // (A221) as fotos guardadas no aparelho (até de antes de recarregar)
  renderMktGrid(); updateBadge();
  // 1. BAIXA o servidor PRIMEIRO e faz o merge (ordem corrigida em 11/08).
  //    Antes o app enviava a lista local antes de baixar: um celular guardado há
  //    dias publicava sua base antiga por cima do que os outros já tinham feito.
  //    Agora ele só envia DEPOIS de saber o que existe no servidor.
  loadFromServer(function(okDownload){
    // Só publica a base local se o download REALMENTE aconteceu. Se o GET falhou,
    // enviar agora publicaria uma lista possivelmente incompleta sobre o servidor.
    if(okDownload && (packages.length>0||scans.length>0)){
      syncToServer();
      console.log('📤 initApp: enviando '+packages.length+' pacotes e '+scans.length+' scans ao servidor (após merge)');
    } else if(!okDownload){
      console.warn('⚠ initApp: download do servidor falhou — NÃO enviando a base local agora');
    }
    renderMktGrid(); updateBadge();
    // Só busca no Bling se o download do servidor deu certo. Se falhou, a lista
    // local pode estar incompleta — e o pull manda syncToServer(true), que passa
    // por cima do freio e apagaria o histórico do servidor. O pull periódico
    // (a cada 10 min) tenta de novo quando o servidor voltar.
    if(okDownload){
      if(typeof retomarDespachosPendentes==='function') retomarDespachosPendentes();   // (A220) o despacho guardado sem recibo (até de ontem)
      setTimeout(pullFromBling,1200);
    } else {
      console.warn('⚠ initApp: pull do Bling adiado — servidor não respondeu ao download inicial');
    }
    // 3. Restaura sessão de coleta se o app recarregou no meio de uma bipagem
    // (ex: funcionário esbarrou no celular). Precisa dos packages já carregados.
    if(typeof restaurarSessaoColeta==='function'){
      setTimeout(restaurarSessaoColeta, 300);
    }
  });

  // Auto-sync a cada 30s — envia E recebe dados entre dispositivos.
  // ANTES eram DOIS setInterval de 30s: este e um segundo que só redesenhava o
  // Histórico. Com o app ocioso os dois disparavam juntos, dobrando download,
  // merge e gravação sem trazer nada novo — compensação órfã achada na auditoria
  // de 09/09. O redesenho do Histórico passou pra cá, no mesmo download.
  setInterval(function(){
    syncToServer();
    loadFromServer(function(okS){
      if(okS && typeof retomarDespachosPendentes==='function') retomarDespachosPendentes();   // (A220) reenvia o despacho guardado
      enviarFotosPendentes();   // (A221) e as fotos guardadas
      renderMktGrid(); updateBadge();
      if(activeMkt) renderPkgList();
      if(!activeMkt && document.getElementById('pageHist').style.display!=='none'){
        // Não recolhe um card que o operador esteja lendo. Cobre os 3 tipos:
        // marketplace (margin-top:10px), lote (lote-pkgs-*) e lote do histórico (lh_*).
        var temCardAberto=false;
        var divs=document.querySelectorAll('#pageHist div[id]');
        for(var i=0;i<divs.length;i++){
          var d=divs[i];
          var ehExp=(d.id.indexOf('lote-pkgs-')===0)||(d.id.indexOf('lh_')===0)||(d.style.marginTop==='10px');
          if(ehExp && d.style.display==='block'){ temCardAberto=true; break; }
        }
        if(!temCardAberto) renderHistorico();
      }
    });
  }, 30000);

  // Auto-busca Bling a cada 10 minutos silenciosamente
  // Não executa se já tiver uma busca em andamento ou se estiver bipando
  setInterval(function(){
    var btn=document.getElementById('syncBtn');
    if(btn&&!btn.disabled&&!activeMkt){
      console.log('🔄 Auto-busca Bling (10min)...');
      pullFromBling();
    }
  }, 10*60*1000);
}

(function(){
  sessionToken=ld('expv5_session','');
  currentUser=ld('expv5_user','');
  var loginTime=ld('expv5_login_time',0);
  var within24h=loginTime&&(Date.now()-loginTime<24*60*60*1000);
  if(sessionToken&&within24h){
    // Verifica com o servidor se a sessão ainda é válida antes de auto-logar
    // (após redeploy do Render, sessões em memória são perdidas)
    fetch('/me',{headers:{'x-session-token':sessionToken}})
    .then(function(r){
      if(r.ok){
        document.getElementById('loginScreen').style.display='none';
        document.getElementById('appWrap').classList.add('show');
        initApp();
      } else {
        // Sessão inválida no servidor — mostra login
        sv('expv5_session',''); sv('expv5_user',''); sv('expv5_login_time',0);
        sessionToken=''; currentUser='';
        // Não força focus — usuário pode já estar digitando
      }
    })
    .catch(function(){
      // Erro de rede — tenta mesmo assim
      document.getElementById('loginScreen').style.display='none';
      document.getElementById('appWrap').classList.add('show');
      initApp();
    });
    return;
  }
  sv('expv5_session',''); sv('expv5_user',''); sv('expv5_login_time',0);
  // Não força focus — evita roubar foco de outro campo
})();

// (16/12/2026, A221/A222) a foto que não está no Supabase pode estar no disco do servidor (ele ainda não reenviou): pede ao
// servidor pela chave DO BIPE (data-key) — antes tentava de novo o Supabase com a chave antiga (etiqueta + dia)
function onScanImgError(img){
  if(!img.dataset.tried){
    img.dataset.tried='1';
    var key=img.dataset.key;
    if(!key){ img.style.opacity='.15'; return; }
    getPhotoFromServer(key,function(src){ if(src) img.src=src; else img.style.opacity='.15'; });
  } else {
    img.style.opacity='.15';
  }
}
