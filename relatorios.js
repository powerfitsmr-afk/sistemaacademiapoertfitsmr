/* Power Fitness - aba Relatorios (so para o dono) */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const R = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const num = (v) => Number(v || 0).toLocaleString("pt-BR");
  const FORMAS = { dinheiro: "Dinheiro", pix: "Pix", debito: "Débito", credito: "Crédito", cartao: "Cartão", boleto: "Boleto", transferencia: "Transferência", "-": "Não informada" };
  const nomeForma = (f) => FORMAS[f] || f;
  const norm = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const fmtData = (s) => { if (!s) return "—"; const [a, m, d] = String(s).slice(0, 10).split("-"); return `${d}/${m}/${a}`; };
  const fmtDataHora = (s) => (s ? new Date(s).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(", ", " ") : "—");
  function somaDias(str, n) { const [a, m, d] = str.split("-").map(Number); return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10); }
  const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const nomeMes = (s) => { const [a, m] = String(s).split("-"); return `${MESES[Number(m) - 1]}/${a.slice(2)}`; };

  const RELS = [
    { id: "clientes", nome: "Clientes", periodo: false },
    { id: "entradas", nome: "Entradas" },
    { id: "despesas", nome: "Despesas" },
    { id: "estoque", nome: "Estoque" },
    { id: "caixas", nome: "Caixa" },
    { id: "resultado", nome: "Resultado por mês", periodo: false },
    { id: "acessos", nome: "Acessos" },
    { id: "novos", nome: "Clientes novos" },
  ];

  let D = null;                 // { sb, toast, msgErro }
  let pronto = false;
  let atual = "clientes";
  let grupo = "venc_30";
  let tabelas = {};
  let imprimindo = false;
  let seq = 0;

  function init(deps) { D = deps; }

  // ---------- tela base ----------
  function montar() {
    $("rel-escolha").innerHTML = RELS.map((r) => `<button type="button" data-rel="${r.id}">${r.nome}</button>`).join("");
    $("rel-periodo").innerHTML = [["hoje", "Hoje"], ["ontem", "Ontem"], ["7d", "Últimos 7 dias"], ["30d", "Últimos 30 dias"], ["mes", "Este mês"], ["mespassado", "Mês passado"], ["ano", "Este ano"], ["livre", "Escolher datas…"]]
      .map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
    $("rel-periodo").value = "mes";
    $("rel-de").value = $("rel-ate").value = hoje();

    const aba = $("aba-relatorios");
    aba.addEventListener("click", (e) => {
      const r = e.target.closest("[data-rel]"); if (r) { atual = r.dataset.rel; carregar(); return; }
      const g = e.target.closest("[data-grupo]"); if (g) { grupo = g.dataset.grupo; carregar(); return; }
      const th = e.target.closest("th[data-k]"); if (th) { ordenar(th.dataset.k, Number(th.dataset.c)); return; }
      const c = e.target.closest("[data-csv]"); if (c) { baixarCSV(c.dataset.csv); return; }
      const m = e.target.closest("[data-mais]"); if (m) { const t = tabelas[m.dataset.mais]; if (t) { t.mostrar += 300; desenharTabela(m.dataset.mais); } return; }
      if (e.target.closest("#rel-imprimir")) imprimir();
    });
    aba.addEventListener("input", (e) => {
      const f = e.target.closest(".rel-filtro"); if (f && tabelas[f.dataset.k]) { tabelas[f.dataset.k].filtro = f.value; tabelas[f.dataset.k].mostrar = 200; desenharTabela(f.dataset.k); }
    });
    $("rel-periodo").addEventListener("change", () => { $("rel-datas").hidden = $("rel-periodo").value !== "livre"; carregar(); });
    $("rel-de").addEventListener("change", carregar);
    $("rel-ate").addEventListener("change", carregar);
    window.addEventListener("afterprint", () => { if (imprimindo) { imprimindo = false; redesenharTodas(); } });
  }

  function abrir() {
    if (!pronto) { montar(); pronto = true; }
    carregar();
  }

  function periodo() {
    const p = $("rel-periodo").value, h = hoje(), mes1 = h.slice(0, 8) + "01";
    let r;
    switch (p) {
      case "hoje": r = [h, h]; break;
      case "ontem": { const o = somaDias(h, -1); r = [o, o]; break; }
      case "7d": r = [somaDias(h, -6), h]; break;
      case "30d": r = [somaDias(h, -29), h]; break;
      case "mespassado": { const fim = somaDias(mes1, -1); r = [fim.slice(0, 8) + "01", fim]; break; }
      case "ano": r = [h.slice(0, 5) + "01-01", h]; break;
      case "livre": r = [$("rel-de").value || h, $("rel-ate").value || h]; break;
      default: r = [mes1, h];
    }
    if (r[0] > r[1]) r = [r[1], r[0]];
    return r;
  }

  async function rpc(nome, args) {
    const { data, error } = await D.sb.rpc(nome, args || {});
    if (error) throw error;
    return data;
  }

  async function carregar() {
    const meu = ++seq;
    const def = RELS.find((r) => r.id === atual);
    document.querySelectorAll("#rel-escolha button").forEach((b) => b.classList.toggle("ativa", b.dataset.rel === atual));
    $("rel-filtros").hidden = def.periodo === false;
    $("rel-datas").hidden = $("rel-periodo").value !== "livre";
    $("rel-corpo").innerHTML = '<p class="muted centro" style="padding:40px">Carregando…</p>';
    tabelas = {};
    const [ini, fim] = periodo();
    try {
      let html = "";
      if (atual === "clientes") html = await relClientes();
      else if (atual === "entradas") html = await relEntradas(ini, fim);
      else if (atual === "despesas") html = await relDespesas(ini, fim);
      else if (atual === "estoque") html = await relEstoque(ini, fim);
      else if (atual === "caixas") html = await relCaixas(ini, fim);
      else if (atual === "resultado") html = await relResultado();
      else if (atual === "acessos") html = await relAcessos(ini, fim);
      else if (atual === "novos") html = await relNovos(ini, fim);
      if (meu !== seq) return;
      const titulo = def.periodo === false ? "" : `<p class="muted nota-periodo">Período: ${fmtData(ini)} a ${fmtData(fim)}</p>`;
      $("rel-corpo").innerHTML = `<div class="rel-imprimir-cab"><b>POWER FITNESS</b> — ${esc(def.nome)}${def.periodo === false ? "" : " · " + fmtData(ini) + " a " + fmtData(fim)} · emitido em ${fmtDataHora(new Date())}</div>` + titulo + html;
      redesenharTodas();
    } catch (e) {
      if (meu !== seq) return;
      const m = (e && e.message) || String(e);
      const falta = /Could not find the function|schema cache|does not exist|PGRST202/i.test(m);
      $("rel-corpo").innerHTML = `<div class="aviso">${falta ? "Falta rodar o arquivo <b>v9</b> no banco (academia_schema_v9_relatorios.sql)." : esc(D.msgErro ? D.msgErro(e) : m)}</div>`;
    }
  }

  // ---------- componentes ----------
  const kpi = (rot, val, extra, cls) => `<div class="kpi ${cls || ""}"><small>${esc(rot)}</small><strong>${val}</strong>${extra ? `<em>${extra}</em>` : ""}</div>`;
  const cartoes = (...k) => `<div class="cartoes">${k.join("")}</div>`;

  function barras(titulo, itens, fmt, vazio) {
    const max = Math.max(1, ...itens.map((i) => Number(i.valor)));
    return `<div class="cartao"><h3>${esc(titulo)}</h3>` + (itens.length
      ? `<ul class="barras">${itens.map((i) => `<li><div class="rot"><span>${esc(i.rot)}</span><b>${fmt ? fmt(i.valor) : num(i.valor)}${i.extra ? ` <span class="muted">${esc(i.extra)}</span>` : ""}</b></div><div class="trilho"><div class="barra" style="width:${(Number(i.valor) / max) * 100}%"></div></div></li>`).join("")}</ul>`
      : `<p class="muted">${esc(vazio || "Sem dados no período.")}</p>`) + `</div>`;
  }

  function grafico(titulo, itens, fmt) {
    // itens: [{r: rotulo, v: valor}]
    let corpo;
    if (!itens.length) corpo = '<p class="muted">Sem dados no período.</p>';
    else {
      const max = Math.max(1, ...itens.map((i) => i.v));
      const slot = 480 / itens.length, bw = Math.max(3, Math.min(34, slot * 0.7));
      const passo = Math.ceil(itens.length / 12);
      corpo = `<svg viewBox="0 0 480 190" style="width:100%;max-height:240px" role="img" aria-label="${esc(titulo)}">` +
        itens.map((i, n) => {
          const h = (i.v / max) * 130, x = n * slot + slot / 2;
          return `<rect x="${x - bw / 2}" y="${150 - h}" width="${bw}" height="${h}" rx="3" fill="#22E36B"><title>${esc(i.r)}: ${fmt ? fmt(i.v) : num(i.v)}</title></rect>` +
            (n % passo === 0 ? `<text x="${x}" y="172" text-anchor="middle" fill="#9A9AA2" font-size="12">${esc(i.r)}</text>` : "");
        }).join("") + "</svg>";
    }
    return `<div class="cartao"><h3>${esc(titulo)}</h3>${corpo}</div>`;
  }

  // dias do periodo -> se for longo, agrupa por mes
  function serieDias(porDia, ini, fim) {
    const mapa = new Map(porDia.map((x) => [x.dia, Number(x.total)]));
    const dias = [];
    for (let d = ini; d <= fim && dias.length < 800; d = somaDias(d, 1)) dias.push(d);
    if (dias.length <= 45) return dias.map((d) => ({ r: d.slice(8) + "/" + d.slice(5, 7), v: mapa.get(d) || 0 }));
    const por = new Map();
    dias.forEach((d) => { const m = d.slice(0, 7); por.set(m, (por.get(m) || 0) + (mapa.get(d) || 0)); });
    return [...por].map(([m, v]) => ({ r: nomeMes(m + "-01"), v }));
  }

  // ---------- tabelas (ordenar, filtrar, baixar) ----------
  function tabela(key, titulo, cols, rows, opt) {
    opt = opt || {};
    tabelas[key] = { cols, rows, sort: opt.sort == null ? null : opt.sort, dir: opt.dir || 1, filtro: "", mostrar: 200, arquivo: opt.arquivo || key, vazio: opt.vazio || "Nada para mostrar." };
    return `<div class="cartao rel-tab"><div class="rel-tab-topo"><h3>${esc(titulo)}</h3><span class="espaco"></span>` +
      `<input class="rel-filtro" data-k="${key}" placeholder="Filtrar…" aria-label="Filtrar lista">` +
      `<button type="button" class="btn mini" data-csv="${key}">Baixar Excel</button></div>` +
      (opt.aviso ? `<p class="muted nota-periodo">${esc(opt.aviso)}</p>` : "") +
      `<div class="rel-rolagem" id="tb-${key}"></div></div>`;
  }

  function linhasDe(key) {
    const t = tabelas[key];
    let rows = t.rows;
    if (t.filtro) {
      const f = norm(t.filtro);
      rows = rows.filter((l) => t.cols.some((c) => c.csv !== false && norm(String(c.v(l) == null ? "" : c.money ? "" : c.v(l))).includes(f)));
    }
    if (t.sort != null) {
      const c = t.cols[t.sort], s = c.s || c.v;
      rows = [...rows].sort((a, b) => {
        const x = s(a), y = s(b);
        if (x === y) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        const r = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR", { numeric: true });
        return r * t.dir;
      });
    }
    return rows;
  }

  function celula(c, l) {
    if (c.h) return c.h(l);
    const v = c.v(l);
    if (c.money) return R(v);
    return esc(v == null || v === "" ? "—" : v);
  }

  function desenharTabela(key) {
    const t = tabelas[key], el = $("tb-" + key);
    if (!t || !el) return;
    const rows = linhasDe(key);
    const lim = imprimindo ? Infinity : t.mostrar;
    const vis = rows.slice(0, lim);
    const cab = t.cols.map((c, i) => `<th data-k="${key}" data-c="${i}" class="${c.money || c.num ? "dir" : ""}${t.sort === i ? " ord" : ""}">${esc(c.t)}${t.sort === i ? (t.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("");
    const corpo = vis.map((l) => `<tr>${t.cols.map((c) => `<td class="${c.money || c.num ? "dir" : ""}${c.cls ? " " + c.cls(l) : ""}">${celula(c, l)}</td>`).join("")}</tr>`).join("");
    const temSoma = t.cols.some((c) => c.soma);
    const rod = temSoma ? `<tfoot><tr>${t.cols.map((c, i) => c.soma ? `<td class="dir"><b>${R(rows.reduce((s, l) => s + Number(c.v(l) || 0), 0))}</b></td>` : `<td>${i === 0 ? `<b>Total (${num(rows.length)})</b>` : ""}</td>`).join("")}</tr></tfoot>` : "";
    el.innerHTML = rows.length
      ? `<table class="rel-tabela"><thead><tr>${cab}</tr></thead><tbody>${corpo}</tbody>${rod}</table>` +
        `<div class="rel-rodape"><span class="muted">Mostrando ${num(vis.length)} de ${num(rows.length)}</span>` +
        (vis.length < rows.length ? `<button type="button" class="btn mini" data-mais="${key}">Mostrar mais</button>` : "") + `</div>`
      : `<p class="muted" style="padding:16px 4px">${t.filtro ? "Nada encontrado com esse filtro." : esc(t.vazio)}</p>`;
  }

  function redesenharTodas() { Object.keys(tabelas).forEach(desenharTabela); }
  function ordenar(key, c) {
    const t = tabelas[key]; if (!t) return;
    if (t.sort === c) t.dir = -t.dir; else { t.sort = c; t.dir = (t.cols[c].money || t.cols[c].num) ? -1 : 1; }
    desenharTabela(key);
  }
  function imprimir() { imprimindo = true; redesenharTodas(); setTimeout(() => window.print(), 50); }

  function baixarCSV(key) {
    const t = tabelas[key]; if (!t) return;
    const cols = t.cols.filter((c) => c.csv !== false);
    const q = (v) => { const s = v == null ? "" : String(v); return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const linhas = [cols.map((c) => q(c.t)).join(";")];
    linhasDe(key).forEach((l) => linhas.push(cols.map((c) => {
      const v = c.csvv ? c.csvv(l) : c.v(l);
      return q(c.money && v !== "" && v != null ? Number(v).toFixed(2).replace(".", ",") : v);
    }).join(";")));
    const blob = new Blob(["\ufeff" + linhas.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `${t.arquivo}-${hoje()}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  const etq = (txt, cor) => `<span class="etq ${cor}">${esc(txt)}</span>`;

  // ---------- 1) Clientes ----------
  async function relClientes() {
    const d = await rpc("rel_clientes", { p_grupo: grupo });
    const r = d.resumo;
    const GRUPOS = [
      ["em_dia", "Em dia", r.em_dia, ""],
      ["vence_7", "Vencem em até 7 dias", r.vence_7, "amb"],
      ["venc_30", "Venceram há até 30 dias", r.venc_30, "verm"],
      ["venc_90", "Venceram há 31 a 90 dias", r.venc_90, "verm"],
      ["venc_mais", "Vencidos há mais de 90 dias", r.venc_mais, ""],
      ["sem_matricula", "Sem matrícula", r.sem_matricula, ""],
      ["inativos", "Inativos", r.inativos, ""],
    ];
    const nomeGrupo = GRUPOS.find((g) => g[0] === grupo)[1];
    const venc = ["venc_30", "venc_90", "venc_mais"].includes(grupo);
    const cobra = venc || grupo === "vence_7";
    const cartas = `<div class="cartoes">${GRUPOS.map((g) => `<button type="button" class="kpi clicavel ${grupo === g[0] ? "sel" : ""}" data-grupo="${g[0]}"><small>${g[1]}</small><strong>${num(g[2])}</strong></button>`).join("")}</div>` +
      `<p class="muted nota-periodo">Clientes ativos: <b>${num(r.total_ativos)}</b>. Os clientes "em dia" incluem os que vencem nos próximos 7 dias. Clique em um quadro para ver a lista.</p>`;

    const zap = (l) => {
      let t = String(l.celular || "").replace(/\D/g, "");
      if (t.length < 10) return '<span class="muted">sem celular</span>';
      if (t.length <= 11) t = "55" + t;
      const prim = String(l.nome || "").split(" ")[0].toLowerCase().replace(/^./, (c) => c.toUpperCase());
      const msg = l.dias > 0
        ? `Olá, ${prim}! Aqui é da Power Fitness. Sua mensalidade venceu em ${fmtData(l.vencimento)}. Vamos renovar? 💪`
        : `Olá, ${prim}! Aqui é da Power Fitness. Sua mensalidade vence em ${fmtData(l.vencimento)}. Já quer renovar? 💪`;
      return `<a class="btn mini" target="_blank" rel="noopener" href="https://wa.me/${t}?text=${encodeURIComponent(msg)}">WhatsApp</a>`;
    };
    const cols = [
      { t: "Nome", v: (l) => l.nome },
      { t: "Código", v: (l) => l.codigo },
      { t: "Celular", v: (l) => l.celular },
      { t: "Plano", v: (l) => l.plano },
      { t: "Vencimento", v: (l) => (l.vencimento ? fmtData(l.vencimento) : ""), s: (l) => l.vencimento || "" },
      { t: grupo === "em_dia" || grupo === "vence_7" ? "Faltam" : "Atraso", num: true, s: (l) => (l.dias == null ? null : l.dias),
        v: (l) => (l.dias == null ? "" : l.dias > 0 ? `${l.dias} dia${l.dias > 1 ? "s" : ""} de atraso` : l.dias === 0 ? "vence hoje" : `${-l.dias} dia${l.dias < -1 ? "s" : ""}`) },
    ];
    if (cobra) cols.push({ t: "Cobrar", v: () => "", h: zap, csv: false });
    return cartas + tabela("clientes", `${nomeGrupo} (${num(d.linhas.length)})`, cols, d.linhas, {
      arquivo: "clientes-" + grupo, sort: venc ? 5 : null, dir: 1,
      aviso: d.truncado ? `Mostrando só os primeiros ${num(d.limite)} clientes deste grupo.` : "", vazio: "Nenhum cliente neste grupo.",
    });
  }

  // ---------- 2) Entradas ----------
  async function relEntradas(ini, fim) {
    const d = await rpc("rel_entradas", { p_ini: ini, p_fim: fim });
    const aviso = d.inicio > ini ? `<div class="aviso">As entradas só contam a partir de ${fmtData(d.inicio)} (início do sistema). Mensalidades anteriores a essa data não entram aqui.</div>` : "";
    const longo = (new Date(fim) - new Date(d.inicio > ini ? d.inicio : ini)) / 864e5 > 45;
    const ticket = d.qtd ? R(Number(d.total) / d.qtd) : R(0);
    const forma = d.por_forma.map((x) => ({ rot: nomeForma(x.rot), valor: x.total, extra: `· ${x.qtd}x` }));
    const plano = d.por_plano.map((x) => ({ rot: x.rot, valor: x.total, extra: `· ${x.qtd}x` }));
    const quem = d.por_quem.map((x) => ({ rot: x.rot, valor: x.total, extra: `· ${x.qtd}x` }));
    const cols = [
      { t: "Data e hora", v: (l) => fmtDataHora(l.quando), s: (l) => l.quando },
      { t: "Tipo", v: (l) => (l.tipo === "produto" ? "Produto" : "Mensalidade") },
      { t: "Descrição", v: (l) => l.descricao },
      { t: "Cliente", v: (l) => l.cliente },
      { t: "Forma", v: (l) => nomeForma(l.forma) },
      { t: "Valor", v: (l) => Number(l.valor), money: true, soma: true },
      { t: "Recebido por", v: (l) => l.quem },
    ];
    return aviso +
      cartoes(kpi("Total recebido", R(d.total), `${num(d.qtd)} recebimento${d.qtd === 1 ? "" : "s"}`, "destaque"), kpi("Mensalidades", R(d.mensalidades)), kpi("Produtos", R(d.produtos)), kpi("Ticket médio", ticket)) +
      `<div class="grade-2">${grafico(longo ? "Entradas por mês" : "Entradas por dia", serieDias(d.por_dia, d.inicio > ini ? d.inicio : ini, fim), R)}${barras("Por forma de pagamento", forma, R)}</div>` +
      `<div class="grade-2">${barras("Por plano (mensalidades)", plano, R, "Nenhuma mensalidade no período.")}${barras("Por quem recebeu", quem, R)}</div>` +
      tabela("entradas", "Todos os recebimentos", cols, d.linhas, { arquivo: "entradas", sort: 0, dir: -1, aviso: d.truncado ? "Mostrando só os 5.000 recebimentos mais recentes." : "", vazio: "Nenhuma entrada neste período." });
  }

  // ---------- 3) Despesas ----------
  async function relDespesas(ini, fim) {
    const d = await rpc("rel_despesas", { p_ini: ini, p_fim: fim });
    const SIT = { pago: ["Pago", "ok"], a_pagar: ["A pagar", "amb"], vencida: ["Vencida", "verm"] };
    const cols = [
      { t: "Data", v: (l) => fmtData(l.data), s: (l) => l.data || "" },
      { t: "Categoria", v: (l) => l.categoria },
      { t: "Descrição", v: (l) => l.descricao },
      { t: "Situação", v: (l) => SIT[l.status][0], h: (l) => etq(SIT[l.status][0], SIT[l.status][1]) },
      { t: "Forma", v: (l) => (l.status === "pago" ? nomeForma(l.forma) : "") },
      { t: "Valor", v: (l) => Number(l.valor), money: true, soma: true },
    ];
    return cartoes(kpi("Pago no período", R(d.pago), `${num(d.qtd_pago)} despesa${d.qtd_pago === 1 ? "" : "s"}`, "destaque"), kpi("A pagar (todas)", R(d.a_pagar)), kpi("Já vencidas", R(d.vencidas))) +
      `<div class="grade-2">${barras("Pagas por categoria", d.por_categoria.map((x) => ({ rot: x.rot, valor: x.total, extra: `· ${x.qtd}x` })), R, "Nenhuma despesa paga no período.")}${barras("Pagas por forma", d.por_forma.map((x) => ({ rot: nomeForma(x.rot), valor: x.total, extra: `· ${x.qtd}x` })), R, "Nenhuma despesa paga no período.")}</div>` +
      tabela("despesas", "Despesas do período e contas em aberto", cols, d.linhas, { arquivo: "despesas", vazio: "Nenhuma despesa neste período.", aviso: "Estão incluídas as pagas no período e todas as contas ainda em aberto." });
  }

  // ---------- 4) Estoque ----------
  async function relEstoque(ini, fim) {
    const d = await rpc("rel_estoque", { p_ini: ini, p_fim: fim });
    const SIT = { ok: ["Ok", "ok"], baixo: ["Baixo", "amb"], zerado: ["Zerado", "verm"], negativo: ["Negativo", "verm"] };
    const colsP = [
      { t: "Produto", v: (l) => l.nome },
      { t: "Estoque", v: (l) => l.estoque, num: true },
      { t: "Mínimo", v: (l) => l.estoque_minimo, num: true },
      { t: "Situação", v: (l) => SIT[l.status][0], h: (l) => etq(SIT[l.status][0], SIT[l.status][1]) },
      { t: "Custo", v: (l) => Number(l.custo), money: true },
      { t: "Preço", v: (l) => Number(l.preco), money: true },
      { t: "Valor em estoque (custo)", v: (l) => Math.max(l.estoque, 0) * Number(l.custo), money: true, soma: true },
      { t: "Vendidos no período", v: (l) => l.vendido, num: true },
      { t: "Receita", v: (l) => Number(l.receita), money: true, soma: true },
      { t: "Lucro", v: (l) => Number(l.lucro), money: true, soma: true },
    ];
    const TIPO = { entrada: "Entrada", venda: "Venda", ajuste: "Ajuste", cancelamento: "Venda cancelada" };
    const colsM = [
      { t: "Data e hora", v: (l) => fmtDataHora(l.quando), s: (l) => l.quando },
      { t: "Produto", v: (l) => l.produto },
      { t: "Tipo", v: (l) => TIPO[l.tipo] || l.tipo },
      { t: "Quantidade", v: (l) => l.quantidade, num: true, h: (l) => `<b style="color:${l.quantidade < 0 ? "#FF9A9A" : "#22E36B"}">${l.quantidade > 0 ? "+" : ""}${l.quantidade}</b>` },
      { t: "Observação", v: (l) => l.obs },
      { t: "Quem", v: (l) => l.quem },
    ];
    const top = [...d.produtos].filter((p) => p.vendido > 0).sort((a, b) => b.vendido - a.vendido).slice(0, 8).map((p) => ({ rot: p.nome, valor: p.vendido, extra: "un." }));
    const aviso = d.inicio > ini ? `<div class="aviso">As vendas contam só a partir de ${fmtData(d.inicio)} (início do sistema).</div>` : "";
    return aviso +
      cartoes(kpi("Valor em estoque (custo)", R(d.valor_custo), `${num(d.unidades)} unidade${d.unidades === 1 ? "" : "s"} em ${num(d.itens)} produto${d.itens === 1 ? "" : "s"}`, "destaque"), kpi("Se vender tudo", R(d.valor_venda), `lucro de ${R(Number(d.valor_venda) - Number(d.valor_custo))}`), kpi("Abaixo do mínimo", num(d.baixos)), kpi("Zerados", num(d.zerados)), kpi("Negativos", num(d.negativos), "vendeu sem dar entrada")) +
      cartoes(kpi("Vendidos no período", num(d.vendido), "unidades"), kpi("Receita de produtos", R(d.receita)), kpi("Lucro bruto", R(d.lucro)), kpi("Entradas de estoque", num(d.entradas), "unidades no período")) +
      `<div class="grade-2">${barras("Mais vendidos no período", top, null, "Nenhuma venda no período.")}<div></div></div>` +
      tabela("produtos", "Posição do estoque", colsP, d.produtos, { arquivo: "estoque", vazio: "Nenhum produto cadastrado." }) +
      tabela("mov", "Movimentações de estoque no período", colsM, d.movimentos, { arquivo: "movimentos-estoque", sort: 0, dir: -1, vazio: "Nenhuma movimentação no período." });
  }

  // ---------- 5) Caixa ----------
  async function relCaixas(ini, fim) {
    const d = await rpc("rel_caixas", { p_ini: ini, p_fim: fim });
    const cols = [
      { t: "Dia", v: (l) => fmtData(l.data), s: (l) => l.data },
      { t: "Aberto por", v: (l) => l.aberto_por },
      { t: "Fechado por", v: (l) => (l.status === "aberto" ? "" : l.fechado_por) },
      { t: "Troco inicial", v: (l) => Number(l.troco_inicial), money: true },
      { t: "Dinheiro esperado", v: (l) => (l.dinheiro_esperado == null ? "" : Number(l.dinheiro_esperado)), money: true },
      { t: "Dinheiro contado", v: (l) => (l.dinheiro_contado == null ? "" : Number(l.dinheiro_contado)), money: true },
      { t: "Diferença", v: (l) => (l.diferenca == null ? "" : Number(l.diferenca)), money: true, soma: true,
        h: (l) => (l.diferenca == null ? "—" : `<b style="color:${Number(l.diferenca) < 0 ? "#FF9A9A" : Number(l.diferenca) > 0 ? "#FACC15" : "#22E36B"}">${R(l.diferenca)}</b>`) },
      { t: "Retirada do dono", v: (l) => (l.retirada == null ? "" : Number(l.retirada)), money: true, soma: true },
      { t: "Ficou de troco", v: (l) => (l.troco_final == null ? "" : Number(l.troco_final)), money: true },
      { t: "Situação", v: (l) => (l.status === "aberto" ? "Aberto" : "Fechado"), h: (l) => etq(l.status === "aberto" ? "Aberto" : "Fechado", l.status === "aberto" ? "amb" : "ok") },
      { t: "Observação", v: (l) => l.observacao },
    ];
    return cartoes(kpi("Caixas no período", num(d.dias), d.abertos ? `${d.abertos} ainda aberto${d.abertos > 1 ? "s" : ""}` : "todos fechados", "destaque"), kpi("Retirado pelo dono", R(d.retirada)), kpi("Soma das diferenças", R(d.diferenca), "sobra (+) ou falta (−)"), kpi("Dias com diferença", num(d.com_diferenca))) +
      tabela("caixas", "Fechamentos de caixa", cols, d.linhas, { arquivo: "caixas", sort: 0, dir: -1, vazio: "Nenhum caixa neste período." });
  }

  // ---------- 6) Resultado por mes ----------
  async function relResultado() {
    const [flu, ven, cat] = await Promise.all([
      D.sb.from("v_fluxo_mensal").select("mes,receita,despesa,lucro").order("mes", { ascending: false }).limit(12),
      D.sb.from("v_vendas_mensal").select("mes,receita,lucro_bruto").order("mes", { ascending: false }).limit(12),
      D.sb.from("v_despesas_categoria_mes").select("mes,categoria,total").order("mes", { ascending: false }).limit(400),
    ]);
    if (flu.error) throw flu.error;
    const vend = new Map((ven.data || []).map((v) => [v.mes, Number(v.receita)]));
    const meses = (flu.data || []).map((m) => m.mes).sort();
    const linhas = [...(flu.data || [])].sort((a, b) => (a.mes < b.mes ? 1 : -1)).map((m) => {
      const rec = Number(m.receita), prod = vend.get(m.mes) || 0;
      return { mes: m.mes, mens: rec - prod, prod, receita: rec, despesa: Number(m.despesa), lucro: Number(m.lucro) };
    });
    const cols = [
      { t: "Mês", v: (l) => nomeMes(l.mes), s: (l) => l.mes },
      { t: "Mensalidades", v: (l) => l.mens, money: true, soma: true },
      { t: "Produtos", v: (l) => l.prod, money: true, soma: true },
      { t: "Entradas", v: (l) => l.receita, money: true, soma: true },
      { t: "Despesas", v: (l) => l.despesa, money: true, soma: true },
      { t: "Lucro", v: (l) => l.lucro, money: true, soma: true, h: (l) => `<b style="color:${l.lucro < 0 ? "#FF9A9A" : "#22E36B"}">${R(l.lucro)}</b>` },
      { t: "Margem", v: (l) => (l.receita > 0 ? ((l.lucro / l.receita) * 100).toFixed(1).replace(".", ",") + "%" : ""), s: (l) => (l.receita > 0 ? l.lucro / l.receita : null), num: true },
    ];
    // despesas por categoria x mes
    const cats = new Map();
    (cat.data || []).forEach((c) => { if (!cats.has(c.categoria)) cats.set(c.categoria, {}); cats.get(c.categoria)[c.mes] = Number(c.total); });
    const linhasC = [...cats].map(([nome, por]) => ({ nome, por, total: Object.values(por).reduce((s, v) => s + v, 0) })).sort((a, b) => b.total - a.total);
    const colsC = [{ t: "Categoria", v: (l) => l.nome }]
      .concat(meses.map((m) => ({ t: nomeMes(m), v: (l) => l.por[m] || 0, money: true })))
      .concat([{ t: "Total", v: (l) => l.total, money: true, soma: true }]);
    // grafico entradas x despesas
    const asc = [...linhas].reverse().slice(-12);
    const maxV = Math.max(1, ...asc.map((l) => Math.max(l.receita, l.despesa)));
    const slot = 480 / Math.max(asc.length, 1), bw = Math.min(26, slot / 3);
    const svg = asc.length ? `<svg viewBox="0 0 480 190" style="width:100%;max-height:240px" role="img" aria-label="Entradas e despesas por mês">` + asc.map((l, i) => {
      const x = i * slot + slot / 2, hr = (l.receita / maxV) * 130, hd = (l.despesa / maxV) * 130;
      return `<rect x="${x - bw - 2}" y="${150 - hr}" width="${bw}" height="${hr}" rx="3" fill="#22E36B"><title>Entradas ${R(l.receita)}</title></rect><rect x="${x + 2}" y="${150 - hd}" width="${bw}" height="${hd}" rx="3" fill="#FF6B6B"><title>Despesas ${R(l.despesa)}</title></rect><text x="${x}" y="172" text-anchor="middle" fill="#9A9AA2" font-size="12">${nomeMes(l.mes)}</text>`;
    }).join("") + `</svg><p class="muted" style="font-size:13px"><span style="color:#22E36B">■</span> Entrou &nbsp; <span style="color:#FF6B6B">■</span> Saiu</p>` : '<p class="muted">Sem dados ainda.</p>';
    return `<div class="cartao" style="margin-bottom:24px"><h3>Entradas e despesas por mês</h3>${svg}</div>` +
      tabela("resultado", "Resultado mês a mês", cols, linhas, { arquivo: "resultado-por-mes", sort: 0, dir: -1, vazio: "Ainda não há movimento.", aviso: "Entradas contam a partir do início do sistema. Despesas contam quando são pagas." }) +
      tabela("categorias", "Despesas por categoria em cada mês", colsC, linhasC, { arquivo: "despesas-por-categoria", vazio: "Nenhuma despesa paga ainda." });
  }

  // ---------- 7) Acessos ----------
  async function relAcessos(ini, fim) {
    const d = await rpc("rel_acessos", { p_ini: ini, p_fim: fim });
    const entradas = d.liberados + d.manuais;
    const horas = [];
    for (let h = 5; h <= 23; h++) { const x = d.por_hora.find((p) => p.hora === h); horas.push({ r: h + "h", v: x ? Number(x.total) : 0 }); }
    const pico = [...d.por_hora].sort((a, b) => b.total - a.total)[0];
    const dias = Math.max(1, d.dias_com_movimento);
    const RES = { negado: ["Negado", "verm"], nao_reconhecido: ["Não reconhecido", "amb"] };
    const cols = [
      { t: "Data e hora", v: (l) => fmtDataHora(l.quando), s: (l) => l.quando },
      { t: "Cliente", v: (l) => l.cliente },
      { t: "Resultado", v: (l) => RES[l.resultado][0], h: (l) => etq(RES[l.resultado][0], RES[l.resultado][1]) },
      { t: "Motivo", v: (l) => l.motivo },
    ];
    const aviso = d.inicio > ini ? `<div class="aviso">Os acessos contam só a partir de ${fmtData(d.inicio)} (início do sistema).</div>` : "";
    return aviso + cartoes(kpi("Passagens liberadas", num(entradas), `${num(d.manuais)} liberada${d.manuais === 1 ? "" : "s"} manualmente`, "destaque"), kpi("Clientes diferentes", num(d.clientes)), kpi("Média por dia", num(Math.round(entradas / dias)), `em ${num(d.dias_com_movimento)} dia${d.dias_com_movimento === 1 ? "" : "s"} com movimento`), kpi("Horário de pico", pico ? pico.hora + "h" : "—", pico ? `${num(pico.total)} passagens` : ""), kpi("Negados", num(d.negados)), kpi("Não reconhecidos", num(d.nao_reconhecidos))) +
      `<div class="grade-2">${grafico("Passagens por dia", serieDias(d.por_dia, d.inicio > ini ? d.inicio : ini, fim))}${grafico("Passagens por horário", horas)}</div>` +
      tabela("acessos", "Negados e não reconhecidos", cols, d.problemas, { arquivo: "acessos-problemas", sort: 0, dir: -1, vazio: "Nenhum acesso negado ou não reconhecido no período." });
  }

  // ---------- 8) Clientes novos ----------
  async function relNovos(ini, fim) {
    const d = await rpc("rel_novos_clientes", { p_ini: ini, p_fim: fim });
    const cols = [
      { t: "Nome", v: (l) => l.nome },
      { t: "Código", v: (l) => l.codigo_acesso },
      { t: "Celular", v: (l) => l.celular },
      { t: "Cadastro", v: (l) => fmtData(l.data_cadastro), s: (l) => l.data_cadastro || "" },
      { t: "Como conheceu", v: (l) => (l.origem === "Nao informado" ? "Não informado" : l.origem) },
    ];
    const origem = d.por_origem.map((x) => ({ rot: x.rot === "Nao informado" ? "Não informado" : x.rot, valor: x.total }));
    const meses = d.por_mes.map((m) => ({ r: nomeMes(m.mes), v: Number(m.total) }));
    return cartoes(kpi("Clientes novos", num(d.total), "cadastrados no período", "destaque"), kpi("Como mais conheceram", origem[0] && origem[0].rot !== "Não informado" ? esc(origem[0].rot) : "—", origem[0] ? `${num(origem[0].valor)} cliente${origem[0].valor === 1 ? "" : "s"}` : "")) +
      `<div class="grade-2">${barras("Como conheceram a academia", origem, null, "Nenhum cliente novo no período.")}${grafico("Novos clientes por mês", meses)}</div>` +
      tabela("novos", "Lista de clientes novos", cols, d.linhas, { arquivo: "clientes-novos", sort: 3, dir: -1, aviso: d.truncado ? "Mostrando só os 3.000 mais recentes." : "Clientes migrados do sistema antigo não têm a origem informada.", vazio: "Nenhum cliente novo neste período." });
  }

  window.PFRel = { init, abrir };
})();
