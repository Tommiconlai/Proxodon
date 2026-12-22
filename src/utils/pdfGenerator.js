/**
 * PDF Generator Utility, Proxodon
 *
 * Costanti: tutte le misure in mm, jsPDF usa 'mm' come unità.
 * Orientamento: auto-calcolato per massimizzare il numero di immagini.
 */
import { saveFile } from './download.js';
import { stampPdfPages } from './pdfPages.js';

export const CARD_W = 63;   // mm
export const CARD_H = 88;   // mm
export const PAGE_MARGIN = 4; // mm
// Bleed massimo (mm): i PDF da tipografia arrivano fino a 5, oltre 10 è spazio tra le carte più che abbondanza.
export const MAX_BLEED = 10;
// Valore di bleed scritto o salvato → numero fra 0 e MAX_BLEED (vuoto o non numerico = 0).
export const clampBleed = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.min(MAX_BLEED, Math.max(0, n)) : 0; };

export const PAPER_FORMATS = {
  'A4': [210, 297],
  'A3': [297, 420],
  'A5': [148, 210],
  'Letter': [215.9, 279.4], // 8.5×11 in esatti (612×792 pt)
  'Legal': [215.9, 355.6], // 8.5×14 in
};

/**
 * Calcola griglia per una combinazione larghezza/altezza pagina.
 */
function calcGrid(pw, ph, bleedMm, cardW, cardH) {
  const cellW = cardW + bleedMm * 2;
  const cellH = cardH + bleedMm * 2;
  // Carta degenere (W/H 0 o negativi → cella 0): nessuna cella entra. Evita anche
  // Math.floor(x/0)=Infinity → Array.from({length:Infinity}) (RangeError) a valle.
  if (cardW <= 0 || cardH <= 0 || cellW <= 0 || cellH <= 0) return { cols: 0, rows: 0 };
  const cols = Math.floor((pw - PAGE_MARGIN * 2) / cellW);
  const rows = Math.floor((ph - PAGE_MARGIN * 2) / cellH);
  return { cols: Math.max(0, cols), rows: Math.max(0, rows) };
}

/**
 * Restituisce info complete sulla griglia, scegliendo automaticamente
 * l'orientamento che permette più immagini per pagina.
 * cardW/cardH: dimensioni carta in mm (default carta da gioco standard 63×88).
 */
export function getGridInfo(formatKey, bleedMm, cardW = CARD_W, cardH = CARD_H, customSheet = null) {
  const [fw, fh] = formatKey === 'custom' && customSheet ? customSheet : (PAPER_FORMATS[formatKey] || PAPER_FORMATS.A4);
  const cellW = cardW + bleedMm * 2;
  const cellH = cardH + bleedMm * 2;

  const portrait = calcGrid(fw, fh, bleedMm, cardW, cardH);
  const landscape = calcGrid(fh, fw, bleedMm, cardW, cardH);

  const useLandscape = (landscape.cols * landscape.rows) > (portrait.cols * portrait.rows);

  const pageW = useLandscape ? fh : fw;
  const pageH = useLandscape ? fw : fh;
  const { cols, rows } = useLandscape ? landscape : portrait;

  const offsetX = (pageW - cols * cellW) / 2;
  const offsetY = (pageH - rows * cellH) / 2;

  return {
    cols,
    rows,
    perPage: cols * rows,
    cellW,
    cellH,
    pageW,
    pageH,
    offsetX,
    offsetY,
    orientation: useLandscape ? 'landscape' : 'portrait',
  };
}

/**
 * Estensione (distanze [a, b] dal bordo trim) di un crocino che punta verso
 * l'esterno, limitata a `limit` perché non superi la mezzeria tra due carte
 * adiacenti (limit = bleed) o il bordo pagina (limit = bleed + offset).
 *
 * Risolve l'ambiguità con bleed piccolo: con lunghezza fissa il crocino di una
 * carta sconfinava oltre la mezzeria invadendo la carta vicina.
 *
 * @returns {{a:number,b:number}|null} null se non c'è spazio (es. bleed = 0 sui lati interni)
 */
