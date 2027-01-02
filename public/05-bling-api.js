// ═══ BLING — busca rastreio FLEX ═══
// Captura os números longos (número de envio/shipment, pack_id) do pedido do Bling,
// pra o matching reconhecer o QR e o código de barras da etiqueta ML.
// Ex: QR do ML = {"id":"47384104092","t":"lm"} — o "47384104092" precisa estar guardado.
// Pega só de campos de envio/loja (transporte, numeroPedidoLoja) — evita CPF/telefone do contato.
// 16/12/2026 (auditoria do Codex A206): antes a extração varria o JSON INTEIRO do transporte atrás de qualquer grupo de 10 a 16
// dígitos — um identificador interno virava código de bipe, e os 16 primeiros dígitos de um número maior também. Agora só
// valem os campos de REFERÊNCIA (rastreio/numeração do volume, número de envio, o número do pedido na loja) e só o VALOR
// INTEIRO, quando ele é um número de 10 a 16 dígitos — nunca um pedaço de outro.
var CAMPOS_REF_BIP=/^(numeracao|codigoRastreamento|rastreio|rastreamento|codigoRastreio|numeroEnvio|shipment|shipmentId|shipment_id|packId|pack_id|numeroPedidoLoja|numeroLoja|numeroloja)$/i;
function capturarCodigosBip(order){
  if(!order) return [];
  var out=[];
  function ver(v,k){
    if(v==null||typeof v==='object'||!CAMPOS_REF_BIP.test(k)) return;
    var s=String(v).replace(/\s/g,'');
    if(/^\d{10,16}$/.test(s)&&out.indexOf(s)===-1) out.push(s);
  }
  function andar(o,prof){
    if(!o||typeof o!=='object'||prof>4) return;
    for(var k in o){ if(!Object.prototype.hasOwnProperty.call(o,k)) continue;
      if(o[k]&&typeof o[k]==='object') andar(o[k],prof+1); else ver(o[k],k); }
  }
  try{
    andar(order.transporte||null,0);
    ver(order.numeroPedidoLoja,'numeroPedidoLoja'); ver(order.numeroLoja,'numeroLoja'); ver(order.numeroloja,'numeroloja');
  }catch(e){}
  return out;
}
// 16/12/2026 (auditoria do Codex A207): a venda com MAIS DE UM VOLUME saía com um bipe só (o rastreio guardado era só o do 1º).
// Devolve { qtd, codigos }: quantos volumes o pedido tem e o rastreio de cada um (os distintos e válidos). Com um código por
// volume, a bipagem exige cada um; sem dar pra distinguir, pede conferência assistida.
function volumesDoPedido(order){
  var t=(order&&order.transporte)||{}, vs=Array.isArray(t.volumes)?t.volumes:[];
  var cods=[], chaves=[];
  /* PR #46 (Codex): a mesma equivalência do bipe — código só de dígitos vale sem os zeros à esquerda (senão "00012…" e "12…"
     contavam como dois volumes distintos e o segundo bipe nunca fechava a conferência) */
  var chaveDe=function(s){ return /^\d+$/.test(s) ? s.replace(/^0+/,'') : s; };
  for(var i=0;i<vs.length;i++){
    var v=vs[i]&&(vs[i].numeracao||vs[i].codigoRastreamento);
    if(v==null||typeof v==='object') continue;
    var s=String(v).replace(/\s/g,'').toUpperCase();
    if(typeof rastreioValido==='function'?rastreioValido(s):!!s){ var ch=chaveDe(s); if(chaves.indexOf(ch)===-1){ chaves.push(ch); cods.push(s); } }
  }
  var qtd=Math.max(vs.length, Number(t.quantidadeVolumes)||0);
  return { qtd: qtd>0?qtd:1, codigos: cods };
}
function aplicarVolumes(p,order,doDetalhe){
  var v=volumesDoPedido(order);
  if(doDetalhe) p.volumesDoDetalhe=true;   /* PR #46 (Codex): a quantidade de volumes veio do DETALHE do pedido (a listagem pode não trazer) */
  if(v.qtd>1){ p.qtdVolumes=v.qtd; p.volumes=v.codigos; }
  else { delete p.qtdVolumes; delete p.volumes; }
}
// FONTE ÚNICA da verdade sobre o que é um rastreio utilizável. Antes essa regra
// vivia só aqui dentro, e a bipagem checava apenas "campo vazio" — então um GUID,
// um JSON ou "[object Object]" preservado pelo merge contava como preenchido e o
// pedido nunca era recuperado, deixando a etiqueta sem casar para sempre.
function rastreioValido(v){
  var s=v?String(v).trim():'';
  if(!s) return false;
  if(s.toLowerCase().indexOf('object')!==-1) return false;
  if(s.indexOf('{')!==-1) return false;
  if(/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(s)) return false;
  return true;
}
// Busca tracking individual para marketplaces que não trazem rastreio na listagem
// PR #46 (Codex): QUAIS pedidos estão na fila do detalhe agora (pelo blingId, com contagem: duas filas podem ter o mesmo) — a
// bipagem de um deles espera o detalhe chegar (é ele que diz quantos volumes a venda tem); os outros não esperam nada.
var naFilaDetalhe={};
function entrarNaFila(p){ if(p&&p.blingId!=null){ var k=String(p.blingId); naFilaDetalhe[k]=(naFilaDetalhe[k]||0)+1; } }
function sairDaFila(p){ if(p&&p.blingId!=null){ var k=String(p.blingId); if(naFilaDetalhe[k]>1) naFilaDetalhe[k]--; else delete naFilaDetalhe[k]; } }
function detectTrackingPkgs(pkgs){
  var i=0, ant=null, meus=[];
  inicioFilaDetalhe();
  pkgs.forEach(function(p){ if(!rastreioValido(p.numeracao)){ entrarNaFila(p); meus.push(p); } });
  function next(){
    if(ant){ sairDaFila(ant); ant=null; }
    if(i>=pkgs.length){ fimFilaDetalhe(); return; }
    var pkg=pkgs[i++];
    if(meus.indexOf(pkg)!==-1) ant=pkg;   // sai da fila (desta rodada) quando o detalhe dele terminar
    // Se já tem tracking VÁLIDO (não é "object" e não é GUID) → pula
    if(rastreioValido(pkg.numeracao)){next();return;}
    setTimeout(function(){
      apiFetch('/bling/pedidos/vendas/'+pkg.blingId)
      .then(function(r){
        if(!r.ok){ console.warn('⚠ Sem detalhe do pedido #'+pkg.numero+' (HTTP '+r.status+') — ficará sem rastreio'); return null; }
        return r.json();
      })
      .then(function(d){
        if(!d){ next(); return; }   // erro num pedido não pode parar a fila
        var order=d.data||d;

        var vol = order.transporte&&order.transporte.volumes&&order.transporte.volumes[0];
        // Mesmos campos que o detectFlexML usa — sem fallback genérico
        var track = extractTrackStr(vol&&vol.numeracao)
                 || extractTrackStr(vol&&vol.codigoRastreio)
                 || extractTrackStr(vol&&vol.codigoRastreamento)
                 || extractTrackStr(vol&&vol.tracking)
                 || extractTrackStr(order.transporte&&order.transporte.codigoRastreamento)
                 || extractTrackStr(order.transporte&&order.transporte.codigoRastreio)
                 || '';

        // Rejeita track se for GUID (formato XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX)
        if(track && /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(String(track).trim())){
          track='';
        }

        // DEBUG: loga transporte completo para ML sem tracking
        if(pkg.mkt==='ml'&&!track){
          // Loga tudo para diagnóstico
          console.log('🔍 ML SEM TRACKING #'+pkg.blingId);
          console.log('🔍 TRANSPORTE:', JSON.stringify(order.transporte||{}));
          console.log('🔍 TODAS KEYS:', Object.keys(order).join(', '));
          // Procura qualquer chave com número de 8+ dígitos no objeto inteiro
          var str=JSON.stringify(order);
          var nums=str.match(/:\s*"([0-9]{8,})"/g)||[];
          console.log('🔍 NÚMEROS LONGOS NO ORDER:', nums.slice(0,10).join(', '));
        }

        // NF — tenta todos os caminhos
        // numLoja — número da venda no marketplace
        var numLojaD=(order.numeroPedidoLoja)||(order.numeroLoja)||(order.numeroloja)||(order.loja&&order.loja.numeroPedido)||'';
        // Para ML: numeroPedidoLoja = número loja virtual (2000015489054448)
        // numeracao = número de envio (46625715803)
        var nfDetalhe = (order.notaFiscal&&order.notaFiscal.numero)
                     || (order.nfe&&order.nfe.numero)
                     || (order.notasFiscais&&order.notasFiscais[0]&&order.notasFiscais[0].numero)
                     || (order.nota&&order.nota.numero)
                     || '';
        // Salva a chave DANFE completa (44 dígitos) para matching na bipagem
        var nfChave = (order.notaFiscal&&order.notaFiscal.chave)
                   || (order.nfe&&order.nfe.chave)
                   || (order.notasFiscais&&order.notasFiscais[0]&&order.notasFiscais[0].chave)
                   || '';
        if(nfChave) nfChave=String(nfChave).replace(/\s/g,'');
        // Se não tem numero da NF mas tem chave, extrai o número da chave (pos 25-34 do padrão NF-e)
        if(!nfDetalhe&&nfChave&&nfChave.length===44){
          nfDetalhe=String(parseInt(nfChave.substring(25,34),10)); // remove zeros à esquerda
        }

        var p=null;
        for(var k=0;k<packages.length;k++){if(packages[k].blingId===pkg.blingId){p=packages[k];break;}}
        if(p){
          if(numLojaD&&!p.numLoja){p.numLoja=String(numLojaD).trim();}
          // (A230) o detalhe entra pela regra única: omitido fica, outro valor é substituição (o anterior sai da leitura ativa)
          var cbTrk=capturarCodigosBip(order);
          refsAplicarLeitura(p,{ numeracao:track, nf:nfDetalhe, nfChave:nfChave, codigosBip:cbTrk, volumes:volumesDoPedido(order).codigos },Date.now());   // (Codex #65) os volumes DESTA resposta continuam valendo
          if(track){ console.log('✅ Tracking '+p.mkt.toUpperCase()+' #'+p.numero+': '+p.numeracao); }
          // Captura números de envio (shipment/pack) pro matching do QR e código de barras ML
          aplicarVolumes(p,order,true);   /* Codex A207: os volumes do pedido (detalhe do Bling) */
          if(!cbTrk.length){console.warn('⚠ SEM tracking para '+p.mkt.toUpperCase()+' #'+p.numero);}
          // Detecta urgente pelo serviço (Shopee Xpress, VAPT, etc)
          if(!p.urgente){
            var svcDetect=((order.transporte&&order.transporte.servico&&order.transporte.servico.nome)||'').toLowerCase()+' '+
                          ((order.transporte&&order.transporte.volumes&&order.transporte.volumes[0]&&order.transporte.volumes[0].servico)||'').toLowerCase();
            if(FLEX_KEYWORDS.some(function(f){return svcDetect.indexOf(f)!==-1;})){
              p.urgente=true;
              p.servico=(order.transporte&&order.transporte.servico&&order.transporte.servico.nome)||
                        (order.transporte&&order.transporte.volumes&&order.transporte.volumes[0]&&order.transporte.volumes[0].servico)||'Expresso';
              console.log('⚡ URGENTE: '+p.mkt.toUpperCase()+' #'+p.numero+' → '+p.servico);
            }
          }
          /* (A230) a NF e a chave do detalhe já entraram lá em cima, pela regra única (refsAplicarLeitura) */
          // NF vem do endpoint individual do pedido (detectNF)
          sv('expv5_pkgs',packages);
          renderMktGrid();
          if(activeMkt) renderPkgList(); // atualiza lista aberta com novos dados
          // Avisa quando último tracking carregou
          if(i>=pkgs.length){
            toast('✅ Trackings carregados!','ok');
            var semNF=packages.filter(function(p){return p.date===todayStr()&&!p.nf;});
            if(semNF.length>0) setTimeout(function(){detectNF(semNF,null);},1200);
          }
        }
        next();
      })
      .catch(function(e){console.error('❌ detectTracking erro:',e.message);next();});
    },1100); // 1100ms entre chamadas — evita rate limit Bling
  }
  next();
}

