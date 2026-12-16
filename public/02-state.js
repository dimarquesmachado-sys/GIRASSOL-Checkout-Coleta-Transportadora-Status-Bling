// ═══ STATE ═══
var packages = [], scans = [], sessionToken = '', currentUser = '';
var colSession = [], activeMkt = '';
var geracaoColeta = 0;   // PR #46 (Codex): troca a cada coleta fechada — a leitura guardada de uma coleta não é reaplicada em outra
// 16/12/2026 (auditoria do Codex A211: "Na virada de dia a tela registra entrega sem pedido para despachar"): o DIA da coleta
// aberta. Fica fixo do primeiro bipe ao fechamento — passar da meia-noite não muda o dia dos bipes que o lote fecha.
var colSessionDate = '';
var coletaTimeout = null; // Timer de inatividade (20 min)
var fotosVeiculo = [], problemaPkgs = [];
var _tirando_fotos = false; // Flag para impedir reset durante captura
var camStream = null, barcodeDetector = null, scanning = false, scanPaused = false;
var lastCode = '', lastCodeAt = 0;
var encerrandoParcial = false; // flag: encerramento parcial ativo
var lastPullAt = 0;        // timestamp do último pullFromBling
var diaSelectedDate = '';  // data selecionada na aba Dia ('' = hoje)
var histFilterDate = '';   // filtro ativo de data no histórico
var histFilterMkt  = '';   // filtro ativo de mkt no histórico
var histLoteAberto = '';
