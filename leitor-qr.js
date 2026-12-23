/* Power Fitness - Leitor de QR da recepcao (pagina leitor-qr.html)
   VERSAO DE TESTE: confere o QR e mostra quem e. NAO libera a catraca.
   Aceita: camera (jsQR) e leitor USB de QR (digita o codigo e aperta Enter). */
(function () {
  "use strict";
  var CFG = window.CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var REGEX_TOKEN = /^PF1[0-9a-fA-F]{20}$/;

  var sb = null, stream = null, pausado = false, laco = null;
  var recentes = [], vistosCamera = {}, qrHoje = 0, fotoUrl = null, tReset = null;

  // ------------------------------------------------------------ util
  function dataBR(iso) {
    if (!iso) return "—";
    var p = String(iso).slice(0, 10).split("-");
    return p.length === 3 ? p[2] + "/" + p[1] + "/" + p[0] : "—";
  }
  function hora(d) { return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); }
  function quando(iso) {
    if (!iso) return "Primeira vez";
    var d = new Date(iso), h = new Date();
    var mesmoDia = d.toDateString() === h.toDateString();
    return mesmoDia ? "Hoje, " + hora(d) : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) + " " + hora(d);
  }
  function iniciais(nome) {
    var p = String(nome || "").trim().split(/\s+/).filter(Boolean);
    return p.length ? (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase() : "?";
  }
  function primeiroNome(nome) { return String(nome || "").trim().split(/\s+/)[0] || ""; }

  var audioCtx = null;
  function bip(tipo) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      var notas = tipo === "ok" ? [[880, 0, .12], [1320, .13, .16]] : tipo === "warn" ? [[600, 0, .2]] : [[300, 0, .18], [220, .2, .25]];
      notas.forEach(function (n) {
        var o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.frequency.value = n[0]; o.type = "sine"; g.gain.value = .15;
        o.connect(g); g.connect(audioCtx.destination);
        o.start(audioCtx.currentTime + n[1]); o.stop(audioCtx.currentTime + n[1] + n[2]);
      });
    } catch (e) {}
  }

  // ------------------------------------------------------------ login
  function erroLogin(msg) { var e = $("login-erro"); e.textContent = msg; e.hidden = !msg; }
  async function entrar(ev) {
    ev.preventDefault(); erroLogin("");
    var r = await sb.auth.signInWithPassword({ email: $("email").value.trim(), password: $("senha").value });
    if (r.error) { erroLogin("E-mail ou senha incorretos."); return; }
    abrirApp();
  }
  async function sair() {
    pararCamera();
    await sb.auth.signOut();
    $("app").hidden = true; $("login").hidden = false;
  }

  // ------------------------------------------------------------ resultado na tela
  function limparFicha() {
    $("c-nome").textContent = "—"; ["c-cod", "c-plano", "c-venc", "c-ult", "c-trein"].forEach(function (i) { $(i).textContent = "—"; });
    var f = $("foto"); f.innerHTML = ""; f.textContent = "?"; $("c-nome").dataset.id = "";
    if (fotoUrl) { URL.revokeObjectURL(fotoUrl); fotoUrl = null; }
  }
  function ocioso() {
    var f = $("faixa"); f.className = "faixa neutro";
    $("r-titulo").textContent = "Aguardando leitura";
    $("r-sub").textContent = "Aproxime o QR do cliente";
    limparFicha();
  }
  async function carregarFoto(id) {
    try {
      var r = await sb.storage.from("fotos-clientes").download(id + ".jpg");
      if (r.error || !r.data) return;
      if (String($("c-nome").dataset.id) !== String(id)) return;   // ja trocou de cliente
      if (fotoUrl) URL.revokeObjectURL(fotoUrl);
      fotoUrl = URL.createObjectURL(r.data);
      var img = document.createElement("img"); img.alt = ""; img.src = fotoUrl;
      var f = $("foto"); f.textContent = ""; f.appendChild(img);
    } catch (e) {}
  }

  var TEXTOS = {
    liberado: { cls: "ok", t: "Liberado", tag: "Liberado", som: "ok" },
    negado: { cls: "bad", t: "Negado", tag: "Negado", som: "bad" },
    repetido: { cls: "warn", t: "Entrada repetida", tag: "Repetido", som: "warn" },
    expirado: { cls: "warn", t: "Código expirado", tag: "Expirado", som: "warn" },
    ja_usado: { cls: "warn", t: "Código já usado", tag: "Já usado", som: "warn" },
    invalido: { cls: "bad", t: "QR não reconhecido", tag: "Inválido", som: "bad" }
  };
  var SUBS = {
    repetido: "Já entrou há pouco.",
    expirado: "Peça para o cliente abrir o QR de novo.",
    ja_usado: "Esse QR já foi lido. Pode ser print ou repasse: confira quem está na frente.",
    invalido: "Esse QR não é do sistema da academia."
  };

  function mostrarResultado(d) {
    var tx = TEXTOS[d.resultado] || TEXTOS.invalido, c = d.cliente || null;
    var cls = tx.cls, sub = "";
    if (d.resultado === "liberado") {
      if (d.aviso_vencido) { cls = "warn"; sub = "Mensalidade vencida em " + dataBR(c && c.vencimento) + ". Avise o cliente."; }
      else sub = "Seja bem-vindo, " + primeiroNome(c && c.nome) + "!";
    } else if (d.resultado === "negado") sub = d.motivo || "";
    else sub = SUBS[d.resultado] || (d.motivo || "");

    $("faixa").className = "faixa " + cls;
    $("r-titulo").textContent = tx.t;
    $("r-sub").textContent = sub;
    bip(cls === "ok" ? "ok" : cls === "warn" ? "warn" : "bad");

    limparFicha();
    if (c) {
      $("c-nome").textContent = c.nome || "—";
      $("c-nome").dataset.id = c.id;
      $("c-cod").textContent = c.codigo || "—";
      $("c-plano").textContent = c.plano || "—";
      $("c-venc").textContent = dataBR(c.vencimento) + (c.situacao === "vencido" ? " (vencida)" : "");
      $("c-ult").textContent = quando(c.ultima_entrada);
      $("c-trein").textContent = String(c.treinos_mes == null ? "—" : c.treinos_mes);
      $("foto").textContent = iniciais(c.nome);
      if (c.tem_foto) carregarFoto(c.id);
    }

    recentes.unshift({ hora: hora(new Date()), nome: c ? c.nome : "QR desconhecido", cls: cls, tag: tx.tag });
    recentes = recentes.slice(0, 10);
    desenharLista();
    if (d.resultado === "liberado") { qrHoje++; chipHoje(); abrirCatraca(d, c); }

    clearTimeout(tReset);
    tReset = setTimeout(ocioso, 12000);
  }
  function desenharLista() {
    var ul = $("lista"); ul.innerHTML = "";
    recentes.forEach(function (r) {
      var li = document.createElement("li");
      var h = document.createElement("span"); h.className = "hora"; h.textContent = r.hora;
      var n = document.createElement("span"); n.className = "nome"; n.textContent = r.nome;
      var t = document.createElement("span"); t.className = "tag " + r.cls; t.textContent = r.tag;
      li.appendChild(h); li.appendChild(n); li.appendChild(t); ul.appendChild(li);
    });
  }
  // ---- catraca: so abre se o botao estiver ligado (lembrado neste computador) ----
  var catracaLigada = false;
  try { catracaLigada = localStorage.getItem("pf_qr_catraca") === "1"; } catch (e) {}
  function chipCatraca() {
    var b = $("chip-catraca"); if (!b) return;
    b.textContent = catracaLigada ? "CATRACA: liberando" : "CATRACA: desligada (só confere)";
    b.className = "chip " + (catracaLigada ? "liga" : "teste");
  }
  function abrirCatraca(d, c) {
    if (!catracaLigada || !c) return;
    sb.from("quiosque_msgs").insert({ de: "app", tipo: "liberar_qr", dados: {
      nome: c.nome, cliente_id: c.id, vencido: !!d.aviso_vencido, ref: String(c.id) + ":" + Date.now() } })
      .then(function (r) { if (r.error) $("r-sub").textContent += " (catraca não recebeu: " + r.error.message + ")"; });
  }
  function ligarChipCatraca() {
    var b = $("chip-catraca"); if (!b) return;
    b.addEventListener("click", function () {
      catracaLigada = !catracaLigada;
      try { localStorage.setItem("pf_qr_catraca", catracaLigada ? "1" : "0"); } catch (e) {}
      chipCatraca();
    });
    chipCatraca();
  }
  function chipHoje() { $("chip-hoje").textContent = "QR hoje: " + qrHoje; }
  async function carregarHoje() {
    try {
      var ini = new Date(); ini.setHours(0, 0, 0, 0);
      var r = await sb.from("acessos").select("id", { count: "exact", head: true })
        .eq("resultado", "liberado").like("motivo", "QR:%").gte("criado_em", ini.toISOString());
      if (!r.error && typeof r.count === "number") { qrHoje = r.count; chipHoje(); }
    } catch (e) {}
  }

  // ------------------------------------------------------------ leitura
  async function ler(texto, origem) {
    var tok = String(texto || "").replace(/\s+/g, "");
    if (!tok) return;
    if (origem === "camera") {
      var agora = Date.now();
      if (vistosCamera[tok] && agora - vistosCamera[tok] < 6000) return;   // a camera ve o mesmo QR varias vezes
      vistosCamera[tok] = agora;
    }
    if (!REGEX_TOKEN.test(tok)) { mostrarResultado({ resultado: "invalido", motivo: "QR não reconhecido" }); return; }
    pausado = true;
    try {
      var r = await sb.rpc("qr_validar", { p_token: tok });
      if (r.error) throw r.error;
      mostrarResultado(r.data);
    } catch (e) {
      var sem = /permiss/i.test(String(e && e.message));
      $("faixa").className = "faixa bad";
      $("r-titulo").textContent = sem ? "Sem permissão" : "Sem conexão";
      $("r-sub").textContent = sem ? "Este usuário não pode usar o leitor." : "Não consegui falar com o servidor. Tente de novo.";
      bip("bad");
    } finally {
      setTimeout(function () { pausado = false; }, 1200);
      try { $("manual").focus(); } catch (e2) {}
    }
  }

  // ------------------------------------------------------------ camera
  function aviso(msg) { var a = $("video-aviso"); a.hidden = !msg; a.textContent = msg || ""; }
  function chipLeitor(ok, txt) { var c = $("chip-leitor"); c.className = "chip " + (ok ? "ok" : "ruim"); c.textContent = txt; }
  function pararCamera() {
    if (laco) { clearTimeout(laco); laco = null; }
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
  }
  async function listarCameras(atual) {
    try {
      var devs = (await navigator.mediaDevices.enumerateDevices()).filter(function (d) { return d.kind === "videoinput"; });
      var sel = $("camera"); sel.innerHTML = "";
      devs.forEach(function (d, i) {
        var o = document.createElement("option"); o.value = d.deviceId; o.textContent = d.label || ("Câmera " + (i + 1));
        if (atual && d.deviceId === atual) o.selected = true; sel.appendChild(o);
      });
    } catch (e) {}
  }
  async function abrirCamera(deviceId) {
    pararCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      aviso("Este navegador não abre a câmera aqui. Use o leitor USB ou cole o código."); chipLeitor(false, "Leitor: só USB/digitado"); return;
    }
    try {
      var vid = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } };
      stream = await navigator.mediaDevices.getUserMedia({ video: vid, audio: false });
      var v = $("video"); v.srcObject = stream; await v.play();
      aviso(""); chipLeitor(true, "Leitor: câmera");
      var ativa = stream.getVideoTracks()[0].getSettings().deviceId;
      await listarCameras(ativa);
      try { localStorage.setItem("pf_leitor_camera", ativa || ""); } catch (e) {}
      varrer();
    } catch (e) {
      aviso("Não consegui abrir a câmera (" + (e && e.name ? e.name : "erro") + "). Use o leitor USB ou cole o código.");
      chipLeitor(false, "Leitor: sem câmera");
    }
  }
  function varrer() {
    var v = $("video"), cv = $("canvas");
    function passo() {
      laco = setTimeout(passo, 110);
      if (pausado || !v.videoWidth || v.readyState < 2) return;
      var w = Math.min(640, v.videoWidth), h = Math.round(w * v.videoHeight / v.videoWidth);
      cv.width = w; cv.height = h;
      var ctx = cv.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(v, 0, 0, w, h);
      var img = ctx.getImageData(0, 0, w, h);
      var q = window.jsQR && window.jsQR(img.data, w, h, { inversionAttempts: "dontInvert" });
      if (q && q.data) ler(q.data, "camera");
    }
    passo();
  }

  // ------------------------------------------------------------ leitor USB / campo manual
  function ligarTeclado() {
    var campo = $("manual");
    campo.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); var t = campo.value; campo.value = ""; ler(t, "usb"); }
    });
    campo.addEventListener("input", function () {          // colou o codigo inteiro
      var t = campo.value.replace(/\s+/g, "");
      if (REGEX_TOKEN.test(t)) { campo.value = ""; ler(t, "usb"); }
    });
    // leitor USB sem foco em nenhum campo: junta as teclas rapidas e le no Enter
    var buf = "", ultima = 0;
    document.addEventListener("keydown", function (e) {
      var a = e.target, tag = a && a.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || !$("modal").hidden) return;
      var agora = Date.now(); if (agora - ultima > 300) buf = ""; ultima = agora;
      if (e.key === "Enter") { var t = buf; buf = ""; if (t.length >= 8) { e.preventDefault(); ler(t, "usb"); } return; }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) buf += e.key;
    });
  }

  // ------------------------------------------------------------ ativar app de um cliente
  var tAtiv = null, tBusca = null;
  function erroModal(m) { var e = $("modal-erro"); e.textContent = m || ""; e.hidden = !m; }
  function abrirModal() {
    $("modal").hidden = false; erroModal("");
    $("passo-busca").hidden = false; $("passo-codigo").hidden = true;
    $("busca").value = ""; $("resultados").innerHTML = ""; $("busca-msg").textContent = "";
    setTimeout(function () { $("busca").focus(); }, 30);
  }
  function fecharModal() {
    $("modal").hidden = true; clearInterval(tAtiv); tAtiv = null;
    $("at-codigo").textContent = "------"; $("at-qr").innerHTML = "";
    try { $("manual").focus(); } catch (e) {}
  }
  async function buscar() {
    var t = $("busca").value.replace(/[,()%*\\]/g, " ").trim();
    var ul = $("resultados"); ul.innerHTML = ""; $("busca-msg").textContent = ""; erroModal("");
    if (t.length < 2) return;
    var q = sb.from("clientes").select("id,nome,codigo_acesso").eq("ativo", true).order("nome").limit(8);
    q = /^\d+$/.test(t) ? q.or("codigo_acesso.eq." + t + ",nome.ilike.%" + t + "%") : q.ilike("nome", "%" + t + "%");
    var r = await q;
    if (r.error) { erroModal("Não consegui buscar. Verifique a conexão."); return; }
    if (!r.data.length) { $("busca-msg").textContent = "Nenhum cliente encontrado."; return; }
    r.data.forEach(function (c) {
      var li = document.createElement("li"), b = document.createElement("button"), s = document.createElement("small");
      b.type = "button"; b.textContent = c.nome; s.textContent = c.codigo_acesso ? "Nº " + c.codigo_acesso : "";
      b.appendChild(s); b.addEventListener("click", function () { gerar(c); });
      li.appendChild(b); ul.appendChild(li);
    });
  }
  function desenharQRurl(texto, alvo) {
    var q = qrcode(0, "M"); q.addData(texto); q.make();
    var n = q.getModuleCount(), m = 2, d = "";
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c)) d += "M" + (c + m) + " " + (r + m) + "h1v1h-1z";
    var t = n + m * 2;
    alvo.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + t + " " + t + '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="' + d + '"/></svg>';
  }
  async function gerar(c) {
    erroModal("");
    var r = await sb.rpc("qr_gerar_ativacao", { p_cliente: c.id });
    if (r.error || !r.data) { erroModal(r.error && /permiss/i.test(r.error.message) ? "Sem permissão." : "Não consegui gerar o código."); return; }
    $("passo-busca").hidden = true; $("passo-codigo").hidden = false;
    $("at-nome").textContent = r.data.nome;
    $("at-codigo").textContent = r.data.codigo;
    var base = new URL("qr.html", location.href).href;
    $("at-url").textContent = base;
    desenharQRurl(base + "?c=" + r.data.codigo, $("at-qr"));
    var fim = new Date(r.data.expira_em).getTime();
    clearInterval(tAtiv);
    function atualiza() {
      var s = Math.max(0, Math.round((fim - Date.now()) / 1000));
      $("at-tempo").textContent = s > 0 ? String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0") : "vencido";
      if (!s) { clearInterval(tAtiv); $("at-codigo").style.opacity = .35; }
    }
    $("at-codigo").style.opacity = 1; atualiza(); tAtiv = setInterval(atualiza, 1000);
  }

  // ------------------------------------------------------------ inicio
  async function abrirApp() {
    $("login").hidden = true; $("app").hidden = false;
    ocioso(); desenharLista(); carregarHoje();
    var cam = ""; try { cam = localStorage.getItem("pf_leitor_camera") || ""; } catch (e) {}
    abrirCamera(cam || null).then(function () { try { $("manual").focus(); } catch (e) {} });
  }
  async function init() {
    if (!window.supabase || !CFG.SUPABASE_URL || /COLE_AQUI/.test(CFG.SUPABASE_URL)) {
      $("login").hidden = false; erroLogin("Falta configurar o config.js."); return;
    }
    sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
    $("form-login").addEventListener("submit", entrar);
    $("btn-sair").addEventListener("click", sair);
    $("btn-ativar-cliente").addEventListener("click", abrirModal);
    $("modal-fechar").addEventListener("click", fecharModal);
    $("at-outro").addEventListener("click", abrirModal);
    $("modal").addEventListener("click", function (e) { if (e.target === $("modal")) fecharModal(); });
    $("busca").addEventListener("input", function () { clearTimeout(tBusca); tBusca = setTimeout(buscar, 250); });
    $("camera").addEventListener("change", function () { abrirCamera($("camera").value); });
    ligarTeclado();
    ligarChipCatraca();
    var s = await sb.auth.getSession();
    if (s.data && s.data.session) abrirApp(); else $("login").hidden = false;
  }
  init();
})();
