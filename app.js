/* Scara: schermate e collegamento. Il telefono di chi crea la partita fa da server. */
(function () {
  'use strict';
  const R = window.Regole;
  const $ = (id) => document.getElementById(id);
  const el = (tag, testo, classe) => { const e = document.createElement(tag); if (testo !== undefined) e.textContent = testo; if (classe) e.className = classe; return e; };
  const parametri = new URLSearchParams(location.search);
  /* ?u=2 tiene una memoria separata: serve a provare due giocatori sullo stesso dispositivo. */
  const spazio = parametri.get('u') ? '-' + parametri.get('u') : '';
  const leggi = (k) => { try { return JSON.parse(localStorage.getItem(k + spazio)); } catch (e) { return null; } };
  const scrivi = (k, v) => { try { localStorage.setItem(k + spazio, JSON.stringify(v)); } catch (e) { /* memoria piena o vietata */ } };
  const togli = (k) => { try { localStorage.removeItem(k + spazio); } catch (e) { /* niente */ } };
  const casuale = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

  const codiceInvito = (parametri.get('p') || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16);
  /* Server di collegamento locale, solo per le prove sul computer. */
  const prova = ['localhost', '127.0.0.1'].includes(location.hostname) && parametri.get('srv');
  const server = prova ? ['ws://localhost:' + Number(prova)] : null;

  let token = leggi('scara-token');
  if (!token) { token = casuale(16); scrivi('scara-token', token); }

  let ruolo = null, codice = '', rete = null;
  let V = null;                 /* vista corrente */
  let scadenzaLocale = null;

  /* ---------- avvisi e finestre ---------- */
  let timerAvviso;
  function avvisa(testo) {
    $('avviso').textContent = testo; $('avviso').hidden = false;
    clearTimeout(timerAvviso); timerAvviso = setTimeout(() => { $('avviso').hidden = true; }, 3500);
  }
  function finestra(chiave, costruisci) {
    const f = $('finestra');
    if (!chiave) { $('velo').hidden = true; f.dataset.chiave = ''; return; }
    if (f.dataset.chiave === chiave && !$('velo').hidden) return;
    f.dataset.chiave = chiave; f.textContent = ''; costruisci(f); $('velo').hidden = false;
  }
  const bottone = (testo, azione, classe) => { const b = el('button', testo, classe); b.type = 'button'; b.onclick = azione; return b; };
  function chiedi(domanda, si) {
    finestra('chiedi' + domanda, (f) => f.append(el('p', domanda),
      bottone('Sì', () => { finestra(null); si(); }, 'primario'), bottone('No', () => { finestra(null); disegna(); })));
  }
  function schermo(nome) { for (const s of ['inizio', 'attesa', 'gioco']) $('s-' + s).hidden = s !== nome; }

  let blocco = null;
  async function tieniAcceso() {
    try { if (navigator.wakeLock && !document.hidden && (!blocco || blocco.released)) blocco = await navigator.wakeLock.request('screen'); }
    catch (e) { /* non disponibile */ }
  }

  /* ================= HOST ================= */
  let partita = null, dizionario = null, attesaDiz = null;
  const collegati = new Map();   /* id giocatore -> connessione */

  function caricaDizionario() {
    if (!attesaDiz) {
      attesaDiz = (async () => {
        const r = await fetch('parole.txt.gz');
        if (!r.ok) throw new Error('dizionario');
        let testo;
        const dati = new Uint8Array(await r.arrayBuffer());
        if (dati[0] === 0x1f && dati[1] === 0x8b) {
          testo = await new Response(new Blob([dati]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
        } else testo = new TextDecoder().decode(dati);
        dizionario = new Set(testo.split('\n'));
      })();
      attesaDiz.catch(() => { attesaDiz = null; });
    }
    return attesaDiz;
  }

  const salva = () => scrivi('scara-host', { codice, partita, quando: Date.now() });

  function diffondi() {
    salva();
    const ora = Date.now();
    for (const [id, c] of collegati) c.send({ t: 'stato', vista: R.vista(partita, id, ora) });
    ricevi(R.vista(partita, token, ora));
  }

  function apriCanaleHost() {
    $('stato-attesa').textContent = 'Collegamento in corso…';
    rete = window.Rete.apri(codice, 'host', arrivoHost, (n) => {
      $('stato-attesa').textContent = n ? 'Partita pronta: gli altri possono entrare.' : 'Rete non raggiungibile, riprovo…';
    }, server);
  }
  const canaleOspite = (id) => ({ visto: Date.now(), open: true, send: (o) => rete.manda('g/' + id, o, o.t === 'ping') });

  function arrivoHost(m) {
    if (!m || typeof m.da !== 'string') return;
    const id = m.da.slice(0, 32);
    if (!id) return;
    if (id === token) { rete.manda('g/' + id, { t: 'pieno', motivo: 'Questo telefono ha già creato la partita.' }); return; }
    const c = collegati.get(id);
    if (m.t === 'entra') { accogli(c || canaleOspite(id), id, m); return; }
    if (m.t === 'esco') { if (c) segnaOffline(id); return; }
    /* Un giocatore che qui non risulta collegato deve ripresentarsi. */
    if (!c) { rete.manda('g/' + id, { t: 'chi' }); return; }
    c.visto = Date.now();
    if (m.t === 'mossa') comando(id, m, c);
  }

  function accogli(c, id, m) {
    const nome = String(m.nome || '').trim().slice(0, 14) || 'Ospite';
    let g = partita.giocatori.find((x) => x.id === id);
    if (!g && partita.fase !== 'attesa') {
      /* Telefono cambiato: riprende il posto chi ha lo stesso nome ed è scollegato. */
      g = partita.giocatori.find((x) => x.id !== token && !x.online && x.nome.toLowerCase() === nome.toLowerCase());
      if (g) g.id = id;
    }
    if (!g) {
      if (partita.fase !== 'attesa' || partita.giocatori.length >= 4) {
        c.send({ t: 'pieno', motivo: partita.fase !== 'attesa' ? 'La partita è già iniziata. Se eri dentro, usa lo stesso nome.' : 'La partita è al completo (4 giocatori).' });
        return;
      }
      let n = nome, k = 2;
      while (partita.giocatori.some((x) => x.nome.toLowerCase() === n.toLowerCase())) n = nome + ' ' + k++;
      g = { id, nome: n };
      partita.giocatori.push(g);
    }
    g.online = true;
    c.visto = Date.now();
    collegati.set(id, c);
    partita.n++;
    diffondi();
  }

  function segnaOffline(id) {
    collegati.delete(id);
    const g = partita.giocatori.find((x) => x.id === id);
    if (!g) return;
    if (partita.fase === 'attesa') partita.giocatori.splice(partita.giocatori.indexOf(g), 1);
    else g.online = false;
    partita.n++;
    diffondi();
  }

  function comando(id, m, c) {
    const ora = Date.now();
    let r = { errore: 'Mossa non valida.' };
    R.scadenzaTempo(partita, ora);
    if (m.a === 'gioca') r = dizionario ? R.gioca(partita, id, m.tessere, dizionario, ora, !!m.proponi) : { errore: 'Dizionario in caricamento, riprova.' };
    else if (m.a === 'passa') r = R.passa(partita, id, ora);
    else if (m.a === 'cambia') r = R.cambia(partita, id, ora);
    else if (m.a === 'jolly') r = R.riprendiJolly(partita, id, m.i);
    else if (m.a === 'voto') r = R.vota(partita, id, !!m.si, ora);
    if (r.errore) {
      const risposta = { t: 'errore', testo: r.errore, male: r.male || null };
      if (c) c.send(risposta); else errore(risposta);
    }
    diffondi();
  }

  function diventaHost(salvata) {
    ruolo = 'host';
    if (salvata) { codice = salvata.codice; partita = salvata.partita; for (const g of partita.giocatori) g.online = g.id === token;
      /* In attesa stesso codice, quindi stesso link: gli ospiti rientrano da soli. */
      if (partita.fase === 'attesa') partita.giocatori = partita.giocatori.filter((g) => g.id === token);
    }
    else {
      codice = casuale(12);
      partita = R.nuovaPartita();
      partita.giocatori.push({ id: token, nome: $('nome').value.trim().slice(0, 14) || 'Host', online: true });
    }
    disegnaInvito();
    apriCanaleHost();
    caricaDizionario().then(disegna).catch(() => avvisa('Dizionario non caricato: ricarica la pagina.'));
    tieniAcceso();
    diffondi();
    let ultimoGiro = Date.now(), ultimoPing = 0;
    setInterval(() => {
      const ora = Date.now();
      /* Se il telefono era in pausa, non si dà per perso chi non ha potuto farsi sentire. */
      if (ora - ultimoGiro > 5000) for (const c of collegati.values()) c.visto = ora;
      ultimoGiro = ora;
      if (R.scadenzaTempo(partita, ora)) diffondi();
      for (const [id, c] of collegati) if (ora - c.visto > 25000) segnaOffline(id);
      if (ora - ultimoPing > 4000) { ultimoPing = ora; for (const c of collegati.values()) c.send({ t: 'ping', n: partita.n }); }
    }, 1000);
  }

  function linkInvito() {
    return location.origin + location.pathname + '?p=' + codice + (prova ? '&srv=' + prova : '');
  }
  function disegnaInvito() {
    const q = qrcode(0, 'M');
    q.addData(linkInvito()); q.make();
    $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    $('qr').dataset.link = linkInvito();
  }

  /* ================= OSPITE ================= */
  let conn = null, ultimoSegnale = 0, mioNome = '', fermato = false;

  const entra = () => { if (conn) conn.send({ t: 'entra', nome: mioNome }); };

  function diventaOspite(nome) {
    ruolo = 'ospite'; mioNome = nome; codice = codiceInvito;
    scrivi('scara-ultima', codice);
    $('stato-inizio').textContent = 'Collegamento in corso…';
    apriCanaleOspite();
    tieniAcceso();
    setInterval(() => {
      if (fermato || !conn) return;
      if (V) conn.send({ t: 'ping' });
      if (Date.now() - ultimoSegnale > (V ? 14000 : 5000)) {
        const testo = !conn.open ? 'Rete non raggiungibile, riprovo…' : 'La partita non risponde: chi l’ha creata deve tenere aperto Scara. Riprovo…';
        $('stato-inizio').textContent = testo; if (V) avvisa(testo);
        entra();
      }
    }, 4000);
  }

  function apriCanaleOspite() {
    ultimoSegnale = Date.now(); fermato = false;
    if (rete) rete.chiudi();
    const mio = rete = window.Rete.apri(codice, 'g/' + token, arrivoOspite, (n) => { if (n) entra(); }, server);
    conn = {
      get open() { return mio.collegata(); },
      send: (o) => mio.manda('host', Object.assign({ da: token }, o), o.t === 'ping')
    };
  }

  function arrivoOspite(m) {
    if (fermato || !m) return;
    ultimoSegnale = Date.now();
    if (m.t === 'stato') {
      if (V && m.vista.n < V.n) return;   /* arrivato in ritardo */
      $('stato-attesa').textContent = ''; $('stato-inizio').textContent = ''; ricevi(m.vista);
    } else if (m.t === 'ping') { if (!V || m.n > V.n) entra(); }
    else if (m.t === 'chi') entra();
    else if (m.t === 'errore') errore(m);
    else if (m.t === 'pieno') {
      fermato = true; rete.chiudi(); V = null; finestra(null); schermo('inizio');
      $('stato-inizio').textContent = m.motivo; $('b-entra').hidden = false;
    }
  }

  /* ================= COMUNE ================= */
  function invia(m) {
    m.t = 'mossa';
    if (ruolo === 'host') comando(token, m, null);
    else if (conn && conn.open) conn.send(m);
    else avvisa('Non sei collegato, riprova tra un attimo.');
  }

  function errore(m) {
    if (m.male && bozza.length) {
      const tessere = bozza.map((b) => ({ i: b.i, l: b.l, j: b.j }));
      finestra('male', (f) => f.append(el('p', 'Il dizionario non conosce: ' + m.male.join(', ')),
        bottone('Cambio parola', () => finestra(null), 'primario'),
        bottone('Chiedi al tavolo di accettarla', () => { finestra(null); invia({ a: 'gioca', tessere, proponi: true }); })));
    } else avvisa(m.testo);
  }

  /* ---------- stato del leggio e della bozza (solo su questo telefono) ---------- */
  let bozza = [];      /* {i,l,j,k} k = posizione sul leggio */
  let leggio = [];     /* ordine scelto da me */
  let scelta = null;   /* indice sul leggio */
  let eraMio = false;

  function allineaLeggio(nuovo) {
    const resto = nuovo.slice(), tenute = [];
    for (const l of leggio) { const k = resto.indexOf(l); if (k >= 0) { tenute.push(l); resto.splice(k, 1); } }
    const prossimo = tenute.concat(resto);
    if (prossimo.join('') !== leggio.join('')) { bozza = []; scelta = null; }
    leggio = prossimo;
  }

  const mioTurno = () => V && V.fase === 'gioco' && V.turno === V.io;

  function ricevi(vista) {
    V = vista;
    scadenzaLocale = V.manca === null ? null : Date.now() + V.manca;
    allineaLeggio(V.leggio);
    if (!mioTurno()) scelta = null;
    bozza = bozza.filter((b) => !V.tabellone[b.i]);
    if (mioTurno() && !eraMio && navigator.vibrate) navigator.vibrate(200);
    eraMio = mioTurno();
    disegna();
  }

  function disegna() {
    if (!V) return;
    if (V.fase === 'attesa') return disegnaAttesa();
    schermo('gioco');
    const punteggi = $('punteggi'); punteggi.textContent = '';
    V.giocatori.forEach((g, i) => {
      const d = el('div', undefined, (i === V.turno && V.fase !== 'fine' ? 'att ' : '') + (g.online ? '' : 'off'));
      d.append(el('span', g.nome + (i === V.io ? ' (tu)' : '')), el('b', String(g.punti)));
      punteggi.append(d);
    });
    const chi = V.giocatori[V.turno];
    $('turno').textContent = V.fase === 'fine' ? 'Partita finita' : V.fase === 'pausa' ? 'In pausa' : mioTurno() ? 'Tocca a te' : 'Tocca a ' + chi.nome + (chi.online ? '' : ' (scollegato)');
    disegnaTabellone();
    disegnaLeggio();
    $('sacco').textContent = 'Nel sacchetto: ' + V.sacchetto + ' tessere';
    const reg = $('registro'); reg.textContent = '';
    V.registro.slice(0, 5).forEach((t) => reg.append(el('li', t)));
    disegnaFinestre();
  }

  function disegnaAttesa() {
    schermo('attesa');
    const host = ruolo === 'host';
    $('invito').hidden = !host; $('opzioni').hidden = !host;
    const ul = $('lista'); ul.textContent = '';
    V.giocatori.forEach((g, i) => ul.append(el('li', g.nome + (i === V.io ? ' (tu)' : ''))));
    $('b-avvia').hidden = !host;
    if (host) {
      $('b-avvia').disabled = V.giocatori.length < 2 || !dizionario;
      $('b-avvia').textContent = !dizionario ? 'Carico il dizionario…' : V.giocatori.length < 2 ? 'Aspetto almeno un altro giocatore' : 'Inizia la partita';
    } else $('stato-attesa').textContent = 'Sei dentro. La partita la avvia ' + V.giocatori[0].nome + '.';
  }

  const NOMI_PREMI = { '2L': '2L', '3L': '3L', '2P': '2P', '3P': '3P' };
  let grande = false;
  const celle = [];
  function costruisciTabellone() {
    for (let i = 0; i < R.N * R.N; i++) {
      const c = el('div'); c.dataset.i = i; c.setAttribute('role', 'button'); celle.push(c); $('tabellone').append(c);
    }
    $('tabellone').onclick = (e) => { const c = e.target.closest('.cella'); if (c) toccaCella(Number(c.dataset.i), e); };
  }

  function disegnaTabellone() {
    const proposte = V.proposta ? V.proposta.tessere : [];
    for (let i = 0; i < celle.length; i++) {
      const c = celle[i];
      const b = bozza.find((x) => x.i === i) || proposte.find((x) => x.i === i);
      const t = V.tabellone[i] || b;
      const pr = R.premio(i);
      c.textContent = '';
      let classe = 'cella';
      if (t) {
        classe += ' piena' + (t.j ? ' jolly' : '') + (!V.tabellone[i] ? ' bozza' : V.ultime.includes(i) ? ' ultima' : '');
        c.textContent = t.l;
        c.append(el('sub', t.j ? '★' : String(R.VALORI[t.l])));
      } else if (i === R.CENTRO) { classe += ' centro'; c.textContent = '★'; }
      else if (pr) { classe += ' p' + pr; c.textContent = NOMI_PREMI[pr]; }
      c.className = classe;
      c.setAttribute('aria-label', 'riga ' + (Math.floor(i / R.N) + 1) + ' colonna ' + (i % R.N + 1) + (t ? ' lettera ' + t.l : pr ? ' ' + pr : ''));
    }
  }

  function zoomSu(i, attivo) {
    grande = attivo;
    $('tabellone').classList.toggle('grande', grande);
    const f = $('cornice');
    if (grande && i !== null) {
      const x = (i % R.N + 0.5) / R.N, y = (Math.floor(i / R.N) + 0.5) / R.N;
      f.scrollLeft = x * f.scrollWidth - f.clientWidth / 2;
      f.scrollTop = y * f.scrollHeight - f.clientHeight / 2;
    }
  }

  function toccaCella(i) {
    if (!V) return;
    /* Sul telefono il primo tocco ingrandisce la zona, il secondo posa la lettera. */
    if (!grande && $('cornice').clientWidth < 500) { zoomSu(i, true); return; }
    if (!mioTurno()) return;
    const k = bozza.findIndex((b) => b.i === i);
    if (k >= 0) { bozza.splice(k, 1); disegna(); return; }
    const sul = V.tabellone[i];
    if (sul) {
      if (sul.j && scelta !== null && leggio[scelta] === sul.l) { scelta = null; bozza = []; invia({ a: 'jolly', i }); }
      else if (sul.j) avvisa('Per riprendere il jolly scegli prima una ' + sul.l + ' dal leggio.');
      return;
    }
    if (scelta === null) { avvisa('Scegli prima una lettera dal leggio.'); return; }
    const pos = scelta, l = leggio[pos];
    const posa = (lettera, jolly) => { bozza.push({ i, l: lettera, j: jolly, k: pos }); scelta = null; finestra(null); disegna(); };
    if (l !== '?') { posa(l, false); return; }
    finestra('alfabeto' + i, (f) => {
      const g = el('div'); g.id = 'alfabeto';
      for (const x of (V.opz.set === 'esteso' ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' : 'ABCDEFGHILMNOPQRSTUVZ')) g.append(bottone(x, () => posa(x, true)));
      f.append(el('p', 'Il jolly quale lettera diventa?'), g, bottone('Annulla', () => finestra(null)));
    });
  }

  function disegnaLeggio() {
    const div = $('leggio'); div.textContent = '';
    leggio.forEach((l, k) => {
      const usata = bozza.some((b) => b.k === k);
      const t = bottone(l === '?' ? '★' : l, () => { scelta = scelta === k ? null : k; disegnaLeggio(); },
        'tessera' + (usata ? ' usata' : '') + (scelta === k ? ' scelta' : ''));
      t.setAttribute('aria-label', l === '?' ? 'jolly' : l);
      if (l !== '?') t.append(el('sub', String(R.VALORI[l])));
      div.append(t);
    });
    let testo = '';
    if (bozza.length) {
      const a = R.analizza(V.tabellone, bozza, V.opz);
      testo = a.errore ? a.errore : a.parole.map((w) => w.testo).join(', ') + ' = ' + a.punti + ' punti';
    } else if (mioTurno()) testo = 'Tocca una lettera, poi la casella.';
    $('anteprima').textContent = testo;
    const mio = mioTurno();
    $('b-conferma').disabled = !mio || !bozza.length;
    $('b-annulla').disabled = !bozza.length;
    $('b-passa').disabled = !mio;
    $('b-cambia').hidden = !(mio && R.puoCambiare(V.leggio));
  }

  function disegnaFinestre() {
    const aperta = $('finestra').dataset.chiave || '';
    if (V.fase === 'voto') {
      const p = V.proposta, chi = V.giocatori[p.di].nome;
      finestra('voto' + p.di + p.male.join() + p.votato, (f) => {
        f.append(el('p', (p.di === V.io ? 'Hai chiesto' : chi + ' chiede') + ' di accettare: ' + p.male.join(', ')),
          el('p', 'Parole: ' + p.parole.join(', ') + ' (' + p.punti + ' punti)'));
        if (p.di !== V.io && !p.votato) f.append(bottone('Accetto', () => invia({ a: 'voto', si: true }), 'primario'), bottone('Rifiuto', () => invia({ a: 'voto', si: false })));
        else f.append(el('p', 'Aspetto il voto…'));
      });
    } else if (V.fase === 'pausa') {
      finestra('pausa', (f) => {
        f.append(el('h2', 'Partita in pausa'));
        if (ruolo === 'host') f.append(el('p', 'Puoi anche chiudere la pagina e riprendere entro 24 ore.'),
          bottone('Riprendi', () => { finestra(null); R.riprendi(partita, Date.now()); diffondi(); }, 'primario'),
          bottone('Termina e mostra la classifica', termina));
        else f.append(el('p', 'Aspetto che chi ha creato la partita la riprenda.'), bottone('Esci', interrompi));
      });
    } else if (V.fase === 'fine') {
      if (aperta === 'chiusa') return;
      finestra('fine' + V.n, (f) => {
        const ol = el('ol');
        V.giocatori.slice().sort((a, b) => b.punti - a.punti).forEach((g) => ol.append(el('li', g.nome + ': ' + g.punti)));
        f.append(el('h2', 'Classifica'), ol, el('p', V.esito || ''));
        if (ruolo === 'host') f.append(bottone('Rivincita', () => { finestra(null); R.avvia(partita, Date.now()); bozza = []; leggio = []; diffondi(); }, 'primario'));
        f.append(bottone('Guarda il tabellone', () => { $('velo').hidden = true; $('finestra').dataset.chiave = 'chiusa'; }));
      });
    } else if (aperta.startsWith('voto') || aperta.startsWith('fine') || aperta === 'pausa' || aperta === 'chiusa' || (!mioTurno() && (aperta === 'male' || aperta.startsWith('alfabeto')))) finestra(null);
  }

  setInterval(() => {
    const e = $('tempo');
    if (!V || scadenzaLocale === null || V.fase !== 'gioco') { e.textContent = ''; return; }
    const s = Math.max(0, Math.ceil((scadenzaLocale - Date.now()) / 1000));
    e.textContent = '⏳ ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    e.className = s <= 20 ? 'poco' : '';
  }, 300);

  /* ---------- comandi ---------- */
  costruisciTabellone();
  $('b-conferma').onclick = () => invia({ a: 'gioca', tessere: bozza.map((b) => ({ i: b.i, l: b.l, j: b.j })) });
  $('b-annulla').onclick = () => { bozza = []; scelta = null; disegna(); };
  $('b-mescola').onclick = () => {
    bozza = []; scelta = null;
    for (let i = leggio.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [leggio[i], leggio[j]] = [leggio[j], leggio[i]]; }
    disegna();
  };
  $('b-passa').onclick = () => chiedi('Passi il turno?', () => { bozza = []; invia({ a: 'passa' }); });
  $('b-cambia').onclick = () => chiedi('Cambi tutte le 8 lettere e perdi il turno?', () => { bozza = []; invia({ a: 'cambia' }); });
  $('b-zoom').onclick = () => zoomSu(bozza.length ? bozza[bozza.length - 1].i : R.CENTRO, !grande);
  function esci() {
    if (ruolo === 'host') {
      togli('scara-host');
      for (const c of collegati.values()) c.send({ t: 'pieno', motivo: 'La partita è stata chiusa.' });
    } else { togli('scara-ultima'); if (conn) conn.send({ t: 'esco' }); }
    fermato = true;
    const q = new URLSearchParams(location.search); q.delete('p');
    setTimeout(() => { location.href = location.pathname + (q.toString() ? '?' + q : ''); }, 500);
  }
  function termina() { finestra(null); R.chiudi(partita, null); diffondi(); }
  function interrompi() {
    if (ruolo !== 'host') return chiedi('Uscire dalla partita? Puoi rientrare con lo stesso link.', esci);
    if (V.fase === 'attesa') return chiedi('Annullare la partita?', esci);
    if (V.fase === 'fine') return chiedi('Chiudere la partita e uscire?', esci);
    finestra('interrompi', (f) => f.append(el('p', 'Interrompere la partita?'),
      bottone('Metti in pausa', () => { finestra(null); R.pausa(partita, Date.now()); diffondi(); }, 'primario'),
      bottone('Termina e mostra la classifica', termina),
      bottone('Annulla', () => { finestra(null); disegna(); })));
  }
  $('b-interrompi').onclick = interrompi;
  $('b-interrompi-attesa').onclick = interrompi;
  $('b-avvia').onclick = () => {
    Object.assign(partita.opz, { tempo: $('o-tempo').checked, bonusSempre: $('o-bonus').checked, sigle: $('o-sigle').checked, set: $('o-estere').checked ? 'esteso' : 'classico' });
    const r = R.avvia(partita, Date.now());
    if (r.errore) avvisa(r.errore); else diffondi();
  };
  $('b-link').onclick = async () => {
    const link = linkInvito();
    try {
      if (navigator.share) await navigator.share({ title: 'Scara', text: 'Entra nella partita di Scara', url: link });
      else { await navigator.clipboard.writeText(link); avvisa('Link copiato.'); }
    } catch (e) { if (e.name !== 'AbortError') avvisa(link); }
  };

  const nomeScelto = () => {
    const n = $('nome').value.trim();
    if (!n) { avvisa('Scrivi il tuo nome.'); $('nome').focus(); return ''; }
    scrivi('scara-nome', n); return n;
  };
  $('nome').value = leggi('scara-nome') || '';
  let nascostoDa = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { nascostoDa = Date.now(); return; }
    if (!ruolo || fermato) return;
    tieniAcceso();
    if (rete && nascostoDa && Date.now() - nascostoDa > 3000) rete.riconnetti();
    if (ruolo === 'host') diffondi(); else entra();
  });

  if (codiceInvito) {
    $('b-entra').hidden = false;
    /* Anche chi arriva da un invito può aprire una partita sua. */
    $('b-crea').textContent = 'Crea una nuova partita'; $('b-crea').className = 'discreto';
    $('b-crea').onclick = () => {
      if (!nomeScelto()) return;
      if (ruolo === 'ospite') { fermato = true; conn = null; rete.chiudi(); }
      history.replaceState(null, '', location.pathname + (prova ? '?srv=' + prova : ''));
      $('b-entra').hidden = true; $('stato-inizio').textContent = '';
      diventaHost(null);
    };
    $('intro').textContent = 'Ti hanno invitato a una partita.';
    $('b-entra').onclick = () => {
      const n = nomeScelto(); if (!n) return;
      $('b-entra').hidden = true;
      if (ruolo === 'ospite') { mioNome = n; apriCanaleOspite(); } else diventaOspite(n);
    };
    /* Pagina ricaricata durante la partita: rientra da solo. */
    if (leggi('scara-ultima') === codiceInvito && $('nome').value) $('b-entra').click();
  } else {
    const salvata = leggi('scara-host');
    if (salvata && salvata.partita && Date.now() - salvata.quando < 24 * 3600e3) {
      $('b-riprendi').hidden = false;
      $('b-riprendi').onclick = () => diventaHost(salvata);
    }
    $('b-crea').onclick = () => { if (nomeScelto()) diventaHost(null); };
  }
})();
