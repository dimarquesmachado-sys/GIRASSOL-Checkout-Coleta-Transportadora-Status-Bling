# AGENTS.md — App de Expedição (Magazine Girassol)

Regras de contexto e de revisão para agentes automáticos (Codex).
**Responda as revisões em português do Brasil.**

## O que é este app

App web usado **todos os dias, ao vivo, no galpão** por estoquistas para:
bipar etiquetas dos pedidos (câmera do celular ou leitor), fechar lotes de
coleta, registrar fotos das etiquetas e do veículo, despachar os pedidos no
Bling e consultar o histórico.

Operação **desassistida**: o dono não está no país e o time depende do app
funcionando. Uma regressão aqui para a expedição do dia.

## Restrição nº 1 — NUNCA destruir registros

Bipagens (`scans`), pedidos (`packages`), fotos e histórico são **dados
operacionais e fiscais**. Nenhuma sugestão pode resultar em perda deles.

- Sincronização com o servidor é sempre **merge**, nunca sobrescrita.
- **O servidor só confirma o que foi pro disco** (19/12, A215): no `/sync/packages`
  e no `/sync/scans`, se a gravação da lista falhar a resposta é **erro (500)** e a
  memória volta pra última lista gravada (a mesma que um reinício traria; nos
  bipes, menos o aberto que tem retirada guardada) — nunca um 200 com o estado só
  na memória. O aparelho só confirma com o 200 (marca `_sv`, esvazia as filas):
  com o erro manda tudo de novo, e repetir o envio não duplica. Caminho novo que
  grave essas listas segue a mesma regra: grava, e só então vale e responde ok.
- **Retiradas que não deram pra ler não são "nenhuma retirada"** (19/12, A216):
  arquivo que **não existe** = primeira execução (tabela vazia); arquivo que
  **existe e não se lê** (erro de leitura, conteúdo que não é a tabela) deixa as
  retiradas **indisponíveis** (`retiradasFalha`): nada é gravado por cima dele, e
  tudo que depende delas **espera com 503** (`exigirRetiradas`: `/sync/data`,
  `/sync/packages`, `/sync/scans`, `/lote/validar`, `/despachar`; o plano B, a
  fila do despacho e o `/info/expedido` conferem `retiradasDisponiveis()`). A
  leitura é tentada de novo a cada pedido (uma vez por segundo no máximo): voltou,
  volta tudo sozinho e o bipe aberto com retirada guardada sai da memória. O
  `/health` diz (`retiradas_indisponiveis`) e o backup leva `null` + o aviso.
  Rota nova que decida algo pelas retiradas entra no mesmo portão.
- Remoção de um scan só é válida se for **registrada** (`registrarRemocaoScan`),
  senão o sync o ressuscita. Ela é da **identidade do bipe** (chave + `ts`), não
  da chave: vai no envio em `remocoes` até o servidor confirmar
  (`remocoes_atendidas`) e fica em `removedScanIds` pra cópia DESSE bipe não
  voltar pelo download. O bipe novo do mesmo pacote e minuto (outro `ts`) nunca
  é apagado por uma remoção antiga (A203). `removedKeys` (só a chave) é o que o
  aparelho com a tela antiga ainda manda — o servidor aceita, sem deixar a
  mesma chave tirar um bipe mais novo. O recibo das duas listas
  (`remocoes_atendidas`, `chaves_atendidas`) **só sai depois de os bipes irem
  pro disco**: sem recibo o aparelho manda de novo, e a chave antiga pendente
  continua barrando o bipe dela no download.
