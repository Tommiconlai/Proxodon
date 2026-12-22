/**
 * PDF Generator CMYK / PDF-X-1a, Proxodon
 *
 * Esportatore di stampa CMYK, additivo e separato dal path jsPDF (RGB/schermo),
 * che resta intatto. Produce un PDF/X-1a:2003: ogni carta è un'immagine
 * DeviceCMYK (raw FlateDecode, lossless), con UN profilo ICC incorporato come
 * OutputIntent. Niente RGB/ICCBased/trasparenza nel contenuto.
 *
 * Geometria riusata da pdfGenerator.js (getGridInfo/cropMarkShapes/drawCardWithBleed):
 * è pura matematica di layout, indipendente dallo spazio colore.
 *
 * Le pagine PDF della coda entrano vettoriali, con i loro colori (pdfPages.js): con loro il file non si dichiara PDF/X-1a.
 *
 * v1 = solo arte RGB (Scryfall/upload RGB) -> CMYK via lcms (profilo tipografia).
 * I file già CMYK nativi (senza canvas) sono Fase 2, non ancora gestiti.
 *
 * pdf-lib e lcms-wasm sono importati on-demand qui dentro: questo modulo è a sua
 * volta caricato con dynamic import() dall'handler di generazione, così il bundle
 * iniziale (utenti RGB) non li include.
 */

import { getGridInfo, cropLimits, cropMarkShapes, hexRgb, CROP_COLOR, resolveBleedMode, drawCardWithBleed, CARD_W, CARD_H, sheetCells } from './pdfGenerator.js';
import { isCmykJpeg, cmykCellBuffer } from './cmykRaster.js';
import { decodeCMYK } from './vendor/jpegCmykDecoder.js';
import { saveFile } from './download.js';
import { embedPdfPages, drawCropMarksPdf, MM_PT as MM_TO_PT } from './pdfPages.js';

/**
 * Renderizza una carta (cella intera trim+bleed) su canvas RGB e ne ritorna il
 * buffer RGBA + dimensioni px. Stessa pipeline del path RGB (sfondo nero dietro
 * i PNG con angoli trasparenti; abbondanza generata da drawCardWithBleed).
 */
function renderCellRGBA(img, cellWmm, cellHmm, dpi, bleedMm, bleedMode) {
  const mmToPx = dpi / 25.4;
  const w = Math.max(1, Math.round(cellWmm * mmToPx));
  const h = Math.max(1, Math.round(cellHmm * mmToPx));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (bleedMode && bleedMode !== 'none') {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    drawCardWithBleed(ctx, img, 0, 0, w, h, Math.round(bleedMm * mmToPx), bleedMode);
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    const b = Math.round(bleedMm * mmToPx);
    ctx.drawImage(img, b, b, w - 2 * b, h - 2 * b);
  }
  const { data } = ctx.getImageData(0, 0, w, h); // copia: il canvas si può liberare
  canvas.width = canvas.height = 0; // memoria del canvas liberata subito: iOS ha un tetto, 100+ carte lo superano
  return { data, w, h };
}

/**
 * Colore dei crocini in CMYK con il nero estratto per primo: i grigi (default) vanno su una sola lastra, la K.
 */
