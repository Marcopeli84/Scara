/* Scara: regole del gioco. Funziona nel browser e in Node (per i test). */
(function (root) {
  'use strict';

  const N = 17, CENTRO = 8 * N + 8, LEGGIO = 8, TEMPO = 120000;
  const VALORI = { A: 1, C: 1, E: 1, I: 1, O: 1, R: 1, S: 1, T: 1, L: 2, M: 2, N: 2, P: 3,
    B: 4, D: 4, F: 4, G: 4, U: 4, V: 4, H: 8, Z: 8, Q: 10, J: 4, K: 8, Y: 8, W: 10, X: 10 };
  const CLASSICO = { A: 12, E: 12, I: 12, O: 12, C: 7, R: 7, S: 7, T: 7, L: 6, M: 6, N: 6,
    P: 4, B: 4, D: 4, F: 4, G: 4, U: 4, V: 4, H: 2, Q: 2, Z: 2, '?': 2 };
  const ESTERE = { J: 1, K: 1, W: 1, X: 1, Y: 1 };
  const SIGLE = new Set(('ag al an ao ap aq ar at av ba bg bi bl bn bo br bs bt bz ca cb ce ch cl cn co cr cs ct cz ' +
    'en fc fe fg fi fm fr ge go gr im is kr lc le li lo lt lu mb mc me mi mn mo ms mt na nn no nu or pa pc pd pe pg ' +
    'pi pn po pr pt pu pv pz ra rc re rg ri rm rn ro sa si so sp sr ss su sv ta te tn to tp tr ts tv ud va vb vc ve vi vr vt vv').split(' '));

  /* Caselle premio. Il tabellone è simmetrico: basta la distanza dal centro. */
  const PREMI = { '8,0': '3P', '8,4': '2L', '8,8': '3P', '7,2': '3L', '7,7': '2P', '6,1': '2L', '6,6': '2P',
    '5,0': '2L', '5,5': '2P', '4,4': '2P', '3,3': '2P', '2,2': '3L', '1,1': '2L' };
  function premio(i) {
    const a = Math.abs(Math.floor(i / N) - 8), b = Math.abs(i % N - 8);
    return PREMI[Math.max(a, b) + ',' + Math.min(a, b)] || null;
  }

  const caso = (n) => {
    if (root.crypto && root.crypto.getRandomValues) {
      const x = new Uint32Array(1); root.crypto.getRandomValues(x); return x[0] % n;
    }
    return Math.floor(Math.random() * n);
  };
  function mescola(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = caso(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function sacchetto(set) {
    const conta = Object.assign({}, CLASSICO, set === 'esteso' ? ESTERE : {});
    const s = [];
    for (const l in conta) for (let k = 0; k < conta[l]; k++) s.push(l);
    return mescola(s);
  }

  function nuovaPartita(opz) {
    return {
      opz: Object.assign({ set: 'classico', tempo: true, bonusSempre: true, sigle: true }, opz),
      fase: 'attesa', giocatori: [], tabellone: new Array(N * N).fill(null), sacchetto: [],
      turno: 0, scadenza: null, residuo: 0, passi: 0, ultime: [], proposta: null, registro: [], esito: null, n: 0
    };
  }

  function annota(p, testo) { p.registro.unshift(testo); if (p.registro.length > 30) p.registro.pop(); }

  function avvia(p, adesso) {
    if (p.giocatori.length < 2) return { errore: 'Servono almeno 2 giocatori.' };
    p.tabellone = new Array(N * N).fill(null);
    p.sacchetto = sacchetto(p.opz.set);
    /* Ognuno pesca una lettera: inizia chi è più vicino alla A. */
    let inGara = p.giocatori.map((_, i) => i), primo = null, pescate = [];
    while (primo === null) {
      const est = inGara.map((i) => {
        let l; do { l = p.sacchetto[caso(p.sacchetto.length)]; } while (l === '?');
        return { i, l };
      });
      if (!pescate.length) pescate = est.map((e) => p.giocatori[e.i].nome + ' ' + e.l);
      const min = est.map((e) => e.l).sort()[0];
      const vinc = est.filter((e) => e.l === min);
      if (vinc.length === 1) primo = vinc[0].i; else inGara = vinc.map((e) => e.i);
    }
    p.giocatori = p.giocatori.slice(primo).concat(p.giocatori.slice(0, primo));
    for (const g of p.giocatori) { g.leggio = p.sacchetto.splice(0, LEGGIO); g.punti = 0; }
    Object.assign(p, { fase: 'gioco', turno: 0, residuo: 0, passi: 0, ultime: [], proposta: null, registro: [], esito: null });
    annota(p, 'Sorteggio: ' + pescate.join(', ') + '. Inizia ' + p.giocatori[0].nome + '.');
    avviaTempo(p, adesso);
    p.n++;
    return { ok: true };
  }

  function avviaTempo(p, adesso, ms) {
    p.scadenza = p.opz.tempo ? adesso + (ms !== undefined ? ms : TEMPO + p.residuo) : null;
  }

  function passaTurno(p, adesso) {
    p.residuo = p.scadenza ? Math.max(0, Math.min(TEMPO, p.scadenza - adesso)) : 0;
    p.turno = (p.turno + 1) % p.giocatori.length;
    p.proposta = null;
    p.fase = 'gioco';
    avviaTempo(p, adesso);
    p.n++;
  }

  /* Controlla la disposizione e calcola parole e punti. Non guarda il dizionario. */
  function analizza(tabellone, tessere, opz) {
    if (!Array.isArray(tessere) || !tessere.length) return { errore: 'Posa almeno una lettera.' };
    const nuove = new Map();
    for (const t of tessere) {
      if (!t || !Number.isInteger(t.i) || t.i < 0 || t.i >= N * N || !VALORI[t.l]) return { errore: 'Mossa non valida.' };
      if (tabellone[t.i] || nuove.has(t.i)) return { errore: 'Casella già occupata.' };
      nuove.set(t.i, { l: t.l, j: !!t.j });
    }
    const vuoto = tabellone.every((c) => !c);
    const cella = (r, c) => (r < 0 || c < 0 || r >= N || c >= N) ? null : (nuove.get(r * N + c) || tabellone[r * N + c]);
    const righe = new Set(tessere.map((t) => Math.floor(t.i / N))), colonne = new Set(tessere.map((t) => t.i % N));
    if (righe.size > 1 && colonne.size > 1) return { errore: 'Le lettere devono stare sulla stessa riga o colonna.' };

    const parola = (i, dr, dc) => {
      let r = Math.floor(i / N), c = i % N;
      while (cella(r - dr, c - dc)) { r -= dr; c -= dc; }
      const celle = [];
      while (cella(r, c)) { celle.push(r * N + c); r += dr; c += dc; }
      return celle;
    };

    let dr = righe.size > 1 ? 1 : 0, dc = 1 - dr;
    if (tessere.length === 1) {
      const o = parola(tessere[0].i, 0, 1), v = parola(tessere[0].i, 1, 0);
      if (v.length > o.length) { dr = 1; dc = 0; }
    }
    const principale = parola(tessere[0].i, dr, dc);
    for (const t of tessere) if (!principale.includes(t.i)) return { errore: 'Non lasciare spazi vuoti nella parola.' };

    const gruppi = [];
    if (principale.length > 1) gruppi.push(principale);
    for (const t of tessere) { const x = parola(t.i, dc, dr); if (x.length > 1) gruppi.push(x); }
    if (!gruppi.length) return { errore: 'La parola deve avere almeno 2 lettere.' };

    if (vuoto) {
      if (!nuove.has(CENTRO)) return { errore: 'La prima parola deve passare dal centro ★.' };
    } else if (!gruppi.some((g) => g.some((i) => tabellone[i]))) {
      return { errore: 'La parola deve incrociare quelle sul tabellone.' };
    }

    const sempre = !opz || opz.bonusSempre !== false;
    const parole = gruppi.map((celle) => {
      let somma = 0, molt = 1, testo = '';
      for (const i of celle) {
        const t = nuove.get(i) || tabellone[i];
        const pr = (sempre || nuove.has(i)) ? premio(i) : null;
        somma += VALORI[t.l] * (pr === '2L' ? 2 : pr === '3L' ? 3 : 1);
        molt *= pr === '2P' ? 2 : pr === '3P' ? 3 : 1;
        testo += t.l;
      }
      if (vuoto) molt *= 2;
      return { testo, punti: somma * molt, molt };
    });

    const senzaJolly = tessere.every((t) => !t.j), premi = [];
    const n = tessere.length;
    if (n >= 6) premi.push({ nome: n + ' lettere', punti: (n >= 8 ? 50 : n === 7 ? 30 : 10) + (senzaJolly ? 10 : 0) });
    if (parole.some((w) => w.testo === 'SCARABEO' || w.testo === 'SCARABEI'))
      premi.push({ nome: 'parola ' + parole.find((w) => /^SCARABE[OI]$/.test(w.testo)).testo, punti: 100 + (senzaJolly ? 10 : 0) });
    const punti = parole.reduce((s, w) => s + w.punti, 0) + premi.reduce((s, b) => s + b.punti, 0);
    return { ok: true, parole, premi, punti };
  }

  function nonValide(parole, dizionario, opz) {
    return parole.map((w) => w.testo).filter((t) => {
      const m = t.toLowerCase();
      if (dizionario.has(m)) return false;
      return !(opz.sigle && m.length === 2 && SIGLE.has(m));
    });
  }

  /* Le lettere richieste sono davvero sul leggio? */
  function dalLeggio(leggio, tessere) {
    const resto = leggio.slice();
    for (const t of tessere) {
      const k = resto.indexOf(t.j ? '?' : t.l);
      if (k < 0) return null;
      resto.splice(k, 1);
    }
    return resto;
  }

  const diTurno = (p, id) => p.fase === 'gioco' && p.giocatori[p.turno].id === id;

  function esegui(p, tessere, analisi, adesso) {
    const g = p.giocatori[p.turno];
    g.leggio = dalLeggio(g.leggio, tessere);
    for (const t of tessere) p.tabellone[t.i] = { l: t.l, j: !!t.j };
    p.ultime = tessere.map((t) => t.i);
    g.punti += analisi.punti;
    g.leggio.push(...p.sacchetto.splice(0, LEGGIO - g.leggio.length));
    p.passi = 0;
    annota(p, g.nome + ': ' + analisi.parole.map((w) => w.testo).join(', ') +
      (analisi.premi.length ? ' (premio ' + analisi.premi.map((b) => b.nome + ' +' + b.punti).join(', ') + ')' : '') +
      ' +' + analisi.punti);
    if (!g.leggio.length && !p.sacchetto.length) { chiudi(p, p.turno); return; }
    passaTurno(p, adesso);
  }

  /* proponi = chiedi al tavolo di accettare una parola che il dizionario non conosce */
  function gioca(p, id, tessere, dizionario, adesso, proponi) {
    if (!diTurno(p, id)) return { errore: 'Non è il tuo turno.' };
    const a = analizza(p.tabellone, tessere, p.opz);
    if (a.errore) return a;
    const pulite = tessere.map((t) => ({ i: t.i, l: t.l, j: !!t.j }));
    if (!dalLeggio(p.giocatori[p.turno].leggio, pulite)) return { errore: 'Quelle lettere non sono sul tuo leggio.' };
    const male = nonValide(a.parole, dizionario, p.opz);
    if (male.length) {
      if (!proponi) return { errore: 'Non in dizionario: ' + male.join(', '), male };
      p.proposta = { id, tessere: pulite, male, punti: a.punti, parole: a.parole.map((w) => w.testo), voti: {},
        restano: p.scadenza ? Math.max(1000, p.scadenza - adesso) : null };
      p.fase = 'voto'; p.scadenza = null; p.n++;
      return { ok: true };
    }
    esegui(p, pulite, a, adesso);
    return { ok: true };
  }

  function chiudiVoto(p, accettata, adesso) {
    const pr = p.proposta;
    p.fase = 'gioco'; p.proposta = null;
    avviaTempo(p, adesso, pr.restano === null ? undefined : pr.restano);
    if (accettata) {
      annota(p, 'Il tavolo accetta: ' + pr.male.join(', ') + '.');
      esegui(p, pr.tessere, analizza(p.tabellone, pr.tessere, p.opz), adesso);
    } else {
      annota(p, 'Il tavolo rifiuta: ' + pr.male.join(', ') + '.');
      p.n++;
    }
  }

  function vota(p, id, si, adesso) {
    const pr = p.proposta;
    if (p.fase !== 'voto' || !pr || pr.id === id || !p.giocatori.some((g) => g.id === id)) return { errore: 'Non puoi votare.' };
    pr.voti[id] = !!si;
    const altri = p.giocatori.length - 1;
    /* In 2 o 3 basta un sì di un avversario; in 4 ne servono 2 su 3. */
    const servono = altri === 3 ? 2 : 1;
    const s = Object.values(pr.voti).filter(Boolean).length, no = Object.values(pr.voti).length - s;
    if (s >= servono) chiudiVoto(p, true, adesso);
    else if (no > altri - servono) chiudiVoto(p, false, adesso);
    else p.n++;
    return { ok: true };
  }

  const VOCALI = 'AEIOU';
  function puoCambiare(leggio) {
    if (leggio.length !== LEGGIO || leggio.includes('?')) return false;
    const v = leggio.filter((l) => VOCALI.includes(l)).length;
    return v === 0 || v === LEGGIO;
  }

  function cambia(p, id, adesso) {
    if (!diTurno(p, id)) return { errore: 'Non è il tuo turno.' };
    const g = p.giocatori[p.turno];
    if (!puoCambiare(g.leggio)) return { errore: 'Puoi cambiare solo con 8 vocali o 8 consonanti, senza jolly.' };
    annota(p, g.nome + ' cambia le 8 lettere (' + g.leggio.join(' ') + ').');
    p.sacchetto.push(...g.leggio);
    mescola(p.sacchetto);
    g.leggio = p.sacchetto.splice(0, LEGGIO);
    p.passi = 0;
    p.ultime = [];
    passaTurno(p, adesso);
    return { ok: true };
  }

  function passa(p, id, adesso, scaduto) {
    if (!diTurno(p, id)) return { errore: 'Non è il tuo turno.' };
    annota(p, p.giocatori[p.turno].nome + (scaduto ? ': tempo scaduto.' : ' passa.'));
    p.passi++;
    p.ultime = [];
    /* Sacchetto vuoto e tre giri senza mosse: la partita è bloccata. */
    if (!p.sacchetto.length && p.passi >= p.giocatori.length * 3) { chiudi(p, null); return { ok: true }; }
    passaTurno(p, adesso);
    return { ok: true };
  }

  /* Riprende un jolly dal tabellone mettendo al suo posto la lettera che rappresenta. */
  function riprendiJolly(p, id, i) {
    if (!diTurno(p, id)) return { errore: 'Non è il tuo turno.' };
    const c = p.tabellone[i], g = p.giocatori[p.turno];
    if (!c || !c.j) return { errore: 'Lì non c’è un jolly.' };
    const k = g.leggio.indexOf(c.l);
    if (k < 0) return { errore: 'Ti serve una ' + c.l + ' sul leggio.' };
    g.leggio[k] = '?';
    c.j = false;
    annota(p, g.nome + ' riprende un jolly con la ' + c.l + '.');
    p.n++;
    return { ok: true };
  }

  const valoreLeggio = (l) => l.reduce((s, x) => s + (x === '?' ? 30 : VALORI[x]), 0);

  function chiudi(p, chiusore) {
    const righe = [];
    let bottino = 0;
    p.giocatori.forEach((g, i) => {
      if (i === chiusore) return;
      const v = valoreLeggio(g.leggio);
      g.punti -= v; bottino += v;
      righe.push(g.nome + ' −' + v);
    });
    if (chiusore !== null) {
      p.giocatori[chiusore].punti += bottino;
      righe.push(p.giocatori[chiusore].nome + ' chiude +' + bottino);
    }
    p.esito = righe.join(', ');
    annota(p, 'Fine partita. ' + p.esito);
    p.fase = 'fine'; p.scadenza = null; p.proposta = null; p.n++;
  }

  function pausa(p, adesso) {
    if (p.fase !== 'gioco') return { errore: 'Adesso non si può mettere in pausa.' };
    p.restano = p.scadenza ? Math.max(1000, p.scadenza - adesso) : null;
    p.scadenza = null; p.fase = 'pausa';
    annota(p, 'Partita in pausa.'); p.n++;
    return { ok: true };
  }

  function riprendi(p, adesso) {
    if (p.fase !== 'pausa') return { errore: 'La partita non è in pausa.' };
    p.fase = 'gioco';
    p.scadenza = p.restano ? adesso + p.restano : null;
    annota(p, 'La partita riprende.'); p.n++;
    return { ok: true };
  }

  function scadenzaTempo(p, adesso) {
    if (p.fase === 'gioco' && p.scadenza && adesso >= p.scadenza) {
      passa(p, p.giocatori[p.turno].id, adesso, true);
      return true;
    }
    return false;
  }

  /* Quello che può vedere un giocatore: il suo leggio, non quelli degli altri. */
  function vista(p, id, adesso) {
    const io = p.giocatori.find((g) => g.id === id);
    return {
      n: p.n, opz: p.opz, fase: p.fase, tabellone: p.tabellone, ultime: p.ultime, registro: p.registro.slice(0, 8),
      turno: p.turno, esito: p.esito, sacchetto: p.sacchetto.length,
      manca: p.scadenza ? Math.max(0, p.scadenza - adesso) : null,
      giocatori: p.giocatori.map((g) => ({ nome: g.nome, punti: g.punti || 0, lettere: (g.leggio || []).length, online: g.online !== false })),
      io: io ? p.giocatori.indexOf(io) : -1,
      leggio: io && io.leggio ? io.leggio.slice() : [],
      proposta: p.proposta && {
        parole: p.proposta.parole, male: p.proposta.male, punti: p.proposta.punti,
        di: p.giocatori.findIndex((g) => g.id === p.proposta.id), tessere: p.proposta.tessere,
        votato: id in p.proposta.voti
      }
    };
  }

  const R = { N, CENTRO, LEGGIO, TEMPO, VALORI, CLASSICO, SIGLE, premio, sacchetto, nuovaPartita, avvia, analizza,
    nonValide, gioca, vota, cambia, passa, puoCambiare, riprendiJolly, chiudi, scadenzaTempo, vista, avviaTempo, pausa, riprendi };
  if (typeof module !== 'undefined' && module.exports) module.exports = R;
  else root.Regole = R;
})(typeof globalThis !== 'undefined' ? globalThis : this);
