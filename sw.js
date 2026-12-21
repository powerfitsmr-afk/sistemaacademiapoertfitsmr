/* Power Fitness - service worker minimo: so deixa o app instalavel.
   Nao guarda nada em cache, entao o sistema sempre abre a versao mais nova e os dados sao sempre os de agora. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => { /* passa direto para a rede */ });