// CONTADOR de filas de detalhe (detectFlexML e detectTrackingPkgs). Uma flag
// simples não bastava: o pull encadeia a 2ª fila no onDone da 1ª, e limpar no fim
// de cada uma abria uma janela em que a bipagem começava uma 3ª fila sobre os
// mesmos pedidos. Com contador, a trava só cai quando TODAS terminam — e nunca
// fica presa quando ninguém encadeia nada.
var filasDetalhe=0;
var enriquecendoDetalhe=false;
// LISTA de retornos (não um só): duas etiquetas lidas durante o enriquecimento
// precisam ser repetidas AS DUAS. Com um único callback, a segunda leitura sumia
// em silêncio e o pacote podia ficar fora da coleta sem ninguém perceber.
var aoFimEnriquecimento=[];
function inicioFilaDetalhe(){ filasDetalhe++; enriquecendoDetalhe=true; }
function fimFilaDetalhe(){
  filasDetalhe=Math.max(0,filasDetalhe-1);
  if(filasDetalhe>0) return;
  enriquecendoDetalhe=false;
  if(aoFimEnriquecimento.length){
    var fs=aoFimEnriquecimento.slice(); aoFimEnriquecimento=[];
    fs.forEach(function(f){ try{ f(); }catch(e){ console.error('retorno pós-enriquecimento:',e.message); } });
  }
}
// (A233) `compartilhar`: a busca automática — o servidor divide a mesma resposta entre os aparelhos (8 min; 1 min se falta algo)
function lacunaDoDetalhe(p){ return !rastreioValido(p.numeracao) || !p.nf || (p.mkt==='ml' && !p.numLoja); }
// (Codex #72) o início da leitura da lista que este aparelho aplicou por último: o detalhe compartilhado mais velho que ela não serve
// (reaplicá-lo desfaria a NF/rastreio recém-lidos da lista). Vai ao servidor como IDADE (`idade`, ms), não como horário.
var _listaLidaDesde=0;
function detectFlexML(mlPkgs, onDone, compartilhar){
  var i=0, ant=null;
  inicioFilaDetalhe();
  mlPkgs.forEach(entrarNaFila);
  function next(){
    if(ant){ sairDaFila(ant); ant=null; }
    if(i>=mlPkgs.length){
      // onDone PRIMEIRO (pode encadear a 2ª fila, que já incrementa o contador),
      // e só então encerro a minha — assim a trava não pisca entre as duas.
      if(onDone) onDone();
      fimFilaDetalhe();
      return;
    }
    var pkg=mlPkgs[i++]; ant=pkg;
    setTimeout(function(){
      apiFetch('/bling/pedidos/vendas/'+pkg.blingId+(compartilhar?'?compartilhar=1'+(lacunaDoDetalhe(pkg)?'&lacuna=1':'')+(_listaLidaDesde?'&idade='+Math.max(1,Date.now()-_listaLidaDesde):''):''))
      .then(function(r){
        // NÃO engolir a falha: sem o detalhe, o pedido fica SEM rastreio e a
        // etiqueta não casa na bipagem — foi o que aconteceu no dia em que o
        // Bling recusou chamadas por limite, e ninguém ficou sabendo.
        if(!r.ok){ console.warn('⚠ Sem detalhe do pedido #'+pkg.numero+' (HTTP '+r.status+') — ficará sem rastreio'); return null; }
        return r.json();
      })
      .then(function(d){
        // CAUSA RAIZ (09/09): aqui era `if(!d) return;` — sem next(). Um único
        // pedido com erro (429, timeout) ABANDONAVA A FILA INTEIRA, e todos os
        // seguintes ficavam sem rastreio. Era isso que deixava vários pacotes
        // impossíveis de bipar depois de uma recusa do Bling.
        if(!d){ next(); return; }
        var order=d.data||d;
        var svcNome=((order.transporte&&order.transporte.servico&&order.transporte.servico.nome)||'').toLowerCase();
        var svcVol=((order.transporte&&order.transporte.volumes&&order.transporte.volumes[0]&&order.transporte.volumes[0].servico)||'').toLowerCase();
        var svcTrp=((order.transporte&&order.transporte.transportadora&&order.transporte.transportadora.nome)||'').toLowerCase();
        var allSvc=svcNome+' '+svcVol+' '+svcTrp;
        var isFlex=FLEX_KEYWORDS.some(function(f){return allSvc.indexOf(f)!==-1;});
        // Busca o pacote independente de ser FLEX ou ML normal
        var p=packages.find?packages.find(function(x){return x.blingId===pkg.blingId;}):null;
        if(!p){for(var k=0;k<packages.length;k++){if(packages[k].blingId===pkg.blingId){p=packages[k];break;}}}
        if(p){
          // Extrai tracking — MESMA lógica para FLEX e ML normal
          var vol=order.transporte&&order.transporte.volumes&&order.transporte.volumes[0];
          var nr=extractTrackStr(vol&&vol.numeracao)
              ||extractTrackStr(vol&&vol.codigoRastreio)
              ||extractTrackStr(vol&&vol.codigoRastreamento)
              ||extractTrackStr(vol&&vol.tracking)
              ||extractTrackStr(vol&&vol.numero)
              ||extractTrackStr(order.transporte&&order.transporte.codigoRastreamento)
              ||extractTrackStr(order.transporte&&order.transporte.codigoRastreio)
              ||'';
          // Rejeita se for GUID (formato XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX) — não é tracking real
          if(nr && /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(String(nr).trim())){
            nr='';
          }
          if(isFlex){
            p.urgente=true;
            p.servico=order.transporte&&order.transporte.volumes&&order.transporte.volumes[0]?
              (order.transporte.volumes[0].servico||svcNome||'ML Flex'):
              (svcNome||'ML Flex');
          } else if(p.urgente && allSvc.trim()!==''){
            // Serviço foi lido e NÃO é FLEX → desmarca (corrige Shopee "Logistica Shopee" marcado errado)
            p.urgente=false;
            if(order.transporte&&order.transporte.volumes&&order.transporte.volumes[0]&&order.transporte.volumes[0].servico){
              p.servico=order.transporte.volumes[0].servico;
            }
            console.log('🔄 Desmarcado FLEX (serviço normal): #'+p.numero+' ('+allSvc.trim()+')');
          }
          if(nr){
            refsAplicarLeitura(p,{ numeracao:nr, volumes:volumesDoPedido(order).codigos, codigosBip:capturarCodigosBip(order) },Date.now());   // (A230) outro rastreio = substituição: o anterior sai da leitura ativa
            console.log('✅ Tracking ML'+(isFlex?' FLEX':'')+'  #'+p.numero+': '+p.numeracao);
          } else {
            // Limpa qualquer tracking inválido salvo anteriormente
            if(p.numeracao && /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(String(p.numeracao).trim())){
              delete p.numeracao;
              console.log('🧹 Limpou GUID inválido de #'+p.numero);
            }
          }
          // Captura números de envio (shipment/pack) pro matching do QR e código de barras ML
          var cbFlex=capturarCodigosBip(order);
          aplicarVolumes(p,order,true);   /* Codex A207 (detalhe) */
          // NF e chave DANFE
          var nfFlex=(order.notaFiscal&&order.notaFiscal.numero)||(order.nfe&&order.nfe.numero)||'';
          var nfChaveFlex=(order.notaFiscal&&order.notaFiscal.chave)||(order.nfe&&order.nfe.chave)||'';
          refsAplicarLeitura(p,{ nf:nfFlex, nfChave:nfChaveFlex, codigosBip:cbFlex },Date.now());   // (A230) a regra única
          // NF vem de order.notaFiscal — já capturada acima
          // numLoja
          var numLojaDetalhe=(order.numeroPedidoLoja)||(order.numeroLoja)||(order.numeroloja)||(order.loja&&order.loja.numeroPedido)||'';
          if(numLojaDetalhe&&!p.numLoja) p.numLoja=String(numLojaDetalhe).trim();
          sv('expv5_pkgs',packages);
          if(i%5===0) syncToServer();
          renderMktGrid();
          if(activeMkt) renderPkgList();
        }
        next();
      })
      .catch(function(e){console.error('❌ FLEX erro:',e.message);next();});
    },1100); // 1100ms entre chamadas — evita rate limit Bling (limite ~1 req/s)
  }
  next();
}

// Mapa mkt → idLoja para busca filtrada
var MKT_TO_LOJA = {
  'ml':'203146903','shopee':'203583169','amazon':'203967708',
  'magalu':'203262016','tiktok':'205523707'
};

// Busca Bling filtrado por loja — chamado ao selecionar marketplace
// Busca um pedido específico pelo número diretamente no Bling
function buscarPedido(){
  var input=document.getElementById('buscaPedido');
  var termo=(input.value||'').trim().toLowerCase();
  if(!termo){ toast('Digite algo para buscar','warn'); return; }
  
  // Busca em TODOS os packages (qualquer data) e scans
  var resultadoPkg=packages.find(function(p){
    if(String(p.numero).toLowerCase()===termo) return true;
    if(String(p.nf).toLowerCase()===termo) return true;
    if(String(p.etiqueta).toLowerCase()===termo) return true;
    if(String(p.numeracao).toLowerCase()===termo) return true;
    if(String(p.numLoja).toLowerCase()===termo) return true;
    if(p.destinatario && p.destinatario.toLowerCase().indexOf(termo)!==-1) return true;
    return false;
  });
  
  // Busca no histórico de scans
  var scanHistorico=scans.find(function(s){
    if(s.tipo==='lote') return false;
    if(String(s.numero||'').toLowerCase()===termo) return true;
    if(String(s.etiqueta||'').toLowerCase()===termo) return true;
    if(s.destinatario && s.destinatario.toLowerCase().indexOf(termo)!==-1) return true;
    return false;
  });
  
  // Se achou localmente, mostra modal
  if(resultadoPkg || scanHistorico){
    input.value='';
    mostrarResultadoBusca(resultadoPkg, scanHistorico, termo);
    return;
  }
  
  // Não achou no cache. Com a janela leve, um pedido/bipe antigo pode simplesmente
  // não estar neste aparelho — então busca o conjunto COMPLETO no servidor e tenta
  // de novo, ANTES de cair no Bling (que só procura por número).
  if(typeof histCompletoCarregado!=='undefined' && !histCompletoCarregado && typeof loadFromServer==='function'){
    toast('🔍 Buscando no histórico...','warn');
    loadFromServer(function(ok){
      if(ok){
        histCompletoCarregado = true;
        buscarPedido();        // repete a busca já com o histórico completo
      } else {
        // Download falhou: NÃO deixa o operador sem resposta — segue para a busca
        // no Bling, que é o comportamento de antes. (E a flag continua falsa, pra
        // tentar o histórico de novo numa próxima busca.)
        console.warn('⚠ histórico não carregou — buscando direto no Bling');
        buscarNoBling(termo, input);
      }
    }, true);
    return;
  }

  // Não achou local — busca no Bling
  buscarNoBling(termo, input);
}

