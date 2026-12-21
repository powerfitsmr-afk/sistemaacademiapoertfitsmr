/* Power Fitness - cadastro do rosto pela camera do aparelho em uso (celular, tablet ou notebook).
   Nenhuma foto e guardada: so a impressao numerica (embedding) do rosto, igual ao cadastro da catraca. */
(function () {
  "use strict";
  const AMOSTRAS = 8;
  const INSTR = ["Olhe de frente", "Olhe de frente", "Vire um pouco o rosto para a esquerda", "Vire um pouco o rosto para a direita", "Levante um pouco o queixo", "Abaixe um pouco o queixo", "Olhe de frente e sorria", "Olhe de frente de novo"];
  const cfg = { limite: 0.6, margem: 0.05 };
  let sb = null, aviso = null, aoFim = null, aoSalvar = null;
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

  // ----- qualidade da "foto": luz e nitidez do rosto (a imagem em si nunca e guardada) -----
  const cvQ = document.createElement("canvas"); cvQ.width = cvQ.height = 96;
  const cxQ = cvQ.getContext("2d", { willReadFrequently: true });
  function qualidade(v, box) {
    const [x, y, w, h] = box;
    cxQ.drawImage(v, Math.max(0, x), Math.max(0, y), Math.max(8, w), Math.max(8, h), 0, 0, 96, 96);
    const d = cxQ.getImageData(0, 0, 96, 96).data, N = 96;
    const g = new Float32Array(N * N); let soma = 0;
    for (let i = 0; i < g.length; i++) { g[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2]; soma += g[i]; }
    let m = 0, q = 0, c = 0;
    for (let yy = 1; yy < N - 1; yy++) for (let xx = 1; xx < N - 1; xx++) {
      const i = yy * N + xx, l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - N] - g[i + N];
      m += l; q += l * l; c++;
    }
    m /= c;
    return { luz: soma / g.length, nitidez: q / c - m * m };   // nitidez = variancia do laplaciano (maior = mais nitido)
  }
  const FRONTAL = [0, 1, 6, 7];   // posicoes da sequencia em que o cliente olha de frente (boas para a foto de perfil)
  function recortarFoto(v, box) {
    const [x, y, w, h] = box, W = v.videoWidth, H = v.videoHeight;
    let lado = Math.max(w, h) * 1.9;
    lado = Math.min(lado, W, H);
    let cx = x + w / 2, cy = y + h / 2 - h * 0.05;
    cx = Math.min(Math.max(cx, lado / 2), W - lado / 2); cy = Math.min(Math.max(cy, lado / 2), H - lado / 2);
    const c = document.createElement("canvas"); c.width = c.height = 400;
    c.getContext("2d").drawImage(v, cx - lado / 2, cy - lado / 2, lado, lado, 0, 0, 400, 400);
    return c;
  }
  function flash() {
    const el = $("cel-flash"); if (el) { el.classList.remove("on"); void el.offsetWidth; el.classList.add("on"); }
    try { if (navigator.vibrate) navigator.vibrate(40); } catch (e) { /* */ }
  }

  // Para cada "foto", junta varios quadros em ~1 s e fica com o mais nitido.
  async function quadroCadastro(s, f, v) {
    const nome = primeiroNome(s.cliente.nome), n = s.amostras.length;
    if (Date.now() - s.inicio > 180000) { fechar(); aviso("Tempo esgotado. Tente de novo.", true); return; }
    const recomecar = (msg) => { s.cand = []; tela("neutro", nome, msg); };
    if (!f || !f.embedding || !f.embedding.length) { recomecar("Mostre o rosto para a câmera"); return; }
    const W = v.videoWidth, H = v.videoHeight;
    const larg = (f.box[2] / W) * 100;
    if (larg < 22) { recomecar("Aproxime um pouco a câmera"); return; }
    if (larg > 70) { recomecar("Afaste um pouco a câmera"); return; }
    const cxr = (f.box[0] + f.box[2] / 2) / W, cyr = (f.box[1] + f.box[3] / 2) / H;
    if (Math.abs(cxr - 0.5) > 0.3 || Math.abs(cyr - 0.5) > 0.36) { recomecar("Centralize o rosto na moldura"); return; }
    if ((f.score || 0) < 0.75) { recomecar("Procure um lugar mais iluminado"); return; }
    if (Date.now() - s.ultimaEm < 1400) { tela("neutro", nome, `${INSTR[n] || ""} (${n}/${AMOSTRAS})`); return; }
    const q = qualidade(v, f.box);
    if (q.luz < 55) { recomecar("Pouca luz no rosto. Vire para a claridade"); return; }
    if (q.luz > 220) { recomecar("Luz forte demais. Saia do reflexo"); return; }
    tela("neutro", nome, `${INSTR[n] || ""} (${n}/${AMOSTRAS})`);
    if (n) {
      const parecido = window.PFRostos.sim(s.amostras[0], f.embedding);
      if (parecido < 0.45) { s.cand = []; tela("warn", "Parece outra pessoa", "Só o cliente deve aparecer na câmera"); return; }
    }
    if (!s.cand) s.cand = [];
    if (!s.cand.length) s.candDesde = Date.now();
    s.cand.push({ emb: Array.from(f.embedding), nitidez: q.nitidez, score: f.score || 0, foto: FRONTAL.includes(n) ? recortarFoto(v, f.box) : null });
    if (s.cand.length < 4 && Date.now() - s.candDesde < 1100) return;
    const melhor = s.cand.reduce((a, b) => (b.nitidez * b.score > a.nitidez * a.score ? b : a));
    s.cand = [];
    if (melhor.nitidez < 6) { tela("warn", "Imagem tremida", "Segure o celular firme e espere focar"); return; }
    if (melhor.foto) { const qual = melhor.nitidez * melhor.score; if (!s.foto || qual > s.fotoQ) { s.foto = melhor.foto; s.fotoQ = qual; } }
    s.amostras.push(melhor.emb); s.ultimaEm = Date.now(); pontos(s.amostras.length); flash();
    if (s.amostras.length >= AMOSTRAS) await concluir(s);
  }

  async function concluir(s) {
    const PF = window.PFRostos;
    s.fase = "salvando"; tela("neutro", "Guardando…", "Só um instante");
    try { await s.sincronizado; } catch (e) { /* segue */ }
    let pior = null;
    for (const a of s.amostras) { const r = PF.achar(a, s.cliente.id); if (r.cliente_id && r.sim >= cfg.limite && (!pior || r.sim > pior.sim)) pior = r; }
    if (pior) {
      const outro = PF.status(pior.cliente_id) || { nome: "outro cliente", codigo: "?" };
      const pct = Math.round(pior.sim * 100);
      if (pior.sim >= 0.8) { fechar(); aviso(`Este rosto é praticamente igual ao de ${outro.nome} (código ${outro.codigo}), ${pct}% de semelhança. Parece o mesmo cliente cadastrado duas vezes.`, true); return; }
      // semelhanca media: pode ser outra pessoa parecida. Quem esta no balcao decide.
      const seguir = confirm(`Este rosto lembra ${outro.nome} (código ${outro.codigo}), ${pct}% de semelhança.\n\nSe NÃO é a mesma pessoa, toque em OK para cadastrar mesmo assim.\nSe for a mesma pessoa, toque em Cancelar.`);
      if (!seguir) { fechar(); aviso("Cadastro cancelado. Confira se o cliente já não tem outro cadastro.", true); return; }
    }
    const { error } = await sb.rpc("cadastrar_rosto", { p_cliente: s.cliente.id, p_amostras: s.amostras.map(PF.arredondar), p_modelo: PF.modelo, p_consentimento: true });
    if (error) { fechar(); aviso(error.message || "Não consegui guardar o rosto.", true); return; }
    if (aoSalvar) { try { aoSalvar(s.cliente.id); } catch (e) { /* */ } }   // avisa a catraca na hora
    if (s.foto) {
      try {
        const blob = await new Promise((ok) => s.foto.toBlob(ok, "image/jpeg", 0.8));
        const up = await sb.storage.from("fotos-clientes").upload(`${s.cliente.id}.jpg`, blob, { upsert: true, contentType: "image/jpeg", cacheControl: "3600" });
        if (up.error) throw up.error;
        const reg = await sb.rpc("registrar_foto_cliente", { p_cliente: s.cliente.id });
        if (reg.error) throw reg.error;
      } catch (e) { s.fotoErro = e && e.message ? e.message : "erro"; }
    }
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
      const id = s.cliente.id, falhaFoto = s.fotoErro; await esperar(1600); fechar();
      aviso(falhaFoto ? "Rosto cadastrado e testado, mas a foto de perfil não foi salva (" + falhaFoto + "). Confira se rodou o arquivo v10 no Supabase." : "Rosto cadastrado e testado, com foto de perfil!", !!falhaFoto);
      if (aoFim) aoFim(id, true);
    }
  }

  function iniciar(opcoes) {
    sb = opcoes.sb; aviso = opcoes.aviso; aoFim = opcoes.aoFim; aoSalvar = opcoes.aoSalvar;
    $("cel-fechar").addEventListener("click", () => { fechar(); });
    $("cel-virar").addEventListener("click", async () => {
      const s = sessao; if (!s) return;
      s.frente = !s.frente;
      try { await ligarCamera(s); } catch (e) { s.frente = !s.frente; try { await ligarCamera(s); } catch (e2) { /* */ } aviso("Não consegui trocar de câmera.", true); }
    });
  }
  window.PFCel = { iniciar, abrir };
})();
