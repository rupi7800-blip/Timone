/* Timone · lettura del bilancio da PDF con testo
   Un PDF non è una tabella: il testo arriva a pezzi con le coordinate di ogni frammento.
   Qui i frammenti vengono ricomposti in righe, le colonne degli anni (intestazione "2024  2023" o
   "31/12/2024  31/12/2023") guidano l'assegnazione dei numeri, e la tabella ottenuta passa dal
   riconoscimento delle voci di importa.js, come un CSV: le righe non riconosciute NON vengono indovinate,
   restano da assegnare a mano nell'anteprima.
   Principio: meglio perdere una riga che importare un numero sbagliato. Nel dubbio la cella resta vuota e
   l'utente ne è avvisato (colonne ambigue, pagine senza intestazione degli anni, totali che non quadrano).
   Le scansioni (immagini) si leggono con un OCR (tesseract.js, caricato solo a richiesta): i numeri riconosciuti con poca
   sicurezza vengono scartati, e il risultato va sempre confrontato col PDF. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./importa.js'), require('./motore.js'));
  else root.PdfBilancio = factory(root.Importa, root.Motore);
})(typeof self !== 'undefined' ? self : this, function (Imp, M) {
  'use strict';

  var TOLL_RIGA = 3;            // punti di scarto in verticale per stare sulla stessa riga
  var MAX_PAGINE = 200;
  var MAX_PAGINE_OCR = 60;      // l'OCR è lento (alcuni secondi a pagina): oltre questo limite si legge solo l'inizio
  var CONF_MIN = 80;            // un numero letto dall'OCR con sicurezza inferiore si scarta: meglio una cella vuota di una cifra sbagliata
  var MAX_FRAMMENTI = 200000;   // oltre questo il PDF non è un bilancio: si rifiuta invece di bloccare la pagina
  var GAP_SEGNO = 6;            // punti: distanza massima tra una "(" staccata e il suo numero
  var GAP_MENO = 3.5;           // punti: distanza massima tra un "-" staccato e il suo numero (circa uno spazio)
  var RE_ANNO = /^(19|20)\d{2}$/;
  var RE_DATA = /^\d{1,2}[\/.\-]\d{1,2}[\/.\-]((19|20)\d{2})$/;
  // parole ammesse in una riga di intestazione degli anni: se ce ne sono altre, la riga è una riga dati o un titolo
  var PAROLE_INTESTAZIONE = ['esercizio', 'esercizi', 'chiuso', 'chiusi', 'al', 'anno', 'anni', 'data', 'euro', 'eur', 'in', 'di', 'importi', 'importo',
    'valori', 'valore', 'saldo', 'saldi', 'descrizione', 'voci', 'voce', 'nota', 'note', 'precedente', 'corrente', 'consuntivo', 'rif', 'e',
    'attivo', 'passivo', 'patrimonio', 'netto', 'stato', 'patrimoniale', 'conto', 'economico', 'rendiconto', 'finanziario'];

  function normEt(s) { return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }

  // frammenti di testo → righe di "parole" con ascissa di inizio e fine (ogni riga porta .p = pagina)
  function righeDa(elementi) {
    var el = elementi.filter(function (e) { return e && String(e.s).trim() !== '' && isFinite(e.x) && isFinite(e.y); })
      .sort(function (a, b) { return (a.p || 0) - (b.p || 0) || b.y - a.y || a.x - b.x; });
    var gruppi = [], g = null;
    el.forEach(function (e) {
      if (g && g.p === (e.p || 0) && Math.abs(g.y - e.y) <= TOLL_RIGA) g.el.push(e);
      else { g = { p: e.p || 0, y: e.y, el: [e] }; gruppi.push(g); }
    });
    return gruppi.map(function (gr) {
      var parole = [];
      gr.el.sort(function (a, b) { return a.x - b.x; }).forEach(function (e) {
        var s = String(e.s), w = isFinite(e.w) && e.w > 0 ? e.w : s.length * 5, re = /\S+/g, m;
        while ((m = re.exec(s))) parole.push({ t: m[0], x0: e.x + w * m.index / s.length, x1: e.x + w * (m.index + m[0].length) / s.length });
      });
      parole.p = gr.p; parole.y = gr.y;
      return parole;
    });
  }

  function annoDi(t) {
    if (RE_ANNO.test(t)) return Number(t);
    var m = RE_DATA.exec(t); return m ? Number(m[1]) : null;
  }
  function enumeratore(t) { return /^([A-Za-z0-9]{1,4}\.)*[A-Za-z0-9]{1,4}\)$/.test(t) || /^\d{1,2}\.$/.test(t); }
  /* Livello del numeratore iniziale di una riga: 0 lettera maiuscola "A)", 1 romano "I -", 2 numero "7)", 3 sottovoce "a)"; null se manca */
  function livelloNum(parole) {
    var t = parole.length ? parole[0].t : '';
    if (/^[A-Z]\)$/.test(t)) return 0;
    if (/^[IVX]{1,5}$/.test(t) && parole.length > 1) return 1;
    if (/^\d+(-[a-z]+)?\)$/.test(t)) return 2;
    if (/^[a-z]\)$/.test(t)) return 3;
    return null;
  }
  function eNumero(t) { return /\d/.test(t) && !enumeratore(t) && Imp.numero(t) !== null; }

  /* Ricompone i numeri spezzati dal PDF: "( 1.500 )" → "(1.500)", "- 1.500" → "-1.500", "1 840 000" → "1840000".
     Il segno meno tipografico (– — −) diventa "-". Un segno perso trasformerebbe un negativo in positivo senza alcun segnale. */
  function ricomponi(parole, colonne) {
    var out = [];
    parole.forEach(function (w) {
      var cur = { t: w.t.replace(/^[–—−]/, '-'), x0: w.x0, x1: w.x1 }, last = out[out.length - 1];
      if (last && cur.x0 - last.x1 < GAP_SEGNO) {
        if (last.t === '-' && /^\d/.test(cur.t) && cur.x0 - last.x1 <= GAP_MENO) {
          // un trattino che sta sotto una colonna è la cella vuota di quell'anno, non il meno del numero della colonna accanto
          var a = colonne && colonnaPiuVicina(last, colonne), b = a && colonnaPiuVicina({ x0: last.x0, x1: cur.x1 }, colonne);
          if (!(a && (!b || b.col !== a.col))) { last.t += cur.t; last.x1 = cur.x1; return; }
        } else if ((last.t === '(' || last.t === '€') && /^\d/.test(cur.t)) { last.t += cur.t; last.x1 = cur.x1; return; }
        if (cur.t === ')' && /^[(-]*[\d.,]*\d$/.test(last.t) && last.t.indexOf('(') >= 0) { last.t += ')'; last.x1 = cur.x1; return; }
        if (/^\d{3}$/.test(cur.t) && /^[(-]*\d{1,3}(\d{3})*$/.test(last.t)) { last.t += cur.t; last.x1 = cur.x1; return; }   // migliaia separate da spazio
      }
      out.push(cur);
    });
    out.p = parole.p;
    return out;
  }

  // toglie i numeratori degli schemi civilistici: "A)", "B.I.1)", "II -", "1)"
  function pulisciEtichetta(parole) {
    var p = parole.slice();
    for (;;) {
      if (p.length > 1 && (enumeratore(p[0].t) || /^[IVX]{1,5}$/.test(p[0].t))) { p.shift(); continue; }
      if (p.length > 1 && /^[-–—]$/.test(p[0].t)) { p.shift(); continue; }
      break;
    }
    return p.map(function (w) { return w.t; }).join(' ').replace(/\s+/g, ' ').trim();
  }

  /* Riga di intestazione degli anni? Restituisce null se non lo è, altrimenti {colonne}: colonne è null quando
     l'intestazione è ambigua (anni ripetuti, es. "Lordo 2024 · Fondo 2024 · Netto 2024"): in quel caso le colonne
     vecchie decadono invece di restare in uso. Una riga è un'intestazione solo se oltre agli anni contiene
     soltanto parole da intestazione: un titolo ("Bilancio al 31/12/2024") o una riga dati con importi che
     somigliano ad anni ("Altri oneri  2021  2019") non lo sono. */
  function intestazione(parole) {
    var colonne = [], altre = 0, parolaEstranea = false;
    parole.forEach(function (w) {
      var a = annoDi(w.t);
      if (a !== null) colonne.push({ anno: a, c: (w.x0 + w.x1) / 2, x1: w.x1 });
      else if (eNumero(w.t)) altre++;
      else normEt(w.t).split(' ').forEach(function (x) { if (x && PAROLE_INTESTAZIONE.indexOf(x) < 0) parolaEstranea = true; });
    });
    if (!colonne.length || altre || parolaEstranea) return null;
    var anni = colonne.map(function (c) { return c.anno; });
    if (Math.max.apply(null, anni) - Math.min.apply(null, anni) > 5) return null;
    var distinti = anni.filter(function (a, i) { return anni.indexOf(a) === i; });
    return { colonne: distinti.length === anni.length && distinti.length >= 2 ? colonne : null };   // un solo anno = titolo o prospetto non confrontabile: non vale
  }

  // colonna più vicina a una parola numerica: {col, d} oppure null se è troppo lontana da qualunque colonna
  // (gli importi sono allineati a destra sotto l'anno: conta soprattutto il bordo destro; i numeri di "Nota" restano fuori)
  function colonnaPiuVicina(w, colonne) {
    var cw = (w.x0 + w.x1) / 2, best = null, d = Infinity;
    colonne.forEach(function (col) {
      var dist = Math.min(Math.abs(cw - col.c), Math.abs(w.x1 - col.x1));
      if (dist < d) { d = dist; best = col; }
    });
    var passo = Infinity, xs = colonne.map(function (c) { return c.c; }).sort(function (a, b) { return a - b; });
    for (var i = 1; i < xs.length; i++) passo = Math.min(passo, xs[i] - xs[i - 1]);
    var soglia = isFinite(passo) ? Math.max(12, passo / 4) : 40;
    return d <= soglia ? { col: best, d: d } : null;
  }

  /* Riga che apre un prospetto: "STATO PATRIMONIALE", "ATTIVO 2025 2024", "PASSIVO", "CONTO ECONOMICO", "RENDICONTO FINANZIARIO", "NOTA INTEGRATIVA".
     Restituisce 'att', 'pas', 'ce' o 'altro'. Solo righe corte, senza importi: una frase che nomina il conto economico non è un titolo. */
  function marcatoreSezione(parole) {
    if (!parole.length || parole.length > 10) return null;
    var testo = [];
    for (var i = 0; i < parole.length; i++) {
      if (annoDi(parole[i].t) !== null) continue;
      if (eNumero(parole[i].t)) return null;
      testo.push(parole[i].t);
    }
    // un titolo comincia con la maiuscola e non finisce con la punteggiatura di una frase ("... nota integrativa.")
    if (!/^[A-ZÀ-Ý]/.test(testo[0] || '') || /[.,;:]$/.test(testo[testo.length - 1])) return null;
    var n = normEt(testo.join(' '));
    if (/^(stato patrimoniale|conto economico|attivo|passivo)\b/.test(n) && /riclassificat|sintetic|gestional|\bindici\b/.test(n)) return 'altro';   // prospetti riclassificati della relazione
    if (/^stato patrimoniale/.test(n)) return /\bpassivo\b/.test(n) ? 'pas' : 'att';
    if (/^conto economico/.test(n)) return 'ce';
    if (/^nota integrativa/.test(n)) return 'nota';
    if (/^(rendiconto finanziario|relazione|indice|sommario)/.test(n)) return 'altro';
    if (/^attivo\b/.test(n)) return 'att';
    if (/^passivo\b/.test(n)) return 'pas';
    return null;
  }

  var TOT_ATTIVO = ['totale attivo', 'totale attivita', 'totale stato patrimoniale attivo'];
  var TOT_EBIT = ['differenza tra valore e costi della produzione', 'differenza tra valore e costi della produzione a b', 'differenza tra valore della produzione e costi della produzione'];
  var TOT_PASSIVO = ['totale passivo', 'totale passivita', 'totale passivo e patrimonio netto', 'totale passivita e patrimonio netto',
    'totale patrimonio netto e passivo', 'totale stato patrimoniale passivo'];

  /* "Totale" da solo vale per il blocco sopra solo se coincide con una somma delle righe lette sotto quel titolo
     (per tutti gli anni insieme): nel passivo non ci sono altri controlli, e un totale del blocco padre non deve finire su una voce figlia.
     Il sottoinsieme serve per i blocchi con lordo, fondo e netto, dove il totale è la somma dei soli netti. */
  function sommaTorna(righeBlocco, totale) {
    var anni = Object.keys(totale), n = righeBlocco.length;
    if (!anni.length || !n || n > 16) return false;
    for (var mask = 1; mask < (1 << n); mask++) {
      var ok = true;
      for (var k = 0; k < anni.length && ok; k++) {
        var s = 0;
        for (var j = 0; j < n; j++) if (mask & (1 << j)) s += righeBlocco[j][anni[k]] || 0;
        ok = Math.abs(s - totale[anni[k]]) <= 1;
      }
      if (ok) return true;
    }
    return false;
  }

  /* Etichette che vanno a capo: nel PDF l'importo sta nella riga di mezzo, tra le due righe di testo
        Variazioni delle rimanenze di prodotti in corso di lavorazione,        (senza importi)
     2) 1.368.818   3.363.431                                                  (importi e numeratore, senza testo)
        semilavorati e prodotti finiti                                         (senza importi)
     La riga degli importi senza testo prende l'etichetta dalla riga sopra e, se comincia in minuscolo, dalla riga sotto. */
  function unisciSpezzate(righe) {
    var out = [], i, vicina = function (a, b) { return a && b && a.p === b.p && Math.abs(a.y - b.y) <= 9; };
    var haNum = function (r) { return r.some(function (w) { return eNumero(w.t); }); };
    for (i = 0; i < righe.length; i++) {
      var r = righe[i], iP = -1;
      for (var k = 0; k < r.length; k++) if (eNumero(r[k].t)) { iP = k; break; }
      if (iP >= 0 && !/[A-Za-zÀ-ÿ]{2}/.test(pulisciEtichetta(r.slice(0, iP)))) {
        var prec = out[out.length - 1], succ = righe[i + 1];
        if (prec && !haNum(prec) && vicina(prec, r)) {
          var parti = prec.slice(), usaSucc = succ && !haNum(succ) && vicina(r, succ) && /^[a-zà-ÿ]/.test(succ[0].t) && !enumeratore(succ[0].t);
          // la riga sopra è l'inizio dell'etichetta solo se la frase non è finita (virgola, preposizione) o se c'è anche la riga sotto che la completa:
          // altrimenti è il titolo di un blocco e gli importi non sono suoi
          var ultima = prec[prec.length - 1].t;
          if (!usaSucc && !/[,;]$/.test(ultima) && !/^(di|e|ed|in|per|del|della|dei|delle|degli|con|a|da|su|ai|alle|al)$/i.test(ultima)) { out.push(r); continue; }
          if (usaSucc) parti = parti.concat(succ);
          var m = r.slice(0, iP).concat(parti, r.slice(iP));
          m.p = r.p; m.y = r.y;
          out.pop(); out.push(m);
          if (usaSucc) i++;
          continue;
        }
      }
      out.push(r);
    }
    return out;
  }

  /* frammenti {s, x, y, w, p} → risultato dell'anteprima (stesso formato di Importa.interpreta, con tipo 'pdf') */
  function interpreta(elementi) {
    var righe = righeDa(elementi || []), colonne = null, pagCorrente = null, anniOrdine = [], dati = [], totali = {};
    var ambigue = [], scartate = {}, nonAllineate = [], fuoriSezione = 0, fuoriContesto = [], sezione = null, ultimoTitolo = '', livelloTitolo = null, chiusa = false, bloccoRighe = [], totaliRifiutati = 0, senzaEtichetta = 0, sezRighe = { att: 0, pas: 0, ce: 0 };
    // se il documento ha titoli di prospetto, si leggono solo i prospetti dello stato patrimoniale e del conto economico:
    // relazione sulla gestione, rendiconto e note contengono tabelle con gli stessi nomi di voce ma altri significati
    righe = unisciSpezzate(righe);
    var conSezioni = righe.some(function (g) { return !!marcatoreSezione(ricomponi(g, null)); });
    if (conSezioni) sezione = 'altro';
    righe.forEach(function (grezza) {
      var parole = ricomponi(grezza, colonne), pag = grezza.p;
      if (pagCorrente !== null && pag !== pagCorrente) { colonne = null; ultimoTitolo = ''; bloccoRighe = []; }      // colonne e titolo valgono solo nella pagina in cui sono stati letti
      pagCorrente = pag;
      var sez = marcatoreSezione(parole);
      if (sez === 'nota') { if (dati.length) chiusa = true; sez = 'altro'; }          // dopo la nota integrativa non ci sono più prospetti da leggere
      if (sez && chiusa) sez = 'altro';
      if (sez) { sezione = sez; ultimoTitolo = ''; }
      var h = intestazione(parole);
      if (h) {
        colonne = h.colonne;
        if (colonne) colonne.forEach(function (c) { if (anniOrdine.indexOf(c.anno) < 0) anniOrdine.push(c.anno); });
        return;
      }
      if (sez) return;
      var iPrimo = -1;
      for (var i = 0; i < parole.length; i++) if (eNumero(parole[i].t)) { iPrimo = i; break; }
      if (iPrimo < 0) {                                         // riga senza importi: titolo di un blocco ("I - Rimanenze") oppure riga a zero ("7) Debiti verso fornitori - -")
        if (colonne && parole.some(function (w, i) { return i > 0 && /^[-–—]+$/.test(w.t) && colonnaPiuVicina(w, colonne); })) { ultimoTitolo = ''; bloccoRighe = []; return; }   // trattini sotto le colonne = celle vuote: non è un titolo
        var tit = pulisciEtichetta(parole);
        if (tit && /[A-Za-zÀ-ÿ]{2}/.test(tit) && parole.length <= 10) { ultimoTitolo = tit; bloccoRighe = []; livelloTitolo = livelloNum(parole); }
        return;
      }
      if (iPrimo < 1) return;                                   // senza etichetta
      var etichetta = pulisciEtichetta(parole.slice(0, iPrimo));
      if (!etichetta || !/[A-Za-zÀ-ÿ]{2}/.test(etichetta)) { if (colonne && (!etichetta || enumeratore(etichetta) || /^[IVX]{1,5}$/.test(etichetta))) senzaEtichetta++; return; }   // solo numeratore e importi
      if (conSezioni && sezione !== 'att' && sezione !== 'pas' && sezione !== 'ce') { fuoriSezione++; return; }
      // l'intestazione di pagina ("Bilancio Esercizio 2025") non è una voce
      if (parole.slice(iPrimo).filter(function (w) { return eNumero(w.t); }).length === 1 && RE_ANNO.test(parole[iPrimo].t) && /\b(esercizio|bilancio|anno)\b/.test(normEt(etichetta))) return;
      if (!colonne) { if (anniOrdine.length) scartate[pag + 1] = (scartate[pag + 1] || 0) + 1; return; }
      var cand = {}, dubbia = false, primoBordo = Math.min.apply(null, colonne.map(function (c) { return c.x1; }));
      parole.slice(iPrimo).forEach(function (w) {
        if (!eNumero(w.t)) return;
        var m = colonnaPiuVicina(w, colonne);
        if (!m) { if (w.x1 > primoBordo - 12) dubbia = true; return; }   // un importo non assegnabile nella zona delle colonne (i numeri di "Nota" stanno più a sinistra)
        (cand[m.col.anno] = cand[m.col.anno] || []).push({ v: Imp.numero(w.t), d: m.d });
      });
      if (dubbia) { nonAllineate.push(etichetta); return; }
      if (!Object.keys(cand).length) { nonAllineate.push(etichetta); return; }          // importi non sotto nessuna colonna degli anni
      var valori = {}, qualche = false, ambigua = false;
      Object.keys(cand).forEach(function (a) {
        var c = cand[a].sort(function (x, y) { return x.d - y.d; });
        if (c.length > 1) { ambigua = true; return; }   // due numeri possibili: meglio nessuno
        valori[a] = c[0].v; qualche = true;
      });
      if (ambigua) ambigue.push(etichetta);
      if (!qualche) return;
      // "Totale" da solo vale per il blocco sopra ("Totale" sotto "I - Rimanenze" = "Totale Rimanenze") solo se coincide con la somma di righe del blocco;
      // il titolo si consuma al primo "Totale": un secondo di fila non lo eredita
      // una riga numerata dello stesso livello del titolo (o superiore) è un blocco fratello: il titolo non vale più
      var lv = livelloNum(parole);
      if (ultimoTitolo && lv !== null && livelloTitolo !== null && lv <= livelloTitolo) { ultimoTitolo = ''; bloccoRighe = []; }
      if (normEt(etichetta) === 'totale') {
        if (ultimoTitolo) { if (sommaTorna(bloccoRighe, valori)) etichetta = 'Totale ' + ultimoTitolo; else totaliRifiutati++; }
        ultimoTitolo = ''; bloccoRighe = [];
      } else bloccoRighe.push(valori);
      var n = normEt(etichetta), tipo = TOT_ATTIVO.indexOf(n) >= 0 ? 'att' : TOT_PASSIVO.indexOf(n) >= 0 ? 'pas' : TOT_EBIT.indexOf(n) >= 0 ? 'ebit' : null;
      if (tipo) { Object.keys(valori).forEach(function (a) { totali[a] = totali[a] || {}; if (totali[a][tipo] === undefined) totali[a][tipo] = valori[a]; }); return; }
      dati.push({ etichetta: etichetta, valori: valori, sez: conSezioni ? sezione : null });
      if (conSezioni && sezRighe[sezione] !== undefined) sezRighe[sezione]++;
    });
    if (!anniOrdine.length) {
      return { tipo: 'pdf', anni: [], righe: [], avvisi: ['Non trovo nel PDF una riga con gli anni (es. "2024  2023" o "31/12/2024  31/12/2023") sopra i prospetti. Se il bilancio è una scansione serve il riconoscimento OCR; in alternativa usa XBRL, Excel o CSV.'], livelli: [''], totali: {} };
    }
    var anni = anniOrdine.slice().sort(function (a, b) { return a - b; });
    var matrice = [[''].concat(anni)].concat(dati.map(function (d) {
      return [d.etichetta].concat(anni.map(function (a) { return d.valori[a] === undefined ? '' : d.valori[a]; }));
    }));
    var occorrenze = {};
    var r = Imp.interpreta(matrice, { consenti: function (voceId, i, et) {
      // una voce dello stato patrimoniale non si associa a una riga del conto economico e viceversa (es. TFR: debito nello stato patrimoniale, costo nel conto economico)
      var d = dati[i], t = M.VOCE[voceId].tipo;
      if (d && d.sez && (t === 'att' || t === 'pas' || t === 'ce') && t !== d.sez) { fuoriContesto.push(et); return false; }
      (occorrenze[voceId] = occorrenze[voceId] || []).push(i);
      return true;
    } });
    r.tipo = 'pdf'; r.totali = totali; r.livelli = r.avvisi.map(function () { return ''; });
    // una voce che compare più volte con valori diversi non si associa a nessuna delle righe: tenere la prima sarebbe una scelta alla cieca
    Object.keys(occorrenze).forEach(function (id) {
      var idx = occorrenze[id]; if (idx.length < 2) return;
      var prima = r.righe.filter(function (x) { return x.riga === idx[0]; })[0]; if (!prima) return;
      var diverso = idx.slice(1).some(function (i) { var v = dati[i].valori; return Object.keys(v).some(function (a) { return prima.valori[a] !== undefined && Math.abs(prima.valori[a] - v[a]) > 1; }); });
      if (diverso && prima.voce === id) {
        prima.voce = null;
        r.avvisi.push('La voce "' + M.VOCE[id].nome + '" compare ' + idx.length + ' volte con valori diversi (' + idx.slice(0, 3).map(function (i) { return dati[i].etichetta; }).join('; ') + '): non è stata associata a nessuna riga, scegli tu quale usare.');
        r.livelli.push('rosso');
      }
    });
    var avv = function (testo, livello) { r.avvisi.push(testo); r.livelli.push(livello || ''); };
    var nf = function (v) { return new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 }).format(v); };
    if (ambigue.length) avv(ambigue.length + (ambigue.length === 1 ? ' riga ha' : ' righe hanno') + ' più numeri possibili sotto la stessa colonna: per non sbagliare sono state lasciate vuote (' +
      ambigue.slice(0, 4).join('; ') + (ambigue.length > 4 ? '; …' : '') + '). Inseriscile a mano.', 'rosso');
    if (nonAllineate.length) avv(nonAllineate.length + (nonAllineate.length === 1 ? ' riga ha' : ' righe hanno') + ' importi non allineati alle colonne degli anni o solo in parte assegnabili e ' + (nonAllineate.length === 1 ? 'è stata ignorata' : 'sono state ignorate') +
      ' (' + nonAllineate.slice(0, 4).join('; ') + (nonAllineate.length > 4 ? '; …' : '') + '): inseriscile a mano.');
    if (fuoriContesto.length) avv(fuoriContesto.length + (fuoriContesto.length === 1 ? ' riga ha' : ' righe hanno') + ' il nome di una voce ma si trovano nel prospetto sbagliato (stato patrimoniale / conto economico) e non sono state associate: ' +
      fuoriContesto.slice(0, 4).join('; ') + (fuoriContesto.length > 4 ? '; …' : '') + '.', 'info');
    if (fuoriSezione) avv(fuoriSezione + ' righe con importi fuori dai prospetti di stato patrimoniale e conto economico (relazione, rendiconto finanziario, note) non sono state lette.', 'info');
    if (senzaEtichetta) avv(senzaEtichetta + (senzaEtichetta === 1 ? ' riga ha' : ' righe hanno') + ' importi ma nessuna etichetta riconoscibile e non ' + (senzaEtichetta === 1 ? 'è stata letta' : 'sono state lette') + ': controlla nel PDF che non manchino voci.');
    if (totaliRifiutati) avv(totaliRifiutati + (totaliRifiutati === 1 ? ' riga "Totale" non è stata associata' : ' righe "Totale" non sono state associate') + ' a un blocco perché ' + (totaliRifiutati === 1 ? 'non coincide' : 'non coincidono') + ' con la somma delle righe sopra: restano da assegnare a mano.', 'info');
    if (conSezioni) [['att', 'dell\'attivo'], ['pas', 'del passivo'], ['ce', 'del conto economico']].forEach(function (s) {
      if (!sezRighe[s[0]]) avv('Non ho letto nessuna riga del prospetto ' + s[1] + ': se il PDF è un bilancio completo il suo titolo non è stato riconosciuto (deve cominciare con la maiuscola, es. "STATO PATRIMONIALE", "PASSIVO", "CONTO ECONOMICO").', 'rosso');
    });
    var pagine = Object.keys(scartate);
    if (pagine.length) avv('Nelle pagine ' + pagine.slice(0, 8).join(', ') + (pagine.length > 8 ? ', …' : '') + ' ci sono ' + pagine.reduce(function (s, p) { return s + scartate[p]; }, 0) +
      ' righe con importi non lette perché la pagina non ha una riga con gli anni (di solito note integrative o prospetti che continuano): se contengono voci che ti servono, inseriscile a mano.');
    // controllo sui totali del documento, fatto al momento della lettura (non si aggiorna dopo le assegnazioni a mano)
    anni.forEach(function (a) {
      var t = totali[a] || {};
      if (t.att !== undefined && t.pas !== undefined && Math.abs(t.att - t.pas) > 1) avv(a + ': il totale attivo (' + nf(t.att) + ') e il totale passivo (' + nf(t.pas) + ') letti dal PDF non coincidono: controlla che i numeri siano stati letti bene.', 'rosso');
      if (t.att !== undefined) {
        var somma = 0, qualche = false;
        r.righe.forEach(function (x) { if (x.voce && M.VOCE[x.voce].tipo === 'att' && x.valori[a] !== undefined) { somma += x.valori[a]; qualche = true; } });
        if (qualche) {
          if (Math.abs(somma - t.att) <= 1) avv(a + ': alla lettura le voci dell\'attivo riconosciute sommano al totale attivo del PDF (' + nf(t.att) + ').', 'info');
          else avv(a + ': le voci dell\'attivo riconosciute sommano a ' + nf(somma) + ' contro un totale attivo di ' + nf(t.att) + ' nel PDF (mancano ' + nf(t.att - somma) + '): assegna le righe non riconosciute.', 'rosso');
        }
      }
    });
    // conto economico: il risultato operativo calcolato dalle voci riconosciute deve coincidere con la "Differenza tra valore e costi della produzione" del PDF
    anni.forEach(function (a) {
      var t = totali[a] || {}, v = {}, ricavi = false;
      if (t.ebit === undefined) return;
      r.righe.forEach(function (x) { if (x.voce && M.VOCE[x.voce].tipo === 'ce' && x.valori[a] !== undefined) { v[x.voce] = x.valori[a]; if (x.voce === 'ricavi') ricavi = true; } });
      if (!ricavi) return;
      var ebit = M.riclassifica(v).ebit;
      if (Math.abs(ebit - t.ebit) <= 1) avv(a + ': alla lettura il risultato operativo ricostruito dalle voci riconosciute coincide con quello del PDF (' + nf(t.ebit) + ').', 'info');
      else avv(a + ': il risultato operativo ricostruito dalle voci riconosciute è ' + nf(ebit) + ' contro ' + nf(t.ebit) + ' nel PDF (differenza ' + nf(t.ebit - ebit) + '): mancano o sono sbagliate delle voci del conto economico (causa tipica: gli «incrementi di immobilizzazioni per lavori interni» vanno sommati ad «Altri ricavi»), controlla prima di confermare.', 'rosso');
    });
    if (!r.righe.length) avv('Nessuna riga con etichetta e valori trovata sotto le intestazioni degli anni.');
    return r;
  }

  /* parole dell'OCR (pixel, origine in alto a sinistra) -> frammenti come quelli di pdf.js (punti, origine in basso a sinistra) */
  function daParoleOcr(parole, pagina, scala, altezzaPx) {
    var el = [], scartati = 0, quota = {};
    // una scansione storta inclina le righe: tutte le parole della stessa riga dell'OCR condividono la quota verticale media
    (parole || []).forEach(function (w) { if (w.riga !== undefined) { var q = quota[w.riga] = quota[w.riga] || { s: 0, n: 0 }; q.s += w.y1; q.n++; } });
    (parole || []).forEach(function (w) {
      var t = String(w.text || '').trim();
      if (!t) return;
      if (/\d/.test(t) && !(w.conf >= CONF_MIN)) { scartati++; return; }
      var y1 = w.riga !== undefined ? quota[w.riga].s / quota[w.riga].n : w.y1;
      el.push({ s: t, x: w.x0 / scala, y: (altezzaPx - y1) / scala, w: (w.x1 - w.x0) / scala, p: pagina });
    });
    return { elementi: el, scartati: scartati };
  }

  /* OCR pagina per pagina: ocr = { riconosci(canvas) -> Promise<[{text,x0,y0,x1,y1,conf}]>, avanzamento(i, n) } */
  function ocrDocumento(doc, n, ocr) {
    var el = [], scartati = 0, p = Promise.resolve();
    for (var i = 1; i <= n; i++) (function (num) {
      p = p.then(function () { if (ocr.avanzamento) ocr.avanzamento(num, n); return doc.getPage(num); }).then(function (pag) {
        var v1 = pag.getViewport({ scale: 1 }), scala = Math.min(3, 4000 / Math.max(v1.width, v1.height));
        var vp = pag.getViewport({ scale: scala }), cv = document.createElement('canvas');
        cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
        return pag.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise.then(function () { return ocr.riconosci(cv); }).then(function (parole) {
          var r = daParoleOcr(parole, num, scala, cv.height);
          el = el.concat(r.elementi); scartati += r.scartati;
          cv.width = cv.height = 0; pag.cleanup();
          if (el.length > MAX_FRAMMENTI) throw new Error('Il PDF contiene troppo testo per essere un bilancio: non lo leggo per non bloccare l\'app.');
        });
      });
    })(i);
    return p.then(function () { return { elementi: el, scartati: scartati }; });
  }

  /* legge il testo di un PDF con pdf.js (libreria già importata) e ne restituisce i frammenti */
  function estrai(pdfjs, byte, ocr) {
    var documento = null;
    function chiudi() { try { if (documento) documento.destroy(); } catch (e) { /* già chiuso */ } }
    return pdfjs.getDocument({ data: byte, isEvalSupported: false }).promise.catch(function (e) {
      var nome = e && e.name;
      if (nome === 'PasswordException') throw new Error('Il PDF è protetto da password: salvane una copia senza protezione e riprova.');
      if (nome === 'InvalidPDFException' || nome === 'MissingPDFException' || /Invalid PDF|Missing PDF/i.test(e && e.message || '')) throw new Error('Il file non è un PDF valido oppure è danneggiato.');
      throw new Error('Impossibile aprire il PDF' + (e && e.message ? ' (' + e.message + ')' : '') + '.');
    }).then(function (doc) {
      documento = doc;
      var n = Math.min(doc.numPages, MAX_PAGINE), el = [], p = Promise.resolve();
      var troncato = doc.numPages > MAX_PAGINE;
      for (var i = 1; i <= n; i++) (function (num) {
        p = p.then(function () { return doc.getPage(num); }).then(function (pag) { return pag.getTextContent(); }).then(function (tc) {
          tc.items.forEach(function (it) { if (typeof it.str === 'string' && it.transform) el.push({ s: it.str, x: it.transform[4], y: it.transform[5], w: it.width, p: num }); });
          if (el.length > MAX_FRAMMENTI) throw new Error('Il PDF contiene troppo testo per essere un bilancio (oltre ' + MAX_FRAMMENTI + ' frammenti): non lo leggo per non bloccare l\'app.');
        });
      })(i);
      return p.then(function () {
        var caratteri = el.reduce(function (s, e) { return s + e.s.trim().length; }, 0);
        if (caratteri < 30) {
          if (!ocr) { var e = new Error('Il PDF non contiene testo selezionabile (probabile scansione): serve il riconoscimento OCR.'); e.scansione = true; e.pagine = doc.numPages; throw e; }
          var nOcr = Math.min(doc.numPages, MAX_PAGINE_OCR);
          return ocrDocumento(doc, nOcr, ocr).then(function (o) {
            if (o.elementi.reduce(function (s, e) { return s + e.s.length; }, 0) < 30) throw new Error('L\'OCR non ha trovato testo leggibile: la scansione è troppo sfocata o storta. Usa la versione con testo, XBRL, Excel o CSV.');
            return { elementi: o.elementi, pagine: doc.numPages, troncato: doc.numPages > nOcr, limite: nOcr, ocr: true, scartati: o.scartati };
          });
        }
        return { elementi: el, pagine: doc.numPages, troncato: troncato, limite: MAX_PAGINE };
      });
    }).then(function (x) { chiudi(); return x; }, function (e) { chiudi(); throw e; });
  }

  function leggi(pdfjs, byte, ocr) {
    return estrai(pdfjs, byte, ocr).then(function (x) {
      var r = interpreta(x.elementi);
      r.pagine = x.pagine;
      if (x.ocr) {
        r.avvisi.unshift('Scansione letta con OCR: le cifre possono essere sbagliate. Confronta ogni importo con il PDF prima di confermare' + (x.scartati ? ' (' + x.scartati + ' numeri poco leggibili sono stati scartati)' : '') + '.');
        r.livelli.unshift('rosso');
      }
      if (x.troncato) { r.avvisi.push('Il PDF ha ' + x.pagine + ' pagine: lette solo le prime ' + x.limite + '.'); r.livelli.push(''); }
      return r;
    });
  }

  return { righeDa: righeDa, ricomponi: ricomponi, interpreta: interpreta, estrai: estrai, leggi: leggi, daParoleOcr: daParoleOcr, MAX_PAGINE: MAX_PAGINE, MAX_PAGINE_OCR: MAX_PAGINE_OCR };
});