export function cropMarkSpan(limit, gap, len) {
  if (limit <= 0) return null;
  if (gap + len <= limit) return { a: gap, b: gap + len }; // spazio pieno: crocino intero
  if (limit <= gap) return { a: 0, b: limit };             // spazio < gap: crocino corto dal bordo
  return { a: gap, b: limit };                              // accorcia il crocino fino alla mezzeria
}

// Forme dei crocini (Settings → Crop marks), uguali nel PDF RGB, nel CMYK e nell'anteprima; hint = la nota sotto la scelta.
export const CROP_STYLES = [
  { value: 'lines', label: 'Lines', hint: 'Short lines out from each corner.' },
  { value: 'long', label: 'Long lines', hint: 'Across the gaps and out to the sheet edge: easy to line up on a paper trimmer.' },
  { value: 'edge', label: 'Sheet margin only', hint: 'Lines only in the sheet margin, out to the edge: nothing on the bleed between cards.' },
  { value: 'corners', label: 'Corner brackets', hint: 'An L just outside each corner.' },
  { value: 'dots', label: 'Corner dots', hint: 'A small dot just outside each corner, the least visible.' },
];
export const CROP_COLOR = '#a0a0a0';
export const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0);

/**
 * Spazio libero verso l'esterno per lato: `bleed` sui bordi interni (mezzeria con la carta vicina),
 * `bleed + offset` sui bordi esterni (margine pagina); outer = i lati sul bordo del foglio.
 * Nelle unità del chiamante (mm nel PDF, px nell'anteprima).
 */
export const cropLimits = (col, row, cols, rows, offsetX, offsetY, bleed) => ({
  left: (col === 0 ? offsetX : 0) + bleed,
  right: (col === cols - 1 ? offsetX : 0) + bleed,
  up: (row === 0 ? offsetY : 0) + bleed,
  down: (row === rows - 1 ? offsetY : 0) + bleed,
  outer: { left: col === 0, right: col === cols - 1, up: row === 0, down: row === rows - 1 },
});

/**
 * Crocini di una carta: segmenti [x1, y1, x2, y2] e punti [x, y, raggio], da alto-sx. x, y = angolo
 * della cella, limits da cropLimits, u = unità per mm (1 nel PDF, px per mm nell'anteprima).
 */
export function cropMarkShapes(style, x, y, bleed, limits, cardW, cardH, u = 1) {
  const gap = 0.5 * u;
  const len = 3 * u;
  const cx = x + bleed;
  const cy = y + bleed;
  const cw = cardW;
  const ch = cardH;
  const segs = [];
  const dots = [];
  // Squadrette e punti: vertice spostato in fuori di g (resta nel gutter), uno per angolo con il verso dei bracci.
  const g = bleed > 0 ? Math.min(0.6 * u, bleed) : 0.6 * u;
  const corners = [[cx - g, cy - g, 1, 1], [cx + cw + g, cy - g, -1, 1], [cx - g, cy + ch + g, 1, -1], [cx + cw + g, cy + ch + g, -1, -1]];
  if (style === 'corners') {
    const l = Math.min(len, cw * 0.45, ch * 0.45);
    for (const [vx, vy, sx, sy] of corners) segs.push([vx, vy, vx + sx * l, vy], [vx, vy, vx, vy + sy * l]);
  } else if (style === 'dots') {
    for (const [vx, vy] of corners) dots.push([vx, vy, 0.4 * u]);
  } else {
    // lines: corte; long: tutto lo spazio libero (mezzeria, bordo del foglio); edge: solo nel margine del foglio,
    // dal bordo della cella in fuori (almeno gap dal taglio anche senza abbondanza), così l'abbondanza resta pulita.
    const span = (side) => {
      if (style !== 'edge') return cropMarkSpan(limits[side], gap, style === 'long' ? Infinity : len);
      const a = Math.max(bleed, gap);
      return limits.outer[side] && limits[side] - a > gap ? { a, b: limits[side] } : null;
    };
    const L = span('left');
    const R = span('right');
    const U = span('up');
    const D = span('down');
    // Orizzontali (escono dai bordi verticali del trim), poi verticali (dai bordi orizzontali)
    if (L) segs.push([cx - L.b, cy, cx - L.a, cy], [cx - L.b, cy + ch, cx - L.a, cy + ch]);
    if (R) segs.push([cx + cw + R.a, cy, cx + cw + R.b, cy], [cx + cw + R.a, cy + ch, cx + cw + R.b, cy + ch]);
    if (U) segs.push([cx, cy - U.b, cx, cy - U.a], [cx + cw, cy - U.b, cx + cw, cy - U.a]);
    if (D) segs.push([cx, cy + ch + D.a, cx, cy + ch + D.b], [cx + cw, cy + ch + D.a, cx + cw, cy + ch + D.b]);
  }
  return { segs, dots };
}

