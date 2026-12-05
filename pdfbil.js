/* Timone · lettura del bilancio da PDF con testo
   Un PDF non è una tabella: il testo arriva a pezzi con le coordinate di ogni frammento.
   Qui i frammenti vengono ricomposti in righe, le colonne degli anni (intestazione "2024  2023" o
   "31/12/2024  31/12/2023") guidano l'assegnazione dei numeri, e la tabella ottenuta passa dal
   riconoscimento delle voci di importa.js, come un CSV: le righe non riconosciute NON vengono indovinate,
   restano da assegnare a mano nell'anteprima.
   Funziona solo con PDF che contengono testo; le scansioni (immagini) richiedono un OCR, non disponibile. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./importa.js'), require('./motore.js'));
  else root.PdfBilancio = factory(root.Importa, root.Motore);
})(typeof self !== 'undefined' ? self : this, function (Imp, M) {
  'use strict';

  var TOLL_RIGA = 3;            // punti di scarto in verticale per stare sulla stessa riga
  var MAX_PAGINE = 80;
  var RE_ANNO = /^(19|20)\d{2}$/;
  var RE_DATA = /^\d{1,2}[\/.\-]\d{1,2}[\/.\-]((19|20)\d{2})$/;

  // frammenti di testo → righe di "parole" con ascissa di inizio e fine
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
      return parole;
    });
  }

  function annoDi(t) {
    if (RE_ANNO.test(t)) return Number(t);
    var m = RE_DATA.exec(t); return m ? Number(m[1]) : null;
  }
  function enumeratore(t) { return /^([A-Za-z0-9]{1,4}\.)*[A-Za-z0-9]{1,4}\)$/.test(t) || /^\d{1,2}\.$/.test(t); }
  function eNumero(t) { return /\d/.test(t) && !enumeratore(t) && Imp.numero(t) !== null; }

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

  // se la riga è un'intestazione di anni restituisce le colonne {anno, c, x1}, altrimenti null
  function intestazione(parole) {
    var colonne = [], altre = 0, testo = [];
    parole.forEach(function (w) {
      var a = annoDi(w.t);
      if (a !== null) colonne.push({ anno: a, c: (w.x0 + w.x1) / 2, x1: w.x1 });
      else if (eNumero(w.t)) altre++;
      else testo.push(w);
    });
    if (!colonne.length || altre || testo.length > 6) return null;
    var anni = colonne.map(function (c) { return c.anno; });
    if (Math.max.apply(null, anni) - Math.min.apply(null, anni) > 5) return null;      // importi che somigliano ad anni
    if (testo.length && Imp.riconosci(pulisciEtichetta(testo))) return null;           // è una voce di bilancio, non un titolo
    return colonne;
  }

  function colonnaPiuVicina(w, colonne) {
    var cw = (w.x0 + w.x1) / 2, best = null, d = Infinity;
    colonne.forEach(function (col) {
      var dist = Math.min(Math.abs(cw - col.c), Math.abs(w.x1 - col.x1));
      if (dist < d) { d = dist; best = col; }
    });
    var passo = Infinity, xs = colonne.map(function (c) { return c.c; }).sort(function (a, b) { return a - b; });
    for (var i = 1; i < xs.length; i++) passo = Math.min(passo, xs[i] - xs[i - 1]);
    var soglia = isFinite(passo) ? Math.max(25, passo / 2) : 80;
    return d <= soglia ? best : null;
  }

  var TOT_ATTIVO = ['totale attivo', 'totale attivita', 'totale stato patrimoniale attivo'];
  var TOT_PASSIVO = ['totale passivo', 'totale passivita', 'totale passivo e patrimonio netto', 'totale passivita e patrimonio netto',
    'totale patrimonio netto e passivo', 'totale stato patrimoniale passivo'];
  function normEt(s) { return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }

  /* frammenti {s, x, y, w, p} → risultato dell'anteprima (stesso formato di Importa.interpreta, con tipo 'pdf') */
  function interpreta(elementi) {
    var righe = righeDa(elementi || []), colonne = null, anniOrdine = [], dati = [], totali = {};
    righe.forEach(function (parole) {
      var h = intestazione(parole);
      if (h) { colonne = h; h.forEach(function (c) { if (anniOrdine.indexOf(c.anno) < 0) anniOrdine.push(c.anno); }); return; }
      if (!colonne) return;
      var iPrimo = -1;
      for (var i = 0; i < parole.length; i++) if (eNumero(parole[i].t)) { iPrimo = i; break; }
      if (iPrimo < 1) return;                                   // senza etichetta o senza numeri
      var etichetta = pulisciEtichetta(parole.slice(0, iPrimo));
      if (!etichetta || !/[A-Za-zÀ-ÿ]{2}/.test(etichetta)) return;
      var valori = {}, qualche = false;
      parole.slice(iPrimo).forEach(function (w) {
        if (!eNumero(w.t)) return;
        var col = colonnaPiuVicina(w, colonne); if (!col) return;
        if (valori[col.anno] === undefined) { valori[col.anno] = Imp.numero(w.t); qualche = true; }
      });
      if (!qualche) return;
      var n = normEt(etichetta), tipo = TOT_ATTIVO.indexOf(n) >= 0 ? 'att' : TOT_PASSIVO.indexOf(n) >= 0 ? 'pas' : null;
      if (tipo) { Object.keys(valori).forEach(function (a) { totali[a] = totali[a] || {}; if (totali[a][tipo] === undefined) totali[a][tipo] = valori[a]; }); return; }
      dati.push({ etichetta: etichetta, valori: valori });
    });
    if (!anniOrdine.length) {
      return { tipo: 'pdf', anni: [], righe: [], avvisi: ['Non trovo nel PDF una riga con gli anni (es. "2024  2023" o "31/12/2024  31/12/2023") sopra i prospetti. Se il bilancio è una scansione serve il riconoscimento OCR; in alternativa usa XBRL, Excel o CSV.'], livelli: [''], totali: {} };
    }
    var anni = anniOrdine.slice().sort(function (a, b) { return a - b; });
    var matrice = [[''].concat(anni)].concat(dati.map(function (d) {
      return [d.etichetta].concat(anni.map(function (a) { return d.valori[a] === undefined ? '' : d.valori[a]; }));
    }));
    var r = Imp.interpreta(matrice);
    r.tipo = 'pdf'; r.totali = totali; r.livelli = r.avvisi.map(function () { return ''; });
    var avv = function (testo, livello) { r.avvisi.push(testo); r.livelli.push(livello || ''); };
    // verifica sui totali del documento
    var nf = function (v) { return new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 }).format(v); };
    anni.forEach(function (a) {
      var t = totali[a] || {};
      if (t.att !== undefined && t.pas !== undefined) {
        if (Math.abs(t.att - t.pas) > 1) avv(a + ': il totale attivo (' + nf(t.att) + ') e il totale passivo (' + nf(t.pas) + ') letti dal PDF non coincidono: controlla che i numeri siano stati letti bene.', 'rosso');
      }
      if (t.att !== undefined) {
        var somma = 0, qualche = false;
        r.righe.forEach(function (x) { if (x.voce && M.VOCE[x.voce].tipo === 'att' && x.valori[a] !== undefined) { somma += x.valori[a]; qualche = true; } });
        if (qualche) {
          if (Math.abs(somma - t.att) <= 1) avv(a + ': le voci dell\'attivo riconosciute sommano al totale attivo del PDF (' + nf(t.att) + ').', 'info');
          else avv(a + ': le voci dell\'attivo riconosciute sommano a ' + nf(somma) + ' contro un totale attivo di ' + nf(t.att) + ' nel PDF (mancano ' + nf(t.att - somma) + '): assegna le righe non riconosciute.', 'rosso');
        }
      }
    });
    if (!r.righe.length) avv('Nessuna riga con etichetta e valori trovata sotto le intestazioni degli anni.');
    return r;
  }

  /* legge il testo di un PDF con pdf.js (libreria già importata) e ne restituisce i frammenti */
  function estrai(pdfjs, byte) {
    return pdfjs.getDocument({ data: byte, isEvalSupported: false }).promise.catch(function (e) {
      var nome = e && e.name;
      if (nome === 'PasswordException') throw new Error('Il PDF è protetto da password: salvane una copia senza protezione e riprova.');
      if (nome === 'InvalidPDFException' || nome === 'MissingPDFException' || /Invalid PDF|Missing PDF/i.test(e && e.message || '')) throw new Error('Il file non è un PDF valido oppure è danneggiato.');
      throw new Error('Impossibile aprire il PDF' + (e && e.message ? ' (' + e.message + ')' : '') + '.');
    }).then(function (doc) {
      var n = Math.min(doc.numPages, MAX_PAGINE), el = [], p = Promise.resolve();
      var troncato = doc.numPages > MAX_PAGINE;
      for (var i = 1; i <= n; i++) (function (num) {
        p = p.then(function () { return doc.getPage(num); }).then(function (pag) { return pag.getTextContent(); }).then(function (tc) {
          tc.items.forEach(function (it) { if (typeof it.str === 'string' && it.transform) el.push({ s: it.str, x: it.transform[4], y: it.transform[5], w: it.width, p: num }); });
        });
      })(i);
      return p.then(function () {
        var caratteri = el.reduce(function (s, e) { return s + e.s.trim().length; }, 0);
        if (caratteri < 30) throw new Error('Il PDF non contiene testo selezionabile (probabile scansione): serve il riconoscimento OCR, non ancora disponibile. Scarica la versione con testo dal gestionale o dal Registro Imprese, oppure usa XBRL, Excel o CSV.');
        return { elementi: el, pagine: doc.numPages, troncato: troncato };
      });
    });
  }

  function leggi(pdfjs, byte) {
    return estrai(pdfjs, byte).then(function (x) {
      var r = interpreta(x.elementi);
      r.pagine = x.pagine;
      if (x.troncato) { r.avvisi.push('Il PDF ha ' + x.pagine + ' pagine: lette solo le prime ' + MAX_PAGINE + '.'); r.livelli.push(''); }
      return r;
    });
  }

  return { righeDa: righeDa, interpreta: interpreta, estrai: estrai, leggi: leggi, MAX_PAGINE: MAX_PAGINE };
});