function buscarNoBling(termo, input){
  toast('🔍 Buscando...','warn');
  apiFetch('/bling/pedidos/vendas?numero='+encodeURIComponent(termo)+'&limite=1')
  .then(function(r){return r.ok?r.json():null;})
  .then(function(d){
    var orders=(d&&d.data)||[];
    if(orders.length===0){
      toast('Não encontrado: '+termo,'err');
      return;
    }
    var o=orders[0];
    input.value='';
    mostrarResultadoBling(o);
  })
  .catch(function(e){
    toast('Erro: '+e.message,'err');
  });
}

// ═══ O MOTIVO DO PACOTE — UMA FRASE SÓ (02/01/2027, auditoria do GPT) ═══
// "Mostrar os quatro (sem sincronizar, retido, retirado, entregue), e não concluir entrega por idade ou por consulta que falhou."
// Antes a busca dizia "✅ Bipado" pro pacote que o lote RETEVE no galpão, e juntava o bipe de outro dia ao pacote de hoje.
// Vale o que está registrado: o estado do pacote, os bipes do CICLO dele (o dia: a mesma régua do /info/expedido do servidor) e a
// palavra do lote sobre quem ele reteve. O que não se sabe é dito como "não dá pra dizer" — nunca vira entregue.
function bipesDoCiclo(p){
  var n=String(p&&p.numero!=null?p.numero:''); if(!n||!p.date) return [];
  // do mais velho pro mais novo, pela hora do registro (Codex #94): a lista do aparelho guarda o novo na frente, e a do servidor não promete ordem
  return scans.filter(function(s){ return s&&s.tipo!=='lote'&&s.date===p.date&&String(s.numero==null?'':s.numero)===n; })
    .sort(function(a,b){ return (Number(a.ts)||0)-(Number(b.ts)||0)||(String(a.time||'')<String(b.time||'')?-1:1); });
}
function loteDoBipe(s){ return (s&&s.loteId&&scans.find(function(l){ return l&&l.tipo==='lote'&&String(l.id)===String(s.loteId); }))||null; }
// o lote reteve este bipe? true | false | null (o lote não está aqui, ou é antigo, teve problema e não diz de quem)
function loteReteve(s){
  var l=loteDoBipe(s); if(!l) return null;
  if(Array.isArray(l.retidos)){ var r=l.retidos.map(String); return r.indexOf(String(s.numero))!==-1||r.indexOf(String(s.etiqueta))!==-1; }
  return Number(l.problemas)>0?null:false;
}
// → { cor, txt }
function motivoDoPacote(p){
  var hoje=todayStr(), dia=String(p.date||'').split('-').reverse().slice(0,2).join('/'), noDia=p.date===hoje?'':' de '+dia;
  var bipes=bipesDoCiclo(p), fech=bipes.filter(function(s){ return s.loteId; }), abertos=bipes.filter(function(s){ return !s.loteId; });
  var semEnviar=fech.some(function(s){ return !s._sv; });   // (`_sv`: o servidor já tem este bipe — 12-sync-init.js)
  if(p.status==='coletado'){
    var d=null, hora=p.colT?' às '+p.colT:'';
    if(typeof despachosPendentes==='function') despachosPendentes().forEach(function(x){ if(x.blingIds.indexOf(String(p.blingId))!==-1) d=x; });
    if((d&&!d.recebido)||semEnviar) return { cor:'var(--am)', txt:'📤 Saiu no carro'+hora+noDia+', mas este aparelho ainda não avisou o sistema. Deixe o app aberto, com internet' };
    return { cor:'var(--gr)', txt:'✅ Entregue ao motorista'+hora+noDia+(d?' · o Bling ainda vai confirmar':'') };
  }
  if(pedidoCancelado(p)) return { cor:'var(--rd)', txt:'🚫 Cancelado no Bling: '+(p.status!=='problema'&&fech.some(function(s){ return loteReteve(s)!==true; })?'mas já está num lote fechado. Confira se ele saiu':'não entregar') };
  if(p.status==='problema') return { cor:'var(--rd)', txt:'🚫 Ficou no galpão'+(p.obs?': '+p.obs:', com problema') };
  // (bipado de novo depois do lote que o reteve: vale o de agora)
  var b=abertos[abertos.length-1], uf=fech[fech.length-1];
  if(b&&(!uf||(Number(b.ts)||0)>=(Number(uf.ts)||0))) return { cor:'var(--am)', txt:'📷 Bipado'+(b.time?' às '+b.time:'')+noDia+(b.user?' por '+b.user:'')+': o lote ainda não fechou' };
  if(fech.length){
    // por volume (cada etiqueta do pedido): ficou UM, o pedido não saiu inteiro; o mesmo volume em dois lotes: entregou, entregou
    var vols={}, retido=null, incerto=false, novo=fech[fech.length-1], das=function(s){ var l=loteDoBipe(s); return l&&l.time?' das '+l.time:''; };
    fech.forEach(function(s){ var k='v'+s.etiqueta; (vols[k]=vols[k]||[]).push(s); });
    Object.keys(vols).forEach(function(k){ var v=vols[k].map(loteReteve); if(v.every(function(r){ return r===true; })) retido=vols[k][v.length-1]; else if(v.indexOf(false)===-1) incerto=true; });
    if(retido) return { cor:'var(--rd)', txt:'🚫 Ficou no galpão: o lote'+das(retido)+' fechou sem ele' };
    if(incerto) return { cor:'var(--am)', txt:'❔ Não dá pra dizer se saiu: o lote dele não chegou aqui. Procure o pacote no galpão' };
    // (Codex #94) voltou pra pendente DEPOIS de bipado neste lote (o servidor invalidou o despacho, o pedido voltou à lista): esperar não resolve, é coleta nova
    if(Number(p.colTs)>0&&Number(novo.ts)>0&&Number(p.colTs)>=Number(novo.ts)) return { cor:'var(--am)', txt:'↩ Voltou pra pendente depois do lote'+das(novo)+(p.obs?' ('+p.obs+')':'')+': confira onde o pacote está. Se está no galpão, bipe de novo' };
    return { cor:'var(--am)', txt:'📤 Está no lote'+das(novo)+', e o fechamento ainda não chegou inteiro aqui. Se não mudar em alguns minutos, confira o pacote' };
  }
  // (de outro dia, sem bipe aqui: pode ter saído e o registro não estar neste aparelho — não se conclui nada pela idade)
  if(p.date!==hoje) return { cor:'var(--am)', txt:'❔ Sem bipe no dia '+dia+' neste aparelho: não dá pra dizer que saiu' };
  // (a coleta que expira ou se fecha também desfaz o bipe, sem ninguém tirar nada do carro: não se diz onde o pacote está — Codex #94)
  var ini='S_'+p.etiqueta+'_'+p.date+'_';
  if((typeof removedScanIds!=='undefined'?removedScanIds:[]).some(function(id){ return String(id).indexOf(ini)===0; })) return { cor:'var(--am)', txt:'↩ Foi bipado e o bipe foi desfeito: confira onde o pacote está' };
  if(p.obs) return { cor:'var(--am)', txt:'↩ Voltou pra pendente: '+p.obs };   // (o que o sistema anotou ao devolver o pacote pra pendente)
  return { cor:'var(--am)', txt:'⏳ No galpão: ninguém bipou ainda' };
}

function mostrarResultadoBusca(pkg, scan, termo){
  // o bipe do CICLO do pacote achado; o de outro dia aparece como "antes", nunca como se fosse o de agora
  var doCiclo = pkg ? bipesDoCiclo(pkg) : [], antes = false;
  if(pkg){ if(doCiclo.length) scan = doCiclo[doCiclo.length-1]; else antes = true; }
  var mktInfo = pkg ? (MKT[pkg.mkt]||{n:pkg.mkt,icon:'📦'}) : {n:'',icon:''};
  
  // Encontra lote se foi bipado
  var loteInfo = null;
  if(scan){
    var lote = scans.find(function(s){
      return s.tipo==='lote' && s.id === scan.loteId;
    });
    if(lote) loteInfo = lote;
  }
  
  var html = '<div style="padding:20px;max-width:400px">';
  html += '<div style="font-size:20px;font-weight:700;margin-bottom:16px">🔍 Resultado</div>';
  
  if(pkg){
    html += '<div style="background:var(--s1);padding:14px;border-radius:12px;margin-bottom:12px">';
    html += '<div style="font-size:18px;font-weight:700;color:var(--am)">'+mktInfo.icon+' Pedido #'+esc(pkg.numero)+'</div>';
    html += '<div style="margin-top:8px;color:var(--tx)">'+esc(pkg.destinatario)+'</div>';
    
    // Status
    var mot = motivoDoPacote(pkg);
    html += '<div style="margin-top:10px;padding:8px 12px;background:var(--s2);border-left:3px solid '+mot.cor+';color:'+mot.cor+';border-radius:8px;font-weight:600;line-height:1.35">'+esc(mot.txt)+'</div>';
    
    // Detalhes
    html += '<div style="margin-top:12px;font-size:13px;color:var(--th)">';
    if(pkg.nf) html += '<div>📄 NF: <span style="color:var(--gr)">'+esc(pkg.nf)+'</span></div>';
    if(pkg.numeracao) html += '<div>📦 Tracking: '+esc(pkg.numeracao)+'</div>';
    if(pkg.servico) html += '<div>🚚 '+esc(pkg.servico)+'</div>';
    html += '<div>📅 Data: '+esc(pkg.date)+'</div>';
    html += '</div>';
    html += '</div>';
  }
  
  // Info do lote se foi bipado
  if(loteInfo){
    var ret = loteReteve(scan), corL = (ret===true||antes) ? 'var(--th)' : 'var(--gr)';
    html += '<div style="background:var(--s1);padding:12px;border-radius:10px;margin-bottom:12px">';
    html += '<div style="font-weight:600;color:'+corL+'">'+(ret===true ? '🚫 O lote fechou sem ele' : antes ? '🗂 Bipado antes, noutro lote' : '✅ Bipado no lote')+'</div>';
    html += '<div style="font-size:13px;color:var(--th);margin-top:6px">';
    html += '📅 '+esc(loteInfo.date)+' às '+esc(loteInfo.time)+'<br>';
    html += '📦 '+loteInfo.qtd+' pacotes no lote';
    html += '</div></div>';
  } else if(scan){
    html += '<div style="background:var(--s1);padding:12px;border-radius:10px;margin-bottom:12px">';
    html += '<div style="font-weight:600;color:'+(antes?'var(--th)':'var(--gr)')+'">'+(antes?'🗂 Bipado antes':'✅ Bipado')+'</div>';
    html += '<div style="font-size:13px;color:var(--th);margin-top:6px">';
    html += '📅 '+esc(scan.date)+' às '+esc(scan.time);
    html += '</div></div>';
  }
  
  // Botão para ir ao pedido se estiver pendente hoje
  if(pkg && pkg.status==='pendente' && pkg.date===todayStr()){
    html += '<button onclick="irParaPedido(\''+escJs(pkg.mkt)+'\',\''+escJs(pkg.etiqueta)+'\','+(pkg.urgente?'true':'false')+')" style="width:100%;padding:14px;background:var(--am);color:#000;border:none;border-radius:10px;font-weight:700;font-size:14px;cursor:pointer;margin-top:8px">📍 Ir para o pedido</button>';
  }
  
  html += '<button onclick="fecharModal()" style="width:100%;padding:12px;background:var(--s2);color:var(--th);border:none;border-radius:10px;font-weight:600;font-size:13px;cursor:pointer;margin-top:8px">Fechar</button>';
  html += '</div>';
  
  abrirModal(html);
}

