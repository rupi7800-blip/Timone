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
function intest(y, a, b, et) { return [{ x: 60, y: y, s: et || '' }, { x: XA - 5.5 * a.length, y: y, s: a }, { x: XB - 5.5 * b.length, y: y, s: b }]; }   // anni allineati a destra come gli importi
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

  // ---------- casi che non devono mai produrre un numero sbagliato (revisione advisor B1-B3)
  console.log('Intestazioni, colonne e segni');
  function el(lista, p) { return lista.map(function (t) { return { s: t.s, x: t.x, y: t.y, w: t.w || 5.5 * t.s.length, p: p || 0 }; }); }
  function tok(y, s, x1, w) { w = w || 5.5 * s.length; return { s: s, x: x1 - w, y: y, w: w }; }   // frammento con bordo destro in x1
  var testata = intest(730, '2024', '2023');
  function leggiEl(liste) { return P.interpreta([].concat.apply([], liste)); }

  // B2: una pagina di continuazione senza intestazione non eredita le colonne della pagina precedente
  var b2 = leggiEl([el(unisci([testata, riga(700, 'Rimanenze', '300.000', '280.000')]), 0),
    el(unisci([[{ x: 300, y: 760, s: 'BILANCIO AL 31/12/2024' }], riga(700, 'Servizi', '400.000', '380.000'), riga(680, 'Ricavi delle vendite', '9.000.000', '8.000.000')]), 1)]);
  vero(voce(b2, 'rimanenze') && voce(b2, 'rimanenze').valori[2024] === 300000, 'B2: la prima pagina si legge');
  vero(!voce(b2, 'servizi') && !voce(b2, 'ricavi'), 'B2: la pagina senza intestazione degli anni non è letta con le colonne della precedente');
  vero(b2.avvisi.some(function (a) { return /pagine 2/.test(a) && /2 righe/.test(a); }), 'B2: l\'utente è avvisato delle righe non lette');
  vero(b2.anni.join() === '2023,2024', 'B2: un titolo con una data non crea colonne (' + b2.anni.join() + ')');

  // B3b: riga dati con importi che somigliano ad anni non è un\'intestazione
  var b3b = leggiEl([el(unisci([testata, riga(700, 'Altri oneri straordinari', '2021', '2019'), riga(680, 'Rimanenze', '300.000', '280.000')]))]);
  vero(b3b.anni.join() === '2023,2024', 'B3: "Altri oneri 2021 2019" non crea gli anni 2019/2021 (' + b3b.anni.join() + ')');
  vero(voce(b3b, 'rimanenze') && voce(b3b, 'rimanenze').valori[2024] === 300000, 'B3: le righe dopo restano sugli anni giusti');
  vero(b3b.righe.some(function (x) { return x.valori[2024] === 2021 && x.valori[2023] === 2019; }), 'B3: gli importi 2021 e 2019 restano importi');

  // B3c: anni ripetuti (lordo/fondo/netto) → nessuna colonna, nessun valore indovinato
  var b3c = leggiEl([el(unisci([intest(730, '2024', '2024'), riga(700, 'Rimanenze', '300.000', '280.000')]))]);
  vero(b3c.anni.length === 0 && b3c.righe.length === 0, 'B3: intestazione con anni duplicati rifiutata');
  var b3d = leggiEl([el(unisci([testata, riga(700, 'Rimanenze', '300.000', '280.000'), intest(680, '2024', '2024'), riga(660, 'Servizi', '1.000', '2.000')]))]);
  vero(voce(b3d, 'rimanenze') && !voce(b3d, 'servizi'), 'B3: dopo un\'intestazione ambigua le colonne vecchie decadono');
  vero(leggiEl([el([{ x: 60, y: 700, s: 'Bilancio al 31/12/2024' }, { x: 300, y: 700, s: '31/12/2023' }, { x: 60, y: 680, s: 'Rimanenze' }, tok(680, '300.000', XA)])]).anni.length === 0, 'B3: un titolo con parole estranee non è un\'intestazione');

  // B1: colonna "Note" e importi vicini
  var nota = leggiEl([el(unisci([testata, [{ x: 60, y: 700, s: 'Debiti verso fornitori' }, tok(700, '5', XA - 45), tok(700, '240.000', XB)]]))]);
  var dnota = voce(nota, 'debiti_fornitori');
  vero(dnota && dnota.valori[2024] === undefined && dnota.valori[2023] === 240000, 'B1: il numero di nota non prende il posto di un importo mancante ("-")');
  var vicina = leggiEl([el(unisci([testata, [{ x: 60, y: 700, s: 'Debiti verso fornitori' }, tok(700, '5', XA - 12), tok(700, '250.000', XA), tok(700, '240.000', XB)]]))]);
  var dv = voce(vicina, 'debiti_fornitori');
  vero(dv && dv.valori[2024] !== 5 && dv.valori[2023] === 240000, 'B1: una nota a 12 punti dall\'importo non diventa mai l\'importo (letto: ' + (dv && dv.valori[2024]) + ')');
  var fuori = leggiEl([el(unisci([testata, [{ x: 60, y: 700, s: 'Debiti verso fornitori' }, tok(700, '250.000', XA + 50)]]))]);
  vero(!voce(fuori, 'debiti_fornitori') && fuori.avvisi.some(function (a) { return /non allineati/.test(a); }), 'importi fuori dalle colonne: riga ignorata e segnalata');
  var amb = leggiEl([el(unisci([testata, [{ x: 60, y: 700, s: 'Debiti verso fornitori' }, tok(700, '5', XA - 4), tok(700, '250.000', XA), tok(700, '240.000', XB)]]))]);
  var damb = voce(amb, 'debiti_fornitori');
  vero(damb && damb.valori[2024] === undefined && damb.valori[2023] === 240000, 'B1: due numeri indistinguibili sotto la stessa colonna → cella vuota');
  vero(amb.livelli.some(function (l, i) { return l === 'rosso' && /più numeri possibili/.test(amb.avvisi[i]); }), 'B1: la cella lasciata vuota è segnalata in rosso');

  // R1: titolo con un solo anno ripetuto in cima a una pagina di continuazione, sopra la colonna 2023
  var r1 = leggiEl([el(unisci([testata, riga(700, 'Rimanenze', '300.000', '280.000')]), 0),
    el(unisci([[tok(760, 'Saldo al 31/12/2024', XB, 100)], riga(700, 'Servizi', '400.000', '380.000')]), 1)]);
  vero(!voce(r1, 'servizi') && r1.anni.join() === '2023,2024', 'R1: un\'intestazione con un solo anno non crea una colonna unica che sposta i valori');
  var r1b = leggiEl([el(unisci([[tok(760, 'Saldo al 31/12/2024', XB, 100)], riga(700, 'Servizi', '400.000', '380.000')]))]);
  vero(r1b.anni.length === 0 && r1b.righe.length === 0, 'R1: nemmeno come prima intestazione del documento');
  // R1: un importo non assegnabile nella zona delle colonne rende dubbia l'intera riga
  var r1c = leggiEl([el(unisci([testata, [{ x: 60, y: 700, s: 'Servizi' }, tok(700, '400.000', XA), tok(700, '12.345', XA + 50), tok(700, '380.000', XB)]]))]);
  vero(!voce(r1c, 'servizi') && r1c.avvisi.some(function (a) { return /solo in parte/.test(a); }), 'R1: riga con un importo fuori colonna scartata e segnalata, non importata a metà');
  // R2: trattino di cella vuota e colonne strette
  var stretta = [tok(730, '2024', XA), tok(730, '2023', XA + 52)];
  var r2 = leggiEl([el(unisci([stretta, [{ x: 60, y: 700, s: 'Rimanenze' }, tok(700, '-', XA, 3), tok(700, '1.840.000', XA + 52, 49.5)]]))]);
  var dr2 = voce(r2, 'rimanenze');
  vero(dr2 && dr2.valori[2023] === 1840000 && dr2.valori[2024] === undefined, 'R2: il "-" di una cella vuota non diventa il meno dell\'importo accanto (letto: ' + (dr2 && dr2.valori[2023]) + ')');
  var r2b = leggiEl([el(unisci([stretta, [{ x: 60, y: 700, s: 'Fondi per rischi e oneri' }, tok(700, '-', XA + 22, 3), tok(700, '1.500', XA + 52, 27.5)]]))]);
  vero(voce(r2b, 'fondi_rischi') && voce(r2b, 'fondi_rischi').valori[2023] === -1500, 'R2: il meno vero di un importo resta un meno anche con colonne strette');

  // ---------- casi emersi da un bilancio reale (98 pagine, sezioni, etichette a capo, "Totale" senza titolo)
  console.log('Sezioni, etichette a capo, totali');
  function titolo(y, s) { return { x: 60, y: y, s: s }; }
  // sezioni: la stessa etichetta vale per lo stato patrimoniale ma non per il conto economico
  var sez = leggiEl([el(unisci([[titolo(760, 'STATO PATRIMONIALE PASSIVO')], testata, riga(700, 'Trattamento di fine rapporto di lavoro subordinato', '6.328.315', '6.583.325')]), 0),
    el(unisci([[titolo(760, 'CONTO ECONOMICO')], testata, riga(700, 'Trattamento di fine rapporto', '2.884.852', '2.683.739'), riga(680, 'Per servizi', '400.000', '380.000')]), 1)]);
  vero(voce(sez, 'tfr') && voce(sez, 'tfr').valori[2024] === 6328315, 'sezioni: il TFR del passivo è la voce tfr');
  vero(sez.righe.some(function (x) { return !x.voce && x.valori[2024] === 2884852; }), 'sezioni: il "TFR" del conto economico NON è associato alla voce tfr');
  vero(voce(sez, 'servizi') && voce(sez, 'servizi').valori[2024] === 400000, 'sezioni: le voci del conto economico restano associate nel conto economico');
  // un documento con titoli di prospetto non legge relazione e note
  var relaz = leggiEl([el(unisci([[titolo(760, 'RELAZIONE SULLA GESTIONE')], testata, riga(700, 'Per servizi', '1.000', '2.000')]), 0),
    el(unisci([[titolo(760, 'CONTO ECONOMICO')], testata, riga(700, 'Ricavi delle vendite e delle prestazioni', '9.000', '8.000')]), 1),
    el(unisci([[titolo(760, 'NOTA INTEGRATIVA al bilancio')], [titolo(740, 'ATTIVO')], testata, riga(700, 'Per godimento di beni di terzi', '5', '6')]), 2)]);
  vero(!voce(relaz, 'servizi') && voce(relaz, 'ricavi') && voce(relaz, 'ricavi').valori[2024] === 9000, 'sezioni: la relazione non è letta, il prospetto sì');
  vero(!voce(relaz, 'godimento') && relaz.avvisi.some(function (a) { return /fuori dai prospetti/.test(a); }), 'sezioni: dopo la nota integrativa nemmeno un titolo "ATTIVO" riapre la lettura');
  vero(leggiEl([el(unisci([[titolo(760, 'la nota integrativa.')], titolo(740, 'CONTO ECONOMICO'), testata, riga(700, 'Per servizi', '1.000', '2.000')]), 0)]).righe.length === 1, 'sezioni: una frase che nomina la nota integrativa non è un titolo');
  // "Totale" da solo prende il titolo del blocco sopra, ma solo se coincide con la somma di righe del blocco
  var tot = leggiEl([el(unisci([[titolo(760, 'STATO PATRIMONIALE ATTIVO')], testata, [titolo(700, 'I - Rimanenze')], riga(685, '1) Materie prime', '58.465.827', '53.344.229'), riga(670, '2) Prodotti finiti', '36.006.488', '34.738.613'),
    riga(655, 'Totale', '94.472.315', '88.082.842'), [titolo(640, 'IV - Disponibilità liquide')], riga(625, '1) Depositi', '160.825.638', '185.368.895'), riga(610, '3) Denaro', '82.095', '93.532'),
    riga(595, 'Totale', '160.907.733', '185.462.427'), riga(580, 'Totale', '1', '2')]))]);
  vero(voce(tot, 'rimanenze') && voce(tot, 'rimanenze').valori[2024] === 94472315, '"Totale" sotto "I - Rimanenze" = rimanenze (la somma torna)');
  vero(voce(tot, 'liquidita') && voce(tot, 'liquidita').valori[2024] === 160907733, '"Totale" sotto "IV - Disponibilità liquide" = liquidità');
  vero(tot.righe.filter(function (x) { return x.voce === 'liquidita'; }).length === 1 && tot.righe.some(function (x) { return !x.voce && x.etichetta === 'Totale'; }), 'un secondo "Totale" di fila non eredita lo stesso titolo');
  // T1: riga a zero con trattini non è un titolo; il "Totale" del blocco padre non diventa "debiti verso fornitori"
  var t1 = leggiEl([el(unisci([[titolo(760, 'PASSIVO')], testata, [titolo(700, '7) Debiti verso fornitori'), tok(700, '-', XA, 3), tok(700, '-', XB, 3)], riga(685, '12) Debiti tributari', '500', '600'), riga(670, '14) Altri debiti', '700', '800'),
    riga(655, 'Totale', '1.200', '1.400')]))]);
  vero(!voce(t1, 'debiti_fornitori') && t1.righe.some(function (x) { return x.etichetta === 'Totale' && !x.voce; }), 'T1: il Totale dopo una riga a zero con trattini non eredita il titolo di quella riga');
  // T2: totale di un blocco padre sotto un sottoblocco senza Totale → non torna con le righe sotto il titolo, resta senza voce
  var t2a = leggiEl([el(unisci([[titolo(760, 'CONTO ECONOMICO')], testata, [titolo(700, '10) Ammortamenti e svalutazioni')], riga(685, 'a) ammortamento immateriali', '100', '110'), riga(670, 'b) ammortamento materiali', '120', '130'),
    riga(655, '11) Variazione rimanenze', '50', '60'), riga(640, 'Totale', '999', '888')]))]);
  vero(!voce(t2a, 'ammortamenti'), 'T2: un Totale dopo una riga numerata dello stesso livello non è associato');
  var t2f = leggiEl([el(unisci([[titolo(760, 'CONTO ECONOMICO')], testata, [titolo(700, '10) Ammortamenti e svalutazioni')], riga(685, 'a) ammortamento immateriali', '100', '110'), riga(670, 'b) ammortamento materiali', '120', '130'), riga(655, 'Totale', '999', '888')]))]);
  vero(!voce(t2f, 'ammortamenti') && t2f.avvisi.some(function (a) { return /non coincid/.test(a); }), 'T2: un Totale che non torna con la somma del blocco non è associato e lo dice');
  var t2b = leggiEl([el(unisci([[titolo(760, 'CONTO ECONOMICO')], testata, [titolo(700, '10) Ammortamenti e svalutazioni')], riga(685, 'a) ammortamento immateriali', '100', '110'), riga(670, 'b) ammortamento materiali', '120', '130'), riga(655, 'Totale', '220', '240')]))]);
  vero(voce(t2b, 'ammortamenti') && voce(t2b, 'ammortamenti').valori[2024] === 220, 'T2: lo stesso Totale quando torna è associato ad ammortamenti');
  var t2c = leggiEl([el(unisci([[titolo(760, 'STATO PATRIMONIALE ATTIVO')], testata, [titolo(700, 'II - Materiali')], riga(685, 'Terreni lordo', '300', '290'), riga(670, 'Fondo ammortamento', '-100', '-90'), riga(655, 'Terreni netti', '200', '200'),
    riga(640, 'Totale', '200', '200')]))]);
  vero(voce(t2c, 'imm_materiali') && voce(t2c, 'imm_materiali').valori[2024] === 200, 'il Totale somma dei soli netti (blocco con lordo e fondo) torna come sottoinsieme');
  // T2 bis: titolo = primo figlio stampato; il totale del padre (somma di tutto) non diventa la voce del titolo
  var t2d = leggiEl([el(unisci([[titolo(760, 'CONTO ECONOMICO')], testata, [titolo(700, '10) Ammortamenti e svalutazioni')], riga(685, 'a) ammortamento immateriali', '100', '110'), riga(670, 'b) ammortamento materiali', '120', '130'),
    riga(655, '11) Variazione rimanenze', '50', '60'), riga(640, 'Totale', '270', '300')]))]);
  vero(!voce(t2d, 'ammortamenti'), 'T2: un riga numerata dello stesso livello chiude il blocco: il Totale del padre non va su ammortamenti');
  var t2e = leggiEl([el(unisci([[titolo(760, 'PASSIVO')], testata, [titolo(700, '7) Debiti verso fornitori')], riga(685, 'esigibili entro', '400', '410'), riga(670, '12) Debiti tributari', '50', '60'), riga(655, '14) Altri debiti', '30', '40'),
    riga(640, 'Totale', '480', '510')]))]);
  vero(!voce(t2e, 'debiti_fornitori'), 'T2: caso debiti verso fornitori come primo figlio: il Totale del padre non è associato');
  // OCR: parole in pixel -> frammenti in punti; i numeri poco sicuri si scartano
  var oc = P.daParoleOcr([{ text: 'Totale', x0: 300, y0: 100, x1: 450, y1: 130, conf: 95 }, { text: '1.234', x0: 900, y0: 100, x1: 1000, y1: 130, conf: 91 }, { text: '5.678', x0: 1200, y0: 100, x1: 1300, y1: 130, conf: 40 }], 2, 3, 3000);
  vero(oc.elementi.length === 2 && oc.scartati === 1 && oc.elementi[1].s === '1.234' && oc.elementi[1].p === 2 && Math.abs(oc.elementi[1].y - 2870 / 3) < 1e-9 && Math.abs(oc.elementi[1].x - 300) < 1e-9, 'OCR: coordinate in punti, numero con confidenza bassa scartato');
  var oc2 = P.daParoleOcr([{ text: 'Rimanenze', x0: 0, y0: 0, x1: 100, y1: 100, conf: 95, riga: 0 }, { text: '1.200', x0: 900, y0: 0, x1: 1000, y1: 112, conf: 95, riga: 0 }], 1, 1, 1000);
  vero(Math.abs(oc2.elementi[0].y - oc2.elementi[1].y) < 1e-9, 'OCR: le parole della stessa riga (anche se la scansione è storta) hanno la stessa quota');
  // D1: una voce che compare due volte con valori diversi non viene associata a nessuna riga
  var d1 = leggiEl([el(unisci([[titolo(760, 'CONTO ECONOMICO')], testata, riga(700, 'Per servizi', '400', '380'), riga(680, 'Per servizi', '9.999', '8.888')]))]);
  vero(!voce(d1, 'servizi') && d1.livelli.some(function (l, i) { return l === 'rosso' && /compare 2 volte con valori diversi/.test(d1.avvisi[i]); }), 'D1: voce doppia con valori diversi: nessuna associata e avviso rosso');
  var d1b = leggiEl([el(unisci([[titolo(760, 'CONTO ECONOMICO')], testata, riga(700, 'Per servizi', '400', '380'), riga(680, 'Per servizi', '400', '380')]))]);
  vero(voce(d1b, 'servizi') && voce(d1b, 'servizi').valori[2024] === 400, 'D1: voce ripetuta con gli stessi valori: si tiene');
  // prospetto non trovato
  var manca = leggiEl([el(unisci([[titolo(760, 'CONTO ECONOMICO')], testata, riga(700, 'Per servizi', '400', '380')]))]);
  vero(manca.livelli.some(function (l, i) { return l === 'rosso' && /prospetto dell'attivo/.test(manca.avvisi[i]); }) && manca.livelli.some(function (l, i) { return l === 'rosso' && /prospetto del passivo/.test(manca.avvisi[i]); }), 'prospetto mancante: avviso rosso per attivo e passivo');
  // U1: importi sopra la propria etichetta, con sopra il titolo di un blocco: non prendono il titolo
  var u1 = leggiEl([el(unisci([[titolo(760, 'STATO PATRIMONIALE ATTIVO')], testata, [titolo(700, 'I - Rimanenze')], [titolo(696, '1)'), tok(696, '58.465.827', XA), tok(696, '53.344.229', XB)]]))]);
  vero(!voce(u1, 'rimanenze') && u1.avvisi.some(function (a) { return /nessuna etichetta/.test(a); }), 'U1: gli importi senza etichetta non prendono il titolo del blocco e la perdita è segnalata');
  // etichetta a capo con l'importo nella riga di mezzo
  var capo = leggiEl([el(unisci([[titolo(760, 'CONTO ECONOMICO')], testata,
    [{ x: 130, y: 605, s: 'Variazioni delle rimanenze di prodotti in corso di lavorazione,' }, titolo(600.6, '2)'), tok(600.6, '1.368.818', XA), tok(600.6, '3.363.431', XB), { x: 130, y: 596.1, s: 'semilavorati e prodotti finiti' }]]))]);
  vero(voce(capo, 'var_rim_prodotti') && voce(capo, 'var_rim_prodotti').valori[2024] === 1368818 && voce(capo, 'var_rim_prodotti').valori[2023] === 3363431, 'etichetta su due righe con importo in mezzo = variazione rimanenze prodotti');
  // controllo sul conto economico: risultato operativo ricostruito contro quello del PDF
  var ce = function (diff) { return leggiEl([el(unisci([[titolo(760, 'CONTO ECONOMICO')], testata, riga(720, 'Ricavi delle vendite e delle prestazioni', '1.000', '900'), riga(700, 'Per servizi', '400', '300'),
    riga(680, 'DIFFERENZA TRA VALORE E COSTI DELLA PRODUZIONE [A-B]', diff, '600')]))]); };
  var cebene = ce('600');
  vero(cebene.livelli.some(function (l, i) { return l === 'info' && /risultato operativo/.test(cebene.avvisi[i]) && /2024/.test(cebene.avvisi[i]); }), 'conto economico: il risultato operativo che torna è confermato');
  var cemale = ce('650');
  vero(cemale.livelli.some(function (l, i) { return l === 'rosso' && /risultato operativo ricostruito/.test(cemale.avvisi[i]) && /differenza 50/.test(cemale.avvisi[i]); }), 'conto economico: se non torna, rosso con la differenza');

  // segni e migliaia staccati dal PDF
  function riga1(et, v) { return unisci([testata, [{ x: 60, y: 700, s: et }].concat(v)]); }
  var neg1 = leggiEl([el(riga1('Fondi per rischi e oneri', [tok(700, '(', XA - 31, 3), tok(700, '1.500', XA - 4, 27.5), tok(700, ')', XA, 3)]))]);
  vero(voce(neg1, 'fondi_rischi') && voce(neg1, 'fondi_rischi').valori[2024] === -1500, 'segno: "( 1.500 )" staccato = -1500');
  var neg2 = leggiEl([el(riga1('Fondi per rischi e oneri', [tok(700, '-', XA - 31, 3), tok(700, '1.500', XA - 1, 27.5)]))]);
  vero(voce(neg2, 'fondi_rischi') && voce(neg2, 'fondi_rischi').valori[2024] === -1500, 'segno: "- 1.500" staccato = -1500');
  var neg3 = leggiEl([el(riga1('Fondi per rischi e oneri', [tok(700, '–1.500', XA)]))]);
  vero(voce(neg3, 'fondi_rischi') && voce(neg3, 'fondi_rischi').valori[2024] === -1500, 'segno: trattino lungo "–1.500" = -1500');
  var mig = leggiEl([el(riga1('Rimanenze', [tok(700, '1', XA - 40, 5.5), tok(700, '840', XA - 18.5, 16.5), tok(700, '000', XA, 16.5)]))]);
  vero(voce(mig, 'rimanenze') && voce(mig, 'rimanenze').valori[2024] === 1840000, 'migliaia con spazio "1 840 000" = 1840000 (' + (voce(mig, 'rimanenze') && voce(mig, 'rimanenze').valori[2024]) + ')');
  vero(Imp.numero('(1.500') === null && Imp.numero('1.500)') === null && Imp.numero('(1.500)') === -1500, 'Importa.numero rifiuta le parentesi non bilanciate');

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
