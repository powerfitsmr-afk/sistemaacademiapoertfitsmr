/* Power Fitness - diagnostico dos rostos cadastrados (qualidade e semelhanca entre clientes). So administrador. */
(function () {
  "use strict";
  let sb = null, aviso = null;
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pct = (v) => Math.round(v * 100) + "%";
  function carregar(src) { return new Promise((ok, erro) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => erro(new Error("Não carregou " + src)); document.head.appendChild(s); }); }

  async function analisar() {
    const saida = $("r-diag"), bt = $("r-analisar");
    bt.disabled = true; saida.innerHTML = '<p class="muted">Analisando…</p>';
    try {
      if (!window.PFRostos) await carregar("rostos.js");
      const PF = window.PFRostos;
      await PF.sincronizar(sb);
      const { data: cf } = await sb.from("config").select("chave,valor");
      const m = Object.fromEntries((cf || []).map((d) => [d.chave, d.valor]));
      const limite = Number(m.limite_similaridade || 0.6), margem = Number(m.margem_similaridade || 0.05);
      const d = PF.diagnostico();
      const nome = (id) => (PF.status(id) || { nome: "Cliente " + id }).nome;
      if (d.clientes < 2) { saida.innerHTML = `<p>${d.clientes} cliente(s) com rosto. Cadastre mais alguns e analise de novo.</p>`; return; }
      const fracos = d.proprios.filter((x) => x.min != null && x.min < 0.6).sort((a, b) => a.min - b.min);
      const maior = d.maiorEntreDiferentes;
      const sugerido = Math.min(0.85, Math.max(0.6, Math.ceil((maior + 0.08) * 100) / 100));
      let h = `<p><b>${d.clientes}</b> clientes com rosto. Limite atual: <b>${pct(limite)}</b>, folga mínima entre o 1º e o 2º: <b>${pct(margem)}</b>.</p>`;
      h += `<h4 style="margin:14px 0 6px">Clientes diferentes que mais se parecem</h4><ul class="hist">`;
      h += d.pares.slice(0, 8).map((p) => `<li><span>${esc(nome(p.a))} × ${esc(nome(p.b))}</span><span class="dir"><b>${pct(p.sim)}</b></span></li>`).join("") || '<li class="muted">Nenhum par parecido.</li>';
      h += "</ul>";
      h += `<h4 style="margin:14px 0 6px">Cadastros fracos (as leituras do mesmo rosto se parecem pouco entre si)</h4>`;
      h += fracos.length ? `<ul class="hist">${fracos.slice(0, 10).map((x) => `<li><span>${esc(nome(x.id))}</span><span class="dir">pior par: <b>${pct(x.min)}</b> · refazer</span></li>`).join("")}</ul>` : '<p class="muted">Nenhum. Todos os cadastros estão consistentes.</p>';
      let rec;
      if (maior >= 0.85) rec = `Dois clientes diferentes chegam a ${pct(maior)}: nenhum limite separa os dois. Veja se não é o mesmo cliente cadastrado duas vezes, ou refaça o rosto dos dois com boa luz.`;
      else if (maior >= limite) rec = `Alerta: dois clientes diferentes chegam a ${pct(maior)}, acima do limite atual (${pct(limite)}). A catraca pode confundir os dois. Suba o limite para ${pct(sugerido)} e refaça o rosto dos que aparecem na lista.`;
      else if (maior >= limite - 0.05) rec = `Dois clientes diferentes chegam a ${pct(maior)}, perto do limite atual (${pct(limite)}). Para ter mais folga, suba o limite para ${pct(sugerido)}.`;
      else rec = `Os clientes diferentes chegam no máximo a ${pct(maior)}, bem abaixo do limite (${pct(limite)}). O limite atual está seguro.`;
      h += `<div class="aviso" style="margin-top:14px">${esc(rec)}`;
      if (maior < 0.85) h += `<br><small>Para mudar o limite, rode no SQL Editor do Supabase:<br><code>update public.config set valor = '${sugerido.toFixed(2)}' where chave = 'limite_similaridade';</code></small>`;
      h += "</div>";
      saida.innerHTML = h;
    } catch (e) { saida.innerHTML = `<p class="erro">${esc(e.message || e)}</p>`; }
    finally { bt.disabled = false; }
  }
  function iniciar(o) { sb = o.sb; aviso = o.aviso; $("r-analisar").addEventListener("click", analisar); }
  window.PFDiag = { iniciar, analisar };
})();