function mostrarResultadoBling(o){
  var situacaoId=Number((o.situacao&&o.situacao.id)||0);
  var situacaoNome=(o.situacao&&o.situacao.valor)||'Status '+situacaoId;
  var mkt=lojaToMkt(String((o.loja&&o.loja.id)||'0'))||'outro';
  var mktInfo=MKT[mkt]||{n:mkt,icon:'📦'};
  
  var html = '<div style="padding:20px;max-width:400px">';
  html += '<div style="font-size:20px;font-weight:700;margin-bottom:16px">🔍 Resultado do Bling</div>';
  
  html += '<div style="background:var(--s1);padding:14px;border-radius:12px;margin-bottom:12px">';
  html += '<div style="font-size:18px;font-weight:700;color:var(--am)">'+mktInfo.icon+' Pedido #'+esc(o.numero)+'</div>';
  html += '<div style="margin-top:8px;color:var(--tx)">'+esc((o.contato&&o.contato.nome||'—'))+'</div>';
  
  // Status no Bling
  var statusColor = situacaoId===24 ? 'var(--am)' : situacaoId===743515 ? 'var(--gr)' : 'var(--th)';
  html += '<div style="margin-top:10px;padding:8px 12px;background:'+statusColor+'22;color:'+statusColor+';border-radius:8px;font-weight:600;display:inline-block">'+esc(situacaoNome)+'</div>';
  
  html += '<div style="margin-top:12px;font-size:13px;color:var(--th)">';
  html += '<div>🏪 '+esc(mktInfo.n)+'</div>';
  if(o.data) html += '<div>📅 '+esc(o.data.substring(0,10))+'</div>';
  html += '</div>';
  html += '</div>';
  
  // Se está em VERIFICADO, oferece adicionar
  if(situacaoId===24){
    html += '<button onclick="adicionarPedidoBling('+(Number(o.id)||0)+')" style="width:100%;padding:14px;background:var(--gr);color:#fff;border:none;border-radius:10px;font-weight:700;font-size:14px;cursor:pointer;margin-top:8px">➕ Adicionar para bipar</button>';
  }
  
  html += '<button onclick="fecharModal()" style="width:100%;padding:12px;background:var(--s2);color:var(--th);border:none;border-radius:10px;font-weight:600;font-size:13px;cursor:pointer;margin-top:8px">Fechar</button>';
  html += '</div>';
  
  abrirModal(html);
  window._ultimoPedidoBling = o; // guarda para usar no adicionar
}

function adicionarPedidoBling(blingId){
  var o = window._ultimoPedidoBling;
  if(!o || o.id !== blingId) return;
  
  var today=todayStr();
  var existing=packages.find(function(x){return x.blingId===o.id;});
  if(existing){
    existing.date=today;
    if(existing.status==='coletado'||existing.status==='problema'){
      existing.status='pendente'; existing.colT=null;
    }
  } else {
    var mkt=lojaToMkt(String((o.loja&&o.loja.id)||'0'))||'melhorenvio';
    packages.unshift({
      id:o.id,numero:o.numero,etiqueta:String(o.numero||o.id).trim().toUpperCase(),nf:'',nfChave:'',numLoja:'',
      destinatario:(o.contato&&o.contato.nome)||'—',
      servico:'',lojaId:String((o.loja&&o.loja.id)||'0'),
      mkt:mkt,urgente:false,numeracao:'',
      blingStatus:24,dataPedido:o.data||'',
      date:today,pulledAt:nowTS(),
      status:'pendente',colT:null,obs:'',blingId:o.id
    });
  if(typeof invalidarIndicePkgs==='function') invalidarIndicePkgs();
  }
  sv('expv5_pkgs',packages);
  // O Bling devolveu ESTE pedido agora: autoriza o servidor a aceitá-lo mesmo se
  // ele tiver lápide (foi removido antes e voltou).
  // (A226, Codex #62) o Bling confirmou UM pedido: a confirmação vale pra ele, e a fila global de remoções não vai junto
  // (A228) …e a lista da consulta vai NO envio (era uma variável solta)
  syncToServer(true,true,[String(o.id)]);
  renderMktGrid();
  fecharModal();
  toast('✅ Pedido '+o.numero+' adicionado!','ok');
}

function irParaPedido(mkt, etiqueta, urgente){
  fecharModal();
  if(urgente && activeMkt!=='flex'){
    selectMkt('flex');
  } else if(!urgente && activeMkt!==mkt){
    selectMkt(mkt);
  }
  setTimeout(function(){
    var el=document.querySelector('[data-etiqueta="'+etiqueta+'"]');
    if(el){
      el.scrollIntoView({behavior:'smooth',block:'center'});
      el.style.outline='2px solid var(--am)';
      setTimeout(function(){el.style.outline='';},2000);
    }
  },300);
}

function abrirModal(html){
  var overlay = document.getElementById('buscaModal');
  if(!overlay){
    overlay = document.createElement('div');
    overlay.id = 'buscaModal';
    overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.7);z-index:9999;display:flex;align-items:center;justify-content:center';
    overlay.onclick = function(e){ if(e.target===overlay) fecharModal(); };
    document.body.appendChild(overlay);
  }
  overlay.innerHTML = '<div style="background:var(--bg);border-radius:16px;max-height:90vh;overflow:auto">'+html+'</div>';
  overlay.style.display = 'flex';
}

function fecharModal(){
  var overlay = document.getElementById('buscaModal');
  if(overlay) overlay.style.display = 'none';
}

function buscarPedidoManual(){
  // Mantido para compatibilidade — agora foca no campo
  document.getElementById('buscaPedido').focus();
}

function pullFromBlingMkt(mkt){
  var lojaId=MKT_TO_LOJA[mkt]||null;
  if(!lojaId) return; // FLEX e outros sem lojaId fixo não filtram
  var today=todayStr();
  var d30b=new Date(); d30b.setDate(d30b.getDate()-30);
  var dateFrom30=d30b.toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'});
  // Mostra mini-indicador
  toast('🔄 Verificando '+( MKT[mkt]||{n:mkt}).n+'...','warn');
  apiFetch('/bling/pedidos/vendas?idSituacao=24&idLoja='+lojaId+'&dataEmissaoInicial='+dateFrom30+'&pagina=1&limite=100')
  .then(function(r){
    // 19/12/2026 (auditoria do Codex A226 — "a busca por cartão aceita pedido fora de Verificado e para antes de atualizar a
    // tela"): (1) a busca do cartão confiava no filtro da URL (loja e situação) e gravava como pendente o que viesse — uma
    // venda cancelada (12) na resposta virava pacote pendente; (2) com pedido novo, a linha dos IDs usava `data.data` (a
    // resposta aqui se chama `d`): dava erro, o erro era engolido, e o envio ao servidor, a tela e a busca do rastreio NÃO
    // aconteciam — o pedido novo só aparecia no próximo ciclo; (3) erro do servidor saía calado.
    // Agora: a MESMA validação da lista geral (só o que ESTÁ em Verificado) mais a loja do cartão; os IDs são os da resposta
    // validada; a 1ª página CHEIA (a busca do cartão só pede uma) não vai como lista confirmada; e o erro aparece.
    if(!r||!r.ok){ toast('⚠ Não consegui atualizar '+(MKT[mkt]||{n:mkt}).n+' (erro '+((r&&r.status)||'de rede')+') — tente de novo','err'); return; }
    return r.json().then(function(d){
      var brutos=(d&&d.data)||[];
      if(brutos.length===0) return;
      var paginaCheia=brutos.length>=100;   // pode haver mais do que esta página trouxe
      // Filtro de 30 dias no cliente (igual ao pullFromBling principal) — e a situação e a loja de CADA pedido
      var orders=brutos.filter(function(o){
        if(!o||o.id==null) return false;
        if(Number((o.situacao&&o.situacao.id)||0)!==24) return false;         // fora de Verificado (ou sem a situação): não é pra expedir
        if(String((o.loja&&o.loja.id)||'')!==String(lojaId)) return false;    // de outra loja (ou sem a loja): não é deste cartão
        if(!o.data) return true;
        var d=new Date(o.data.substring(0,10)+'T12:00:00');
        var diffDias=(Date.now()-d.getTime())/(1000*60*60*24);
        return diffDias<=30;
      });
      if(brutos.length!==orders.length) console.warn('⚠ busca do cartão '+mkt+': '+(brutos.length-orders.length)+' pedido(s) da resposta fora de Verificado, de outra loja ou antigos — ignorados');
      if(orders.length===0) return;
      var novos=0;
      orders.forEach(function(o){
        var etiqueta=String((o.numero||o.id||'')).trim().toUpperCase();
        var nf=(o.notaFiscal&&o.notaFiscal.numero)||(o.nfe&&o.nfe.numero)||'';
        var nfChave=(o.notaFiscal&&o.notaFiscal.chave)||(o.nfe&&o.nfe.chave)||'';
        var numLoja=(o.numeroPedidoLoja)||(o.numeroLoja)||(o.loja&&o.loja.numeroPedido)||'';
        var numeracaoLista=(o.transporte&&o.transporte.volumes&&o.transporte.volumes[0]&&o.transporte.volumes[0].numeracao)||
                           (o.transporte&&o.transporte.codigoRastreamento)||'';
        // Ignora se for objeto JSON (ML/Magalu às vezes retornam objeto/GUID no campo numeracao)
        if(numeracaoLista && typeof numeracaoLista === 'object') numeracaoLista = '';
        if(numeracaoLista && String(numeracaoLista).indexOf('{') !== -1) numeracaoLista = '';
        if(numeracaoLista && /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(String(numeracaoLista).trim())) numeracaoLista = '';
        if(numeracaoLista) numeracaoLista=String(numeracaoLista).replace(/\s/g,'').toUpperCase();
        // Verifica se já existe
        var existente=null;
        for(var k=0;k<packages.length;k++){
          if(packages[k].blingId===o.id){existente=packages[k];break;}
        }
        // (A220, PR #48) o pedido com o despacho guardado que a poda do cache tirou daqui não volta como pendente
        if(!existente && typeof despachoAguardando==='function' && despachoAguardando(o.id)) return;
        if(!existente){
          // Pedido novo — adiciona
          packages.unshift({
            id:o.id,numero:o.numero,etiqueta:etiqueta,nf:nf,nfChave:nfChave?String(nfChave).replace(/\s/g,''):'',
            numLoja:String(numLoja||''),
            destinatario:(o.contato&&o.contato.nome)||'—',
            servico:(o.transporte&&o.transporte.servico&&o.transporte.servico.nome)||'',
            lojaId:String((o.loja&&o.loja.id)||'0'),mkt:mkt,urgente:false,numeracao:numeracaoLista,
            blingStatus:Number((o.situacao&&o.situacao.id)||0),
            dataPedido:o.data||'',date:today,pulledAt:nowTS(),
            status:'pendente',colT:null,obs:'',blingId:o.id
          });
          aplicarVolumes(packages[0],o);   /* Codex A207 */
  if(typeof invalidarIndicePkgs==='function') invalidarIndicePkgs();
          novos++;
        } else {
          // Atualiza campos que podem ter chegado
          if(numLoja&&!existente.numLoja) existente.numLoja=String(numLoja);
          var vq=volumesDoPedido(o);
          refsAplicarLeitura(existente,{ numeracao:numeracaoLista, nf:nf, nfChave:nfChave, volumes:(vq.qtd>1?vq.codigos:null) },Date.now());   // (A230) a regra única
          if(volumesDoPedido(o).qtd>1) aplicarVolumes(existente,o);   /* Codex A207 */
        }
      });
      sv('expv5_pkgs',packages);
      if(novos>0){
        // IDs que ESTA busca do marketplace devolveu — mesma lógica do pull geral.
        // (A226) os da resposta VALIDADA (era `data.data`: a variável não existe aqui, e o erro parava tudo daqui pra baixo)
        // (A226) a página veio cheia: pode haver mais pedidos — não vai como lista confirmada pelo Bling (como o teto do pull geral)
        // (Codex #62) lista de UMA loja: não leva a fila global de remoções · (A228) os IDs vão NO envio, com a confirmação
        syncToServer(!paginaCheia,true,orders.map(function(o){return String(o.id);}));
        toast(novos+' pedido(s) novo(s) em '+(MKT[mkt]||{n:mkt}).n+'!'+(paginaCheia?' Pode haver mais — use 🔄 Buscar':''),paginaCheia?'warn':'ok');
        renderMktGrid();
        renderPkgList();
      } else {
        toast('✅ '+(MKT[mkt]||{n:mkt}).n+' atualizado','ok');
      }
      // Busca tracking e numLoja se necessário
      var semTrack=packages.filter(function(p){
        if(p.mkt!==mkt) return false;
        if(mkt==='ml') return !p.numLoja; // ML: busca numLoja (número loja virtual)
        return !p.numeracao&&(mkt==='tiktok'||mkt==='shopee'||mkt==='amazon'||mkt==='magalu');
      });
      if(semTrack.length>0){
        // Marca a trava JÁ, não só quando a fila começar: nos 800ms de espera a
        // bipagem enxergava "ninguém enriquecendo" e abria uma fila paralela
        // sobre os mesmos pedidos, dobrando as consultas.
        inicioFilaDetalhe();
        setTimeout(function(){
          fimFilaDetalhe();               // devolve a reserva; a fila abaixo assume a sua
          detectTrackingPkgs(semTrack);
        },800);
      }
    });
  })
  .catch(function(e){
    // (A226) a atualização do cartão falhou no meio: DIZ (antes o erro sumia e a pessoa ficava com o "Verificando…")
    console.warn('⚠ busca do cartão '+mkt+':',e&&e.message);
    toast('⚠ Não consegui atualizar '+(MKT[mkt]||{n:mkt}).n+' — tente de novo','err');
  });
}

