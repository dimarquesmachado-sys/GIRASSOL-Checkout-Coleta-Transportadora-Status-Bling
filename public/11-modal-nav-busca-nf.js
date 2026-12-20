// ═══ MODAL — fechar com botão Voltar Android ═══
var histCompletoCarregado = false;   // evita rebaixar o conjunto completo toda vez
function closeTopModal(){
  var modals=document.querySelectorAll('.modal-overlay');
  if(modals.length>0){
    modals[modals.length-1].remove();
    // Remove o estado de histórico que foi empurrado ao abrir
    if(history.state&&history.state.modal){
      history.back();
    }
    return true;
  }
  return false;
}

// Botão Voltar do Android — intercepta e mantém no site
window.addEventListener('popstate',function(e){
  // Se tem modal aberto, fecha o modal
  if(document.querySelector('.modal-overlay')){
    document.querySelector('.modal-overlay').remove();
    history.pushState({app:true},''); // re-empurra estado para continuar interceptando
    return;
  }
  // Se tem card de loja aberto
  if(activeMkt){
    // PROTEÇÃO: coleta com pacotes já bipados NÃO é fechada pelo botão Voltar
    // (evita perder a coleta com um toque acidental). Para fechar, usar o X.
    if(typeof colSession!=='undefined' && colSession && colSession.length>0){
      history.pushState({app:true},''); // mantém no site e segue interceptando
      if(typeof toast==='function') toast('⚠ Coleta em andamento — toque no X para fechar','warn');
      return;
    }
    // Card aberto SEM bipes: pode fechar normalmente
    closeColeta();
    history.pushState({app:true},'');
    return;
  }
  // Caso contrário, re-empurra estado para não sair do site
  history.pushState({app:true},'');
});

// Empurra estado inicial ao carregar para interceptar o primeiro "voltar"
(function(){
  if(window.history&&window.history.pushState){
    history.pushState({app:true},'');
  }
})();

function openModal(html){
  history.pushState({modal:true},'');
  var modal=document.createElement('div');
  modal.className='modal-overlay';
  modal.innerHTML=html;
  // Fecha ao clicar no overlay (não nos elementos internos)
  modal.addEventListener('click',function(e){
    if(e.target===modal) closeTopModal();
  });
  // Impede propagação de cliques internos (resolve problema no desktop)
  modal.addEventListener('click',function(e){
    if(e.target!==modal) e.stopPropagation();
  });
  document.body.appendChild(modal);
  return modal;
}

