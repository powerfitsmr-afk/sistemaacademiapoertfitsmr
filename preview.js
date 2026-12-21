/* Power Fitness - painel "Catraca ao vivo" na tela da recepcao
   Video: direto do quiosque (WebRTC), sem gravar e sem servidor no meio.
   Avisos de texto e conexao: tabela quiosque_msgs. */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtData = (s) => { if (!s) return "—"; const [a, m, d] = String(s).slice(0, 10).split("-"); return `${d}/${m}/${a}`; };
  const hora = (s) => new Date(s).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

  let D = null;            // { sb, abrirCliente }
  let aberto = false, recolhido = false, mudo = false;
  let ultimoId = null, timerMsgs = null, timerRel = null, lendo = false;
  let pc = null, pedido = null, timerRetry = null, timerPedido = null;
  let historico = [];
  const vistos = new Set();
  let audio = null;
  let ultimaFace = null;

  function init(deps) {
    D = deps;
    try { mudo = localStorage.getItem("pf-dock-mudo") === "1"; } catch (e) { /* */ }
    $("btn-dock").addEventListener("click", () => (aberto ? fechar(true) : abrir(true)));
    $("dock-x").addEventListener("click", () => fechar(true));
    $("dock-min").addEventListener("click", () => { recolhido = !recolhido; desenharEstado(); });
    $("dock-som").addEventListener("click", () => { mudo = !mudo; try { localStorage.setItem("pf-dock-mudo", mudo ? "1" : "0"); } catch (e) { /* */ } desenharEstado(); if (!mudo) bip("ok"); });
    $("dock").addEventListener("click", (e) => {
      const b = e.target.closest("[data-cli]");
      if (b && D.abrirCliente) D.abrirCliente(Number(b.dataset.cli));
    });
    document.addEventListener("click", () => { if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* */ } } if (audio && audio.state === "suspended") audio.resume(); }, { once: false });
    let pref = null; try { pref = localStorage.getItem("pf-dock"); } catch (e) { /* */ }
    if (pref !== "off" && window.innerWidth >= 900) abrir(false);   // no celular a previa da catraca fica desligada
  }

  function parar() { fechar(false); }

  // ---------- abrir / fechar ----------
  function abrir(salvar) {
    aberto = true;
    if (salvar) try { localStorage.setItem("pf-dock", "on"); } catch (e) { /* */ }
    $("dock").hidden = false; $("btn-dock").classList.add("ativo");
    desenharEstado();
    carregarRecentes().then(() => { iniciarLeitura(); conectar(); });
    clearInterval(timerRel); timerRel = setInterval(desenharHistorico, 20000);
  }
  function fechar(salvar) {
    aberto = false;
    if (salvar) try { localStorage.setItem("pf-dock", "off"); } catch (e) { /* */ }
    if (pedido) enviar("preview_parar", { id: pedido });
    derrubar();
    clearInterval(timerMsgs); timerMsgs = null; clearInterval(timerRel); clearTimeout(timerRetry); clearTimeout(timerPedido);
    $("dock").hidden = true; $("btn-dock").classList.remove("ativo"); document.body.classList.remove("dock-largo");
  }

  function desenharEstado() {
    $("dock").classList.toggle("recolhido", recolhido);
    document.body.classList.toggle("dock-largo", aberto && !recolhido);
    $("dock-min").textContent = recolhido ? "▢" : "–";
    $("dock-min").title = recolhido ? "Mostrar a câmera" : "Recolher";
    $("dock-som").textContent = mudo ? "🔕" : "🔔";
    $("dock-som").title = mudo ? "Som desligado (clique para ligar)" : "Som ligado: avisa quando alguém vencido passa ou não é reconhecido";
  }

  // ---------- mensagens (banco) ----------
  async function enviar(tipo, dados) {
    try { await D.sb.from("quiosque_msgs").insert({ de: "app", tipo, dados: dados || {} }); } catch (e) { /* */ }
  }

  async function carregarRecentes() {
    try {
      const { data } = await D.sb.from("quiosque_msgs").select("id,tipo,dados,criado_em").eq("de", "quiosque").order("id", { ascending: false }).limit(40);
      const lista = data || [];
      ultimoId = lista.length ? Math.max(...lista.map((m) => m.id)) : 0;
      const ev = lista.filter((m) => m.tipo === "evento").slice(0, 8).reverse();
      historico = []; vistos.clear();
      ev.forEach((m) => registrar(m.dados, false));
      desenharUltimo(); desenharHistorico();
    } catch (e) { ultimoId = 0; }
  }

  function iniciarLeitura() {
    clearInterval(timerMsgs);
    lerMsgs();
    timerMsgs = setInterval(lerMsgs, 1000);
  }
  async function lerMsgs() {
    if (lendo || !aberto) return; lendo = true;
    try {
      const { data, error } = await D.sb.from("quiosque_msgs").select("id,tipo,dados").eq("de", "quiosque").gt("id", ultimoId == null ? 0 : ultimoId).order("id");
      if (error) return;
      for (const m of data || []) {
        ultimoId = m.id;
        const d = m.dados || {};
        if (m.tipo === "evento") registrar(d, true);
        else if (m.tipo === "rtc_oferta" && d.id === pedido) await responderOferta(d);
        else if (m.tipo === "preview_erro" && d.id === pedido) { estado("erro", d.texto || "Câmera indisponível"); agendarRetry(8000); }
      }
    } catch (e) { /* proxima rodada */ } finally { lendo = false; }
  }

  // ---------- video (WebRTC) ----------
  function estado(tipo, texto) {
    const e = $("dock-estado");
    e.textContent = texto; e.className = "pill " + (tipo === "ok" ? "aberto" : tipo === "erro" ? "fechado" : "");
    $("dock-sem").hidden = tipo === "ok";
    $("dock-sem").textContent = tipo === "ok" ? "" : texto + (tipo === "erro" ? " — o quiosque está aberto e com a câmera ligada?" : "");
  }
  function derrubar() {
    if (pc) { try { pc.close(); } catch (e) { /* */ } }
    pc = null; pedido = null; ultimaFace = null;
    const v = $("dock-video"); if (v) v.srcObject = null;
    limparCaixa();
  }
  function conectar() {
    if (!aberto) return;
    derrubar();
    pedido = Math.random().toString(36).slice(2, 10);
    estado("espera", "Conectando…");
    enviar("preview_pedir", { id: pedido });
    clearTimeout(timerPedido);
    timerPedido = setTimeout(() => { if (aberto && (!pc || pc.connectionState !== "connected")) { estado("erro", "Quiosque não respondeu"); agendarRetry(4000); } }, 15000);
  }
  function agendarRetry(ms) { clearTimeout(timerRetry); timerRetry = setTimeout(conectar, ms); }

  async function responderOferta(d) {
    const meu = d.id;
    const p = new RTCPeerConnection({ iceServers: [] });
    pc = p;
    p.ontrack = (e) => { const v = $("dock-video"); v.srcObject = e.streams[0] || new MediaStream([e.track]); v.play().catch(() => {}); };
    p.ondatachannel = (e) => { e.channel.onmessage = (m) => { try { aoReceber(JSON.parse(m.data)); } catch (x) { /* */ } }; };
    p.onconnectionstatechange = () => {
      if (pc !== p) return;
      if (p.connectionState === "connected") { estado("ok", "Ao vivo"); clearTimeout(timerPedido); }
      else if (p.connectionState === "failed" || p.connectionState === "disconnected") { estado("erro", "Conexão perdida"); agendarRetry(3000); }
    };
    await p.setRemoteDescription({ type: "offer", sdp: d.sdp });
    await p.setLocalDescription(await p.createAnswer());
    await new Promise((ok) => {
      if (p.iceGatheringState === "complete") return ok();
      const t = setTimeout(ok, 2500);
      p.addEventListener("icegatheringstatechange", () => { if (p.iceGatheringState === "complete") { clearTimeout(t); ok(); } });
    });
    if (pc !== p || pedido !== meu) return;
    enviar("rtc_resposta", { id: meu, sdp: p.localDescription.sdp });
  }

  // ---------- dados que chegam pelo canal do video ----------
  function aoReceber(m) {
    if (m.t === "face") { ultimaFace = m; desenharCaixa(m); }
    else if (m.t === "tela") {
      const e = $("dock-tela");
      e.className = "dock-tela " + (m.classe || "neutro");
      e.innerHTML = `<b>${esc(m.m1)}</b>${m.m2 ? " · " + esc(m.m2) : ""}${m.m3 ? `<br><small>${esc(m.m3)}</small>` : ""}`;
    }
  }

  function enquadramento(m) {
    if (!m || !m.box) return ["Ninguém na frente da câmera", "neutro"];
    const [x, y, w, h] = m.box, cx = x + w / 2, cy = y + h / 2;
    if (m.larg < 16) return ["Muito longe — peça para se aproximar", "amb"];
    if (m.larg > 62) return ["Muito perto — peça para afastar um pouco", "amb"];
    if (x < 0.01 || y < 0.01 || x + w > 0.99 || y + h > 0.99) return ["Rosto cortado na borda", "amb"];
    if (Math.abs(cx - 0.5) > 0.22 || cy < 0.2 || cy > 0.8) return ["Fora do centro", "amb"];
    return ["Bom enquadramento", "ok"];
  }

  function limparCaixa() {
    const c = $("dock-canvas"); if (c) { const g = c.getContext("2d"); g.clearRect(0, 0, c.width, c.height); }
    const e = $("dock-enq"); if (e) { e.textContent = "—"; e.className = "dock-enq"; }
  }
  function desenharCaixa(m) {
    const cont = $("dock-palco"), c = $("dock-canvas"), v = $("dock-video");
    const cw = cont.clientWidth, ch = cont.clientHeight;
    if (!cw || !ch) return;
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const g = c.getContext("2d"); g.clearRect(0, 0, cw, ch);
    const [txt, cls] = enquadramento(m);
    const e = $("dock-enq"); e.textContent = txt; e.className = "dock-enq " + cls;
    if (!m.box) return;
    const vw = v.videoWidth || 16, vh = v.videoHeight || 9, k = Math.min(cw / vw, ch / vh), dw = vw * k, dh = vh * k, ox = (cw - dw) / 2, oy = (ch - dh) / 2;
    g.lineWidth = 3; g.strokeStyle = cls === "ok" ? "#22E36B" : "#FACC15";
    g.strokeRect(ox + m.box[0] * dw, oy + m.box[1] * dh, m.box[2] * dw, m.box[3] * dh);
  }

  // ---------- passagens (eventos) ----------
  function situacaoTexto(d) {
    if (d.dias == null) return "";
    if (d.dias < 0) return `vencida há ${-d.dias} dia${d.dias === -1 ? "" : "s"} (${fmtData(d.vencimento)})`;
    if (d.dias === 0) return "vence hoje";
    if (d.dias <= 5) return `vence em ${d.dias} dia${d.dias === 1 ? "" : "s"} (${fmtData(d.vencimento)})`;
    return `em dia até ${fmtData(d.vencimento)}`;
  }
  function classificar(d) {
    if (d.resultado === "negado") return ["bad", "ACESSO NEGADO", "Mensalidade " + situacaoTexto(d)];
    if (d.resultado === "duvida") {
      const n = (d.candidatos || []).map((c) => String(c.nome || "?").split(" ").slice(0, 2).join(" ")).slice(0, 2);
      return ["warn", "DÚVIDA: " + n.join(" ou "), "Rostos parecidos. Confira quem é e use Liberar catraca"];
    }
    if (d.resultado === "nao_reconhecido") return ["warn", "NÃO RECONHECIDO", "O rosto não bateu com nenhum cliente"];
    if (d.resultado === "manual") return ["neutro", "LIBERADO MANUALMENTE", "Pela recepção"];
    if (d.situacao === "vencido") return ["warn", String(d.nome || "").toUpperCase(), "VENCIDO · mensalidade " + situacaoTexto(d) + " · catraca liberada"];
    if (d.dias != null && d.dias <= 5) return ["warn", String(d.nome || "").toUpperCase(), "Em dia, mas " + situacaoTexto(d)];
    return ["ok", String(d.nome || "").toUpperCase(), "Em dia · " + situacaoTexto(d)];
  }

  function registrar(d, ao_vivo) {
    if (!d || !d.ev || vistos.has(d.ev)) return;
    vistos.add(d.ev);
    historico.push(d); if (historico.length > 8) historico.shift();
    if (ao_vivo) {
      desenharUltimo(); desenharHistorico();
      const c = classificar(d)[0];
      if (c === "bad" || c === "warn") bip(c);
    }
  }

  function quando(s) {
    const seg = Math.round((Date.now() - new Date(s).getTime()) / 1000);
    if (seg < 15) return "agora"; if (seg < 90) return "há " + seg + " s";
    if (seg < 3600) return "há " + Math.round(seg / 60) + " min";
    return hora(s);
  }
  function desenharUltimo() {
    const u = historico[historico.length - 1], el = $("dock-ultimo");
    if (!u) { el.className = "dock-ultimo neutro"; el.innerHTML = '<span class="muted">Nenhuma passagem ainda.</span>'; return; }
    const [cls, t1, t2] = classificar(u);
    el.className = "dock-ultimo " + cls;
    el.innerHTML = `<div class="du-t1">${esc(t1)}</div><div class="du-t2">${esc(t2)}</div>` +
      `<div class="du-t3"><span>${quando(u.quando)}${u.catraca === false ? " · catraca desconectada" : ""}</span>` +
      (u.cliente_id ? `<button type="button" class="btn mini" data-cli="${u.cliente_id}">Abrir no balcão</button>` : "") + `</div>`;
  }
  function desenharHistorico() {
    desenharUltimo();
    const ul = $("dock-hist");
    ul.innerHTML = [...historico].reverse().slice(1).map((d) => {
      const [cls, t1] = classificar(d);
      const nome = d.nome ? esc(String(d.nome).split(" ").slice(0, 2).join(" ")) : esc(t1);
      return `<li class="${cls}"><span class="ponto"></span><span class="h-nome">${nome}</span><span class="h-q">${quando(d.quando)}</span></li>`;
    }).join("");
  }

  function bip(tipo) {
    if (mudo || !audio || audio.state !== "running") return;
    try {
      const notas = tipo === "bad" ? [330, 220] : tipo === "warn" ? [660, 520] : [880];
      notas.forEach((f, i) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = f; o.type = "sine"; o.connect(g); g.connect(audio.destination);
        const t = audio.currentTime + i * 0.18;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        o.start(t); o.stop(t + 0.18);
      });
    } catch (e) { /* */ }
  }

  window.PFPrev = { init, parar };
})();