- Retirada feita por uma **pessoa** (cancelar a bipagem; "Tirei do carro" do
  pacote cancelado) é registrada **também** com `registrarRetiradaScan`: o
  servidor guarda a identidade do bipe (chave + `ts`) em
  `/data/scans-retirados.json` e a cópia velha dele, vinda de outro aparelho,
  não volta — nem depois de restart. A retirada vai pro disco **antes** de o
  bipe sair (com o resumo do que ele era); se o disco recusar, o bipe **fica**
  e o aparelho manda a retirada de novo. Limpeza **automática** (coleta parada
  25 min, trocar ou fechar o card) **não** usa isso, de propósito: um aparelho
  atrasado não pode apagar de vez o que outro está bipando agora. Bipe com
  `loteId` nunca é barrado nem apagado por retirada: lote fechado é registro.
  **A retirada vai NA HORA do toque** (19/12, A197): `publicarRetiradas` (12)
  manda só as identidades (`{ scans: [], retiradas }`, `keepalive`), sem esperar
  o envio de 30 s nem o download — não é a base do aparelho, é a retirada de UM
  bipe. A intenção fica em `retiradasScan` até o **recibo dela**
  (`retiradas_recibo`, um por identidade: `retirada` = guardada no disco;
  `fechado` = ESSE bipe já estava fechado num lote aqui, nada foi tirado, vai o
  lote; `invalida`): um 200 sem o recibo **não** larga a intenção, e ela vai de
  novo quando a tela ou a rede voltam, ao abrir o app e a cada ciclo. No
  `fechado` o aparelho desfaz a remoção dele (o registro volta pelo download) e
  guarda o aviso até o "Entendi" (`retiradasFechadas`). A tela diz o estado na
  etiqueta `retPend` do topo ("em envio", "confirmada", "já fechado").
  **O bipe é de UM lote só** (28/12, A196): vale o primeiro fechamento que chegou ao
  servidor. O lote que chega depois com o mesmo bipe continua registrado, mas perde
  o pacote (`recusados`/`descontados`, o `qtd` corrigido uma vez), e o aparelho
  recebe o vínculo certo: antes de fechar (`fechados`, no `/lote/validar`), na
  resposta do envio (`fechados_em_outro_lote` + `lotes_corrigidos`) e no download
  (`adotarLoteDoServidor`, 09). O pacote **continua coletado** — não é recusa. O
  despacho do segundo lote é a operação do primeiro (`loteDaEntrega`). Bipes de
  duas pessoas no mesmo pacote são a mesma entrega só quando cada um foi feito
  antes de o lote do outro fechar; bipado de novo depois é coleta nova. O lote que
  só **reteve** o pacote com problema (`retidos`, no cabeçalho) cede o bipe pro que
  entregou: ele não conta como "já fechado" nem na conferência nem no download (o
  pacote continua na coleta aberta que vai entregá-lo).
- Fotos de etiqueta vão para o Supabase e o base64 local é descartado depois;
  o upload tem retry — **não remover o retry**.
- Nada de "limpar", "resetar" ou "normalizar" dados existentes.

## Invariantes técnicos (quebrar = P1)

1. **Ordem dos módulos.** `public/01-*.js` … `12-*.js` são carregados nessa
   ordem pelo `index.html` e compartilham variáveis globais. Não renomear,
   não reordenar, não transformar em módulos ES.
2. **Sem build.** O deploy é copiar/colar arquivo no GitHub web UI → autodeploy
   no Render. Não sugerir bundler, transpilador, framework ou dependência npm
   no front-end.
3. **JS de navegador compatível** (o time usa iPhone/Safari e Android antigos).
   Preferir `var`/funções simples ao padrão do arquivo em volta.
4. **Datas.** `colT` é texto de exibição `"HH:MM"` — **nunca** usar em conta de
   tempo (`new Date(colT)` = Invalid Date). Para cálculo existe `colTs` (ms).
   Esse bug já derrubou os "Expedidos" do Resumo do Dia uma vez.
   **O estado do pacote anda junto (19/12, A219):** `status`, `date`, `colT`,
   `colTs` e `obs` são UMA versão — quem copia um, copia todos (a lista do Bling
   que remonta o pacote leva o `colTs` junto). No download, a versão que vale é
   decidida **uma vez** (12 › `versaoDoServidorVale`, a mesma régua do
   `mesclarPacote` do servidor: o dia mais novo; no mesmo dia o `colTs` mais
   novo; sem instante ou no empate, pendente < problema < coletado) e adotada
   inteira (`adotarVersaoDoServidor`). Completar NF, rastreio ou volumes nunca
   mexe no estado: o pacote devolvido a pendente não volta a coletado por uma
   resposta atrasada, e o pendente de hoje não vira coletado pela coleta de ontem.