// 20/12/2026 (auditoria do Codex A230 — "dados antigos de NF e rastreio substituem a atualização do pedido").
// O caso: "Se o Bling substitui a nota ou reemite a etiqueta no mesmo dia, a atualização restaura número, chave e rastreio
// anteriores sobre os recém-lidos." O teste dele: "Devolvi uma venda conhecida com novos valores nos três campos. A tela
// permaneceu com os três antigos." O aceite: "Diferenciar omissão de substituição confirmada, comparar pelo vínculo atual e
// retirar a referência superada da leitura ativa. Guardar o histórico e preservar a hora da última decisão."
// A regra, uma só pra toda leitura do Bling (lista, cartão, detalhe) — refsAplicarLeitura:
//   campo OMITIDO na leitura → fica o que o pacote já tinha (a complementação legítima);
//   o MESMO valor (pela régua do bipe: sem espaço, maiúsculo, zeros à esquerda) → nada muda;
//   OUTRO valor → SUBSTITUIÇÃO: vale o lido; o anterior sai da leitura ativa e vai pro histórico (`refsSuperadas`).
// A nota é número + chave JUNTOS: se é outra nota, o que a leitura não trouxe fica vazio (a completar), não o da antiga.
// Com o rastreio trocado, saem também os códigos da etiqueta anterior (volumes; os de envio que não são o nº da loja).
// O histórico viaja com o pacote: no download e no servidor (o MESMO bloco, copiado no server.js — o teste confere letra
// por letra), a referência superada não volta e a cópia velha de outro aparelho não desfaz a troca (refsMesclar).
/* ══ referências do pedido: a superada não volta (A230) ══ */
var REFS_MAX=24;
function refNorm(v){ return (v===undefined||v===null)?'':String(v).replace(/\s/g,'').toUpperCase(); }
function refIgual(a,b){ a=refNorm(a); b=refNorm(b); if(a===''||b==='') return false; if(a===b) return true; return /^\d+$/.test(a)&&/^\d+$/.test(b)&&a.replace(/^0+/,'')===b.replace(/^0+/,''); }
function refsDe(p){ return (p&&Array.isArray(p.refsSuperadas))?p.refsSuperadas.filter(function(x){ return !!x&&typeof x.c==='string'&&refNorm(x.v)!==''; }):[]; }
function refSuperadaEm(h,c,v){ var t=0; for(var i=0;i<h.length;i++){ if(h[i].c===c&&refIgual(h[i].v,v)) t=Math.max(t,Number(h[i].em)||1); } return t; }
function refSem(h,c,v){ return h.filter(function(x){ return !(x.c===c&&refIgual(x.v,v)); }); }
function refTeto(h){ return h.length<=REFS_MAX?h:h.map(function(x,i){ return {x:x,i:i}; }).sort(function(a,b){ return ((Number(a.x.em)||1)-(Number(b.x.em)||1))||(a.i-b.i); }).slice(-REFS_MAX).sort(function(a,b){ return a.i-b.i; }).map(function(o){ return o.x; }); }
function refArquivar(h,c,v,em,semTeto){ if(refNorm(v)==='') return h; var t=Math.max(Number(em)||1,refSuperadaEm(h,c,v)); h=refSem(h,c,v); h.push({c:c,v:refNorm(v),em:t}); return semTeto?h:h.slice(-REFS_MAX); }
function refsMesclar(r,atual,novo,novoVenceSemInfo){
  // (Codex #65) no download o destino É o atual (o mesmo objeto): guardo o que ele tinha antes de escrever, senão a referência
  // que perde some sem ir pro histórico
  if(r===atual){ var copia={}; Object.keys(atual).forEach(function(k){ copia[k]=atual[k]; }); atual=copia; }
  // (Codex #65) a marca de "superada" só veta a referência se for DEPOIS de ela ter sido adotada (a versão dela): o rastreio que
  // um aparelho arquivou e outro adotou de novo mais tarde vale
  var veta=function(s,t){ return (s&&t&&s<=t)?0:s; };
  var h=refsDe(atual), va=(atual&&atual.refsEm)||{}, vn=(novo&&novo.refsEm)||{}, ver={};   // refsEm: QUANDO a referência ativa foi adotada (a versão dela)
  refsDe(novo).forEach(function(x){ h=refArquivar(h,x.c,x.v,x.em,true); });
  // (Codex #65) a NOTA é um par: se cada lado tem OUTRA nota, vence um lado INTEIRO (número e chave dele — vazio também);
  // a chave de uma nota nunca completa o número de outra
  var an=refNorm(atual.nf), ac=refNorm(atual.nfChave), nn=refNorm(novo.nf), nc=refNorm(novo.nfChave), campos=[['numeracao','rastreio']];
  var tA=Math.max(Number(va.nf)||0,Number(va.chave)||0), tN=Math.max(Number(vn.nf)||0,Number(vn.chave)||0);
  // …e duas trocas de versões DIFERENTES são notas diferentes mesmo incompletas (uma só com o número, a outra só com a chave)
  // (se têm um campo IGUAL, é a mesma nota: aí um lado só completa o outro, como sempre)
  var mesmaNota=(an&&nn&&refIgual(an,nn))||(ac&&nc&&refIgual(ac,nc));
  if((an&&nn&&!refIgual(an,nn))||(ac&&nc&&!refIgual(ac,nc))||(tA&&tN&&tA!==tN&&!mesmaNota&&(an||ac)&&(nn||nc))){
    var sup=function(nf,ch){ return Math.max(nf?refSuperadaEm(h,'nf',nf):0, ch?refSuperadaEm(h,'chave',ch):0); };
    var sA=veta(sup(an,ac),tA), sN=veta(sup(nn,nc),tN), lado='', sabe=true;
    if(sA&&!sN) lado='n'; else if(sN&&!sA) lado='a'; else if(sA&&sN) lado=(sA<sN)?'a':'n'; else if(tA&&tN&&tA!==tN) lado=(tA<tN)?'n':'a'; else { lado=novoVenceSemInfo?'n':'a'; sabe=false; }
    var vence=(lado==='n')?novo:atual, perde=(lado==='n')?atual:novo, tv2=(lado==='n')?tN:tA;
    r.nf=refNorm(vence.nf)?vence.nf:''; r.nfChave=refNorm(vence.nfChave)?vence.nfChave:'';
    if(sabe){ h=refArquivar(h,'nf',perde.nf,tv2||1,true); h=refArquivar(h,'chave',perde.nfChave,tv2||1,true); }
    h=refSem(h,'nf',r.nf); h=refSem(h,'chave',r.nfChave);
    if(tv2){ ver.nf=tv2; ver.chave=tv2; }
  } else campos.push(['nf','nf'],['nfChave','chave']);
  campos.forEach(function(par){
    var f=par[0], c=par[1], a=refNorm(atual[f]), n=refNorm(novo[f]), ta=Number(va[c])||0, tn=Number(vn[c])||0, sa=veta(a?refSuperadaEm(h,c,a):0,ta), sn=veta(n?refSuperadaEm(h,c,n):0,tn), fica='';
    var soube=true;
    if(a&&n&&!refIgual(a,n)){ if(sa&&!sn) fica='n'; else if(sn&&!sa) fica='a'; else if(sa&&sn) fica=(sa<sn)?'a':'n'; else if(ta&&tn&&ta!==tn) fica=(ta<tn)?'n':'a'; else { fica=novoVenceSemInfo?'n':'a'; soube=false; } }
    else if(a&&n) fica='a';
    else if(n) fica=sn?'':'n';
    else if(a) fica=sa?'':'a';
    if(fica===''){ if(a||n) r[f]=''; return; }
    r[f]=(fica==='n')?novo[f]:atual[f];
    h=refSem(h,c,r[f]);
    // (Codex #65) os rastreios eram OUTROS: os volumes e códigos de envio são os do lado que venceu (depois saem os superados)
    if(c==='rastreio'&&a&&n&&!refIgual(a,n)){ var dono=(fica==='n')?novo:atual; ['codigosBip','volumes'].forEach(function(l){ if(Array.isArray(dono[l])) r[l]=dono[l].slice(); else if(Array.isArray(r[l])) r[l]=[]; }); if(dono.qtdVolumes>1) r.qtdVolumes=dono.qtdVolumes; }
    // (Codex #65) …e, havendo informação pra decidir, a referência que PERDEU vai pro histórico (com os códigos só dela): a cópia
    // dela que chegar depois, sem versão, não a reativa
    if(a&&n&&!refIgual(a,n)&&soube){
      var perdeu=(fica==='n')?atual:novo, ganhou=(fica==='n')?novo:atual, quando=((fica==='n')?tn:ta)||1;
      h=refArquivar(h,c,perdeu[f],quando,true);
      if(c==='rastreio'){ var doGanhador=[ganhou.numeracao,ganhou.numLoja].concat(Array.isArray(ganhou.volumes)?ganhou.volumes:[],Array.isArray(ganhou.codigosBip)?ganhou.codigosBip:[]);
        (Array.isArray(perdeu.volumes)?perdeu.volumes:[]).concat(Array.isArray(perdeu.codigosBip)?perdeu.codigosBip:[]).forEach(function(x){ if(!refIgual(x,perdeu.numLoja)&&!doGanhador.some(function(g){ return refIgual(g,x); })) h=refArquivar(h,'rastreio',x,quando,true); }); }
    }
    var tv=(fica==='n')?tn:((a&&n)?Math.max(ta,tn):ta); if(tv) ver[c]=tv;
  });
  // (Codex #65) nos volumes e códigos ativos vale a mesma régua: a marca anterior à adoção do rastreio não tira o código (e sai do histórico)
  var tr=Number(ver.rastreio)||0;
  ['codigosBip','volumes'].forEach(function(f){ if(Array.isArray(r[f])) r[f]=r[f].filter(function(v){ var sv=refSuperadaEm(h,'rastreio',v); if(sv&&tr&&sv<=tr){ h=refSem(h,'rastreio',v); return true; } return !sv; }); });
  h=refTeto(h);   // o teto corta as decisões mais ANTIGAS (por `em`), não as que chegaram por último
  if(h.length) r.refsSuperadas=h; else delete r.refsSuperadas;
  if(Object.keys(ver).length) r.refsEm=ver; else delete r.refsEm;
  return r;
}
/* ══ fim das referências ══ */
function refsAplicarLeitura(p,lido,agora){
  var h=refsDe(p), trocou={ rastreio:false, nf:false }, ve=(p.refsEm&&typeof p.refsEm==='object')?p.refsEm:{};
  var volL=Array.isArray(lido.volumes)?lido.volumes:[];   // (Codex #65) os volumes que ESTA leitura trouxe continuam valendo
  var num=refNorm(lido.numeracao), temCb=Array.isArray(lido.codigosBip)&&lido.codigosBip.length>0;
  if(num!==''){
    if(refNorm(p.numeracao)!==''&&!refIgual(p.numeracao,num)){
      var ficam=function(c){ return refIgual(c,num)||refIgual(c,p.numLoja)||(temCb&&lido.codigosBip.some(function(x){ return refIgual(x,c); }))||volL.some(function(x){ return refIgual(x,c); }); };
      h=refArquivar(h,'rastreio',p.numeracao,agora);
      (p.volumes||[]).concat(p.codigosBip||[]).forEach(function(c){ if(!ficam(c)) h=refArquivar(h,'rastreio',c,agora); });
      p.codigosBip=(p.codigosBip||[]).filter(ficam);
      if(Array.isArray(p.volumes)) p.volumes=p.volumes.filter(ficam);
      trocou.rastreio=true; ve.rastreio=agora;
    }
    p.numeracao=num;
    h=refSem(h,'rastreio',num);
  }
  volL.forEach(function(c){ h=refSem(h,'rastreio',c); });
  if(temCb){ p.codigosBip=lido.codigosBip; lido.codigosBip.forEach(function(c){ h=refSem(h,'rastreio',c); }); }
  var nfL=String(lido.nf===undefined||lido.nf===null?'':lido.nf).trim(), chL=refNorm(lido.nfChave);
  var outraNota=(chL!==''&&refNorm(p.nfChave)!==''&&!refIgual(p.nfChave,chL))||(nfL!==''&&refNorm(p.nf)!==''&&!refIgual(p.nf,nfL));
  if(outraNota){
    h=refArquivar(h,'nf',p.nf,agora); h=refArquivar(h,'chave',p.nfChave,agora);
    p.nf=nfL; p.nfChave=chL; trocou.nf=true; ve.nf=agora; ve.chave=agora;
    if(nfL!==''&&chL==='') p.nfIncompleta=true;   // a nota nova veio sem a chave: a busca complementar completa
  } else {
    if(nfL!==''&&refNorm(p.nf)==='') p.nf=nfL;
    if(chL!==''&&refNorm(p.nfChave)==='') p.nfChave=chL;
  }
  if(refNorm(p.nf)!==''&&refNorm(p.nfChave)!=='') delete p.nfIncompleta;
  if(p.nf) h=refSem(h,'nf',p.nf);
  if(p.nfChave) h=refSem(h,'chave',p.nfChave);
  if(h.length) p.refsSuperadas=h; else delete p.refsSuperadas;
  if(Object.keys(ve).length) p.refsEm=ve;
  if(trocou.rastreio||trocou.nf) console.log('🔁 #'+p.numero+': o Bling trocou '+(trocou.rastreio?'o rastreio ':'')+(trocou.nf?'a nota ':'')+'— a referência anterior saiu da leitura (guardada no histórico)');
  return trocou;
}

