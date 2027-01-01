/* 17/12/2026 — NENHUM SEGREDO SAI (saida-sem-segredo.js): a rede da saída entra ANTES de tudo, pra valer também pro que o
   boot escreve no log. O dono, depois de ver a ADMIN_KEY dele dentro de um JSON de outro serviço: "Jamais pode entregar a
   admin key ou outras senhas." Corpo e cabeçalho de toda resposta e o log trocam por asteriscos o valor das variáveis com
   nome de segredo (ADMIN_KEY, SESSION_SECRET, SUPABASE_KEY, BLING_*, BLING_RITMO_KEY) e os tokens do Bling guardados em
   /data/bling-tokens.json (relido a cada minuto); o log, também a senha de cada usuário do USERS. Emergência:
   SEGREDOS_SAIDA=desligado. */
/* 27/12/2026 — a senha da equipe num lugar só (EQUIPE_SENHAS): antes do login ler o USERS, e da rede da saída */
require('./senhas-da-equipe').aplicar();
const saidaSemSegredo = require('./saida-sem-segredo');
saidaSemSegredo.instalar({ pastasDeToken: [{ pasta: '/data', fundo: 0 }] });
const express = require('express');
const fetch = require('node-fetch');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const BLING_BASE = 'https://api.bling.com.br/Api/v3';

const CLIENT_ID      = process.env.BLING_CLIENT_ID || '';
const CLIENT_SECRET  = process.env.BLING_CLIENT_SECRET || '';
// Sem a env, gera um segredo ALEATÓRIO no boot em vez de usar um valor fixo — o
// valor fixo estava no repositório público e permitia forjar um token de sessão.
// Pior caso agora: as sessões caem num restart (e o log avisa), nunca alguém entra.
// Segredo da sessão: usa a env; sem ela, gera UMA vez e guarda no disco. Assim
// não volta a ser o valor fixo que estava no repositório público (dava pra forjar
// sessão) nem muda a cada boot (o que derrubaria o login do galpão em todo deploy).
function segredoSessao() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const F = '/data/session-secret';
  try { if (fs.existsSync(F)) { const v = fs.readFileSync(F, 'utf8').trim(); if (v) return v; } } catch (e) {}
  const novo = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(F, novo);
    console.warn('⚠ SESSION_SECRET não configurada — gerei um segredo e salvei em ' + F + '. Configure no Render.');
  } catch (e) {
    console.warn('⚠ SESSION_SECRET não configurada e não consegui gravar no disco — as sessões vão cair a cada restart.');
  }
  return novo;
}
const SESSION_SECRET = segredoSessao();
if (!process.env.USERS) console.error('⛔ USERS não configurada — NINGUÉM consegue logar (login responde 503). Configure a variável no Render.');
// Chave p/ rotas de diagnóstico/admin (acessadas pelo navegador com ?k=CHAVE).
// Sem a env ADMIN_KEY configurada, essas rotas ficam DESLIGADAS (404) — seguro por padrão.
const ADMIN_KEY = process.env.ADMIN_KEY || '';
/* 17/12/2026: a chave vale também pelo HEADER x-admin-key — é como os outros serviços (o Mover-Pedidos) vão passar a chamar,
   pra chave não viajar na URL (URL vai pra mensagem de erro de rede, log de proxy e histórico). O ?k= segue valendo. */
function adminOk(req){ return !!ADMIN_KEY && (req.get('x-admin-key') === ADMIN_KEY || req.query.k === ADMIN_KEY); }

let accessToken  = process.env.BLING_ACCESS_TOKEN || '';
let refreshToken = process.env.BLING_REFRESH_TOKEN || '';
let tokenExpires = accessToken ? Date.now() + 50 * 60 * 1000 : 0;

function parseUsers() {
  // FALHA FECHADA (12/08): antes, sem a env USERS o sistema caía numa senha fixa
  // que está no repositório público — um restore ou serviço novo mal configurado
  // abriria o app inteiro. Agora, sem USERS, simplesmente não existe usuário.
  const raw = process.env.USERS || '';
  if (!raw.trim()) return [];
  return raw.split(',').map(p => {
    const [nome, senha] = p.split(':');
    return { nome: (nome || '').trim(), senha: (senha || '').trim() };
  }).filter(u => u.nome && u.senha);
}


// ── Sessões STATELESS (token assinado) ──────────────────────────────────────
// O token carrega o usuário + validade + assinatura HMAC. O servidor valida pela
// assinatura, SEM guardar nada na memória. Assim a sessão sobrevive a restarts do
// Render (deploy/crash). Antes, o Map em memória zerava no restart e deslogava todo
// mundo de uma vez — problema crítico no iPhone, que recarrega o app ao voltar do
// background e revalida o login, caindo no loop de "volta pro login".
const SESSION_TTL = 24 * 60 * 60 * 1000; // 24h
function generateToken(user) {
  const payload = Buffer.from(JSON.stringify({ u: user, exp: Date.now() + SESSION_TTL })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return payload + '.' + sig;
}
function verifyToken(tok) {
  if (!tok) return null;
  const parts = String(tok).split('.');
  if (parts.length !== 2) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(parts[0]).digest('base64url');
  if (parts[1] !== expectedSig) return null; // assinatura inválida (adulterado ou token antigo formato aleatório)
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString()); } catch (e) { return null; }
  if (!payload.exp || Date.now() > payload.exp) return null; // expirado
  return estaNaLista(payload.u) ? payload.u : null;
}
// 26/12/2026 — quem saiu da lista (USERS) perde o acesso na hora: antes a sessão dele valia até vencer (24 h). Vale também pra foto.
const estaNaLista = (nome) => typeof nome === 'string' && parseUsers().some(u => u.nome === nome);

// 25/12/2026 — as fotos só com login: o cookie que o <img> manda (fotos-com-login.js) vence junto com a sessão
const { criar: criarCookieFoto, tipoDaFoto, CAMINHO: CAMINHO_FOTO } = require('./fotos-com-login.js');
const cookieFoto = criarCookieFoto({ segredo: SESSION_SECRET });

function requireAuth(req, res, next) {
  // Sem USERS configurada não existe usuário válido — nem para tokens que já
  // estavam no navegador. Senão, remover a env de um serviço em uso não fecharia
  // o acesso de quem já estava logado.
  if (parseUsers().length === 0) {
    return res.status(503).json({ error: 'Login indisponível: usuários não configurados.' });
  }
  const user = verifyToken(req.headers['x-session-token']);
  if (!user) return res.status(401).json({ error: 'Sessão expirada.' });
  req.user = user;
  next();
}

app.use((req, res, next) => { saidaSemSegredo.protegerResposta(res, req); next(); });   /* 17/12: toda resposta passa pela rede dos segredos */
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Session-Token');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

/* 26/12/2026: a volta da autorização do Bling só troca o login depois que o admin confirma (autorizacao-confirmada.js) */
app.all('/callback', require('./autorizacao-confirmada.js').naFrente({ chave: () => ADMIN_KEY }));
/* 26/12/2026: até 50 MB só de quem está logado; sem login, o pouco que o login precisa (corpo-so-com-login.js) */
app.use(require('./corpo-so-com-login.js').criar(express, { logado: (req) => !!verifyToken(req.headers['x-session-token']) }));
// Arquivos estáticos. JS e HTML são servidos com "no-cache" (o navegador pode
// guardar, mas DEVE revalidar com o servidor antes de usar) — assim todo deploy
// novo é pego automaticamente, sem precisar limpar cache no celular.
app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  lastModified: true,
  setHeaders: function(res, filePath){
    if(filePath.endsWith('.js') || filePath.endsWith('.html')){
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=86400'); // imagens/css: 1 dia
    }
  }
}));

