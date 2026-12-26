/* Scara: i messaggi passano da server di appoggio pubblici (MQTT su WebSocket), cifrati.
   Ogni telefono si collega solo in uscita: funziona con Wi-Fi diverse e con i dati mobili.
   Si usano più server insieme: se uno non risponde restano gli altri. I primi due usano la porta 443, che passa quasi ovunque. */
(function () {
  'use strict';
  const SERVER = [
    /* Porta 443 (utente pubblico dichiarato dal servizio). */
    { url: 'wss://public.cloud.shiftr.io', username: 'public', password: 'public' },
    { url: 'wss://demo.tbmq.io/mqtt', username: 'demo' },
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt'
  ];
  const testo = new TextEncoder(), lettore = new TextDecoder();
  const impronta = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', testo.encode(s)));
  const esa = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  const in64 = (b) => { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };
  const da64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  /* casella: dove ascolto ('host' oppure 'g/<giocatore>'). stato(n): server pronti. */
  function apri(codice, casella, ricevuto, stato, server) {
    const visti = new Set();
    let clienti = [], chiuso = false, chiave = null, radice = '';
    let uscita = Promise.resolve(), entrata = Promise.resolve();

    const pronta = (async () => {
      chiave = await crypto.subtle.importKey('raw', await impronta('scara-chiave:' + codice), 'AES-GCM', false, ['encrypt', 'decrypt']);
      radice = 'scara/' + esa((await impronta('scara-stanza:' + codice)).slice(0, 12)) + '/';
    })();

    const quanti = () => clienti.filter((c) => c.pronto && c.connected).length;

    function arrivato(dati) {
      const busta = dati.toString();
      const id = busta.slice(0, 16);       /* inizio del vettore casuale: unico per messaggio */
      if (visti.has(id)) return;           /* stessa busta arrivata dall'altro server */
      visti.add(id);
      if (visti.size > 600) visti.delete(visti.values().next().value);
      entrata = entrata.then(async () => {
        const b = da64(busta);
        const chiaro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, chiave, b.subarray(12));
        if (!chiuso) ricevuto(JSON.parse(lettore.decode(chiaro)));
      }).catch((e) => console.warn('messaggio scartato', e));
    }

    function collega() {
      clienti = (server || SERVER).map((voce) => {
        const { url, ...accesso } = typeof voce === 'string' ? { url: voce } : voce;
        const c = window.mqtt.connect(url, {
          ...accesso,
          clientId: 'scara' + esa(crypto.getRandomValues(new Uint8Array(8))),
          clean: true, keepalive: 30, reconnectPeriod: 3000, connectTimeout: 8000
        });
        c.pronto = false;
        c.on('connect', () => c.subscribe(radice + casella, { qos: 1 }, (errore) => {
          if (errore || chiuso) return;
          c.pronto = true; stato(quanti());
        }));
        c.on('message', (_, dati) => { if (!chiuso) arrivato(dati); });
        c.on('close', () => { if (c.pronto) { c.pronto = false; if (!chiuso && clienti.includes(c)) stato(quanti()); } });
        c.on('error', () => { /* mqtt.js riprova da solo */ });
        return c;
      });
    }
    const stacca = () => { const vecchi = clienti; clienti = []; for (const c of vecchi) c.end(true); };

    pronta.then(() => { if (!chiuso) collega(); });

    return {
      collegata: () => quanti() > 0,
      manda(destinazione, messaggio, leggero) {
        const contenuto = JSON.stringify(messaggio);
        uscita = uscita.then(async () => {
          await pronta;
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const cifrato = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chiave, testo.encode(contenuto)));
          const b = new Uint8Array(12 + cifrato.length); b.set(iv); b.set(cifrato, 12);
          const busta = in64(b);
          for (const c of clienti) if (c.connected) c.publish(radice + destinazione, busta, { qos: leggero ? 0 : 1 });
        }).catch((e) => console.warn('invio non riuscito', e));
      },
      /* Dopo che il telefono è stato in pausa i collegamenti possono essere morti: si rifanno. */
      riconnetti() { if (!chiuso && chiave) { stacca(); collega(); } },
      chiudi() { chiuso = true; stacca(); }
    };
  }

  window.Rete = { apri };
})();