5. **Casamento de código bipado é exato.** Nada de comparação por "contém" /
   substring entre números de pedido, NF, chave da DANFE ou nº de envio: dois
   pedidos diferentes podem casar e o pacote errado sai como despachado.
   (16/12, item E3) Vale pra todo identificador — rastreio, número da loja, chave da DANFE (nada de "os 13 últimos dígitos");
   zeros à esquerda de código só de dígitos podem ser ignorados. Os códigos extras de bipe (`codigosBip`) vêm só de campos de
   referência (rastreio/numeração, envio, número da loja), com o valor INTEIRO. Venda com mais de um volume (`qtdVolumes`)
   só entra na coleta com cada volume bipado (`volumes`); sem dar pra distinguir, com a conferência confirmada.
   **A coleta aberta é uma sessão (16/12, item E4):** a leitura que espera dados do Bling só volta na MESMA coleta
   (`geracaoColeta`, que `novaGeracaoColeta()` troca ao fechar/trocar/expirar, com o aviso de bipar de novo); toda saída
   MANUAL com bipes confirma (`confirmarDescarteColeta`: X, toque no card, troca de card); a coleta tem um dia só
   (`colSessionDate`) e cada entrega do lote precisa do pacote pendente E do bipe aberto dela; e só é download do
   `/sync/data` a resposta 2xx com as listas e o escopo (`respostaSyncValida`) — erro nunca liga `baseConfiavel`.
   O despacho do lote fecha GRAVADO no aparelho (`expv5_despachos_pendentes`, 09 › `guardarDespachoPendente`) antes do
   envio, sem prazo de validade; sem recibo 2xx do servidor é reenviado a cada sincronização (`retomarDespachosPendentes`,
   sem repetir o plano B). O recibo é o da FILA: o registro fica `recebido` e o pedido não volta pra "pendente" pela lista
   do Bling (05 › `despachoAguardando`) até a lista COMPLETA não trazê-lo em Verificado; enquanto isso, ele entra na
   reconciliação com o lote e o bipe dele, e o "já despachado"/recusado/`invalidados` da resposta sai do registro. A
   proteção vale também sem o pacote no cache (podado pelo SYNC_DIAS), no pull geral e no do card, e o pendente que o
   download traz pro pedido guardado fica coletado (09 › `protegerDespachosGuardados`, com a marca `protegidoDespacho`; o
   invalidado/expirado volta pendente — `liberarProtegidos`). O servidor não reenfileira lote fechado antes da poda dos
   recibos (`loteSemRecibo`, marca `recibosPodadosAte` no disco): vai em `expirados` e o aparelho avisa pra conferir no Bling.
   **Fotos (16/12, item E4):** toda foto (etiqueta e veículo) entra na fila do aparelho (IndexedDB, 12 › `uploadScanPhoto` /
   `uploadLotePhotos` / `enviarFotosPendentes`) antes do envio e só sai com o `ok` do servidor; o servidor só responde `ok`
   com a foto no Supabase ou no disco (`/data/fotos-pendentes`, reenviada ao Supabase em segundo plano) — nunca só na memória.
   (21/12, A223) Não há mais mapa de fotos na memória do servidor: com o Supabase fora a foto fica SÓ no disco (a única cópia,
   nunca descartada); o primeiro envio que dá certo puxa o reenvio do disco, em rodadas seguidas até esvaziar (só enquanto as
   fotos enviadas SAEM do disco — com a exclusão recusada, espera o reenvio periódico); e o `/health`
   mostra a fila (`fotos_pendentes`: quantas e desde quando). O envio ao Supabase tem prazo (`FOTO_SUPABASE_PRAZO_MS`).
   A foto da etiqueta é gravada pela empresa e pela identidade do bipe (`photoKey`, `chaveFotoDoBipe`), e o histórico abre a
   foto do bipe clicado (`verFotoScan(et, sid)`); o bipe antigo, sem `photoKey`, usa a chave de antes (etiqueta + dia).
