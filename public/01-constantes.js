// ═══ CONSTANTES ═══
var MKT = {
  ml:         {n:'Mercado Livre', cls:'c-ml',     icon:'🟡', dot:'#FFD400',              svcMatch:['mlivre','mercado envios','mercado_envios','olist']},
  shopee:     {n:'Shopee',        cls:'c-shopee', icon:'🟠', dot:'#FF1A1A',              svcMatch:['shopee']},
  amazon:     {n:'Amazon',        cls:'c-amazon', icon:'📦', dot:'#9AA0A6',              svcMatch:['amazon','dba']},
  magalu:     {n:'MAGALU',        cls:'c-magalu', icon:'🔵', dot:'#0A84FF',              svcMatch:['magalu','via varejo','magazine']},
  madeira:    {n:'Madeira Madeira',cls:'c-outro', icon:'🟧', dot:'#FFB366',              svcMatch:['madeira','madeiramadeira','madeira madeira','madeira nordeste']},
  tiktok:     {n:'TikTok',        cls:'c-tiktok', icon:'⚫', dot:'#000000', ring:true,   svcMatch:['tiktok']},
  melhorenvio:{n:'Melhor Envio',  cls:'c-outro',  icon:'📮', dot:'#7C5CFF',              svcMatch:['melhor envio','melhorenvio','loggi','jadlog','correios']},
  velozz:     {n:'Flex Velozz',   cls:'c-shopee', icon:'🏍', dot:'#FF1A1A',              svcMatch:['velozz']},
  lalamove:   {n:'Lalamove',      cls:'c-shopee', icon:'🛵', dot:'#FF7A00',              svcMatch:['lalamove']},
  flex:       {n:'⚡ FLEX',        cls:'c-rd',     icon:'⚡', dot:'#FF3B30', virtual:true},
  outro:      {n:'Outro',         cls:'c-outro',  icon:'📫', dot:'#8E8E93',              svcMatch:[]}
};
// 16/12/2026 (auditoria do Codex A222): a foto da etiqueta é gravada pela empresa (este app é o da Magazine Girassol)
var EMPRESA_FOTOS = 'girassol';
var LOJA_MAP = {'203146903':'ml','203583169':'shopee','203967708':'amazon','203262016':'magalu','205523707':'tiktok'};
var MKT_ORDER = ['ml','shopee','amazon','magalu','madeira','tiktok','melhorenvio','velozz','lalamove','outro'];
var ALWAYS_SHOW = ['melhorenvio','velozz','lalamove'];
// 'entrega direta' (12/08): a Shopee manda o serviço como
// "LogisticaShopee_Entrega Direta_203583169" — com UNDERLINE entre "Shopee" e
// "Entrega", então 'shopee entrega direta' nunca casava e os FLEX da Shopee
// caíam no card normal. 'entrega direta' cobre os dois formatos e não pega
// serviço comum (Shopee Xpress, Correios, Loggi, Amazon seguem normais).
var FLEX_KEYWORDS = ['mercado envios flex','entrega local','vapt','shopee entrega direta','entrega direta'];

// 26/12/2026 — O TEXTO DE FORA NÃO VIRA CÓDIGO. O nome do cliente, o nº do pedido na loja, o rastreio e a observação vêm de fora e entravam direto no
// HTML da tela: um nome escrito de propósito rodava com o login de quem está na coleta. Tudo o que entra em HTML passa por aqui:
//   esc(v)   — texto e atributo;   escJs(v) — o valor dentro de um onclick="f('…')" (o navegador desfaz o esc antes de rodar o código)
function esc(v){ return String(v==null?'':v).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
function escJs(v){ return String(v==null?'':v).replace(/[^0-9A-Za-z _.:\-]/g,function(c){ return '\\u'+('000'+c.charCodeAt(0).toString(16)).slice(-4); }); }
