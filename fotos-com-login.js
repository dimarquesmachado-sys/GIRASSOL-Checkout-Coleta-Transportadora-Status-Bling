'use strict';
/* fotos-com-login.js — 25/12/2026 — A FOTO DA ETIQUETA SÓ COM LOGIN (preparo pra fechar o depósito `expedicao`, que era público).
   O dono, depois de fechar o do Devoluções: "e não teria q fazer o mesmo no supabase do expedição tb?". A foto mostra nome e endereço
   do cliente, e as telas a abriam pelo endereço público do Supabase: quem tivesse o endereço via, sem login.

   Agora a tela pede `/photos/ver/<chave>` a este servidor, que busca no Supabase com a chave dele (ou no disco, a que ainda não subiu).
   O <img> não manda o cabeçalho da sessão (x-session-token); por isso o login vai também num COOKIE que só serve pra ver foto:
     · assinado com o segredo da sessão, mas de OUTRO jeito: não vale como sessão, nem a sessão vale como ele;
     · HttpOnly e SameSite=Strict, só no caminho /photos/ver, e vence junto com a sessão;
     · nasce no login, no /me (toda abertura do app) e quando a tela pede o endereço de uma foto: quem já estava logado não entra de novo.
       As rotas da operação (bipe, lote, despacho, sincronização) NÃO passam por aqui — ficam como sempre foram;
     · é DAQUELA sessão: saiu do app, os cookies dela deixam de valer, inclusive o de uma resposta que chegou depois do "Sair" (Codex #79). */
const crypto = require('crypto');
const NOME = 'exp_foto', CAMINHO = '/photos/ver';

function criar({ segredo, agora = Date.now }) {
  const assinar = (p) => crypto.createHmac('sha256', segredo).update('foto.' + p).digest('base64url');
  const igual = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  const daSessao = (tok) => crypto.createHash('sha256').update(String(tok)).digest('base64url').slice(0, 22);
  const sairam = new Map();   /* a sessão de quem saiu → quando ela venceria (só em memória: a resposta atrasada não sobrevive a um reinício) */
  /* → o usuário, ou null (sem cookie, mexido, vencido, ou de uma sessão que saiu) */
  function usuario(req) {
    const m = new RegExp('(?:^|;\\s*)' + NOME + '=([A-Za-z0-9_-]+)\\.([A-Za-z0-9_-]+)(?:;|$)').exec(String(req.headers.cookie || ''));
    if (!m || !igual(m[2], assinar(m[1]))) return null;
    try { const d = JSON.parse(Buffer.from(m[1], 'base64url').toString()); return d.exp > agora() && d.u && !sairam.has(d.s) ? d.u : null; } catch (e) { return null; }
  }
  const seguro = (req) => (req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? '; Secure' : '');
  /* sem o cookie falta a FOTO, nunca o login nem a resposta: erro aqui é dito no log e a rota segue */
  function dar(req, res, tok) {
    try {
      const { u, exp } = JSON.parse(Buffer.from(String(tok).split('.')[0], 'base64url').toString());   /* (o token já conferido por quem chama) */
      const p = Buffer.from(JSON.stringify({ u, exp, s: daSessao(tok) })).toString('base64url'), seg = Math.max(0, Math.floor((exp - agora()) / 1000));
      res.append('Set-Cookie', NOME + '=' + p + '.' + assinar(p) + '; Path=' + CAMINHO + '; Max-Age=' + seg + '; HttpOnly; SameSite=Strict' + seguro(req));
    } catch (e) { console.error('cookie da foto:', e.message); }
  }
  /* `tok`: a sessão que saiu, só se ela é de verdade (quem chama confere) */
  function tirar(req, res, tok) {
    try {
      for (const [k, exp] of sairam) if (exp <= agora()) sairam.delete(k);
      if (tok) sairam.set(daSessao(tok), JSON.parse(Buffer.from(String(tok).split('.')[0], 'base64url').toString()).exp);
      res.append('Set-Cookie', NOME + '=; Path=' + CAMINHO + '; Max-Age=0; HttpOnly; SameSite=Strict' + seguro(req));
    } catch (e) { console.error('cookie da foto:', e.message); }
  }
  return { usuario, dar, tirar };
}

/* os bytes dizem o que é: só imagem sai (o que não for imagem nunca é entregue como página deste endereço) */
function tipoDaFoto(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
module.exports = { criar, tipoDaFoto, CAMINHO };