6. **Versão.** Toda mudança visual/front deve subir o marcador de versão no
   `index.html` (padrão `v16/06-x`), senão o navegador do galpão serve cache
   velho.

## Produto em mais de um volume (21/12/2026 — regra nova, ainda não feita aqui)

O GH1T (guincho) vem em **2 caixas com o mesmo EAN**. O dono decidiu: continua **1 SKU no Bling** (um custo, um estoque); o volume
1 é o código de sempre (EAN) e **do 2º em diante o código é `SKU-parteN`** (`GH1T-parte2`…), impresso numa etiqueta nossa (ou já
vindo do fornecedor na caixa). Quantos volumes cada produto tem fica no Mover-Pedidos (o campo **Volumes** do cadastro do Bling
entra sozinho; o admin marca por cima) — a regra inteira e o estado de cada app:
https://github.com/dimarquesmachado-sys/Mover-Pedidos-Aguardando-x-Atendido/blob/main/docs/PRODUTO-VOLUMES.md

- **Não é o mesmo que a venda com mais de um volume** (`qtdVolumes`, a etiqueta do marketplace por volume — já tratada aqui).
  Este é o PRODUTO que vem em caixas: a conferência que bipar produto tem que esperar o EAN **e** o `SKU-parteN` de cada volume.
- Ler os volumes do produto pela busca do Mover-Pedidos (`/buscar-produto`: `volumes`, e `parte` quando o código é `SKU-parteN`) —
  nunca copiar a regra. `volumes: null` = não se sabe: não conferir como se fosse 1.
- O volume 2 bipado não soma unidade nem custo: é o mesmo produto.
- **Uma foto por volume (21/12/2026, o dono: "2 fotos … pro pedido com 2 volumes. 3 fotos se forem 3 volumes, do mesmo pedido").**
  Na coleta, o pedido com `qtdVolumes` > 1 só entra com **cada volume bipado pela câmera, com a foto** (o digitado não conta). A
  foto dos volumes antes do último sobe na hora, com chave própria, e as chaves vão no bipe (`fotosVolumes`); a do último é a
  `photo` do bipe. A câmera pausa 3 s entre um volume e outro. A foto do bipe mostra as outras (`public/08-scan-etiquetas.js`,
  `conferirVolumes`; teste em `test/bipe-exato-volumes.test.js`).

- **As caixas do pedido pelo produto (22/12/2026).** O pedido de 1 GH1T (2 caixas) pode vir do Bling com 1 volume, e a lista de
  pedidos do Bling não traz os itens. Quem lê os itens é o checkout do Mover-Pedidos, que anota as caixas de cada pedido; aqui o
  servidor só consulta (`caixas-do-pedido.js`: `GET <BLING_RITMO_URL>/servico/pedidos-volumes`, com a `BLING_RITMO_KEY` no header —
  a mesma do porteiro, nenhuma variável nova) e a LISTA e o DETALHE do pedido que passam pelo proxy saem com
  `transporte.quantidadeVolumes` = o maior entre o Bling e as caixas (nunca diminui). O app não muda: pede um bipe com foto por
  volume. Sem conseguir consultar: vale a última lista lida, e o `/health` diz (`caixas_dos_pedidos.erro`); sem nenhuma lista, o
  pedido segue como o Bling disse. Teste: `test/caixas-do-pedido.test.js`.

## Segurança (esperado, não regredir)

- Rotas de diagnóstico/admin exigem a `ADMIN_KEY` (helper `adminOk`: no header
  `x-admin-key` ou em `?k=`) e respondem **404** sem a chave. Rotas abertas devem ser apenas: `/`,
  `/health`, `/login`, `/logout` e o callback de OAuth.