// 19/12/2026 (auditoria do Codex A227 — "resposta sem dados vira lista vazia confirmada e remove pendentes").
// O caso: a busca geral lia `d.data||[]` — um 200 com um objeto de erro (ou o `{}` que o servidor punha no lugar do corpo
// ilegível) virava "o Bling confirmou que não há nada em Verificado": sem coleta aberta, o aparelho apagava os pendentes do
// dia e mandava as remoções confirmadas. E a falha DEPOIS da 1ª página (a 2ª sem `data`) fechava a lista parcial como completa.
// Cada página agora é LIDA antes de valer: o corpo tem que ser a lista (`data` é uma lista) e cada pedido tem que trazer o
// identificador (`id`) e a situação (`situacao.id`) — sem a situação não dá pra dizer que ele saiu de Verificado.
// → { ok: a página inteira vale, pedidos: os que vieram inteiros }. Página que não vale = leitura INCOMPLETA: o que veio
// inteiro entra, quem não veio NÃO é removido, nada vai como confirmado pelo Bling, e a tela avisa.
function lerPaginaDoBling(d){
  if(!d||typeof d!=='object'||!Array.isArray(d.data)) return { ok:false, pedidos:[] };
  var numero=function(v){ return (typeof v==='number'||typeof v==='string') && /^\d+$/.test(String(v)); };
  var inteiros=d.data.filter(function(o){
    return !!o && typeof o==='object' && numero(o.id) && !!o.situacao && numero(o.situacao.id);
  });
  return { ok: inteiros.length===d.data.length, pedidos: inteiros };
}