app.get('/callback', async (req, res) => {
  const code = req.query.code;
  if (!code) return res.send('<h2>Erro: código não encontrado na URL.</h2>');
  try {
    const credentials = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
    const r = await fetch('https://api.bling.com.br/Api/v3/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': `Basic ${credentials}`,
      },
      body: new URLSearchParams({ grant_type: 'authorization_code', code }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(JSON.stringify(data));

    accessToken  = data.access_token;
    refreshToken = data.refresh_token;
    tokenExpires = Date.now() + (data.expires_in * 1000) - (5 * 60 * 1000);
    console.log('✅ Tokens obtidos! Expira em:', new Date(tokenExpires).toLocaleTimeString('pt-BR'));
    saveTokensToDisk(); // salva no disco persistente

    res.send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
      <style>body{font-family:sans-serif;background:#0C0E13;color:#EBE9E2;padding:40px;max-width:700px;margin:0 auto}
      h2{color:#2ECC8A} .box{background:#181B24;border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:16px;margin:12px 0;word-break:break-all;font-family:monospace;font-size:12px}
      .lbl{font-size:11px;color:#8B8D9B;text-transform:uppercase;margin-bottom:6px}
      .warn{background:rgba(46,204,138,.13);border:1px solid rgba(46,204,138,.3);border-radius:8px;padding:14px;color:#2ECC8A;margin-top:20px;font-size:13px;line-height:1.6}
      button{background:#2ECC8A;color:#071A0F;border:none;padding:8px 16px;border-radius:6px;cursor:pointer;font-weight:600;margin-top:6px}
      code{background:#111;padding:2px 6px;border-radius:4px;font-size:11px}
      </style></head><body>
      <h2>✅ Tokens gerados e salvos com sucesso!</h2>
      <div class="warn">
        ✅ <strong>Pronto! Não precisa fazer mais nada.</strong><br><br>
        Os tokens foram salvos automaticamente no disco persistente do servidor.
        O sistema vai renovar sozinho a partir de agora.<br><br>
        Pode fechar esta página.
      </div>
      <!-- Os tokens NÃO são mais exibidos aqui (11/08). Esta rota é pública por
           exigência do OAuth do Bling, então imprimir access/refresh token na tela
           entregava a credencial da empresa a quem abrisse a URL, e ela ficava no
           histórico do navegador. Os tokens já são salvos no disco automaticamente. -->
      </body></html>`);
  } catch (e) {
    // Detalhe do erro só no log do servidor: a mensagem vem do provedor e pode
    // conter dados sensíveis, além de virar HTML se ecoada na página.
    console.error('Erro callback:', e.message);
    res.status(400).send('<h2 style="color:red">Não foi possível concluir a autorização</h2>' +
      '<p>O código pode ter expirado. Acesse o Link de Convite novamente.</p>');
  }
});

// ═══ PERSISTÊNCIA DE TOKEN EM DISCO ═══
// Salva tokens em /data (disco persistente do Render) para sobreviver a restarts/crashes.
// NÃO usa a API do Render (que reiniciava o servidor e causava o loop de invalid_grant).
const TOKEN_FILE = '/data/bling-tokens.json';

function saveTokensToDisk() {
  try {
    /* 26/12/2026: grava ao lado e troca no fim — escrito por cima, uma queda no meio deixava o login do Bling pela metade (ele é de uso único) */
    const tmp = TOKEN_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({
      accessToken, refreshToken, tokenExpires, savedAt: new Date().toISOString()
    }), { mode: 0o600, flush: true });
    fs.renameSync(tmp, TOKEN_FILE);
    console.log('💾 Tokens salvos no disco:', TOKEN_FILE);
  } catch (e) {
    console.warn('⚠ Não foi possível salvar tokens no disco:', e.message);
  }
}

function loadTokensFromDisk() {
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      const t = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
      if (t.refreshToken) {
        accessToken  = t.accessToken  || accessToken;
        refreshToken = t.refreshToken || refreshToken;
        tokenExpires = t.tokenExpires || tokenExpires;
        console.log('📂 Tokens carregados do disco (salvos em '+(t.savedAt||'?')+')');
        return true;
      }
    }
  } catch (e) {
    console.warn('⚠ Erro ao ler tokens do disco:', e.message);
  }
  console.log('📂 Sem tokens no disco — usando variáveis de ambiente');
  return false;
}

// Uma renovação por vez. Sem isso, várias chamadas que pegassem o token vencido
// ao mesmo tempo disparavam refreshes simultâneos com o MESMO refresh token —
// o Bling rotaciona esse token, então o segundo recebia invalid_grant e a
// integração podia cair no meio do expediente. Agora todos esperam a mesma.
let refreshEmAndamento = null;
async function refreshAccessToken() {
  if (refreshEmAndamento) return refreshEmAndamento;
  refreshEmAndamento = (async () => {
    try { return await _refreshAccessToken(); }
    finally { refreshEmAndamento = null; }
  })();
  return refreshEmAndamento;
}
async function _refreshAccessToken() {
  if (!refreshToken || !CLIENT_ID || !CLIENT_SECRET) {
    console.warn('⚠ Sem refresh token ou credenciais para renovar');
    return false;
  }
  try {
    console.log('🔄 Renovando token...');
    const credentials = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
    const r = await fetch('https://api.bling.com.br/Api/v3/oauth/token', {
      method: 'POST',
      timeout: 30000, // sem timeout, uma conexão pendurada aqui travaria a fila de despacho inteira
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': `Basic ${credentials}`,
      },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(JSON.stringify(data));

    accessToken  = data.access_token;
    if (data.refresh_token) refreshToken = data.refresh_token;
    tokenExpires = Date.now() + (data.expires_in * 1000) - (5 * 60 * 1000);

    console.log('✅ Token renovado! Próxima renovação:', new Date(tokenExpires).toLocaleTimeString('pt-BR'));

    // Salva no disco (instantâneo, NÃO reinicia o servidor)
    saveTokensToDisk();
    return true;
  } catch (e) {
    console.error('❌ Erro ao renovar token:', e.message);
    return false;
  }
}

setInterval(async () => {
  if (tokenExpires > 0 && Date.now() > tokenExpires - 5 * 60 * 1000) {
    await refreshAccessToken();
  }
}, 2 * 60 * 1000);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── FREIO GLOBAL DE 429 (03/09) ───────────────────────────────────────────────
// O limite de requisições é da CONTA do Bling, não deste serviço. Quando outra
// rotina (ex: um backfill) estoura o teto, este app levava 429 e RETENTAVA por
// conta própria, em cada chamada — a fila de despacho sozinha fazia ~70 tentativas
// a cada 5 min, todas recusadas. Isso não recupera nada e ainda ajuda a manter o
// limite estourado (chegamos à tentativa 18 do mesmo pedido).
// Agora o primeiro 429 PAUSA todas as chamadas por um tempo crescente, e um
// sucesso libera. Recuar é o que faz a cota voltar.
// A pausa é gravada em disco: um Retry-After longo (cota diária) era zerado por
// qualquer deploy/restart do Render, e 5s depois do boot a fila voltava a chamar
// o Bling antes do prazo — recriando a sequência de 429 a cada reinício.
const PAUSA_FILE = '/data/bling-pausa.json';
let blingPausaAte = 0;
let bling429Seguidos = 0;
function salvarPausa() {
  // Temporário + rename, igual à fila de despacho: escrever direto no arquivo
  // final podia deixá-lo truncado numa queda, e aí o boot seguinte ignorava o
  // JSON inválido e voltava a chamar o Bling antes do prazo.
  const tmp = PAUSA_FILE + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify({ ate: blingPausaAte, seguidos: bling429Seguidos }));
    fs.renameSync(tmp, PAUSA_FILE);
  } catch (e) { /* pausa continua valendo em memória */ }
}
function carregarPausa() {
  try {
    if (!fs.existsSync(PAUSA_FILE)) return;
    const d = JSON.parse(fs.readFileSync(PAUSA_FILE, 'utf8')) || {};
    if (d.ate && d.ate > Date.now()) {
      blingPausaAte = d.ate; bling429Seguidos = d.seguidos || 1;
      console.warn('⏸ Pausa do Bling retomada do disco: mais ' +
                   Math.ceil((blingPausaAte - Date.now()) / 1000) + 's');
    }
  } catch (e) {}
}
const PAUSA_ESCALA = [15000, 30000, 60000, 120000, 300000]; // 15s → 5min
function blingPausado() { return Date.now() < blingPausaAte; }
function blingSegundosRestantes() { return Math.ceil((blingPausaAte - Date.now()) / 1000); }
// Retry-After aceita segundos ("120") OU data absoluta ("Thu, 03 Sep 2026 20:00:00 GMT").
// Só o parseInt ignorava a segunda forma e voltávamos a chamar antes da liberação.
function retryAfterMs(valor) {
  if (!valor) return 0;
  const seg = parseInt(valor, 10);
  if (!isNaN(seg) && String(seg) === String(valor).trim()) return seg * 1000;
  const t = Date.parse(valor);
  return isNaN(t) ? 0 : Math.max(0, t - Date.now());
}
// 14/10: a ficha da vez vai junto no aviso de 429 — sem ela o porteiro nao sabe se a conta estourou com ele no limite
// ou por consumo de fora (o /girassol/porteiro mostrava os 429 da expedicao como 'sem ficha', sem como classificar)
function registrar429(retryAfter, ficha) {
  const agora = Date.now();
  const espera429 = retryAfterMs(retryAfter);
  // 429 que chega DURANTE uma pausa é resposta de chamada que já estava em voo
  // quando a pausa começou — não é uma nova rodada de falha. Antes, cada uma
  // dessas incrementava a escala (15s virava 5min de uma vez) e podia ENCURTAR um
  // Retry-After longo já registrado. Agora só agrega, nunca reduz o prazo.
  if (blingPausado()) {
    if (espera429 > 0) {
      const novo = Math.max(blingPausaAte, agora + espera429);
      if (novo > blingPausaAte) {
        blingPausaAte = novo; salvarPausa(); agendarRetomadaDespacho();
        // Avisa o porteiro do prazo MAIOR: sem isto, os outros serviços ficariam
        // com o prazo curto do primeiro 429 e voltariam a consumir a conta
        // enquanto este app ainda respeita a pausa longa.
        ritmoAvisar('aviso-429', Object.assign({ retry_after_s: Math.ceil((novo - agora) / 1000) }, ficha ? { ficha } : {}));
      }
    }
    return;
  }
  bling429Seguidos++;
  let espera = PAUSA_ESCALA[Math.min(bling429Seguidos - 1, PAUSA_ESCALA.length - 1)];
  if (espera429 > espera) espera = espera429;
  blingPausaAte = agora + espera;
  salvarPausa();
  ritmoAvisar('aviso-429', Object.assign({ retry_after_s: Math.round(espera / 1000) }, ficha ? { ficha } : {}));
  console.warn('⏸ Bling recusou por limite (429) — pausando TODAS as chamadas por ' +
               Math.round(espera / 1000) + 's (rodadas seguidas: ' + bling429Seguidos + ')');
  // Assim que a pausa acabar, tenta a fila logo — sem esperar o ciclo de 5 min.
  agendarRetomadaDespacho();
}
// Reagenda a fila para o fim da pausa (mantendo o setInterval de 5 min como rede
// de segurança). Sem isso, um lote fechado durante uma pausa de 15s ficava em
// Verificado por quase 5 minutos com o Bling já liberado.
let retomadaAgendada = null, retomadaPara = 0, retomadaPerdida = false;
function agendarRetomadaDespacho() {
  const alvo = blingPausaAte;
  // Se a pausa foi ESTENDIDA por um 429 concorrente, reprograma: manter o timer
  // no prazo antigo faria a fila tentar cedo demais e levar 429 de novo.
  if (retomadaAgendada) {
    if (alvo <= retomadaPara) return;      // já agendado para o fim (ou depois)
    clearTimeout(retomadaAgendada);
  }
  retomadaPara = alvo;
  const falta = Math.max(1000, alvo - Date.now() + 500);
  retomadaAgendada = setTimeout(() => {
    retomadaAgendada = null; retomadaPara = 0;
    // Se uma rodada ainda está correndo, esta retomada se perde na trava —
    // marca para o finally reagendar UMA vez.
    if (despachoRodando) { retomadaPerdida = true; return; }
    processarFilaDespacho();
  }, falta);
  if (retomadaAgendada.unref) retomadaAgendada.unref();
}
function registrarSucessoBling(ficha) {
  if (bling429Seguidos === 0) return;
  // Um 2xx que chega DURANTE a pausa é de chamada que já estava em voo quando o
  // 429 apareceu — não prova que a cota voltou. Encerrar a pausa por causa dele
  // liberaria o tráfego antes do prazo que o próprio Bling pediu.
  if (blingPausado()) return;
  console.log('▶ Bling respondeu de novo — pausa liberada');
  bling429Seguidos = 0; blingPausaAte = 0; salvarPausa();
  // A ficha é obrigatória: sem ela o porteiro ignora o aviso — e faz certo, porque
  // é ela que prova que este sucesso veio de permissão POSTERIOR ao último 429
  // (e não de uma chamada antiga que só chegou agora). O porteiro a consome.
  if (ficha) ritmoAvisar('aviso-ok', { ficha });
}

// ── RITMO GLOBAL (04/09) ──────────────────────────────────────────────────────
// O Bling informou o limite exato na resposta 429: {"limit":3,"period":"second"}.
// Cada rotina espaçava as próprias chamadas (a busca de NF, por exemplo, usava
// 120ms entre pedidos = até 16/s contando as 2 consultas de cada um), mas ninguém
// olhava o TOTAL. Agora TODA chamada passa por aqui e sai no mínimo 350ms depois
// da anterior — no máximo ~2,8/s, abaixo do teto, some quantas rotinas houver.
// 400ms => no máximo 2,5 chamadas/s, com folga sob o teto de 3. Margem de
// propósito: a medição de janela deslizante mostrou 350ms encostando no limite,
// e um 429 custa mais caro que os milissegundos economizados.
const BLING_INTERVALO_MS = 400;
let blingUltimaChamada = 0;
let blingFilaRitmo = Promise.resolve();

// ── PORTEIRO COMPARTILHADO (09/09) ────────────────────────────────────────────
// O limite do Bling é POR CONTA (CNPJ): este app e o módulo girassol do
// Mover-Pedidos dividem a mesma cota. O ritmo local abaixo só controla ESTE
// processo — somados, os dois ainda estouram. O porteiro (hospedado no
// Mover-Pedidos) coordena os dois.
// Sem as duas envs configuradas, nada muda: segue só o ritmo local.
const RITMO_URL = (process.env.BLING_RITMO_URL || '').replace(/\/$/, '');
const RITMO_KEY = process.env.BLING_RITMO_KEY || '';
const RITMO_CONTA = process.env.BLING_RITMO_CONTA || 'girassol';
const RITMO_SERVICO = process.env.BLING_RITMO_SERVICO || 'expedicao';   // 13/10: nome no porteiro
// ── ESTA EXPEDIÇÃO É DA GIRASSOL (18/12/2026 — auditoria do Codex de 14/12, A337) ─────────────────────────────
// A conta acima é a ÚNICA chave de empresa deste serviço, e ela só troca a cota do Bling. O resto é da Girassol: o
// mapa de lojas (public/01-constantes.js), o destino do despacho (Despachados = 743515, Verificado = 24), as filas e
// leituras em /data e o que os aparelhos guardam neste endereço. Trocar a conta aqui misturaria tudo isso com os
// registros dela. Uma segunda empresa precisa de instalação PRÓPRIA (serviço, disco e endereço) e de um perfil de
// lojas e situações que ainda não existe — então outra conta não sobe. Os nomes da Girassol são os do contrato
// (contrato-empresas.json do Mover-Pedidos: "girassol", "gira").
const NOMES_GIRASSOL = ['girassol', 'gira'];
if (NOMES_GIRASSOL.indexOf(String(RITMO_CONTA).trim().toLowerCase()) === -1) {
  throw new Error('BLING_RITMO_CONTA="' + String(RITMO_CONTA).slice(0, 40) + '": esta Expedição é da Girassol — lojas, situações ' +
    '(Despachados 743515) e as filas em /data são dela. Outra empresa precisa de instalação própria (serviço, disco e endereço) ' +
    'e de um perfil de lojas e situações, que ainda não existe (auditoria do Codex, A337). Tire a variável ou volte pra girassol.');
}
const RITMO_ATIVO = !!(RITMO_URL && RITMO_KEY);
// 22/12/2026 — as CAIXAS de cada pedido pelos produtos de mais de um volume (uma foto por volume): consultadas no Mover-Pedidos,
// pelo mesmo endereço e a mesma chave do porteiro. O porquê e o contrato: caixas-do-pedido.js.
const caixasDoPedido = require('./caixas-do-pedido').criar({ fetch, url: RITMO_URL, chave: RITMO_KEY, conta: RITMO_CONTA });
const EH_PEDIDO_DO_BLING = /^\/pedidos\/vendas(\/\d+)?$/;   // a lista e o detalhe: as duas respostas que levam os volumes do pedido
const RITMO_TIMEOUT = 1000;      // falha aberto: não pode travar a operação
let ritmoAvisado = false;        // loga a indisponibilidade uma vez, não a cada chamada
let ritmoForaAte = 0;            // circuito aberto: porteiro indisponível, não insistir
const RITMO_CIRCUITO_MS = 30000; // sonda de novo depois disso

async function ritmoChamar(rota, params) {
  // 13/10: a Expedicao se identifica no porteiro (servico=expedicao) — sem isso ela aparecia como 'sem-nome' no
  // /bling-ritmo/estado e nao dava pra separar o consumo dela das outras. O 429 vai como OPERACAO (todo o trafego daqui e
  // do galpao), pra o porteiro nao confundir com rotina de fundo. Porteiro antigo ignora os dois parametros.
  const base = { conta: RITMO_CONTA, servico: RITMO_SERVICO };
  if (rota === 'aviso-429') base.prioridade = 'operacao';
  const qs = new URLSearchParams(Object.assign(base, params || {})).toString();
  const r = await fetch(RITMO_URL + '/bling-ritmo/' + rota + '?' + qs, {
    method: rota === 'estado' ? 'GET' : 'POST',
    timeout: RITMO_TIMEOUT,
    headers: { 'x-ritmo-key': RITMO_KEY },   // credencial NUNCA na URL (?k= leva 400 lá)
  });
  // 503 = porteiro sem chave configurada; 404 = chave errada. Nos dois casos
  // seguimos com o ritmo local em vez de parar o galpão.
  if (!r.ok) throw new Error('porteiro respondeu ' + r.status);
  return await r.json();
}

// Pede permissão ao porteiro. Devolve true se conseguiu, false se deve usar o
// ritmo local (porteiro fora do ar). Se a conta estiver em pausa, aciona o freio
// local — assim as duas defesas ficam alinhadas.
// Devolve true (pode chamar), false (porteiro fora — usar ritmo local) ou LANÇA
// erro quando a conta está em pausa / o porteiro está segurando a fila.
// A falha aberta é reservada a erro de TRANSPORTE (rede, timeout, status ruim,
// resposta malformada). Recusa VÁLIDA do porteiro nunca vira liberação: é
// justamente na contenção da cota que a coordenação precisa valer.
async function pedirPermissao() {
  if (Date.now() < ritmoForaAte) return null;    // circuito aberto: nem tenta
  const limite = Date.now() + 15000;             // teto de espera nesta chamada
  while (Date.now() < limite) {
    let resp;
    try {
      resp = await ritmoChamar('permissao', { prioridade: 'operacao' });
    } catch (e) {
      // Abre o circuito: sem isso, um porteiro que aceita conexão mas não
      // responde faria CADA chamada da fila esperar 1s de timeout (100 chamadas
      // = 100s só pra atravessar o porteiro).
      ritmoForaAte = Date.now() + RITMO_CIRCUITO_MS;
      if (!ritmoAvisado) {
        console.warn('⚠ Porteiro indisponível (' + e.message + ') — ritmo local por ' +
                     (RITMO_CIRCUITO_MS / 1000) + 's');
        ritmoAvisado = true;
      }
      return null;
    }
    ritmoAvisado = false;
    // Validação ESTRITA: só `true` de verdade libera. Resposta degradada
    // ({"ok":"false"}, {}, texto) não pode furar nem o ritmo local.
    // Devolve a FICHA desta autorização (string) — é ela que, no sucesso, prova
    // ao porteiro que a chamada veio de uma permissão POSTERIOR ao último 429.
    // Autorizado sem ficha vira '' (libera, mas não terá aviso-ok).
    if (resp && resp.ok === true) return typeof resp.ficha === 'string' && resp.ficha ? resp.ficha : '';
    if (resp && typeof resp.pausa_s === 'number' && resp.pausa_s > 0) {
      // A conta está em pausa (429 recente em QUALQUER serviço): respeita aqui também.
      const ate = Date.now() + resp.pausa_s * 1000;
      if (ate > blingPausaAte) { blingPausaAte = ate; salvarPausa(); agendarRetomadaDespacho(); }
      throw new Error('Bling em pausa (porteiro): ' + (resp.motivo || resp.pausa_s + 's'));
    }
    if (resp && resp.ok === false && typeof resp.esperar_ms === 'number') {
      await sleep(Math.min(Math.max(resp.esperar_ms, 50), 2000));
      continue;
    }
    // Formato desconhecido: trata como porteiro indisponível (falha aberta),
    // em vez de ficar 15s segurando a fila a cada chamada.
    ritmoForaAte = Date.now() + RITMO_CIRCUITO_MS;
    console.warn('⚠ Porteiro respondeu em formato inesperado — ritmo local por ' +
                 (RITMO_CIRCUITO_MS / 1000) + 's');
    return null;
  }
  // Porteiro SAUDÁVEL segurando a fila há 15s: é contenção real da cota
  // compartilhada. Falhar aberto aqui furaria a coordenação justo quando ela
  // importa — então esta chamada falha como erro transitório e é retomada depois.
  throw new Error('Porteiro não liberou em 15s (cota compartilhada em contenção)');
}

function aguardarRitmo() {
  const p = blingFilaRitmo.then(async () => {
    if (RITMO_ATIVO) {
      // null = porteiro indisponível (falha aberta) → ritmo local.
      // string = autorizado; o valor é a FICHA desta permissão (pode ser '').
      const ficha = await pedirPermissao();
      if (ficha !== null) { blingUltimaChamada = Date.now(); return ficha; }
      // porteiro fora: cai no ritmo local abaixo
    }
    const espera = blingUltimaChamada + BLING_INTERVALO_MS - Date.now();
    if (espera > 0) await sleep(espera);
    blingUltimaChamada = Date.now();
    return null;
  });
  blingFilaRitmo = p.catch(() => {});
  return p;
}

// Avisa o porteiro para os OUTROS serviços recuarem junto (e voltarem junto).
function ritmoAvisar(rota, params) {
  if (!RITMO_ATIVO) return;
  ritmoChamar(rota, params).catch(() => {});   // best-effort: nunca atrapalha a chamada real
}

// (Codex #42, 3ª revisão) `options.antesDeSair`: conferida logo antes de CADA saída — depois da espera do ritmo e da renovação do
// token, e de novo em cada repetição. O despacho confere ali se o bipe do pacote não foi retirado nesse meio (a leitura do pedido,
// a pausa e a fila do ritmo levam segundos); se ela lançar, a chamada não sai. (Não vai pro fetch.)
async function blingFetch(url, opcoes = {}, retries = 3) {
  const { antesDeSair, ...options } = opcoes;
  // Em pausa: nem tenta. Falhar rápido aqui é o que deixa a cota se recuperar.
  if (blingPausado()) {
    throw new Error('Bling em pausa por limite de requisições — liberando em ' + blingSegundosRestantes() + 's');
  }
  for (let i = 0; i < retries; i++) {
    if (tokenExpires > 0 && Date.now() > tokenExpires - 60 * 1000) {
      await refreshAccessToken();
    }

    // Respeita o ritmo global ANTES de sair: é isso que garante o teto de 3/s
    // mesmo com várias rotinas (pull, NF, despacho, proxy) rodando juntas.
    const fichaRitmo = await aguardarRitmo();
    // Revalida a pausa AQUI: entre a checagem inicial e este ponto pode ter havido
    // espera pela renovação do token (ou uma repetição após 401), e nesse intervalo
    // outra chamada pode ter acionado o freio. Sem isso, começaríamos tráfego novo
    // dentro do prazo pedido pelo Bling — justo o caso concorrente que o freio trata.
    if (blingPausado()) {
      throw new Error('Bling em pausa por limite de requisições — liberando em ' + blingSegundosRestantes() + 's');
    }
    if (antesDeSair) antesDeSair();
    // Timeout em TODAS as chamadas: node-fetch não tem padrão, então uma conexão
    // pendurada segurava o await pra sempre (e junto a fila de despacho e a
    // busca de NF, que rodam em série).
    const r = await fetch(url, {
      timeout: options.timeout || 30000,
      ...options,
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });

    if (r.status === 429) {
      // Registra o MOTIVO uma vez por pausa. O Bling tem dois limites diferentes —
      // por segundo (recupera em instantes) e o total do DIA (só zera à meia-noite)
      // — e sem o corpo da resposta não dá pra saber em qual esbarramos.
      const jaEstavaPausado = blingPausado();
      // A pausa entra AGORA, a partir do status e dos cabeçalhos. Ler o corpo antes
      // atrasaria isso por até 30s (timeout) e, nesse intervalo, as outras rotinas
      // continuariam disparando — recriando a avalanche que o freio evita.
      registrar429(r.headers && r.headers.get && r.headers.get('retry-after'), fichaRitmo);
      if (!jaEstavaPausado) {
        // Só para diagnóstico: o Bling tem limite por segundo e cota diária, e o
        // corpo é o único lugar que diz em qual esbarramos.
        try {
          const corpo = await r.text();
          if (corpo) console.warn('ℹ️ Motivo do 429 (Bling): ' + corpo.substring(0, 300));
        } catch (e) { /* corpo indisponível: a pausa já está valendo */ }
      }
      throw new Error('Bling recusou por limite de requisições (429)');
    }

    if (r.status === 401 && i < retries - 1) {
      console.warn('⚠ Token expirado (401) — renovando...');
      const ok = await refreshAccessToken();
      if (ok) continue;
    }

    // Qualquer resposta que NÃO seja 429 prova que o Bling processou a chamada —
    // inclusive um 400 (ex: "mesma situação", que a fila trata como concluído).
    // Antes só o 2xx zerava a escalada, então uma sequência de 400 mantinha o
    // contador alto e um 429 muito posterior já entrava com pausa grande.
    registrarSucessoBling(fichaRitmo);
    return r;
  }
  throw new Error('Máximo de tentativas atingido');
}

// ── Freio contra tentativas repetidas de login (11/08) ──────────────────────
// Antes não havia limite: dava pra testar senha indefinidamente. Conta por
// IP+usuário (não por IP puro) pra um funcionário errando a senha não travar o
// login dos colegas, que saem do mesmo IP do galpão.
const LOGIN_MAX = 10;                    // tentativas erradas...
const LOGIN_MAX_NOME = 30;               // ...ou estas no MESMO NOME, de qualquer lugar (26/12: quem troca de rede a cada tentativa)
const LOGIN_JANELA = 10 * 60 * 1000;     // ...dentro de 10 min
const LOGIN_BLOQUEIO = 3 * 60 * 1000;    // bloqueio de 3 min
const tentativasLogin = new Map();
function ipDe(req) {
  // 26/12/2026 — o endereço que o Cloudflare do Render põe (quem pede não forja) vem primeiro: o começo do x-forwarded-for é de quem pede,
  // e bastava trocá-lo a cada tentativa pra nunca chegar no limite. É a mesma regra do Mover-Pedidos (lib/checkout/login-tentativas)
  const cf = String(req.headers['cf-connecting-ip'] || req.headers['true-client-ip'] || '').split(',')[0].trim();
  if (cf) return cf;
  const xf = req.headers['x-forwarded-for'];
  return (xf ? String(xf).split(',')[0] : '').trim() || req.socket.remoteAddress || '?';
}
function limparTentativas() {
  const agora = Date.now();
  for (const [k, v] of tentativasLogin) if (agora > v.expira) tentativasLogin.delete(k);
}
setInterval(limparTentativas, 10 * 60 * 1000);

// Saúde do serviço — usada por monitor externo (keepalive) e por você.
// Não expõe segredo nenhum: só diz se as peças essenciais estão de pé.
app.get('/health', (req, res) => {
  res.json({
    ok: true,
    em: new Date().toISOString(),
    bling_autorizado: !!accessToken,
    usuarios_configurados: parseUsers().length,
    pacotes: sharedPackages.length,
    scans: sharedScans.length,
    retiradas_indisponiveis: retiradasFalha ? { desde: new Date(retiradasFalha.desde).toISOString(), motivo: retiradasFalha.motivo } : false,   // (A216) o arquivo existe e não deu pra ler: a sincronização e o despacho esperam
    despacho_pendente: despachoFila.length,
    fotos_pendentes: fotosPendentesNoDisco(),   // (A223) as fotos guardadas no disco esperando o Supabase (false = nenhuma)
    bling_em_pausa: blingPausado() ? blingSegundosRestantes() + 's' : false,
    porteiro_ritmo: RITMO_ATIVO ? RITMO_URL : 'desligado (sem BLING_RITMO_URL/KEY)',
    caixas_dos_pedidos: caixasDoPedido.estado(),   // (22/12) o produto em mais de um volume: a lista lida do Mover-Pedidos (erro = não sei)
    // 28/11: a lista de pedidos cancelados no Bling que o app usa pra travar a bipagem
    pedidos_cancelados: cancelados.ids.length,
    cancelados_lidos_em: cancelados.em ? new Date(cancelados.em).toISOString() : null,
    cancelados_erro: cancelados.erro
  });
});

app.post('/login', (req, res) => {
  const { usuario, senha } = req.body;
  const chave = ipDe(req) + '|' + String(usuario || '').slice(0, 60);
  const agora = Date.now();
  const chaveNome = 'nome|' + String(usuario || '').slice(0, 60);
  const bloqueio = Math.max(...[chave, chaveNome].map(k => (tentativasLogin.get(k) || {}).bloqueadoAte || 0));

  if (agora < bloqueio) {
    const faltam = Math.ceil((bloqueio - agora) / 1000);
    console.warn('⛔ login bloqueado (' + chave + ') — faltam ' + faltam + 's');
    res.setHeader('Retry-After', String(faltam));
    return res.status(429).json({ error: 'Muitas tentativas. Tente de novo em ' + Math.ceil(faltam / 60) + ' min.' });
  }

  const usuarios = parseUsers();
  if (usuarios.length === 0) {
    console.error('⛔ LOGIN INDISPONÍVEL: variável USERS não configurada no Render.');
    return res.status(503).json({ error: 'Login indisponível: usuários não configurados. Avise o administrador.' });
  }
  const found = usuarios.find(u => u.nome === usuario && u.senha === senha);
  if (!found) {
    // o nome só conta se existe: nome inventado não enche a lista
    for (const [k, max] of [[chave, LOGIN_MAX]].concat(estaNaLista(usuario) ? [[chaveNome, LOGIN_MAX_NOME]] : [])) {
      const reg = tentativasLogin.get(k);
      const base = (reg && agora < reg.expira) ? reg : { n: 0, expira: agora + LOGIN_JANELA };
      base.n++;
      if (base.n >= max) {
        base.bloqueadoAte = agora + LOGIN_BLOQUEIO;
        base.n = 0;
        console.warn('⛔ login BLOQUEADO por ' + (LOGIN_BLOQUEIO / 60000) + ' min — ' + k);
      }
      tentativasLogin.set(k, base);
    }
    return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
  }

  tentativasLogin.delete(chave); // acertou: zera o contador
  tentativasLogin.delete(chaveNome);
  const token = generateToken(usuario);
  cookieFoto.dar(req, res, token);
  res.json({ token, usuario });
});

/* 27/12/2026 — O LOGIN ÚNICO DO ADMIN (passe-admin.js): quem é admin da GIRASSOL no Mover ou no Devoluções abre a Expedição já logado. Aqui não existe
   perfil de admin: só entra quem está no USERS com senha, com o mesmo acesso do login de sempre. A Expedição só RECEBE — não dá passe pra
   ninguém, porque daqui não dá pra saber quem é admin. */
const passeAdmin = require('./passe-admin.js'), passesAdmin = passeAdmin.criar(), SISTEMA_PASSE = 'expedicao-girassol';
app.post('/passe', async (req, res) => {
  const r = passesAdmin.conferir(await passeAdmin.passeDoCorpo(req), SISTEMA_PASSE);
  const nome = r.ok && /-girassol$/.test(r.de) ? passeAdmin.nomeNaLista(parseUsers().map(u => u.nome), r.nome) : null;
  if (!nome) {
    console.warn('[PASSE] recusado — ' + (r.ok ? 'não está no USERS, ou não veio da Girassol' : r.motivo));
    return passesAdmin.chegou(res, '/');
  }
  const token = generateToken(nome), nonce = crypto.randomBytes(16).toString('base64');
  cookieFoto.dar(req, res, token);
  console.log('[PASSE] ' + nome + ' entrou vindo de ' + r.de);
  // a sessão desta tela mora no navegador (public/04-auth.js › doLogin): as mesmas três chaves que o login grava
  const js = (v) => JSON.stringify(JSON.stringify(v)).replace(/</g, '\\u003c');
  res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; script-src 'nonce-" + nonce + "'; frame-ancestors 'none'; base-uri 'none'" });
  res.send('<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Abrindo…</title></head><body><script nonce="' + nonce + '">try{localStorage.setItem("expv5_session",' + js(token)
    + ');localStorage.setItem("expv5_user",' + js(nome) + ');localStorage.setItem("expv5_login_time",String(Date.now()))}catch(e){}location.replace("/")</script></body></html>');
});

app.post('/logout', (req, res) => {
  // Sessão stateless: não há estado no servidor para remover.
  // O cliente apaga o token do localStorage; o token expira sozinho em 24h.
  const tok = req.headers['x-session-token'];
  cookieFoto.tirar(req, res, verifyToken(tok) ? tok : null);
  res.json({ ok: true });
});

app.get('/me', requireAuth, (req, res) => { cookieFoto.dar(req, res, req.headers['x-session-token']); res.json({ usuario: req.user }); });


// ── NF do pedido pelo VÍNCULO REAL (11/08) ──────────────────────────────────
// ANTES: as rotas abaixo paginavam /nfe e escolhiam a primeira nota com id ATÉ
// 2000 acima do id do pedido ("TOLERANCE"). Isso é um CHUTE: em volume alto a NF
// de OUTRO cliente podia ser colada no pacote — e a NF vira um código aceito na
// bipagem, além de exibir dado de outra pessoa. Impacto fiscal.
// AGORA: lê o vínculo que o próprio Bling devolve no detalhe do pedido
// (order.notaFiscal). Sem vínculo => NF fica vazia (pendente), nunca adivinhada.
// Retorna {numero,chave} | null (Bling CONFIRMOU que não há NF) | {erro:true}
// (falha do Bling — não é o mesmo que "sem NF", e não deve virar cooldown).
// 21/12/2026 (auditoria do Codex A231 — "uma falha na consulta da NF pode ser guardada por duas horas como ausência"): o detalhe
// ilegível virava `{}` (= "sem NF", 2 h de espera); e com o vínculo só pelo id da nota, a 2ª consulta falhando devolvia vazio
// (= "sem NF") ou só a chave (= "parcial", também 2 h). Agora são TRÊS saídas diferentes, e a espera longa é só da ausência COMPROVADA:
//   null              → o Bling respondeu o pedido (o mesmo id) e ele NÃO tem nota vinculada → a espera de 2 h;
//   { erro: true }    → a consulta não deu resposta que se possa ler (erro, corpo ilegível, sem `data`, outro pedido, a 2ª
//                       consulta falhou) → nada guardado, tenta de novo na próxima rodada (dentro do orçamento global);
//   { incompleta: true, chave? } → a nota existe (o vínculo veio) mas ainda sem o número (a nota em emissão) → espera CURTA;
//   { numero, chave } → a NF.
async function nfDoPedido(pedidoId) {
  const r = await blingFetch(`${BLING_BASE}/pedidos/vendas/${pedidoId}`);
  if (!r.ok) return { erro: true };
  const d = await r.json().catch(() => null);
  const ped = d && d.data;
  if (!ped || typeof ped !== 'object' || (ped.id != null && String(ped.id) !== String(pedidoId))) return { erro: true };   // (A231) ilegível, sem dado, ou outro pedido: não é "sem NF"
  const nf = ped.notaFiscal || ped.nfe || null;
  if (!nf || typeof nf !== 'object') return null;
  let numero = nf.numero || '';
  let chave  = nf.chaveAcesso || nf.chave || '';
  const idNota = Number(nf.id) > 0 ? nf.id : null;
  if (!idNota && !numero && !chave) return null;   // `notaFiscal: { id: 0 }` = sem nota
  // Detalhe às vezes traz só o id da nota: busca o restante por ID (vínculo exato).
  if (idNota && (!numero || !chave)) {
    const r2 = await blingFetch(`${BLING_BASE}/nfe/${idNota}`);
    if (!r2.ok) return { erro: true };   // (A231) o vínculo existe e a nota não veio: consulta indisponível, não ausência
    const d2 = await r2.json().catch(() => null);
    const n2 = d2 && d2.data;
    if (!n2 || typeof n2 !== 'object') return { erro: true };
    numero = numero || n2.numero || '';
    chave  = chave  || n2.chaveAcesso || n2.chave || '';
  }
  chave = String(chave || '').replace(/\s/g, '');
  if (!numero) return { incompleta: true, chave };   // (A231) a nota existe, sem número ainda: espera curta
  return { numero: String(numero), chave };
}

// Rota especial: busca NF vinculada ao pedido testando parâmetros corretos do Bling v3
// Busca NF correta para um pedido — pagina /nfe até achar ID próximo ao blingId do pedido
app.get('/nf-pedido/:blingId', requireAuth, async (req, res) => {
  try {
    const nf = await nfDoPedido(parseInt(req.params.blingId));
    if (!nf || nf.erro) return res.json({ numero: '', chave: '' });
    if (nf.incompleta) return res.json({ numero: '', chave: nf.chave || '' });   // (A231) a nota sem número ainda: o formato de sempre
    res.json(nf);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// BATCH: busca NFs para múltiplos pedidos de uma vez só (muito mais rápido)
// ── Cache da NF por pedido (12/08) ────────────────────────────────────────────
// A busca de NF faz 1-2 chamadas ao Bling POR PEDIDO. Sem cache, os mesmos
// pedidos eram reconsultados a cada pull (10 em 10 min): ~45s de chamadas
// seguidas com 60 pedidos, saturando o limite do Bling e deixando bipar/
// despachar/buscar lentos pra todo mundo.
const nfCache = new Map();        // blingId -> {numero, chave, ts}
const nfSemNota = new Map();      // blingId -> ts da última confirmação "sem NF"
const nfIncompleta = new Map();   // (A231) blingId -> ts da última vez que a nota veio sem número
// 04/09: com 222 pedidos sem NF, reperguntar de 12 em 12 min consumia a cota o
// dia inteiro. Pedido sem nota costuma demorar horas para ser faturado — 2h é
// tempo de sobra, e derruba o volume de consultas em ~90%.
const NF_COOLDOWN = 2 * 60 * 60 * 1000;  // sem NF: só repergunta depois disso
// (A231) a nota existe mas ainda sem número (em emissão): repergunta logo — não é ausência
const NF_COOLDOWN_INCOMPLETA = 15 * 60 * 1000;
const NF_TTL = 4 * 60 * 60 * 1000;       // NF em cache vale 4h (nota pode ser cancelada/substituída)
const NF_CACHE_MAX = 5000;
// Orçamento GLOBAL de consultas: vale para o servidor inteiro, não por requisição.
// Sem isso, dois celulares/abas puxando ao mesmo tempo dobravam as consultas.
const NF_JANELA = 60 * 1000, NF_MAX_JANELA = 25;
let nfJanelaInicio = 0, nfJanelaUsadas = 0;
function nfPodeConsultar() {
  const agora = Date.now();
  if (agora - nfJanelaInicio > NF_JANELA) { nfJanelaInicio = agora; nfJanelaUsadas = 0; }
  if (nfJanelaUsadas >= NF_MAX_JANELA) return false;
  nfJanelaUsadas++; return true;
}
// Serializa: uma busca de NF por vez no servidor, mesmo com vários aparelhos.
let nfFila = Promise.resolve();
function nfSerializar(fn) {
  const p = nfFila.then(fn, fn);
  nfFila = p.then(() => {}, () => {});
  return p;
}
function nfGuardar(mapa, chave, valor) {
  if (mapa.size >= NF_CACHE_MAX) mapa.delete(mapa.keys().next().value);
  mapa.set(chave, valor);
}

app.post('/nfs-batch', requireAuth, async (req, res) => {
  const { pedidos } = req.body;
  if (!Array.isArray(pedidos) || pedidos.length === 0) return res.json({ nfs: {} });

  const ids = pedidos.map(p => parseInt(p.blingId)).filter(id => id > 0).map(String);
  const result = {};
  const agora = Date.now();
  let doCache = 0, consultas = 0, semNota = 0, esperando = 0, semOrcamento = 0, falhas = 0, incompletas = 0;

  // O que já está em cache sai de graça (não gasta consulta nem orçamento).
  const aConsultar = [];
  for (const k of ids) {
    const c = nfCache.get(k);
    if (c && (agora - c.ts) < NF_TTL) { result[k] = { numero: c.numero, chave: c.chave }; doCache++; continue; }
    if (c) nfCache.delete(k);                       // venceu: reconsulta
    const visto = nfSemNota.get(k);
    if (visto && (agora - visto) < NF_COOLDOWN) { esperando++; continue; }
    const quase = nfIncompleta.get(k);   // (A231) a nota sem número: a espera curta
    if (quase && (agora - quase) < NF_COOLDOWN_INCOMPLETA) { esperando++; continue; }
    aConsultar.push(k);
  }
  // RODÍZIO: quem NUNCA foi consultado vai primeiro. Sem isso, com muitos pedidos
  // sem NF os do fim da lista nunca chegavam a ser consultados.
  aConsultar.sort((a, b) => (nfSemNota.has(a) ? 1 : 0) - (nfSemNota.has(b) ? 1 : 0));

  try {
    await nfSerializar(async () => {
      for (const k of aConsultar) {
        if (nfCache.has(k)) { const c = nfCache.get(k); result[k] = { numero: c.numero, chave: c.chave }; doCache++; continue; }
        if (!nfPodeConsultar()) { semOrcamento++; continue; }
        consultas++;
        let nf = null;
        try {
          nf = await nfDoPedido(parseInt(k));
        } catch (e) {
          // Falha isolada não pode abortar o lote inteiro: sem este try/catch,
          // um erro num pedido deixava todos os seguintes sem consulta justamente
          // durante uma instabilidade do Bling.
          console.warn('nfs-batch: falha no pedido ' + k + ': ' + e.message);
          await sleep(120);
          continue;
        }
        if (nf && nf.erro) {
          // Falha do Bling: NÃO marca cooldown — tenta de novo na próxima rodada.
          falhas++;
        } else if (nf && nf.numero) {
          nfSemNota.delete(k); nfIncompleta.delete(k);
          nfGuardar(nfCache, k, { numero: nf.numero, chave: nf.chave, ts: Date.now() });
          result[k] = { numero: nf.numero, chave: nf.chave };
        } else if (nf && nf.incompleta) {
          // (A231) a nota existe e ainda sem número: o cliente não usa — espera CURTA (antes: as 2 h da ausência)
          nfGuardar(nfIncompleta, k, Date.now());
          incompletas++;
        } else {
          nfIncompleta.delete(k);
          nfGuardar(nfSemNota, k, Date.now());   // Bling confirmou: ainda sem NF
          semNota++;
        }
        // Sem sleep próprio: o ritmo global (350ms entre QUALQUER chamada) já
        // garante o teto. Espaçar aqui de novo só deixaria a rodada mais lenta.
      }
    });
    console.log('✅ NFs: ' + Object.keys(result).length + '/' + ids.length +
                ' (cache: ' + doCache + ' | consultas: ' + consultas + ' | sem NF: ' + semNota + ' | nota sem número: ' + incompletas + ' | falha (tenta de novo): ' + falhas +
                ' | cooldown: ' + esperando + ' | fora do orçamento: ' + semOrcamento + ')');
    res.json({ nfs: result });
  } catch (e) {
    console.error('❌ nfs-batch erro:', e.message);
    res.status(500).json({ error: e.message, nfs: result });
  }
});

app.get('/bling-nf/:blingId', async (req, res) => {
  if(!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY // diagnóstico temporário
  const id = req.params.blingId;
  const results = {};
  // Testa todos os parâmetros possíveis do endpoint /nfe do Bling v3
  const numero = req.query.numero || '';
  const data = req.query.data || '';
  const contato = req.query.contato || '';
  // A NF tem o campo "numero do pedido" — testar filtros que usam isso
  const params = [
    'numeroPedido='+numero,
    'pedido='+numero,
    'numeroPedidoVenda='+numero,
    'numPedido='+numero,
    'idPedidoVenda='+id,
    'numeroVenda='+numero,
    'idVendas='+id+'&limite=5',
  ];
  for (const p of params) {
    try {
      const r = await blingFetch(BLING_BASE + '/nfe?' + p + '&limite=5');
      const d = await r.json().catch(() => ({}));
      results[p] = { status: r.status, count: (d.data||[]).length, first: (d.data||[])[0] };
      await new Promise(resolve => setTimeout(resolve, 300));
    } catch(e) { results[p] = { error: e.message }; }
  }
  // Também tenta endpoint alternativo
  try {
    const r2 = await blingFetch(BLING_BASE + '/pedidos/vendas/' + id + '/nfe');
    results['pedidos/vendas/{id}/nfe'] = { status: r2.status };
    await new Promise(resolve => setTimeout(resolve, 300));
  } catch(e) { results['pedidos/vendas/{id}/nfe'] = { error: e.message }; }
  res.json(results);
});

// Proxy do Bling — ALLOWLIST (12/08). Antes encaminhava qualquer método e
// qualquer caminho: uma sessão de estoquista (ou token roubado) podia alterar ou
// APAGAR recursos no Bling muito além da expedição. O app só precisa de leitura
// de pedidos e do PATCH que muda a situação — o resto está bloqueado.
function proxyBlingPermitido(metodo, caminho) {
  let p = (caminho || '').split('?')[0];
  // Normaliza ANTES de validar: sem isso, /pedidos/vendas/../../produtos passava
  // no teste de prefixo e o node-fetch resolvia para /produtos ao montar a URL.
  try { p = decodeURIComponent(p); } catch (e) { return false; }
  if (p.indexOf('..') !== -1 || p.indexOf('//') !== -1 || p.indexOf('\\') !== -1) return false;
  if (metodo === 'GET') {
    // O front só lê pedidos por aqui (listagem e detalhe). NF, contatos e demais
    // recursos ficam de fora: não são usados e exporiam dado fiscal/de cliente.
    return /^\/pedidos\/vendas(\/\d+)?$/.test(p);
  }
  if (metodo === 'PATCH') {
    // Exatamente o despacho: /pedidos/vendas/{id}/situacoes/{DESPACHADO_ID}.
    // DESPACHADO_ID é lido aqui dentro (em tempo de chamada) — no topo do arquivo
    // ele ainda não existe e o processo nem subia.
    const m = p.match(/^\/pedidos\/vendas\/(\d+)\/situacoes\/(\d+)$/);
    return !!m && m[2] === String(DESPACHADO_ID);
  }
  return false; // POST, PUT, DELETE e o resto: nunca pelo proxy
}

// ── O DETALHE DO PEDIDO COMPARTILHADO ENTRE OS APARELHOS (21/12 — auditoria do Codex A233) ─────────────────
// "Cada aparelho repete consultas de detalhes já carregados na hora do galpão": a busca automática (10 min) de cada tela pedia o
// detalhe de TODO pedido ML/Shopee sem marca FLEX, um por um — três telas, 100 vendas = 300 consultas pros mesmos 100 pedidos,
// no mesmo ritmo das operações. O aceite: "Consolidar por empresa e pedido, com prazo curto de atualização e prioridade para
// lacunas de uma leitura ativa. Compartilhar a resposta entre aparelhos sem perder mudanças de serviço nem bloquear despachos."
// Agora a busca automática pede com `?compartilhar=1` e o servidor (a conta do Bling deste serviço = a empresa) guarda a resposta
// por pedido: outro aparelho que pedir o MESMO pedido dentro do prazo leva a mesma resposta, e duas telas pedindo juntas fazem
// UMA consulta só. Os prazos: 8 min pro pedido completo (a próxima busca de 10 min de qualquer tela já lê de novo — a troca de
// serviço, o FLEX, aparece na rodada seguinte), 1 min pro que tem lacuna (`&lacuna=1`: sem rastreio, sem NF, ML sem o número da
// venda). Só guarda resposta boa e DO PRÓPRIO pedido. O que não passa por aqui: o despacho (lê o pedido direto,
// situacaoDoPedidoNoBling), o completar do bipe que não casou e a busca do rastreio que falta — esses leem o Bling na hora.
const DETALHE_PRAZO = 8 * 60 * 1000, DETALHE_PRAZO_LACUNA = 60 * 1000, DETALHE_MAX = 3000;
const detalheGuardado = new Map();   // blingId -> { em, status, data }
const detalheNoAr = new Map();       // blingId -> a consulta em andamento (quem pedir junto espera a mesma)
// (Codex #72) `idadeMax`: a resposta só serve se a consulta ao Bling COMEÇOU há no máximo esse tempo — o app manda quanto passou
// desde o início da leitura da lista que ele acabou de aplicar (idade, não horário: o relógio do aparelho não entra na conta).
// Detalhe mais velho que a lista é anterior a ela: reaplicá-lo desfaria a NF/rastreio que a lista acabou de trazer. Sem `idadeMax`, só o prazo.
function detalheCompartilhado(id, prazo, idadeMax) {
  const limiteIdade = idadeMax > 0 ? idadeMax : Infinity;
  const g = detalheGuardado.get(id);
  if (g && Date.now() - g.em < prazo && Date.now() - g.ini <= limiteIdade) return Promise.resolve(g);
  const noAr = detalheNoAr.get(id);
  if (noAr && Date.now() - noAr.ini <= limiteIdade) return noAr.p;
  const ini = Date.now();
  const p = (async () => {
    const r = await blingFetch(BLING_BASE + '/pedidos/vendas/' + id);
    let data = null, ilegivel = false;
    try { data = await r.json(); } catch (e) { ilegivel = true; }
    const ped = data && typeof data === 'object' ? (data.data && typeof data.data === 'object' ? data.data : data) : null;
    // (A227) o 200 que não dá pra ler não é resposta: 502, e não guarda
    if (r.ok && (ilegivel || !ped)) return { status: 502, data: { error: 'o Bling respondeu sem os dados (resposta ilegível) — tente de novo', resposta_ilegivel: true } };
    const out = { ini, em: Date.now(), status: r.status === 401 ? 502 : r.status, data: data || {} };
    if (r.ok && String(ped.id) === String(id)) {   // só a resposta boa DO PRÓPRIO pedido é guardada (A232)
      detalheGuardado.delete(id); detalheGuardado.set(id, out);
      if (detalheGuardado.size > DETALHE_MAX) detalheGuardado.delete(detalheGuardado.keys().next().value);   // o mais antigo sai
    }
    return out;
  })();
  const reg = { ini, p };
  detalheNoAr.set(id, reg);
  p.then(() => { if (detalheNoAr.get(id) === reg) detalheNoAr.delete(id); }, () => { if (detalheNoAr.get(id) === reg) detalheNoAr.delete(id); });
  return p;
}

app.all('/bling/*', requireAuth, async (req, res) => {
  const caminhoBling = req.originalUrl.replace(/^\/bling/, '');
  if (!proxyBlingPermitido(req.method, caminhoBling)) {
    console.warn('⛔ Proxy Bling bloqueado: ' + req.method + ' ' + caminhoBling + ' (usuário: ' + (req.user || '?') + ')');
    return res.status(403).json({ error: 'operação não permitida por este caminho' });
  }
  if (!accessToken) {
    const ok = await refreshAccessToken();
    if (!ok) return res.status(500).json({
      error: 'Token do Bling não configurado. Acesse /callback para autorizar.'
    });
  }

  const blingPath = req.path.replace('/bling', '');
  // (A233) a busca automática: o detalhe compartilhado entre os aparelhos (o recado `compartilhar`/`lacuna` não vai pro Bling)
  const idCompartilhado = req.method === 'GET' && req.query.compartilhar === '1' ? (blingPath.match(/^\/pedidos\/vendas\/(\d+)$/) || [])[1] : null;
  if (idCompartilhado) {
    try {
      const d = await detalheCompartilhado(idCompartilhado, req.query.lacuna === '1' ? DETALHE_PRAZO_LACUNA : DETALHE_PRAZO, parseInt(req.query.idade, 10));
      if (d.status === 200) { await caixasDoPedido.garantir(); return res.status(200).json(caixasDoPedido.aplicar(d.data)); }   // (22/12) uma foto por volume
      return res.status(d.status).json(d.data);
    } catch (err) {
      if (blingPausado()) return res.status(503).json({ error: 'Bling em pausa por limite de requisições', pausaSegundos: blingSegundosRestantes() });
      console.error('Erro proxy Bling (detalhe compartilhado):', err.message);
      return res.status(500).json({ error: err.message });
    }
  }
  // O PATCH que passa por aqui é só o DESPACHO (proxyBlingPermitido): o plano B do app. O que vem na URL depois do
  // `?` é recado do app pra cá (a marca de reconciliação, o anti-cache) — não vai pro Bling.
  const ehDespacho = req.method === 'PATCH';
  const query = !ehDespacho && req.url.includes('?') ? req.url.substring(req.url.indexOf('?')) : '';
  const url = BLING_BASE + blingPath + query;
  const idDespacho = ehDespacho ? (blingPath.match(/^\/pedidos\/vendas\/(\d+)\/situacoes\/\d+$/) || [])[1] : null;

  const ctxDespacho = {};   // (15/12) o lote e o bipe da operação, como o veto os resolveu — vão pro recibo
  if (ehDespacho) {
    if (!idDespacho) return res.status(403).json({ error: 'operação não permitida por este caminho' });
    // (19/12, A216) sem as retiradas lidas não dá pra saber se o bipe deste pedido foi retirado: o despacho espera
    if (!retiradasDisponiveis()) return res.status(503).json({ error: 'o servidor não conseguiu ler as retiradas de bipe guardadas — o despacho espera até voltar; tente de novo', retiradas_indisponiveis: true, pendente: true });
    // (Codex #41, 4ª revisão) um caminho por vez em cada pedido: a fila (ou outro plano B) está com ele agora — não
    // leio, não registro, não mudo: o app tenta de novo pela tabela de esperas dele
    if (despachoNaFila === idDespacho || despachoNoProxy.has(idDespacho)) return res.status(503).json({ error: 'este pedido está sendo despachado agora por outro caminho — tente de novo', pendente: true });
    despachoNoProxy.add(idDespacho);
  }
  try {
    // 13/12 — o despacho pelo app obedece à MESMA regra da fila: lê o pedido antes (vetoDoDespachoPeloApp)
    if (ehDespacho) {
      const veto = await vetoDoDespachoPeloApp(idDespacho, req.query.reconciliacao === '1', loteValido(req.query.lote), req.query.bipe, ctxDespacho);
      if (veto) return res.status(veto.status).json(veto.corpo);
    }
    const writeMethod = ['POST','PUT','PATCH','DELETE'].includes(req.method);
    if(writeMethod) await sleep(700);

    const r = await blingFetch(url, {
      method: req.method,
      body: ['GET','HEAD'].includes(req.method) ? undefined : JSON.stringify(req.body),
      // (Codex #42, 3ª revisão) o bipe retirado DURANTE a leitura do pedido (no veto acima) ou a pausa: o PATCH não sai
      antesDeSair: ehDespacho ? () => { if (despachoDeBipeRetirado(idDespacho, req.query.bipe)) throw erroBipeRetirado(idDespacho); } : undefined,
    });

    // 19/12/2026 (auditoria do Codex A227 — "resposta sem dados vira lista vazia confirmada e remove pendentes"): o corpo que não
    // dava pra ler (o JSON cortado no meio, uma página de erro) virava `{}` COM O STATUS DO BLING — e o app lia o 200 + {} da
    // lista como "o Bling confirmou que não há nada em Verificado": apagava os pendentes do dia e mandava as remoções. A
    // LEITURA que o Bling respondeu "ok" sem dar pra ler não é resposta: sai como 502 (erro do Bling, como o 401 dele), e quem
    // pediu trata como falha (a lista não confirma nada; o detalhe fica sem o rastreio e tenta de novo). O despacho (PATCH)
    // fica como era — o Bling responde a mudança de situação sem corpo.
    let data = {}, corpoIlegivel = false;
    try { data = await r.json(); } catch (e) { corpoIlegivel = true; }
    if (!ehDespacho && r.ok && (corpoIlegivel || !data || typeof data !== 'object')) {
      console.warn('⚠ Proxy Bling: resposta ' + r.status + ' sem corpo legível em ' + blingPath + ' — devolvo 502 (não é lista vazia)');
      return res.status(502).json({ error: 'o Bling respondeu sem os dados (resposta ilegível) — tente de novo', resposta_ilegivel: true });
    }
    // Log NF responses para diagnóstico
    if(url.includes('/nfe')){
      console.log('🧾 NF request:', url);
      console.log('🧾 NF response:', JSON.stringify(data).substring(0,300));
    }
    // o despacho pelo app que deu certo fecha as desistências abertas do pedido (como a fila faz)
    // (15/12, A202) e deixa o recibo da operação (o lote e o bipe dela)
    // (Codex #44) o recibo só confirma GRAVADO: sem gravar, o PATCH saiu mas o app recebe 503 (pendente) e tenta de novo — a nova
    // tentativa acha o recibo (ou o pedido em Despachado) e grava antes de confirmar
    if (ehDespacho && r.ok) {
      fecharDesistencias(idDespacho); registrarRecibo(idDespacho, ctxDespacho.lote ? [ctxDespacho.lote] : [], [ctxDespacho.bipe], 'app');
      if (!saveDespachoFila()) return res.status(503).json({ error: 'o despacho saiu, mas não consegui gravar o recibo — tente de novo', pendente: true });
    }
    // Bling 401 vira 502 para não confundir com erro de sessão do nosso servidor
    const statusOut = r.status === 401 ? 502 : r.status;
    // (22/12) a lista e o detalhe do pedido: os volumes sobem pras caixas dos produtos de mais de um volume (caixas-do-pedido.js)
    if (req.method === 'GET' && r.ok && EH_PEDIDO_DO_BLING.test(blingPath)) { await caixasDoPedido.garantir(); data = caixasDoPedido.aplicar(data); }
    res.status(statusOut).json(data);
  } catch (err) {
    if (err && err.bipeRetirado) { const v = recusaPelaRetirada(idDespacho); return res.status(v.status).json(v.corpo); }
    // Em pausa: devolve 503 com o tempo QUE FALTA, pra quem chamou esperar o
    // prazo real em vez de uma tabela fixa (que podia esgotar antes da liberação).
    if (blingPausado()) {
      const faltam = blingSegundosRestantes();
      console.warn('⏸ Proxy recusado: Bling em pausa (' + faltam + 's)');
      return res.status(503).json({ error: 'Bling em pausa por limite de requisições', pausaSegundos: faltam });
    }
    console.error('Erro proxy Bling:', err.message);
    res.status(500).json({ error: err.message });
  } finally {
    if (ehDespacho) despachoNoProxy.delete(idDespacho);   // solta o pedido (só chega aqui quem pegou a trava, acima)
  }
});

app.get('/info/pedido/:id', async (req, res) => {
  if(!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  try {
    await sleep(300);
    const r = await blingFetch(BLING_BASE + '/pedidos/vendas/' + req.params.id);
    const data = await r.json();
    const p = data.data || data;
    res.json({
      id: p.id,
      numero: p.numero,
      situacao: p.situacao,
      loja: p.loja,
      contato: p.contato?.nome,
      transporte: p.transporte,
    });
  } catch(e) { res.json({ error: e.message }); }
});

// ── DESPACHAR (mover pedidos para DESPACHADOS = 743515) ─────────────────────
// Recebe os IDs do lote e faz os PATCHs NO SERVIDOR, em background, com throttle.
// Antes o cliente agendava setTimeout e fechava o card na hora — se o app fechasse
// (ou o iPhone descarregasse) antes dos timers dispararem, os pedidos ficavam presos
// em VERIFICADO. Aqui o servidor garante o despacho independente do app.
// blingFetch já cuida de renovação de token, rate-limit 429 e retry.
const DESPACHADO_ID = 743515;
const VERIFICADO_ID = 24;   // a situação de onde o despacho sai (o app só lista o que está em Verificado)

// ── A CONSULTA DECISIVA ANTES DO DESPACHO (13/12 — revisão do Codex de 13/12, item 2.4) ───────
// Os dois casos do parecer:
//   · a lista de cancelados tinha 2 min, a renovação deu 503 e a fila SEGUIU com a lista velha: o pedido já
//     estava cancelado e foi mandado pra Despachado (o PATCH tira a venda do cancelamento);
//   · o Mover reabriu o pedido (Verificado 24 → Atendido 9) e um despacho ANTIGO, ainda na fila, pediu
//     Despachado assim mesmo.
// A lista de cancelados continua (é ela que trava o bipe e o lote no app), mas não decide mais sozinha: antes
// do PATCH lê-se a situação DE AGORA do próprio pedido no Bling. A regra é UMA SÓ (oQueFazerComOPedido) pros DOIS
// caminhos que mudam o pedido pra Despachado — a fila (processarFilaDespacho) e o plano B do app, que passa pelo
// proxy (PATCH /bling/pedidos/vendas/{id}/situacoes/743515 — vetoDoDespachoPeloApp):
//   · não consegui ler (rede, 5xx, 429, 401, a pausa, o corpo que não deu pra ler): o despacho fica PENDENTE —
//     nunca às cegas;
//   · o Bling respondeu 200 SEM a situação (formato que eu não conheço): também é "não sei" — não despacha. Conta
//     como tentativa PERMANENTE (a fila desiste depois de DESPACHO_MAX_TENT e registra), pra não reler o mesmo
//     pedido de 5 em 5 min pra sempre;
//   · está numa situação de cancelamento: recusado (como a lista já fazia);
//   · já está em Despachado: resolvido, sem repetir o PATCH;
//   · está em Verificado: segue pro PATCH;
//   · está em OUTRA situação (o Mover reabriu, alguém mexeu): o despacho antigo perde a validade — sai da
//     fila e fica registrado nas desistências, com a situação que tinha (nada é apagado). E NÃO RENASCE sozinho
//     (Codex #41): a reconciliação do app — o pedido "coletado" hoje que o Bling mostra em Verificado — não
//     reenfileira o despacho invalidado (reconciliacaoBarrada). Só uma coleta NOVA despacha: o fechamento de um
//     lote (que manda o pedido sem a marca de reconciliação), ou a reconciliação que diz OUTRO lote.
//     CADA DESPACHO É DE UM LOTE (o parecer: "associar cada despacho a […] volume e ciclo"): o fechamento do lote
//     manda o `lote` dele, no /despachar e no plano B; a entrada da fila e o registro da invalidação guardam os
//     lotes da operação. A operação invalidada não volta por caminho nenhum (operacaoInvalidada): nem o plano B
//     do MESMO lote que ainda estava tentando no aparelho, nem o mesmo envio repetido, nem uma entrada que tenha
//     ficado na fila. Outro lote é coleta nova. (O aparelho com a tela antiga não manda o lote: segue como antes.)
// Custo no Bling: 1 leitura a mais por pedido despachado, pelo ritmo global (blingFetch).
// → { lida: true, id: <n> } | { lida: false, erro, transitorio }
async function situacaoDoPedidoNoBling(id) {
  let r;
  try { r = await blingFetch(BLING_BASE + '/pedidos/vendas/' + id, { timeout: 30000 }); }
  catch (e) { return { lida: false, erro: 'não consegui ler o pedido no Bling antes de despachar: ' + String((e && e.message) || e).slice(0, 120), transitorio: true }; }
  if (!r.ok) {
    let t = ''; try { t = (await r.text()).substring(0, 120); } catch (e) { /* sem corpo */ }
    // os mesmos temporários do PATCH (401/429/408/5xx); o resto (400, 404: pedido que não existe) é permanente
    return { lida: false, erro: 'o Bling não devolveu o pedido antes de despachar: ' + r.status + (t ? ' ' + t : ''), transitorio: r.status === 401 || r.status === 429 || r.status === 408 || r.status >= 500 };
  }
  // corpo ilegível (timeout, conexão cortada, JSON truncado): NÃO SEI a situação — pendente, nunca às cegas
  let d = null;
  try { d = await r.json(); }
  catch (e) { return { lida: false, erro: 'não consegui ler o corpo do pedido no Bling antes de despachar: ' + String((e && e.message) || e).slice(0, 120), transitorio: true }; }
  const ped = d && typeof d === 'object' ? (d.data && typeof d.data === 'object' ? d.data : d) : null;
  // 21/12 (auditoria do Codex A232 — "uma resposta de outro pedido pode liberar a mudança de situação"): a situação só decide se a
  // resposta é DESTE pedido. A resposta de outro (ou sem o id) não é a situação dele: fica PENDENTE (temporário, sem o PATCH), com o
  // motivo na fila e na resposta do plano B — nunca despacha pelo que outro pedido diz.
  if (ped && String(ped.id) !== String(id)) {
    return { lida: false, erro: 'o Bling devolveu ' + (ped.id == null ? 'o pedido sem o número dele' : 'OUTRO pedido (#' + String(ped.id).slice(0, 20) + ')') + ' ao ler o #' + id + ' — não despachei sem saber; fica pendente', transitorio: true };
  }
  const sid = ped && ped.situacao && typeof ped.situacao === 'object' ? Number(ped.situacao.id) : NaN;
  if (!(Number.isInteger(sid) && sid > 0)) return { lida: false, erro: 'o Bling devolveu o pedido sem a situação — não despachei sem saber', transitorio: false };
  return { lida: true, id: sid };
}
// A REGRA: o que fazer com o pedido, pela situação que acabei de ler. Uma só, pra fila e pro plano B do app.
// → 'esperar' (não li) | 'cancelado' | 'feito' (já está em Despachado) | 'mudou' (saiu de Verificado) | 'despachar'
function oQueFazerComOPedido(sit) {
  if (!sit || !sit.lida) return 'esperar';
  if (sitCancel.ids.indexOf(sit.id) !== -1) return 'cancelado';
  if (sit.id === DESPACHADO_ID) return 'feito';
  if (sit.id !== VERIFICADO_ID) return 'mudou';
  return 'despachar';
}
// ── FILA DURÁVEL DE DESPACHO (11/08) ─────────────────────────────────────────
// ANTES: /despachar respondia "ok" e rodava um laço só na MEMÓRIA do processo.
// Deploy, restart ou crash no meio levava embora o que faltava: o operador via o
// lote finalizado com sucesso e os pedidos seguiam em Verificado no Bling, sem
// aviso nenhum. AGORA os IDs vão pro disco ANTES da resposta, saem da fila só
// quando o Bling confirma, são retomados no boot e retentados a cada 5 min.
const DESPACHO_FILE = '/data/despacho-fila.json';
let despachoFila = [];      // [{id, tentativas, ultimoErro, ts}]
let despachoFalhas = [];    // desistências, guardadas p/ consulta
let despachoRodando = false;
// ── UM CAMINHO POR VEZ EM CADA PEDIDO (Codex #41, 4ª revisão) ───────────────────────────────────
// A fila e o plano B do app (o proxy) fazem a mesma coisa em dois tempos: LEEM o pedido no Bling e só depois
// mudam (o PATCH, ou o registro da recusa + a saída da fila). Com os dois no MESMO pedido ao mesmo tempo, um agia
// em cima do que o outro tinha acabado de desfazer — o caso reproduzido: a fila leu 24 e a resposta atrasou; nesse
// meio o plano B leu 9, gravou a invalidação, tirou a entrada da fila e respondeu 409; a resposta atrasada chegou e
// a fila mandou o PATCH do despacho recém-invalidado (e fechou o registro). Agora o pedido que um caminho está
// lendo/mudando é DELE até acabar: a fila pula o que está com o plano B (fica pra próxima rodada), e o plano B
// responde 503 "tente de novo" pro que está com a fila (ou com outro plano B) — sem ler, sem registrar, sem mudar.
// Cada um decide em cima da PRÓPRIA leitura, sem o outro no meio.
let despachoNaFila = null;            // o pedido que a rodada da fila está lendo/mudando AGORA (uma rodada por vez: um só)
const despachoNoProxy = new Set();    // os pedidos que o plano B está lendo/mudando agora
// A decisão do pedido está tomada (e gravada): a fila SOLTA o pedido antes do intervalo do ritmo — a trava cobre da
// leitura à decisão, não a espera entre um pedido e outro.
const soltaEEspera = () => { despachoNaFila = null; return sleep(700); };
const DESPACHO_MAX_TENT = 8;

// ── O RECIBO DE CADA DESPACHO FEITO E A CÓPIA DAS DECISÕES (15/12 — item E1 da conferência do Codex: A202, A217) ──────────
// A202: depois do PATCH a entrada saía da fila e nada ficava dizendo que AQUELA operação (o pedido naquele lote) já tinha sido
// feita. Se o Mover reabria o pedido no mesmo dia (voltava pra Verificado), a reconciliação do app — que ainda o tinha como
// "coletado" — mandava o mesmo lote de novo, a leitura achava 24 e o PATCH saía outra vez, sem bipe nem coleta novos. Agora todo
// despacho que deu certo (o PATCH, ou o pedido que já estava em Despachado) deixa um RECIBO: o pedido, os lotes e os bipes da
// operação. A operação com recibo não volta pra fila nem passa pelo plano B (operacaoConcluida). Uma coleta NOVA (outro lote,
// outro bipe) tem o recibo dela.
// A217: a fila se recuperava do .bak (a versão ANTERIOR) quando o arquivo principal não lia — e a versão anterior podia ser a de
// antes da invalidação: a entrada voltava sem a recusa e despachava. Agora as DECISÕES (os registros das desistências e
// invalidações, e os recibos) vão também pra um segundo arquivo, gravado logo DEPOIS do principal a cada gravação, com o número da
// geração. Na recuperação pelo .bak elas são juntadas, e a entrada que alguma decisão já consumiu (registrada depois de a entrada
// nascer) sai sem PATCH. Sem conseguir ler as decisões, ou com elas mais velhas que o principal perdido (a geração diz), as
// entradas recuperadas ficam DUVIDOSAS: não despacham sozinhas
// (pendentes na rota admin, com o alerta no log) — uma coleta nova do pedido (outro lote) segue normal. E sem ler nem o principal
// nem o .bak, os dois arquivos são guardados à parte (.ilegivel-<hora>) antes de qualquer gravação, e o alerta fica na rota admin.
const DECISOES_FILE = '/data/despacho-decisoes.json';
let despachoRecibos = [];    // [{id, lotes, bipes, em (ms), via}]
let despachoGeracao = 0;
let despachoAlerta = null;   // o que a recuperação da fila não conseguiu garantir (rota admin)
const RECIBO_TTL = 45 * 24 * 60 * 60 * 1000;
const RECIBOS_MAX = 5000;
// (PR #48) `recibosPodadosAte`: o recibo mais novo que a poda já tirou — operação de lote fechado até essa hora não dá mais pra
// saber se foi despachada (loteSemRecibo). Gravado junto dos recibos.
let recibosPodadosAte = 0;
function podarRecibos() {
  const lim = Date.now() - RECIBO_TTL;
  const marcar = (r) => { const e = Number(r && r.em) || 0; if (e > recibosPodadosAte) recibosPodadosAte = e; };
  despachoRecibos = despachoRecibos.filter(r => { if (r && Number(r.em) >= lim) return true; marcar(r); return false; });
  if (despachoRecibos.length > RECIBOS_MAX) { despachoRecibos.slice(0, despachoRecibos.length - RECIBOS_MAX).forEach(marcar); despachoRecibos = despachoRecibos.slice(-RECIBOS_MAX); }
}
// 16/12/2026 (PR #48 — Codex): o aparelho guarda o despacho do lote sem prazo e o reenvia quando volta a ter rede. Os recibos
// aqui são podados (RECIBO_TTL, RECIBOS_MAX): um lote fechado antes do recibo mais novo já podado não dá pra saber se já foi
// despachado — reenviá-lo despacharia de novo o pedido reaberto em Verificado. O id do lote traz a hora do fechamento
// (`lote_<mkt>_<ms>`, 09 › finalizeColeta): esse lote vai em `expirados` (não entra na fila; o aparelho larga e avisa).
function loteSemRecibo(lote) {
  const m = /_(\d{13})$/.exec(String(lote || ''));
  if (!m) return false;   // (lote sem a hora: não dá pra dizer — segue como sempre)
  return Number(m[1]) <= Math.max(Date.now() - RECIBO_TTL, recibosPodadosAte);
}
// a operação deste pedido NESTE lote já foi despachada (tem recibo)? Sem o lote não dá pra saber: false.
function operacaoConcluida(id, lote) {
  if (!lote) return false;
  return despachoRecibos.some(r => r && String(r.id) === String(id) && Array.isArray(r.lotes) && r.lotes.indexOf(lote) !== -1);
}
// `daFila`: foi a rodada da FILA que despachou (ela tira a entrada inteira — inclusive quando achou o pedido já em Despachado)
function registrarRecibo(id, lotes, bipes, via, daFila) {
  const r = { id: String(id), em: Date.now(), via: via };
  if (daFila) r.fila = true;
  const ls = juntarLotes(lotes), bs = Array.isArray(bipes) ? bipes.filter(idDeRetiradaValido).slice(-10) : [];
  if (ls.length) r.lotes = ls;
  if (bs.length) r.bipes = bs;
  despachoRecibos.push(r);
  podarRecibos();
}
const emMs = (v) => { const n = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(n) ? n : 0; };
const chaveDecisao = (f) => String(f && f.id) + '|' + String(f && f.em) + '|' + (f && f.mudou ? 'm' : f && f.cancelado ? 'c' : 'f');
// junta as decisões de outra cópia (a união: as duas só guardam fatos — a recusa lida, o PATCH feito)
function juntarDecisoes(d) {
  if (!d || typeof d !== 'object') return;
  const vistas = new Map(despachoFalhas.map(f => [chaveDecisao(f), f]));
  (Array.isArray(d.falhas) ? d.falhas : []).forEach(f => {
    if (!f || f.id == null) return;
    const k = chaveDecisao(f), cur = vistas.get(k);
    if (!cur) { despachoFalhas.push(f); vistas.set(k, f); }
    else if (f.resolvidoEm && !cur.resolvidoEm) cur.resolvidoEm = f.resolvidoEm;
  });
  recibosPodadosAte = Math.max(recibosPodadosAte, Number(d.recibosPodadosAte) || 0);
  const rv = new Set(despachoRecibos.map(r => String(r.id) + '|' + r.em));
  (Array.isArray(d.recibos) ? d.recibos : []).forEach(r => { if (r && r.id != null && !rv.has(String(r.id) + '|' + r.em)) { despachoRecibos.push(r); rv.add(String(r.id) + '|' + r.em); } });
  despachoRecibos.sort((a, b) => (Number(a.em) || 0) - (Number(b.em) || 0));
  podarRecibos();
}
// a entrada da fila que alguma decisão registrada DEPOIS de ela nascer já consumiu: na cópia recuada ela sobrou — sai sem PATCH.
//   · a desistência/invalidação/recusa tira a entrada INTEIRA da fila na mesma gravação (a fila e o plano B): consome pelo horário;
//   · o recibo depende de quem despachou (Codex #44): a FILA tira a entrada inteira — consome pelo horário; o plano B (e o "já
//     estava em Despachado" dele) NÃO tira, e a entrada pode ter ganho outro lote depois (uma coleta nova) — aí ela só é consumida
//     quando TODOS os lotes dela têm recibo (a mesma conta da rodada da fila).
function entradaConsumida(x) {
  const ts = Number(x && x.ts) || 0, id = String(x && x.id);
  if (despachoFalhas.some(f => f && String(f.id) === id && emMs(f.em) >= ts)) return true;
  if (despachoRecibos.some(r => r && String(r.id) === id && (r.fila === true || r.via === 'fila') && Number(r.em) >= ts)) return true;
  return Array.isArray(x && x.lotes) && x.lotes.length > 0 && x.lotes.every(l => operacaoConcluida(id, l));
}
function lerJsonDoDisco(arquivo) {
  if (!fs.existsSync(arquivo)) return { falta: true };
  try { return { d: JSON.parse(fs.readFileSync(arquivo, 'utf8')) || {} }; }
  catch (e) { return { erro: e.message }; }
}
function usarCopia(d) {
  despachoFila    = Array.isArray(d.fila) ? d.fila : [];
  despachoFalhas  = Array.isArray(d.falhas) ? d.falhas : [];
  despachoRecibos = Array.isArray(d.recibos) ? d.recibos : [];
  recibosPodadosAte = Math.max(recibosPodadosAte, Number(d.recibosPodadosAte) || 0);   // (PR #48: só cresce)
  despachoGeracao = Number(d.ger) || 0;
}
function loadDespachoFila() {
  const pr = lerJsonDoDisco(DESPACHO_FILE), dec = lerJsonDoDisco(DECISOES_FILE);
  if (pr.d) {
    usarCopia(pr.d);   // (as decisões são gravadas depois do principal: nunca têm mais que ele)
  } else if (pr.falta && !fs.existsSync(DESPACHO_FILE + '.bak')) {
    if (dec.d) juntarDecisoes(dec.d);   // (primeiro boot: nada; ou só as decisões sobraram)
  } else {
    console.error('❌ Fila de despacho ' + (pr.falta ? 'ausente' : 'ilegível (' + pr.erro + ')') + ' — tentando o backup');
    const bk = lerJsonDoDisco(DESPACHO_FILE + '.bak');
    if (bk.d) {
      usarCopia(bk.d);
      if (dec.d) juntarDecisoes(dec.d);
      const gerBak = despachoGeracao;
      // (Codex #44) o principal regravado abaixo já sai com a MAIOR geração do disco: ele vira o .bak da próxima gravação, e a cadeia
      // (o .bak é a geração imediatamente anterior) continua valendo
      despachoGeracao = Math.max(despachoGeracao, Number(dec.d && dec.d.ger) || 0);
      const antes = despachoFila.length;
      despachoFila = despachoFila.filter(x => !entradaConsumida(x));
      if (antes !== despachoFila.length) console.warn('♻ ' + (antes - despachoFila.length) + ' entrada(s) da fila recuperada já tinham decisão registrada depois — saíram sem despachar');
      // o .bak é a versão IMEDIATAMENTE anterior do principal perdido: as decisões cobrem o principal se forem de uma geração depois dele
      const cobre = !!(dec.d && (Number(dec.d.ger) || 0) >= gerBak + 1);
      if (!cobre && despachoFila.length) {
        // sem as decisões do principal perdido não dá pra saber se a cópia recuada perdeu alguma invalidação: nada dela despacha sozinho
        despachoFila.forEach(x => { x.duvidosa = true; });
        despachoAlerta = { em: new Date().toISOString(), motivo: 'a fila veio do backup e o registro das decisões ' + (dec.d ? 'é mais velho que ela' : 'não leu (' + (dec.erro || 'ausente') + ')') + ' — ' + despachoFila.length + ' despacho(s) duvidoso(s) parado(s): confira no Bling' };
        console.error('🚨 ALERTA: ' + despachoAlerta.motivo);
      }
      console.warn('♻ Fila recuperada do backup: ' + despachoFila.length + ' pendente(s)');
      // Regrava o arquivo principal AGORA, sem copiar o corrompido por cima do .bak — senão a primeira gravação normal
      // destruiria o backup bom.
      try { fs.writeFileSync(DESPACHO_FILE, JSON.stringify({ ger: despachoGeracao, fila: despachoFila, falhas: despachoFalhas, recibos: despachoRecibos, recibosPodadosAte })); }
      catch (e3) { console.error('❌ Não consegui regravar a fila principal:', e3.message); }
    } else {
      // nem o principal nem o .bak: guarda os dois À PARTE antes de qualquer gravação (a próxima passaria por cima) e alerta
      const marca = '.ilegivel-' + Date.now();
      [DESPACHO_FILE, DESPACHO_FILE + '.bak'].forEach(a => { try { if (fs.existsSync(a)) fs.copyFileSync(a, a + marca); } catch (e4) { console.error('❌ Não consegui guardar ' + a + ' à parte:', e4.message); } });
      if (dec.d) juntarDecisoes(dec.d);
      despachoAlerta = { em: new Date().toISOString(), motivo: 'a fila de despacho e o backup não leram — guardados como *' + marca + '; os pendentes de antes não foram recuperados: confira no Bling' };
      console.error('🚨 ALERTA: ' + despachoAlerta.motivo);
    }
  }
  // (Codex #44) a geração segue da MAIOR que existe no disco (o .bak é uma atrás das decisões): reusar o número delas deixaria uma
  // gravação futura das decisões que falhe com o MESMO número, e a conferência da recuperação passaria a aceitar a velha
  despachoGeracao = Math.max(despachoGeracao, Number(dec.d && dec.d.ger) || 0);
  podarRecibos();
}
// Grava em arquivo temporário e renomeia: se o processo cair no meio, o arquivo
// final continua íntegro (a versão anterior fica em .bak). Devolve true/false —
// quem chama PRECISA saber se a fila ficou mesmo no disco.
// (15/12, A217) Depois do principal, as decisões vão pro arquivo à parte, com a mesma geração. Se só ELAS falharem, a fila ficou
// gravada (true) — a geração delas fica pra trás, e é isso que a recuperação pelo .bak confere (as entradas viram duvidosas).
function saveDespachoFila() {
  const tmp = DESPACHO_FILE + '.tmp', tmpD = DECISOES_FILE + '.tmp';
  const ger = despachoGeracao + 1;
  try {
    fs.writeFileSync(tmp, JSON.stringify({ ger, fila: despachoFila, falhas: despachoFalhas, recibos: despachoRecibos, recibosPodadosAte }));
    // (Codex #44) o .bak é SEMPRE a geração imediatamente anterior (é nisso que a recuperação confia pra saber se as decisões cobrem o
    // principal perdido): sem conseguir guardá-lo, o principal não é trocado — a gravação falha e a memória volta, como as outras
    if (fs.existsSync(DESPACHO_FILE)) fs.copyFileSync(DESPACHO_FILE, DESPACHO_FILE + '.bak');
    fs.renameSync(tmp, DESPACHO_FILE);
    despachoGeracao = ger;
  } catch (e) {
    console.error('❌ Erro ao salvar fila de despacho:', e.message);
    return false;
  }
  try { fs.writeFileSync(tmpD, JSON.stringify({ ger, falhas: despachoFalhas, recibos: despachoRecibos, recibosPodadosAte })); fs.renameSync(tmpD, DECISOES_FILE); }
  catch (e) { console.error('❌ Erro ao salvar o registro das decisões do despacho (a fila gravou):', e.message); }
  return true;
}
// O registro do despacho RECUSADO (cancelado, ou o pedido saiu de Verificado) — o mesmo na fila e no plano B do app.
function desistenciaPorRecusa(id, oQue, sitId, tent, lotes) {
  const d = { id: String(id), tentativas: 0, tentativasPerm: 0 };
  if (oQue === 'cancelado') { d.cancelado = true; if (sitId != null) d.situacao = sitId; d.ultimoErro = 'pedido CANCELADO no Bling — não foi despachado'; }
  else {
    d.tentativas = (tent && tent.tentativas) || 0; d.tentativasPerm = (tent && tent.tentativasPerm) || 0;
    d.mudou = true; d.situacao = sitId;
    d.ultimoErro = 'o pedido saiu de Verificado (situação ' + sitId + ' no Bling) — o despacho antigo não vale mais, não foi despachado';
  }
  if (lotes && lotes.length) d.lotes = lotes;   // de que lote(s) era a operação recusada
  d.em = new Date().toISOString();
  return d;
}
// O lote que o app manda (o id que ele cria ao fechar o lote: lote_<marketplace>_<ms>) — o que não tem essa cara é ignorado.
const loteValido = (v) => (typeof v === 'string' && /^lote_[A-Za-z0-9_-]{1,60}$/.test(v) ? v : null);
const juntarLotes = (a, b) => [].concat(Array.isArray(a) ? a : [], Array.isArray(b) ? b : []).filter((x, i, l) => loteValido(x) && l.indexOf(x) === i).slice(-10);
// O último registro ABERTO do pedido (as desistências entram em ordem; o despacho que dá certo fecha as anteriores).
function ultimaDesistenciaAberta(id) {
  for (let i = despachoFalhas.length - 1; i >= 0; i--) {
    const f = despachoFalhas[i];
    if (f && String(f.id) === String(id) && !f.resolvidoEm) return f;
  }
  return null;
}
// O despacho do pedido foi INVALIDADO (ele saiu de Verificado) e nada veio depois? Então a reconciliação não o traz
// de volta. Se depois da invalidação veio uma coleta nova que falhou (outra desistência, mais nova), essa coleta
// ainda está devendo o despacho: a reconciliação pode reenviar.
// (15/12 — item E2 da conferência do Codex: A198) a RECUSA POR CANCELAMENTO também invalida a operação: antes só o "saiu de
// Verificado" (mudou) grudava, e o lote recusado porque o pedido estava cancelado voltava a despachar quando o pedido saía do
// cancelamento — pela reconciliação, pelo envio repetido ou pelo plano B. Agora as duas recusas guardam os lotes e valem igual.
const invalidaOperacao = (f) => !!(f && (f.mudou === true || f.cancelado === true));
function despachoInvalidado(id) { const f = ultimaDesistenciaAberta(id); return invalidaOperacao(f); }
// ESTA operação (a do lote `lote`) JÁ FOI invalidada alguma vez? Então ela não volta — venha por onde vier, e não
// importa o que veio depois (Codex #41, 3ª revisão): outra invalidação, de outro lote, que passou a ser o último
// registro; ou a coleta nova que deu certo e resolveu os registros. Procura em TODOS os registros do pedido. Sem o
// lote (o aparelho com a tela antiga) não dá pra saber: false, e vale o que valia.
function operacaoInvalidada(id, lote) {
  if (!lote) return false;
  return despachoFalhas.some(f => invalidaOperacao(f) && String(f.id) === String(id) && Array.isArray(f.lotes) && f.lotes.indexOf(lote) !== -1);
}
// A RECONCILIAÇÃO deste pedido fica barrada? Ela diz de que lote é a coleta (o lote do bipe de hoje, no aparelho):
//   · a operação DESSE lote já foi invalidada: barrada — é o despacho antigo tentando voltar;
//   · não há despacho invalidado em aberto: passa, como sempre;
//   · há, e é de OUTRO lote: passa — é a coleta NOVA do mesmo pedido, que não pode ficar sem o reenvio (o /despachar
//     dela falhou e o plano B morreu com o app fechado: sem isto o pacote saía e o pedido ficava em Verificado);
//   · há, e não dá pra saber de que lote (a reconciliação veio sem o lote — a tela antiga —, ou algum registro aberto
//     não guardou o dele): barrada, como era.
function reconciliacaoBarrada(id, lote) {
  if (operacaoInvalidada(id, lote)) return true;
  if (!despachoInvalidado(id)) return false;
  const abertas = despachoFalhas.filter(f => invalidaOperacao(f) && String(f.id) === String(id) && !f.resolvidoEm);
  return !(lote && abertas.every(f => Array.isArray(f.lotes) && f.lotes.length > 0));
}
// Despachou (ou já estava em Despachado): as desistências abertas do pedido ficam resolvidas — senão continuam
// aparecendo na rota admin como se precisassem de intervenção.
function fecharDesistencias(id) {
  let n = 0;
  despachoFalhas.forEach(f => { if (f && String(f.id) === String(id) && !f.resolvidoEm) { f.resolvidoEm = new Date().toISOString(); n++; } });
  return n;
}
// ── O PLANO B DO APP (o PATCH pelo proxy) OBEDECE À MESMA REGRA (13/12) ──────────────────────────
// Quando o /despachar não consegue guardar a fila, o app muda o pedido pra Despachado ele mesmo, pelo proxy. Antes
// isso era um PATCH direto: sem ler o pedido, e só com a lista de cancelados que o APARELHO tinha. Agora, antes de
// deixar o PATCH passar:
//   · a reconciliação (?reconciliacao=1) de um despacho invalidado: recusada sem nem ler (409) — menos a que diz o
//     lote (&lote=…) de uma coleta NOVA do mesmo pedido (reconciliacaoBarrada);
//   · cancelado (pela lista ou pela leitura) ou fora de Verificado: recusado (409) e registrado nas desistências,
//     uma vez — o app não insiste no 409;
//   · não consegui ler: 503 — o app tenta de novo mais tarde (com `pausaSegundos` quando é a pausa do freio);
//   · já está em Despachado: resolvido (200), sem repetir o PATCH;
//   · em Verificado: devolve null e o proxy segue com o PATCH.
// (Codex #41, 2ª revisão) A recusa daqui também TIRA DA FILA a entrada do mesmo pedido, na mesma gravação: o /despachar
// pode ter guardado a fila e só a resposta se perdido (é assim que o plano B começa) — e a entrada que ficasse lá
// despacharia sozinha quando o pedido voltasse pra Verificado. E o plano B do MESMO lote que já foi invalidado (o
// aparelho ainda tentando, pela tabela de esperas) é recusado sem ler.
// → null (pode despachar) | { status, corpo }
// 14/12 (revisão do Codex de 14/12): o bipe deste pacote foi retirado em outro aparelho — o lote fechou sobre uma cópia velha.
// Recusado (409: o app não insiste). Pra mandar, é bipar de novo (outro bipe).
// (Codex #42) E a operação dele que o /despachar já tinha posto na fila (a resposta se perdeu: é assim que o plano B começa) sai
// junto, gravada ANTES de responder — senão a fila mandava o PATCH quando o pedido estivesse em Verificado. A entrada com o bipe
// de uma coleta NOVA fica; a sem a identidade dos bipes (a tela antiga) sai se o pacote só tem bipe retirado.
function recusaPelaRetirada(id) {
  id = String(id);
  const ent = despachoFila.find(x => String(x.id) === id);
  if (ent && entradaDeBipeRetirado(ent)) {
    const filaAntes = despachoFila;
    despachoFila = despachoFila.filter(x => String(x.id) !== id);
    if (!saveDespachoFila()) { despachoFila = filaAntes; return { status: 503, corpo: { error: 'não consegui gravar a saída da fila — tente de novo', pendente: true } }; }
    console.warn('↩ Despacho do #' + id + ' largado da fila: o bipe dele foi retirado em outro aparelho (plano B)');
  }
  return { status: 409, corpo: { error: 'o pacote foi retirado do lote em outro aparelho — só um bipe novo despacha', recusado: true, retirado: true } };
}
// (Codex #42, 3ª revisão) o erro que a conferência da hora de sair lança quando o bipe foi retirado DURANTE a espera (a leitura
// do pedido no Bling, a pausa, o ritmo): o PATCH não sai
function erroBipeRetirado(id) { const e = new Error('o bipe do pedido #' + id + ' foi retirado em outro aparelho durante a espera — o despacho não saiu'); e.bipeRetirado = true; return e; }
async function vetoDoDespachoPeloApp(id, reconciliacao, lote, bipe, ctx) {
  id = String(id);
  if (despachoDeBipeRetirado(id, bipe)) return recusaPelaRetirada(id);   // (sem ler o Bling)
  const loteDoPedido = lote;
  lote = loteDaEntrega(null, bipe, lote);   // (A196) o bipe já é de OUTRO lote aqui: a operação é a desse lote, não uma nova
  // (PR #49, Codex) o que o LOTE informado já decide vem antes de exigir a coleta fechada (a mesma ordem do /despachar)
  if (reconciliacao && lote && !operacaoConcluida(id, lote) && (operacaoInvalidada(id, lote) || loteSemRecibo(lote)))
    return operacaoInvalidada(id, lote) ? { status: 409, corpo: { error: 'despacho invalidado (o pedido saiu de Verificado depois da coleta) — só uma coleta nova despacha', recusado: true, mudou: true } }
      : { status: 409, corpo: { error: 'lote mais velho que os recibos guardados — não dá pra saber se já foi despachado; confira no Bling', recusado: true, expirado: true } };
  // (15/12 — item E1: A195) a reconciliação do pacote que o servidor conhece só passa com a coleta FECHADA aqui; o lote é o do bipe
  if (reconciliacao && !(lote && operacaoConcluida(id, lote))) {
    const c = coletaDoPedido(id, lote, lote === loteDoPedido ? bipe : undefined);   // (A196: no outro lote o bipe do pacote pode ser o da outra pessoa)
    if (c.conhecido && !c.lote) return { status: 409, corpo: { error: 'reconciliação sem a coleta fechada no servidor (' + c.falta + ') — não despachei; a reconciliação volta depois', recusado: true, pendente_coleta: true } };
    if (c.lote) { lote = c.lote; if (!(typeof bipe === 'string' && idDeRetiradaValido(bipe))) bipe = c.bipe; }
  }
  if (ctx) { ctx.lote = lote; ctx.bipe = bipe; }
  // (15/12 — item E1: A202) a operação deste lote já despachada (o recibo): resolvida, sem ler nem repetir o PATCH
  // (Codex #44) e só confirma com o recibo no disco (o que ficou só na memória — a gravação falhou — é gravado agora)
  if (operacaoConcluida(id, lote)) return saveDespachoFila() ? { status: 200, corpo: { ok: true, jaDespachado: true, recibo: true } } : { status: 503, corpo: { error: 'não consegui gravar o recibo do despacho — tente de novo', pendente: true } };
  // (PR #49 — Codex) o plano B obedece a mesma regra do /despachar: lote mais velho que a poda dos recibos não despacha às cegas
  if (loteSemRecibo(lote)) return { status: 409, corpo: { error: 'lote mais velho que os recibos guardados — não dá pra saber se já foi despachado; confira no Bling', recusado: true, expirado: true } };
  if (reconciliacao ? reconciliacaoBarrada(id, lote) : operacaoInvalidada(id, lote)) {
    /* (15/12, A198) diz qual recusa barrou: a do cancelamento também gruda na operação */
    const daOp = lote ? despachoFalhas.filter(f => invalidaOperacao(f) && String(f.id) === id && Array.isArray(f.lotes) && f.lotes.indexOf(lote) !== -1).pop() : ultimaDesistenciaAberta(id);
    if (daOp && daOp.cancelado === true && daOp.mudou !== true) return { status: 409, corpo: { error: 'despacho recusado (o pedido estava CANCELADO quando essa coleta foi despachar) — só uma coleta nova despacha', recusado: true, cancelado: true } };
    return { status: 409, corpo: { error: 'despacho invalidado (o pedido saiu de Verificado depois da coleta) — só uma coleta nova despacha', recusado: true, mudou: true } };
  }
  let oQue = 'cancelado', sit = null;
  if (!pedidoEstaCancelado(id)) { sit = await situacaoDoPedidoNoBling(id); oQue = oQueFazerComOPedido(sit); }
  if (oQue === 'despachar') return null;
  if (oQue === 'feito') {
    fecharDesistencias(id); registrarRecibo(id, lote ? [lote] : [], [bipe], 'ja');
    if (!saveDespachoFila()) return { status: 503, corpo: { error: 'não consegui gravar o recibo do despacho — tente de novo', pendente: true } };   // (Codex #44)
    return { status: 200, corpo: { ok: true, jaDespachado: true } };
  }
  if (oQue === 'esperar') {
    if (blingPausado()) return { status: 503, corpo: { error: 'Bling em pausa por limite de requisições', pausaSegundos: blingSegundosRestantes() } };
    return { status: 503, corpo: { error: sit.erro, pendente: true } };
  }
  const daFila = despachoFila.find(x => String(x.id) === id);
  const lotes = juntarLotes(lote ? [lote] : [], daFila && daFila.lotes);
  const d = desistenciaPorRecusa(id, oQue, sit ? sit.id : null, null, lotes);
  const ult = ultimaDesistenciaAberta(id);
  const filaAntes = despachoFila, repete = !!(ult && (oQue === 'mudou' ? ult.mudou === true : ult.cancelado === true)), lotesAntes = repete ? ult.lotes : null;
  let mudouAlgo = false;
  if (repete) {   // a mesma recusa não entra duas vezes
    const todos = juntarLotes(ult.lotes, lotes);   // (só soma o lote de quem tentou agora)
    if (todos.length !== (Array.isArray(ult.lotes) ? ult.lotes.length : 0)) { ult.lotes = todos; mudouAlgo = true; }
  } else {
    d.peloApp = true;
    despachoFalhas.push(d); mudouAlgo = true;
  }
  if (daFila) { despachoFila = despachoFila.filter(x => String(x.id) !== id); mudouAlgo = true; }   // a entrada da fila do mesmo pedido sai junto
  // (Codex #41, 3ª revisão) A RECUSA SÓ VALE GRAVADA: o 409 faz o aparelho parar de tentar — se o registro e a saída
  // da fila ficassem só na memória, um restart traria o despacho antigo de volta (pela fila do disco, ou pela
  // reconciliação). Não gravou: desfaz tudo (a memória fica igual ao disco) e responde 503 — o aparelho tenta de novo.
  if (mudouAlgo && !saveDespachoFila()) {
    despachoFila = filaAntes;
    if (repete) { if (lotesAntes === undefined) delete ult.lotes; else ult.lotes = lotesAntes; } else despachoFalhas.pop();
    return { status: 503, corpo: { error: 'não consegui gravar a recusa do despacho — tente de novo', pendente: true } };
  }
  console.warn((oQue === 'cancelado' ? '🚫' : '↩') + ' Despacho do #' + id + ' pelo app recusado: ' + d.ultimoErro);
  return { status: 409, corpo: { error: d.ultimoErro, recusado: true, cancelado: oQue === 'cancelado', mudou: oQue === 'mudou', situacao: d.situacao == null ? null : d.situacao } };
}

// (15/12 — item E2: A198) a recusa por cancelamento na fila: a entrada sai e o registro guarda os lotes dela (a operação recusada
// não volta) — e só vale GRAVADA: sem gravar, desfaz (a memória fica igual ao disco) e o despacho fica pendente, sem PATCH.
// → gravou?
function recusarNaFilaPorCancelamento(item, sitId) {
  const filaAntes = despachoFila;
  const atual = despachoFila.find(x => x.id === item.id) || item;   // (a entrada como está agora: o /despachar pode ter somado lote)
  despachoFila = despachoFila.filter(x => x.id !== item.id);
  despachoFalhas.push(desistenciaPorRecusa(item.id, 'cancelado', sitId, null, juntarLotes(atual.lotes)));
  if (saveDespachoFila()) return true;
  despachoFila = filaAntes; despachoFalhas.pop();
  console.warn('⚠ Despacho do #' + item.id + ': o pedido está CANCELADO, mas não consegui gravar a recusa — fica pendente (sem PATCH)');
  return false;
}
async function processarFilaDespacho() {
  if (despachoRodando || despachoFila.length === 0) return;
  // (19/12, A216) sem as retiradas lidas a fila não decide nada (cada entrada é conferida contra elas): fica pra próxima rodada
  if (!retiradasDisponiveis()) { console.warn('⏸ Fila de despacho adiada: as retiradas de bipe não puderam ser lidas — ' + despachoFila.length + ' pendente(s)'); return; }
  if (despachoFila.every(x => x && x.duvidosa)) return;   // (15/12, A217) só duvidosas: nada a despachar — nem a lista de cancelados é lida
  // Pausa global ativa: pula a rodada inteira sem gastar tentativa. Antes, cada
  // um dos pedidos da fila queimava 3 chamadas recusadas a cada 5 minutos.
  if (blingPausado()) {
    console.log('⏸ Fila de despacho adiada: Bling em pausa (' + blingSegundosRestantes() + 's) — ' +
                despachoFila.length + ' pendente(s)');
    agendarRetomadaDespacho();   // volta assim que liberar, não só no ciclo de 5 min
    return;
  }
  despachoRodando = true;
  let reprocessar = false;
  try {
    // 28/11 — ANTES DE QUALQUER PATCH, em TODO caminho que chega aqui (o POST /despachar, a
    // retomada depois de um deploy, o timer de 5 min, a volta de uma pausa): confere os
    // cancelados de novo se a última leitura tem mais de 1 min. A fila já está no disco;
    // isto só atrasa o despacho uns segundos (no máximo 20).
    await canceladosFrescos(60000, 20000);
    // Nunca li a lista (primeiro boot, sem o arquivo) e o Bling não respondeu: NÃO SEI quem
    // está cancelado — não despacho às cegas, o timer de 5 min tenta de novo. Só que a
    // operação não pode ficar refém disso: passada meia hora do boot sem conseguir ler,
    // segue (como era antes desta trava) e registra.
    if (!cancelados.em) {
      if ((Date.now() - BOOT_EM) < CANCELADOS_ESPERA_MAX_MS) {
        console.warn('⏳ Fila de despacho adiada: ainda não consegui ler os cancelados do Bling (' + (cancelados.erro || 'sem resposta') + ') — ' + despachoFila.length + ' pendente(s)');
        return;
      }
      console.warn('⚠ Despachando SEM a lista de cancelados (meia hora sem conseguir ler): ' + (cancelados.erro || 'sem resposta'));
    }
    if (blingPausado()) return;   // a leitura acima pode ter batido no limite; o finally reagenda
    const lote = despachoFila.slice(); // snapshot: uma passada por rodada
    for (const item of lote) {
      if (blingPausado()) {   // entrou em pausa no meio: para a rodada aqui
        console.log('⏸ Rodada de despacho interrompida — Bling em pausa');
        break;
      }
      if (!despachoFila.some(x => x.id === item.id)) continue; // já saiu da fila
      if (despachoNoProxy.has(String(item.id))) continue;      // o plano B está com este pedido agora: fica pra próxima rodada
      despachoNaFila = String(item.id);                        // (um caminho por vez em cada pedido — solto na decisão, ou no fim da rodada)
      // 28/11: pedido CANCELADO no Bling não é despachado — o PATCH tiraria a venda do
      // cancelamento. Sai da fila e fica registrado nas desistências (rota admin).
      if (pedidoEstaCancelado(item.id)) {
        if (recusarNaFilaPorCancelamento(item, null)) console.warn('🚫 Despacho do #' + item.id + ' recusado: pedido está CANCELADO no Bling');
        continue;
      }
      let sucesso = false, erro = '', transitorio = false;
      // (15/12, A217) a entrada que veio de uma cópia recuada sem as decisões: não despacha sozinha (fica na rota admin)
      if (item.duvidosa) { despachoNaFila = null; continue; }
      // (15/12, A202) a operação que já foi despachada (o recibo de cada lote dela): sai da fila sem ler nem repetir
      if (Array.isArray(item.lotes) && item.lotes.length && item.lotes.every(l => operacaoConcluida(item.id, l))) {
        despachoFila = despachoFila.filter(x => x.id !== item.id);
        console.warn('↩ Despacho do #' + item.id + ' largado da fila: a operação desse lote já tinha sido despachada (recibo)');
        saveDespachoFila();
        continue;
      }
      // (Codex #41) a operação que JÁ foi invalidada não é executada, nem lida: sai da fila (o registro já existe)
      if ((item.lotes || []).some(l => operacaoInvalidada(item.id, l))) {
        despachoFila = despachoFila.filter(x => x.id !== item.id);
        console.warn('↩ Despacho do #' + item.id + ' largado da fila: a operação desse lote já tinha sido invalidada');
        saveDespachoFila();
        continue;
      }
      // 14/12 (Codex #42): a operação cujo bipe foi retirado DEPOIS de enfileirada (o lote fechou sobre a cópia velha) sai da
      // fila sem PATCH — a entrada com o bipe de uma coleta nova (não retirado) segue
      if (entradaDeBipeRetirado(despachoFila.find(x => x.id === item.id) || item)) {
        despachoFila = despachoFila.filter(x => x.id !== item.id);
        console.warn('↩ Despacho do #' + item.id + ' largado da fila: o bipe dele foi retirado em outro aparelho');
        saveDespachoFila();
        continue;
      }
      // 13/12 — a consulta decisiva: a situação DE AGORA do pedido (ver situacaoDoPedidoNoBling)
      const sit = await situacaoDoPedidoNoBling(item.id);
      const oQue = oQueFazerComOPedido(sit);
      if (oQue === 'cancelado') {
        if (recusarNaFilaPorCancelamento(item, sit.id)) console.warn('🚫 Despacho do #' + item.id + ' recusado: o pedido está CANCELADO no Bling (situação ' + sit.id + ', lida agora)');
        await soltaEEspera();
        continue;
      }
      let semGravar = false;
      if (oQue === 'mudou') {
        const filaAntes = despachoFila;
        // (Codex #41, 4ª revisão) a entrada como está AGORA, depois da espera da leitura: o /despachar pode ter somado
        // outro lote a ela nesse meio — a invalidação é da entrada inteira que sai da fila, com todos os lotes dela
        const atual = despachoFila.find(x => x.id === item.id) || item;
        despachoFila = despachoFila.filter(x => x.id !== item.id);
        despachoFalhas.push(desistenciaPorRecusa(item.id, 'mudou', sit.id, atual, juntarLotes(atual.lotes)));
        if (saveDespachoFila()) {
          console.warn('↩ Despacho do #' + item.id + ' invalidado: o pedido não está mais em Verificado (situação ' + sit.id + ' no Bling)');
          await soltaEEspera();
          continue;
        }
        // (Codex #41, 3ª revisão) a invalidação que NÃO foi pro disco não vale (um restart traria o despacho de volta
        // sem ela): desfaz — a memória fica igual ao disco — e o despacho fica PENDENTE, sem o PATCH, pra próxima rodada
        despachoFila = filaAntes; despachoFalhas.pop();
        semGravar = true; erro = 'o pedido saiu de Verificado (situação ' + sit.id + '), mas não consegui gravar a invalidação do despacho — fica pendente'; transitorio = true;
      }
      if (semGravar) { /* (cai na conta de tentativa, abaixo) */ }
      else if (oQue === 'esperar') { erro = sit.erro; transitorio = sit.transitorio; }   // não li: fica pendente, SEM o PATCH
      else if (oQue === 'feito') sucesso = true;                                  // já está em Despachado: resolvido, sem repetir
      else try {
        // timeout explícito: sem ele uma conexão pendurada (node-fetch 2 não tem
        // timeout padrão) travaria a fila inteira para sempre.
        // (Codex #42, 3ª revisão) a retirada que chegou DURANTE a leitura acima (ou a espera do ritmo): conferida logo antes de o
        // PATCH sair, com a entrada como está agora — se foi, ele não sai
        const r = await blingFetch(BLING_BASE + '/pedidos/vendas/' + item.id + '/situacoes/' + DESPACHADO_ID, { method: 'PATCH', timeout: 30000,
          antesDeSair: () => { if (entradaDeBipeRetirado(despachoFila.find(x => x.id === item.id) || item)) throw erroBipeRetirado(item.id); } });
        if (r.ok) sucesso = true;
        else {
          const t = await r.text();
          erro = r.status + ' ' + t.substring(0, 150);
          // "A venda possui a mesma situação" = já está despachado: resolvido.
          if (r.status === 400 && /mesma situa/i.test(t)) { sucesso = true; erro = ''; }
          // 429/5xx/408 são temporários — não contam para a desistência.
          // 401 = token/renovação falhou agora, mas a credencial pode voltar depois;
          // 429/408/5xx = instabilidade. Nenhum deles é motivo pra desistir do pedido.
          else if (r.status === 401 || r.status === 429 || r.status === 408 || r.status >= 500) transitorio = true;
        }
      } catch (e) {
        // (18/12, auditoria do Codex A346) o bipe retirado DURANTE a leitura não é falha de rede: é o desfecho desta operação.
        // Antes ele caía como "temporário" e a entrada ficava na fila até a rodada seguinte (normalmente 5 min) largá-la — o
        // teste que esperava 10 s falhava de vez em quando, e a fila mostrava como pendente o que já não ia sair. Agora sai
        // NESTE processamento, sem PATCH e sem contar tentativa. Conferido de novo com a entrada como está agora: se ela ganhou
        // o bipe de uma coleta nova nesse meio, não é mais "só retirado" — fica, e a próxima rodada a despacha.
        if (e && e.bipeRetirado && entradaDeBipeRetirado(despachoFila.find(x => x.id === item.id) || item)) {
          despachoFila = despachoFila.filter(x => x.id !== item.id);
          console.warn('↩ Despacho do #' + item.id + ' largado da fila: o bipe dele foi retirado em outro aparelho durante a leitura do pedido');
          saveDespachoFila();
          await soltaEEspera();
          continue;
        }
        erro = e.message; transitorio = true;   // rede/timeout = temporário
      }

      if (sucesso) {
        // (15/12, A202) o recibo da operação: os lotes e os bipes da entrada como está agora
        const feita = despachoFila.find(x => x.id === item.id) || item;
        registrarRecibo(item.id, feita.lotes, feita.bipes, oQue === 'feito' ? 'ja' : 'fila', true);
        despachoFila = despachoFila.filter(x => x.id !== item.id);
        // Se este pedido já tinha desistido antes, marca a desistência como
        // resolvida — senão continua aparecendo na rota admin como se precisasse
        // de intervenção.
        fecharDesistencias(item.id);
        console.log('✅ DESPACHADO (fila): #' + item.id);
      } else {
        const alvo = despachoFila.find(x => x.id === item.id);
        if (alvo) {
          alvo.tentativas = (alvo.tentativas || 0) + 1;   // total, só p/ visibilidade
          if (!transitorio) alvo.tentativasPerm = (alvo.tentativasPerm || 0) + 1;
          alvo.ultimoErro = erro;
          alvo.transitorio = transitorio;
          // Só desiste de erro PERMANENTE (ex: pedido inexistente). Bling fora do
          // ar, 429 ou timeout ficam na fila e continuam sendo tentados a cada
          // 5 min — desistir aí deixaria o pedido em Verificado sem ninguém saber.
          if (!transitorio && alvo.tentativasPerm >= DESPACHO_MAX_TENT) {
            despachoFila = despachoFila.filter(x => x.id !== item.id);
            despachoFalhas.push({ id: item.id, tentativas: alvo.tentativas, tentativasPerm: alvo.tentativasPerm, ultimoErro: erro, em: new Date().toISOString() });
            console.error('⛔ Despacho do #' + item.id + ' desistiu após ' + alvo.tentativasPerm + ' falha(s) permanente(s): ' + erro);
          } else {
            console.warn('⚠ Falha despacho #' + item.id + ' (tentativa ' + alvo.tentativas +
                         (transitorio ? ', temporária — segue na fila' : '; permanentes ' + alvo.tentativasPerm + '/' + DESPACHO_MAX_TENT) + '): ' + erro);
          }
        }
      }
      saveDespachoFila();
      await soltaEEspera(); // throttle entre PATCHs — respeita o limite ~3 req/s do Bling
    }
    // Pedidos que entraram DURANTE esta rodada não estavam no snapshot: roda de
    // novo já, em vez de deixá-los esperando os 5 min do timer.
    const idsDoLote = new Set(lote.map(x => x.id));
    reprocessar = despachoFila.some(x => !idsDoLote.has(x.id));
    if (reprocessar) console.log('▶ Novos despachos entraram durante a rodada — processando em seguida');
    else if (despachoFila.length) console.log('⏳ Fila de despacho: ' + despachoFila.length + ' pendente(s) — nova tentativa em 5 min');
  } finally {
    // A trava é liberada UMA vez, aqui. Agendar o reprocessamento depois evita
    // liberar uma trava que já pertence a outra rodada.
    despachoRodando = false;
    despachoNaFila = null;
    // Se o timer de retomada disparou enquanto esta rodada ainda lia o corpo de um
    // 429, ele voltou sem fazer nada (trava ativa). Reagenda aqui para a fila não
    // ficar esperando o ciclo de 5 min.
    // Reagenda imediato SÓ se uma retomada foi realmente perdida pela trava.
    // Sem essa condição, qualquer rodada com item pendente (ex: erro permanente
    // 400) reagendava a cada 1s — martelando o Bling, justo o oposto do freio.
    if (blingPausado()) {
      if (despachoFila.length) agendarRetomadaDespacho();
    } else if (retomadaPerdida && despachoFila.length) {
      retomadaPerdida = false;
      const t = setTimeout(processarFilaDespacho, 1000);
      if (t.unref) t.unref();
    } else {
      retomadaPerdida = false;   // o ciclo de 5 min cuida do resto
    }
  }
  if (reprocessar) setTimeout(processarFilaDespacho, 100);
}

app.post('/despachar', requireAuth, exigirRetiradas, (req, res) => {
  const { blingIds, reconciliacao } = req.body;
  if (!Array.isArray(blingIds) || blingIds.length === 0) return res.status(400).json({ error: 'blingIds obrigatório' });
  let ids = [...new Set(blingIds.filter(Boolean).map(String))]; // sem duplicatas/vazios
  const lote = loteValido(req.body.lote);   // de que lote é este envio (o fechamento do lote manda o dele; a reconciliação, o do bipe de hoje)
  // 14/12 (revisão do Codex de 14/12): o pedido cujo bipe foi RETIRADO em outro aparelho não vai pra fila — o lote foi
  // fechado sobre uma cópia velha. Volta em `recusados`: o aparelho devolve o pacote pra pendente e avisa.
  const bipes = req.body.bipes && typeof req.body.bipes === 'object' && !Array.isArray(req.body.bipes) ? req.body.bipes : {};
  let indiceD = null;
  const recusados = ids.filter(id => despachoDeBipeRetirado(id, bipes[id], indiceD || (indiceD = indiceDoRetirado()))).map(id => ({ id, motivo: 'retirado' }));
  if (recusados.length) {
    console.warn('↩ /despachar: ' + recusados.length + ' pedido(s) com o bipe retirado em outro aparelho não foram enfileirados (o lote fechou sobre uma cópia velha)');
    ids = ids.filter(id => !recusados.some(r => r.id === id));
    if (ids.length === 0) return res.json({ ok: true, total: 0, naFila: despachoFila.length, recusados });
  }
  // (15/12 — item E1: A195, A202) o que não entrou por faltar a coleta fechada aqui (pendente: a reconciliação volta depois) e o
  // que já tinha sido despachado nessa operação (o recibo) vão ditos na resposta
  // (16/12, PR #48 — Codex) e o que ficou de fora por ter a operação INVALIDADA (o pedido saiu de Verificado depois do despacho):
  // o aparelho larga o despacho guardado desse pedido — sem isso ele o protegia pra sempre de voltar pra uma coleta nova
  const pendentes = [], jaDespachados = [], invalidados = [], expirados = [], lotePorId = {}, bipePorId = {};
  const comRecusa = (o) => Object.assign(o, recusados.length ? { recusados } : {}, pendentes.length ? { pendentes } : {}, jaDespachados.length ? { ja_despachados: jaDespachados } : {}, invalidados.length ? { invalidados } : {}, expirados.length ? { expirados } : {});
  // (Codex #44) "já despachado" só sai com o recibo no DISCO: o da fila pode ter ficado só na memória (a gravação falhou depois do
  // PATCH) — grava agora; sem gravar, 500 (o aparelho cai no plano B, que também só confirma gravado)
  const responder = (o) => {
    if (jaDespachados.length && !saveDespachoFila()) return res.status(500).json({ ok: false, erro: 'não consegui gravar o recibo do despacho — tente de novo' });
    return res.json(comRecusa(o));
  };
  // A RECONCILIAÇÃO do app (pedido "coletado" que o Bling ainda mostra em Verificado) não ressuscita um despacho
  // que foi INVALIDADO (o pedido saiu de Verificado e voltou): só uma coleta NOVA vale — o envio sem a marca (o
  // fechamento de um lote), ou a reconciliação de OUTRO lote, que não o invalidado (reconciliacaoBarrada).
  // (28/12, A196) o bipe que já estava fechado aqui em OUTRO lote (dois aparelhos fecharam o mesmo): a operação é a DESSE lote — se já foi
  // despachada, não repete; se está na fila, não ganha um segundo lote. O aparelho recebe a resposta pelo lote dele, como sempre.
  const indiceF = lote && Object.keys(bipes).length ? indiceDosFechados() : null;
  const doPedido = id => (indiceF ? loteDaEntrega(indiceF, bipes[id], lote) : lote);
  if (reconciliacao === true) {
    // (15/12, A195) do pacote que o servidor conhece, só a coleta FECHADA aqui (coletaDoPedido) — e o lote é o do bipe fechado
    ids = ids.filter(id => {
      // (PR #49, Codex) o que o LOTE informado já decide vem antes de exigir a coleta fechada aqui: a operação desse lote já
      // concluída, invalidada ou velha demais pra saber — o aparelho larga o despacho guardado dela mesmo que a sincronização do
      // pacote/bipes não tenha chegado (sem isso só voltava `pendentes`, e a proteção ficava pra sempre)
      const loteD = doPedido(id);
      if (loteD && operacaoConcluida(id, loteD)) { jaDespachados.push(id); return false; }
      if (loteD && operacaoInvalidada(id, loteD)) { invalidados.push(id); return false; }
      if (loteD && loteSemRecibo(loteD)) { expirados.push(id); return false; }
      const c = coletaDoPedido(id, loteD, loteD === lote ? bipes[id] : undefined);   // (A196: no outro lote o bipe pode ser o da outra pessoa)
      if (c.conhecido && !c.lote) { pendentes.push({ id, motivo: c.falta }); return false; }
      if (c.lote) { lotePorId[id] = c.lote; bipePorId[id] = c.bipe; }
      if (operacaoConcluida(id, c.lote || loteD)) { jaDespachados.push(id); return false; }   // (A202) já despachada: não repete
      if (loteSemRecibo(c.lote || loteD)) { expirados.push(id); return false; }   // (PR #48) mais velho que os recibos: não dá pra saber
      return true;
    });
    if (pendentes.length) console.warn('⏳ Reconciliação: ' + pendentes.length + ' pedido(s) sem a coleta fechada no servidor — pendentes, não enfileirados');
    const livres = ids.filter(id => { if (reconciliacaoBarrada(id, lotePorId[id] || lote)) { invalidados.push(id); return false; } return true; });
    if (livres.length !== ids.length) console.warn('↩ Reconciliação: ' + (ids.length - livres.length) + ' pedido(s) com despacho invalidado não foram reenfileirados (esperam nova coleta)');
    ids = livres;
    if (ids.length === 0) return responder({ ok: true, total: 0, naFila: despachoFila.length });
  } else if (lote) {
    ids.forEach(id => { const l = doPedido(id); if (l !== lote) lotePorId[id] = l; });   // (A196)
    const loteD = id => lotePorId[id] || lote;
    // (15/12, A202) a operação deste lote que já foi despachada (o recibo): não repete
    ids = ids.filter(id => { if (operacaoConcluida(id, loteD(id))) { jaDespachados.push(id); return false; } if (loteSemRecibo(loteD(id))) { expirados.push(id); return false; } return true; });
    if (ids.length === 0) return responder({ ok: true, total: 0, naFila: despachoFila.length });
    // o MESMO envio de novo (o lote cuja operação já foi invalidada): não é coleta nova — não volta pra fila
    const livres = ids.filter(id => { if (operacaoInvalidada(id, loteD(id))) { invalidados.push(id); return false; } return true; });
    if (livres.length !== ids.length) console.warn('↩ /despachar: ' + (ids.length - livres.length) + ' pedido(s) do lote ' + lote + ' já tinham o despacho invalidado — não foram reenfileirados');
    ids = livres;
    if (ids.length === 0) return responder({ ok: true, total: 0, naFila: despachoFila.length });
  }
  // GRAVA ANTES de responder: se o processo cair agora, a fila continua no disco.
  const naFila = new Set(despachoFila.map(x => x.id));
  const antes = despachoFila.slice();
  // (o pedido que já estava na fila ganha o lote deste envio — objeto novo: se a gravação falhar, o `antes` volta inteiro)
  // (Codex #42) a entrada guarda a identidade do bipe de cada envio (`bipes`) — é por ela que a fila larga, sem PATCH, a operação
  // cujo bipe foi retirado depois de enfileirada. Um envio SEM a identidade (a tela antiga) deixa a entrada sem a lista: não se sabe.
  const bipeDe = id => (typeof bipes[id] === 'string' && idDeRetiradaValido(bipes[id]) ? bipes[id] : (bipePorId[id] || null));
  const loteDe = id => lotePorId[id] || lote;   // (15/12) a reconciliação: o lote do bipe fechado aqui
  despachoFila = despachoFila.map(x => {
    if (ids.indexOf(x.id) === -1) return x;
    const lote = loteDe(x.id);
    const b = bipeDe(x.id), ls = lote && (x.lotes || []).indexOf(lote) === -1 ? juntarLotes(x.lotes, [lote]) : x.lotes;
    const bs = Array.isArray(x.bipes) && b ? (x.bipes.indexOf(b) === -1 ? x.bipes.concat([b]) : x.bipes) : undefined;
    if (ls === x.lotes && (bs === x.bipes || (bs === undefined && x.bipes === undefined))) return x;
    const n = Object.assign({}, x, ls ? { lotes: ls } : {});
    if (bs) n.bipes = bs; else delete n.bipes;
    if (n.duvidosa && ls !== x.lotes) delete n.duvidosa;   // (15/12, A217) um lote novo é coleta nova: a duvidosa deixa de ser só ela
    return n;
  });
  ids.forEach(id => { if (!naFila.has(id)) { const b = bipeDe(id), l = loteDe(id); despachoFila.push(Object.assign({ id, tentativas: 0, ts: Date.now() }, l ? { lotes: [l] } : {}, b ? { bipes: [b] } : {})); } });
  // Se não conseguiu gravar, NÃO confirma: o cliente precisa saber pra cair no
  // fallback dele. Confirmar aqui faria o operador fechar o lote achando que está
  // garantido, e um restart levaria os despachos embora.
  if (!saveDespachoFila()) {
    despachoFila = antes; // desfaz, pra não ficar só na memória achando que persistiu
    return res.status(500).json({ ok: false, erro: 'não foi possível gravar a fila de despacho' });
  }
  res.json(comRecusa({ ok: true, total: ids.length, naFila: despachoFila.length }));
  processarFilaDespacho();
});

// Consulta o que ainda não foi despachado (e o que desistiu)
app.get('/admin/despacho-fila', (req, res) => {
  if (!adminOk(req)) return res.status(404).send('Not found');
  const naoResolvidas = despachoFalhas.filter(f => !f.resolvidoEm);
  res.json({
    pendentes: despachoFila.length,
    fila: despachoFila,
    desistencias_abertas: naoResolvidas.length,
    falhas: naoResolvidas.slice(-100),
    falhas_resolvidas: despachoFalhas.length - naoResolvidas.length,
    recibos: despachoRecibos.length,
    duvidosas: despachoFila.filter(x => x && x.duvidosa).length,
    geracao: despachoGeracao,
    alerta: despachoAlerta
  });
});

// Diagnóstico: busca pedido pelo NÚMERO e mostra o serviço de entrega de forma legível
app.get('/info/servico/:numero', async (req, res) => {
  if(!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  try {
    await sleep(300);
    const r = await blingFetch(BLING_BASE + '/pedidos/vendas?numero=' + req.params.numero + '&limite=5');
    const data = await r.json();
    const lista = data.data || [];
    if (lista.length === 0) return res.send('<pre>Pedido ' + req.params.numero + ' não encontrado (pode não estar VERIFICADO no Bling).</pre>');
    // Busca detalhe completo do primeiro
    await sleep(400);
    const r2 = await blingFetch(BLING_BASE + '/pedidos/vendas/' + lista[0].id);
    const d2 = await r2.json();
    const p = d2.data || d2;
    const t = p.transporte || {};
    const vol = (t.volumes && t.volumes[0]) || {};
    const out = {
      numero: p.numero,
      id: p.id,
      situacao_id: p.situacao && p.situacao.id,
      loja_id: p.loja && p.loja.id,
      '--- SERVIÇO DE ENTREGA ---': '---',
      etiqueta_servico: t.etiqueta && t.etiqueta.servico,
      volume_servico: vol.servico,
      transportadora_nome: (t.contato && t.contato.nome) || (t.transportadora),
      frete_por_conta: t.fretePorConta,
      tracking: vol.numeracao || vol.codigoRastreamento,
      '--- TRANSPORTE COMPLETO ---': '---',
      transporte: t,
    };
    res.send('<html><body style="font-family:monospace;background:#0c0e13;color:#2ECC8A;padding:20px"><h3>Pedido ' + p.numero + '</h3><pre style="white-space:pre-wrap;color:#EBE9E2">' + JSON.stringify(out, null, 2) + '</pre></body></html>');
  } catch(e) { res.send('<pre>Erro: ' + e.message + '</pre>'); }
});

app.get('/info/count24', async (req, res) => {
  if(!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  try {
    const r = await blingFetch(BLING_BASE + '/pedidos/vendas?idSituacao=24&limite=100&pagina=1');
    const d = await r.json();
    const all = d.data || [];
    const real24 = all.filter(o => o.situacao?.id === 24);
    res.json({
      http_status: r.status,
      total_retornados: all.length,
      realmente_id24: real24.length,
      outros_ids: [...new Set(all.map(o=>o.situacao?.id))],
      exemplos_id24: real24.slice(0,3).map(o=>({
        id: o.id, numero: o.numero, situacao: o.situacao, data: o.data, loja: o.loja?.id
      })),
    });
  } catch(e) { res.json({ erro: e.message }); }
});

app.get('/info/situacoes', async (req, res) => {
  if(!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  if (!accessToken) return res.json({ error: 'Token não configurado' });
  try {
    await sleep(300);
    const r = await blingFetch(BLING_BASE + '/situacoes?limite=100&pagina=1');
    const data = await r.json();
    const situacoes = (data.data || []).map(s => ({ id: s.id, nome: s.nome, modulo: s.modulo?.nome || '' }));
    res.json({ total: situacoes.length, situacoes });
  } catch(e) { res.json({ error: e.message }); }
});

app.get('/info/teste-filtro', async (req, res) => {
  if(!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  const results = {};
  const params = ['idSituacao=24','idsSituacoes=24','situacao=24','situacoes=24'];
  for(const p of params){
    try{
      await sleep(400);
      const r = await blingFetch(BLING_BASE + '/pedidos/vendas?' + p + '&limite=5&pagina=1');
      const d = await r.json();
      results[p] = { status: r.status, total: d.data?.length || 0, primeiro_id_sit: d.data?.[0]?.situacao?.id || 'N/A' };
    }catch(e){ results[p] = {erro: e.message}; }
  }
  res.json(results);
});

app.get('/info/teste-data', async (req, res) => {
  if(!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  const today = new Date().toISOString().split('T')[0];
  const d30 = new Date(); d30.setDate(d30.getDate()-30);
  const from = d30.toISOString().split('T')[0];
  const results = {};
  const tests = [
    `idSituacao=24&dataEmissaoInicial=${from}&dataEmissaoFinal=${today}`,
    `idSituacao=24&dataInicial=${from}&dataFinal=${today}`,
    `idSituacao=24`,
  ];
  for(const p of tests){
    try{
      await sleep(400);
      const r = await blingFetch(BLING_BASE + '/pedidos/vendas?' + p + '&limite=5&pagina=1');
      const d = await r.json();
      results[p.substring(0,50)] = { http: r.status, qtd: d.data?.length ?? 'N/A' };
    }catch(e){ results[p.substring(0,50)] = {erro: e.message}; }
  }
  res.json(results);
});

// 19/12/2026 (auditoria do Codex A224 — "a migração em massa muda pedidos sem validar a coleta"): A ROTINA FOI APOSENTADA.
// Era de julho/2026, da estreia do app: listava TODO pedido em Verificado e mandava cada um direto pra Despachado — sem ler a
// situação de agora, sem lote, sem bipe e fora da trava dos dois caminhos do despacho (a fila e o plano B). Um pedido cancelado
// durante a página, ou que ninguém coletou, saía como despachado. Bastava abrir a URL com a chave.
// Hoje o despacho sai SÓ pela coleta do app (AGENTS.md › "Só a coleta de agora despacha"). As duas rotas continuam existindo só
// pra dizer isso a quem as abrir — não leem nem mudam nada no Bling. (O A225, sobre como retomar a migração no meio, sai junto.)
const MIGRACAO_APOSENTADA = 'rotina aposentada: ela mudava todo pedido em Verificado pra Despachado sem conferir a coleta, o lote nem a situação de agora. O despacho sai só pela coleta do app (a fila e o plano B, que leem o pedido antes de mudar).';
app.get('/admin/migrar-verificados', (req, res) => {
  if(!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige a ADMIN_KEY
  res.status(410).json({ ok: false, aposentada: true, erro: MIGRACAO_APOSENTADA });
});

app.get('/admin/migrar-status', (req, res) => {
  if(!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige a ADMIN_KEY
  res.json({ rodando: false, aposentada: true, log: [MIGRACAO_APOSENTADA] });
});

// ═══ SYNC — packages e scans (sem fotos) compartilhados entre dispositivos ═══
// Persistidos em disco (/data) para sobreviver a restarts e crashes (OOM).
let sharedPackages = [];
let sharedScans    = [];

const PACKAGES_FILE = '/data/shared-packages.json';
const SCANS_FILE    = '/data/shared-scans.json';
const REMOVIDOS_FILE = '/data/pacotes-removidos.json';
// Janela de dados "quentes" trafegada nos ciclos de sincronização. O histórico
// inteiro continua no servidor e é servido sob demanda (?full=1).
const SYNC_JANELA_DIAS = 7;

// ── LÁPIDES DE PEDIDOS REMOVIDOS ─────────────────────────────────────────────
// { blingId: timestamp }. Como a AUSÊNCIA numa lista não apaga mais nada, é esta
// lista que autoriza a remoção — e ela também impede que um celular atrasado
// recadastre o fantasma no sync seguinte (ele voltaria a aparecer pra bipagem).
let pacotesRemovidos = {};
const REMOVIDO_TTL = 7 * 24 * 60 * 60 * 1000;
function loadRemovidos() {
  try { if (fs.existsSync(REMOVIDOS_FILE)) pacotesRemovidos = JSON.parse(fs.readFileSync(REMOVIDOS_FILE, 'utf8')) || {}; }
  catch (e) { console.warn('⚠ Erro ao ler removidos:', e.message); }
  const lim = Date.now() - REMOVIDO_TTL;
  Object.keys(pacotesRemovidos).forEach(k => { if (pacotesRemovidos[k] < lim) delete pacotesRemovidos[k]; });
}
// 28/11 — O QUE SAIU DA LISTA: quando o pedido é cancelado no Bling ele sai de Verificado,
// e o app o remove da expedição. Só que o PACOTE continua na bancada. Guardamos aqui os
// códigos dele (nada de cliente) pra, se alguém bipar, a tela dizer "CANCELADO" em vez de
// "código não encontrado". { blingId: { em, p: {códigos} } }, mesma validade da lápide.
const SAIDOS_FILE = '/data/pacotes-saidos.json';
let pacotesSaidos = {};
function codigosDoPacote(p) {
  const o = { blingId: p.blingId, numero: p.numero, mkt: p.mkt, etiqueta: p.etiqueta };
  if (typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date)) o.date = p.date;   // (15/12, A201) o ciclo do pacote — o /info/expedido lê os bipes dele
  ['numeracao', 'numLoja', 'nf', 'nfChave'].forEach(c => { if (p[c] != null && typeof p[c] !== 'object' && String(p[c]).length <= 80) o[c] = p[c]; });
  if (Array.isArray(p.codigosBip)) o.codigosBip = p.codigosBip.filter(c => c != null && typeof c !== 'object' && String(c).length <= 80).slice(0, 10);
  if (Array.isArray(p.volumes)) o.volumes = p.volumes.filter(c => c != null && typeof c !== 'object' && String(c).length <= 80).slice(0, 20);   // (16/12, A207) o rastreio de cada volume
  return o;
}
function loadSaidos() {
  try { if (fs.existsSync(SAIDOS_FILE)) pacotesSaidos = JSON.parse(fs.readFileSync(SAIDOS_FILE, 'utf8')) || {}; }
  catch (e) { console.warn('⚠ Erro ao ler os pacotes que saíram:', e.message); pacotesSaidos = {}; }
  if (!pacotesSaidos || typeof pacotesSaidos !== 'object' || Array.isArray(pacotesSaidos)) pacotesSaidos = {};
  podarSaidos();
}
function podarSaidos() {
  const lim = Date.now() - REMOVIDO_TTL;
  Object.keys(pacotesSaidos).forEach(k => { const x = pacotesSaidos[k]; if (!x || !x.p || !(x.em >= lim)) delete pacotesSaidos[k]; });
}
function saveSaidos() {
  podarSaidos();
  const tmp = SAIDOS_FILE + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(pacotesSaidos)); fs.renameSync(tmp, SAIDOS_FILE); }
  catch (e) { console.warn('⚠ Erro ao salvar os pacotes que saíram:', e.message); }
}
function saveRemovidos() {
  const tmp = REMOVIDOS_FILE + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(pacotesRemovidos)); fs.renameSync(tmp, REMOVIDOS_FILE); }
  catch (e) { console.warn('⚠ Erro ao salvar removidos:', e.message); }
}
loadRemovidos();
loadSaidos();

// ── RETIRADA DE BIPE QUE NÃO VOLTA (13/12 — revisão do Codex de 13/12, item 2.2) ─────────────
// O caso: o celular A tira do lote o pacote cancelado ("Tirei do carro") — o bipe sai do servidor
// e o /info/expedido passa a dizer bipado=false. Aí o celular B, que estava sem rede com a cópia
// antiga do bipe, sincroniza: o merge aceitava a cópia de volta (a remoção só valia no envio de
// quem removeu) e o pacote voltava a contar como bipado — e, no B, voltava pro lote ao reabrir.
// Agora a retirada que uma PESSOA fez (cancelar a bipagem; tirar o cancelado do lote) fica guardada
// aqui pela IDENTIDADE do bipe: a chave (etiqueta + dia + hora:minuto) MAIS o `ts` (ms) do bipe.
//   · a cópia velha desse mesmo bipe, de qualquer aparelho, não entra mais (nem depois de restart);
//   · bipar o pacote de novo é OUTRO bipe (outro ts): entra normalmente, até no mesmo minuto;
//   · o bipe que já tem lote (loteId) NO SERVIDOR nunca é barrado nem apagado por aqui: lote fechado é registro.
//     14/12 (revisão do Codex de 14/12, P1): mas a cópia velha do bipe retirado que CHEGA com lote — o aparelho B, sem
//     saber da retirada, fechou o lote com ela — não é registro do que aconteceu: é o lote fechado sobre uma versão velha.
//     Ela é barrada como qualquer cópia velha (ver "O LOTE FECHADO COM A CÓPIA VELHA", abaixo).
// As limpezas AUTOMÁTICAS (coleta parada 25 min, trocar ou fechar o card) NÃO entram aqui: continuam
// valendo só no envio de quem limpou, como sempre. Um aparelho atrasado que expira a coleta não
// pode apagar de vez o que outro aparelho está bipando agora.
// O parecer também pede pra não perder o histórico nem a autoria: a retirada guarda QUANDO, QUEM retirou (o
// usuário do aparelho que mandou) e o que o bipe ERA (pedido, marketplace, quem bipou, a foto que já estava
// no Supabase) — sem o nome do cliente. Só sai no /admin/backup; pro aparelho vai só a identidade.
// { '<chave>|<ts>': { em: quando (ms), por: quem retirou, bipe: { … } | null } }, pelo mesmo prazo dos bipes
// (45 dias — limparScansAntigos).
const SCANS_RETIRADOS_FILE = '/data/scans-retirados.json';
const SCAN_RETIRADO_TTL = 45 * 24 * 60 * 60 * 1000;
const SCANS_RETIRADOS_MAX = 5000;   // teto de segurança (cada um ~300 bytes)
let scansRetirados = {};
// Identidade de UM bipe (mesmo formato no cliente: 03-storage-helpers-som.js)
function scanIdOf(s) { return scanKeyOf(s) + '|' + (Number(s && s.ts) || 0); }
function idDeRetiradaValido(id) { return typeof id === 'string' && id.length <= 300 && /^S_.+\|\d{1,16}$/.test(id); }
// quando a retirada foi guardada (ms) — 0 pro que não é um registro de retirada (sai na poda)
function quandoRetirou(v) { return (v && typeof v === 'object' && Number(v.em)) || 0; }
// O que fica do bipe retirado: o bastante pra saber depois o que era e de quem — sem o nome do cliente, e a foto
// só se já for o endereço dela no Supabase (a que ainda está em base64 não cabe aqui).
function resumoDoBipe(s) {
  const txt = (v, n) => (v == null ? null : String(v).slice(0, n));
  const ehUrl = v => typeof v === 'string' && v.length <= 500 && /^https?:\/\//.test(v);
  const foto = ehUrl(s.photoUrl) ? s.photoUrl : (ehUrl(s.photo) ? s.photo : null);   // o app grava a URL em photoUrl
  return { etiqueta: txt(s.etiqueta, 120), numero: txt(s.numero, 40), mkt: txt(s.mkt, 20), user: txt(s.user, 60), date: txt(s.date, 10), time: txt(s.time, 8), photo: foto };
}
function podarScansRetirados() {
  const lim = Date.now() - SCAN_RETIRADO_TTL;
  Object.keys(scansRetirados).forEach(k => { if (!(quandoRetirou(scansRetirados[k]) >= lim)) delete scansRetirados[k]; });
  const ks = Object.keys(scansRetirados);
  if (ks.length > SCANS_RETIRADOS_MAX) {
    ks.sort((a, b) => quandoRetirou(scansRetirados[a]) - quandoRetirou(scansRetirados[b])).slice(0, ks.length - SCANS_RETIRADOS_MAX).forEach(k => { delete scansRetirados[k]; });
  }
}
// 19/12 (auditoria do Codex A216 — "um erro ao ler as retiradas desativa a proteção contra cópia antiga"): se o arquivo EXISTE
// mas a leitura falhava ao subir, a tabela virava VAZIA em silêncio — o aparelho antigo reenviava o bipe retirado (nada o
// barrava), e a próxima retirada gravava uma tabela NOVA por cima do arquivo que ainda dava pra recuperar. Agora:
//   · arquivo que não existe = primeira execução: tabela vazia, tudo normal;
//   · arquivo que existe e não dá pra ler (erro de leitura, conteúdo que não é a tabela) = INDISPONÍVEL (`retiradasFalha`):
//     NADA é gravado por cima dele, e o que depende das retiradas ESPERA (o download e os envios dos aparelhos, o "esse bipe
//     foi retirado?" antes de fechar o lote e o despacho — `exigirRetiradas`, e a fila do despacho): respondem 503 e os
//     aparelhos guardam e mandam de novo, como em qualquer queda do servidor. Nenhum bipe entra sem a conferência;
//   · a leitura é tentada de novo a cada pedido que depende dela (no máximo uma vez por segundo) e pela fila do despacho:
//     voltou a ler, volta tudo sozinho — e os bipes abertos que têm retirada guardada saem da memória (a limpeza de quando
//     o servidor sobe, que não tinha como rodar sem a tabela).
// O /health diz (`retiradas_indisponiveis`), e o log repete o motivo.
let retiradasFalha = null;   // null = lidas (ou primeira execução) · { desde, ultima, motivo } = o arquivo existe e não deu pra ler
function loadScansRetirados() {
  let lido = null, motivo = null;
  try {
    let existe = true;
    try { fs.statSync(SCANS_RETIRADOS_FILE); } catch (e) { if (e && e.code === 'ENOENT') existe = false; else throw e; }
    if (!existe) lido = {};   // primeira execução (ou disco novo): não há o que proteger ainda
    else {
      const o = JSON.parse(fs.readFileSync(SCANS_RETIRADOS_FILE, 'utf8'));
      if (o && typeof o === 'object' && !Array.isArray(o)) lido = o; else motivo = 'o conteúdo não é a tabela de retiradas';
    }
  } catch (e) { motivo = String((e && e.message) || e).slice(0, 200); }
  if (lido) {
    const voltou = !!retiradasFalha;
    scansRetirados = lido; retiradasFalha = null;
    podarScansRetirados();
    if (voltou) { console.log('♻ As retiradas de bipe voltaram a ser lidas (' + Object.keys(scansRetirados).length + ') — a sincronização e o despacho seguem'); tirarBipesRetiradosDaMemoria(); }
    return true;
  }
  if (!retiradasFalha) {
    retiradasFalha = { desde: Date.now(), ultima: Date.now(), motivo };
    console.error('❌ As retiradas de bipe EXISTEM no disco e não puderam ser lidas (' + motivo + ') — o arquivo fica como está (nada é gravado por cima) e a sincronização e o despacho ESPERAM até ele ser lido de novo');
  } else { retiradasFalha.ultima = Date.now(); retiradasFalha.motivo = motivo; }
  return false;
}
// as retiradas estão lidas? (se não estavam, tenta ler de novo — no máximo uma vez por segundo)
function retiradasDisponiveis() {
  if (!retiradasFalha) return true;
  if (Date.now() - retiradasFalha.ultima >= 1000) loadScansRetirados();
  return !retiradasFalha;
}
// (A216) o que DEPENDE das retiradas espera por elas: 503, sem ler, sem gravar, sem decidir — o aparelho manda de novo
function exigirRetiradas(req, res, next) {
  if (retiradasDisponiveis()) return next();
  res.status(503).json({ ok: false, error: 'o servidor não conseguiu ler as retiradas de bipe guardadas — a sincronização e o despacho esperam até voltar (o aparelho tenta de novo sozinho)', retiradas_indisponiveis: true, pendente: true });
}
function saveScansRetirados() {
  if (retiradasFalha) return false;   // (A216) a tabela não foi lida: gravar agora apagaria as retiradas que estão no arquivo
  podarScansRetirados();
  const tmp = SCANS_RETIRADOS_FILE + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(scansRetirados)); fs.renameSync(tmp, SCANS_RETIRADOS_FILE); return true; }
  catch (e) { console.warn('⚠ Erro ao salvar as retiradas de bipe:', e.message); return false; }
}
// As retiradas que vão pro aparelho: as da janela quente (o aparelho só carrega e devolve bipes
// recentes); com ?full=1, todas.
function idsRetirados(todas) {
  const lim = Date.now() - SYNC_JANELA_DIAS * 86400000;
  return Object.keys(scansRetirados).filter(k => todas || quandoRetirou(scansRetirados[k]) >= lim);
}
loadScansRetirados();

// (Codex #42, 4ª revisão — "preserve a confirmação de lote fechado após a rebipagem") OS BIPES FECHADOS QUE O DEDUP TIROU DA LISTA.
// O bipe que fechou num lote AQUI é registro: a retirada atrasada dele não o desfaz (bipeRetiradoSemLote olhava se o servidor
// ainda o tem fechado). Mas o pacote bipado e fechado DE NOVO no mesmo dia tira o primeiro da lista (o dedup por etiqueta+dia
// fica com o fechado mais novo) — e o primeiro, mandado de novo pelo aparelho que o fechou, passava a ser "retirado": recusado
// no lote, e o aparelho apagava o registro e descontava uma entrega válida. Aqui fica a identidade de cada bipe FECHADO que o
// dedup tirou (raro: só a re-bipagem fechada no mesmo dia), com o lote e quando, pelo mesmo prazo das retiradas.
const FECHADOS_FORA_FILE = '/data/scans-fechados-fora.json';
let fechadosFora = {};
function podarFechadosFora() {
  const lim = Date.now() - SCAN_RETIRADO_TTL;
  Object.keys(fechadosFora).forEach(k => { if (!(quandoRetirou(fechadosFora[k]) >= lim)) delete fechadosFora[k]; });
  const ks = Object.keys(fechadosFora);
  if (ks.length > SCANS_RETIRADOS_MAX) ks.sort((a, b) => quandoRetirou(fechadosFora[a]) - quandoRetirou(fechadosFora[b])).slice(0, ks.length - SCANS_RETIRADOS_MAX).forEach(k => { delete fechadosFora[k]; });
}
function loadFechadosFora() {
  try { if (fs.existsSync(FECHADOS_FORA_FILE)) fechadosFora = JSON.parse(fs.readFileSync(FECHADOS_FORA_FILE, 'utf8')) || {}; }
  catch (e) { console.warn('⚠ Erro ao ler os bipes fechados que saíram da lista:', e.message); fechadosFora = {}; }
  if (!fechadosFora || typeof fechadosFora !== 'object' || Array.isArray(fechadosFora)) fechadosFora = {};
  podarFechadosFora();
}
function saveFechadosFora() {
  podarFechadosFora();
  const tmp = FECHADOS_FORA_FILE + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(fechadosFora)); fs.renameSync(tmp, FECHADOS_FORA_FILE); return true; }
  catch (e) { console.warn('⚠ Erro ao salvar os bipes fechados que saíram da lista:', e.message); return false; }
}
loadFechadosFora();

// ── O LOTE FECHADO COM A CÓPIA VELHA (14/12 — revisão do Codex de 14/12, P1 "Um aparelho fecha o lote depois de outro ter
// retirado o pacote") ─────────────────────────────────────────────────────────────────────────────────────────────────────
// O caso dele: o pedido 9801 no lote; o aparelho A tira o pacote (a retirada fica guardada aqui); o B, com a cópia velha
// (o download do /sync/data falhou), fecha o lote. A tela do B contava a entrega, o bipe voltava COM lote (a cópia com loteId
// passava pela regra "lote fechado é registro"), o pedido ia pra fila e o Bling recebia o PATCH pra Despachado — e o
// Mover mostrava "expedido". Agora o servidor confere a IDENTIDADE do bipe antes de fechar e antes de enfileirar:
//   · /lote/validar — o aparelho pergunta, antes de fechar, quais bipes do lote dele já foram retirados (e não fecha);
//   · /sync/scans — a cópia com lote de um bipe retirado não entra (a menos que o servidor já tenha ESSE bipe fechado);
//   · /despachar e o plano B (o PATCH pelo proxy) — o pedido cujo bipe foi retirado não vai pra fila nem pro Bling: volta
//     em `recusados`, e o aparelho devolve o pacote pra pendente e avisa (pra mandar, é bipar de novo: outro bipe);
//   · /sync/packages — o "coletado" do pacote que só tem bipe retirado (nenhum bipe vivo no dia dele) não pega.
// A tela antiga (que não manda a identidade do bipe no despacho) é conferida pelo pacote: o dia dele tem retirada e nenhum
// bipe vivo. → o bipe `id` foi retirado e o servidor não o tem fechado num lote?
function bipeRetiradoSemLote(id) {
  if (!idDeRetiradaValido(id) || !scansRetirados[id] || fechadosFora[id]) return false;   // (fechado aqui e tirado pelo dedup: registro)
  return !sharedScans.some(s => s && s.tipo !== 'lote' && s.loteId && scanIdOf(s) === id);
}
// a etiqueta e o dia de uma identidade de bipe 'S_<etiqueta>_<AAAA-MM-DD>_<HH:MM>|<ts>' (a etiqueta pode ter "_")
function etiquetaDiaDoId(id) {
  const k = String(id).slice(2, String(id).lastIndexOf('|')), p = k.split('_');
  return p.length >= 3 ? { etiqueta: p.slice(0, -2).join('_'), date: p[p.length - 2] } : null;
}
// o pacote (etiqueta e dia) ficou só com bipe RETIRADO: há retirada de bipe dele no dia (que o servidor não tem fechada num
// lote), e nenhum bipe dele aqui. (Os bipes daqui são todos vivos: o retirado sem lote sai na hora da retirada e ao subir.)
// MEDIDO (14/12): perguntar pacote a pacote varrendo as retiradas e os bipes custava 1,3 s por /sync/packages com 1.500
// coletados, 3.000 retiradas e 20.000 bipes (antes: 8 ms) — e cada aparelho sincroniza a cada 30 s. Por isso o ÍNDICE: as
// retiradas e os bipes por "etiqueta|dia", montado uma vez por pedido HTTP (indiceDoRetirado), e cada pacote é uma consulta.
function indiceDoRetirado() {
  const comLote = new Set(), comBipe = new Set(), retirado = new Set();
  sharedScans.forEach(s => { if (s && s.tipo !== 'lote') { comBipe.add(s.etiqueta + '|' + s.date); if (s.loteId) comLote.add(scanIdOf(s)); } });
  Object.keys(scansRetirados).forEach(rid => { if (comLote.has(rid)) return; const x = etiquetaDiaDoId(rid); if (x) retirado.add(x.etiqueta + '|' + x.date); });
  return (etiqueta, dia) => { if (!etiqueta || !dia) return false; const k = String(etiqueta) + '|' + String(dia); return retirado.has(k) && !comBipe.has(k); };
}
function pacoteSoComBipeRetirado(etiqueta, dia, indice) { return (indice || indiceDoRetirado())(etiqueta, dia); }
// o pedido `id` (do Bling) pode ir pra Despachado? Não, se o bipe dele que o aparelho diz (`bipe`) foi retirado — ou, sem
// a identidade (a tela antiga), se o pacote dele ficou só com bipe retirado
// (Codex #42) a entrada da fila cujos bipes — os que o aparelho disse ao enfileirar — foram TODOS retirados: o lote fechou sobre
// a cópia velha. (Codex #42, 6ª revisão — "confira também as retiradas nas entradas antigas da fila") a entrada SEM a identidade
// dos bipes (a da tela antiga, ou gravada antes deste deploy) é conferida pelo pacote, como o /despachar e o plano B: o dia dele
// só tem bipe retirado — antes ela passava sempre, e a retirada confirmada depois de enfileirar não segurava o PATCH.
function entradaDeBipeRetirado(x) {
  if (!x) return false;
  if (Array.isArray(x.bipes) && x.bipes.length) return x.bipes.every(b => bipeRetiradoSemLote(b));
  return despachoDeBipeRetirado(x.id, undefined);
}
// (Codex #42) O "coletado" que o /sync/packages descartou porque o pacote só tinha bipe retirado fica GUARDADO (em memória,
// 10 min): o /sync/packages e o /sync/scans de um mesmo envio chegam em ordem qualquer — se o bipe NOVO chega depois, o
// pacote ainda ficaria pendente. Quando o /sync/scans aceita um bipe não retirado do pacote, o "coletado" guardado é reaplicado.
// (Codex #42, 2ª revisão — "uma bipagem em andamento passa a informar uma expedição que não aconteceu") Mas só pelo bipe FECHADO
// no lote do MESMO fechamento que mandou aquele "coletado": o lote 'lote_<mkt>_<ms>' nasce no mesmo toque que põe o coletado no
// pacote (finalizeColeta, public/09 — o `colTs` e o ms do lote diferem de milissegundos). O bipe novo ainda aberto (bipado de
// novo, sem fechar) não reaplica — senão o pacote virava "coletado" sem fechamento nenhum —, nem o fechado num lote de outra hora.
// (15/12, Codex #44) DURÁVEL: o "coletado" que espera o bipe fechado vai pro disco ANTES de o /sync/packages responder, e volta no
// boot — o /sync/packages e o /sync/scans do mesmo fechamento saem juntos do aparelho, e um restart entre os dois perdia a coleta
// (o pacote ficava pendente, sem a hora, e a reconciliação barrada). O prazo é de 24 h: o que espera só pega com o bipe fechado do
// mesmo fechamento, então o velho não faz mal — e o aparelho que ficou sem rede ainda chega.
const COLETA_ADIADA_FILE = '/data/coletas-adiadas.json';
const coletaAdiada = new Map();
const COLETA_ADIADA_TTL = 24 * 60 * 60 * 1000;
function saveColetaAdiada() {
  const tmp = COLETA_ADIADA_FILE + '.tmp', o = {};
  coletaAdiada.forEach((x, k) => { o[k] = x; });
  try { fs.writeFileSync(tmp, JSON.stringify(o)); fs.renameSync(tmp, COLETA_ADIADA_FILE); return true; }
  catch (e) { console.warn('⚠ Erro ao salvar as coletas que esperam o bipe:', e.message); return false; }
}
(function loadColetaAdiada() {
  try {
    if (!fs.existsSync(COLETA_ADIADA_FILE)) return;
    const o = JSON.parse(fs.readFileSync(COLETA_ADIADA_FILE, 'utf8')) || {};
    Object.keys(o).forEach(k => { const x = o[k]; if (x && x.p && Number(x.em) > Date.now() - COLETA_ADIADA_TTL) coletaAdiada.set(k, x); });
  } catch (e) { console.warn('⚠ Erro ao ler as coletas que esperam o bipe:', e.message); }
})();
function doFechamentoDaColeta(loteId, colTs) {
  const l = String(loteId || ''), ms = Number(l.slice(l.lastIndexOf('_') + 1)), t = Number(colTs);
  return ms > 0 && Math.abs(ms - t) <= 60000;   // (o bipe sem lote: '' vira 0 — não é; sem a hora do coletado: NaN — não é)
}
function reaplicarColetaAdiada() {
  if (!coletaAdiada.size) return;
  let mudou = false, ind = null;   /* (o índice das retiradas, uma vez — ver indiceDoRetirado) */
  let saiu = false;
  const aplicadas = [];
  coletaAdiada.forEach((x, k) => {
    if (Date.now() - x.em > COLETA_ADIADA_TTL) { coletaAdiada.delete(k); saiu = true; return; }
    const i = sharedPackages.findIndex(q => q && q.blingId != null && String(q.blingId) === k);
    if (i < 0) return;
    const q = sharedPackages[i];
    const et = q.etiqueta || x.p.etiqueta, dia = q.date || x.p.date;
    if (!et || !dia || pacoteSoComBipeRetirado(et, dia, ind || (ind = indiceDoRetirado()))) return;
    if (!sharedScans.some(s => s && s.tipo !== 'lote' && s.etiqueta === et && s.date === dia && doFechamentoDaColeta(s.loteId, x.p.colTs))) return;
    sharedPackages[i] = mesclarPacote(q, x.p, false);
    aplicadas.push(k); mudou = true;
  });
  // (Codex #44) a coleta guardada só sai do disco DEPOIS de o pacote coletado gravar: se ele não gravar, ela fica (a próxima
  // reaplicação tenta de novo — e o restart a traz de volta)
  if (mudou && savePackagesToDisk()) { aplicadas.forEach(k => coletaAdiada.delete(k)); saiu = true; }
  if (saiu) saveColetaAdiada();
}
// ── A COLETA FECHADA QUE O SERVIDOR TEM DO PEDIDO (15/12 — item E1 da conferência do Codex: A195) ─────────────────────────
// O caso: o bipe A é retirado, o pacote é bipado de novo (B) e fica ABERTO; o aparelho atrasado fecha o lote com a cópia velha
// de A — o bipe com lote é recusado, mas o "coletado" do mesmo fechamento pegava (o pacote tinha um bipe vivo, o B), e outro
// aparelho, vendo "coletado" em Verificado, mandava a reconciliação sem lote: o PATCH saía sem coleta fechada nenhuma.
// Agora o "coletado" e a reconciliação são da MESMA operação: o "coletado" só pega com o bipe do pacote FECHADO no lote do mesmo
// fechamento aqui (senão fica guardado em coletaAdiada, como o do bipe retirado, até o bipe fechado chegar); e a reconciliação do
// pacote que o servidor conhece só passa com ele coletado e esse bipe fechado aqui — o lote dela é o desse bipe (o aparelho que não
// sabe o lote, ou diz outro, não decide). O pacote que o servidor nunca viu segue como antes.
// → { conhecido: false } | { conhecido: true, lote, bipe } | { conhecido: true, falta }
// o bipe do pacote FECHADO num lote aqui, no dia dele: o do MESMO fechamento do "coletado" (o lote nasce no mesmo toque que põe o
// coletado no pacote — ver doFechamentoDaColeta) se houver; senão o fechado mais novo do dia. Com `lote`/`bipe`, só o que for esse.
function bipeFechadoDoFechamento(p, lote, bipe) {
  let achou = null, doMesmo = false;
  sharedScans.forEach(s => {
    if (!s || s.tipo === 'lote' || !s.loteId || s.etiqueta !== p.etiqueta || s.date !== p.date) return;
    if (lote && s.loteId !== lote) return;
    if (typeof bipe === 'string' && idDeRetiradaValido(bipe) && scanIdOf(s) !== bipe) return;
    const mesmo = doFechamentoDaColeta(s.loteId, p.colTs);
    if (!achou || (mesmo && !doMesmo) || (mesmo === doMesmo && (Number(s.ts) || 0) > (Number(achou.ts) || 0))) { achou = s; doMesmo = mesmo; }
  });
  return achou;
}
function coletaDoPedido(id, lote, bipe) {
  const p = sharedPackages.find(x => x && x.blingId != null && String(x.blingId) === String(id));
  if (!p) return { conhecido: false };
  if (p.status !== 'coletado') return { conhecido: true, falta: 'o pacote não está coletado no servidor' };
  const s = bipeFechadoDoFechamento(p, lote, bipe);
  if (!s) return { conhecido: true, falta: 'o bipe fechado no lote dessa coleta não está no servidor' };
  return { conhecido: true, lote: String(s.loteId), bipe: scanIdOf(s) };
}
function despachoDeBipeRetirado(id, bipe, indice) {
  if (typeof bipe === 'string' && idDeRetiradaValido(bipe)) return bipeRetiradoSemLote(bipe);
  const p = sharedPackages.find(x => x && x.blingId != null && String(x.blingId) === String(id));
  return !!(p && pacoteSoComBipeRetirado(p.etiqueta, p.date, indice));
}

function loadSharedFromDisk() {
  sharedPackages = lerComBackup(PACKAGES_FILE, 'packages');
  sharedScans    = lerComBackup(SCANS_FILE, 'scans');
  tirarBipesRetiradosDaMemoria();
  console.log('💾 Disco: ' + sharedPackages.length + ' pacote(s), ' + sharedScans.length + ' scan(s)');
}
// 13/12: a retirada guardada vale mesmo se o scans.json não chegou a ser regravado (a gravação falhou
// depois de a lápide ir pro disco): o bipe retirado recuperado do disco sai da memória. Só em memória;
// o que tem loteId (lote fechado é registro) nunca sai.
// (19/12, A216) roda ao subir e de novo quando as retiradas, que não tinham sido lidas, voltam (loadScansRetirados)
function tirarBipesRetiradosDaMemoria() {
  if (!Array.isArray(sharedScans) || !Object.keys(scansRetirados).length) return;
  const antesR = sharedScans.length;
  sharedScans = sharedScans.filter(s => !(s && s.tipo !== 'lote' && !s.loteId && scansRetirados[scanIdOf(s)]));
  if (sharedScans.length !== antesR) console.log('↩ ' + (antesR - sharedScans.length) + ' bipe(s) retirado(s) recuperados do disco foram descartados da memória');
}

// Grava em arquivo temporário, guarda a versão anterior em .bak e só então
// renomeia. Antes era escrita direta: uma queda no meio (deploy, restart, disco
// cheio) deixava o JSON cortado e, no boot seguinte, o app subia com a lista
// VAZIA — e o primeiro sync consolidava esse vazio. Mesma técnica já usada na
// fila de despacho.
function gravarSeguro(arquivo, dados, rotulo) {
  const tmp = arquivo + '.tmp';
  const bak = arquivo + '.bak';
  try {
    fs.writeFileSync(tmp, JSON.stringify(dados));
    // O antigo vira backup por RENOMEAÇÃO, não por cópia: copiar podia falhar no
    // meio (disco cheio, I/O) e deixar o .bak truncado — aí o principal seria
    // promovido assim mesmo e ficaríamos sem socorro nenhum. Renomear é atômico.
    try { if (fs.existsSync(arquivo)) fs.renameSync(arquivo, bak); } catch (e) {
      console.warn('⚠ Não consegui preservar o backup de ' + rotulo + ': ' + e.message);
    }
    fs.renameSync(tmp, arquivo);
    return true;
  } catch (e) {
    console.error('❌ Erro ao salvar ' + rotulo + ':', e.message);
    // Se caiu entre renomear o antigo e promover o novo, o principal não existe:
    // devolve o backup para o lugar em vez de deixar o arquivo sumido.
    try { if (!fs.existsSync(arquivo) && fs.existsSync(bak)) fs.renameSync(bak, arquivo); } catch (e2) {}
    return false;
  }
}
// Grava SÓ o conjunto que mudou. Antes toda sincronização reserializava os dois
// arrays inteiros (e writeFileSync trava o processo enquanto escreve), então um
// POST de pacotes também regravava os 10 mil bipes, e vice-versa.
function savePackagesToDisk() { return gravarSeguro(PACKAGES_FILE, sharedPackages, 'packages'); }
function saveScansToDisk()    { return gravarSeguro(SCANS_FILE, sharedScans, 'scans'); }   // (A203) devolve se gravou: o recibo das remoções depende disso
function saveSharedToDisk() { savePackagesToDisk(); saveScansToDisk(); }
// Lê o arquivo e, se estiver corrompido, cai no .bak antes de desistir.
function lerComBackup(arquivo, rotulo) {
  try {
    if (fs.existsSync(arquivo)) return JSON.parse(fs.readFileSync(arquivo, 'utf8')) || [];
    // Principal SUMIU (queda entre renomear o antigo e promover o novo): o .bak
    // tem o estado anterior. Antes isso devolvia lista vazia.
    if (fs.existsSync(arquivo + '.bak')) {
      const b = JSON.parse(fs.readFileSync(arquivo + '.bak', 'utf8')) || [];
      console.warn('♻ ' + rotulo + ' ausente — recuperado do backup: ' + b.length + ' registro(s)');
      try { fs.writeFileSync(arquivo, JSON.stringify(b)); } catch (e0) {}
      return b;
    }
    return [];
  } catch (e) {
    console.error('❌ ' + rotulo + ' ilegível (' + e.message + ') — tentando o backup');
    try {
      const b = JSON.parse(fs.readFileSync(arquivo + '.bak', 'utf8')) || [];
      console.warn('♻ ' + rotulo + ' recuperado do backup: ' + b.length + ' registro(s)');
      // Regrava o principal AGORA, direto, pra não copiar o corrompido por cima
      // do backup bom na próxima gravação normal.
      try { fs.writeFileSync(arquivo, JSON.stringify(b)); } catch (e3) {}
      return b;
    } catch (e2) {
      console.error('❌ Backup de ' + rotulo + ' também ilegível — começando vazio');
      return [];
    }
  }
}

// Remove scans com mais de 45 dias para não estourar memória/disco (evita OOM)
function limparScansAntigos() {
  const LIMITE_DIAS = 45;
  const hoje = new Date();
  const antes = sharedScans.length;
  sharedScans = sharedScans.filter(function(s){
    if(!s || !s.date) return true; // mantém se não tiver data
    const d = new Date(s.date);
    if(isNaN(d.getTime())) return true;
    const diasAtras = (hoje - d) / (1000*60*60*24);
    return diasAtras <= LIMITE_DIAS;
  });
  if(sharedScans.length < antes){
    console.log('🧹 Removidos '+(antes-sharedScans.length)+' scans com mais de '+LIMITE_DIAS+' dias');
    saveScansToDisk();
  }
}

// ═══ FOTOS — Supabase Storage (permanente, acessível de qualquer dispositivo) ═══
// Configurar no Render: SUPABASE_URL e SUPABASE_KEY
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://wexikjzztxpfdbzjfnxl.supabase.co';
// 01/12/2026 - sem chave no codigo: a chave publica (anon) do Supabase ficava aqui como padrao, e o repositorio e
// publico. Com ela, qualquer pessoa subia e listava arquivos do bucket 'expedicao' (o dono fechou as regras do Storage
// no mesmo dia). O servidor usa a SUPABASE_KEY do Render (chave de servico, conferida pelo dono). Sem a env, as fotos
// ficam na memoria e o boot avisa '⚠ Supabase não configurado' — como manda o AGENTS.md: padrao no codigo so se desligar.
const SUPABASE_KEY = process.env.SUPABASE_KEY || '';
const SUPABASE_BUCKET = 'expedicao';

// Testa conexão com Supabase no startup
async function testSupabase() {
  if (!SUPABASE_URL || !SUPABASE_KEY) { console.log('⚠ Supabase não configurado'); return; }
  try {
    const r = await fetch(`${SUPABASE_URL}/storage/v1/bucket/${SUPABASE_BUCKET}`, {
      headers: { 'Authorization': `Bearer ${SUPABASE_KEY}` }
    });
    const d = await r.json();
    if (r.ok) console.log('✅ Supabase bucket OK:', d.name, 'public:', d.public);
    else console.error('❌ Supabase bucket erro:', JSON.stringify(d));
  } catch(e) { console.error('❌ Supabase conexão falhou:', e.message); }
}
setTimeout(testSupabase, 3000);

// 16/12/2026 (auditoria do Codex A221: "Fotos obrigatórias não sobrevivem ao recarregamento antes do envio"): antes, sem o
// Supabase (ou com ele falhando) a foto ficava só na MEMÓRIA e a resposta dizia "salvo" — um restart a perdia. Agora o servidor
// só confirma com a foto num lugar DURÁVEL: o Supabase, ou o disco (/data/fotos-pendentes) — e o que ficou no disco é reenviado
// ao Supabase em segundo plano (reenviarFotosDoDisco) e só sai do disco quando ele aceitou.
// 21/12/2026 (auditoria do Codex A223 — "uma queda prolongada do Supabase aumenta a memória do servidor sem limite de fotos"): a
// memória de fotos (photoStore) saiu de vez — ninguém mais grava nela desde o A221, e a leitura ainda a preferia. Com o Supabase fora
// a foto fica SÓ no disco (a única cópia: nunca é descartada); quando ele volta, o primeiro envio que dá certo puxa o reenvio do que
// ficou, em rodadas seguidas até esvaziar (antes: 50 a cada 10 min); e a fila aparece no /health (`fotos_pendentes`: quantas e
// desde quando) — a indisponibilidade aparece na operação.
const FOTOS_DIR = '/data/fotos-pendentes';
// a chave vira nome de arquivo e caminho no Supabase: só letras, números e _ . - (A222: a chave agora leva a identidade do bipe)
const chaveFotoValida = (k) => typeof k === 'string' && /^[A-Za-z0-9_.-]{1,200}$/.test(k) && k.indexOf('..') === -1 && !/\.tmp$/.test(k);
function fotoNoDisco(fileName) {
  try { const f = FOTOS_DIR + '/' + fileName; if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8'); } catch (e) { /* sem a foto */ }
  return null;
}
function guardarFotoNoDisco(fileName, base64Data) {
  try {
    if (!fs.existsSync(FOTOS_DIR)) fs.mkdirSync(FOTOS_DIR, { recursive: true });
    const tmp = FOTOS_DIR + '/' + fileName + '.tmp';
    fs.writeFileSync(tmp, base64Data);
    fs.renameSync(tmp, FOTOS_DIR + '/' + fileName);
    return true;
  } catch (e) { console.error('❌ Foto não gravou no disco:', fileName, e.message); return false; }
}
// → true só com a foto fora do disco (ou que já não estava); false se o disco recusou a exclusão: o arquivo fica pro próximo reenvio
function tirarFotoDoDisco(fileName) { try { const f = FOTOS_DIR + '/' + fileName; if (fs.existsSync(f)) fs.unlinkSync(f); return true; } catch (e) { return false; } }
// → { ok, url } só com a foto num lugar durável (Supabase ou disco); { ok:false } quando nem o disco gravou
async function supabaseUpload(fileName, base64Data) {
  if (!chaveFotoValida(fileName) || typeof base64Data !== 'string' || !base64Data) return { ok: false };
  const noSupabase = await enviarAoSupabase(fileName, base64Data);
  if (noSupabase) { tirarFotoDoDisco(fileName); if (temFotoNoDisco()) setImmediate(reenviarFotosDoDisco); return { ok: true, url: noSupabase, duravel: true }; }   // (A223) o Supabase voltou: puxa o que ficou
  if (!guardarFotoNoDisco(fileName, base64Data)) return { ok: false };
  return { ok: true, url: null, duravel: true, noDisco: true };
}
// → a url pública, ou null (sem Supabase configurado, ou ele falhou)
async function enviarAoSupabase(fileName, base64Data) {
  if (!SUPABASE_URL || !SUPABASE_KEY) return null;
  try {
    // Remove prefixo base64 se houver
    const base64 = base64Data.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64, 'base64');
    const contentType = base64Data.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
    // (PR #50, Codex) com prazo: o Supabase pendurado não segura a resposta ao aparelho nem trava o reenvio do disco
    let prazo;
    const r = await Promise.race([
      fetch(`${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET}/${fileName}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${SUPABASE_KEY}`,
          'Content-Type': contentType,
          'x-upsert': 'true',
        },
        body: buffer,
      }),
      new Promise((_, nao) => { prazo = setTimeout(() => nao(new Error('Supabase sem resposta no prazo')), Number(process.env.FOTO_SUPABASE_PRAZO_MS) || 30000); }),
    ]).finally(() => clearTimeout(prazo));
    if (!r.ok) {
      const err = await r.text();
      console.error(`❌ Supabase upload FALHOU [${r.status}] ${fileName}:`, err.substring(0,300));
      return null;
    }
    console.log('✅ Foto salva no Supabase:', fileName);
    return `${SUPABASE_URL}/storage/v1/object/public/${SUPABASE_BUCKET}/${fileName}`;
  } catch(e) {
    console.error('Supabase erro:', e.message);
    return null;
  }
}
// (A221) o que ficou no disco vai pro Supabase quando ele voltar — e só sai do disco com ele aceitando
let _reenviandoFotos = false;
function nomesNoDisco() {
  try { return fs.existsSync(FOTOS_DIR) ? fs.readdirSync(FOTOS_DIR).filter(n => chaveFotoValida(n) && !/\.tmp$/.test(n)) : []; } catch (e) { return []; }
}
function temFotoNoDisco() { return nomesNoDisco().length > 0; }
/* (A223) a fila do disco, pro /health: quantas e a mais antiga (a hora do arquivo) — sem ler as fotos */
function fotosPendentesNoDisco() {
  const nomes = nomesNoDisco();
  if (!nomes.length) return false;
  let antiga = Infinity;
  for (const n of nomes) { try { antiga = Math.min(antiga, fs.statSync(FOTOS_DIR + '/' + n).mtimeMs); } catch (e) { /* saiu agora */ } }
  return { qtd: nomes.length, desde: isFinite(antiga) ? new Date(antiga).toISOString() : null, supabase: !!(SUPABASE_URL && SUPABASE_KEY) };
}
async function reenviarFotosDoDisco() {
  if (_reenviandoFotos || !SUPABASE_URL || !SUPABASE_KEY) return;
  _reenviandoFotos = true;
  let rodadaCheia = false;
  try {
    const nomes = nomesNoDisco();
    let foram = 0, semSaida = false;   // semSaida: o disco recusou a exclusão — sem progresso na fila, espera o retry periódico
    for (const n of nomes.slice(0, 50)) {
      const dado = fotoNoDisco(n);
      if (!dado) continue;
      if (await enviarAoSupabase(n, dado)) { if (tirarFotoDoDisco(n)) foram++; else semSaida = true; } else break;   // (o Supabase ainda fora: tenta na próxima)
    }
    rodadaCheia = !semSaida && foram > 0 && nomes.length > 50 && foram === Math.min(50, nomes.length);
    if (foram) console.log('📤 Fotos do disco reenviadas ao Supabase: ' + foram + (rodadaCheia ? ' (segue a próxima rodada)' : ''));
  } finally { _reenviandoFotos = false; }
  if (rodadaCheia) setImmediate(reenviarFotosDoDisco);   // (A223) o Supabase está aceitando: não espera 10 min pra mandar o resto
}
setInterval(reenviarFotosDoDisco, 10 * 60 * 1000);
setTimeout(reenviarFotosDoDisco, 60 * 1000);

async function supabaseGet(fileName) {
  if (!chaveFotoValida(fileName)) return null;
  const doDisco = fotoNoDisco(fileName);   // (A221) a que ainda não foi pro Supabase
  if (doDisco) return doDisco;
  if (!SUPABASE_URL || !SUPABASE_KEY) return null;
  return CAMINHO_FOTO + '/' + encodeURIComponent(fileName);   // 25/12: o endereço DAQUI, com login — não mais o público do Supabase
}
// → { buf } | { status: 404 } (não existe) | { status: 502 } (o Supabase não respondeu: não é "não existe")
// (o dono, 25/12: "Expedição não pode falhar em hipótese alguma!") as fotos agora passam por este servidor, o mesmo da bipagem. Por isso:
//  · no máximo FOTOS_JUNTAS leituras ao mesmo tempo; as outras esperam a vez, e nenhuma rota da operação entra nessa fila;
//  · cada pedido de foto tem um prazo SÓ, contando a espera: o Supabase lento não deixa pedido pendurado ocupando a conexão do celular;
//  · o prazo CANCELA a leitura (Codex #79): a vaga só passa adiante com a transferência encerrada;
//  · estourou o prazo, por FOTOS_FOLGA_MS as fotos respondem "não veio" na hora, sem insistir (só se a leitura teve ao menos metade
//    do prazo: a que gastou o tempo na fila não prova que o Supabase está fora).
const FOTOS_JUNTAS = 4, FOTOS_FOLGA_MS = 15000;
let _fotosVindo = 0, _fotosForaAte = 0; const _fotosEspera = [];
function soltarVaga() { const proxima = _fotosEspera.shift(); if (proxima) proxima(); else _fotosVindo--; }   // (a vez passa direto pra próxima)
async function bytesDaFoto(fileName, desistiu) {
  const doDisco = fotoNoDisco(fileName);
  if (doDisco) return { buf: Buffer.from(doDisco.replace(/^data:image\/\w+;base64,/, ''), 'base64') };
  if (!SUPABASE_URL || !SUPABASE_KEY) return { status: 404 };
  if (Date.now() < _fotosForaAte) return { status: 502 };
  const prazo = Number(process.env.FOTO_LEITURA_PRAZO_MS) || 8000, fim = Date.now() + prazo;
  // (a fila não precisa de relógio: quem ocupa a vaga chegou ANTES, então o prazo dele, que a solta, vence antes do de quem espera)
  if (_fotosVindo >= FOTOS_JUNTAS) await new Promise((ok) => _fotosEspera.push(ok)); else _fotosVindo++;
  const corte = new AbortController(), resta = fim - Date.now(); let venceu = false;
  const t = setTimeout(() => { venceu = true; corte.abort(); }, Math.max(1, resta));
  try {
    if (desistiu() || Date.now() < _fotosForaAte) return { status: 502 };
    const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET}/${fileName}`, { headers: { 'Authorization': `Bearer ${SUPABASE_KEY}` }, signal: corte.signal });
    if (r.ok) return { buf: await r.buffer() };
    const txt = await r.text().catch(() => '');
    return { status: r.status === 404 || (r.status === 400 && /not.?found|"404"/i.test(txt)) ? 404 : 502 };   // (o Storage responde 400 com o 404 dentro)
  } catch (e) {
    if (venceu && resta >= prazo / 2) _fotosForaAte = Date.now() + FOTOS_FOLGA_MS;
    console.error('Foto ' + fileName + ' não veio do Supabase:', venceu ? 'sem resposta no prazo' : e.message);
    return { status: 502 };
  } finally { clearTimeout(t); soltarVaga(); }
}

// Estado de quem está fazendo expedição agora
const activeUsers = new Map(); // user → {user, mkt, ts}

app.get('/sync/data', requireAuth, exigirRetiradas, (req, res) => {
  const now = Date.now();
  const active = [...activeUsers.values()].filter(u => now - u.ts < 1800000);
  // Devolve também as lápides: sem isso, o celular com cache antigo continuava
  // mostrando (e podendo bipar) um pedido que já foi removido no servidor.
  // JANELA LEVE por padrão (13/08). Antes devolvia TUDO — 6.656 pacotes e 10.230
  // bipes — a cada 30s, por aparelho. O histórico completo só vai quando a tela de
  // Histórico pede (?full=1), uma vez, em vez de em todo ciclo de sincronização.
  // 28/11: junto, os pedidos que estão CANCELADOS no Bling (o app trava a bipagem e o
  // fechamento do lote). A renovação roda em segundo plano; a resposta não espera.
  renovarCanceladosSePreciso();
  // Só os que ESTÃO ou ESTIVERAM na expedição vão pro aparelho (a lista do Bling cobre 37 dias de vendas; o que nunca
  // entrou aqui não tem o que travar). Comparação exata pelo id do pedido no Bling. Do que já saiu da lista
  // (pacotesSaidos) vão junto os CÓDIGOS, pra a bipagem reconhecer o pacote que ficou na bancada.
  const naExpedicao = new Set();
  sharedPackages.forEach(p => { if (p && p.blingId != null) naExpedicao.add(String(p.blingId)); });
  const cancIds = [], cancInfo = [];
  cancelados.ids.forEach(id => {
    if (naExpedicao.has(id)) cancIds.push(id);
    else if (pacotesSaidos[id] && pacotesSaidos[id].p) { cancIds.push(id); cancInfo.push(pacotesSaidos[id].p); }
  });
  const canc = { cancelados: cancIds, canceladosInfo: cancInfo, canceladosEm: cancelados.em ? new Date(cancelados.em).toISOString() : null };
  if (req.query.full === '1') {
    return res.json(Object.assign({ packages: sharedPackages, scans: sharedScans, activeUsers: active,
      removidos: Object.keys(pacotesRemovidos), retirados: idsRetirados(true), completo: true }, canc));
  }
  const lim = new Date(Date.now() - SYNC_JANELA_DIAS * 86400000)
                .toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const recente = (x) => !x || !x.date || x.date >= lim;
  res.json({
    packages: sharedPackages.filter(recente),
    scans: sharedScans.filter(recente),
    activeUsers: active,
    removidos: Object.keys(pacotesRemovidos),
    // 13/12: os bipes RETIRADOS por alguém — o aparelho que ainda tem a cópia larga ela (12-sync-init.js)
    retirados: idsRetirados(false),
    completo: false,
    cancelados: canc.cancelados,
    canceladosInfo: canc.canceladosInfo,
    canceladosEm: canc.canceladosEm
  });
});

app.post('/sync/active', requireAuth, (req, res) => {
  const { user, mkt, ts } = req.body;
  if(user){
    if(mkt) activeUsers.set(user, { user, mkt, ts });
    else activeUsers.delete(user);
  }
  res.json({ ok: true });
});

// ── MERGE DE PEDIDOS (13/08) ──────────────────────────────────────────────────
// ANTES: o servidor guardava a lista do ÚLTIMO celular que sincronizasse. Dois
// estoquistas bipando junto = o trabalho de um sobrescrevia o do outro (o clássico
// "marquei coletado e voltou pra pendente").
// AGORA: junta pedido a pedido. Ausência NUNCA apaga: a remoção só acontece com a
// lista explícita de fantasmas confirmados pelo Bling.
const RANK_STATUS = { pendente: 0, problema: 1, coletado: 2 };
// 20/12/2026 (auditoria do Codex A230): a referência (NF, chave, rastreio) que o Bling trocou fica no histórico do pacote
// (`refsSuperadas`) e NÃO volta — nem pela cópia velha de outro aparelho (aqui valia "o último que mandou"). O bloco abaixo
// é o MESMO de public/05-bling-api.js (test/referencias-superadas.test.js confere letra por letra).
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
function mesclarPacote(atual, novo, confirmado) {
  // Dia diferente = possível novo ciclo do pedido (voltou pro Verificado hoje
  // depois de coletado ontem). SÓ aceitamos essa troca quando o Bling confirmou
  // a busca: o app promove localmente a data de pendentes antigos para hoje, e
  // sem essa trava um celular desatualizado substituiria o registro coletado de
  // ontem por uma cópia de hoje sem colTs, corrompendo o histórico.
  const ehVazio = (v) => (v === undefined || v === null || v === '' || v === '—' ||
                          (Array.isArray(v) && v.length === 0));
  if (novo.date && atual.date && novo.date !== atual.date) {
    if (!confirmado) return atual;
    if (novo.date < atual.date) return atual;
    // Novo ciclo: o estado (status/colTs) é o do ciclo novo, mas os campos de
    // identificação que vierem vazios herdam o valor já conhecido — a resposta
    // resumida do Bling costuma vir sem NF, tracking ou número da loja.
    const nc = Object.assign({}, novo);
    Object.keys(atual).forEach(k => {
      if (['status','colT','colTs','obs','date'].indexOf(k) !== -1) return;
      if (ehVazio(nc[k]) && !ehVazio(atual[k])) nc[k] = atual[k];
    });
    return refsMesclar(nc, atual, novo, true);   // (A230) a referência superada não é herdada
  }
  const r = Object.assign({}, atual);
  // Campo preenchido nunca é apagado por vazio (NF, tracking, destinatário...).
  // '—' é o marcador de "sem contato" do pull e conta como vazio.
  Object.keys(novo).forEach(k => { if (!ehVazio(novo[k])) r[k] = novo[k]; });
  refsMesclar(r, atual, novo, true);   // (A230) NF, chave e rastreio: a superada não volta; sem histórico, vale o último (como era)
  // FLEX: `false` não é vazio, então um celular desatualizado desmarcaria o
  // urgente e o pedido sumiria do card FLEX. Só rebaixa com busca confirmada.
  if (atual.urgente === true && novo.urgente !== true && !confirmado) r.urgente = true;
  // Status: quem tem a coleta mais RECENTE vence (colTs em ms). Assim uma correção
  // posterior ("problema" depois de "coletado") também é respeitada.
  const tA = atual.colTs || 0, tB = novo.colTs || 0;
  if (tA || tB) {
    const vencedor = tB >= tA ? novo : atual;
    r.status = vencedor.status; r.colT = vencedor.colT; r.colTs = vencedor.colTs;
    // A observação pertence ao evento: vem do MESMO vencedor.
    r.obs = vencedor.obs || '';
  } else {
    r.status = (RANK_STATUS[novo.status] || 0) >= (RANK_STATUS[atual.status] || 0) ? novo.status : atual.status;
  }
  return r;
}

app.post('/sync/packages', requireAuth, exigirRetiradas, (req, res) => {
  const { packages, removidos, confirmado } = req.body;
  if (Array.isArray(packages)) {
    const idx = new Map();
    sharedPackages.forEach(p => { if (p && p.blingId != null) idx.set(String(p.blingId), p); });

    // "Voltou de verdade" = o ID veio na RESPOSTA DO BLING desta busca (idsBling),
    // não apenas na carga do celular. A carga inclui cache local e histórico, então
    // usá-la deixaria um aparelho antigo ressuscitar o fantasma.
    const doBling = new Set(Array.isArray(req.body.idsBling) ? req.body.idsBling.map(String) : []);
    const voltouDeVerdade = (k) => !!confirmado && doBling.has(k);
    // 19/12 (A226 — Codex #62: "não confirme remoções globais com a lista de um único cartão"): a busca de UM cartão (ou de
    // UM pedido) manda `confirmado` com os IDs só da loja consultada — e o `confirmado` valia pra carga inteira: as remoções
    // pendentes de uma busca geral anterior eram aplicadas (o pedido que tinha voltado a Verificado em OUTRA loja não está
    // nos IDs deste cartão, e era excluído), e todo pacote da carga era mesclado como "confirmado pelo Bling" (troca de
    // ciclo, FLEX rebaixado). O aparelho agora DIZ que a lista é parcial (`parcial`): a confirmação vale só pros pedidos
    // que ela trouxe (`idsBling`); o resto da carga entra como num envio comum, e remoção nenhuma é aplicada — isso é da
    // busca geral completa. Sem a marca (a busca geral; o aparelho com a tela antiga) é como sempre foi.
    const parcial = req.body.parcial === true;
    const confirmadoPra = (k) => !!confirmado && (!parcial || doBling.has(k));

    let novos = 0, atualizados = 0, bloqueados = 0;
    const coletaRecusada = [], coletaEsperando = [], adiadasAntes = new Map();
    let indiceR = null;   /* (o índice das retiradas: montado só se vier algum "coletado", e uma vez — ver indiceDoRetirado) */
    packages.forEach(p => {
      if (!p || p.blingId == null) return;
      const k = String(p.blingId);
      // 14/12 (revisão do Codex de 14/12): o "coletado" do pacote que só tem bipe RETIRADO (o lote fechou sobre a cópia
      // velha em outro aparelho) não pega — o resto do pacote entra como sempre; o estado fica o que o servidor tinha
      // (15/12, A195) e o "coletado" sem o bipe do pacote FECHADO no lote do MESMO fechamento aqui também espera (coletaAdiada): o
      // bipe com lote pode ter sido recusado (a cópia velha de um retirado), com outro bipe do pacote ainda aberto. O bipe fechado
      // que chega depois (o /sync/scans do mesmo envio) reaplica.
      const soRetirado = p.status === 'coletado' && pacoteSoComBipeRetirado(p.etiqueta || (idx.get(k) || {}).etiqueta, p.date, indiceR || (indiceR = indiceDoRetirado()));
      if (soRetirado || (p.status === 'coletado' && !bipeFechadoDoFechamento({ etiqueta: p.etiqueta || (idx.get(k) || {}).etiqueta, date: p.date, colTs: p.colTs }))) {
        // (sem a coleta — status pendente, sem hora: o merge fica com o estado que o servidor já tinha; o pacote novo nasce pendente)
        const sem = Object.assign({}, p, { status: 'pendente' });
        delete sem.colT; delete sem.colTs; delete sem.obs;
        if (!adiadasAntes.has(k)) adiadasAntes.set(k, coletaAdiada.get(k));
        // (Codex #44) dois aparelhos com coletas do mesmo pedido: fica a MAIS NOVA (o dia, depois a hora da coleta — como o mesclarPacote);
        // a cópia velha que chega depois não apaga a que espera o bipe dela
        const ja = coletaAdiada.get(k), maisNova = (a, b) => (String(a.date || '') !== String(b.date || '') ? String(a.date || '') > String(b.date || '') : (Number(a.colTs) || 0) >= (Number(b.colTs) || 0));
        if (!ja || !ja.p || maisNova(p, ja.p)) coletaAdiada.set(k, { p, em: Date.now() });
        p = sem;
        if (soRetirado) coletaRecusada.push(k); else coletaEsperando.push(k);
      }
      if (pacotesRemovidos[k] && (Date.now() - pacotesRemovidos[k]) > REMOVIDO_TTL) delete pacotesRemovidos[k];
      if (pacotesRemovidos[k]) {
        if (!voltouDeVerdade(k)) { bloqueados++; return; }   // celular atrasado: não ressuscita
        delete pacotesRemovidos[k];                          // Bling confirmou: pedido voltou
        saveRemovidos();
        if (pacotesSaidos[k]) { delete pacotesSaidos[k]; saveSaidos(); }
      }
      const atual = idx.get(k);
      if (atual) { idx.set(k, mesclarPacote(atual, p, confirmadoPra(k))); atualizados++; }
      else { idx.set(k, p); novos++; }
    });

    // (Codex #44) o "coletado" que ficou esperando o bipe vai pro DISCO antes de qualquer coisa deste envio valer: se não gravar, nada
    // deste envio vale (a memória volta) e o aparelho recebe erro — manda de novo, com a coleta
    if (adiadasAntes.size && !saveColetaAdiada()) {
      adiadasAntes.forEach((v, k) => { if (v === undefined) coletaAdiada.delete(k); else coletaAdiada.set(k, v); });
      return res.status(500).json({ ok: false, erro: 'não consegui guardar a coleta que espera o bipe — tente de novo' });
    }
    // Remoção SÓ com lista explícita e busca confirmada pelo Bling.
    let removidosOk = 0;
    const remocaoRecusada = [];
    if (confirmado && !parcial && Array.isArray(removidos)) {   // (A226, Codex #62) a lista parcial não confirma remoção nenhuma
      removidos.forEach(id => {
        const k = String(id);
        if (doBling.has(k)) return;          // o Bling devolveu o pedido: não remove
        const era = idx.get(k);
        // (15/12 — item E1 da conferência do Codex: A229) a baixa por AUSÊNCIA confere o registro daqui: o aparelho atrasado, com
        // a cópia "pendente", vê o pedido sumir de Verificado porque OUTRO aparelho já o coletou e despachou — e apagava a coleta
        // (o pacote, a hora, a ligação com o bipe e o lote). O que aqui está coletado, com problema, ou tem bipe fechado num lote
        // não sai (nem ganha lápide): é histórico, e o aparelho atrasado o recebe de volta no próximo /sync/data.
        // (e o "coletado" que ainda espera o bipe fechado dele, em coletaAdiada: a lápide o barraria quando chegasse)
        if (era && (era.status !== 'pendente' || coletaAdiada.has(k) || sharedScans.some(s => s && s.tipo !== 'lote' && s.loteId && s.etiqueta === era.etiqueta && s.date === era.date))) { remocaoRecusada.push(k); return; }
        if (idx.delete(k)) {
          removidosOk++;
          // só o que ainda estava por sair: o já coletado/problema não tem o que travar
          if (era && era.status === 'pendente') pacotesSaidos[k] = { em: Date.now(), p: codigosDoPacote(era) };
        }
        pacotesRemovidos[k] = Date.now();
      });
      if (removidosOk || removidos.length) saveRemovidos();
      if (removidosOk) saveSaidos();
    }

    // 19/12 (auditoria do Codex A215 — "o servidor confirma pacotes e bipes que o disco rejeitou"): a gravação devolvia falha e
    // ninguém olhava — o servidor ficava com a lista nova SÓ na memória e respondia ok. O aparelho tirava as remoções da fila;
    // num reinício o pacote "aparecia como desconhecido" (o disco nunca soube dele). Agora SÓ VALE O QUE FOI PRO DISCO: se a
    // gravação falhar, a memória volta pra última lista gravada (é ela que os outros aparelhos continuam recebendo) e a
    // resposta é erro — o aparelho não confirma nada e manda tudo de novo no próximo envio (o envio é o mesmo: repetir não
    // duplica). As lápides e a coleta que espera o bipe têm o arquivo e a proteção deles (acima) e são refeitas igual na repetição.
    const pacotesAntes = sharedPackages;
    sharedPackages = Array.from(idx.values());
    if (!savePackagesToDisk()) {   // só os pacotes mudaram
      sharedPackages = pacotesAntes;
      console.warn('⚠ sync/packages: os pacotes NÃO foram pro disco — nada deste envio foi confirmado (o aparelho manda de novo)');
      return res.status(500).json({ ok: false, erro: 'não consegui gravar os pacotes — tente de novo' });
    }
    if (novos || removidosOk || bloqueados) {
      console.log('🔄 sync/packages: +' + novos + ' novos, ' + atualizados + ' atualizados, ' +
                  removidosOk + ' removidos, ' + bloqueados + ' bloqueados (lápide) — total ' + sharedPackages.length);
    }
    if (remocaoRecusada.length) console.warn('↩ sync/packages: ' + remocaoRecusada.length + ' remoção(ões) por ausência recusada(s): o pacote aqui já está coletado/com problema (histórico)');
    if (coletaRecusada.length) console.warn('↩ sync/packages: ' + coletaRecusada.length + ' "coletado" de pacote com o bipe retirado em outro aparelho não pegou');
    return res.json(Object.assign({ ok: true, total: sharedPackages.length, removidos: removidosOk }, coletaRecusada.length ? { coleta_recusada: coletaRecusada } : {},
      coletaEsperando.length ? { coleta_esperando_bipe: coletaEsperando } : {}, remocaoRecusada.length ? { remocao_recusada: remocaoRecusada } : {}));
  }
  res.json({ ok: true });
});

// Chave única de um scan (mesmo formato usado no cliente)
function scanKeyOf(s){ return s && s.tipo==='lote' ? 'L_'+s.id : 'S_'+(s?s.etiqueta:'')+'_'+(s?s.date:'')+'_'+(s?s.time:''); }
// (Codex #42, 7ª revisão — "preserve as correções do lote ao sincronizar outros aparelhos") O LOTE CORRIGIDO PELA RECUSA NÃO VOLTA
// PELA CÓPIA VELHA. O registro do lote é trocado inteiro a cada envio (ele ganha obs/fotos) — e o aparelho que baixou o lote ANTES
// da recusa mandava a cópia dele (qtd 3, sem `recusados`) por cima da corrigida (qtd 2, recusados ['9801']). Agora as recusas se
// somam: `recusados` é a união, e cada pedido descontado do qtd (`descontados` — o pacote com problema é recusado sem descontar,
// ele não entrou no qtd) que a cópia que chega não tem é descontado dela. O resto do registro é o da cópia que chega, como antes.
function mesclarLote(cur, s) {
  if (!cur || cur.tipo !== 'lote' || !s || s.tipo !== 'lote') return s;
  const lista = v => (Array.isArray(v) ? v.map(String) : []);
  const rs = lista(s.recusados), ds = lista(s.descontados);
  const rFaltam = lista(cur.recusados).filter(x => rs.indexOf(x) === -1), dFaltam = lista(cur.descontados).filter(x => ds.indexOf(x) === -1);
  if (!rFaltam.length && !dFaltam.length) return s;
  const n = Object.assign({}, s, { recusados: rs.concat(rFaltam) });
  if (dFaltam.length) { n.descontados = ds.concat(dFaltam); n.qtd = Math.max(0, (Number(s.qtd) || 0) - dFaltam.length); }
  return n;
}

// 28/12/2026 (auditoria do Codex A196 — "Dois aparelhos fecham o mesmo bipe em dois lotes"): O BIPE É DE UM LOTE SÓ, o do primeiro
// fechamento que chegou aqui. O caso: o A fechou o bipe no lote X; o B, com o mesmo bipe ainda aberto, fechou no Y. O servidor guardava o
// bipe em X e aceitava o cabeçalho do Y com a entrega contada: um pacote, duas entregas no histórico. Agora:
//   · o /lote/validar diz, antes de fechar, os bipes que já estão fechados (`fechados`, com o lote);
//   · o /sync/scans não troca o vínculo, tira o pacote do lote que chegou depois (tirarDoLote) e diz qual foi (`fechados_em_outro_lote`,
//     com o lote certo e o cabeçalho corrigido). O lote que chegou depois continua registrado, com as fotos e o total certo;
//   · o /despachar e o plano B tratam a operação como a do lote em que o bipe está: a mesma entrega não vira uma operação nova.
// Repetir o MESMO fechamento (o mesmo bipe, o mesmo lote) não é conflito: responde ok, como sempre.
// DUAS PESSOAS BIPANDO O MESMO PACOTE (cada uma com o bipe dela) é a mesma entrega quando as duas coletas estavam abertas ao mesmo
// tempo: cada bipe foi feito ANTES de o lote do outro fechar (a hora do fechamento vem no id do lote). O pacote bipado de novo DEPOIS do
// fechamento é ação nova (voltou e saiu outra vez), e segue como sempre.
// O PACOTE RETIDO com problema também ganha o lote no fechamento, mas não foi entregue nele (`retidos`, no cabeçalho): se outro lote o
// entregou, o bipe vai pro lote que ENTREGOU.
// (o relógio tem que fazer sentido: o bipe é das 36 h antes do fechamento — sem isso, não se compara)
const bipadoAntesDe = (ts, fecha) => ts > 0 && fecha > 0 && ts <= fecha && fecha - ts < 36 * 3600000;
const horaDoLote = l => { const m = /_(\d{13})$/.exec(String(l || '')); return m ? Number(m[1]) : null; };
function partesDoBipe(id) {
  const m = /^S_(.+)_(\d{4}-\d{2}-\d{2})_[^_|]*\|(\d{1,16})$/.exec(String(id || ''));
  return m ? { etiqueta: m[1], date: m[2], ts: Number(m[3]) } : null;
}
function numeroDoPacote(etiqueta, date, reserva) {
  const p = sharedPackages.find(q => q && q.etiqueta === etiqueta && q.date === date);
  return String((p && p.numero) || reserva || etiqueta);
}
// o lote RETEVE este pacote (não entrou no qtd dele)? true | false | null (a tela antiga não dizia: não dá pra saber)
function reteve(lote, numero, etiqueta) {
  if (!lote || !Array.isArray(lote.retidos)) return null;
  const l = lote.retidos.map(String);
  return l.indexOf(String(numero)) !== -1 || l.indexOf(String(etiqueta)) !== -1;
}
// o que está fechado aqui: por bipe (inclusive o que o dedup tirou da lista: fechadosFora) e por pacote do dia
function indiceDosFechados() {
  const porId = new Map(), porPacote = new Map(), lotes = new Map();
  const anotar = (id, etiqueta, date, ts, lote, numero) => {
    porId.set(id, { lote, etiqueta, date, numero });
    if (!etiqueta || !horaDoLote(lote)) return;
    const k = etiqueta + '_' + date;
    if (!porPacote.has(k)) porPacote.set(k, []);
    porPacote.get(k).push({ lote, etiqueta, date, numero, ts: Number(ts) || 0 });
  };
  /* (a lista manda: a proteção de um bipe que ESTÁ na lista é resto de uma gravação que falhou no meio) */
  const naLista = new Set(sharedScans.filter(s => s && s.tipo !== 'lote').map(scanIdOf));
  Object.keys(fechadosFora).filter(id => !naLista.has(id)).forEach(id => { const l = fechadosFora[id] && fechadosFora[id].lote, p = l ? partesDoBipe(id) || {} : null; if (p) anotar(id, p.etiqueta, p.date, p.ts, String(l)); });
  sharedScans.forEach(s => {
    if (!s) return;
    if (s.tipo === 'lote') lotes.set(String(s.id), s);
    else if (s.loteId) anotar(scanIdOf(s), s.etiqueta, s.date, s.ts, String(s.loteId), s.numero);
  });
  return { porId, porPacote, lotes };
}
// em que lote a entrega deste bipe já está? `lote`: o lote que está fechando agora (sem ele, é a pergunta de antes de fechar).
// (Codex #92) Primeiro quem ENTREGOU — o lote deste bipe ou, da mesma entrega, o do outro bipe do pacote (o que só reteve é pulado: o
// pacote retido no P e entregue no Q é do Q, mesmo com o P antes); só sem nenhum é que conta o lote que RETEVE este bipe.
// → null (em nenhum, ou no próprio) | { lote, retido }
function outroLoteDoBipe(indice, id, lote) {
  const soReteve = x => reteve(indice.lotes.get(x.lote), numeroDoPacote(x.etiqueta, x.date, x.numero), x.etiqueta) === true;
  const esse = indice.porId.get(id);
  if (esse && esse.lote === lote) return null;
  if (esse && !soReteve(esse)) return { lote: esse.lote, retido: false };
  const b = partesDoBipe(id), fecha = lote ? horaDoLote(lote) : Date.now();
  const outro = b && (indice.porPacote.get(b.etiqueta + '_' + b.date) || [])
    .filter(x => x.lote !== lote && bipadoAntesDe(b.ts, horaDoLote(x.lote)) && bipadoAntesDe(x.ts, fecha) && !soReteve(x))
    .sort((x, y) => horaDoLote(x.lote) - horaDoLote(y.lote))[0];
  if (outro) return { lote: outro.lote, retido: false };
  return esse ? { lote: esse.lote, retido: true } : null;
}
// o lote da ENTREGA deste bipe, pro despacho: o que veio no pedido, ou o que já tinha entregado o pacote (sem lote no pedido, não se sabe)
function loteDaEntrega(indice, bipe, lote) {
  if (!lote || typeof bipe !== 'string') return lote;
  const x = outroLoteDoBipe(indice || indiceDosFechados(), bipe, lote);
  return x && !x.retido ? x.lote : lote;
}
// tira o pacote de um lote (o cabeçalho): ele fica dito em `recusados`; o que tinha entrado no qtd (não era problema) é descontado, uma
// vez só (`descontados`) — as mesmas listas da recusa da retirada, que o mesclarLote e o aparelho já sabem somar. → o cabeçalho novo
function tirarDoLote(lote, numero, comProblema) {
  const lista = v => (Array.isArray(v) ? v.map(String) : []), n = String(numero);
  if (lista(lote.recusados).indexOf(n) !== -1) return lote;
  const novo = Object.assign({}, lote, { recusados: lista(lote.recusados).concat([n]) });
  if (!comProblema) { novo.descontados = lista(lote.descontados).concat([n]); novo.qtd = Math.max(0, (Number(lote.qtd) || 0) - 1); }
  return novo;
}

// 14/12 (revisão do Codex de 14/12) — ANTES DE FECHAR O LOTE, o aparelho pergunta: dos bipes deste lote (as identidades),
// quais já foram retirados em outro aparelho? → { ok, retirados: [identidade…] }. Com algum, o lote não fecha: o aparelho
// tira o pacote da sessão e avisa (pra mandar, é bipar de novo). Sem rede, o lote fecha — e o servidor barra depois.
app.post('/lote/validar', requireAuth, exigirRetiradas, (req, res) => {
  const ids = Array.isArray(req.body && req.body.bipes) ? req.body.bipes.slice(0, 500) : null;
  if (!ids) return res.status(400).json({ ok: false, erro: 'bipes obrigatório' });
  const indice = indiceDosFechados(), fechados = [];   // (A196)
  // (o bipe retirado não vai em `fechados`, mesmo com o pacote entregue por outra pessoa: ele não entra em lote nenhum — vai em `retirados`)
  ids.forEach(id => { const x = typeof id === 'string' && !bipeRetiradoSemLote(id) ? outroLoteDoBipe(indice, id) : null; if (x && !x.retido) fechados.push({ id, lote: x.lote }); });   // (o que o outro lote só RETEVE pode ser entregue neste)
  res.json(Object.assign({ ok: true, retirados: ids.filter(id => typeof id === 'string' && bipeRetiradoSemLote(id)) }, fechados.length ? { fechados } : {}));
});

// 19/12 (auditoria do Codex A203 — "o aparelho antigo ainda apaga o novo bipe do mesmo minuto"): a limpeza por CHAVE (o
// `removedKeys`, que só vai até o minuto) apagava o bipe NOVO do mesmo pacote e minuto quando chegava de novo sem ele no corpo —
// e o aparelho a mandava em todo envio. O que a chave já limpou fica anotado aqui (o `ts` do bipe que saiu): a mesma chave,
// de novo, só tira bipe ATÉ aquele instante; o mais novo fica. Só na memória (é a proteção do aparelho com a tela antiga: o
// aparelho atual manda a limpeza pela IDENTIDADE do bipe — `remocoes` — e para de mandar quando o servidor confirma).
const limpoPorChave = new Map();
function anotarLimpezaPorChave(k, ts) {
  limpoPorChave.set(k, Math.max(limpoPorChave.get(k) || 0, Number(ts) || 0));
  if (limpoPorChave.size > 5000) limpoPorChave.delete(limpoPorChave.keys().next().value);
}

app.post('/sync/scans', requireAuth, exigirRetiradas, (req, res) => {
  const { scans, removedKeys, retiradas, remocoes } = req.body;
  if(Array.isArray(scans)){
    // ── MERGE (união) em vez de substituição ──
    // Antes: sharedScans = scans → quem sincronizava por último APAGAVA os dados
    // dos outros dispositivos (lotes do histórico sumiam). Agora: mescla por chave.
    const map = new Map();
    sharedScans.forEach(s => { if(s) map.set(scanKeyOf(s), s); });
    // 13/12 — as RETIRADAS feitas por uma pessoa (ver SCANS_RETIRADOS_FILE), ANTES do merge: guarda a
    // identidade do bipe (com quem retirou e o que o bipe era) e tira ele daqui — se for ESSE bipe e ainda
    // não tiver lote. A retirada repetida (o aparelho manda até o servidor confirmar) não troca o que já
    // está guardado: vale quem retirou primeiro.
    // A ORDEM (Codex #41): a retirada vai pro DISCO primeiro, com o resumo do bipe; só depois o bipe sai — da memória
    // e do arquivo dos bipes. Antes o bipe saía (e era gravado) e a retirada era gravada depois: se ESSA gravação
    // falhasse e o servidor reiniciasse antes de o aparelho mandar de novo, o bipe já tinha sumido do disco e a nova
    // tentativa guardava a retirada sem o resumo (`bipe: null`) — perdia o pedido, quem bipou e a foto. Agora, se o
    // disco recusar a retirada: ela sai da memória de novo (o que não está no disco não vale, nem é anunciado pros
    // aparelhos), o bipe FICA — nem a limpeza antiga (removedKeys) deste envio tira ele —, o resto do envio é juntado
    // como sempre e o aparelho recebe erro, pra mandar a retirada de novo.
    let barrados = 0;
    const novas = new Set(), aTirar = [], comLoteBarrados = [];
    // 19/12 (auditoria do Codex A197 — "Cancelar uma bipagem deixa uma janela de até um ciclo de sincronização"): O RECIBO DE
    // CADA RETIRADA. O aparelho passou a mandar a retirada NA HORA do toque e a guardar a intenção até o recibo dela chegar
    // (antes bastava o 200) — e mostra na tela o que houve com cada uma:
    //   · 'retirada' — está guardada no disco (e o bipe, se estava aqui aberto, saiu): a cópia dele não fecha lote nenhum;
    //   · 'fechado'  — ESSE bipe já estava fechado num lote aqui (outro aparelho fechou antes de a retirada chegar) ou fechou
    //                  e o dedup o tirou da lista (fechadosFora): lote fechado é registro — NADA foi tirado; vai o lote, pro
    //                  aparelho avisar a pessoa e voltar a ter o registro. (Codex #57) "fechado" NÃO quer dizer entregue: o
    //                  pacote retido com problema também ganha o lote no fechamento — o aviso diz só "em lote fechado";
    //   · 'invalida' — a identidade não tem o formato de um bipe: nunca vai valer, o aparelho para de mandar.
    // O recibo só vai na resposta 200 — a retirada que o disco recusou responde 500 (abaixo) e o aparelho manda de novo.
    // 'retirada' vale com a RETIRADA no disco, mesmo se a gravação dos bipes falhar logo depois: ao subir, o bipe aberto que
    // tem retirada guardada sai de novo (a limpeza do boot) — diferente da remoção comum (`remocoes`), que não deixa rastro.
    const reciboRetiradas = [], vistas = new Set();
    if (Array.isArray(retiradas)) retiradas.slice(0, 500).forEach(id => {
      if (typeof id !== 'string' || vistas.has(id)) return;
      vistas.add(id);
      if (!idDeRetiradaValido(id)) { if (id.length <= 1000) reciboRetiradas.push({ id, estado: 'invalida' }); return; }
      const k = id.slice(0, id.lastIndexOf('|'));
      const cur = map.get(k);
      const eEsse = !!(cur && cur.tipo !== 'lote' && !cur.loteId && scanIdOf(cur) === id);
      if (!scansRetirados[id]) {
        scansRetirados[id] = { em: Date.now(), por: String(req.user || '').slice(0, 60), bipe: eEsse ? resumoDoBipe(cur) : null };
        novas.add(id);
      }
      if (eEsse) aTirar.push({ id, k });
      const loteDele = (cur && cur.tipo !== 'lote' && cur.loteId && scanIdOf(cur) === id) ? cur.loteId : (fechadosFora[id] ? (fechadosFora[id].lote || '') : null);
      reciboRetiradas.push(loteDele !== null ? { id, estado: 'fechado', lote: String(loteDele).slice(0, 80) } : { id, estado: 'retirada' });
    });
    const retiradaNaoGravou = novas.size > 0 && !saveScansRetirados();
    if (retiradaNaoGravou) novas.forEach(id => { delete scansRetirados[id]; });
    const seguros = new Set();   // os bipes cuja retirada NÃO gravou: ficam
    aTirar.forEach(x => { if (retiradaNaoGravou && novas.has(x.id)) seguros.add(x.k); else map.delete(x.k); });
    // (A196) os bipes deste envio que já estão fechados aqui em outro lote: { s, id, lote (o certo), de (o que perde o pacote) }
    const jaFechados = indiceDosFechados(), emOutroLote = [], perdem = [];
    const lotesDoEnvio = new Map(); scans.forEach(s => { if (s && s.tipo === 'lote') lotesDoEnvio.set(String(s.id), s); });
    scans.forEach(s => {
      if(!s) return;
      // a cópia velha de um bipe RETIRADO não volta (o que já tem lote AQUI nunca é barrado: é registro)
      const k = scanKeyOf(s);
      const cur = map.get(k);
      if (s.tipo !== 'lote' && scansRetirados[scanIdOf(s)]) {
        if (!s.loteId) { barrados++; return; }
        // 14/12 (revisão do Codex de 14/12): a cópia COM lote de um bipe retirado é o lote fechado sobre a versão velha
        // (o aparelho não soube da retirada) — não entra, a menos que o servidor já tenha ESSE bipe fechado num lote
        // (Codex #42, 4ª revisão) — nem se ESSE bipe já fechou aqui e o dedup o tirou da lista (fechadosFora): é registro
        if (!(cur && cur.loteId && scanIdOf(cur) === scanIdOf(s)) && !fechadosFora[scanIdOf(s)]) { barrados++; comLoteBarrados.push(scanIdOf(s)); return; }
      }
      if (s.tipo !== 'lote' && s.loteId) {
        const deLa = outroLoteDoBipe(jaFechados, scanIdOf(s), String(s.loteId));
        if (deLa) {
          const daqui = lotesDoEnvio.get(String(s.loteId)) || jaFechados.lotes.get(String(s.loteId));
          // o lote de lá só RETEVE o pacote e o deste envio o ENTREGOU: o bipe vem pra cá, e o de lá deixa de listá-lo
          if (deLa.retido && reteve(daqui, numeroDoPacote(s.etiqueta, s.date, s.numero), s.etiqueta) === false) {
            perdem.push({ s, de: deLa.lote });
            if (!cur || scanIdOf(cur) === scanIdOf(s)) map.set(k, s);
            return;
          }
          emOutroLote.push({ id: scanIdOf(s), lote: deLa.lote }); perdem.push({ s, de: String(s.loteId) });
          // o bipe que não está fechado na lista (o da outra pessoa, ou o que o dedup tirou) é registro também: fica guardado, no lote certo
          if (!(cur && cur.loteId)) map.set(k, Object.assign({}, s, { loteId: deLa.lote }));
          return;
        }
      }
      if(!cur) { map.set(k, s); return; }
      // Cliente atualiza: lote sempre (pode ganhar obs/fotos), scan se ganhou loteId
      if(s.tipo==='lote') { map.set(k, mesclarLote(cur, s)); return; }
      if(s.loteId && !cur.loteId) { map.set(k, s); return; }
      // 13/12: a MESMA chave (o mesmo minuto) com `ts` MAIS NOVO é outro bipe do pacote — bipou de novo logo
      // depois de cancelar. Fica o mais novo (a mesma regra do dedup abaixo), se nenhum dos dois tem lote.
      if(!cur.loteId && !s.loteId && (Number(s.ts) || 0) > (Number(cur.ts) || 0)) { map.set(k, s); return; }
    });
    // (A196) o lote que não ficou com o bipe perde o pacote. Se ele era problema NAQUELE lote (não entrou no qtd), quem diz é o próprio
    // lote (`retidos`); a tela antiga não diz: vale o estado do pacote. (Sem o cabeçalho aqui não há o que corrigir.)
    const lotesCorrigidos = new Map();
    perdem.forEach(x => {
      const kl = 'L_' + x.de, lote = map.get(kl);
      if (!lote) return;
      const p = sharedPackages.find(q => q && q.etiqueta === x.s.etiqueta && q.date === x.s.date), numero = numeroDoPacote(x.s.etiqueta, x.s.date, x.s.numero), r = reteve(lote, numero, x.s.etiqueta);
      const novo = tirarDoLote(lote, numero, r === null ? !!(p && p.status === 'problema') : r);
      map.set(kl, novo); lotesCorrigidos.set(kl, novo);
    });
    // Remoções intencionais do cliente (cancelar bipagem, fechar card, expirar 25min)
    // 13/12 — a chave do bipe só vai até o MINUTO, e a lista de chaves removidas fica no aparelho (as últimas 300)
    // e vem em TODO envio. O pacote bipado de novo no mesmo minuto do bipe cancelado tem a MESMA chave: a remoção
    // antiga apagava o bipe novo a cada sincronização — o servidor nunca ficava com ele, nem depois do lote fechado.
    // Então a remoção por chave NÃO apaga: o bipe que o próprio aparelho AINDA TEM neste envio; nem o que já tem
    // lote (lote fechado é registro — nenhuma remoção do app mira bipe de lote fechado).
    const vivos = new Set(), vivosId = new Set();
    scans.forEach(s => { if (s) { vivos.add(scanKeyOf(s)); if (s.tipo !== 'lote') vivosId.add(scanIdOf(s)); } });
    if(Array.isArray(removedKeys)) removedKeys.forEach(k => {
      const cur = map.get(k);
      if (!cur || vivos.has(k) || cur.loteId || seguros.has(k)) return;
      // (A203) a chave que já limpou um bipe não tira o bipe MAIS NOVO do mesmo minuto quando chega de novo
      if (limpoPorChave.has(k) && (Number(cur.ts) || 0) > limpoPorChave.get(k)) return;
      anotarLimpezaPorChave(k, cur.ts);
      map.delete(k);
    });
    // (A203) a limpeza pela IDENTIDADE do bipe (chave + ts) — a do aparelho atual: tira ESSE bipe, e só ele. O bipe novo do
    // mesmo pacote e minuto (outro ts) fica, em qualquer ordem de chegada. Continua sendo a limpeza de sempre (fechar ou
    // trocar o card, coleta parada 25 min): NÃO é guardada como retirada — a cópia do bipe em outro aparelho pode voltar
    // (AGENTS.md). Toda intenção válida é confirmada (`remocoes_atendidas`), tenha ou não o que tirar, pro aparelho parar de
    // mandar; a que mira bipe com lote (registro) ou o bipe cuja retirada não gravou não tira nada.
    const atendidas = [];
    if (Array.isArray(remocoes)) remocoes.slice(0, 500).forEach(id => {
      if (!idDeRetiradaValido(id)) return;
      atendidas.push(id);
      const k = id.slice(0, id.lastIndexOf('|'));
      const cur = map.get(k);
      if (!cur || cur.tipo === 'lote' || cur.loteId || seguros.has(k) || vivosId.has(id) || scanIdOf(cur) !== id) return;
      map.delete(k);
    });
    // Dedup re-bipagem: por etiqueta+date, prefere quem tem loteId, senão o mais recente
    const winners = new Map(); const all = [...map.values()];
    all.forEach(s => {
      if(s.tipo==='lote') return;
      const k2 = s.etiqueta+'_'+s.date;
      const cur = winners.get(k2);
      if(!cur) winners.set(k2, s);
      else if(s.loteId && !cur.loteId) winners.set(k2, s);
      else if(!s.loteId && cur.loteId) { /* mantém cur */ }
      else if((s.ts||0) > (cur.ts||0)) winners.set(k2, s);
    });
    // (Codex #42, 4ª revisão) o bipe FECHADO que o dedup tira (o pacote fechado de novo no dia): continua registro — ver fechadosFora.
    // (5ª revisão) A ORDEM: a proteção vai pro DISCO antes de ele sair da lista; se ela não gravar, ele NÃO sai (fica nos bipes, no disco
    // — dois fechados do mesmo pacote no dia, até a próxima sincronização tentar de novo): nunca a lista sem ele e a proteção só na memória
    const perderam = all.filter(s => s.tipo !== 'lote' && s.loteId && winners.get(s.etiqueta + '_' + s.date) !== s);
    const tirados = perderam.filter(s => !fechadosFora[scanIdOf(s)]);
    // (A196) o que já estava fora e mudou de lote (o de lá só reteve o pacote): a proteção passa a dizer o lote certo — DEPOIS de os bipes
    // gravarem (Codex #92): ele não sai da lista agora, então não há o que proteger antes; sem os bipes no disco, nada muda
    const mudaram = perderam.filter(s => fechadosFora[scanIdOf(s)] && String(fechadosFora[scanIdOf(s)].lote || '') !== String(s.loteId).slice(0, 80));
    const anotarFora = l => l.forEach(s => { fechadosFora[scanIdOf(s)] = { em: Date.now(), lote: String(s.loteId).slice(0, 80) }; });
    anotarFora(tirados);
    const ficam = new Set();
    if (tirados.length && !saveFechadosFora()) tirados.forEach(s => { delete fechadosFora[scanIdOf(s)]; ficam.add(s); });
    const scansAntes = sharedScans;
    sharedScans = all.filter(s => s.tipo==='lote' || winners.get(s.etiqueta+'_'+s.date)===s || ficam.has(s));
    const scansGravados = saveScansToDisk();      // só os scans mudaram
    // 19/12 (auditoria do Codex A215): os bipes que o disco recusou NÃO VALEM — antes ficavam na memória (os outros aparelhos os
    // recebiam, o lote "fechava") e a resposta era ok: o aparelho marcava o bipe como confirmado e parava de mandar; num
    // reinício ele sumia. Agora a memória volta pros bipes GRAVADOS — menos o bipe aberto que tem retirada guardada (a retirada
    // foi pro arquivo DELA, acima: é a mesma limpeza de quando o servidor sobe) — e a resposta é erro (abaixo).
    if (!scansGravados) sharedScans = scansAntes.filter(s => !(s && s.tipo !== 'lote' && !s.loteId && scansRetirados[scanIdOf(s)]));
    if (!scansGravados && tirados.length) {   // (Codex #92) os bipes não gravaram: ninguém saiu da lista — a proteção também volta
      tirados.forEach(s => { delete fechadosFora[scanIdOf(s)]; });
      saveFechadosFora();   // (se nem isto gravar, o índice ignora a proteção de bipe que está na lista: indiceDosFechados)
    }
    let trocaNaoGravou = false;
    if (scansGravados && mudaram.length) {
      const antesM = new Map(mudaram.map(s => [scanIdOf(s), fechadosFora[scanIdOf(s)]]));
      anotarFora(mudaram);
      trocaNaoGravou = !saveFechadosFora();
      if (trocaNaoGravou) antesM.forEach((x, id) => { fechadosFora[id] = x; });
    }
    if (scansGravados) reaplicarColetaAdiada();   // o bipe novo chegou depois do "coletado" dele (Codex #42) — só o bipe GRAVADO reaplica
    // A retirada só é confirmada ao aparelho DEPOIS de gravada no disco. A que não gravou não ficou nem na memória
    // (acima): quem mandou recebe erro e manda de novo no próximo envio — e o bipe dela continua aqui até lá.
    if (retiradaNaoGravou) return res.status(500).json({ ok: false, error: 'não consegui gravar a retirada — tente de novo' });
    // (A215) os bipes não foram pro disco: NADA deste envio é confirmado — nem os bipes (o aparelho os marcaria como recebidos),
    // nem as remoções, nem o recibo da retirada (ela está guardada; o aparelho manda de novo e recebe o recibo quando o disco
    // voltar). Vale pro aparelho com a tela antiga também: ele só confirma com a resposta 200.
    if (!scansGravados) {
      console.warn('⚠ sync/scans: os bipes NÃO foram pro disco — nada deste envio foi confirmado (o aparelho manda de novo)');
      return res.status(500).json({ ok: false, error: 'não consegui gravar os bipes — tente de novo' });
    }
    // (Codex #92) a troca de lote do bipe que já estava fora da lista não gravou: com o 200 o aparelho daria o bipe por recebido e, passados
    // os dias do reenvio, não o mandaria mais. Erro: ele manda de novo, e repetir não muda o que já foi gravado (os lotes, os bipes)
    if (trocaNaoGravou) return res.status(500).json({ ok: false, error: 'não consegui gravar a troca de lote — tente de novo' });
    if (novas.size || barrados) console.log('🔄 sync/scans: ' + (novas.size ? 'retirada(s) nova(s) guardada(s); ' : '') + barrados + ' cópia(s) de bipe retirado barrada(s)' + (comLoteBarrados.length ? ' (' + comLoteBarrados.length + ' com lote: o lote fechou sobre a cópia velha)' : ''));
    // (A203, Codex #56) O RECIBO DAS REMOÇÕES SÓ SAI DEPOIS DE OS BIPES IREM PRO DISCO. Com o recibo o aparelho PARA de mandar a
    // remoção; se a gravação falhou, ela valeu só na memória — um reinício devolveria o bipe e ninguém pediria de novo pra
    // tirar. Sem o recibo o aparelho manda de novo no próximo envio (e a gravação é tentada de novo). Vale pras duas listas:
    // `remocoes_atendidas` (as identidades) e `chaves_atendidas` (a lista antiga, por chave, que o aparelho esvazia ao receber).
    // (A215: daqui pra baixo os bipes ESTÃO no disco — o envio que não gravou já respondeu erro, sem recibo nenhum)
    const recibo = {};
    if (atendidas.length) recibo.remocoes_atendidas = atendidas;
    if (Array.isArray(removedKeys) && removedKeys.length) recibo.chaves_atendidas = true;
    if (reciboRetiradas.length) recibo.retiradas_recibo = reciboRetiradas;   // (A197) — a que o disco recusou já respondeu 500 acima
    // (A196) os bipes que já eram de outro lote, com o lote certo, e o cabeçalho corrigido dos que chegaram depois
    if (emOutroLote.length) {
      recibo.fechados_em_outro_lote = emOutroLote;
      recibo.lotes_corrigidos = [...lotesCorrigidos.values()].map(l => ({ tipo: 'lote', id: l.id, recusados: l.recusados, descontados: l.descontados || [] }));
      console.log('🔄 sync/scans: ' + emOutroLote.length + ' bipe(s) já estavam fechados em outro lote (vale o primeiro; o lote que chegou depois foi corrigido)');
    }
    const tarde = reciboRetiradas.filter(x => x.estado === 'fechado').length;
    if (tarde) console.log('🔄 sync/scans: ' + tarde + ' retirada(s) chegaram TARDE — o bipe já estava fechado num lote aqui (nada foi tirado; o aparelho avisa)');
    if (comLoteBarrados.length || Object.keys(recibo).length) return res.json(Object.assign({ ok: true }, comLoteBarrados.length ? { recusados_no_lote: comLoteBarrados } : {}, recibo));
  }
  res.json({ ok: true });
});

// ─── Upload de foto de scan ─────────────────────────────────────────────────
app.post('/photos/scan', requireAuth, async (req, res) => {
  const { key, photo } = req.body;
  if(!key || !photo) return res.status(400).json({ error: 'key e photo obrigatórios' });
  if(!chaveFotoValida(key)) return res.status(400).json({ error: 'chave da foto inválida' });
  // Devolve o RESULTADO REAL do upload (antes descartava e respondia ok sempre).
  // O cliente espera a url; sem ela ele achava que falhou e reenviava a foto 4x,
  // e no fim marcava como "perdida" mesmo quando o Supabase tinha salvado.
  const r = await supabaseUpload(key, photo);
  if (!r || !r.ok) return res.status(502).json({ ok: false, erro: 'falha ao salvar a foto no storage' });
  res.json({ ok: true, url: r.url || null, duravel: true });   // (A221) só chega aqui guardada no Supabase ou no disco
});

app.get('/photos/scan/:key', requireAuth, async (req, res) => {
  cookieFoto.dar(req, res, req.headers['x-session-token']);   // quem recebe o endereço da foto pode abri-la
  const photo = await supabaseGet(req.params.key);
  if(!photo) return res.status(404).json({ error: 'Foto não encontrada' });
  // o endereço da foto aqui no servidor (25/12, só com login) — ou a foto em si, a que ainda está no disco
  if(photo.startsWith(CAMINHO_FOTO)) return res.json({ url: photo });
  res.json({ photo });
});

// ─── A foto em si, só pra quem está logado (25/12) — o <img> das telas aponta pra cá ───
app.get(CAMINHO_FOTO + '/:key', async (req, res) => {
  if (parseUsers().length === 0) return res.status(503).json({ error: 'Login indisponível: usuários não configurados.' });
  if (!estaNaLista(cookieFoto.usuario(req)) && !verifyToken(req.headers['x-session-token'])) return res.status(401).json({ error: 'Sessão expirada.' });
  res.setHeader('Cache-Control', 'no-store');   // erro não fica guardado
  if (!chaveFotoValida(req.params.key)) return res.status(400).json({ error: 'chave da foto inválida' });
  // (Codex #79) o navegador guarda a foto, mas PERGUNTA a cada uso (no-cache): saiu do app, a pergunta volta 401 e a foto guardada não
  // aparece. Não é `no-store` porque o Histórico se redesenha a cada 30 s: a foto guardada há menos de 1 h responde 304, sem baixar de novo.
  const marca = /^(?:W\/)?"foto-(\d{13})"$/.exec(String(req.headers['if-none-match'] || '')), idade = marca ? Date.now() - Number(marca[1]) : -1;
  if (idade >= 0 && idade < 3600000) { res.setHeader('Cache-Control', 'private, no-cache'); res.setHeader('ETag', 'W/"foto-' + marca[1] + '"'); return res.status(304).end(); }
  const f = await bytesDaFoto(req.params.key, () => res.destroyed);
  if (res.destroyed) return;   // (a tela já saiu)
  if (!f.buf) return res.status(f.status).json({ error: f.status === 404 ? 'Foto não encontrada' : 'O depósito das fotos não respondeu' });
  const tipo = tipoDaFoto(f.buf);
  if (!tipo) return res.status(415).json({ error: 'O arquivo guardado não é uma imagem' });
  res.setHeader('Content-Type', tipo); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-cache'); res.setHeader('ETag', 'W/"foto-' + Date.now() + '"');
  res.end(f.buf);
});

// ─── Upload de fotos do veículo (lote) ─────────────────────────────────────
app.post('/photos/lote', requireAuth, async (req, res) => {
  const { loteId, fotos } = req.body;
  if(!loteId || !Array.isArray(fotos)) return res.status(400).json({ error: 'loteId e fotos obrigatórios' });
  if(!chaveFotoValida('lote_'+loteId+'_0')) return res.status(400).json({ error: 'loteId inválido' });
  // Confere cada upload e reporta o que falhou (antes respondia sucesso mesmo
  // se NENHUMA foto tivesse sido salva).
  let salvas = 0; const falhas = [];
  for(let idx = 0; idx < fotos.length; idx++) {
    if(!fotos[idx]) continue;
    const r = await supabaseUpload('lote_'+loteId+'_'+idx, fotos[idx]);
    if (r && r.ok) salvas++; else falhas.push(idx);
  }
  if (falhas.length) return res.status(502).json({ ok: false, salvas, falhas, erro: 'falha ao salvar foto(s) do lote' });
  res.json({ ok: true, count: salvas, duravel: true });
});

app.get('/photos/lote/:loteId/:idx', requireAuth, async (req, res) => {
  cookieFoto.dar(req, res, req.headers['x-session-token']);   // quem recebe o endereço da foto pode abri-la
  const key = 'lote_'+req.params.loteId+'_'+req.params.idx;
  const photo = await supabaseGet(key);
  if(!photo) return res.status(404).json({ error: 'Foto não encontrada' });
  if(photo.startsWith(CAMINHO_FOTO)) return res.json({ url: photo, photo });   // (`photo`: a tela antiga, ainda aberta num celular, só aceita `url` que começa com http)
  res.json({ photo });
});

// ═══ STARTUP ═══
loadTokensFromDisk();   // lê tokens do disco (fallback: env vars)
loadSharedFromDisk();   // lê packages e scans do disco
limparScansAntigos();   // remove scans antigos (evita OOM)
// Limpa scans antigos a cada 6 horas
setInterval(limparScansAntigos, 6 * 60 * 60 * 1000);

// Fila de despacho: retoma o que sobrou de um restart/deploy e retenta o que falhou
carregarPausa();
loadDespachoFila();
if (despachoFila.length) {
  console.log('♻ Retomando ' + despachoFila.length + ' despacho(s) pendente(s) do disco');
  setTimeout(processarFilaDespacho, 5000);
}
setInterval(processarFilaDespacho, 5 * 60 * 1000);

// ── PEDIDOS CANCELADOS NO BLING (28/11) ──────────────────────────────────────
// O dono: "se a NF for cancelada, pedido de venda tiver cancelado, status no bling
// cancelado, tinha q bloquear ou avisar na tela de expedição, antes de deixar fechar
// o lote, a entrega pro motorista."
// O pedido entra aqui em VERIFICADO e fica na lista do aparelho; se o marketplace
// cancela depois, o Bling muda a situação — mas o pacote continuava bipável.
// Esta lista é o que o app usa pra travar: os IDs dos pedidos que estão HOJE numa
// situação de cancelamento no Bling (vendas dos últimos 37 dias: os 30 que o app importa + folga).
// A regra é do PEDIDO: pedido ativo com nota nova (o conserto de endereço, em que
// a nota antiga é cancelada e sai outra) NÃO entra — ele não está cancelado.
//
// Custo no Bling: 1 leitura por situação de cancelamento, no máximo a cada 5 min,
// e SÓ enquanto algum aparelho está sincronizando (ninguém usando = zero chamadas).
// Falha, pausa por 429 ou lista incompleta NÃO limpam o que já se sabia: a lista
// anterior continua valendo até uma leitura completa substituí-la.
const CANCELADOS_RENOVA_MS = 5 * 60 * 1000;
// Codex #36: a janela é pela DATA DA VENDA, e o app importa pra expedição vendas de até 30 dias atrás (o pacote entra
// com a data de HOJE). Uma venda de 10 dias atrás, verificada hoje e cancelada depois, tem que aparecer — por isso
// 30 dias + uma semana de folga, e não a janela de 7 dias do sync.
const CANCELADOS_JANELA_DIAS = 37;
const CANCELADOS_PAGINAS_MAX = 10; // 37 dias de vendas: folga pra não cair em "lista incompleta"
let sitCancel = { ids: [], em: 0 };                       // situações de cancelamento (descobertas pelo nome; 12 h)
let cancelados = { ids: [], em: 0, tentou: 0, erro: null };  // em = última leitura COMPLETA
let canceladosRodando = false;
const BOOT_EM = Date.now();
const CANCELADOS_ESPERA_MAX_MS = 30 * 60 * 1000;
// A última leitura COMPLETA fica no disco: depois de um deploy o servidor já sobe sabendo
// quem está cancelado (a fila de despacho é retomada 5 s depois do boot).
const CANCELADOS_FILE = '/data/cancelados-bling.json';
function loadCancelados() {
  try {
    if (!fs.existsSync(CANCELADOS_FILE)) return;
    const d = JSON.parse(fs.readFileSync(CANCELADOS_FILE, 'utf8')) || {};
    const ids = Array.isArray(d.ids) ? d.ids.map(String).filter(x => /^[0-9]{1,20}$/.test(x)) : null;
    const em = Number(d.em);
    if (ids && em > 0 && em <= Date.now()) cancelados = { ids, em, tentou: 0, erro: null };
  } catch (e) { console.warn('⚠ Erro ao ler os cancelados guardados:', e.message); }
}
function saveCancelados() {
  const tmp = CANCELADOS_FILE + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify({ ids: cancelados.ids, em: cancelados.em })); fs.renameSync(tmp, CANCELADOS_FILE); }
  catch (e) { console.warn('⚠ Erro ao guardar os cancelados:', e.message); }
}
loadCancelados();

async function descobrirSitCancel() {
  if (sitCancel.ids.length && (Date.now() - sitCancel.em) < 12 * 3600 * 1000) return sitCancel.ids;
  // contorno por env, se um dia a descoberta pelo nome falhar: BLING_SIT_CANCELADO=12,34
  const fixo = String(process.env.BLING_SIT_CANCELADO || '').split(',').map(x => Number(x.trim())).filter(n => Number.isInteger(n) && n > 0);
  try {
    const rm = await blingFetch(BLING_BASE + '/situacoes/modulos');
    const mods = (rm.ok && (await rm.json()).data) || [];
    const modVenda = mods.find(m => /venda/i.test(String((m && (m.nome || m.descricao)) || '')));
    if (modVenda && modVenda.id) {
      const rs = await blingFetch(BLING_BASE + '/situacoes/modulos/' + modVenda.id);
      const sits = (rs.ok && (await rs.json()).data) || [];
      const ids = sits.filter(x => /cancel/i.test(String((x && (x.nome || x.descricao)) || ''))).map(x => Number(x.id)).filter(n => Number.isInteger(n) && n > 0);
      if (ids.length) { sitCancel = { ids, em: Date.now() }; console.log('🚫 Situações de cancelamento no Bling: ' + ids.join(', ')); return ids; }
    }
  } catch (e) { /* cai no contorno abaixo, se houver */ }
  if (fixo.length) { sitCancel = { ids: fixo, em: Date.now() }; return fixo; }
  return [];
}

function pedidoEstaCancelado(id) { return cancelados.ids.indexOf(String(id)) !== -1; }

// Uma leitura por vez; quem chama no meio de uma espera a MESMA (não devolve na hora
// com a lista velha).
let canceladosPromessa = null;
function atualizarCancelados() {
  if (canceladosPromessa) return canceladosPromessa;
  canceladosPromessa = lerCancelados().then(() => { canceladosPromessa = null; }, () => { canceladosPromessa = null; });
  return canceladosPromessa;
}
// Garante uma lista com no máximo `idadeMs` de idade, esperando no máximo `esperaMs`.
// NUNCA rejeita: se não deu, quem chamou segue com a lista que já existe.
function canceladosFrescos(idadeMs, esperaMs) {
  if (cancelados.em && (Date.now() - cancelados.em) < idadeMs) return Promise.resolve();
  return new Promise(resolve => {
    const t = setTimeout(resolve, esperaMs);
    atualizarCancelados().then(() => { clearTimeout(t); resolve(); });
  });
}

async function lerCancelados() {
  if (canceladosRodando) return;
  canceladosRodando = true;
  cancelados.tentou = Date.now();
  try {
    if (!accessToken) { cancelados.erro = 'sem token do Bling'; return; }
    if (blingPausado()) { cancelados.erro = 'Bling em pausa'; return; }
    const sids = await descobrirSitCancel();
    if (!sids.length) { cancelados.erro = 'não achei a situação de cancelamento no Bling'; return; }
    const fmt = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    // até AMANHÃ: com dataFinal = hoje o Bling omite as vendas do próprio dia
    const de = fmt(Date.now() - CANCELADOS_JANELA_DIAS * 86400000), ate = fmt(Date.now() + 86400000);
    const achados = new Set();
    for (const sid of sids) {
      for (let pag = 1; pag <= CANCELADOS_PAGINAS_MAX; pag++) {
        const r = await blingFetch(BLING_BASE + '/pedidos/vendas?idsSituacoes=' + sid + '&dataInicial=' + de + '&dataFinal=' + ate + '&limite=100&pagina=' + pag);
        const d = r.ok ? await r.json() : null;
        // página que não veio = lista INCOMPLETA: não substitui a que já temos
        if (!d || !Array.isArray(d.data)) { cancelados.erro = 'o Bling não devolveu a página ' + pag + ' da situação ' + sid + ' (' + r.status + ')'; return; }
        d.data.forEach(o => { if (o && o.id != null && /^[0-9]{1,20}$/.test(String(o.id))) achados.add(String(o.id)); });
        if (d.data.length < 100) break;
        if (pag === CANCELADOS_PAGINAS_MAX) { cancelados.erro = 'mais de ' + (CANCELADOS_PAGINAS_MAX * 100) + ' cancelados na situação ' + sid + ' — lista incompleta'; return; }
      }
    }
    cancelados = { ids: [...achados], em: Date.now(), tentou: Date.now(), erro: null };
    saveCancelados();
  } catch (e) {
    cancelados.erro = String((e && e.message) || e).slice(0, 160);
  } finally { canceladosRodando = false; }
}

// Chamado a cada /sync/data: renova em segundo plano se a última TENTATIVA tem mais
// de 5 min. Nunca segura a resposta do sync, e erro daqui não derruba ninguém.
function renovarCanceladosSePreciso() {
  if (canceladosRodando || (Date.now() - cancelados.tentou) < CANCELADOS_RENOVA_MS) return;
  atualizarCancelados().catch(() => {});
}

// ── CONSULTA: ESTE PEDIDO FOI EXPEDIDO? (28/11) ──────────────────────────────
// Pro checkout (Mover-Pedidos) perguntar, antes de tratar a nota de uma venda
// cancelada: "saiu do galpão?". Tudo é bipado aqui antes de ir pro motorista,
// então este é o registro mais forte que existe.
//   GET /info/expedido?ids=<id do pedido no Bling>[,<id>…]&k=ADMIN_KEY   (até 20)
//   → { ok, pedidos: { <id>: { conhecido, status, coletado, coletado_em, bipado, lote_fechado } } }
//   conhecido=false = o pedido nunca entrou na expedição (ou saiu da guarda de 45 dias).
//   13/12 (revisão do Codex de 13/12, item 2.3 — "O contrato atual confunde leitura da etiqueta com entrega
//   física"): `lote_fechado` — o lote de algum bipe deste pedido já FECHOU? true = foi num lote fechado;
//   false = está bipado, mas nenhum lote dele fechou (o pacote está no galpão, ou sendo carregado: ainda dá
//   pra tirar do lote); null = não há bipe. Campo novo, só soma: quem não o conhece segue lendo `bipado`.
//   `retido` — o pacote ficou no galpão com problema: pelo estado dele, ou pelo lote que o reteve (01/01/2027, GW04).
//   29/11: o pedido que SAIU DA LISTA ainda pendente (o Bling tira o cancelado de Verificado
//   e o app o remove) continua conhecido por 7 dias: status 'pendente', saiu_da_lista=true,
//   e `bipado` conferido do mesmo jeito. Sem isso, justo o cancelado virava "nunca vi".
// 18/12/2026 — A CHAVE QUE ESTE APP GUARDA DO MOVER-PEDIDOS AINDA BATE? (conferir-chaves.js) O dono, depois de trocar as
//   chaves entre os serviços: "Trm como ver se os totens q tem q ser iguais entre os serviços, estao corretos? Sem.mostrar
//   senha sem exportar nem nada. Só fazer um teste e dizer se tao ok ou nao" … "E o dos outros 2 serviços?". Pergunta ao
//   porteiro da cota do Bling (uma leitura; não pede vez, não chama o Bling) se a BLING_RITMO_KEY daqui é aceita lá e
//   responde pelo NOME da variável — nunca o valor. ADMIN_KEY.
app.get('/info/conferir-chaves', async (req, res) => {
  if (!adminOk(req)) return res.status(404).send('Not found');
  try { res.json(await require('./conferir-chaves').criar({ servico: 'girassol-checkout-coleta-transportadora-status-bling' }).conferir()); }
  catch (e) { res.status(500).json({ ok: false, erro: 'não consegui conferir' }); }
});

// Só leitura da memória (nenhuma chamada ao Bling). Sem dado de cliente.
app.get('/info/expedido', (req, res) => {
  if (!adminOk(req)) return res.status(404).send('Not found');
  const ids = String(req.query.ids || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!ids.length || ids.length > 20 || ids.some(x => !/^[0-9]{1,20}$/.test(x))) return res.status(400).json({ ok: false, erro: 'use ?ids=<id do pedido no Bling>[,<id>…] (até 20)' });
  // (19/12, A216) sem as retiradas lidas, um bipe retirado ainda pode estar na lista daqui: "foi bipado?" não tem resposta
  // confiável — quem pergunta (o Mover) trata o que não é 200 como "não sei"
  if (!retiradasDisponiveis()) return res.status(503).json({ ok: false, erro: 'o servidor não conseguiu ler as retiradas de bipe guardadas — sem resposta confiável agora; tente de novo', retiradas_indisponiveis: true });
  const pedidos = {};
  ids.forEach(id => {
    let p = sharedPackages.find(x => x && x.blingId != null && String(x.blingId) === id);
    let saiu = false;
    if (!p) {
      const s = pacotesSaidos[id];
      // só vale o registro inteiro e do próprio pedido; saiu pendente (é o único jeito de entrar lá)
      if (s && s.p && s.p.blingId != null && String(s.p.blingId) === id && s.em >= Date.now() - REMOVIDO_TTL) { p = { blingId: s.p.blingId, numero: s.p.numero, date: s.p.date, status: 'pendente' }; saiu = true; }
    }
    if (!p) { pedidos[id] = { conhecido: false, status: null, coletado: false, coletado_em: null, bipado: false, lote_fechado: null }; return; }
    // bipagem: casamento EXATO pelo número do pedido (nada de "contém")
    // (15/12 — item E2 da conferência do Codex: A200, A201) os bipes são os do CICLO do pacote (o dia dele: `ciclo`) — antes valia
    // qualquer bipe do histórico, e o lote fechado de ontem dizia "expedido" pro pedido que voltou pendente hoje. Os de antes ficam
    // contados (`bipes_de_antes`). Sem o dia do pacote e com bipe no histórico, não dá pra saber de que ciclo é: `vinculo_incerto`.
    // E o pacote com PROBLEMA (retido no galpão — o app desconta das entregas e não despacha, mas o bipe dele leva o id do lote) vem
    // `retido: true`: lote fechado não é entrega pra ele.
    const num = String(p.numero == null ? '' : p.numero), ciclo = typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : null;
    const todos = num ? sharedScans.filter(s => s && s.tipo !== 'lote' && String(s.numero == null ? '' : s.numero) === num) : [];
    const bipes = ciclo ? todos.filter(s => s.date === ciclo) : todos;
    pedidos[id] = { conhecido: true, status: p.status || null, coletado: p.status === 'coletado',
      coletado_em: (p.status === 'coletado' && p.colTs) ? new Date(p.colTs).toISOString() : null, bipado: bipes.length > 0,
      lote_fechado: bipes.length ? bipes.some(s => !!s.loteId) : null,
      retido: p.status === 'problema', ciclo, bipes_de_antes: todos.length - bipes.length };
    if (!ciclo && todos.length) pedidos[id].vinculo_incerto = true;
    // 01/01/2027 (auditoria do GPT, GW04) — O RETIDO APARECIA COMO EXPEDIDO. O fechamento manda o lote e o pacote em dois envios: entre um e
    // outro (ou com a rede caindo no meio) o pacote ainda está 'pendente' aqui e o bipe dele já tem o lote — "lote fechado" virava entrega, e
    // o aviso do cancelado sumia no Mover. O próprio lote diz quem ele RETEVE (`retidos`): vale a palavra dele, sem esperar o pacote. O pacote
    // que outro lote entregou não é retido. E o lote que não chegou aqui, ou o antigo que teve problema sem dizer de quem, não prova entrega:
    // `vinculo_incerto` (quem pergunta trata como "não sei"). O 'coletado' segue a regra dele: só pega aqui com o bipe fechado (coletaDoPedido).
    const fechados = p.status === 'pendente' ? bipes.filter(s => s.loteId) : [];
    if (fechados.length) {
      // (por volume: cada etiqueta do pedido. Ficou UM no galpao, o pedido nao saiu inteiro; o mesmo volume em dois lotes: entregou, entregou)
      const volumes = new Map();
      fechados.forEach(s => {
        const lote = sharedScans.find(l => l && l.tipo === 'lote' && String(l.id) === String(s.loteId)), r = reteve(lote, num, s.etiqueta);
        volumes.set(s.etiqueta, (volumes.get(s.etiqueta) || []).concat([r !== null ? r : lote && !(Number(lote.problemas) > 0) ? false : null]));
      });
      const diz = [...volumes.values()];
      if (diz.some(v => v.every(r => r === true))) pedidos[id].retido = true;
      else if (diz.some(v => !v.includes(false))) pedidos[id].vinculo_incerto = true;
    }
    if (saiu) pedidos[id].saiu_da_lista = true;
  });
  res.json({ ok: true, guarda_dias: 45, pacotes: sharedPackages.length, pedidos });
});

// ── BACKUP dos dados operacionais (protegido por ?k=ADMIN_KEY) ──────────────
// Baixa um JSON com packages + scans compartilhados (o conteúdo do disco /data).
// NÃO inclui os tokens do Bling (segredo — recuperáveis via re-autorização OAuth).
app.get('/admin/backup', (req, res) => {
  if(!adminOk(req)) return res.status(404).send('Not found');
  const hoje = new Date().toISOString().slice(0,10);
  res.setHeader('Content-Disposition', 'attachment; filename="backup-expedicao-'+hoje+'.json"');
  res.json({
    geradoEm: new Date().toISOString(),
    totalPackages: sharedPackages.length,
    totalScans: sharedScans.length,
    // A fila de despacho também vive só em /data — sem ela no backup, perder o
    // volume significaria perder os pedidos ainda não despachados.
    totalDespachoPendente: despachoFila.length,
    packages: sharedPackages,
    scans: sharedScans,
    despachoFila: despachoFila,
    despachoFalhas: despachoFalhas,
    // As lápides também vivem só em /data: sem elas no backup, uma restauração
    // traria de volta os pedidos que foram removidos de propósito.
    pacotesRemovidos: pacotesRemovidos,
    // 13/12: e as retiradas de bipe, pelo mesmo motivo.
    // (19/12, A216) as que não deram pra ler NÃO saem como "nenhuma": vai nulo e o aviso — um backup tirado nessa hora não
    // pode ser lido depois como "não havia retirada" (elas estão no arquivo do disco, que ninguém sobrescreve)
    scansRetirados: retiradasFalha ? null : scansRetirados,
    scansRetiradosIndisponiveis: !!retiradasFalha,
    // (Codex #42, 6ª revisão) e os bipes FECHADOS que o dedup tirou da lista: sem eles, o volume recuperado do backup recusava
    // no lote o bipe fechado aqui (o aparelho apagava o registro e descontava uma entrega válida) — ver fechadosFora.
    fechadosFora: fechadosFora,
    // 21/12 (auditoria do Codex A235 — "o backup operacional perde os pedidos que acabaram de sair da lista"): e os CÓDIGOS do
    // pacote pendente que saiu da lista (pacotesSaidos) — sem eles, o disco refeito do backup não reconhecia na bancada o
    // cancelado que já saiu (canceladosInfo) nem dizia ao Mover que ele esteve aqui (/info/expedido › saiu_da_lista). Vai como
    // está no disco ({ blingId: { em, p } }): o `em` original mantém o prazo (REMOVIDO_TTL) — restaurar não renova a validade. Só
    // códigos, nada de cliente (codigosDoPacote). Pra restaurar: o objeto vai inteiro pra /data/pacotes-saidos.json; o
    // loadSaidos descarta o que estiver fora do formato ou vencido.
    pacotesSaidos: pacotesSaidos
  });
});

app.listen(PORT, () => {
  console.log(`🚀 Servidor rodando na porta ${PORT}`);
  console.log(`🔐 Sessões: STATELESS (token assinado) — sobrevive a restart`);
  console.log(`📦 Client ID: ${CLIENT_ID ? '✓ configurado' : '✗ NÃO configurado'}`);
  console.log(`🔑 Access Token: ${accessToken ? '✓ presente' : '✗ ausente — acesse /callback'}`);
  console.log(`🔄 Refresh Token: ${refreshToken ? '✓ presente' : '✗ ausente'}`);
  console.log(`👥 Usuários: ${parseUsers().map(u => u.nome).join(', ')}`);
});
