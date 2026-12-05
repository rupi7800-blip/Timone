/* Timone · test della lettura dei bilanci in PDF
   Eseguire con:  node test-pdf.js
   Genera PDF veri (testo posizionato come in un prospetto), li rilegge con pdf.js e controlla voci, anni, totali. */
'use strict';
var path = require('path'), url = require('url');
var Imp = require('./importa.js'), P = require('./pdfbil.js'), M = require('./motore.js');
var ok = 0, ko = 0;
function vero(c, m) { if (c) ok++; else { ko++; console.log('  FALLITO: ' + m); } }

// ---------- generatore di PDF minimi: ogni pagina è una lista di {x, y, s}
function pdf(pagine, senzaTesto) {
  var oggetti = [], n = 3 + pagine.length * 2;
  var kids = pagine.map(function (_, i) { return (4 + i * 2) + ' 0 R'; }).join(' ');
  oggetti[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  oggetti[2] = '<< /Type /Pages /Kids [' + kids + '] /Count ' + pagine.length + ' >>';
  oggetti[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  pagine.forEach(function (pg, i) {
    var cont = senzaTesto ? '0.5 g 50 50 200 100 re f' : pg.map(function (t) {
      return 'BT /F1 10 Tf 1 0 0 1 ' + t.x + ' ' + t.y + ' Tm (' + t.s.replace(/([\\()])/g, '\\$1') + ') Tj ET';
    }).join('\n');
    oggetti[4 + i * 2] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ' + (5 + i * 2) + ' 0 R /Resources << /Font << /F1 3 0 R >> >> >>';
    oggetti[5 + i * 2] = '<< /Length ' + Buffer.byteLength(cont) + ' >>\nstream\n' + cont + '\nendstream';
  });
  var out = '%PDF-1.4\n', off = [];
  for (var i = 1; i <= n; i++) { off[i] = Buffer.byteLength(out); out += i + ' 0 obj\n' + oggetti[i] + '\nendobj\n'; }
  var xref = Buffer.byteLength(out);
  out += 'xref\n0 ' + (n + 1) + '\n0000000000 65535 f \n' + off.slice(1).map(function (o) { return ('0000000000' + o).slice(-10) + ' 00000 n \n'; }).join('');
  out += 'trailer\n<< /Size ' + (n + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return new Uint8Array(Buffer.from(out, 'latin1'));
}
// riga di prospetto: etichetta a sinistra, eventuale nota, valori allineati a destra sotto le colonne degli anni
var XA = 380, XB = 480;     // fine delle colonne (anno più recente, precedente)
function riga(y, et, v1, v2, nota) {
  var r = [{ x: 60, y: y, s: et }];
  if (nota) r.push({ x: 300, y: y, s: nota });
  if (v1 !== undefined) r.push({ x: XA - 5.5 * v1.length, y: y, s: v1 });
  if (v2 !== undefined) r.push({ x: XB - 5.5 * v2.length, y: y, s: v2 });
  return r;
}
function intest(y, a, b, et) { return [{ x: 60, y: y, s: et || '' }, { x: XA - 20, y: y, s: a }, { x: XB - 20, y: y, s: b }]; }
function unisci(liste) { return [].concat.apply([], liste); }

function bilancio(totaleAttivo2024) {
  return [
    unisci([
      [{ x: 60, y: 750, s: 'ALFA SRL - BILANCIO AL 31/12/2024' }],
      [{ x: 60, y: 730, s: 'STATO PATRIMONIALE ATTIVO' }],
      intest(710, '31/12/2024', '31/12/2023', 'Esercizio'),
      riga(690, 'B) Immobilizzazioni'),
      riga(675, 'I - Immobilizzazioni immateriali', '120.000', '100.000'),
      riga(660, 'Totale immobilizzazioni materiali', '800.000', '750.000'),
      riga(645, 'C) Attivo circolante'),
      riga(630, 'Rimanenze', '300.000', '280.000'),
      riga(615, 'II - Crediti verso clienti', '500.000', '450.000'),
      riga(600, 'Altri crediti', '20.000', '-'),
      riga(585, 'IV - Disponibilità liquide', '100.000', '120.000'),
      riga(560, 'Totale attivo', totaleAttivo2024 || '1.840.000', '1.700.000')
    ]),
    unisci([
      [{ x: 60, y: 750, s: 'STATO PATRIMONIALE PASSIVO' }],
      intest(730, '31/12/2024', '31/12/2023', 'Esercizio'),
      riga(710, 'D) Debiti verso fornitori', '250.000', '240.000', '5'),
      riga(695, 'Fondi per rischi e oneri', '(1.500)', '2.000'),
      riga(670, 'Totale passivo e patrimonio netto', '1.840.000', '1.700.000')
    ]),
    unisci([
      [{ x: 60, y: 750, s: 'CONTO ECONOMICO' }],
      intest(730, '2024', '2023'),
      riga(710, 'A) Valore della produzione'),
      riga(695, '1) Ricavi delle vendite e delle prestazioni', '2.000.000', '1.800.000'),
      riga(680, '7) per servizi', '400.000', '380.000'),
      riga(665, 'Imposte sul reddito dell\'esercizio', '2024', '1999')
    ])
  ];
}

function voce(r, id) { return r.righe.filter(function (x) { return x.voce === id; })[0]; }

(async function () {
  // ---------- parti pure (senza pdf.js)
  console.log('Ricomposizione delle righe');
  var righe = P.righeDa([{ s: 'Ricavi', x: 10, y: 100, w: 30, p: 0 }, { s: '1.000', x: 200, y: 101, w: 25, p: 0 }, { s: 'Titolo', x: 10, y: 120, w: 30, p: 0 }]);
  vero(righe.length === 2 && righe[0][0].t === 'Titolo', 'le righe sono ordinate dall\'alto in basso');
  vero(righe[1].length === 2 && righe[1][1].t === '1.000', 'frammenti con y poco diversa restano sulla stessa riga');
  var sp = P.interpreta([]);
  vero(sp.righe.length === 0 && /anni/.test(sp.avvisi[0]) && sp.tipo === 'pdf', 'senza intestazione degli anni: avviso chiaro, nessuna riga');
  var solo = P.interpreta([{ s: 'Nota integrativa: nel 2024 la societa ha deciso di rinnovare i macchinari aziendali', x: 10, y: 100, w: 400, p: 0 }]);
  vero(solo.anni.length === 0, 'una frase con un anno non è scambiata per un\'intestazione');

  // ---------- lettura di un PDF vero
  var lib;
  try {
    lib = await import(url.pathToFileURL(path.join(__dirname, 'vendor/pdfjs/pdf.min.mjs')).href);
    lib.GlobalWorkerOptions.workerSrc = url.pathToFileURL(path.join(__dirname, 'vendor/pdfjs/pdf.worker.min.mjs')).href;
  } catch (e) { console.log('  pdf.js non caricabile: ' + e.message); ko++; }
  if (lib) {
    console.log('PDF con stato patrimoniale e conto economico');
    var r = await P.leggi(lib, pdf(bilancio()));
    vero(r.tipo === 'pdf' && r.pagine === 3, 'tipo pdf e 3 pagine (' + r.pagine + ')');
    vero(r.anni.join() === '2023,2024', 'anni 2023 e 2024 trovati (' + r.anni.join() + ')');
    var v;
    v = voce(r, 'ricavi'); vero(v && v.valori[2024] === 2000000 && v.valori[2023] === 1800000, 'ricavi letti con il numeratore "1)" tolto');
    v = voce(r, 'servizi'); vero(v && v.valori[2024] === 400000, 'servizi letti ("7) per servizi")');
    v = voce(r, 'imm_immateriali'); vero(v && v.valori[2024] === 120000 && v.valori[2023] === 100000, 'immobilizzazioni immateriali ("I - ...")');
    v = voce(r, 'imm_materiali'); vero(v && v.valori[2024] === 800000, 'immobilizzazioni materiali da "Totale immobilizzazioni materiali"');
    v = voce(r, 'rimanenze'); vero(v && v.valori[2023] === 280000, 'rimanenze');
    v = voce(r, 'crediti_clienti'); vero(v && v.valori[2024] === 500000, 'crediti verso clienti');
    v = voce(r, 'liquidita'); vero(v && v.valori[2024] === 100000 && v.valori[2023] === 120000, 'disponibilità liquide');
    v = voce(r, 'altri_crediti'); vero(v && v.valori[2024] === 20000 && v.valori[2023] === undefined, 'il trattino "-" lascia vuoto l\'anno senza spostare le colonne');
    v = voce(r, 'debiti_fornitori'); vero(v && v.valori[2024] === 250000 && v.valori[2023] === 240000, 'la colonna "Note" non è letta come importo');
    v = voce(r, 'fondi_rischi'); vero(v && v.valori[2024] === -1500 && v.valori[2023] === 2000, 'importo tra parentesi = negativo');
    v = voce(r, 'imposte'); vero(v && v.valori[2024] === 2024 && v.valori[2023] === 1999, 'importi che somigliano ad anni restano importi');
    vero(r.righe.every(function (x) { return !/totale (attivo|passivo)/i.test(x.etichetta); }), 'le righe dei totali non finiscono tra le voci');
    vero(r.totali[2024] && r.totali[2024].att === 1840000 && r.totali[2024].pas === 1840000, 'totali attivo e passivo 2024 letti');
    var quadra = r.avvisi.filter(function (a, i) { return r.livelli[i] === 'info' && /2024/.test(a); });
    vero(quadra.length === 1, 'le voci dell\'attivo riconosciute quadrano con il totale (2024)');
    vero(r.livelli.indexOf('rosso') < 0, 'nessun avviso rosso su un bilancio corretto (' + r.avvisi.join(' | ') + ')');

    // il risultato è applicabile come qualsiasi importazione
    var az = { esercizi: {}, storico: [] };
    var scritti = Imp.applica(az, r, 'alfa.pdf');
    vero(scritti > 15 && az.esercizi[2024].valori.ricavi.v === 2000000 && az.esercizi[2024].valori.ricavi.stato === 'da verificare', 'Importa.applica scrive i valori "da verificare"');
    vero(az.esercizi[2024].valori.ricavi.fonte === 'alfa.pdf' && az.esercizi[2024].valori.ricavi.origine === 'importato', 'la fonte è il nome del file');

    console.log('Verifica sui totali');
    var rk = await P.leggi(lib, pdf(bilancio('1.900.000')));
    var rossi = rk.avvisi.filter(function (a, i) { return rk.livelli[i] === 'rosso'; });
    vero(rossi.some(function (a) { return /2024/.test(a) && /non coincidono/.test(a); }), 'totale attivo diverso dal passivo → avviso rosso');
    vero(rossi.some(function (a) { return /2024/.test(a) && /mancano/.test(a); }), 'somma delle voci diversa dal totale → avviso rosso');

    console.log('Scansione senza testo');
    var errore = null;
    try { await P.leggi(lib, pdf(bilancio(), true)); } catch (e) { errore = e; }
    vero(errore && /scansione/.test(errore.message) && /OCR/.test(errore.message), 'PDF senza testo → errore chiaro che cita la scansione e l\'OCR');

    console.log('File non PDF');
    errore = null;
    try { await P.leggi(lib, new Uint8Array(Buffer.from('questo non è un pdf'))); } catch (e) { errore = e; }
    vero(errore && /non è un PDF valido/.test(errore.message), 'un file non PDF dà un errore in italiano invece di bloccarsi (' + (errore && errore.message) + ')');
  }

  // ---------- sinonimi civilistici aggiunti a importa.js
  console.log('Sinonimi civilistici');
  vero(Imp.riconosci('Totale immobilizzazioni immateriali') === 'imm_immateriali', 'totale immobilizzazioni immateriali');
  vero(Imp.riconosci('Totale ammortamenti e svalutazioni') === 'ammortamenti', 'totale ammortamenti e svalutazioni');
  vero(Imp.riconosci('Verso clienti') === 'crediti_clienti' && Imp.riconosci('Verso fornitori') === 'debiti_fornitori', 'verso clienti / verso fornitori');
  vero(Imp.riconosci('Totale attivo') === null, '"Totale attivo" non è una voce (serve solo come controllo)');
  vero(M.VOCE.ricavi.tipo === 'ce', 'motore invariato');

  console.log('\n' + ok + ' superati, ' + ko + ' falliti');
  process.exit(ko ? 1 : 0);
})().catch(function (e) { console.log('ERRORE: ' + (e && e.stack || e)); process.exit(1); });