function drawCropMarks(doc, { segs, dots }, color) {
  const [r, g, b] = hexRgb(color);
  doc.setDrawColor(r, g, b);
  doc.setFillColor(r, g, b);
  doc.setLineWidth(0.15);
  for (const s of segs) doc.line(...s);
  for (const [x, y, rad] of dots) doc.circle(x, y, rad, 'F');
}

// drawImage con flip opzionale orizzontale/verticale (per il mirror del bleed).
function blit(ctx, img, sx, sy, sw, sh, dx, dy, dw, dh, flipX, flipY) {
  ctx.save();
  ctx.translate(flipX ? dx + dw : dx, flipY ? dy + dh : dy);
  ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
  ctx.restore();
}

/**
 * Risolve il modo di abbondanza effettivo combinando la modalità per-carta
 * (`itemMode`) con lo stile globale scelto dall'utente (`style`).
 * - style 'auto'        → usa la modalità della carta (Scryfall: mirror/stretch)
 * - style mirror/stretch/black → forza lo stile, ma SOLO sulle carte che hanno
 *   già abbondanza; gli upload manuali ('none') restano cover (no distorsione).
 */
// Etichetta leggibile del modo abbondanza per-carta (UI hover/action sheet).
export const bleedLabel = (m) => ({
  none: 'No bleed',
  stretch: 'Generated bleed',
  mirror: 'Mirror bleed',
  full: 'Bleed in art',
}[m] || 'Bleed');

// Ciclo del toggle per-carta: niente → genera → già nell'art → niente.
// (mirror, assegnato da Scryfall/stile globale, è trattato come "generato" → full.)
export const nextBleedMode = (m) => (m === 'none' ? 'stretch' : m === 'full' ? 'none' : 'full');

export function resolveBleedMode(itemMode, style) {
  const m = itemMode || 'none';
  // 'full' = immagine già con abbondanza: riempie la cella, niente generazione.
  if (m === 'full') return 'full';
  // Stile globale "Bleed in art": forza TUTTE le carte a full (anche le 'none'),
  // per testare set di carte custom già al vivo senza toccarle una a una.
  if (style === 'full') return 'full';
  if (!style || style === 'auto') return m;
  if (m === 'none') return 'none';
  return style;
}

/**
 * Disegna `img` come carta a misura di taglio (1:1) nell'area centrale della
 * cella e genera l'abbondanza (bleed) attorno. Ricrea i bordi mancanti per il
 * taglio al vivo di immagini senza abbondanza (es. Scryfall).
 * - mode 'stretch' (default): riga/colonna esterna stirata, angoli replicati.
 *   Ideale per carte bordo nero.
 * - mode 'mirror': specchia verso l'esterno la fascia esterna della carta.
 *   Più naturale sulle full-art.
 * - mode 'black': abbondanza nera piena. Per carte bordo-nero quando si vuole
 *   un taglio al vivo pulito senza stirare/specchiare i pixel del bordo.
 * bleedPx = 0 → la carta riempie tutta la cella.
 */