// ═══ NAV ═══
function showPage(page){
  document.getElementById('pageRomaneio').style.display=page==='romaneio'?'block':'none';
  document.getElementById('pageDia').style.display=page==='dia'?'block':'none';
  document.getElementById('pageHist').style.display=page==='historico'?'block':'none';
  document.getElementById('navRom').className='nav-btn'+(page==='romaneio'?' active':'');
  document.getElementById('navDia').className='nav-btn'+(page==='dia'?' active':'');
  document.getElementById('navHist').className='nav-btn'+(page==='historico'?' active':'');
  if(page==='dia'){
    if(!diaSelectedDate) updateDiaLabel();
    renderDia();
    // A aba Dia deixa escolher QUALQUER data pelas setas e pelo calendário, e lê
    // os lotes do cache local. Com a janela leve, um aparelho novo não teria os
    // dias antigos — busca o conjunto completo uma vez e redesenha.
    if(!histCompletoCarregado){
      // Só marca como carregado se o download REALMENTE deu certo — senão a tela
      // ficaria com histórico incompleto sem nunca tentar de novo nesta sessão.
      loadFromServer(function(ok, inteiro){ if(ok){ if(inteiro) histCompletoCarregado = true; renderDia(); } }, true);   // (A218) só o histórico INTEIRO marca como carregado
    }
  }
  if(page==='historico'){
    // Busca dados atualizados do servidor antes de renderizar
    console.log('📂 Carregando histórico do servidor...');
    // completo=true: só AQUI o histórico inteiro é baixado (antes vinha em todo
    // ciclo de 30s, junto com milhares de registros que a tela nem usava).
    loadFromServer(function(ok, inteiro){
      if(ok&&inteiro){ histCompletoCarregado = true; console.log('✅ Histórico carregado'); }   // (A218) parcial não conta como inteiro
      else console.warn('⚠ Histórico: '+(ok?'veio só parte':'download falhou')+' — mostrando o que há em cache');
      renderHistorico();
    }, true);
  }
  if(page==='romaneio'){
    // Auto-refresh: se passaram mais de 2 minutos desde a última busca, atualiza
    var mins2=2*60*1000;
    if(lastPullAt>0&&Date.now()-lastPullAt>mins2){
      var btn=document.getElementById('syncBtn');
      if(btn&&!btn.disabled) pullFromBling();
    }
  }
}
function updateBadge(){
  var n=todayPkgs().filter(function(p){return p.status==='pendente';}).length;
  var b=document.getElementById('nbRom');
  b.textContent=n; b.className='nav-badge'+(n>0?' show':'');
}
function flash(msg,type){toast(msg,type);}
function toast(msg,type){
  type=type||'ok';
  var a=document.getElementById('toasts');
  var t=document.createElement('div');
  t.className='toast t-'+type; t.textContent=msg;
  a.appendChild(t); setTimeout(function(){t.remove();},2800);
}
function exportCSV(){
  var diaDate=getDiaDate();
  var rows=[['Número','Marketplace','Destinatário','Serviço','Rastreio','Separado','Coletado','Status','Obs']];
  packages.filter(function(p){return p.date===diaDate;}).forEach(function(p){
    rows.push([p.numero,(MKT[p.mkt]||{n:p.mkt}).n,p.destinatario,p.servico,p.numeracao||'',p.pulledAt,p.colT||'',p.status,p.obs||'']);
  });
  var csv=rows.map(function(r){return r.map(function(c){return '"'+String(c||'').replace(/"/g,'""')+'"';}).join(',');}).join('\n');
  var a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));
  a.download='expedicao_'+getDiaDate()+'.csv'; a.click();
}
// clearDay REMOVIDA (auditoria 09/09): apagava TODOS os pacotes e bipagens do
// dia sem registrar lápide — o sync seguinte ressuscitaria os scans e o cache
// local ficaria inconsistente. Não havia botão nem chamada para ela (conferido
// no index.html e nos módulos). Nenhum registro foi excluído; só o código morto.

// ═══ BUSCA NF ═══
// A NF não vem no pedido — precisa consultar endpoint separado /nfe
var nfBuscaEmAndamento = false;
function detectNF(pkgsSemNF, onDone){
  // Busca NF para todos os pedidos sem NF — EM LOTE (muito mais rápido)
  if(pkgsSemNF.length===0){ if(onDone) onDone(); return; }
  // Trava: o pull roda de 10 em 10 min e o operador ainda pode clicar em "Buscar
  // no Bling". Sem isso, várias buscas de NF rodavam ao mesmo tempo, empilhando
  // chamadas ao Bling e deixando o app lento pra todo mundo.
  if(nfBuscaEmAndamento){ console.log('🧾 detectNF já em andamento — ignorando'); if(onDone) onDone(); return; }
  nfBuscaEmAndamento = true;
  // Rede de segurança: se a requisição ficar pendurada, a trava é solta sozinha —
  // senão esta aba pararia de buscar NF até o operador recarregar a página.
  var nfDestravar = setTimeout(function(){
    if(nfBuscaEmAndamento){ nfBuscaEmAndamento = false; console.warn('🧾 detectNF passou de 90s — trava liberada'); }
  }, 90000);
  function nfFim(){ clearTimeout(nfDestravar); nfBuscaEmAndamento = false; }
  console.log('🧾 detectNF batch para '+pkgsSemNF.length+' pedidos sem NF');
  
  var pedidos = pkgsSemNF.map(function(p){ return { blingId: p.blingId, numero: p.numero }; });
  
  apiFetch('/nfs-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pedidos: pedidos })
  })
  .then(function(r){ return r.json(); })
  .then(function(data){
    var nfs = data.nfs || {};
    var found = 0;
    
    Object.keys(nfs).forEach(function(blingId){
      var nf = nfs[blingId];
      var p = packages.find(function(x){ return String(x.blingId) === String(blingId); });
      // (A230) o pacote que JÁ tem nota (a trocada, esperando a chave) só aceita a chave da MESMA nota: a resposta deste
      // lote pode vir do cache do servidor (4 h) com a nota anterior — ela não pode desfazer a troca
      if(p && nf.numero && p.nf && !refIgual(p.nf, nf.numero)) return;
      // (Codex #65) …e também sem número local: nota/chave que o histórico diz superada, ou chave que não é a do pacote, não volta
      if(p && nf.numero){
        var hN=refsDe(p);
        if(refSuperadaEm(hN,'nf',nf.numero)) return;
        if(nf.chave && refSuperadaEm(hN,'chave',nf.chave)) return;
        if(nf.chave && p.nfChave && !refIgual(p.nfChave, nf.chave)) return;
      }
      if(p && nf.numero){
        p.nf = String(nf.numero).trim();
        if(nf.chave){ p.nfChave = String(nf.chave).replace(/\s/g,''); delete p.nfIncompleta; }
        found++;
        console.log('✅ NF #'+p.numero+': '+p.nf);
      }
    });
    
    nfFim();
    sv('expv5_pkgs', packages);
    syncToServer();
    renderMktGrid();
    if(activeMkt) renderPkgList();
    if(onDone) onDone();
  })
  .catch(function(e){
    nfFim();
    console.error('❌ detectNF batch erro:', e.message);
    if(onDone) onDone();
  });
}