function cropCmyk(cmyk, hex) {
  const [r, g, b] = hexRgb(hex).map((v) => v / 255);
  const k = 1 - Math.max(r, g, b);
  return k >= 1 ? cmyk(0, 0, 0, 1) : cmyk((1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k);
}

/**
 * Genera e scarica un PDF/X-1a CMYK.
 * Firma allineata a generatePDF + (iccBytes, iccName, intentKey).
 * iccBytes: Uint8Array del profilo CMYK della tipografia (obbligatorio).
 */
export async function buildCmykPdfBytes(items, formatKey, bleedMm, dpi = 300, bleedStyle = 'auto', cardW = CARD_W, cardH = CARD_H, cropMarks = true, cropStyle = 'lines', cropColor = CROP_COLOR, customSheet = null, iccBytes = null, iccName = 'CMYK', intentKey = 'relative', condition = null, onProgress = null, signal = null) {
  if (!items || items.length === 0) throw new Error('No images selected.');
  if (!iccBytes || !iccBytes.length) throw new Error('Load the print shop ICC profile first.');

  const { cols, rows, cellW, cellH, pageW, pageH, offsetX, offsetY } = getGridInfo(formatKey, bleedMm, cardW, cardH, customSheet);
  if (cols === 0 || rows === 0) throw new Error('The card size is too small for at least one image.');
  // Fronti e, se ci sono, fogli di retri a specchio (sheetCells): i retri hanno la forma di un item.
  const { cells, sheets } = sheetCells(items, cols, rows);

  // Caricati on-demand: tengono pdf-lib + lcms/WASM fuori dal bundle iniziale.
  const [pdfLib, engine] = await Promise.all([import('pdf-lib'), import('./cmykEngine.js')]);
  const { PDFDocument, PDFName, PDFString, PDFHexString, cmyk, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = pdfLib;

  // Convertitore RGB→CMYK (lcms) creato solo se serve: un set di soli file CMYK
  // nativi non carica il WASM.
  let conv = null;
  const getConv = async () => conv || (conv = await engine.makeRgbToCmyk(iccBytes, intentKey));

  const doc = await PDFDocument.create();

  // Info dict (PDF/X-1a). Date passate dal chiamante o ora.
  const now = new Date();
  doc.setTitle('Proxodon');
  doc.setCreator('Proxodon');
  doc.setProducer('Proxodon');
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  const info = doc.getInfoDict();
  // Con pagine PDF dentro (colori, font e trasparenze loro, mai controllati) il file non si dichiara PDF/X-1a.
  const hasPdf = cells.some((c) => c.item.pdf);
  if (!hasPdf) info.set(PDFName.of('GTS_PDFXVersion'), PDFString.of('PDF/X-1a:2003'));
  info.set(PDFName.of('Trapped'), PDFName.of('False')); // /False (mai /Unknown)
  // ID del file nel trailer, obbligatorio in PDF/X (pdf-lib non lo scrive): due volte lo stesso, 16 byte a caso.
  // GTS_PDFXConformance no: nel registro CGATS vale solo per le versioni 2001, per la 2003 basta GTS_PDFXVersion.
  const fileId = PDFHexString.of([...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''));
  doc.context.trailerInfo.ID = doc.context.obj([fileId, fileId]);

  // OutputIntent + ICC incorporato (l'unico ICC del documento, /N 4 = CMYK).
  const iccStream = doc.context.flateStream(iccBytes, { N: 4 });
  const iccRef = doc.context.register(iccStream);
  // OutputConditionIdentifier = sigla della condizione (es. FOGRA39) se nota,
  // altrimenti 'CUSTOM'. Info = descrizione leggibile del profilo.
  const condId = (condition || 'CUSTOM').slice(0, 64);
  const infoStr = (iccName || condId).slice(0, 128);
  const outputIntent = doc.context.obj({
    Type: 'OutputIntent',
    S: 'GTS_PDFX',
    OutputConditionIdentifier: PDFString.of(condId),
    Info: PDFString.of(infoStr),
    RegistryName: PDFString.of('http://www.color.org'),
    DestOutputProfile: iccRef,
  });
  doc.catalog.set(PDFName.of('OutputIntents'), doc.context.obj([outputIntent]));

  const markColor = cropCmyk(cmyk, cropColor);
  // Pagine PDF della coda: incorporate una volta, vettoriali e con i loro colori (non convertiti).
  const pdfDraw = hasPdf ? await embedPdfPages(doc, cells.map((c) => c.item), cardW, cardH, bleedMm) : null;
  const pageWpt = pageW * MM_TO_PT;
  const pageHpt = pageH * MM_TO_PT;

  // Copie della stessa carta (stessi byte, stesso abbondamento): convertite e incorporate una volta, poi lo stesso
  // XObject (30 Forest = un flusso, non 30). Chiave = SHA-1 dei byte, che si leggono comunque per il JPEG CMYK.
  const embedded = new Map();
  const pages = [];
  const addSheet = () => {
    const page = doc.addPage([pageWpt, pageHpt]);
    // TrimBox = BleedBox = MediaBox = foglio (l'abbondanza per-carta è gestita
    // dai crocini interni, non dai box pagina). TrimBox ⊆ BleedBox ⊆ MediaBox.
    page.node.set(PDFName.of('TrimBox'), doc.context.obj([0, 0, pageWpt, pageHpt]));
    page.node.set(PDFName.of('BleedBox'), doc.context.obj([0, 0, pageWpt, pageHpt]));
    pages.push(page);
  };
  let done = 0;

  try {
    for (const { item, sheet, col, row } of cells) {
      while (pages.length <= sheet) addSheet();
      const page = pages[sheet];
      const xmm = offsetX + col * cellW;
      const ymm = offsetY + row * cellH; // dall'alto

      if (signal?.aborted) { throw new DOMException('Export canceled.', 'AbortError'); }

      if (item.pdf) {
        // Pagina PDF: vettoriale, centro del trim sul centro della cella.
        pdfDraw.get(item.pdf.key)(page, (xmm + cellW / 2) * MM_TO_PT, pageHpt - (ymm + cellH / 2) * MM_TO_PT);
      } else {
        const mode = resolveBleedMode(item.bleedMode, bleedStyle);

        // Routing per spazio colore (Fase 2): JPEG CMYK nativo → canali grezzi,
        // niente conversione (numeri preservati); tutto il resto → RGB su canvas + lcms.
        const raw = new Uint8Array(await item.file.arrayBuffer());
        const key = `${mode}|${new Uint8Array(await crypto.subtle.digest('SHA-1', raw)).join(',')}`;
        let imgRef = embedded.get(key);
        if (!imgRef) {
          let cmykBytes, w, h;
          if (isCmykJpeg(raw)) {
            const dec = decodeCMYK(raw); // {width,height,data} DeviceCMYK (0=no ink)
            const cell = cmykCellBuffer(dec, cardW, cardH, bleedMm, mode);
            cmykBytes = cell.data; w = cell.w; h = cell.h;
          } else {
            const imgEl = await createImageBitmap(item.file).catch(() => { throw new Error(`Cannot load ${item.file.name}`); });
            const cell = renderCellRGBA(imgEl, cellW, cellH, dpi, bleedMm, mode);
            imgEl.close();
            cmykBytes = (await getConv()).convert(cell.data, cell.w * cell.h); // RGBA → CMYK 8-bit
            w = cell.w; h = cell.h;
          }

          const imgStream = doc.context.flateStream(cmykBytes, {
            Type: 'XObject',
            Subtype: 'Image',
            Width: w,
            Height: h,
            ColorSpace: 'DeviceCMYK',
            BitsPerComponent: 8,
          });
          imgRef = doc.context.register(imgStream);
          embedded.set(key, imgRef);
        }
        const name = page.node.newXObject('Im', imgRef);

        // Posiziona: angolo basso-sx della cella in pt; matrice = scala cella.
        const xPt = xmm * MM_TO_PT;
        const yPt = pageHpt - (ymm + cellH) * MM_TO_PT;
        page.pushOperators(
          pushGraphicsState(),
          concatTransformationMatrix(cellW * MM_TO_PT, 0, 0, cellH * MM_TO_PT, xPt, yPt),
          drawObject(name),
          popGraphicsState(),
        );
      }

      if (cropMarks) {
        const limits = cropLimits(col, row, cols, rows, offsetX, offsetY, bleedMm);
        drawCropMarksPdf(page, cropMarkShapes(cropStyle, xmm, ymm, bleedMm, limits, cardW, cardH), markColor, pageHpt);
      }

      onProgress?.(++done, cells.length); // lati renderizzati finora (fronti e retri)
    }
    while (pages.length < sheets) addSheet(); // ultimo foglio di retri vuoto
  } finally {
    if (conv) conv.close(); // anche su errore (immagine illeggibile, annulla): libera la memoria WASM
  }

  // useObjectStreams:false → tabella xref classica + oggetti in chiaro: gli
  // object/xref stream sono feature PDF 1.5+, VIETATE in PDF/X-1a:2003 (PDF 1.4).
  const bytes = await doc.save({ useObjectStreams: false });
  // pdf-lib hardcoda l'header a "%PDF-1.7" (nessuna API per cambiarlo); PDF/X-1a:2003
  // richiede 1.4. Non usiamo feature >1.4, quindi correggiamo il solo byte minor (non con pagine PDF: possono averne).
  if (!hasPdf && bytes[0] === 0x25 && bytes[5] === 0x31 && bytes[6] === 0x2e) bytes[7] = 0x34; // "%PDF-1.x" → "1.4"

  return { bytes, ts: now.toISOString().slice(0, 16).replace('T', '_').replace(':', '-') };
}

/** Genera e scarica il PDF/X-1a CMYK. */
export async function generatePDFCmyk(...args) {
  const { bytes, ts } = await buildCmykPdfBytes(...args);
  const formatKey = args[1];
  await saveFile(`proxies_CMYK_${formatKey}_${ts}.pdf`, new Blob([bytes], { type: 'application/pdf' }));
}
