/* Power Fitness - QR de acesso do cliente (pagina qr.html)
   O celular fica "amarrado" ao cadastro pelo codigo de ativacao. A cada 30 s ele pede ao servidor
   um codigo novo, de uso unico, e desenha como QR. Nada de segredo fica no QR. */
(function () {
  "use strict";
  var CFG = window.CONFIG || {};
  var INTERVALO_MS = 30000;      // troca do QR
  var LIMITE_MS = 42000;         // se passar disso sem renovar, esconde o QR (o servidor ja o invalidou)
  var LS = "pf_qr_celular";
  var $ = function (id) { return document.getElementById(id); };

  var sb = null, cel = null;
  var ultimo = 0, proxTentativa = 0, ocupado = false, relogio = null, wake = null;

  // ---- armazenamento local (pode falhar em navegacao privada) ----
  function lerCel() { try { return JSON.parse(localStorage.getItem(LS) || "null"); } catch (e) { return null; } }
  function gravarCel(v) { try { localStorage.setItem(LS, JSON.stringify(v)); } catch (e) {} }
  function limparCel() { try { localStorage.removeItem(LS); } catch (e) {} }

  function mostrar(qual) {
    ["tela-ativar", "tela-qr", "tela-config"].forEach(function (id) { $(id).hidden = (id !== qual); });
  }
  function dataBR(iso) {
    if (!iso) return "";
    var p = String(iso).slice(0, 10).split("-");
    return p.length === 3 ? p[2] + "/" + p[1] + "/" + p[0] : "";
  }
  function iniciais(nome) {
    var p = String(nome || "").trim().split(/\s+/).filter(Boolean);
    if (!p.length) return "";
    return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
  }
  function primeiroNome(nome) {
    var n = String(nome || "").trim().split(/\s+/)[0] || "";
    return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : "";
  }

  // ---- ativacao ----
  function irParaAtivar(msg) {
    pararRelogio();
    cel = null;
    mostrar("tela-ativar");
    $("avatar").hidden = true;
    var erro = $("erro-ativar");
    erro.hidden = !msg; erro.textContent = msg || "";
    var c = new URLSearchParams(location.search).get("c");
    if (c && /^\d{6}$/.test(c) && !$("codigo").value) $("codigo").value = c;
    setTimeout(function () { try { $("codigo").focus(); } catch (e) {} }, 50);
  }

  async function ativar(ev) {
    ev.preventDefault();
    var cod = $("codigo").value.replace(/\D/g, "");
    var erro = $("erro-ativar");
    erro.hidden = true;
    if (cod.length !== 6) { erro.textContent = "Digite os 6 números do código."; erro.hidden = false; return; }
    $("btn-ativar").disabled = true;
    try {
      var r = await sb.rpc("qr_ativar", { p_codigo: cod });
      if (r.error) throw r.error;
      if (!r.data || r.data.erro) { erro.textContent = (r.data && r.data.erro) || "Não deu certo. Tente de novo."; erro.hidden = false; return; }
      cel = { dispositivo: r.data.dispositivo, segredo: r.data.segredo, nome: r.data.nome };
      gravarCel(cel);
      try { history.replaceState(null, "", location.pathname); } catch (e) {}
      iniciarQR();
    } catch (e) {
      erro.textContent = "Sem conexão com o servidor. Verifique a internet e tente de novo.";
      erro.hidden = false;
    } finally { $("btn-ativar").disabled = false; }
  }

  // ---- QR ----
  function iniciarQR() {
    mostrar("tela-qr");
    $("ola").textContent = "Olá, " + primeiroNome(cel.nome);
    $("avatar").textContent = iniciais(cel.nome);
    $("avatar").hidden = false;
    $("qr").innerHTML = "";
    ultimo = 0; proxTentativa = 0;
    pedirWakeLock();
    pararRelogio();
    relogio = setInterval(tick, 250);
    renovar();
  }
  function pararRelogio() { if (relogio) { clearInterval(relogio); relogio = null; } }

  function desenharQR(texto) {
    var q = qrcode(0, "M");
    q.addData(texto);
    q.make();
    var n = q.getModuleCount(), m = 2, d = "";
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {
      if (q.isDark(r, c)) d += "M" + (c + m) + " " + (r + m) + "h1v1h-1z";
    }
    var t = n + m * 2;
    $("qr").innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + t + " " + t +
      '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }

  function pilula(sit, venc) {
    var el = $("pilula"), tx = $("pilula-txt");
    el.className = "pilula";
    if (sit === "em_dia") tx.textContent = "Mensalidade em dia até " + dataBR(venc);
    else if (sit === "vencido") { el.classList.add("ruim"); tx.textContent = "Mensalidade vencida em " + dataBR(venc) + ". Procure a recepção."; }
    else { el.classList.add("aviso"); tx.textContent = "Sem mensalidade ativa. Procure a recepção."; }
  }

  function offline(sim) {
    $("qr-off").hidden = !sim;
    var v = $("vivo");
    v.classList.toggle("parado", !!sim);
    $("vivo-txt").textContent = sim ? "Sem conexão" : "Ao vivo";
    if (sim) { $("qr").innerHTML = ""; $("cod").textContent = "----"; }
  }

  async function renovar() {
    if (ocupado || !cel) return;
    ocupado = true;
    try {
      var r = await sb.rpc("qr_token", { p_dispositivo: cel.dispositivo, p_segredo: cel.segredo });
      if (r.error) throw r.error;
      var d = r.data || {};
      if (d.erro) {
        if (d.desativado) { limparCel(); irParaAtivar(d.erro); return; }
        throw new Error(d.erro);
      }
      desenharQR(d.token);
      $("cod").textContent = String(d.token).slice(-4).toUpperCase();
      pilula(d.situacao, d.vencimento);
      ultimo = Date.now();
      offline(false);
    } catch (e) {
      proxTentativa = Date.now() + 3000;
      if (!ultimo || Date.now() - ultimo > LIMITE_MS) offline(true);
    } finally { ocupado = false; }
  }

  function tick() {
    if (!cel) return;
    var agora = Date.now();
    var dec = ultimo ? agora - ultimo : INTERVALO_MS;
    var resta = Math.max(0, INTERVALO_MS - dec);
    $("seg").textContent = Math.ceil(resta / 1000) + " s";
    $("barra").style.width = (resta / INTERVALO_MS * 100) + "%";
    if (ultimo && dec > LIMITE_MS) offline(true);          // QR velho nunca fica na tela
    if (resta <= 0 && !ocupado && agora >= proxTentativa) renovar();
  }

  // ---- manter a tela acesa e renovar ao voltar para o app ----
  async function pedirWakeLock() {
    try { if (navigator.wakeLock && !wake) { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", function () { wake = null; }); } } catch (e) {}
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && cel) {
      pedirWakeLock();
      if (!ultimo || Date.now() - ultimo > 20000) { proxTentativa = 0; renovar(); }   // volta para o app: QR novo na hora
    }
  });

  function sair() {
    if (!window.confirm("Sair deste celular? Para usar o QR de novo você vai precisar de um novo código na recepção.")) return;
    limparCel();
    irParaAtivar("");
  }

  // ---- inicio ----
  function init() {
    if (!window.supabase || !CFG.SUPABASE_URL || /COLE_AQUI/.test(CFG.SUPABASE_URL)) { mostrar("tela-config"); return; }
    // sem guardar sessao: o cliente nao tem login, so este codigo de celular
    sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    $("form-ativar").addEventListener("submit", ativar);
    $("sair").addEventListener("click", sair);
    cel = lerCel();
    if (cel && cel.dispositivo && cel.segredo) iniciarQR(); else irParaAtivar("");
  }
  init();
})();