export function drawCardWithBleed(ctx, img, x, y, cellW, cellH, bleedPx, mode = 'stretch') {
  const b = Math.max(0, bleedPx);
  const tx = x + b;
  const ty = y + b;
  const tw = cellW - 2 * b;
  const th = cellH - 2 * b;
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (tw <= 0 || th <= 0 || !iw || !ih) return;

  // 'full': l'immagine contiene già l'abbondanza (MPCFill ~3mm) → riempie tutta
  // la cella (trim + bleed), nessuna generazione. A bleed≈3mm il taglio coincide.
  if (mode === 'full') {
    ctx.drawImage(img, 0, 0, iw, ih, x, y, cellW, cellH);
    return;
  }

  // Scarta la frangia esterna del PNG (1-3 px di antialias, più scura) dal
  // trim E dalle fasce. Su full-art chiare lasciava una riga scura sul taglio (mirror/
  // stretch); su bordi scuri si confondeva. Inset in px sorgente (~2 su 745).
  const inset = Math.min(3, Math.max(1, Math.round(iw / 370)));
  const sw0 = iw - 2 * inset;
  const sh0 = ih - 2 * inset;

  // Carta a misura di taglio (frangia esterna esclusa; aspect ≈ trim)
  ctx.drawImage(img, inset, inset, sw0, sh0, tx, ty, tw, th);
  if (b <= 0) return;

  if (mode === 'black') {
    // Anello nero attorno al trim (le bande alto/basso coprono anche gli angoli)
    ctx.fillStyle = '#000000';
    ctx.fillRect(x, y, cellW, b);              // alto (piena larghezza)
    ctx.fillRect(x, y + cellH - b, cellW, b);  // basso (piena larghezza)
    ctx.fillRect(x, ty, b, th);                // sinistra
    ctx.fillRect(x + cellW - b, ty, b, th);    // destra
    return;
  }

  if (mode === 'mirror') {
    // Larghezza/altezza (px sorgente) della fascia da specchiare (dentro l'inset)
    const bsw = Math.max(1, Math.min(sw0, Math.round((b * sw0) / tw)));
    const bsh = Math.max(1, Math.min(sh0, Math.round((b * sh0) / th)));
    // Sconfina ov px DENTRO il trim per fondere il giunto (copre la cucitura AA).
    const ov = 1;
    // Bordi. Sorgente da `inset`: il pixel al giunto è arte piena, non la frangia
    blit(ctx, img, inset, inset, sw0, bsh, tx, ty - b, tw, b + ov, false, true);                  // alto
    blit(ctx, img, inset, ih - inset - bsh, sw0, bsh, tx, ty + th - ov, tw, b + ov, false, true); // basso
    blit(ctx, img, inset, inset, bsw, sh0, tx - b, ty, b + ov, th, true, false);                  // sinistra
    blit(ctx, img, iw - inset - bsw, inset, bsw, sh0, tx + tw - ov, ty, b + ov, th, true, false); // destra
    // Angoli (sovrapposti di ov in entrambe le direzioni)
    blit(ctx, img, inset, inset, bsw, bsh, tx - b, ty - b, b + ov, b + ov, true, true);                                  // alto-sx
    blit(ctx, img, iw - inset - bsw, inset, bsw, bsh, tx + tw - ov, ty - b, b + ov, b + ov, true, true);                 // alto-dx
    blit(ctx, img, inset, ih - inset - bsh, bsw, bsh, tx - b, ty + th - ov, b + ov, b + ov, true, true);                 // basso-sx
    blit(ctx, img, iw - inset - bsw, ih - inset - bsh, bsw, bsh, tx + tw - ov, ty + th - ov, b + ov, b + ov, true, true);// basso-dx
    return;
  }

  // edge-stretch: riga/colonna appena DENTRO la frangia, stirata nell'abbondanza
  ctx.drawImage(img, inset, inset, sw0, 1, tx, ty - b, tw, b);            // alto
  ctx.drawImage(img, inset, ih - inset - 1, sw0, 1, tx, ty + th, tw, b);  // basso
  ctx.drawImage(img, inset, inset, 1, sh0, tx - b, ty, b, th);            // sinistra
  ctx.drawImage(img, iw - inset - 1, inset, 1, sh0, tx + tw, ty, b, th);  // destra
  // Angoli: pixel d'angolo (interno alla frangia) replicato
  ctx.drawImage(img, inset, inset, 1, 1, tx - b, ty - b, b, b);                     // alto-sx
  ctx.drawImage(img, iw - inset - 1, inset, 1, 1, tx + tw, ty - b, b, b);           // alto-dx
  ctx.drawImage(img, inset, ih - inset - 1, 1, 1, tx - b, ty + th, b, b);           // basso-sx
  ctx.drawImage(img, iw - inset - 1, ih - inset - 1, 1, 1, tx + tw, ty + th, b, b); // basso-dx
}

