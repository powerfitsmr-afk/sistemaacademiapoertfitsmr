/* Power Fitness - app da recepcao e dos donos */
(function () {
  "use strict";

  const cfg = window.CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const R = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const FORMAS = { dinheiro: "Dinheiro", pix: "Pix", debito: "Débito", credito: "Crédito", boleto: "Boleto", transferencia: "Transferência" };

  // ---------- datas (sempre no fuso de Sao Paulo) ----------
  const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const fmtData = (s) => { if (!s) return "—"; const [a, m, d] = String(s).slice(0, 10).split("-"); return `${d}/${m}/${a}`; };
  const fmtHora = (s) => new Date(s).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
  const fmtDataHora = (s) => new Date(s).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
  function somaDias(str, n) { const [a, m, d] = str.split("-").map(Number); const x = new Date(Date.UTC(a, m - 1, d + n)); return x.toISOString().slice(0, 10); }
  const maxData = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
  const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const nomeMes = (s) => { const [a, m] = s.split("-"); return `${MESES[Number(m) - 1]}/${a.slice(2)}`; };
  const nomeMesLongo = (s) => { const [a, m] = s.split("-"); return `${["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"][Number(m) - 1]} de ${a}`; };

  // ---------- numeros digitados ("1.234,50" ou "50") ----------
  function lerValor(txt) {
    if (txt == null) return NaN;
    let t = String(txt).trim().replace(/[R$\s]/g, "");
    if (!t) return NaN;
    if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
    const n = Number(t);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  }
  const paraCampo = (n) => Number(n).toFixed(2).replace(".", ",");

  // ---------- estado ----------
  let sb = null;
  let papel = null;
  let caixa = null;          // caixa aberto (ou null)
  let planos = [];
  let categorias = [];
  let cliente = null;        // cliente selecionado no balcao
  let formaPag = null;
  let formaDesp = "dinheiro";
  let pongResolve = null, pongRef = null;   // conversa com o quiosque (pelo banco)
  let ultimaMsgQuiosque = null, pollQuiosque = null, pollAte = 0, lendoQ = false;
  let produtos = [];
  let carrinho = new Map();  // produto_id -> quantidade
  let formaVenda = null;
  let timerBusca = null;
  let seqBusca = 0;

  function toast(msg, erro) {
    const t = $("toast");
    t.textContent = msg; t.className = "toast" + (erro ? " erro" : ""); t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), erro ? 6000 : 3200);
  }
  function mostrarMsg(id, texto, erro) { const e = $(id); e.textContent = texto; e.className = "msg" + (erro ? " erro" : ""); e.hidden = !texto; }
  function msgErro(err) {
    const m = (err && (err.message || err.error_description)) || String(err);
    if (/Abra o caixa/i.test(m)) return "Abra o caixa antes de receber pagamentos.";
    if (/Sem permissao/i.test(m)) return "Seu usuário não tem permissão para isso.";
    if (/row-level security|permission denied/i.test(m)) return "Sem permissão para esta ação.";
    if (/Failed to fetch|NetworkError/i.test(m)) return "Sem conexão com a internet. Tente de novo.";
    return m;
  }

  // ---------- inicio ----------
  if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));

  async function iniciar() {
    if (!window.supabase || !cfg.SUPABASE_URL || /COLE_AQUI/.test(cfg.SUPABASE_URL) || /COLE_AQUI/.test(cfg.SUPABASE_ANON_KEY || "")) {
      $("tela-login").hidden = false;
      const e = $("login-erro");
      e.textContent = "Falta configurar o arquivo config.js com a URL e a chave pública do Supabase.";
      e.hidden = false; e.className = "erro";
      return;
    }
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
    if (window.PFRel) PFRel.init({ sb, toast, msgErro });
    if (window.PFDiag) PFDiag.iniciar({ sb });
    if (window.PFEquipe) PFEquipe.iniciar({ sb, toast, msgErro, pedir });
    if (window.PFCel) PFCel.iniciar({ sb, aviso: (t, erro) => toast(t, !!erro), aoSalvar: () => { enviarQuiosque("sincronizar").catch(() => {}); }, aoFim: (id) => { if (cliente && cliente.id === id) atualizarLinhaRosto(id); if (!$("aba-rostos").hidden) carregarRostos(); } });
    ligarEventos();
    const { data } = await sb.auth.getSession();
    if (data && data.session) await entrar(data.session.user); else $("tela-login").hidden = false;
    sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") location.reload(); });
  }

  async function entrar(user) {
    const { data: p, error } = await sb.rpc("papel_atual");
    if (error || !p || p === "dispositivo") {
      await sb.auth.signOut();
      const e = $("login-erro");
      e.textContent = error ? msgErro(error) : "Este usuário ainda não tem perfil no sistema. Peça ao administrador.";
      e.hidden = false; e.className = "erro";
      $("tela-login").hidden = false;
      return;
    }
    papel = p;
    $("tela-login").hidden = true; $("app").hidden = false;
    $("quem").textContent = (user.email || "") + (papel === "admin" ? " · dono" : " · recepção");
    document.querySelectorAll("[data-admin]").forEach((b) => (b.hidden = papel !== "admin"));
    await Promise.all([carregarPlanos(), carregarCategorias(), carregarCaixa()]);
    irPara("balcao");
    if (window.PFPrev) PFPrev.init({ sb, abrirCliente: abrirClientePorId });
  }

  function ligarEventos() {
    $("form-login").addEventListener("submit", async (e) => {
      e.preventDefault();
      $("login-erro").hidden = true;
      const { data, error } = await sb.auth.signInWithPassword({ email: $("login-email").value.trim(), password: $("login-senha").value });
      if (error) { const el = $("login-erro"); el.textContent = /Invalid login/i.test(error.message) ? "E-mail ou senha incorretos." : msgErro(error); el.hidden = false; el.className = "erro"; return; }
      await entrar(data.user);
    });
    $("btn-sair").addEventListener("click", () => sb.auth.signOut());
    $("abas").addEventListener("click", (e) => { const b = e.target.closest("button[data-aba]"); if (b) irPara(b.dataset.aba); });
    document.addEventListener("click", (e) => { const a = e.target.closest("[data-ir]"); if (a) { e.preventDefault(); irPara(a.dataset.ir); } });

    // balcao
    $("busca").addEventListener("input", () => { clearTimeout(timerBusca); timerBusca = setTimeout(buscar, 250); });
    $("formas").addEventListener("click", (e) => { const b = e.target.closest("button[data-forma]"); if (!b) return; formaPag = b.dataset.forma; marcarFormas("formas", formaPag); atualizarBotaoReceber(); });
    $("c-plano-sel").addEventListener("change", () => { const p = planos.find((x) => String(x.id) === $("c-plano-sel").value); if (p) $("c-valor").value = paraCampo(p.valor); atualizarPrevia(); });
    $("c-valor").addEventListener("input", atualizarBotaoReceber);
    $("btn-receber").addEventListener("click", receber);

    // caixa
    $("btn-abrir").addEventListener("click", abrirCaixa);
    $("f-contado").addEventListener("input", atualizarFechamento);
    $("f-deixar").addEventListener("input", atualizarFechamento);
    $("btn-fechar").addEventListener("click", fecharCaixa);

    // despesas
    $("d-formas").addEventListener("click", (e) => { const b = e.target.closest("button[data-forma]"); if (!b) return; formaDesp = b.dataset.forma; marcarFormas("d-formas", formaDesp); });
    $("d-pago").addEventListener("change", () => { $("d-forma-box").hidden = !$("d-pago").checked; });
    $("btn-despesa").addEventListener("click", salvarDespesa);
    $("d-apagar").addEventListener("click", pagarDespesa);

    // rostos e quiosque
    $("btn-quiosque").addEventListener("click", abrirQuiosque);
    $("btn-liberar").addEventListener("click", liberarCatraca);
    $("btn-rosto").addEventListener("click", () => cliente && iniciarCadastroRosto(cliente.id, cliente.nome));
    $("btn-apagar-rosto").addEventListener("click", apagarRosto);
    $("btn-cancelar-rosto").addEventListener("click", () => { enviarQuiosque("cancelar").catch(() => {}); $("faixa-rosto").hidden = true; });
    $("r-busca").addEventListener("input", () => { clearTimeout(timerBusca); timerBusca = setTimeout(carregarRostos, 250); });
    $("r-lista").addEventListener("click", (e) => { const b = e.target.closest("button[data-rosto]"); if (b) iniciarCadastroRosto(Number(b.dataset.rosto), b.dataset.nome); });

    // clientes
    $("btn-novo-cliente").addEventListener("click", novoCliente);
    $("btn-editar-cliente").addEventListener("click", editarCliente);

    // vender
    $("v-busca").addEventListener("input", desenharGrade);
    $("v-grade").addEventListener("click", (e) => { const b = e.target.closest("button[data-prod]"); if (b) addCarrinho(Number(b.dataset.prod)); });
    $("v-itens").addEventListener("click", (e) => { const b = e.target.closest("button[data-q]"); if (b) mudarQtd(Number(b.dataset.id), Number(b.dataset.q)); });
    $("v-formas").addEventListener("click", (e) => { const b = e.target.closest("button[data-forma]"); if (!b) return; formaVenda = b.dataset.forma; marcarFormas("v-formas", formaVenda); desenharCarrinho(); });
    $("v-recebido").addEventListener("input", desenharCarrinho);
    $("btn-limpar").addEventListener("click", () => { carrinho.clear(); formaVenda = null; marcarFormas("v-formas", null); $("v-recebido").value = ""; mostrarMsg("v-msg", ""); desenharCarrinho(); });
    $("btn-vender").addEventListener("click", finalizarVenda);

    // produtos
    $("btn-novo-prod").addEventListener("click", novoProduto);
    $("p-lista").addEventListener("click", acaoProduto);
    $("movimentos").addEventListener("click", cancelarVendaClick);

    // painel
    $("p-mes").addEventListener("change", carregarPainel);
  }

  function marcarFormas(boxId, forma) { $(boxId).querySelectorAll("button").forEach((b) => b.classList.toggle("sel", b.dataset.forma === forma)); }

  // dono e recepcao fazem tudo, menos relatorios, painel e equipe
  const podeGerir = () => papel === "admin" || papel === "recepcao";

  function irPara(aba) {
    document.querySelectorAll(".aba").forEach((s) => (s.hidden = s.id !== "aba-" + aba));
    document.querySelectorAll("#abas button").forEach((b) => b.classList.toggle("ativa", b.dataset.aba === aba));
    if (aba === "balcao") { atualizarAvisoCaixa(); $("busca").focus(); }
    if (aba === "vender") { atualizarAvisoCaixa(); carregarProdutos().then(() => { desenharGrade(); desenharCarrinho(); }); $("v-busca").focus(); }
    if (aba === "produtos") carregarProdutos().then(listarProdutos);
    if (aba === "rostos") carregarRostos();
    if (aba === "caixa") carregarTelaCaixa();
    if (aba === "despesas") carregarDespesas();
    if (aba === "painel") iniciarPainel();
    if (aba === "relatorios" && window.PFRel) PFRel.abrir();
    if (aba === "equipe" && window.PFEquipe) PFEquipe.abrir();
  }

  // ---------- dados base ----------
  async function carregarPlanos() {
    const { data, error } = await sb.from("planos").select("id,nome,valor,duracao_dias").eq("ativo", true).order("nome");
    if (error) { toast(msgErro(error), true); return; }
    planos = data || [];
  }
  async function carregarCategorias() {
    const { data, error } = await sb.from("categorias_despesa").select("id,nome").eq("ativo", true).order("nome");
    if (error) { toast("Rode o arquivo v3 do banco: " + msgErro(error), true); return; }
    categorias = data || [];
    $("d-cat").innerHTML = categorias.map((c) => `<option value="${c.id}">${esc(c.nome)}</option>`).join("");
  }
  async function carregarCaixa() {
    const { data, error } = await sb.from("caixas").select("*").eq("status", "aberto").maybeSingle();
    if (error) { toast("Rode o arquivo v3 do banco: " + msgErro(error), true); caixa = null; }
    else caixa = data || null;
    const p = $("pill-caixa");
    p.textContent = caixa ? "Caixa aberto" : "Caixa fechado";
    p.className = "pill " + (caixa ? "aberto" : "fechado");
    atualizarAvisoCaixa();
  }
  function atualizarAvisoCaixa() { $("aviso-caixa").hidden = !!caixa; $("aviso-caixa-v").hidden = !!caixa; atualizarBotaoReceber(); desenharCarrinho(); }

  // ---------- balcao ----------
  async function buscar() {
    const q = $("busca").value.trim().replace(/[%_,()]/g, " ").trim();
    const ul = $("resultados");
    const minha = ++seqBusca;
    if (q.length < 2) { ul.innerHTML = ""; $("busca-vazio").hidden = true; return; }
    let req = sb.from("v_clientes_situacao").select("id,nome,cpf,codigo_acesso,vencimento,situacao").eq("ativo", true).order("nome").limit(15);
    if (/^\d+$/.test(q)) {
      const pad = q.padStart(6, "0");
      req = req.or(`codigo_acesso.eq.${q},codigo_acesso.eq.${pad},cpf.eq.${q}`);
    } else {
      req = req.ilike("nome", `%${q}%`);
    }
    const { data, error } = await req;
    if (minha !== seqBusca) return;
    if (error) { toast(msgErro(error), true); return; }
    $("busca-vazio").hidden = (data || []).length > 0;
    ul.innerHTML = (data || []).map((c) => `
      <li data-id="${c.id}" class="${cliente && cliente.id === c.id ? "sel" : ""}">
        <div><div class="nome">${esc(c.nome)}</div><div class="sub">Código ${esc(c.codigo_acesso || "—")} · vence ${fmtData(c.vencimento)}</div></div>
        <span class="selo ${esc(c.situacao)}">${rotuloSituacao(c.situacao)}</span>
      </li>`).join("");
    ul.querySelectorAll("li").forEach((li) => li.addEventListener("click", () => abrirCliente(Number(li.dataset.id), data.find((x) => x.id === Number(li.dataset.id)))));
  }
  async function abrirClientePorId(id) {
    const { data, error } = await sb.from("v_clientes_situacao").select("id,nome,cpf,codigo_acesso,vencimento,situacao").eq("id", id).maybeSingle();
    if (error || !data) { toast("Não foi possível abrir o cliente.", true); return; }
    irPara("balcao");
    abrirCliente(id, data);
  }
  const rotuloSituacao = (s) => (s === "em_dia" ? "Em dia" : s === "vencido" ? "Vencido" : "Sem plano");

  async function abrirCliente(id, base) {
    cliente = { ...base };
    formaPag = null; marcarFormas("formas", null);
    $("cliente-vazio").hidden = true; $("cliente").hidden = false;
    $("c-nome").textContent = cliente.nome;
    $("c-codigo").textContent = cliente.codigo_acesso || "—";
    $("c-cpf").textContent = cliente.cpf ? "CPF cadastrado" : "Sem CPF";
    const sel = $("c-situacao"); sel.textContent = rotuloSituacao(cliente.situacao); sel.className = "selo " + cliente.situacao;
    let dias = "";
    if (cliente.vencimento) {
      const d = diffDias(cliente.vencimento, hoje());
      dias = cliente.situacao === "vencido" ? ` (há ${d} dia${d === 1 ? "" : "s"})` : d === 0 ? " (hoje)" : ` (em ${-d} dia${d === -1 ? "" : "s"})`;
    }
    $("c-venc").textContent = fmtData(cliente.vencimento) + dias;
    $("c-plano").textContent = "—";
    $("c-plano-sel").innerHTML = '<option value="">Escolha o plano…</option>' + planos.map((p) => `<option value="${p.id}">${esc(p.nome)} — ${R(p.valor)}</option>`).join("");
    $("c-valor").value = ""; $("c-previa").textContent = ""; mostrarMsg("c-msg", "");
    $("c-hist").innerHTML = '<li class="muted">Carregando…</li>';
    document.querySelectorAll("#resultados li").forEach((li) => li.classList.toggle("sel", Number(li.dataset.id) === id));
    atualizarBotaoReceber();
    atualizarLinhaRosto(id);
    mostrarFoto(id);

    const [mat, pag] = await Promise.all([
      sb.from("matriculas").select("plano_id,valor,vencimento,planos(nome)").eq("cliente_id", id).order("vencimento", { ascending: false }).limit(1),
      sb.from("pagamentos").select("valor,forma,pago_em").eq("cliente_id", id).order("pago_em", { ascending: false }).limit(5),
    ]);
    if (!cliente || cliente.id !== id) return; // trocou de cliente enquanto carregava
    const ult = mat.data && mat.data[0];
    if (ult) {
      $("c-plano").textContent = (ult.planos && ult.planos.nome) || "—";
      if (ult.plano_id && planos.some((p) => p.id === ult.plano_id)) {
        $("c-plano-sel").value = String(ult.plano_id);
        const p = planos.find((x) => x.id === ult.plano_id); $("c-valor").value = paraCampo(p.valor);
        atualizarPrevia(); atualizarBotaoReceber();
      }
    }
    const lista = pag.data || [];
    $("c-hist").innerHTML = lista.length
      ? lista.map((p) => `<li><span>${fmtDataHora(p.pago_em)} · ${esc(FORMAS[p.forma] || p.forma || "—")}</span><span class="dir">${R(p.valor)}</span></li>`).join("")
      : '<li class="muted">Nenhum pagamento registrado.</li>';
  }
  function diffDias(a, b) { const [a1, a2, a3] = a.split("-").map(Number), [b1, b2, b3] = b.split("-").map(Number); return Math.round((Date.UTC(b1, b2 - 1, b3) - Date.UTC(a1, a2 - 1, a3)) / 86400000); }

  function atualizarPrevia() {
    const p = planos.find((x) => String(x.id) === $("c-plano-sel").value);
    if (!p || !cliente) { $("c-previa").textContent = ""; return; }
    const base = maxData(cliente.vencimento, hoje());
    $("c-previa").textContent = `Novo vencimento: ${fmtData(somaDias(maxData(base, hoje()), p.duracao_dias))} (+${p.duracao_dias} dia${p.duracao_dias === 1 ? "" : "s"})`;
  }
  function atualizarBotaoReceber() {
    const ok = !!(cliente && caixa && formaPag && $("c-plano-sel").value && lerValor($("c-valor").value) >= 0 && !Number.isNaN(lerValor($("c-valor").value)));
    $("btn-receber").disabled = !ok;
    atualizarPrevia();
  }

  async function receber() {
    const btn = $("btn-receber");
    const valor = lerValor($("c-valor").value);
    const plano = Number($("c-plano-sel").value);
    if (!cliente || !plano || Number.isNaN(valor)) return;
    btn.disabled = true; btn.textContent = "Registrando…";
    const { data, error } = await sb.rpc("registrar_pagamento", { p_cliente: cliente.id, p_plano: plano, p_forma: formaPag, p_valor: valor });
    btn.textContent = "Receber pagamento";
    if (error) { mostrarMsg("c-msg", msgErro(error), true); atualizarBotaoReceber(); return; }
    toast(`Pago! Novo vencimento: ${fmtData(data)}`);
    const id = cliente.id;
    const { data: novo } = await sb.from("v_clientes_situacao").select("id,nome,cpf,codigo_acesso,vencimento,situacao").eq("id", id).single();
    await abrirCliente(id, novo || cliente);
    mostrarMsg("c-msg", `Pagamento de ${R(valor)} registrado. Vencimento até ${fmtData(data)}.`);
    buscar();
  }

  // ---------- caixa ----------
  async function abrirCaixa() {
    const troco = lerValor($("troco-inicial").value);
    if (Number.isNaN(troco) || troco < 0) { mostrarMsg("abrir-msg", "Digite o valor do troco que está na gaveta (pode ser 0).", true); return; }
    const { error } = await sb.rpc("abrir_caixa", { p_troco: troco });
    if (error) { mostrarMsg("abrir-msg", msgErro(error), true); return; }
    toast("Caixa aberto");
    await carregarCaixa(); carregarTelaCaixa();
  }

  let totaisCaixa = { din: 0, saidas: 0, esperado: 0 };
  async function carregarTelaCaixa() {
    await carregarCaixa();
    $("caixa-fechado").hidden = !!caixa; $("caixa-aberto").hidden = !caixa;
    mostrarMsg("abrir-msg", ""); mostrarMsg("fechar-msg", "");
    if (!caixa) {
      const { data } = await sb.from("caixas").select("data,retirada,troco_final,diferenca").eq("status", "fechado").order("fechado_em", { ascending: false }).limit(1);
      const u = data && data[0];
      $("ultimo-fechamento").innerHTML = u ? `<p>Último fechamento (${fmtData(u.data)}): retirada ${R(u.retirada)} · ficou de troco ${R(u.troco_final)}.</p>` : "";
      if (u && !$("troco-inicial").value) $("troco-inicial").value = paraCampo(u.troco_final || 0);
      return;
    }
    const [pag, desp, ven] = await Promise.all([
      sb.from("pagamentos").select("valor,forma,pago_em,clientes(nome)").eq("caixa_id", caixa.id).order("pago_em", { ascending: false }),
      sb.from("despesas").select("valor,forma,descricao,criado_em,categoria_id,categorias_despesa(nome)").eq("caixa_id", caixa.id).order("criado_em", { ascending: false }),
      sb.from("vendas").select("id,total,forma,criado_em,cancelada,venda_itens(quantidade,produtos(nome))").eq("caixa_id", caixa.id).eq("cancelada", false).order("criado_em", { ascending: false }),
    ]);
    const pagamentos = pag.data || [], despesas = desp.data || [], vendas = ven.data || [];
    const porForma = {}; let total = 0, totalVendas = 0;
    pagamentos.forEach((p) => { porForma[p.forma] = (porForma[p.forma] || 0) + Number(p.valor); total += Number(p.valor); });
    vendas.forEach((v) => { porForma[v.forma] = (porForma[v.forma] || 0) + Number(v.total); total += Number(v.total); totalVendas += Number(v.total); });
    const din = porForma.dinheiro || 0;
    const saidas = despesas.filter((d) => d.forma === "dinheiro").reduce((s, d) => s + Number(d.valor), 0);
    const esperado = Number(caixa.troco_inicial) + din - saidas;
    totaisCaixa = { din, saidas, esperado };
    $("k-total").textContent = R(total);
    $("k-digital").textContent = R(total - din);
    $("k-esperado").textContent = R(esperado);
    $("entradas-forma").innerHTML = ["dinheiro", "pix", "debito", "credito"].map((f) => `<li><span>${FORMAS[f]}</span><b>${R(porForma[f] || 0)}</b></li>`).join("") +
      `<li class="muted"><span>Dentro disso, vendas de produtos</span><b>${R(totalVendas)}</b></li>`;
    $("f-troco0").textContent = R(caixa.troco_inicial); $("f-din").textContent = R(din); $("f-saidas").textContent = R(saidas); $("f-esperado").textContent = R(esperado);
    const mov = [
      ...pagamentos.map((p) => ({ t: p.pago_em, txt: `${esc((p.clientes && p.clientes.nome) || "Cliente")} · ${esc(FORMAS[p.forma] || p.forma)}`, v: Number(p.valor), sinal: "+" })),
      ...vendas.map((v) => ({ t: v.criado_em, vendaId: v.id, txt: `Venda: ${esc((v.venda_itens || []).map((i) => i.quantidade + "× " + ((i.produtos && i.produtos.nome) || "")).join(", "))} · ${esc(FORMAS[v.forma] || v.forma)}`, v: Number(v.total), sinal: "+" })),
      ...despesas.map((d) => ({ t: d.criado_em, txt: `Despesa: ${esc((d.categorias_despesa && d.categorias_despesa.nome) || "")}${d.descricao ? " — " + esc(d.descricao) : ""}`, v: Number(d.valor), sinal: "−" })),
    ].sort((a, b) => (a.t < b.t ? 1 : -1));
    $("movimentos").innerHTML = mov.length ? mov.map((m) => `<li><span>${m.t ? fmtHora(m.t) : "—"} · ${m.txt}</span><span class="dir">${m.sinal} ${R(m.v)}${m.vendaId && podeGerir() ? ` <button class="btn fantasma mini" data-cancelar="${m.vendaId}" style="margin-left:8px">Cancelar</button>` : ""}</span></li>`).join("") : '<li class="muted">Nenhum movimento ainda.</li>';
    if (!$("f-deixar").value) $("f-deixar").value = paraCampo(caixa.troco_inicial);
    atualizarFechamento();
  }
  function atualizarFechamento() {
    const contado = lerValor($("f-contado").value), deixar = lerValor($("f-deixar").value);
    const okC = !Number.isNaN(contado), okD = !Number.isNaN(deixar);
    $("f-dif").textContent = okC ? ((contado - totaisCaixa.esperado) >= 0 ? "+ " : "− ") + R(Math.abs(contado - totaisCaixa.esperado)) : "—";
    $("f-dif").style.color = okC && Math.abs(contado - totaisCaixa.esperado) >= 0.005 ? "#FF9A9A" : "";
    $("f-retirada").textContent = okC && okD ? R(contado - deixar) : "—";
  }
  async function fecharCaixa() {
    const contado = lerValor($("f-contado").value), deixar = lerValor($("f-deixar").value);
    if (Number.isNaN(contado) || contado < 0) { mostrarMsg("fechar-msg", "Digite o dinheiro contado na gaveta.", true); return; }
    if (Number.isNaN(deixar) || deixar < 0) { mostrarMsg("fechar-msg", "Digite o troco que fica na gaveta (pode ser 0).", true); return; }
    if (deixar > contado) { mostrarMsg("fechar-msg", "O troco que fica não pode ser maior que o dinheiro contado.", true); return; }
    const dif = contado - totaisCaixa.esperado;
    if (Math.abs(dif) >= 0.005 && !confirm(`Há uma diferença de ${R(dif)} entre o contado e o esperado. Fechar mesmo assim?`)) return;
    $("btn-fechar").disabled = true;
    const { data, error } = await sb.rpc("fechar_caixa", { p_caixa: caixa.id, p_contado: contado, p_deixar: deixar });
    $("btn-fechar").disabled = false;
    if (error) { mostrarMsg("fechar-msg", msgErro(error), true); return; }
    toast(`Caixa fechado. Retirada: ${R(data.retirada)}`);
    $("f-contado").value = ""; $("f-deixar").value = ""; $("troco-inicial").value = paraCampo(data.troco_final);
    await carregarCaixa(); carregarTelaCaixa();
  }

  // ---------- despesas ----------
  async function carregarDespesas() {
    await carregarCaixa();
    if (!$("d-venc").value) $("d-venc").value = hoje();
    marcarFormas("d-formas", formaDesp);
    const ini = hoje().slice(0, 7) + "-01";
    const [ap, pg] = await Promise.all([
      sb.from("despesas").select("id,valor,descricao,vencimento,categorias_despesa(nome)").is("pago_em", null).order("vencimento", { nullsFirst: false }),
      sb.from("despesas").select("id,valor,descricao,pago_em,forma,categorias_despesa(nome)").gte("pago_em", ini).order("pago_em", { ascending: false }),
    ]);
    const h = hoje();
    $("d-apagar").innerHTML = (ap.data || []).length
      ? ap.data.map((d) => `<li><span>${esc(d.categorias_despesa ? d.categorias_despesa.nome : "")}${d.descricao ? " — " + esc(d.descricao) : ""}<br><small style="${d.vencimento && d.vencimento < h ? "color:#FF9A9A" : ""}">vence ${fmtData(d.vencimento)}</small></span>
          <span class="dir">${R(d.valor)}${podeGerir() ? ` <button class="btn primario pequeno" data-pagar="${d.id}" style="margin-left:8px">Paguei</button>` : ""}</span></li>`).join("")
      : '<li class="muted">Nada a pagar.</li>';
    $("d-pagas").innerHTML = (pg.data || []).length
      ? pg.data.map((d) => `<li><span>${fmtData(d.pago_em)} · ${esc(d.categorias_despesa ? d.categorias_despesa.nome : "")}${d.descricao ? " — " + esc(d.descricao) : ""} · ${esc(FORMAS[d.forma] || "")}</span><span class="dir">${R(d.valor)}</span></li>`).join("")
      : '<li class="muted">Nenhuma despesa paga neste mês.</li>';
  }
  async function salvarDespesa() {
    const valor = lerValor($("d-valor").value);
    if (Number.isNaN(valor) || valor <= 0) { mostrarMsg("d-msg", "Digite o valor da despesa.", true); return; }
    const pago = $("d-pago").checked;
    const linha = {
      categoria_id: Number($("d-cat").value), descricao: $("d-desc").value.trim() || null, valor,
      vencimento: $("d-venc").value || null, recorrente: $("d-rec").checked,
      pago_em: pago ? hoje() : null, forma: pago ? formaDesp : null,
    };
    if (pago && formaDesp === "dinheiro") {
      if (!caixa) { mostrarMsg("d-msg", "Para pagar com dinheiro da gaveta, abra o caixa primeiro.", true); return; }
      linha.caixa_id = caixa.id;
    }
    const { data: u } = await sb.auth.getUser(); linha.criado_por = u && u.user ? u.user.id : null;
    const { error } = await sb.from("despesas").insert(linha);
    if (error) { mostrarMsg("d-msg", msgErro(error), true); return; }
    toast("Despesa salva");
    $("d-valor").value = ""; $("d-desc").value = ""; mostrarMsg("d-msg", "");
    carregarDespesas();
  }
  async function pagarDespesa(e) {
    const b = e.target.closest("button[data-pagar]"); if (!b) return;
    const v = await pedir("Como foi paga?", [{ id: "forma", label: "Forma de pagamento", tipo: "select", opcoes: Object.entries(FORMAS).map(([k, t]) => [k, t]), valor: "pix" }], "Marcar como paga",
      (x) => (x.forma === "dinheiro" && !caixa ? "Abra o caixa para pagar com dinheiro da gaveta." : ""));
    if (!v) return;
    const upd = { pago_em: hoje(), forma: v.forma };
    if (v.forma === "dinheiro") upd.caixa_id = caixa.id;
    const { error } = await sb.from("despesas").update(upd).eq("id", Number(b.dataset.pagar));
    if (error) { toast(msgErro(error), true); return; }
    toast("Despesa marcada como paga"); carregarDespesas();
  }

  // ---------- janela de dialogo generica ----------
  function pedir(titulo, campos, textoOk, validar) {
    return new Promise((resolve) => {
      const dlg = $("modal"), form = $("modal-form");
      $("modal-titulo").textContent = titulo; $("modal-ok").textContent = textoOk || "Salvar"; $("modal-erro").hidden = true;
      $("modal-campos").innerHTML = campos.map((c) => {
        const val = c.valor == null ? "" : c.valor;
        if (c.tipo === "select") return `<label>${esc(c.label)}<select id="m-${c.id}">${c.opcoes.map(([k, t]) => `<option value="${esc(k)}"${String(k) === String(val) ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
        return `<label>${esc(c.label)}<input id="m-${c.id}" type="${c.tipo === "senha" ? "password" : "text"}" inputmode="${c.tipo === "texto" || c.tipo === "senha" ? "text" : "decimal"}" value="${esc(val)}" placeholder="${esc(c.dica || "")}" autocomplete="${c.tipo === "senha" ? "new-password" : "off"}"></label>`;
      }).join("");
      let fim = false;
      const fechar = (r) => { if (fim) return; fim = true; form.onsubmit = null; $("modal-cancelar").onclick = null; dlg.onclose = null; dlg.close(); resolve(r); };
      form.onsubmit = (ev) => {
        ev.preventDefault();
        $("modal-erro").hidden = true;
        const out = {};
        for (const c of campos) {
          const raw = $("m-" + c.id).value;
          if (c.tipo === "select" || c.tipo === "texto") out[c.id] = raw.trim();
          else if (c.tipo === "senha") out[c.id] = raw;
          else { out[c.id] = raw.trim() === "" ? (c.opcional ? null : NaN) : lerValor(raw); }
          if (c.tipo === "numero" && !c.opcional && Number.isNaN(out[c.id])) { erroModal(`Preencha: ${c.label}`); return; }
          if ((c.tipo === "texto" || c.tipo === "senha") && c.obrigatorio && !out[c.id]) { erroModal(`Preencha: ${c.label}`); return; }
        }
        const e = validar ? validar(out) : ""; if (e) { erroModal(e); return; }
        fechar(out);
      };
      $("modal-cancelar").onclick = () => fechar(null);
      dlg.onclose = () => fechar(null);
      dlg.showModal();
      const p = dlg.querySelector("input,select"); if (p) p.focus();
    });
  }
  function erroModal(t) { const e = $("modal-erro"); e.textContent = t; e.hidden = false; }

  // ---------- produtos e estoque ----------
  async function carregarProdutos() {
    const { data, error } = await sb.from("produtos").select("id,nome,preco,custo,estoque,estoque_minimo,ativo").order("nome");
    if (error) { toast("Rode o arquivo v4 do banco: " + msgErro(error), true); produtos = []; return; }
    produtos = data || [];
  }
  function listarProdutos() {
    const lista = produtos.filter((p) => p.ativo || podeGerir());
    $("p-lista").innerHTML = lista.length ? lista.map((p) => `
      <li>
        <span><b>${esc(p.nome)}</b>${p.ativo ? "" : '<span class="tag">inativo</span>'}${p.estoque <= p.estoque_minimo ? '<span class="tag baixo">estoque baixo</span>' : ""}<br>
          <small>Venda ${R(p.preco)}${podeGerir() ? ` · custo ${R(p.custo)}` : ""} · mínimo ${p.estoque_minimo}</small></span>
        <span class="acoes"><b style="align-self:center;margin-right:8px;font-size:20px">${p.estoque} un.</b>
          <button class="btn primario mini" data-ent="${p.id}">+ Entrada</button>
          ${podeGerir() ? `<button class="btn mini" data-contagem="${p.id}">Contagem</button><button class="btn mini" data-edit="${p.id}">Editar</button>` : ""}</span>
      </li>`).join("") : '<li class="muted">Nenhum produto cadastrado ainda.</li>';
  }
  async function acaoProduto(e) {
    const b = e.target.closest("button"); if (!b) return;
    const id = Number(b.dataset.ent || b.dataset.contagem || b.dataset.edit); const p = produtos.find((x) => x.id === id); if (!p) return;
    if (b.dataset.ent) {
      const v = await pedir(`Entrada de estoque: ${p.nome}`, [
        { id: "qtd", label: "Quantidade que chegou", tipo: "numero", dica: "24" },
        { id: "custo", label: "Custo de cada unidade (R$, opcional)", tipo: "numero", opcional: true, dica: paraCampo(p.custo) },
      ], "Registrar entrada", (x) => (!Number.isInteger(x.qtd) || x.qtd <= 0 ? "A quantidade precisa ser um número inteiro maior que zero." : ""));
      if (!v) return;
      const { error } = await sb.rpc("entrada_estoque", { p_produto: id, p_quantidade: v.qtd, p_custo: v.custo });
      if (error) { toast(msgErro(error), true); return; }
      toast("Entrada registrada. Lembre de lançar a compra em Despesas."); await carregarProdutos(); listarProdutos();
    } else if (b.dataset.contagem) {
      const v = await pedir(`Contagem: ${p.nome}`, [{ id: "novo", label: `Quantas unidades existem agora? (sistema: ${p.estoque})`, tipo: "numero", valor: String(p.estoque) }],
        "Ajustar estoque", (x) => (!Number.isInteger(x.novo) ? "Digite um número inteiro." : ""));
      if (!v) return;
      const { error } = await sb.rpc("ajustar_estoque", { p_produto: id, p_novo: v.novo, p_obs: "contagem" });
      if (error) { toast(msgErro(error), true); return; }
      toast("Estoque ajustado"); await carregarProdutos(); listarProdutos();
    } else {
      await editarProduto(p);
    }
  }
  const camposProduto = (p) => [
    { id: "nome", label: "Nome", tipo: "texto", obrigatorio: true, valor: p ? p.nome : "", dica: "Água 500ml" },
    { id: "preco", label: "Preço de venda (R$)", tipo: "numero", valor: p ? paraCampo(p.preco) : "" },
    { id: "custo", label: "Custo de compra (R$)", tipo: "numero", valor: p ? paraCampo(p.custo) : "0,00" },
    { id: "minimo", label: "Avisar quando o estoque chegar a", tipo: "numero", valor: p ? String(p.estoque_minimo) : "5" },
  ];
  async function novoProduto() {
    const campos = camposProduto(null); campos.push({ id: "estoque", label: "Quantidade em estoque agora", tipo: "numero", valor: "0" });
    const v = await pedir("Novo produto", campos, "Cadastrar", (x) => (x.preco < 0 || x.custo < 0 ? "Valores não podem ser negativos." : !Number.isInteger(x.estoque) || !Number.isInteger(x.minimo) ? "Estoque e mínimo devem ser números inteiros." : ""));
    if (!v) return;
    const { error } = await sb.from("produtos").insert({ nome: v.nome, preco: v.preco, custo: v.custo, estoque_minimo: v.minimo, estoque: v.estoque });
    if (error) { toast(/duplicate|unique/i.test(error.message) ? "Já existe um produto com esse nome." : msgErro(error), true); return; }
    toast("Produto cadastrado"); await carregarProdutos(); listarProdutos();
  }
  async function editarProduto(p) {
    const campos = camposProduto(p); campos.push({ id: "ativo", label: "Situação", tipo: "select", opcoes: [["1", "Ativo (aparece na venda)"], ["0", "Inativo"]], valor: p.ativo ? "1" : "0" });
    const v = await pedir("Editar produto", campos, "Salvar", (x) => (x.preco < 0 || x.custo < 0 ? "Valores não podem ser negativos." : !Number.isInteger(x.minimo) ? "O mínimo deve ser um número inteiro." : ""));
    if (!v) return;
    const { error } = await sb.from("produtos").update({ nome: v.nome, preco: v.preco, custo: v.custo, estoque_minimo: v.minimo, ativo: v.ativo === "1" }).eq("id", p.id);
    if (error) { toast(/duplicate|unique/i.test(error.message) ? "Já existe um produto com esse nome." : msgErro(error), true); return; }
    toast("Produto atualizado"); await carregarProdutos(); listarProdutos();
  }

  // ---------- venda de produtos no balcao ----------
  function desenharGrade() {
    const q = $("v-busca").value.trim().toLowerCase();
    const lista = produtos.filter((p) => p.ativo && (!q || p.nome.toLowerCase().includes(q)));
    $("v-vazio").hidden = produtos.some((p) => p.ativo);
    $("v-grade").innerHTML = lista.map((p) => `<button class="prod" data-prod="${p.id}"><span class="p-nome">${esc(p.nome)}</span><span class="p-preco">${R(p.preco)}</span><span class="p-est${p.estoque <= p.estoque_minimo ? " baixo" : ""}">estoque ${p.estoque}</span></button>`).join("");
  }
  function addCarrinho(id) { carrinho.set(id, (carrinho.get(id) || 0) + 1); desenharCarrinho(); }
  function mudarQtd(id, delta) { const n = (carrinho.get(id) || 0) + delta; if (n <= 0) carrinho.delete(id); else carrinho.set(id, n); desenharCarrinho(); }
  function totalCarrinho() { let t = 0; carrinho.forEach((q, id) => { const p = produtos.find((x) => x.id === id); if (p) t += Math.round(Number(p.preco) * 100) * q; }); return t / 100; }
  function desenharCarrinho() {
    const itens = [...carrinho.entries()].map(([id, q]) => ({ p: produtos.find((x) => x.id === id), q })).filter((i) => i.p);
    $("v-itens").innerHTML = itens.length ? itens.map((i) => `<li><span>${esc(i.p.nome)}<br><small>${R(i.p.preco)} cada</small></span>
        <span class="dir"><span class="qtd"><button data-id="${i.p.id}" data-q="-1">−</button><b>${i.q}</b><button data-id="${i.p.id}" data-q="1">+</button></span> <b style="margin-left:10px">${R(i.p.preco * i.q)}</b></span></li>`).join("") : '<li class="muted">Toque nos produtos para adicionar.</li>';
    const total = totalCarrinho();
    $("v-total").textContent = R(total);
    $("v-troco-box").hidden = formaVenda !== "dinheiro";
    if (formaVenda === "dinheiro") {
      const rec = lerValor($("v-recebido").value);
      $("v-troco").textContent = Number.isNaN(rec) ? "" : rec >= total ? `Devolver de troco: ${R(rec - total)}` : `Faltam ${R(total - rec)}`;
    }
    $("btn-vender").disabled = !(caixa && itens.length && formaVenda);
  }
  async function finalizarVenda() {
    const itens = [...carrinho.entries()].map(([produto_id, quantidade]) => ({ produto_id, quantidade }));
    if (!itens.length || !formaVenda) return;
    const total = totalCarrinho();
    const btn = $("btn-vender"); btn.disabled = true; btn.textContent = "Registrando…";
    const { error } = await sb.rpc("registrar_venda", { p_itens: itens, p_forma: formaVenda });
    btn.textContent = "Finalizar venda";
    if (error) { mostrarMsg("v-msg", msgErro(error), true); desenharCarrinho(); return; }
    toast(`Venda registrada: ${R(total)}`);
    carrinho.clear(); formaVenda = null; marcarFormas("v-formas", null); $("v-recebido").value = ""; mostrarMsg("v-msg", "");
    await carregarProdutos(); desenharGrade(); desenharCarrinho();
  }
  async function cancelarVendaClick(e) {
    const b = e.target.closest("button[data-cancelar]"); if (!b) return;
    if (!confirm("Cancelar esta venda? Os produtos voltam para o estoque.")) return;
    const { error } = await sb.rpc("cancelar_venda", { p_venda: Number(b.dataset.cancelar) });
    if (error) { toast(msgErro(error), true); return; }
    toast("Venda cancelada"); carregarTelaCaixa();
  }

  // ---------- cadastro de cliente ----------
  const ORIGENS = ["Indicação de amigo", "Instagram", "Facebook", "Google", "Passou na frente", "Panfleto", "Convênio ou empresa", "Outro"];
  function cpfValido(txt) {
    const c = String(txt).replace(/\D/g, "");
    if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
    let s = 0; for (let i = 0; i < 9; i++) s += Number(c[i]) * (10 - i);
    let d = ((s * 10) % 11) % 10; if (d !== Number(c[9])) return false;
    s = 0; for (let i = 0; i < 10; i++) s += Number(c[i]) * (11 - i);
    d = ((s * 10) % 11) % 10; return d === Number(c[10]);
  }
  function lerNasc(txt) {
    const t = String(txt).replace(/\D/g, "");
    if (!t) return null;
    if (t.length !== 8) return NaN;
    const d = +t.slice(0, 2), m = +t.slice(2, 4), a = +t.slice(4);
    const dt = new Date(Date.UTC(a, m - 1, d));
    if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || a < 1920 || dt > new Date()) return NaN;
    return `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const paraNasc = (iso) => (iso ? iso.split("-").reverse().join("/") : "");
  const camposCliente = (c) => [
    { id: "nome", label: "Nome completo", tipo: "texto", obrigatorio: true, valor: c ? c.nome : "" },
    { id: "cpf", label: "CPF (opcional)", tipo: "texto", valor: c && c.cpf ? c.cpf : "", dica: "000.000.000-00" },
    { id: "celular", label: "Celular com DDD (opcional)", tipo: "texto", valor: c && c.celular ? c.celular : "", dica: "(98) 99999-9999" },
    { id: "nasc", label: "Data de nascimento (opcional)", tipo: "texto", valor: c ? paraNasc(c.data_nascimento) : "", dica: "dd/mm/aaaa" },
    { id: "origem", label: "Como conheceu a academia?", tipo: "select", opcoes: [["", "Não informado"], ...ORIGENS.map((o) => [o, o])], valor: c && c.origem ? c.origem : "" },
  ];
  function validarCliente(x) {
    if (x.nome.length < 3) return "Digite o nome completo.";
    if (x.cpf && !cpfValido(x.cpf)) return "CPF inválido. Confira os números.";
    const cel = x.celular.replace(/\D/g, ""); if (cel && (cel.length < 10 || cel.length > 11)) return "Celular inválido. Digite com DDD.";
    if (Number.isNaN(lerNasc(x.nasc))) return "Data de nascimento inválida. Use dd/mm/aaaa.";
    return "";
  }
  async function novoCliente() {
    const v = await pedir("Novo cliente", camposCliente(null), "Cadastrar", validarCliente);
    if (!v) return;
    // evita duplicar: procura o mesmo CPF ou o mesmo nome
    const cpf = v.cpf.replace(/\D/g, "");
    const nomeBusca = v.nome.replace(/[%_,()]/g, " ");
    let q = sb.from("v_clientes_situacao").select("id,nome,codigo_acesso").limit(3);
    q = cpf ? q.or(`cpf.eq.${cpf},nome.ilike.${nomeBusca}`) : q.ilike("nome", nomeBusca);
    const dup = await q;
    if (dup.data && dup.data.length && !confirm(`Já existe cliente parecido: ${dup.data.map((d) => d.nome + " (código " + d.codigo_acesso + ")").join("; ")}.\n\nCadastrar um novo mesmo assim?`)) return;
    const { data, error } = await sb.rpc("criar_cliente", { p_nome: v.nome, p_cpf: cpf || null, p_celular: v.celular || null, p_nascimento: lerNasc(v.nasc), p_origem: v.origem || null });
    if (error) { toast(msgErro(error), true); return; }
    toast(`Cliente cadastrado. Código ${data.codigo_acesso}`);
    $("busca").value = v.nome; buscar();
    await abrirCliente(data.id, { id: data.id, nome: v.nome.toUpperCase(), cpf: cpf || null, codigo_acesso: data.codigo_acesso, vencimento: null, situacao: "sem_matricula" });
  }
  async function editarCliente() {
    if (!cliente) return;
    const { data: c, error } = await sb.from("clientes").select("id,nome,cpf,celular,data_nascimento,origem").eq("id", cliente.id).single();
    if (error) { toast(msgErro(error), true); return; }
    const v = await pedir("Editar dados do cliente", camposCliente(c), "Salvar", validarCliente);
    if (!v) return;
    const { error: e2 } = await sb.rpc("atualizar_cliente", { p_id: cliente.id, p_nome: v.nome, p_cpf: v.cpf.replace(/\D/g, "") || null, p_celular: v.celular || null, p_nascimento: lerNasc(v.nasc), p_origem: v.origem || null });
    if (e2) { toast(msgErro(e2), true); return; }
    toast("Dados atualizados");
    const { data: novo } = await sb.from("v_clientes_situacao").select("id,nome,cpf,codigo_acesso,vencimento,situacao").eq("id", cliente.id).single();
    await abrirCliente(cliente.id, novo || cliente); buscar();
  }

  // ---------- rostos (cadastro na webcam do quiosque) ----------
  // mensagens entre o app e o quiosque passam pela tabela quiosque_msgs
  async function enviarQuiosque(tipo, dados) {
    const { error } = await sb.from("quiosque_msgs").insert({ de: "app", tipo, dados: dados || {} });
    if (error) throw error;
  }
  async function lerQuiosque() {
    if (lendoQ) return; lendoQ = true;
    try {
      if (ultimaMsgQuiosque == null) {
        const { data } = await sb.from("quiosque_msgs").select("id").eq("de", "quiosque").order("id", { ascending: false }).limit(1);
        ultimaMsgQuiosque = data && data[0] ? data[0].id : 0;
      }
      const { data } = await sb.from("quiosque_msgs").select("id,tipo,dados").eq("de", "quiosque").gt("id", ultimaMsgQuiosque).order("id");
      for (const m of data || []) { ultimaMsgQuiosque = m.id; aoReceberQuiosque({ data: Object.assign({ t: m.tipo }, m.dados || {}) }); }
    } catch (e) { /* tenta de novo */ } finally { lendoQ = false; }
  }
  function escutarQuiosque(segundos) {
    pollAte = Math.max(pollAte, Date.now() + segundos * 1000);
    if (pollQuiosque) return;
    lerQuiosque();
    pollQuiosque = setInterval(() => { if (Date.now() > pollAte) { clearInterval(pollQuiosque); pollQuiosque = null; return; } lerQuiosque(); }, 1000);
  }
  function aoReceberQuiosque(ev) {
    const m = ev.data; if (!m || !m.t) return;
    if (m.t === "pong") { if (pongResolve && m.ref === pongRef) { pongResolve(m); pongResolve = null; } }
    else if (m.t === "progresso") { $("faixa-rosto-texto").textContent = m.texto; }
    else if (m.t === "cadastro_ok") {
      $("faixa-rosto").hidden = true; pollAte = 0;
      toast(m.teste === false ? "Rosto guardado, mas o teste não reconheceu. Se quiser, refaça." : "Rosto cadastrado e testado com sucesso!", m.teste === false);
      if (cliente) atualizarLinhaRosto(cliente.id);
      if (!$("aba-rostos").hidden) carregarRostos();
    } else if (m.t === "cadastro_erro") { $("faixa-rosto").hidden = true; pollAte = 0; toast(m.texto || "Não foi possível cadastrar o rosto.", true); }
    else if (m.t === "liberado") toast(m.ok ? "Catraca liberada" : "Quiosque sem catraca conectada. Conecte em ⚙ no quiosque.", !m.ok);
  }
  function pingQuiosque() {
    return new Promise((res) => {
      pongRef = Math.random().toString(36).slice(2);
      const t = setTimeout(() => { pongResolve = null; res(null); }, 6000);
      pongResolve = (m) => { clearTimeout(t); res(m); };
      escutarQuiosque(8);
      enviarQuiosque("ping", { ref: pongRef }).catch(() => { clearTimeout(t); pongResolve = null; res(null); });
    });
  }
  async function liberarCatraca() {
    const q = await pingQuiosque();
    if (!q) { toast("O quiosque não respondeu. Ele está ligado e aberto no monitor da catraca?", true); return; }
    if (!confirm("Liberar a catraca agora?")) return;
    const { data: u } = await sb.auth.getUser();
    escutarQuiosque(10);
    enviarQuiosque("liberar", { quem: u && u.user ? u.user.email : "" }).catch((e) => toast(msgErro(e), true));
  }
  async function iniciarCadastroRosto(id, nome) {
    // O cadastro do rosto e feito so pela camera do celular (a webcam da catraca so faz a leitura).
    const celular = (navigator.maxTouchPoints || 0) > 0 && Math.min(screen.width, screen.height) < 900;
    if (!celular) { toast("O rosto é cadastrado só pelo celular. Abra o sistema no Chrome do celular, busque o cliente e toque em Cadastrar rosto.", true); return; }
    if (!window.PFCel) { toast("Falta atualizar os arquivos do sistema (rosto-celular.js).", true); return; }
    const v = await pedir(`Rosto de ${nome}`, [{
      id: "ok", tipo: "select", valor: "",
      label: "O cliente autoriza o uso do rosto para entrar na academia? Guardamos um código numérico do rosto e uma foto de perfil, em área privada, e ele pode pedir para apagar quando quiser.",
      opcoes: [["", "Escolha…"], ["sim", "Sim, o cliente autorizou"], ["nao", "Não autorizou"]],
    }], "Abrir câmera", (x) => (x.ok !== "sim" ? "Só é possível cadastrar com a autorização do cliente." : ""));
    if (!v) return;
    PFCel.abrir({ id, nome });
  }
  // Abre o quiosque da catraca no outro monitor, em tela cheia (precisa so de um clique).
  async function abrirQuiosque() {
    const nome = "pf-quiosque";
    const w = window.open("quiosque.html?tela=cheia", nome, "popup,width=1280,height=800");
    if (!w) { toast("O Chrome bloqueou a janela. Permita pop-ups para este site (ícone no endereço) e clique de novo.", true); return; }
    try { w.focus(); } catch (e) { /* */ }
    if (!window.getScreenDetails) { toast("Quiosque aberto. Arraste a janela para o monitor 2 e aperte F11.", false); return; }
    try {
      const d = await window.getScreenDetails();
      const outra = d.screens.find((t) => t !== d.currentScreen);
      if (!outra) { toast("Só encontrei 1 monitor. O quiosque abriu aqui; aperte F11 para tela cheia.", true); return; }
      w.moveTo(outra.availLeft, outra.availTop); w.resizeTo(outra.availWidth, outra.availHeight);
    } catch (e) {
      toast("Quiosque aberto. Para ele ir sozinho ao monitor 2, permita \"Gerenciar janelas\" quando o Chrome perguntar. Por agora, arraste a janela e aperte F11.", false);
    }
  }
  async function atualizarLinhaRosto(id) {
    $("c-rosto-txt").textContent = "Rosto: verificando…";
    const { count, error } = await sb.from("rostos").select("id", { count: "exact", head: true }).eq("cliente_id", id);
    if (!cliente || cliente.id !== id) return;
    if (error) { $("c-rosto-txt").textContent = "Rosto: sem dados (rode o v7 do banco)"; return; }
    const tem = (count || 0) > 0;
    $("c-rosto-txt").textContent = tem ? `Rosto cadastrado ✓ (${count} amostras)` : "Sem rosto cadastrado";
    $("btn-rosto").textContent = tem ? "Refazer rosto" : "Cadastrar rosto";
    $("btn-apagar-rosto").hidden = !tem;
  }
  // foto de perfil (pasta privada do Supabase; link temporario de 1 hora)
  async function mostrarFoto(id) {
    const img = $("c-foto"); img.hidden = true; img.removeAttribute("src");
    try {
      const { data: c } = await sb.from("clientes").select("foto_em").eq("id", id).maybeSingle();
      if (!c || !c.foto_em || !cliente || cliente.id !== id) return;
      const { data, error } = await sb.storage.from("fotos-clientes").createSignedUrl(`${id}.jpg`, 3600);
      if (error || !data || !cliente || cliente.id !== id) return;
      img.src = data.signedUrl; img.hidden = false;
    } catch (e) { /* sem foto */ }
  }
  async function apagarRosto() {
    if (!cliente || !confirm(`Apagar o rosto e a foto de ${cliente.nome}? Ele precisará cadastrar de novo para usar a catraca.`)) return;
    const { error } = await sb.rpc("apagar_rosto", { p_cliente: cliente.id });
    if (error) { toast(msgErro(error), true); return; }
    sb.storage.from("fotos-clientes").remove([`${cliente.id}.jpg`]).catch(() => {}); $("c-foto").hidden = true;
    toast("Rosto e foto apagados"); enviarQuiosque("sincronizar").catch(() => {}); atualizarLinhaRosto(cliente.id);
  }
  async function carregarRostos() {
    const q = $("r-busca").value.trim().replace(/[%_,()]/g, " ").trim();
    let lista = sb.from("v_pendentes_rosto").select("id,nome,codigo_acesso,situacao,vencimento").order("vencimento", { ascending: false }).limit(50);
    if (q.length >= 2) lista = lista.ilike("nome", `%${q}%`);
    const [com, falta, itens] = await Promise.all([
      sb.from("v_rostos_status").select("cliente_id", { count: "exact", head: true }),
      sb.from("v_pendentes_rosto").select("id", { count: "exact", head: true }),
      lista,
    ]);
    $("r-com").textContent = com.count != null ? com.count.toLocaleString("pt-BR") : "—";
    $("r-faltam").textContent = falta.count != null ? falta.count.toLocaleString("pt-BR") : "—";
    if (itens.error) { toast("Rode o arquivo v7 do banco: " + msgErro(itens.error), true); return; }
    $("r-lista").innerHTML = (itens.data || []).length ? itens.data.map((c) => `<li><span><b>${esc(c.nome)}</b><br><small>Código ${esc(c.codigo_acesso || "—")} · ${c.situacao === "em_dia" ? "em dia" : "venceu em " + fmtData(c.vencimento)}</small></span>
        <span class="dir"><button class="btn primario mini" data-rosto="${c.id}" data-nome="${esc(c.nome)}">Cadastrar rosto</button></span></li>`).join("") : '<li class="muted">Ninguém na fila.</li>';
  }

  // ---------- painel dos donos ----------
  let painelPronto = false;
  async function iniciarPainel() {
    if (!painelPronto) {
      const [a, m] = hoje().split("-").map(Number);
      const opts = [];
      for (let i = 0; i < 12; i++) { const d = new Date(Date.UTC(a, m - 1 - i, 1)); const s = d.toISOString().slice(0, 10); opts.push(`<option value="${s}">${nomeMesLongo(s)}</option>`); }
      $("p-mes").innerHTML = opts.join(""); painelPronto = true;
    }
    carregarPainel();
  }
  async function carregarPainel() {
    const mes = $("p-mes").value;
    const h = hoje();
    const [flu, cat, emdia, v30, v90, ap, vm, baixo, cfgIni] = await Promise.all([
      sb.from("v_fluxo_mensal").select("mes,receita,despesa,lucro").order("mes", { ascending: false }).limit(12),
      sb.from("v_despesas_categoria_mes").select("categoria,total").eq("mes", mes).order("total", { ascending: false }),
      sb.from("v_clientes_situacao").select("id", { count: "exact", head: true }).eq("ativo", true).eq("situacao", "em_dia"),
      sb.from("v_clientes_situacao").select("id", { count: "exact", head: true }).eq("ativo", true).eq("situacao", "vencido").gte("vencimento", somaDias(h, -30)),
      sb.from("v_clientes_situacao").select("id", { count: "exact", head: true }).eq("ativo", true).eq("situacao", "vencido").lt("vencimento", somaDias(h, -30)).gte("vencimento", somaDias(h, -90)),
      sb.from("v_despesas_a_pagar").select("valor"),
      sb.from("v_vendas_mensal").select("receita,lucro_bruto").eq("mes", mes).maybeSingle(),
      sb.from("v_estoque_baixo").select("id", { count: "exact", head: true }),
      sb.from("config").select("valor").eq("chave", "inicio_relatorios").maybeSingle(),
    ]);
    const ini = cfgIni.data && cfgIni.data.valor;
    $("p-nota").textContent = ini
      ? `As entradas (mensalidades e vendas) contam a partir de ${fmtData(ini)}. As despesas contam quando são lançadas e pagas aqui. O mês de início fica parcial.`
      : "As despesas contam quando são lançadas e pagas aqui.";
    if (flu.error) { toast("Rode o arquivo v3 do banco: " + msgErro(flu.error), true); return; }
    const linhas = flu.data || [];
    const atual = linhas.find((l) => l.mes === mes) || { receita: 0, despesa: 0, lucro: 0 };
    $("p-entrou").textContent = R(atual.receita); $("p-saiu").textContent = R(atual.despesa); $("p-lucro").textContent = R(atual.lucro);
    $("p-margem").textContent = Number(atual.receita) > 0 ? `${((Number(atual.lucro) / Number(atual.receita)) * 100).toFixed(1).replace(".", ",")}% de margem` : "";
    $("p-lucro").style.color = Number(atual.lucro) < 0 ? "#FF9A9A" : "";

    // grafico dos ultimos 6 meses (do mais antigo para o mais novo)
    const seis = linhas.filter((l) => l.mes <= mes).slice(0, 6).reverse();
    const maxV = Math.max(1, ...seis.map((l) => Math.max(Number(l.receita), Number(l.despesa))));
    $("p-grafico").innerHTML = seis.length ? `<svg viewBox="0 0 480 190" style="width:100%;max-height:240px" role="img" aria-label="Entradas e saídas por mês">` +
      seis.map((l, i) => {
        const slot = 480 / seis.length, bw = Math.min(30, slot / 3), x = i * slot + slot / 2;
        const hr = (Number(l.receita) / maxV) * 130, hd = (Number(l.despesa) / maxV) * 130;
        return `<rect x="${x - bw - 2}" y="${150 - hr}" width="${bw}" height="${hr}" rx="4" fill="#22E36B"/>` +
               `<rect x="${x + 2}" y="${150 - hd}" width="${bw}" height="${hd}" rx="4" fill="#FF6B6B"/>` +
               `<text x="${x}" y="172" text-anchor="middle" fill="#9A9AA2" font-size="13">${nomeMes(l.mes)}</text>`;
      }).join("") + `</svg><p class="muted" style="font-size:13px"><span style="color:#22E36B">■</span> Entrou &nbsp; <span style="color:#FF6B6B">■</span> Saiu</p>` : '<p class="muted">Sem dados ainda.</p>';

    const cats = cat.data || [], maxC = Math.max(1, ...cats.map((c) => Number(c.total)));
    $("p-categorias").innerHTML = cats.length ? cats.map((c) => `<li><div class="rot"><span>${esc(c.categoria)}</span><b>${R(c.total)}</b></div><div class="trilho"><div class="barra" style="width:${(Number(c.total) / maxC) * 100}%"></div></div></li>`).join("") : '<li class="muted">Nenhuma despesa lançada neste mês.</li>';

    $("p-emdia").textContent = emdia.count != null ? emdia.count.toLocaleString("pt-BR") : "—";
    $("p-v30").textContent = v30.count != null ? v30.count.toLocaleString("pt-BR") : "—";
    $("p-v90").textContent = v90.count != null ? v90.count.toLocaleString("pt-BR") : "—";
    $("p-apagar").textContent = R((ap.data || []).reduce((s, d) => s + Number(d.valor), 0));
    $("p-vprod").textContent = R(vm.data ? vm.data.receita : 0);
    $("p-lprod").textContent = R(vm.data ? vm.data.lucro_bruto : 0);
    $("p-baixo").textContent = baixo.count != null ? baixo.count.toLocaleString("pt-BR") : "—";
  }

  document.addEventListener("DOMContentLoaded", iniciar);
})();
