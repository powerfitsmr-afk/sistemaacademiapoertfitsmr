/* Power Fitness - aba Equipe (so o dono): cadastrar funcionarios com login, mudar funcao, desativar, trocar senha. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let sb, toast, msgErro, pedir, euMesmo = null, lista = [];
  const ROTULO = { admin: "Dono", recepcao: "Recepção", dispositivo: "Quiosque" };
  const quando = (t) => (t ? new Date(t).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "nunca entrou");

  function iniciar(o) {
    sb = o.sb; toast = o.toast; msgErro = o.msgErro; pedir = o.pedir;
    $("eq-novo").addEventListener("click", novo);
    $("eq-lista").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-acao]"); if (!b) return;
      const f = lista.find((x) => x.user_id === b.dataset.id); if (!f) return;
      if (b.dataset.acao === "editar") editar(f); else senha(f);
    });
  }

  async function abrir() {
    const ul = $("eq-lista");
    const { data: s } = await sb.auth.getSession(); euMesmo = s && s.session ? s.session.user.id : null;
    const { data, error } = await sb.rpc("listar_equipe");
    if (error) { ul.innerHTML = `<li class="muted">${/does not exist|Could not find/i.test(error.message) ? "Rode o arquivo v11 do banco para ativar esta aba." : esc(msgErro(error))}</li>`; return; }
    lista = data || [];
    ul.innerHTML = lista.map((f) => `<li class="${f.ativo ? "" : "inativo"}">
        <div><div class="nome">${esc(f.nome)}${f.user_id === euMesmo ? " <small>(você)</small>" : ""}</div>
          <div class="sub">${esc(f.email || "")} · último acesso: ${esc(quando(f.ultimo_acesso))}</div></div>
        <span class="eq-dir"><span class="selo ${f.papel === "admin" ? "em_dia" : "sem_matricula"}">${esc(ROTULO[f.papel] || f.papel)}</span>
          ${f.ativo ? "" : '<span class="selo vencido">Desativado</span>'}
          <button type="button" class="btn mini" data-acao="editar" data-id="${esc(f.user_id)}">Editar</button>
          ${f.papel === "dispositivo" ? "" : `<button type="button" class="btn mini" data-acao="senha" data-id="${esc(f.user_id)}">Trocar senha</button>`}</span>
      </li>`).join("") || '<li class="muted">Ninguém cadastrado.</li>';
  }

  async function chamar(corpo) {
    const { data, error } = await sb.functions.invoke("equipe", { body: corpo });
    if (error) {
      let t = error.message || "";
      try { if (error.context && error.context.json) { const j = await error.context.json(); if (j && j.erro) t = j.erro; } } catch (e) { /* segue */ }
      if (/not found|404|Failed to send|FunctionsFetchError/i.test(t)) t = "A função \"equipe\" ainda não foi criada no Supabase. Veja o passo a passo no LEIA-ME.";
      throw new Error(t);
    }
    if (data && data.erro) throw new Error(data.erro);
    return data;
  }

  async function novo() {
    const v = await pedir("Novo funcionário", [
      { id: "nome", label: "Nome completo", tipo: "texto", obrigatorio: true },
      { id: "email", label: "E-mail de login", tipo: "texto", obrigatorio: true, dica: "pode ser um e-mail só do trabalho" },
      { id: "senha", label: "Senha (mínimo 8 caracteres)", tipo: "senha", obrigatorio: true },
      { id: "papel", label: "Função", tipo: "select", valor: "recepcao", opcoes: [["recepcao", "Recepção (tudo, menos relatórios e painel)"], ["admin", "Dono (tudo, inclusive relatórios)"], ["dispositivo", "Quiosque (só a tela da catraca)"]] },
    ], "Criar login", (x) => {
      if (x.nome.length < 2) return "Digite o nome completo.";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email)) return "E-mail inválido.";
      if (x.senha.length < 8) return "A senha precisa ter pelo menos 8 caracteres.";
      return "";
    });
    if (!v) return;
    try { await chamar({ acao: "criar", nome: v.nome, email: v.email, senha: v.senha, papel: v.papel }); toast("Login criado. Entregue o e-mail e a senha para " + v.nome.split(" ")[0] + "."); abrir(); }
    catch (e) { toast(e.message, true); }
  }

  async function editar(f) {
    const v = await pedir("Editar " + f.nome, [
      { id: "nome", label: "Nome", tipo: "texto", obrigatorio: true, valor: f.nome },
      ...(f.papel === "dispositivo" ? [] : [{ id: "papel", label: "Função", tipo: "select", valor: f.papel, opcoes: [["recepcao", "Recepção"], ["admin", "Dono"]] }]),
      { id: "ativo", label: "Acesso ao sistema", tipo: "select", valor: f.ativo ? "sim" : "nao", opcoes: [["sim", "Ativo"], ["nao", "Desativado (não consegue entrar)"]] },
    ], "Salvar");
    if (!v) return;
    const { error } = await sb.rpc("atualizar_equipe", { p_user: f.user_id, p_nome: v.nome, p_papel: v.papel || f.papel, p_ativo: v.ativo === "sim" });
    if (error) { toast(msgErro(error), true); return; }
    toast("Salvo"); abrir();
  }

  async function senha(f) {
    const v = await pedir("Nova senha de " + f.nome, [{ id: "senha", label: "Nova senha (mínimo 8 caracteres)", tipo: "senha", obrigatorio: true }], "Trocar senha",
      (x) => (x.senha.length < 8 ? "A senha precisa ter pelo menos 8 caracteres." : ""));
    if (!v) return;
    try { await chamar({ acao: "senha", user_id: f.user_id, senha: v.senha }); toast("Senha trocada."); }
    catch (e) { toast(e.message, true); }
  }

  window.PFEquipe = { iniciar, abrir };
})();