/**
 * Ridimensiona e comprime un'immagine su canvas, restituendo un dataURL JPEG.
 * Ridimensiona alle dimensioni esatte della cella PDF e comprime in JPEG 0.85
 * (riduzione tipica 5–10×). Con `bleedFill` la carta è disegnata a misura di
 * taglio e l'abbondanza è generata con edge-stretch; altrimenti object-fit cover.
 */
function compressImage(img, cellWmm, cellHmm, dpi, bleedMm, bleedMode, quality = 0.85) {
  const mmToPx = dpi / 25.4;
  const w = Math.round(cellWmm * mmToPx);
  const h = Math.round(cellHmm * mmToPx);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (bleedMode && bleedMode !== 'none') {
    // Sfondo nero dietro la carta: i PNG Scryfall hanno angoli arrotondati
    // trasparenti, su bianco lascerebbero tacche bianche negli angoli (trim e
    // abbondanza). Nero = standard di stampa, si fonde coi bordi neri/full-art.
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    drawCardWithBleed(ctx, img, 0, 0, w, h, Math.round(bleedMm * mmToPx), bleedMode);
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    // niente abbondanza: carta a misura di taglio, margine bleed lasciato vuoto
    // (stessa area trim delle altre modalità → nessun resize togliendo l'abbondanza)
    const b = Math.round(bleedMm * mmToPx);
    ctx.drawImage(img, b, b, w - 2 * b, h - 2 * b);
  }
  const url = canvas.toDataURL('image/jpeg', quality);
  canvas.width = canvas.height = 0; // memoria del canvas liberata subito: iOS ha un tetto, 100+ carte lo superano
  return url;
}

/**
 * Celle di stampa in ordine di foglio: { item, sheet, col, row }. Se almeno una carta ha il retro (item.back, stessa
 * forma di un item), dopo ogni foglio di fronti ne viene uno di retri con le colonne a specchio: stampato fronte/retro
 * (lato lungo se il foglio è verticale, corto se orizzontale) ogni retro cade dietro la sua carta. Le carte senza retro
 * lasciano la cella vuota; il foglio dei retri c'è anche se vuoto, così fronti e retri restano alternati.
 */
export function sheetCells(items, cols, rows) {
  const perPage = cols * rows;
  const duplex = items.some((it) => it.back);
  const cells = [];
  let sheet = 0;
  for (let start = 0; start < items.length; start += perPage) {
    const page = items.slice(start, start + perPage);
    page.forEach((item, p) => cells.push({ item, sheet, col: p % cols, row: Math.floor(p / cols) }));
    sheet++;
    if (!duplex) continue;
    page.forEach((item, p) => { if (item.back) cells.push({ item: item.back, sheet, col: cols - 1 - (p % cols), row: Math.floor(p / cols) }); });
    sheet++;
  }
  return { cells, sheets: sheet };
}

