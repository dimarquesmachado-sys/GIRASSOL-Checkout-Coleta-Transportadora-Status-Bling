'use strict';
/* corpo-so-com-login.js — CORPO GRANDE SÓ DE QUEM ESTÁ LOGADO (26/12/2026, check de segurança pedido pelo dono).

   O servidor lia o corpo do envio (até 50 MB) ANTES de saber quem pedia. Medido com o server.js de verdade, sem login nenhum: 12 envios de
   40 MB ao mesmo tempo levaram a memória de 60 pra 1.034 MB — no Render o serviço cai, e a expedição para.

     · logado (a mesma sessão que as rotas conferem): nada muda, até 50 MB — a sincronização e as fotos passam por aqui;
     · sem login: até 256 KB (o login tem poucas letras). Maior que isso, o corpo é jogado fora conforme chega, sem guardar, e o pedido segue
       SEM corpo: quem responde é a rota, com o que ela já respondia — o aparelho com a sessão vencida continua recebendo "Sessão expirada"
       (401) e voltando pro login, em vez de um erro que a tela não conhece.

   criar(express, { logado(req) → bool }) → middleware, no lugar dos dois leitores de corpo. */
const LOGADO = '50mb', SEM_LOGIN = 256 * 1024;

function criar(express, { logado }) {
  const leitores = (limite) => [express.json({ limit: limite }), express.urlencoded({ limit: limite, extended: true })];
  const deQuemEntrou = leitores(LOGADO), deFora = leitores(SEM_LOGIN);
  const ler = (dois, req, res, next) => dois[0](req, res, (e) => (e ? next(e) : dois[1](req, res, next)));

  return function corpoSoComLogin(req, res, next) {
    if (logado(req)) return ler(deQuemEntrou, req, res, next);
    const semCorpo = () => {   // recebe o que falta, joga fora, e segue sem corpo
      req.body = {};
      if (req.complete || req.readableEnded) return next();
      req.on('error', () => { /* desistiu no meio: não há a quem responder */ });
      req.on('end', () => next());
      req.resume();
    };
    if (Number(req.headers['content-length']) > SEM_LOGIN) return semCorpo();
    // sem tamanho anunciado (em pedaços) ou comprimido: só se descobre lendo — passou do limite, vale o mesmo (Codex #88)
    return ler(deFora, req, res, (e) => (e && e.type === 'entity.too.large' ? semCorpo() : next(e)));
  };
}

module.exports = { criar, SEM_LOGIN };
