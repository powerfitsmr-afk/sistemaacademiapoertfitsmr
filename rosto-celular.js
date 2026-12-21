/* Power Fitness - cadastro do rosto pela camera do aparelho em uso (celular, tablet ou notebook).
   Nenhuma foto e guardada: so a impressao numerica (embedding) do rosto, igual ao cadastro da catraca. */
(function () {
  "use strict";
  const AMOSTRAS = 5;
  const INSTR = ["Olhe de frente", "Olhe de frente", "Vire um pouco o rosto para a esquerda", "Vire um pouco o rosto para a direita", "Olhe de frente de novo"];
  const cfg = { limite: 0.6, margem: 0.05 };
  let sb = null, aviso = null, aoFim = null;
  let motor = null;           // promessa do motor de reconhecimento
  let sessao = null;          // cadastro em andamento
  let trava = null;           // wake lock (tela acesa)
  const $ = (id) => document.getElementById(id);
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  const primeiroNome = (n) => String(n || "").trim().split(/\s+/)[0] || "";

  function carregarScript(src) {
    return new Promise((ok, erro) => {
      const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => erro(new Error("Não consegui baixar o reconhecimento facial. Confira a internet."));
      document.head.appendChild(s);
    });
  }
  async function prepararMotor(status) {
    if (!window.Human) { status("Baixando o reconhecimento facial…"); await carregarScript("https://cdn.jsdelivr.net/npm/@vladmandic/human/dist/human.js"); }
    if (!window.PFRostos) await carregarScript("rostos.js");
    if (!motor) motor = window.PFRostos.carregar(status).catch((e) => { motor = null; throw e; });
    await motor;
  }
  async function carregarConfig() {
    try {
      const { data } = await sb.from("config").select("chave,valor");
      const m = Object.fromEntries((data || []).map((d) => [d.chave, d.valor]));
      if (m.limite_similaridade) cfg.limite = Number(m.limite_similaridade);
      if (m.margem_similaridade) cfg.margem = Number(m.margem_similaridade);
    } catch (e) { /* usa o padrao */ }
  }

  function tela(classe, m1, m2) {
    $("cel-faixa").className = "cel-faixa " + (classe || "neutro");
    $("cel-m1").textContent = m1 || ""; $("cel-m2").textContent = m2 || "";
  }
  function pontos(n) {
    $("cel-pontos").innerHTML = n == null ? "" : Array.from({ length: AMOSTRAS }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("");
  }

  async function ligarCamera(s) {
    if (s.stream) s.stream.getTracks().forEach((t) => t.stop());
    const restr = { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: s.frente ? "user" : "environment" } };
    const stream = await navigator.mediaDevices.getUserMedia({ video: restr, audio: false });
    s.stream = stream;
    const v = $("cel-video");
    v.classList.toggle("espelho", s.frente);
    v.srcObject = stream; await v.play();
  }

  function fechar() {
    const s = sessao; sessao = null;
    if (s && s.stream) s.stream.getTracks().forEach((t) => t.stop());
    const v = $("cel-video"); if (v) v.srcObject = null;
    $("cel").hidden = true; document.body.classList.remove("cel-aberto");
    if (trava) { try { trava.release(); } catch (e) { /* */ } trava = null; }
  }

  async function abrir(cliente) {
    if (sessao) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { aviso("Este aparelho/navegador não deixa usar a câmera. Abra o sistema pelo Chrome, com https.", true); return; }
    const s = sessao = { cliente, amostras: [], ultimaEm: 0, inicio: 0, frente: false, stream: null, fase: "carregando", sincronizado: null };
    $("cel").hidden = false; document.body.classList.add("cel-aberto"); pontos(null);
    tela("neutro", primeiroNome(cliente.nome), "Abrindo a câmera…");
    try { if (navigator.wakeLock) trava = await navigator.wakeLock.request("screen"); } catch (e) { /* segue */ }
    try {
      await ligarCamera(s);
      tela("neutro", primeiroNome(cliente.nome), "Preparando o reconhecimento…");
      await Promise.all([carregarConfig(), prepararMotor((t) => { if (sessao === s) tela("neutro", primeiroNome(cliente.nome), t); })]);
    } catch (e) {
      if (sessao !== s) return;
      const negou = e && /Permission|NotAllowed|denied/i.test(e.name + e.message);
      fechar(); aviso(negou ? "A câmera foi bloqueada. Toque no cadeado do endereço, permita a Câmera e tente de novo." : (e.message || "Não consegui abrir a câmera."), true);
      return;
    }
    if (sessao !== s) return;
    // baixa os rostos ja cadastrados para avisar se este rosto ja pertence a outro cliente
    s.sincronizado = window.PFRostos.sincronizar(sb).catch(() => null);
    s.fase = "cadastro"; s.inicio = Date.now(); pontos(0);
    tela("neutro", primeiroNome(cliente.nome), "Olhe para a câmera");
    laco(s);
  }

  async function laco(s) {
    const PF = window.PFRostos, v = $("cel-video");
    while (sessao === s) {
      try {
        if (!v.videoWidth || v.readyState < 2) { await esperar(150); continue; }
        const r = await PF.detectar(v, true);
        if (sessao !== s) return;
        const f = r && r.face && r.face[0];
        if (s.fase === "cadastro") await quadroCadastro(s, f, v);
        else if (s.fase === "teste") await quadroTeste(s, f, v);
      } catch (e) { /* tenta o proximo quadro */ }
      await esperar(80);
    }
  }

  async function quadroCadastro(s, f, v) {
    const nome = primeiroNome(s.cliente.nome), n = s.amostras.length;
    if (Date.now() - s.inicio > 120000) { fechar(); aviso("Tempo esgotado. Tente de novo.", true); return; }
    if (!f || !f.embedding || !f.embedding.length) { tela("neutro", nome, "Mostre o rosto para a câmera"); return; }
    const larg = (f.box[2] / v.videoWidth) * 100;
    if (larg < 22) { tela("neutro", nome, "Aproxime um pouco a câmera"); return; }
    if (larg > 70) { tela("neutro", nome, "Afaste um pouco a câmera"); return; }
    if ((f.score || 0) < 0.75) { tela("neutro", nome, "Procure um lugar mais iluminado"); return; }
    tela("neutro", nome, `${INSTR[n] || ""} (${n}/${AMOSTRAS})`);
    if (Date.now() - s.ultimaEm < 1800) return;
    if (n) {
      const parecido = window.PFRostos.sim(s.amostras[0], f.embedding);
      if (parecido < 0.45) { tela("warn", "Parece outra pessoa", "Só o cliente deve aparecer na câmera"); return; }
    }
    s.amostras.push(Array.from(f.embedding)); s.ultimaEm = Date.now(); pontos(s.amostras.length);
    if (s.amostras.length >= AMOSTRAS) await concluir(s);
  }

  async function concluir(s) {
    const PF = window.PFRostos;
    s.fase = "salvando"; tela("neutro", "Guardando…", "Só um instante");
    try { await s.sincronizado; } catch (e) { /* segue */ }
    for (const a of s.amostras) {
      const r = PF.achar(a, s.cliente.id);
      if (r.cliente_id && r.sim >= cfg.limite) {
        const outro = PF.status(r.cliente_id) || { nome: "outro cliente", codigo: "?" };
        fechar(); aviso(`Este rosto parece com ${outro.nome} (código ${outro.codigo}). Confira antes de cadastrar.`, true); return;
      }
    }
    const { error } = await sb.rpc("cadastrar_rosto", { p_cliente: s.cliente.id, p_amostras: s.amostras.map(PF.arredondar), p_modelo: PF.modelo, p_consentimento: true });
    if (error) { fechar(); aviso(error.message || "Não consegui guardar o rosto.", true); return; }
    try { await PF.sincronizar(sb); } catch (e) { /* segue */ }
    s.fase = "teste"; s.testeAte = Date.now() + 12000; s.ok = 0; pontos(null);
    tela("ok", "Cadastrado!", "Agora olhe de novo para testar");
  }

  async function quadroTeste(s, f, v) {
    const PF = window.PFRostos;
    if (Date.now() > s.testeAte) { const id = s.cliente.id; fechar(); aviso("Rosto guardado, mas o teste não confirmou. Se preferir, refaça o cadastro.", true); if (aoFim) aoFim(id, false); return; }
    if (!f || !f.embedding || !f.embedding.length || (f.box[2] / v.videoWidth) * 100 < 20) return;
    const r = PF.achar(f.embedding);
    if (r.cliente_id === s.cliente.id && PF.reconhecido(r, cfg.limite, cfg.margem)) s.ok++; else s.ok = 0;
    if (s.ok >= 2) {
      s.fase = "fim"; tela("ok", "Pronto!", "Rosto cadastrado e testado");
      const id = s.cliente.id; await esperar(1600); fechar(); aviso("Rosto cadastrado e testado com sucesso!", false); if (aoFim) aoFim(id, true);
    }
  }

  function iniciar(opcoes) {
    sb = opcoes.sb; aviso = opcoes.aviso; aoFim = opcoes.aoFim;
    $("cel-fechar").addEventListener("click", () => { fechar(); });
    $("cel-virar").addEventListener("click", async () => {
      const s = sessao; if (!s) return;
      s.frente = !s.frente;
      try { await ligarCamera(s); } catch (e) { s.frente = !s.frente; try { await ligarCamera(s); } catch (e2) { /* */ } aviso("Não consegui trocar de câmera.", true); }
    });
  }
  window.PFCel = { iniciar, abrir };
})();
