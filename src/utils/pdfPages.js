/**
 * Pagine PDF nella stampa: ogni pagina di un PDF caricato è un elemento della coda, come una carta.
 * Import: pdf-lib legge i box della pagina (TrimBox = taglio, BleedBox = fin dove arriva l'abbondanza), pdf.js ne
 * disegna un JPEG per l'anteprima (solo schermo). Export: la pagina entra vettoriale (pdf-lib embedPages, un Form
 * XObject), col trim sulla carta e l'abbondanza del PDF fino al Bleed scelto; dove il PDF non arriva il foglio resta bianco.
 * pdf-lib e pdf.js si caricano solo qui dentro, al primo PDF (build legacy di pdf.js: quella moderna usa API che
 * Safari non ha ancora).
 */

export const MM_PT = 72 / 25.4; // punti per mm

// Box pdf-lib ({x, y, width, height}, a volte con gli angoli invertiti) → [x0, y0, x1, y1] ordinato, in pt.
const rect = ({ x, y, width, height }) => [Math.min(x, x + width), Math.min(y, y + height), Math.max(x, x + width), Math.max(y, y + height)];
const cut = (p, q) => [Math.max(p[0], q[0]), Math.max(p[1], q[1]), Math.min(p[2], q[2]), Math.min(p[3], q[3])];
const empty = (r) => r[2] - r[0] <= 0 || r[3] - r[1] <= 0;

/**
 * Box di una pagina pdf-lib in pt, nello spazio pagina (senza rotazione): box = dove si può disegnare
 * (BleedBox ∩ CropBox ∩ MediaBox), trim = TrimBox dentro il box (senza TrimBox pdf-lib dà il CropBox; un TrimBox
 * fuori dal box vale il box intero). rotate = /Rotate in 0/90/180/270. null se la pagina non ha area.
 */
export function pdfPageGeometry(page) {
  const box = cut(cut(rect(page.getBleedBox()), rect(page.getCropBox())), rect(page.getMediaBox()));
  if (empty(box)) return null;
  const trim = cut(rect(page.getTrimBox()), box);
  const rotate = (((Math.round(page.getRotation().angle / 90) * 90) % 360) + 360) % 360;
  return { rotate, trim: empty(trim) ? box : trim, box };
}

/** Misura del taglio in mm come la si vede (ruotata), [w, h]. */
export function pdfTrimMm({ trim, rotate }) {
  const w = (trim[2] - trim[0]) / MM_PT;
  const h = (trim[3] - trim[1]) / MM_PT;
  return rotate % 180 ? [h, w] : [w, h];
}

/** Abbondanza già nel PDF, in mm: il lato più corto fra trim e box. */
export const pdfBleedMm = ({ trim, box }) => Math.min(trim[0] - box[0], trim[1] - box[1], box[2] - trim[2], box[3] - trim[3]) / MM_PT;

/**
 * Pagina nella cella: s = il trim dentro la carta (contain: 1 quando la carta ha la misura della pagina), bbox = il
 * trim più bleedMm/s per lato nello spazio pagina, tagliato al box del PDF. Uguale per export e anteprima.
 */
export function pdfCellPlacement(pdf, cardW, cardH, bleedMm) {
  const [tw, th] = pdfTrimMm(pdf);
  const s = Math.min(cardW / tw, cardH / th);
  const e = (bleedMm / s) * MM_PT;
  const [t0, t1, t2, t3] = pdf.trim;
  const [b0, b1, b2, b3] = pdf.box;
  return { s, bbox: { left: Math.max(b0, t0 - e), bottom: Math.max(b1, t1 - e), right: Math.min(b2, t2 + e), top: Math.min(b3, t3 + e) } };
}

// /Rotate (oraria, come la mostra un lettore) come [a, b, c, d] di una matrice PDF.
const ROT = { 0: [1, 0, 0, 1], 90: [0, -1, 1, 0], 180: [-1, 0, 0, -1], 270: [0, 1, -1, 0] };

/**
 * Matrice PDF che porta il Form XObject della pagina (origine = angolo in basso a sinistra del bbox) sul foglio:
 * centro del trim sul centro della carta (X, Y in pt dal basso a sinistra del foglio), scala s, rotazione della pagina.
 */
export function pdfCellMatrix(pdf, { s, bbox }, X, Y) {
  const [a, b, c, d] = ROT[pdf.rotate];
  const ux = (pdf.trim[0] + pdf.trim[2]) / 2 - bbox.left;
  const uy = (pdf.trim[1] + pdf.trim[3]) / 2 - bbox.bottom;
  return [s * a, s * b, s * c, s * d, X - s * (a * ux + c * uy), Y - s * (b * ux + d * uy)];
}

/**
 * Anteprima su canvas: lo stesso riquadro dell'export preso dal JPEG della pagina. pdf.view = trasformazione di
 * pdf.js dalla pagina (pt) ai px del JPEG, rotazione compresa; centro del trim in (cx, cy) px; scale = px per mm.
 */
export function drawPdfPage(ctx, img, pdf, cx, cy, scale, cardW, cardH, bleedMm) {
  const { s, bbox } = pdfCellPlacement(pdf, cardW, cardH, bleedMm);
  const [a, b, c, d, e, f] = pdf.view;
  const T = (x, y) => [a * x + c * y + e, b * x + d * y + f];
  const [x0, y0] = T(bbox.left, bbox.bottom);
  const [x1, y1] = T(bbox.right, bbox.top);
  const [mx, my] = T((pdf.trim[0] + pdf.trim[2]) / 2, (pdf.trim[1] + pdf.trim[3]) / 2);
  const r = (s * scale) / (Math.hypot(a, b) * MM_PT); // px del foglio per px del JPEG
  const sx = Math.min(x0, x1);
  const sy = Math.min(y0, y1);
  const sw = Math.abs(x1 - x0);
  const sh = Math.abs(y1 - y0);
  ctx.drawImage(img, sx, sy, sw, sh, cx + (sx - mx) * r, cy + (sy - my) * r, sw * r, sh * r);
}

