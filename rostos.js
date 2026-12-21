/* Power Fitness - reconhecimento facial no navegador (Human) + cache local dos rostos.
   Nenhuma foto e guardada: so a impressao numerica (embedding) de cada rosto. */
(function () {
  "use strict";

  const PF = (window.PFRostos = {});
  let human = null;

  // ---------- motor de reconhecimento ----------
  PF.carregar = async function (status) {
    if (typeof Human === "undefined") throw new Error("Biblioteca de reconhecimento nao carregou (sem internet?)");
    const montar = (backend) => new Human.Human({
      modelBasePath: window.HUMAN_MODELS || "https://cdn.jsdelivr.net/npm/@vladmandic/human/models/",
      backend,
      cacheSensitivity: 0,
      face: { enabled: true, detector: { rotation: false, maxDetected: 1 }, mesh: { enabled: false }, iris: { enabled: false },
              description: { enabled: true }, emotion: { enabled: false }, antispoof: { enabled: false }, liveness: { enabled: false } },
      body: { enabled: false }, hand: { enabled: false }, object: { enabled: false }, gesture: { enabled: false },
      filter: { enabled: true, equalization: false },
    });
    if (status) status("Carregando modelos de reconhecimento…");
    const preferido = window.HUMAN_BACKEND || "webgl";
    try {
      human = montar(preferido);
      await human.load();
      await human.warmup();
    } catch (e) {
      // placa de video indisponivel: tenta pelo processador (mais lento, mas funciona)
      if (preferido === "wasm") throw e;
      human = montar("wasm");
      await human.load();
      await human.warmup();
    }
    return human;
  };
  // comEmbedding=false: so acha o rosto (rapido). true: tambem calcula a impressao numerica (mais pesado).
  // (o Human guarda a configuracao passada em detect(), por isso ela e informada sempre)
  PF.detectar = (video, comEmbedding) => human.detect(video, { face: { description: { enabled: comEmbedding !== false } } });
  PF.motor = () => (human && human.tf ? human.tf.getBackend() : "?");
  PF.modelo = "human-faceres-3";

  const sim = (a, b) => {
    const f = human.match && human.match.similarity ? human.match.similarity.bind(human.match) : human.similarity.bind(human);
    return f(a, b);
  };
  PF.sim = sim;

  // ---------- cache local (IndexedDB) ----------
  let entradas = [];            // { id, cliente_id, emb }
  let status = new Map();       // cliente_id -> { nome, codigo, situacao, vencimento }
  PF.total = () => entradas.length;
  PF.clientes = () => status.size;
  PF.status = (id) => status.get(id);

  const abrirBanco = () => new Promise((res, rej) => {
    const r = indexedDB.open("pf-rostos", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("emb", { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const lerTudo = (db) => new Promise((res, rej) => { const q = db.transaction("emb").objectStore("emb").getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const gravar = (db, itens, apagar) => new Promise((res, rej) => {
    const t = db.transaction("emb", "readwrite"), s = t.objectStore("emb");
    itens.forEach((i) => s.put(i)); apagar.forEach((id) => s.delete(id));
    t.oncomplete = () => res(); t.onerror = () => rej(t.error);
  });

  async function paginar(montar) {
    const todos = [];
    for (let de = 0; ; de += 1000) {
      const { data, error } = await montar().range(de, de + 999);
      if (error) throw error;
      todos.push(...data);
      if (data.length < 1000) break;
    }
    return todos;
  }

  // so a situacao (em dia / vencido) — leve, pode rodar a cada minuto
  PF.atualizarStatus = async function (sb) {
    const linhas = await paginar(() => sb.from("v_rostos_status").select("cliente_id,nome,codigo_acesso,situacao,vencimento").order("cliente_id"));
    status = new Map(linhas.map((l) => [l.cliente_id, { nome: l.nome, codigo: l.codigo_acesso, situacao: l.situacao, vencimento: l.vencimento }]));
  };

  // baixa so os rostos que faltam e descarta os apagados
  PF.sincronizar = async function (sb, progresso) {
    const db = await abrirBanco();
    const locais = await lerTudo(db);
    const idsLocais = new Set(locais.map((l) => l.id));
    const remotos = await paginar(() => sb.from("rostos").select("id,cliente_id").order("id"));
    const idsRemotos = new Set(remotos.map((r) => r.id));
    const apagar = locais.filter((l) => !idsRemotos.has(l.id)).map((l) => l.id);
    const faltam = remotos.filter((r) => !idsLocais.has(r.id)).map((r) => r.id);
    const novos = [];
    for (let i = 0; i < faltam.length; i += 50) {
      const lote = faltam.slice(i, i + 50);
      const { data, error } = await sb.from("rostos").select("id,cliente_id,embedding").in("id", lote);
      if (error) throw error;
      novos.push(...data.map((d) => ({ id: d.id, cliente_id: d.cliente_id, embedding: d.embedding })));
      if (progresso) progresso(Math.min(i + 50, faltam.length), faltam.length);
    }
    if (novos.length || apagar.length) await gravar(db, novos, apagar);
    const apagarSet = new Set(apagar);
    entradas = locais.filter((l) => !apagarSet.has(l.id)).concat(novos).map((l) => ({ id: l.id, cliente_id: l.cliente_id, emb: Float32Array.from(l.embedding) }));
    await PF.atualizarStatus(sb);
    return { total: entradas.length, novos: novos.length, apagados: apagar.length };
  };

  // ---------- comparacao ----------
  // Mesma conta do Human (distancia euclidiana -> similaridade 0..1), mas com parada
  // antecipada: se o rosto ja esta longe demais, nem termina de somar. Fica ~10x mais rapido.
  const CORTE = 0.45;                                    // abaixo disso a similaridade exata nao importa
  const SOMA_MAX = Math.pow(20 * (0.8 - 0.6 * CORTE), 2); // soma de quadrados equivalente ao corte
  function simRapida(a, b) {
    let soma = 0;
    const n = a.length;
    if (!n || n !== b.length) return 0;
    for (let i = 0; i < n; i++) {
      const d = a[i] - b[i];
      soma += d * d;
      if ((i & 63) === 63 && soma > SOMA_MAX) return 0;
    }
    if (soma > SOMA_MAX) return 0;
    const dist = Math.round(100 * 25 * soma) / 100;
    if (dist === 0) return 1;
    const norm = (1 - Math.sqrt(dist) / 100 - 0.2) / 0.6;
    return Math.round(100 * Math.max(Math.min(norm, 1), 0)) / 100;
  }
  PF.simRapida = simRapida;
  // devolve o cliente mais parecido, quanto, e o segundo (de outro cliente)
  PF.achar = function (emb, ignorarCliente) {
    if (!emb || emb.length < 64) return { cliente_id: null, sim: 0, segundo: 0, segundoId: null };   // sem impressao valida nunca combina com ninguem
    const melhor = new Map();
    for (const e of entradas) {
      if (ignorarCliente && e.cliente_id === ignorarCliente) continue;
      const s = simRapida(emb, e.emb);
      if (s > (melhor.get(e.cliente_id) || 0)) melhor.set(e.cliente_id, s);
    }
    let top = null, segundo = 0, segundoId = null;
    for (const [cid, s] of melhor) {
      if (!top || s > top.sim) { if (top) { segundo = top.sim; segundoId = top.cliente_id; } top = { cliente_id: cid, sim: s }; }
      else if (s > segundo) { segundo = s; segundoId = cid; }
    }
    return top ? { cliente_id: top.cliente_id, sim: top.sim, segundo, segundoId } : { cliente_id: null, sim: 0, segundo: 0, segundoId: null };
  };
  PF.reconhecido = (r, limite, margem) => !!(r.cliente_id && r.sim >= limite && r.sim - r.segundo >= margem);

  // similaridade exata (sem corte) - usada no diagnostico
  function simExata(a, b) {
    const n = a.length; if (!n || n !== b.length) return 0;
    let soma = 0; for (let i = 0; i < n; i++) { const d = a[i] - b[i]; soma += d * d; }
    const dist = Math.round(100 * 25 * soma) / 100; if (dist === 0) return 1;
    const norm = (1 - Math.sqrt(dist) / 100 - 0.2) / 0.6;
    return Math.round(100 * Math.max(Math.min(norm, 1), 0)) / 100;
  }
  PF.simExata = simExata;
  // Mede a qualidade dos cadastros: quanto cada cliente se parece com ele mesmo e quais clientes
  // diferentes se parecem demais. Serve para escolher o limite de reconhecimento.
  PF.diagnostico = function () {
    const por = new Map();
    for (const e of entradas) { if (!por.has(e.cliente_id)) por.set(e.cliente_id, []); por.get(e.cliente_id).push(e.emb); }
    const ids = [...por.keys()];
    const proprios = ids.map((id) => {
      const v = por.get(id); let min = 1, soma = 0, c = 0;
      for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) { const s = simExata(v[i], v[j]); min = Math.min(min, s); soma += s; c++; }
      return { id, n: v.length, min: c ? min : null, med: c ? soma / c : null };
    });
    const pares = [];
    for (let i = 0; i < ids.length; i++) for (let k = i + 1; k < ids.length; k++) {
      let melhor = 0;
      for (const x of por.get(ids[i])) for (const y of por.get(ids[k])) { const s = simRapida(x, y); if (s > melhor) melhor = s; }
      if (melhor > 0) pares.push({ a: ids[i], b: ids[k], sim: melhor });
    }
    pares.sort((p, q) => q.sim - p.sim);
    return { clientes: ids.length, proprios, pares: pares.slice(0, 12), maiorEntreDiferentes: pares.length ? pares[0].sim : 0 };
  };

  PF.arredondar = (emb) => Array.from(emb, (v) => Math.round(v * 10000) / 10000);
})();