/** Lato da cui si gira il foglio per il fronte/retro: le colonne dei retri sono a specchio sull'asse verticale. */
export const duplexEdge = (orientation) => (orientation === 'landscape' ? 'short' : 'long');

/**
 * Costruisce il PDF RGB (byte). Le pagine PDF della coda le aggiunge pdf-lib alla fine, vettoriali.
 */
export async function buildPdfBytes(items, formatKey, bleedMm, dpi = 600, bleedStyle = 'auto', cardW = CARD_W, cardH = CARD_H, cropMarks = true, cropStyle = 'lines', cropColor = CROP_COLOR, customSheet = null, quality = 0.85, onProgress = null, signal = null) {
  if (!items || items.length === 0) throw new Error('No images selected.');

  const { cols, rows, cellW, cellH, pageW, pageH, orientation, offsetX, offsetY } = getGridInfo(formatKey, bleedMm, cardW, cardH, customSheet);

  if (cols === 0 || rows === 0) {
    throw new Error('The card size is too small for at least one image.');
  }

  // jsPDF caricato on-demand: tiene jspdf/html2canvas fuori dal bundle iniziale
  const { jsPDF } = await import('jspdf');

  const doc = new jsPDF({
    unit: 'mm',
    format: [pageW, pageH],
    orientation,
    compress: true, // abilita la compressione nel PDF output
  });

  const { cells, sheets } = sheetCells(items, cols, rows);
  const pdfCells = []; // celle delle pagine PDF: jsPDF le lascia vuote, le riempie pdf-lib alla fine
  let done = 0;

  for (const { item, sheet, col, row } of cells) {
    while (doc.getNumberOfPages() <= sheet) doc.addPage([pageW, pageH], orientation);
    const x = offsetX + col * cellW;
    const y = offsetY + row * cellH;

    // Abort cooperativo (l'utente ha premuto Annulla): esci con un errore tipizzato
    // che App riconosce per non mostrarlo come errore.
    if (signal?.aborted) throw new DOMException('Export canceled.', 'AbortError');

    const marks = cropMarks && cropMarkShapes(cropStyle, x, y, bleedMm, cropLimits(col, row, cols, rows, offsetX, offsetY, bleedMm), cardW, cardH);
    if (item.pdf) {
      pdfCells.push({ item, sheet, x, y, marks });
    } else {
      // Carica, ridimensiona e comprimi prima di passare a jsPDF
      const imgEl = await createImageBitmap(item.file).catch(() => { throw new Error(`Cannot load ${item.file.name}`); });
      const mode = resolveBleedMode(item.bleedMode, bleedStyle);
      const jpeg = compressImage(imgEl, cellW, cellH, dpi, bleedMm, mode, quality);
      imgEl.close();
      doc.addImage(jpeg, 'JPEG', x, y, cellW, cellH);
      if (marks) drawCropMarks(doc, marks, cropColor);
    }
    onProgress?.(++done, cells.length); // lati renderizzati finora (fronti e retri)
  }
  while (doc.getNumberOfPages() < sheets) doc.addPage([pageW, pageH], orientation); // ultimo foglio di retri vuoto

  const bytes = doc.output('arraybuffer');
  if (!pdfCells.length) return bytes;
  return stampPdfPages(bytes, pdfCells, { cardW, cardH, bleedMm, cellW, cellH, pageH, cropRgb: hexRgb(cropColor).map((v) => v / 255) });
}

/** Genera e scarica il PDF RGB (stessi argomenti di buildPdfBytes). */
export async function generatePDF(...args) {
  const bytes = await buildPdfBytes(...args);
  const ts = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
  await saveFile(`proxies_${args[1]}_${ts}.pdf`, new Blob([bytes], { type: 'application/pdf' }));
}

