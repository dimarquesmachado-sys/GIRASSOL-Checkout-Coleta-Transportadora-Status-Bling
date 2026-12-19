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
    // Supabase retorna URL pública; memória retorna base64
    cb(d.url||d.photo||null);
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
var ultimosIdsBling = [];   // IDs que a última busca no Bling devolveu
// (obsoleto desde o merge por pedido no servidor — mantido vazio só para não
// quebrar referências antigas; nada mais o preenche nem o envia)
var packagesHistorico = [];
function syncToServer(confirmadoPeloBling){
  if(!baseConfiavel){
    console.warn('⚠ syncToServer ignorado: ainda não houve download bem-sucedido do servidor');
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
  var removidosEnviados = confirmadoPeloBling ? pkgsRemovidos.slice(0, 500) : [];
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
    body: JSON.stringify({ packages: pkgHoje, confirmado: !!confirmadoPeloBling,
                           removidos: removidosEnviados, idsBling: ultimosIdsBling })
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
    }).catch(function(){});
    marcarSincronizados(scanPend);   // o servidor confirmou: não reenviar mais
    if(retiradasEnviadas.length){
      retiradasScan = retiradasScan.filter(function(id){ return retiradasEnviadas.indexOf(id) === -1; });
      sv('expv5_retiradas', retiradasScan);
    }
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
function loadFromServer(cb, completo){
  // Por padrão baixa só a janela recente. O histórico inteiro só vem quando a tela
  // de Histórico pede (completo=true) — antes vinha em TODO ciclo de 30s.
  apiFetch('/sync/data' + (completo ? '?full=1' : ''))
  .then(function(r){ if(!r||!r.ok) throw new Error('sync/data HTTP '+(r&&r.status)); return r.json(); })
  .then(function(d){
    if(!respostaSyncValida(d)) throw new Error('sync/data: resposta sem as listas do servidor');
    var serverPkgs=d.packages||[];
    var serverScans=d.scans||[];
    var today=todayStr();
    var _lim=new Date(); _lim.setDate(_lim.getDate()-SYNC_DIAS);
    var limiteHistorico=_lim.toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'});

    // Merge packages: server tem prioridade para campos que o cliente pode não ter
    if(serverPkgs.length>0){
      var localMap={};
      packages.forEach(function(p){localMap[p.blingId]=p;});
      serverPkgs.forEach(function(sp){
        if(localMap[sp.blingId]){
          // Pega campos do servidor se mais completos
          if(sp.nf&&!localMap[sp.blingId].nf) localMap[sp.blingId].nf=sp.nf;
          if(sp.nfChave&&!localMap[sp.blingId].nfChave) localMap[sp.blingId].nfChave=sp.nfChave;
          if(sp.numeracao&&!localMap[sp.blingId].numeracao) localMap[sp.blingId].numeracao=sp.numeracao;
          if(sp.codigosBip&&sp.codigosBip.length&&!(localMap[sp.blingId].codigosBip&&localMap[sp.blingId].codigosBip.length)) localMap[sp.blingId].codigosBip=sp.codigosBip;
          /* PR #46 (Codex, A207): os volumes que outro aparelho descobriu valem aqui também — a exigência de bipar cada volume não
             pode depender de este aparelho consultar o Bling de novo */
          if(sp.qtdVolumes>1&&!(localMap[sp.blingId].qtdVolumes>1)){ localMap[sp.blingId].qtdVolumes=sp.qtdVolumes; localMap[sp.blingId].volumes=Array.isArray(sp.volumes)?sp.volumes:[]; }
          if(sp.numLoja&&!localMap[sp.blingId].numLoja) localMap[sp.blingId].numLoja=sp.numLoja;
          // Servidor diz coletado e local diz pendente: atualiza local — (PR #49, Codex) menos quando o pendente daqui é MAIS
          // RECENTE (a liberação da proteção / a recusa voltam pra pendente com o colTs da hora): a mesma regra do servidor
          var pendMaisNovo=(Number(localMap[sp.blingId].colTs)||0)>(Number(sp.colTs)||0);
          if(sp.status==='coletado'&&localMap[sp.blingId].status==='pendente'&&!pendMaisNovo){
            localMap[sp.blingId].status=sp.status;
            localMap[sp.blingId].colT=sp.colT;
            localMap[sp.blingId].obs=sp.obs;
          }
          // Servidor diz problema e local diz pendente: atualiza local
          if(sp.status==='problema'&&localMap[sp.blingId].status==='pendente'&&!pendMaisNovo){
            localMap[sp.blingId].status=sp.status;
            localMap[sp.blingId].colT=sp.colT;
            localMap[sp.blingId].obs=sp.obs;
          }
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
    // Merge packages: atualiza status dos pacotes que foram coletados em outro dispositivo
    if(serverPkgs.length>0){
      var today=todayStr();
      var localPkgMap={};
      packages.forEach(function(p){localPkgMap[p.blingId]=p;});
      serverPkgs.forEach(function(sp){
        if(localPkgMap[sp.blingId]&&sp.date===today){
          var lp=localPkgMap[sp.blingId];
          // Ciclo NOVO (o servidor tem data mais recente): adota por inteiro. Sem
          // isso o colTs da coleta antiga daqui segurava o pedido como coletado.
          if(sp.date && lp.date && sp.date > lp.date){
            lp.status=sp.status; lp.date=sp.date; lp.colT=sp.colT||null;
            lp.colTs=sp.colTs||0; lp.obs=sp.obs||'';
            adotarMarcaProtecao(lp,sp);
            if(sp.urgente===true) lp.urgente=true;
            return;
          }
          // Quem tem a coleta mais RECENTE vence (mesma regra do servidor). O
          // ranking fixo antigo fazia 'coletado' ganhar sempre de 'problema',
          // então uma correção feita em outro celular nunca chegava aqui.
          var tL=lp.colTs||0, tS=sp.colTs||0;
          if(tL||tS){
            if(tS>tL){ lp.status=sp.status; lp.colT=sp.colT; lp.colTs=sp.colTs; lp.obs=sp.obs||''; adotarMarcaProtecao(lp,sp); }
          } else {
            var ordem={pendente:0,problema:1,coletado:2};
            if((ordem[sp.status]||0)>(ordem[lp.status]||0)){ lp.status=sp.status; lp.colT=sp.colT; adotarMarcaProtecao(lp,sp); }
          }
          if(sp.urgente===true) lp.urgente=true;   // FLEX detectado por outro aparelho
        }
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