/**
 * Legge un PDF: una voce per pagina, { file: JPEG dell'anteprima, pdf: { src: Blob del PDF, key, page, rotate, trim, box, view } }.
 * Le pagine senza contenuto (bianche) si saltano. onPage(fatte, totale) per l'avanzamento.
 */
export async function readPdfFile(file, onPage) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Copia in memoria per l'export: il File punta al disco, e se l'originale cambia dopo l'import Chrome non lo legge più.
  const src = new Blob([bytes], { type: 'application/pdf' });
  const [{ PDFDocument }, pdfjs, { default: workerSrc }] = await Promise.all([
    import('pdf-lib'), import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  let doc;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    throw new Error(/encrypt/i.test(e?.message) ? `${file.name} is password-protected. Save a copy without protection, then add that.` : `${file.name} is not a readable PDF.`);
  }
  const geo = doc.getPages().map((p) => (p.node.Contents() ? pdfPageGeometry(p) : null));
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  const task = pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 });
  const base = file.name.replace(/\.pdf$/i, '');
  const key = `${file.name}-${Date.now()}-${Math.random()}`; // stessa pagina = stesso XObject nell'export
  const out = [];
  try {
    const pdf = await task.promise;
    for (let i = 0; i < geo.length; i++) {
      onPage?.(i, geo.length);
      if (!geo[i]) continue;
      const page = await pdf.getPage(i + 1);
      // ~10 px per mm (254 DPI), al massimo 2000 px sul lato lungo: nitido sul foglio dell'anteprima, leggero in memoria.
      const { width, height } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(10 / MM_PT, 2000 / Math.max(width, height)) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      // Come in stampa: senza annotazioni (link, campi), che l'export non porta.
      await page.render({ canvas, viewport, intent: 'print', annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
      canvas.width = canvas.height = 0;
      page.cleanup();
      if (!blob) throw new Error(`Could not draw page ${i + 1} of ${file.name}.`);
      out.push({
        file: new File([blob], `${base}${geo.length > 1 ? ` p${i + 1}` : ''}.jpg`, { type: 'image/jpeg' }),
        pdf: { src, key: `${key}:${i}`, page: i, ...geo[i], view: [...viewport.transform] },
      });
    }
  } finally {
    await task.destroy();
  }
  return out;
}

/**
 * Incorpora in doc (pdf-lib) le pagine PDF di items: una volta per pagina, le risorse di un file copiate una volta.
 * Ritorna key → draw(page, X, Y), che disegna la pagina col centro del trim in X, Y pt (dal basso a sinistra).
 */
export async function embedPdfPages(doc, items, cardW, cardH, bleedMm) {
  const { PDFDocument, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = await import('pdf-lib');
  const bySrc = new Map();
  const seen = new Set();
  for (const { pdf } of items) {
    if (!pdf || seen.has(pdf.key)) continue;
    seen.add(pdf.key);
    bySrc.set(pdf.src, [...(bySrc.get(pdf.src) || []), pdf]);
  }
  const draws = new Map();
  for (const [src, pdfs] of bySrc) {
    const srcDoc = await PDFDocument.load(await src.arrayBuffer(), { updateMetadata: false });
    const places = pdfs.map((p) => pdfCellPlacement(p, cardW, cardH, bleedMm));
    const embedded = await doc.embedPages(pdfs.map((p) => srcDoc.getPage(p.page)), places.map((p) => p.bbox));
    pdfs.forEach((p, i) => draws.set(p.key, (page, X, Y) => page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(...pdfCellMatrix(p, places[i], X, Y)),
      drawObject(page.node.newXObject('Pdf', embedded[i].ref)),
      popGraphicsState(),
    )));
  }
  return draws;
}

/** Crocini (cropMarkShapes, mm dall'alto a sinistra) su una pagina pdf-lib (pt dal basso a sinistra), colore pdf-lib. */
export function drawCropMarksPdf(page, { segs, dots }, color, pageHpt) {
  const thickness = 0.15 * MM_PT;
  const P = (xmm, ymmTop) => ({ x: xmm * MM_PT, y: pageHpt - ymmTop * MM_PT });
  for (const [x1, y1, x2, y2] of segs) page.drawLine({ start: P(x1, y1), end: P(x2, y2), thickness, color });
  for (const [x, y, rad] of dots) page.drawCircle({ ...P(x, y), size: rad * MM_PT, color });
}

/**
 * Export RGB: jsPDF ha lasciato vuote le celle delle pagine PDF; pdf-lib ci mette le pagine vettoriali e sopra i loro
 * crocini. cells: [{ item, sheet, x, y, marks }] (mm dall'alto a sinistra), cropRgb = colore dei crocini 0..1.
 */
export async function stampPdfPages(bytes, cells, { cardW, cardH, bleedMm, cellW, cellH, pageH, cropRgb }) {
  const { PDFDocument, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const draws = await embedPdfPages(doc, cells.map((c) => c.item), cardW, cardH, bleedMm);
  const pageHpt = pageH * MM_PT;
  const color = rgb(...cropRgb);
  for (const c of cells) {
    const page = doc.getPage(c.sheet);
    draws.get(c.item.pdf.key)(page, (c.x + cellW / 2) * MM_PT, pageHpt - (c.y + cellH / 2) * MM_PT);
    if (c.marks) drawCropMarksPdf(page, c.marks, color, pageHpt);
  }
  return doc.save();
}