- Sessão é token assinado (HMAC com `SESSION_SECRET`), sem estado em memória —
  precisa sobreviver a restart do Render.
- Segredos vivem em variáveis de ambiente (`SESSION_SECRET`, `ADMIN_KEY`,
  `USERS`, tokens do Bling). Nenhum valor real no código; valor padrão em
  código é aceitável **apenas** se o efeito prático for desligar o recurso.
- Sinalizar qualquer rota que devolva token, credencial ou dado de cliente sem
  autenticação.
- **Nenhum segredo sai, nem com autenticação** (17/12/2026 — o dono: "Jamais pode
  entregar a admin key ou outras senhas"): resposta e log não levam chave, senha
  nem token. A rede da saída (`saida-sem-segredo.js`, a mesma dos outros serviços)
  troca por asteriscos o que escapar; `test/segredos-nao-saem.test.js` prova.
  Rota nova não devolve o que veio na URL nem monta link com a chave.
- **A rede não pode virar oráculo** (Codex, 17/12/2026): quem pede escolhe parte do
  que volta (o 404 repete o caminho). Na resposta, a rede só procura VALOR de
  segredo com 16+ caracteres — nunca começo de chave, nunca senha de usuário — e
  cobre a chave que a própria requisição trouxe seja ela qual for. Mudança na
  peça mantém isso: resposta igual pro palpite certo e pro errado.

## Integrações

- **Bling v3** é a fonte dos pedidos e o destino do despacho.
  Situações usadas: Verificado = `24`, Despachados = `743515`.
- **Antes do PATCH de despacho** lê-se a situação de AGORA do pedido no Bling
  (`situacaoDoPedidoNoBling`), e a regra é **uma só** (`oQueFazerComOPedido`)
  pros dois caminhos que mudam o pedido pra Despachado: a fila
  (`processarFilaDespacho`) e o plano B do app, que passa pelo proxy
  (`vetoDoDespachoPeloApp`). Só sai de **Verificado**: o cancelado é recusado;
  em outra situação (o Mover reabriu) o despacho antigo perde a validade e fica
  registrado nas desistências; já em Despachado, resolvido sem repetir; **sem
  conseguir ler — erro, corpo ilegível ou resposta sem a situação — fica
  pendente**: nunca "despacha e vê depois". A lista de cancelados continua (é
  ela que trava o bipe e o lote no app), mas não decide o despacho sozinha.
- **O despacho invalidado não renasce sozinho**: a reconciliação do app (o
  pedido "coletado" hoje que o Bling mostra em Verificado) vai marcada
  (`reconciliacao`) e diz o `lote` da coleta (o do bipe de hoje). O servidor
  (`reconciliacaoBarrada`) não reenfileira a do lote cujo despacho foi
  invalidado, nem a que não dá pra saber de que lote é (veio sem o lote, ou o
  registro aberto da invalidação não guardou o dele). Só uma coleta **nova**
  despacha: o fechamento de um lote (que manda sem a marca) ou a reconciliação
  de **outro** lote — sem ela, a coleta nova cujo `/despachar` falhou ficava sem
  reenvio. Caminho novo que mande pedido pro despacho tem que dizer qual dos
  dois é, e o lote.
- **Cada despacho é de um lote**: o fechamento manda o `lote` dele (no
  `/despachar` e no plano B); a entrada da fila e o registro da invalidação
  guardam os lotes. A operação invalidada não volta por caminho nenhum
  (`operacaoInvalidada`): nem o plano B do mesmo lote, nem o envio repetido,
  nem uma entrada que tenha ficado na fila — e a recusa do plano B tira da fila
  a entrada do mesmo pedido, na mesma gravação.
- **Cancelado e retido não viram expedidos** (15/12, item E2): a recusa por
  **cancelamento** (pela leitura do pedido ou pela lista) também gruda na
  operação, como a invalidação — guarda os lotes e só vale gravada; o mesmo
  lote não volta por caminho nenhum. O `/info/expedido` lê só os bipes do
  **ciclo** do pacote (o dia dele: `ciclo`; os de antes em `bipes_de_antes`;
  sem o dia e com bipe no histórico, `vinculo_incerto`) e diz `retido: true`
  pro pacote com problema — lote fechado não é entrega pra ele. Na coleta
  restaurada, o bipe do pacote que saiu da lista trava o fechamento (pelo
  código dos cancelados que saíram, ou sem identificação: confira).
- **Só a coleta de agora despacha** (15/12, item E1 da conferência do Codex):
  o "coletado" de um pacote só pega no servidor com o bipe dele **fechado
  num lote** (senão espera o bipe, em `coletaAdiada` — gravada em
  `/data/coletas-adiadas.json` antes de responder); a reconciliação de um
  pacote que o servidor conhece só passa com ele coletado e esse bipe fechado
  aqui (`coletaDoPedido`) — e o lote dela é o desse bipe. Todo despacho feito
  (o PATCH, ou o pedido já em Despachado) deixa um **recibo** da operação
  (pedido + lote + bipe): a mesma operação não sai de novo por caminho nenhum
  (`operacaoConcluida`), nem com o pedido reaberto no mesmo dia; coleta nova
  (outro lote) tem o recibo dela. As decisões (desistências, invalidações e
  recibos) vão também pra `/data/despacho-decisoes.json`, com a geração (e o
  `.bak` da fila é sempre a geração anterior — sem guardá-lo, a gravação falha): a
  fila recuperada do `.bak` não traz de volta o que uma decisão já consumiu,
  e sem as decisões a entrada recuperada fica `duvidosa` (não despacha
  sozinha). A baixa de um pacote por ausência em Verificado não apaga o que
  o servidor tem coletado, com problema ou com bipe fechado.
- **Um caminho por vez em cada pedido**: a fila e o plano B leem o pedido e só
  depois mudam; o pedido que um está lendo/mudando é dele até decidir
  (`despachoNaFila`, `despachoNoProxy`). A fila pula o que está com o plano B
  (fica pra próxima rodada); o plano B responde 503 "tente de novo" pro que
  está com a fila ou com outro plano B — sem ler, sem registrar, sem mudar.
  Caminho novo que leia o pedido pra decidir o despacho entra na mesma trava.
- **Não há mudança em massa pra Despachado** (19/12, A224): a rotina de
  migração de julho (`/admin/migrar-verificados`, que mandava todo pedido em
  Verificado pra Despachado sem ler o pedido, sem lote e sem bipe) foi
  **aposentada** — as rotas só respondem isso (410) e não falam com o Bling.
  Despacho só pela coleta (a fila e o plano B). Não recriar atalho que mude
  situação de pedido fora da decisão comum (`oQueFazerComOPedido`).
- **Toda lista do Bling é validada pedido a pedido** (19/12, A226): a busca do
  cartão (05 › `pullFromBlingMkt`) só aceita o pedido que ESTÁ em Verificado
  (`situacao.id` 24) e é da loja do cartão — o filtro da URL não basta (a venda
  cancelada que vier na resposta não vira pacote). Os IDs mandados ao servidor
  são os da resposta validada; a página que veio cheia não vai como lista
  confirmada (`syncToServer(false)`); e erro na busca é dito na tela.
  **A confirmação é do tamanho da lista** (Codex #62): a busca de UM cartão e o
  "adicionar" de UM pedido vão como lista **parcial** (`syncToServer(true, true)`
  → `parcial: true` no envio): sem a fila global de remoções (`pkgsRemovidos`
  fica guardada pra busca geral completa), e o servidor (`/sync/packages`) só
  trata como confirmado pelo Bling os pedidos que ela trouxe (`idsBling`) — o
  resto da carga entra como num envio comum, e remoção nenhuma é aplicada.
  Caminho novo que confirme com uma lista que não é a de Verificado inteira
  manda a marca.
- **Resposta sem dados não é "lista vazia"** (19/12, A227): cada página da busca
  geral é LIDA antes de valer (05 › `lerPaginaDoBling`): o corpo tem que ser a
  lista (`data` é uma lista) e cada pedido tem que trazer `id` e `situacao.id`.
  Página que não vale — erro HTTP, corpo ilegível, objeto de erro com 200, pedido
  sem identificador — é **leitura incompleta**: o que veio inteiro entra, quem
  não veio **não é removido**, nada vai como confirmado pelo Bling
  (`syncToServer(false)`), e a tela avisa. Só `data: []` de verdade confirma que
  não há pedido em Verificado; o teto de páginas continua sem confirmar. No
  servidor, o proxy não troca mais o corpo ilegível de uma LEITURA por `{}` com o
  status do Bling: sai **502** (`resposta_ilegivel`); o despacho (resposta sem
  corpo) fica como era.
- **A confirmação e os IDs vêm da mesma consulta** (19/12, A228): quem confirma
  entrega a lista que o Bling devolveu NAQUELA consulta —
  `syncToServer(confirmado, parcial, idsDaConsulta)` (12). Não há mais a variável
  solta (`ultimosIdsBling`): a busca que vinha vazia de verdade mandava a remoção
  do último pendente junto com os IDs da busca anterior, o servidor ficava com a
  confirmação e o download trazia o pedido de volta. A lista vazia vai como
  `[]`; confirmação sem a lista **não é confirmação** (vai como envio comum, sem
  remoção); o envio comum não leva lista. A busca vazia concluída também leva a
  remoção que ainda está na fila (o envio dela falhou). Caminho novo que
  confirme passa a lista da consulta dele.
- **A nota/etiqueta que o Bling trocou não volta** (20/12, A230): toda leitura do
  Bling (lista, cartão, detalhe) entra no pacote por `refsAplicarLeitura` (05):
  campo **omitido** fica como estava; o **mesmo** valor (régua do bipe) não muda
  nada; **outro** valor é substituição — vale o lido, e o anterior sai da leitura
  ativa e vai pro histórico do pacote (`refsSuperadas`: NF, chave, rastreio e os
  códigos da etiqueta anterior). A nota é número + chave juntos (a trocada sem
  chave fica `nfIncompleta` e entra na busca complementar). O bipe não casa com
  referência superada (08). No download e no servidor (`refsMesclar` — o MESMO
  bloco em 05 e no `server.js`, conferido letra por letra pelo teste) a superada
  não volta e a cópia velha de outro aparelho não desfaz a troca; sem histórico,
  é como era. Caminho novo que grave NF/chave/rastreio lidos do Bling usa a peça.
- **A escolha manual do Magalu conclui a MESMA leitura, uma vez** (20/12, A212):
  o QR do Magalu sem pedido que case abre a escolha (08 › `showMagaluPicker`), que
  guarda a leitura (`magaluEscolha`: código, foto, coleta e card). O toque no
  pedido (`selectMagaluPkg`) confere de novo a coleta, o card e o pedido
  (pendente, Magalu, sem outro rastreio, fora da coleta, não cancelado), associa
  o rastreio e passa pela leitura com a foto original — a trava de 2 s contra a
  mesma leitura não engole a conclusão. Cancelar descarta; o 2º toque não faz nada.
- **A trava das fotos do veículo é do ciclo da câmera** (20/12, A213):
  `_tirando_fotos` (impede trocar de card) liga quando a câmera abre e desliga em
  `fecharCameraVeiculo` — o ✕, a 3ª foto, ou o fim da coleta (`closeColeta`
  fecha a câmera). Antes só a 3ª foto desligava: fechar antes, ou a coleta
  expirar, travava o próximo card sem aviso. As fotos tiradas ficam pra mesma
  coleta; com a câmera aberta, trocar de card avisa.
- **"Todos coletados" só com todos coletados** (20/12, A214): os cards dos
  marketplaces e o do FLEX contam pela mesma régua da aba Dia (06 ›
  `contagemDoCard`: coletado, problema, pendente pelo status). O card só fica
  verde e diz "✓ todos coletados" com TODOS coletados; com problema ele diz
  quantos (`textoDoCard`: "2 col · 1 prob"), e não fica verde.
- NF do pedido (A231): `nfDoPedido` devolve `null` só quando o Bling respondeu O PRÓPRIO pedido sem nota vinculada (a espera de 2 h); consulta ilegível, sem `data`, de outro pedido ou a nota por id falhando = `{ erro: true }` (sem espera, tenta de novo dentro do orçamento); nota vinculada sem número = `{ incompleta: true }` (espera curta, `NF_COOLDOWN_INCOMPLETA`). O teste é `test/nf-consulta-falha.test.js`.
- Despacho (A232): `situacaoDoPedidoNoBling` só decide pela resposta DO PRÓPRIO pedido — outro id ou sem id = `lida:false`, temporário, com o motivo (pendente na fila e 503 no plano B, sem o PATCH). O teste é `test/despacho-outro-pedido.test.js`.
- Detalhe compartilhado (A233): a busca automática pede o detalhe com `?compartilhar=1` (e `&lacuna=1` se falta rastreio, NF ou o número da venda ML); o servidor divide a resposta entre os aparelhos (`detalheCompartilhado`: 8 min, 1 min com lacuna, uma consulta por pedido mesmo com pedidos juntos; só guarda resposta boa do próprio pedido). O completar do bipe, a busca do rastreio que falta e o despacho leem o Bling na hora. O teste é `test/detalhe-compartilhado.test.js`.
- Histórico (A234): o bipe entra no lote pelo `loteId`; o horário só deduz no REGISTRO ANTIGO identificado (`loteLegado`: sem `vinculo`, sem recusa, `qtd`>0, nenhum bipe ligado), com "~" e o aviso, e só pega bipe sem lote; o lote novo nasce com `vinculo:1`; o bipe que não aparece em nenhum lote mostrado vai pra seção "sem lote" mesmo com lotes no dia. O teste é `test/historico-bipe-aberto.test.js`.
- Backup (A235): o `/admin/backup` leva `pacotesSaidos` como está no disco (`{ blingId: { em, p } }`, só códigos) — restaurar = gravar em `/data/pacotes-saidos.json`; o `em` original mantém o prazo (7 dias) e o `loadSaidos` descarta o torto ou vencido. O teste é `test/backup-pacotes-saidos.test.js`.
- Marketplaces: Mercado Livre, Shopee, Magalu, Amazon, TikTok, Madeira Madeira.
- Supabase Storage guarda as fotos (bucket `expedicao`). **A foto só abre com login (25/12):** as telas pedem `/photos/ver/<chave>` ao servidor
  (`fotos-com-login.js`: o cookie `exp_foto`, que só serve pra isso), que lê o Supabase com a chave dele — nenhuma tela usa o endereço público
  (`enderecoDaFoto` troca o que está gravado nos bipes antigos). O bucket pode ficar privado. Teste: `test/foto-so-com-login.test.js`.
- Chamadas ao Bling precisam tolerar 429/expiração de token com retry e
  renovação — o app roda sozinho o dia todo.

## Como quero a revisão

- Prioridade: **integridade dos dados > segurança > confiabilidade operacional
  > qualidade de código**.
- Trate como **P1**: perda/sobrescrita de registro, remoção de autenticação de
  rota, quebra da ordem dos módulos, conta de tempo em cima de `colT`,
  casamento de bipagem não exato, falta do bump de versão.
- Além dos P0/P1, **liste também melhorias e riscos médios num resumo à
  parte** — mesmo que não bloqueiem o merge.
- Ao propor mudança, prefira a alteração mínima e localizada. Se algo exigir
  reescrita grande, descreva o risco e o ganho em vez de já reescrever.