function pullFromBling(){
  _listaLidaDesde=Date.now();   // (Codex #72) a lista começa a ser lida agora
  var btn=document.getElementById('syncBtn');
  btn.disabled=true; btn.innerHTML='<span class="spin"></span> Buscando...';
  var today=todayStr();
  // Busca só hoje: evita puxar centenas de pedidos antigos ainda em VERIFICADO
  // Usa ontem como margem de segurança para pedidos emitidos ontem mas verificados hoje
  var d30=new Date(); d30.setDate(d30.getDate()-30);
  var dateFrom30=d30.toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'});
  var all=[]; var page=1;
  var MAX_PAGINAS=12; // 1200 pedidos (era 4 = 400, e ainda assim confirmava a lista)
  var leituraIncompleta=false;   // (A227) a resposta do Bling não veio inteira (erro, corpo ilegível, fora do formato): dito na tela no fim
  function fetchPage(){
    apiFetch('/bling/pedidos/vendas?idSituacao=24&dataEmissaoInicial='+dateFrom30+'&pagina='+page+'&limite=100')
    .then(function(r){
      if(r.status===304||r.status!==200){leituraIncompleta=true;finishFetch(all,false);return;} // erro/sem-conteudo: NÃO confia, não limpa fantasmas
      // (A227) o corpo que não dá pra ler (JSON cortado) é leitura incompleta, igual ao erro — não "Erro" solto com a lista parcial jogada fora
      return r.json().then(function(d){return d;},function(){return null;}).then(function(d){
        var pagina=lerPaginaDoBling(d);
        if(!pagina.ok){
          console.warn('⚠ Busca no Bling: a página '+page+' não veio no formato da lista (ou trouxe pedido sem id/situação) — leitura incompleta: não removo ausentes nem confirmo a lista');
          leituraIncompleta=true;
          finishFetch(all.concat(pagina.pedidos),false);
          return;
        }
        var orders=pagina.pedidos;
        if(orders.length===0){finishFetch(all,true);return;} // HTTP 200 + lista vazia DE VERDADE (`data: []`): Bling confirmou que não há (mais) Verificado
        all=all.concat(orders);
        if(orders.length===100&&page<MAX_PAGINAS){page++;setTimeout(fetchPage,1000);}
        else if(orders.length===100){
          // Bateu o teto de páginas com a última página CHEIA: provavelmente há
          // mais pedidos. Entrega o que veio, mas com buscaOk=false — assim NÃO
          // remove os ausentes nem manda confirmado:true (senão os pedidos além
          // do teto sumiriam da tela e do servidor).
          console.warn('⚠ Busca no Bling parou no teto de '+MAX_PAGINAS+' páginas ('+all.length+' pedidos) — lista pode estar incompleta, não vou remover ausentes');
          flash('Muitos pedidos: lista pode estar incompleta','warn');
          finishFetch(all,false);
        }
        else finishFetch(all,true);
      });
    })
    .catch(function(e){flash('Erro: '+e.message,'err');resetSyncBtn();});
  }
  function finishFetch(all,buscaOk){
    if(all.length===0){
      // Remove pendentes "fantasma" SOMENTE se: a busca teve sucesso (HTTP 200 — o Bling
      // confirmou que não há nada em VERIFICADO) E ninguém está no meio de uma coleta
      // (pra não mexer em pacotes que o funcionário esteja bipando agora).
      // Fantasma = pedido que já saiu do Verificado (despachado/faturado por fora) mas
      // que o initApp ressuscita pra hoje todo dia. Coletados/problema são preservados.
      if(buscaOk && typeof limparDespachosRecebidos==='function') limparDespachosRecebidos({});   // (PR #48) nada em Verificado: o Bling confirmou os recebidos
      if(buscaOk && colSession.length===0){
        var antesF=packages.length;
        // Registra os IDs ANTES de filtrar: como a ausência não apaga mais nada no
        // servidor, sem essa lista os fantasmas voltariam no próximo download.
        packages.forEach(function(p){
          if(p.status==='pendente'&&p.date===todayStr()&&pkgsRemovidos.indexOf(p.blingId)===-1) pkgsRemovidos.push(p.blingId);
        });
        sv('expv5_pkgs_removidos', pkgsRemovidos);
        packages=packages.filter(function(p){return !(p.status==='pendente'&&p.date===todayStr());});
        // (A228) …ou há remoção que ainda não chegou no servidor (o envio dela falhou): esta consulta, vazia e concluída,
        // também a confirma — sem isto ela só ia de novo numa busca que trouxesse pedido
        if(packages.length!==antesF || pkgsRemovidos.length){
          if(packages.length!==antesF) sv('expv5_pkgs',packages);
          // Também é remoção CONFIRMADA pelo Bling (buscaOk já é true aqui):
          // avisa o servidor pra não aplicar o freio anti-apagamento.
          // (A228) a lista DESTA consulta é vazia — e é ela que vai: antes iam os IDs da busca anterior (o pedido removido
          // ia também como "o Bling devolveu", o servidor não o removia, e o download o trazia de volta)
          syncToServer(true,false,[]);
          if(packages.length!==antesF) console.log('🧹 '+(antesF-packages.length)+' pendente(s) fantasma removido(s) — não estavam mais em Verificado no Bling');
        }
      }
      var temHoje=packages.filter(function(p){return p.date===todayStr();}).length>0;
      // (A227) a leitura que não deu certo é dita SEMPRE (antes, com pedido na tela, ficava calada): nada mudou aqui
      if(!buscaOk) flash('Não consegui ler a lista do Bling — nada mudou aqui. Toque em Buscar de novo','warn');
      else if(!temHoje) flash('Nenhum pedido VERIFICADO no Bling','warn');
      renderMktGrid(); updateBadge(); resetSyncBtn(); return;
    }
    // DEBUG NF: loga os campos da 1ª ordem para identificar onde está a NF
    if(all.length>0){
      var sample=all[0];
      console.log('🔍 BLING SAMPLE KEYS:', Object.keys(sample));
      console.log('🔍 notaFiscal:', sample.notaFiscal);
      console.log('🔍 nfe:', sample.nfe);
      console.log('🔍 nota:', sample.nota);
      console.log('🔍 notasFiscais:', sample.notasFiscais);
      console.log('🔍 loja:', sample.loja);
      console.log('🔍 numeroPedidoLoja:', sample.numeroPedidoLoja);
      console.log('🔍 FULL:', JSON.stringify(sample).substring(0,800));
    }
    var newPkgs=all.map(function(o){
      var lojaId=String((o.loja&&o.loja.id)||'0');
      var svc=(o.transporte&&o.transporte.servico&&o.transporte.servico.nome)||
              (o.transporte&&o.transporte.transportadora&&o.transporte.transportadora.nome)||
              (o.loja&&o.loja.nome)||'';
      var mkt=lojaToMkt(lojaId)||svcToMkt(svc);
      var svcLow=svc.toLowerCase();
      var urgente=FLEX_KEYWORDS.some(function(u){return svcLow.indexOf(u)!==-1;});
      var etiqueta=String((o.numero||o.id||'')).trim().toUpperCase();
      // NF da listagem — usado como valor inicial, detectNF() vai confirmar/corrigir depois
      var nf=(o.notaFiscal&&o.notaFiscal.numero)
           ||(o.nfe&&o.nfe.numero)
           ||(o.nota&&o.nota.numero)
           ||'';
      if(nf) nf=String(nf).trim();
      // Número do pedido no marketplace (Bling guarda em numeroPedidoLoja ou loja.numeroPedido)
      var numLoja=(o.numeroPedidoLoja)||(o.numeroLoja)||(o.numeroloja)||(o.loja&&o.loja.numeroPedido)||(o.pedidoLoja&&o.pedidoLoja.numero)||'';
      // Extrai tracking da listagem (pode já estar disponível para Shopee, TikTok etc.)
      var numeracaoLista=(o.transporte&&o.transporte.volumes&&o.transporte.volumes[0]&&o.transporte.volumes[0].numeracao)||
                         (o.transporte&&o.transporte.codigoRastreamento)||'';
      // Ignora se for objeto JSON (ML/Magalu às vezes retornam objeto/GUID no campo numeracao)
      if(numeracaoLista && typeof numeracaoLista === 'object') numeracaoLista = '';
      if(numeracaoLista && String(numeracaoLista).indexOf('{') !== -1) numeracaoLista = '';
      if(numeracaoLista && /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(String(numeracaoLista).trim())) numeracaoLista = '';
      if(numeracaoLista) numeracaoLista=String(numeracaoLista).replace(/\s/g,'').toUpperCase();
      var nfChave=(o.notaFiscal&&o.notaFiscal.chave)||(o.nfe&&o.nfe.chave)||'';
      if(nfChave) nfChave=String(nfChave).replace(/\s/g,'');
      var contatoId=(o.contato&&o.contato.id)||'';
      var pedidoData=(o.data||'').substring(0,10); // YYYY-MM-DD
      var lojaIdStr=String((o.loja&&o.loja.id)||'');
      return {id:o.id,numero:o.numero,etiqueta:etiqueta,nf:nf,nfChave:nfChave,numLoja:String(numLoja||''),contatoId:String(contatoId),pedidoData:pedidoData,lojaId:lojaIdStr,
        destinatario:(o.contato&&o.contato.nome)||'—',
        servico:svc,lojaId:lojaId,mkt:mkt,urgente:urgente,numeracao:numeracaoLista,
        blingStatus:Number((o.situacao&&o.situacao.id)||0),
        dataPedido:o.data||'',date:today,pulledAt:nowTS(),
        status:'pendente',colT:null,obs:'',blingId:o.id};
    });
    /* Codex A207: os volumes de cada venda (da listagem) */
    for(var _iv=0;_iv<all.length&&_iv<newPkgs.length;_iv++) aplicarVolumes(newPkgs[_iv],all[_iv]);
    newPkgs=newPkgs.filter(function(p){
      if(!p.etiqueta || p.blingStatus!==24) return false;
      // Rejeita pedidos com mais de 30 dias (ex: 2024)
      // Pedidos com data futura (entrega agendada) são aceitos normalmente
      if(p.dataPedido){
        var d=new Date(p.dataPedido.substring(0,10)+'T12:00:00');
        var diffDias=(Date.now()-d.getTime())/(1000*60*60*24);
        if(diffDias>30) return false;
      }
      return true;
    });
    // ── MERGE ROBUSTO: busca por blingId em TODOS os packages (qualquer data)
    // Isso resolve devoluções de dias anteriores
    // IMPORTANTE: se tiver duplicatas, prioriza o que está coletado/problema
    var existingMap={};
    packages.forEach(function(p){
      var curr=existingMap[p.blingId];
      if(!curr){
        existingMap[p.blingId]=p;
      } else if(p.status==='coletado'||p.status==='problema'){
        // Prioriza status coletado/problema
        existingMap[p.blingId]=p;
      }
    });

    newPkgs.forEach(function(p){
      var ex=existingMap[p.blingId];
      // 16/12/2026 (auditoria do Codex A220 + PR #48): o pedido com o despacho GUARDADO neste aparelho (fechou sem rede, ou o
      // servidor recebeu e o Bling ainda não confirmou) não volta pra pendente — o coletado de dia anterior, e também o que a
      // poda do cache (SYNC_DIAS) já tirou daqui (sem `ex`): o despacho guardado é reenviado / reconciliado (09)
      // (2ª revisão) e o que veio como pendente (do servidor, republicado por outro aparelho): fica coletado aqui
      // (PR #49, Codex) a proteção vem DEPOIS de preservar os campos enriquecidos (volumes, códigos de bipe): se o despacho for
      // invalidado e o pacote voltar pendente, a conferência dos volumes continua exigida
      var aguardaD=(typeof despachoAguardando==='function' && despachoAguardando(p.blingId));
      if(aguardaD && !ex){ protegerDespachosGuardados([p]); console.log('📤 #'+p.numero+' com o despacho guardado — coletado, não pendente (o envio é refeito)'); return; }
      if(!ex) return; // pacote novo — fica com defaults
      if(ex.protegidoDespacho) p.protegidoDespacho=ex.protegidoDespacho;   // (PR #49, Codex) a marca da proteção atravessa o pull
      // Preserva campos enriquecidos independente da data
      if(ex.urgente) p.urgente=true; // CRITICAL: preserva flag FLEX/urgente
      if(ex.servico) p.servico=ex.servico;
      // (A230) o que ESTA leitura trouxe fica guardado; o pacote recomeça do que já se sabia, e a leitura entra por cima
      // pela regra única — antes o valor antigo era posto POR CIMA do recém-lido (a nota/etiqueta trocada nunca aparecia)
      var lidoRef={ numeracao:p.numeracao, nf:p.nf, nfChave:p.nfChave };
      var volLidos=(p.qtdVolumes>1&&Array.isArray(p.volumes))?p.volumes.slice():null;
      p.numeracao=ex.numeracao||''; p.nf=''; p.nfChave='';
      if(ex.codigosBip&&ex.codigosBip.length) p.codigosBip=ex.codigosBip; // preserva números de envio (QR/código ML)
      if(ex.qtdVolumes>1&&!(p.qtdVolumes>1)){ p.qtdVolumes=ex.qtdVolumes; p.volumes=ex.volumes||[]; }
      if(ex.volumesDoDetalhe) p.volumesDoDetalhe=true;   /* Codex A207: o detalhe trouxe os volumes */
      if(ex.nfChave) p.nfChave=ex.nfChave;
      // Propaga NF só se for do mesmo dia (evita NF errada de dia anterior)
      if(ex.nf&&ex.date===today) p.nf=ex.nf;
      if(ex.nfIncompleta) p.nfIncompleta=true;
      if(ex.refsSuperadas) p.refsSuperadas=ex.refsSuperadas;
      if(ex.refsEm) p.refsEm=ex.refsEm;
      // (Codex #65) a substituição é classificada sobre os volumes ANTERIORES; só depois entram os que a lista trouxe
      if(volLidos) p.volumes=Array.isArray(ex.volumes)?ex.volumes.slice():[];
      refsAplicarLeitura(p,lidoRef,Date.now());
      if(volLidos){
        p.volumes=volLidos;   // os volumes que a própria lista trouxe são os de agora (e valem: saem do histórico)
        var hv=refsDe(p); volLidos.forEach(function(c){ hv=refSem(hv,'rastreio',c); });
        if(hv.length) p.refsSuperadas=hv; else delete p.refsSuperadas;
      }
      if(aguardaD){
        if(ex.status==='coletado' && ex.date!==today){ p._aguardaDespacho=true; console.log('📤 #'+p.numero+' coletado em '+ex.date+' com o despacho guardado — fica como está (o envio é refeito)'); return; }
        if(ex.status==='pendente'){ protegerDespachosGuardados([p]); console.log('📤 #'+p.numero+' com o despacho guardado — coletado, não pendente (o envio é refeito)'); return; }
      }
      // ⚠ DEVOLUÇÃO: estava coletado/problema em DIA ANTERIOR mas voltou ao Bling como VERIFICADO (24)
      // IMPORTANTE: só considera devolução se passou mais de 48h desde a coleta
      // Se foi coletado recentemente, pode ser apenas delay na atualização do Bling
      if((ex.status==='coletado'||ex.status==='problema') && p.blingStatus===24 && ex.date!==today){
        // Coletado em dia ANTERIOR, mas AINDA está VERIFICADO no Bling = NÃO foi despachado.
        // O Bling é a fonte da verdade → traz de volta para HOJE como pendente, p/ ser expedido.
        // (atrasos de sincronização do mesmo dia são tratados no ramo 'ex.date===today' abaixo;
        //  aqui só entra cross-day, quando o Bling já teve tempo de sobra para processar.)
        var colTime = ex.colTs || 0; // colT é "HH:MM" (Invalid Date) — usa o timestamp real
        var horasDesdeColeta = colTime ? Math.round((Date.now()-colTime)/(1000*60*60)) : 0;
        p.status='pendente'; p.colT=null;
        console.log('↩ #'+p.numero+' ainda VERIFICADO (coletado em '+ex.date+', há '+horasDesdeColeta+'h) → volta p/ hoje pendente');
        toast('↩ '+p.numero+' voltou para expedição','warn');
      } else if(ex.date===today){
        // Mesmo dia: mantém status local
        // (19/12, A219) …e o INSTANTE dele (colTs), junto: a lista do Bling monta o pacote de novo, e sem isto o pacote
        // devolvido a pendente (colTs = a hora da volta) perdia o instante a cada busca — o download seguinte, com a coleta
        // antiga do servidor, o trazia de volta pra coletado. Estado, hora, instante e observação andam juntos.
        p.status=ex.status;
        p.colT=ex.colT;
        if(ex.colTs!=null) p.colTs=ex.colTs;
        p.obs=ex.obs;
      } else if(ex.status==='pendente' && p.blingStatus===24){
        // ⚠ PEDIDO ANTIGO AINDA PENDENTE: estava pendente em dia anterior e ainda está VERIFICADO
        // Traz para hoje para aparecer na expedição
        console.log('📦 Pedido #'+p.numero+' ainda VERIFICADO (era de '+ex.date+') → aparece hoje');
      } else if(ex.status==='coletado'||ex.status==='problema'){
        // Dia anterior mas já está DESPACHADO no Bling: ignora (não é devolução)
        // Não faz nada, mantém como pendente do pull
      }
      // Se era de outro dia e não foi devolvido: fica como pendente (novo pull)
    });

    // (PR #48, Codex) o despacho recebido pelo servidor: a lista COMPLETA que não traz mais o pedido em Verificado é a
    // confirmação do Bling (sai do registro); o que ainda está em Verificado vai pra reconciliação abaixo
    var emVerificadoD={}, recebidosEm24=[];
    newPkgs.forEach(function(p){ emVerificadoD[String(p.blingId)]=true; });
    if(typeof despachosPendentes==='function'){
      if(buscaOk===true) limparDespachosRecebidos(emVerificadoD);
      despachosPendentes().forEach(function(x){ if(!x.recebido) return; var ids=x.blingIds.filter(function(id){ return emVerificadoD[String(id)]&&!canceladosIds[String(id)]; }); if(ids.length) recebidosEm24.push({ lote:x.lote, ids:ids, bipes:x.bipes||{} }); });
    }
    newPkgs=newPkgs.filter(function(p){ return !p._aguardaDespacho; });   // (A220) a coleta de ontem fica como está
    // ── RECONCILIAÇÃO ──────────────────────────────────────────────────────
    // Pedidos que o app marcou 'coletado' mas que o Bling ainda mostra em VERIFICADO
    // (situação 24) — sinal de que o despacho não pegou. Re-despacha pelo servidor
    // (PATCH é idempotente). Cooldown de 8 min pra não competir com um despacho que
    // acabou de ser disparado nem gerar PATCHs repetidos a cada pull.
    var agoraRec=Date.now();
    if(!window._reconciliouEm || (agoraRec-window._reconciliouEm)>8*60*1000){
      var presos=newPkgs.filter(function(p){
        var ex=existingMap[p.blingId];
        return ex && ex.status==='coletado' && ex.date===today && p.blingStatus===24;
      }).map(function(p){return p.blingId;});
      // (PR #48, Codex) o despacho guardado que o servidor já recebeu e o Bling ainda mostra em Verificado: reconciliação com o
      // lote e o bipe dele (o servidor não repete a operação concluída e barra a invalidada)
      if(recebidosEm24.length&&typeof despacharNoServidor==='function'){
        window._reconciliouEm=agoraRec;
        recebidosEm24.forEach(function(x){ var bl={}; x.ids.forEach(function(id){ if(x.bipes[String(id)]) bl[String(id)]=x.bipes[String(id)]; }); despacharNoServidor(x.ids,true,x.lote,bl); });
      }
      if(presos.length>0){
        window._reconciliouEm=agoraRec;
        console.log('🔧 Reconciliação: '+presos.length+' coletado(s) ainda em Verificado → re-despachando');
        // 13/12 (Codex #41): a reconciliação diz DE QUE LOTE é a coleta de cada pedido (o lote do bipe de hoje). O servidor
        // barra a do lote cujo despacho ele invalidou (o pedido saiu de Verificado) e deixa passar a da coleta NOVA do
        // mesmo pedido — que, sem isto, ficava sem reenvio. Sem o lote (o bipe ainda não chegou neste aparelho): vai sem.
        if(typeof despacharNoServidor==='function'){
          var porLote={}, bipesRec={};
          presos.forEach(function(id){
            var l=loteDoBipeDeHoje(existingMap[id])||''; (porLote[l]=porLote[l]||[]).push(id);
            // (Codex #42) e a identidade do bipe dessa coleta: o servidor confere (o retirado não volta) e a recusa vem dele
            var ex=existingMap[id];
            if(l&&ex) for(var q=0;q<scans.length;q++){ var sq=scans[q]; if(sq&&sq.tipo!=='lote'&&sq.etiqueta===ex.etiqueta&&sq.date===ex.date&&sq.loteId===l){ bipesRec[String(id)]=scanIdOf(sq); break; } }
          });
          Object.keys(porLote).forEach(function(l){
            var bl={}; porLote[l].forEach(function(id){ if(bipesRec[String(id)]) bl[String(id)]=bipesRec[String(id)]; });
            despacharNoServidor(porLote[l],true,l||undefined,bl);
          });
        }
      }
    }

    // Log de rastreamento para qualquer pacote devolvido
    newPkgs.forEach(function(p){
      if(p.urgente&&p.status==='pendente'){
        console.log('✅ URGENTE pendente após merge: #'+p.numero+' urgente='+p.urgente+' mkt='+p.mkt);
      }
    });

    // Preserva expedidos de HOJE que não voltaram do Bling (já estão em DESPACHADO).
    // BUG CORRIGIDO: a regra antiga fazia new Date(colT) com colT="HH:MM" → Invalid
    // Date → NaN <= 48 sempre FALSO → todo coletado de hoje já despachado no Bling
    // era DESCARTADO a cada pull (Resumo do Dia perdia os Expedidos).
    // Como o rebuild abaixo só remove/recoloca pacotes de HOJE, basta preservar os
    // coletados/problema de hoje que não vieram no pull (os de dias anteriores nem
    // são removidos). Devolução do mesmo dia vem no pull (idsNovos) e é tratada no merge.
    var idsNovos={};
    newPkgs.forEach(function(p){idsNovos[p.blingId]=true;});
    var expedidosRecentes=packages.filter(function(p){
      if(p.status!=='coletado'&&p.status!=='problema') return false;
      if(idsNovos[p.blingId]) return false; // já veio no newPkgs (foi tratado no merge)
      return p.date===today;
    });
    // Remove todos os de hoje e substitui.
    // SÓ quando a busca foi COMPLETA (buscaOk). Se veio truncada (teto de páginas)
    // ou com erro, os pedidos que não vieram continuam existindo no Bling — remover
    // aqui os apagaria da tela e, no sync seguinte, do servidor.
    if(buscaOk){
      // Quais pedidos de HOJE existiam antes, pra saber quais o Bling confirmou
      // que sumiram. NUNCA marca como fantasma um pedido que está na COLETA EM
      // ANDAMENTO (colSession): o estoquista já bipou e ainda não fechou o lote —
      // removê-lo apagaria a bipagem em curso e impediria finalizar.
      var naColeta={}; (typeof colSession!=='undefined'?colSession:[]).forEach(function(et){ naColeta[et]=true; });
      var idsAntes={}; packages.forEach(function(p){ if(p.date===today && !naColeta[p.etiqueta]) idsAntes[p.blingId]=true; });
      // Pacotes da COLETA EM ANDAMENTO que o Bling não devolveu: são PRESERVADOS.
      // Sem isso o rebuild os apagava e o estoquista não conseguia fechar o lote.
      var idsNovos={}; newPkgs.forEach(function(p){ idsNovos[p.blingId]=true; });
      var daColeta=packages.filter(function(p){ return p.date===today && naColeta[p.etiqueta] && !idsNovos[p.blingId]; });
      if(daColeta.length) console.log('🔒 '+daColeta.length+' pacote(s) da coleta em andamento preservados no rebuild');
      packages=packages.filter(function(p){return p.date!==today;});
      packages=newPkgs.concat(daColeta).concat(expedidosRecentes).concat(packages);
      var idsDepois={}; packages.forEach(function(p){ idsDepois[p.blingId]=true; });
      Object.keys(idsAntes).forEach(function(id){
        if(!idsDepois[id] && pkgsRemovidos.indexOf(id)===-1) pkgsRemovidos.push(id);
      });
      if(pkgsRemovidos.length){
        sv('expv5_pkgs_removidos', pkgsRemovidos);
        console.log('👻 '+pkgsRemovidos.length+' pedido(s) saíram do Bling — serão removidos do servidor');
      }
    } else {
      // Busca incompleta: só acrescenta/atualiza o que veio, sem remover nada.
      var idsRecebidos={}; newPkgs.forEach(function(p){idsRecebidos[p.blingId]=true;});
      packages=newPkgs.concat(packages.filter(function(p){return !idsRecebidos[p.blingId];}));
      console.warn('⚠ Busca incompleta: pedidos ausentes NÃO foram removidos');
    }
    // Remove duplicatas por blingId (mantém o primeiro, que é o mais recente)
    var seen={};
    packages=packages.filter(function(p){
      if(seen[p.blingId]) return false;
      seen[p.blingId]=true;
      return true;
    });
    sv('expv5_pkgs',packages);
    // buscaOk=true => o Bling confirmou a lista; se pedidos sumiram foi remoção
    // legítima de fantasma. Marca confirmado p/ o servidor não aplicar o freio.
    // Manda também os IDs que o BLING devolveu: é isso que autoriza o servidor a
    // considerar um pedido "de volta" (a carga do celular inclui cache/histórico).
    // (A228) os IDs vão NO envio, junto com a confirmação — da mesma consulta
    syncToServer(buscaOk === true, false, newPkgs.map(function(p){return String(p.blingId);})); // sincroniza packages para outros dispositivos (desktop)
    toast(newPkgs.length+' pedidos carregados','ok');
    // (A227) o Bling parou no meio (erro ou resposta fora do formato numa página): o que veio entrou, e a tela DIZ que pode faltar
    if(leituraIncompleta) flash('O Bling respondeu pela metade — pode faltar pedido. Toque em Buscar de novo','warn');
    renderMktGrid(); updateBadge();
    // Detecta FLEX em todos os ML e Shopee pendentes
    var mlPkgs=newPkgs.filter(function(p){return p.mkt==='ml'||p.mkt==='shopee';});
    var mlSemFlex=mlPkgs.filter(function(p){return !p.urgente;});
    var mlJaFlex=mlPkgs.filter(function(p){return p.urgente;});
    if(mlJaFlex.length>0) console.log('⚡ '+mlJaFlex.length+' já marcados como FLEX (do merge)');
    // Busca tracking: primeiro FLEX ML, depois TikTok/Shopee/etc em SEQUÊNCIA
    // (evita rate limit 429 do Bling ao rodar os dois em paralelo)
    var semTracking=newPkgs.filter(function(p){
      if(p.mkt==='ml'&&!p.urgente&&(!p.numLoja||!p.numeracao)) return true;
      // Shopee vai pelo detectFlexML — não duplicar aqui
      return !p.numeracao && (p.mkt==='tiktok'||p.mkt==='magalu'||p.mkt==='amazon');
    });
    var semTracking_count=semTracking.length;
    if(semTracking_count>0) toast('Buscando tracking de '+semTracking_count+' pedido(s)... aguarde','warn');
    if(mlSemFlex.length>0||mlPkgs.length>0){
      var mlParaDetectar=typeof mlSemFlex!=='undefined'?mlSemFlex:mlPkgs;
      // (A233) o que tem lacuna primeiro (a ordem de antes entre eles), e a resposta dividida com os outros aparelhos
      mlParaDetectar=mlParaDetectar.filter(lacunaDoDetalhe).concat(mlParaDetectar.filter(function(p){return !lacunaDoDetalhe(p);}));
      detectFlexML(mlParaDetectar, function(){
        if(semTracking.length>0){
          detectTrackingPkgs(semTracking);
        } else {
          // Após FLEX, busca NF de TODOS (ML + outros)
toast('✅ Tudo carregado!','ok');
        }
      }, true);
    } else if(semTracking.length>0){
      detectTrackingPkgs(semTracking);
    }

    setTimeout(function(){
      var semNFfinal=packages.filter(function(p){return p.date===todayStr()&&(!p.nf||p.nfIncompleta);});   // (A230) + a nota trocada que veio sem a chave
      if(semNFfinal.length>0) detectNF(semNFfinal,null);
    },10000);
    resetSyncBtn();
  }
  function resetSyncBtn(){
    lastPullAt=Date.now();
    btn.disabled=false;
    btn.innerHTML='<svg width="18" height="18" viewBox="0 0 16 16" fill="none"><path d="M8 2v9M4 8l4 4 4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 13h12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg> Buscar no Bling';
  }
  fetchPage();
}
