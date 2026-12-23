/* Power Fitness - quiosque da catraca: reconhece o rosto, libera a catraca (Web Serial)
   e faz o cadastro de rostos a pedido da recepcao. */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const cfgApp = window.CONFIG || {};
  const PF = window.PFRostos;
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  const hojeStr = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const fmtData = (s) => { const [a, m, d] = String(s).slice(0, 10).split("-"); return `${d}/${m}/${a}`; };
  const diffDias = (a, b) => { const [a1, a2, a3] = a.split("-").map(Number), [b1, b2, b3] = b.split("-").map(Number); return Math.round((Date.UTC(b1, b2 - 1, b3) - Date.UTC(a1, a2 - 1, a3)) / 86400000); };
  const semAcento = (t) => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9 ]/g, "");
  const primeiroNome = (n) => { const p = String(n || "").trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || ""; };

  let sb = null;
  let video = null;
  let modo = "idle";                         // idle | cadastro | teste
  let bloqueioAte = 0;                       // mostrando um resultado na tela
  let janela = [], naoRec = 0;
  const ultimoPorCliente = {};
  let ultimoNaoRec = 0;
  let cadastro = null, teste = null;
  const cfg = { limite: 0.6, margem: 0.05, larguraMin: 12, bloquear: false, tempo: 10, bemvindo: "SEJA BEM VINDO", vencido: "PROCURE A RECEPCAO" };
  let ultimaCmd = 0, lendoCmd = false;
  const ind = { rostos: "…", catraca: false, internet: true };

  // ---------- tela ----------
  function mostrar(classe, m1, m2, m3) {
    enviarTela(classe, m1, m2, m3);
    $("q-faixa").className = "faixa " + classe;
    $("q-m1").textContent = m1 || ""; $("q-m2").textContent = m2 || ""; $("q-m3").textContent = m3 || "";
  }
  function resultado(classe, m1, m2, m3, ms) { mostrar(classe, m1, m2, m3); bloqueioAte = Date.now() + (ms || 3500); }
  function pontos(n, total) {
    const el = $("q-pontos"); el.hidden = n == null;
    if (n != null) el.innerHTML = Array.from({ length: total }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("");
  }
  function indicadores() {
    $("q-ind").innerHTML = `<b class="${ind.rostos === "…" ? "" : "ok"}">${ind.rostos} rostos</b><b class="${ind.catraca ? "ok" : "ruim"}">catraca ${ind.catraca ? "conectada" : "desconectada"}</b><b class="${ind.internet ? "ok" : "ruim"}">${ind.internet ? "online" : "sem internet"}</b>`;
  }
  const log = (t) => { const e = $("q-log"); e.textContent = (e.textContent + new Date().toLocaleTimeString("pt-BR") + " " + t + "\n").split("\n").slice(-60).join("\n"); e.scrollTop = e.scrollHeight; };

  // ---------- inicio ----------
  async function iniciar() {
    if (!window.supabase || /COLE_AQUI/.test(cfgApp.SUPABASE_URL || "COLE_AQUI")) { $("q-login").hidden = false; erroLogin("Falta configurar o config.js."); return; }
    sb = window.supabase.createClient(cfgApp.SUPABASE_URL, cfgApp.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
    $("q-form-login").addEventListener("submit", async (e) => {
      e.preventDefault(); $("q-login-erro").hidden = true;
      const { data, error } = await sb.auth.signInWithPassword({ email: $("q-email").value.trim(), password: $("q-senha").value });
      if (error) { erroLogin("E-mail ou senha incorretos."); return; }
      await entrar(data.user);
    });
    const { data } = await sb.auth.getSession();
    if (data && data.session) await entrar(data.session.user); else $("q-login").hidden = false;
  }
  function erroLogin(t) { const e = $("q-login-erro"); e.textContent = t; e.hidden = false; e.className = "erro"; }

  async function entrar(user) {
    const { data: papel } = await sb.rpc("papel_atual");
    if (!papel) { await sb.auth.signOut(); $("q-login").hidden = false; erroLogin("Este usuário não tem perfil no sistema."); return; }
    $("q-login").hidden = true; $("q").hidden = false;
    ligarPainel(); indicadores();
    try { if (navigator.wakeLock) navigator.wakeLock.request("screen").catch(() => {}); } catch (e) { /* ignorar */ }

    mostrar("neutro", "Carregando…", "Preparando o reconhecimento");
    try { await PF.carregar((t) => mostrar("neutro", "Carregando…", t)); }
    catch (e) { mostrar("bad", "Sem reconhecimento", e.message); return; }
    await carregarConfig();
    mostrar("neutro", "Carregando…", "Baixando os rostos cadastrados");
    try { const r = await PF.sincronizar(sb, (a, b) => mostrar("neutro", "Carregando…", `Baixando rostos ${a} de ${b}`)); log(`Rostos: ${r.total} (novos ${r.novos})`); }
    catch (e) { log("Falha ao baixar rostos: " + e.message); ind.internet = false; }
    ind.rostos = PF.clientes(); indicadores();
    try { await Promise.race([ligarCamera(), esperar(10000).then(() => { throw new Error("a câmera não respondeu"); })]); }
    catch (e) {
      log("Câmera: " + e.message + ". Se o Chrome perguntou, clique em Permitir (aperte F11 para ver o aviso).");
      mostrar("warn", "Câmera indisponível", "Clique em Permitir no aviso do Chrome (F11 mostra a barra)");
    }
    await reabrirCatraca();
    mostrar("neutro", "Olhe para a câmera", "Aproxime-se da catraca");
    try { const { data: ult } = await sb.from("quiosque_msgs").select("id").eq("de", "app").order("id", { ascending: false }).limit(1); ultimaCmd = ult && ult[0] ? ult[0].id : 0; } catch (e) { /* segue */ }
    setInterval(lerComandos, 1500);
    laco();
    setInterval(vigiar, 15000);
    setInterval(rotina, 60000);
    setInterval(() => descarregarFila(), 30000);
    window.addEventListener("online", () => { ind.internet = true; indicadores(); descarregarFila(); });
    window.addEventListener("offline", () => { ind.internet = false; indicadores(); });
  }

  async function carregarConfig() {
    const { data } = await sb.from("config").select("chave,valor");
    if (!data) return;
    const m = Object.fromEntries(data.map((d) => [d.chave, d.valor]));
    if (m.limite_similaridade) cfg.limite = Number(m.limite_similaridade);
    if (m.margem_similaridade) cfg.margem = Number(m.margem_similaridade);
    if (m.largura_minima_rosto) cfg.larguraMin = Math.min(30, Math.max(8, Number(m.largura_minima_rosto) || 12));
    cfg.bloquear = m.bloquear_vencidos === "true";
    if (m.tempo_liberacao_seg) cfg.tempo = Number(m.tempo_liberacao_seg) || 10;
    if (m.msg_bem_vindo) cfg.bemvindo = m.msg_bem_vindo;
    if (m.msg_vencido) cfg.vencido = m.msg_vencido;
  }

  let ciclo = 0;
  async function rotina() {
    ciclo++;
    try {
      await PF.atualizarStatus(sb); ind.internet = true;
      if (ciclo % 5 === 0) { await carregarConfig(); await PF.sincronizar(sb); ind.rostos = PF.clientes(); }
    } catch (e) { ind.internet = false; }
    indicadores();
  }

  // ---------- camera ----------
  let ligandoCamera = false;
  async function ligarCamera() {
    if (ligandoCamera) return;
    ligandoCamera = true;
    try { await ligarCameraAgora(); } finally { ligandoCamera = false; }
  }
  async function ligarCameraAgora() {
    video = $("q-video");
    const id = localStorage.getItem("pf-camera");
    const restr = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };
    if (id) restr.deviceId = { exact: id }; else restr.facingMode = "user";
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: restr, audio: false }); }
    catch (e) { if (id) { localStorage.removeItem("pf-camera"); stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }); } else throw e; }
    video.srcObject = stream; await video.play();
    if (pcPrev) { const snd = pcPrev.getSenders().find((x) => x.track && x.track.kind === "video"); if (snd) snd.replaceTrack(stream.getVideoTracks()[0]).catch(() => {}); }
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    const atual = stream.getVideoTracks()[0].getSettings().deviceId;
    $("q-camera").innerHTML = devs.map((d, i) => `<option value="${d.deviceId}"${d.deviceId === atual ? " selected" : ""}>${d.label || "Câmera " + (i + 1)}</option>`).join("");
    log(`Câmera ${video.videoWidth}x${video.videoHeight}, motor ${PF.motor()}`);
  }

  // ---------- catraca (Web Serial) ----------
  let porta = null, escritor = null;
  const codificar = new TextEncoder();
  async function abrirPorta(p) {
    await p.open({ baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
    porta = p; escritor = p.writable.getWriter(); ind.catraca = true; indicadores(); log("Catraca conectada (9600 8N1).");
    lerPorta(p);
  }
  async function lerPorta(p) {
    const dec = new TextDecoder(); let buf = ""; const rd = p.readable.getReader();
    try {
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        buf += dec.decode(value);
        let i; while ((i = buf.indexOf("\r")) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) log("catraca: " + l); }
      }
    } catch (e) { log("Leitura da catraca parou: " + e.message); } finally { try { rd.releaseLock(); } catch (e) { /* */ } }
  }
  async function reabrirCatraca() {
    if (!navigator.serial) { log("Este navegador não tem Web Serial. Use o Chrome."); return; }
    try { const ps = await navigator.serial.getPorts(); if (ps.length) await abrirPorta(ps[0]); } catch (e) { log("Não abriu a catraca: " + e.message); }
    navigator.serial.addEventListener("disconnect", () => { porta = null; escritor = null; ind.catraca = false; indicadores(); log("Catraca desconectada."); });
    navigator.serial.addEventListener("connect", () => { setTimeout(tentarCatraca, 1500); });
  }
  // Tudo automatico: religa a catraca e a camera sozinho e recarrega a pagina se travar.
  async function tentarCatraca() {
    if (porta || !navigator.serial) return;
    try {
      const ps = await navigator.serial.getPorts();
      if (!ps.length) { if (ultimoErroCatraca !== "sem-permissao") { ultimoErroCatraca = "sem-permissao"; log("Catraca: nenhuma porta liberada. Clique em qualquer lugar da tela do quiosque para escolher a COM2 (ou ⚙ > Conectar catraca)."); armarCliqueCatraca(); } return; }
      await abrirPorta(ps[0]); ultimoErroCatraca = "";
    } catch (e) {
      if (ultimoErroCatraca !== e.message) { ultimoErroCatraca = e.message; log("Catraca: " + e.message + (/open|busy|access/i.test(e.message) ? " (feche o programa antigo que usa a COM2)" : "")); }
    }
  }
  // Se o Chrome nao liberou a porta sozinho, o primeiro clique/tecla na tela do quiosque abre a escolha da COM2.
  let cliqueArmado = false;
  function armarCliqueCatraca() {
    if (cliqueArmado) return; cliqueArmado = true;
    const h = () => { if (porta) { cliqueArmado = false; document.removeEventListener("pointerdown", h, true); document.removeEventListener("keydown", h, true); return; } conectarCatraca().then(() => { if (porta) { cliqueArmado = false; document.removeEventListener("pointerdown", h, true); document.removeEventListener("keydown", h, true); } }); };
    document.addEventListener("pointerdown", h, true); document.addEventListener("keydown", h, true);
  }
  async function vigiar() {
    try {
      if (!ind.catraca && modo === "idle") await tentarCatraca();
      const trilha = video && video.srcObject && video.srcObject.getVideoTracks()[0];
      if (!trilha || trilha.readyState === "ended") { try { await ligarCamera(); log("Câmera religada."); } catch (e) { log("Câmera: " + e.message); } }
      if (Date.now() - batimento > 120000) { log("Reconhecimento travou, recarregando…"); location.reload(); return; }
      const h = new Date();
      if (h.getHours() === 4 && h.getMinutes() >= 30 && modo === "idle" && Date.now() - iniciouEm > 3600000) location.reload();   // renovacao diaria
    } catch (e) { /* tenta de novo */ }
  }
  async function conectarCatraca() {
    if (porta) { log("A catraca já está conectada."); return; }
    if (!navigator.serial) { log("Este navegador não tem Web Serial. Use o Chrome."); return; }
    try { const p = await navigator.serial.requestPort(); await abrirPorta(p); } catch (e) { log("Não conectou: " + e.message); }
  }
  async function enviarCatraca(cmd) {
    if (!escritor) return false;
    try { await escritor.write(codificar.encode(cmd)); log("enviado: " + cmd.trim()); return true; } catch (e) { log("Erro ao enviar: " + e.message); return false; }
  }
  async function liberarCatraca(linha1, linha2) {
    return enviarCatraca(`01;02;I;${cfg.tempo};${semAcento(linha1).slice(0, 16)};${semAcento(linha2).slice(0, 16)};\r`);
  }

  // ---------- registro de acessos (com fila se ficar sem internet) ----------
  function fila() { try { return JSON.parse(localStorage.getItem("pf-fila-acessos") || "[]"); } catch (e) { return []; } }
  function salvarFila(f) { localStorage.setItem("pf-fila-acessos", JSON.stringify(f.slice(-500))); }
  async function logAcesso(reg) {
    reg.criado_em = new Date().toISOString();
    const { error } = await sb.from("acessos").insert(reg);
    if (error) { const f = fila(); f.push(reg); salvarFila(f); ind.internet = false; indicadores(); }
  }
  async function descarregarFila() {
    const f = fila(); if (!f.length || !sb) return;
    const { error } = await sb.from("acessos").insert(f);
    if (!error) { salvarFila([]); ind.internet = true; indicadores(); }
  }

  // ---------- laco principal ----------
  // Reconhecimento em 2 etapas para nao travar a tela:
  //  1) so procurar o rosto (leve), poucas vezes por segundo;
  //  2) calcular a impressao numerica (pesado) so quando ha um rosto perto o bastante.
  let rostoPerto = false, tempos = [], ultimoRelTempo = 0, batimento = Date.now(), iniciouEm = Date.now(), ultimoErroCatraca = "";
  async function laco() {
    for (;;) {
      batimento = Date.now();
      let espera = 120;
      try {
        if (video && video.videoWidth) {
          const t0 = performance.now();
          const completo = modo !== "idle" || (rostoPerto && Date.now() >= bloqueioAte);
          const r = await PF.detectar(video, completo);
          const f = r.face && r.face[0];
          rostoPerto = !!f && (f.box[2] / video.videoWidth) * 100 >= cfg.larguraMin - 2;
          enviarFace(f);
          rastrear(f);
          await quadro(f);
          const dt = performance.now() - t0;
          tempos.push(dt); if (tempos.length > 40) tempos.shift();
          if (Date.now() - ultimoRelTempo > 60000) {
            ultimoRelTempo = Date.now();
            const media = tempos.reduce((s, x) => s + x, 0) / tempos.length;
            log(`Desempenho: ${Math.round(media)} ms por quadro, motor ${PF.motor()}`);
          }
          espera = modo !== "idle" ? 60 : rostoPerto ? 40 : 120;       // sem ninguem: ~8 quadros por segundo
        }
      } catch (e) { log("Erro no laço: " + e.message); espera = 500; }
      await esperar(espera);
    }
  }
  // quadrado que acompanha o rosto na tela (a imagem e espelhada e cortada para preencher o palco)
  function rastrear(f) {
    const el = $("q-rastro"); if (!el) return;
    const W = video.videoWidth, H = video.videoHeight, palco = el.parentElement;
    if (!f || !W || !palco) { el.hidden = true; return; }
    const cw = palco.clientWidth, ch = palco.clientHeight;
    const esc = Math.max(cw / W, ch / H), x0 = (cw - W * esc) / 2, y0 = (ch - H * esc) / 2;
    const [bx, by, bw, bh] = f.box, pad = 0.08;
    const w = bw * esc * (1 + pad * 2), h = bh * esc * (1 + pad * 2);
    const esq = cw - (x0 + (bx - bw * pad) * esc + w);
    const topo = y0 + (by - bh * pad) * esc;
    el.style.left = esq + "px"; el.style.top = topo + "px"; el.style.width = w + "px"; el.style.height = h + "px";
    el.classList.toggle("longe", (bw / W) * 100 < cfg.larguraMin);
    el.hidden = false;
  }
  async function quadro(f) {
    const larg = f ? (f.box[2] / video.videoWidth) * 100 : 0;
    if (modo === "idle-salvando") return;
    if (modo === "cadastro") return quadroCadastro(f, larg);
    if (modo === "teste") return quadroTeste(f);
    return quadroReconhecer(f, larg);
  }

  // ---------- reconhecimento ----------
  async function quadroReconhecer(f, larg) {
    if (Date.now() < bloqueioAte) return;
    if (!f) { janela = []; naoRec = 0; mostrar("neutro", "Olhe para a câmera", "Aproxime-se da catraca"); return; }
    if (larg < cfg.larguraMin) { janela = []; naoRec = 0; mostrar("neutro", "Aproxime-se um pouco", ""); return; }
    if (!f.embedding || !f.embedding.length) { mostrar("neutro", "Reconhecendo…", ""); return; }   // 2a etapa ainda vai calcular
    if ((f.score || 0) < 0.7) return;
    const r = PF.achar(f.embedding);
    const ok = PF.reconhecido(r, cfg.limite, cfg.margem);
    janela.push(ok ? r.cliente_id : 0); if (janela.length > 4) janela.shift();
    mostrar("neutro", "Reconhecendo…", "");
    const cont = {}; janela.forEach((id) => { if (id) cont[id] = (cont[id] || 0) + 1; });
    const melhor = Object.entries(cont).sort((a, b) => b[1] - a[1])[0];
    if (melhor && melhor[1] >= 3) { janela = []; naoRec = 0; await decidir(Number(melhor[0]), r.sim); return; }
    if (!ok) { naoRec++; if (naoRec >= 8) { naoRec = 0; janela = []; await naoReconhecido(r); } } else naoRec = 0;
  }

  async function decidir(id, simv) {
    const s = PF.status(id); const agora = Date.now();
    if (!s) return;
    if (ultimoPorCliente[id] && agora - ultimoPorCliente[id] < 8000) { bloqueioAte = agora + 1500; return; }
    ultimoPorCliente[id] = agora;
    const nome = primeiroNome(s.nome);
    const vencido = s.situacao !== "em_dia";
    let aviso = "";
    if (s.vencimento) {
      const d = diffDias(hojeStr(), String(s.vencimento).slice(0, 10));
      if (d < 0) aviso = `Mensalidade vencida em ${fmtData(s.vencimento)}`;
      else if (d <= 5) aviso = d === 0 ? "Sua mensalidade vence hoje" : `Sua mensalidade vence em ${d} dia${d === 1 ? "" : "s"}`;
    }
    const base = { cliente_id: id, nome: s.nome, situacao: vencido ? "vencido" : "em_dia", vencimento: s.vencimento ? String(s.vencimento).slice(0, 10) : null,
      dias: s.vencimento ? diffDias(hojeStr(), String(s.vencimento).slice(0, 10)) : null, catraca: ind.catraca };
    if (vencido && cfg.bloquear) {
      evento(Object.assign({ resultado: "negado" }, base));
      logAcesso({ cliente_id: id, resultado: "negado", motivo: "vencido", distancia: Math.round((1 - simv) * 1000) / 1000 });
      resultado("bad", nome, "Procure a recepção", aviso, 4500);
      return;
    }
    const enviado = await liberarCatraca(nome, cfg.bemvindo);
    evento(Object.assign({ resultado: "liberado" }, base, { catraca: enviado }));
    logAcesso({ cliente_id: id, resultado: "liberado", motivo: vencido ? "vencido" : enviado ? null : "sem_catraca", distancia: Math.round((1 - simv) * 1000) / 1000 });
    resultado(vencido ? "warn" : "ok", `Bem-vindo, ${nome}`, vencido ? "Procure a recepção hoje" : "Bom treino!", aviso || (enviado ? "" : "Catraca desconectada"), 3500);
  }

  async function naoReconhecido(r) {
    // duvida: o rosto combina bem com um cliente, mas outro e quase igual (parentes, gemeos...). Nao libera sozinho.
    const duvida = r && r.cliente_id && r.sim >= cfg.limite && r.segundoId && r.segundo >= cfg.limite - 0.08;
    resultado("warn", duvida ? "Confirmando…" : "Não reconhecido", "Procure a recepção", "", 3500);
    if (duvida) {
      const a = PF.status(r.cliente_id) || {}, b = PF.status(r.segundoId) || {};
      evento({ resultado: "duvida", cliente_id: null, nome: null, candidatos: [{ id: r.cliente_id, nome: a.nome, sim: r.sim }, { id: r.segundoId, nome: b.nome, sim: r.segundo }] });
    } else evento({ resultado: "nao_reconhecido", cliente_id: null, nome: null });
    if (Date.now() - ultimoNaoRec > 15000) { ultimoNaoRec = Date.now(); logAcesso({ cliente_id: null, resultado: "nao_reconhecido", motivo: duvida ? "duvida" : null, distancia: r.sim ? Math.round((1 - r.sim) * 1000) / 1000 : null }); }
  }

  async function liberarManual(quem) {
    const enviado = await liberarCatraca("BEM VINDO", "");
    logAcesso({ cliente_id: null, resultado: "manual", motivo: quem ? "liberado por " + quem : "liberado pela recepcao", distancia: null });
    resultado("ok", "Liberado", "Pela recepção", "", 2500);
    evento({ resultado: "manual", cliente_id: null, nome: null, catraca: enviado });
    responder({ t: "liberado", ok: enviado });
  }

  // QR lido na recepcao: o acesso ja foi conferido e gravado pelo banco, aqui so abre a catraca
  let ultimoQr = "";
  async function liberarQr(m) {
    const chave = String(m.ref || "");
    if (chave && chave === ultimoQr) return; ultimoQr = chave;          // nao abre duas vezes pelo mesmo QR
    const nome = String(m.nome || "BEM VINDO");
    const enviado = await liberarCatraca(nome, m.vencido ? cfg.vencido : cfg.bemvindo);
    resultado(m.vencido ? "warn" : "ok", "Bem-vindo, " + nome.split(" ")[0], m.vencido ? "Procure a recepção hoje" : "Bom treino!", enviado ? "" : "Catraca desconectada", 3500);
    evento({ resultado: "liberado", cliente_id: m.cliente_id || null, nome, catraca: enviado });
    responder({ t: "liberado", ok: enviado });
  }

  // ---------- cadastro de rosto ----------
  const AMOSTRAS = 5;
  const INSTR = ["Olhe de frente", "Olhe de frente", "Vire um pouco o rosto para a esquerda", "Vire um pouco o rosto para a direita", "Olhe de frente de novo"];
  function responder(m) {
    const { t, ...dados } = m;
    sb.from("quiosque_msgs").insert({ de: "quiosque", tipo: t, dados }).then(({ error }) => { if (error) log("Não enviou mensagem à recepção: " + error.message); });
  }

  // ---------- previa para a tela da recepcao ----------
  // O video vai direto do quiosque para a recepcao (WebRTC, sem passar por servidor
  // e sem ser gravado). Pelo banco passam so as mensagens de conexao e os avisos de texto.
  let pcPrev = null, dcPrev = null, prevId = null, ultFace = 0, telaAtual = null;
  function evento(o) { responder(Object.assign({ t: "evento", ev: Date.now() + "-" + Math.random().toString(36).slice(2, 6), quando: new Date().toISOString() }, o)); }
  function enviarDC(obj) { if (dcPrev && dcPrev.readyState === "open") { try { dcPrev.send(JSON.stringify(obj)); } catch (e) { /* */ } } }
  function enviarTela(classe, m1, m2, m3) {
    const k = [classe, m1, m2, m3].join("|");
    if (telaAtual && telaAtual.k === k) return;
    telaAtual = { k, classe, m1, m2, m3 };
    enviarDC({ t: "tela", classe, m1: m1 || "", m2: m2 || "", m3: m3 || "" });
  }
  function enviarFace(f) {
    const agora = Date.now();
    if (agora - ultFace < 150 || !dcPrev || dcPrev.readyState !== "open" || !video || !video.videoWidth) return;
    ultFace = agora;
    const W = video.videoWidth, H = video.videoHeight;
    enviarDC({ t: "face", box: f ? [f.box[0] / W, f.box[1] / H, f.box[2] / W, f.box[3] / H] : null, larg: f ? Math.round((f.box[2] / W) * 100) : 0, score: f ? Math.round((f.score || 0) * 100) / 100 : 0, modo });
  }
  function fecharPreview() {
    try { if (dcPrev) dcPrev.close(); } catch (e) { /* */ }
    try { if (pcPrev) pcPrev.close(); } catch (e) { /* */ }
    pcPrev = dcPrev = prevId = null;
  }
  async function iniciarPreview(id) {
    fecharPreview();
    if (!video || !video.srcObject || !window.RTCPeerConnection) { responder({ t: "preview_erro", id, texto: "A câmera do quiosque não está pronta." }); return; }
    prevId = id;
    const pc = new RTCPeerConnection({ iceServers: [] });
    pcPrev = pc;
    const sender = pc.addTrack(video.srcObject.getVideoTracks()[0], video.srcObject);
    dcPrev = pc.createDataChannel("pf");
    dcPrev.onopen = () => { if (telaAtual) enviarDC({ t: "tela", classe: telaAtual.classe, m1: telaAtual.m1 || "", m2: telaAtual.m2 || "", m3: telaAtual.m3 || "" }); };
    pc.onconnectionstatechange = () => { if (pcPrev === pc && (pc.connectionState === "failed" || pc.connectionState === "closed")) fecharPreview(); };
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((ok) => {
      if (pc.iceGatheringState === "complete") return ok();
      const t = setTimeout(ok, 2500);
      pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); ok(); } });
    });
    try {
      const p = sender.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      p.encodings[0].maxBitrate = 600000; p.encodings[0].maxFramerate = 15; p.encodings[0].scaleResolutionDownBy = Math.max(1, (video.videoWidth || 1280) / 640);
      await sender.setParameters(p);
    } catch (e) { /* segue sem limitar */ }
    if (pcPrev !== pc) return;
    responder({ t: "rtc_oferta", id, sdp: pc.localDescription.sdp });
    setTimeout(() => { if (pcPrev === pc && pc.connectionState !== "connected") fecharPreview(); }, 20000);
  }

  function iniciarCadastro(cliente, consentimento) {
    if (!consentimento) { responder({ t: "cadastro_erro", texto: "Falta o consentimento do cliente." }); return; }
    cadastro = { cliente, amostras: [], ultimaEm: 0, inicio: Date.now() };
    modo = "cadastro"; janela = []; bloqueioAte = 0;
    pontos(0, AMOSTRAS);
    mostrar("neutro", primeiroNome(cliente.nome), "Olhe para a câmera", "");
    responder({ t: "progresso", texto: "Peça ao cliente para olhar para a câmera." });
  }
  function fimCadastro(ok, texto, extra) {
    const c = cadastro; cadastro = null; teste = null; modo = "idle"; pontos(null);
    resultado(ok ? "ok" : "bad", ok ? "Pronto!" : "Não foi possível", texto, "", 4500);
    responder(Object.assign({ t: ok ? "cadastro_ok" : "cadastro_erro", texto, clienteId: c ? c.cliente.id : null }, extra || {}));
  }

  async function quadroCadastro(f, larg) {
    const c = cadastro; if (!c) { modo = "idle"; return; }
    if (Date.now() - c.inicio > 90000) return fimCadastro(false, "Tempo esgotado. Tente de novo.");
    const nome = primeiroNome(c.cliente.nome);
    if (!f || !f.embedding || !f.embedding.length) { mostrar("neutro", nome, "Olhe para a câmera", `${c.amostras.length}/${AMOSTRAS}`); return; }
    if (larg < 20) { mostrar("neutro", nome, "Aproxime-se um pouco", `${c.amostras.length}/${AMOSTRAS}`); return; }
    if (larg > 62) { mostrar("neutro", nome, "Afaste-se um pouco", `${c.amostras.length}/${AMOSTRAS}`); return; }
    if ((f.score || 0) < 0.75) return;
    mostrar("neutro", nome, INSTR[c.amostras.length] || "", `${c.amostras.length}/${AMOSTRAS}`);
    if (Date.now() - c.ultimaEm < 1800) return;
    if (c.amostras.length) {
      const s = PF.sim(c.amostras[0], f.embedding);
      if (s < 0.45) { mostrar("warn", "Parece outra pessoa", "Só o cliente deve ficar na frente da câmera", ""); return; }
    }
    c.amostras.push(Array.from(f.embedding)); c.ultimaEm = Date.now();
    pontos(c.amostras.length, AMOSTRAS);
    responder({ t: "progresso", texto: `Amostra ${c.amostras.length} de ${AMOSTRAS}` });
    if (c.amostras.length >= AMOSTRAS) await concluirCadastro();
  }

  async function concluirCadastro() {
    const c = cadastro; modo = "idle-salvando";
    mostrar("neutro", "Guardando…", "");
    for (const a of c.amostras) {
      const r = PF.achar(a, c.cliente.id);
      if (r.cliente_id && r.sim >= cfg.limite) {
        const s = PF.status(r.cliente_id) || { nome: "outro cliente", codigo: "?" };
        return fimCadastro(false, `Este rosto parece com ${s.nome} (código ${s.codigo}). Confira antes de cadastrar.`);
      }
    }
    const { error } = await sb.rpc("cadastrar_rosto", { p_cliente: c.cliente.id, p_amostras: c.amostras.map(PF.arredondar), p_modelo: PF.modelo, p_consentimento: true });
    if (error) return fimCadastro(false, error.message);
    try { await PF.sincronizar(sb); ind.rostos = PF.clientes(); indicadores(); } catch (e) { /* segue */ }
    teste = { id: c.cliente.id, ate: Date.now() + 15000, ok: 0 };
    modo = "teste"; pontos(null);
    mostrar("neutro", "Cadastrado!", "Dê um passo para trás e olhe de novo", "Vamos testar o reconhecimento");
    responder({ t: "progresso", texto: "Rosto guardado. Testando o reconhecimento…" });
  }

  async function quadroTeste(f) {
    const t = teste; if (!t) { modo = "idle"; return; }
    if (Date.now() > t.ate) return fimCadastro(true, "Guardado, mas o teste não reconheceu. Se preferir, refaça o cadastro.", { teste: false });
    if (!f || !f.embedding || !f.embedding.length || (f.box[2] / video.videoWidth) * 100 < 14) return;
    const r = PF.achar(f.embedding);
    if (r.cliente_id === t.id && PF.reconhecido(r, cfg.limite, cfg.margem)) { t.ok++; if (t.ok >= 2) fimCadastro(true, "Teste confirmado: o rosto foi reconhecido.", { teste: true }); } else t.ok = 0;
  }

  // ---------- mensagens da tela da recepcao (pelo banco) ----------
  async function lerComandos() {
    if (lendoCmd) return; lendoCmd = true;
    try {
      const { data, error } = await sb.from("quiosque_msgs").select("id,tipo,dados,criado_em").eq("de", "app").gt("id", ultimaCmd).order("id");
      if (error) { ind.internet = false; indicadores(); return; }
      for (const m of data || []) {
        ultimaCmd = m.id;
        if (Date.now() - new Date(m.criado_em).getTime() > 60000) continue;   // comando velho, ignora
        await aoReceberCanal({ data: Object.assign({ t: m.tipo }, m.dados || {}) });
      }
    } catch (e) { /* tenta de novo no proximo ciclo */ } finally { lendoCmd = false; }
  }
  async function aoReceberCanal(ev) {
    const m = ev.data; if (!m || !m.t) return;
    if (m.t === "ping") responder({ t: "pong", ref: m.ref, catraca: ind.catraca, rostos: PF.clientes(), ocupado: modo !== "idle" });
    else if (m.t === "cadastrar") { responder({ t: "cadastro_erro", texto: "O cadastro do rosto agora é feito só pelo celular." }); }
    else if (m.t === "cancelar") { if (cadastro || teste) fimCadastro(false, "Cadastro cancelado."); }
    else if (m.t === "liberar") liberarManual(m.quem);
    else if (m.t === "liberar_qr") liberarQr(m);
    else if (m.t === "preview_pedir") { try { await iniciarPreview(m.id); } catch (e) { log("Prévia: " + e.message); fecharPreview(); } }
    else if (m.t === "rtc_resposta") { if (pcPrev && m.id === prevId) { try { await pcPrev.setRemoteDescription({ type: "answer", sdp: m.sdp }); } catch (e) { log("Prévia: " + e.message); fecharPreview(); } } }
    else if (m.t === "preview_parar") { if (!m.id || m.id === prevId) fecharPreview(); }
    else if (m.t === "sincronizar") { try { const r = await PF.sincronizar(sb); ind.rostos = PF.clientes(); indicadores(); log(`Rostos atualizados: ${r.total} (novos ${r.novos}, apagados ${r.apagados})`); } catch (e) { /* */ } }
  }

  // ---------- painel da recepcao ----------
  function ligarPainel() {
    $("q-engrenagem").addEventListener("click", () => { $("q-painel").hidden = !$("q-painel").hidden; });
    $("q-b-fechar").addEventListener("click", () => { $("q-painel").hidden = true; });
    $("q-b-catraca").addEventListener("click", conectarCatraca);
    $("q-b-teste-catraca").addEventListener("click", () => liberarManual("teste"));
    $("q-b-sync").addEventListener("click", async () => { try { const r = await PF.sincronizar(sb); ind.rostos = PF.clientes(); indicadores(); log(`Sincronizado: ${r.total} rostos`); } catch (e) { log("Falha: " + e.message); } });
    $("q-b-tela").addEventListener("click", () => { const el = document.documentElement; if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen().catch(() => {}); });
    $("q-camera").addEventListener("change", async () => { localStorage.setItem("pf-camera", $("q-camera").value); try { video.srcObject.getTracks().forEach((t) => t.stop()); await ligarCamera(); } catch (e) { log("Câmera: " + e.message); } });
  }

  // Aberto pelo botao "Quiosque" da recepcao: entra em tela cheia (tenta ja; senao, no primeiro clique/toque)
  if (/[?&]tela=cheia/.test(location.search)) {
    const cheia = () => { if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); };
    const h = () => { cheia(); if (document.fullscreenElement) document.removeEventListener("pointerdown", h, true); };
    document.addEventListener("DOMContentLoaded", () => { cheia(); document.addEventListener("pointerdown", h, true); });
  }

  document.addEventListener("DOMContentLoaded", iniciar);
})();
