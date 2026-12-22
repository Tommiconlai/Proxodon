import { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react';
import './index.css';
import { useDropzone } from 'react-dropzone';
import PageSettings from './components/PageSettings';
import PagePreview from './components/PagePreview';
import ScryfallImportModal from './components/ScryfallImportModal';
import MpcImportModal from './components/MpcImportModal';
import ArtPickerModal from './components/ArtPickerModal';
import { upscaleFile, canUpscale, loadUpscaler, upscalerReady, upscaleRate, saveUpscaleRate, MODEL_LOAD_MS, formatEta } from './utils/upscale';
import CookieBanner from './components/CookieBanner';
import ExportProgress from './components/ExportProgress';
import Toast from './components/Toast';
import { getSettings, lsGet, lsSet } from './utils/settings';
import MobileLayout from './components/MobileLayout';
import { useIsMobile } from './hooks/useIsMobile';
import { generatePDF, getGridInfo, PAPER_FORMATS, nextBleedMode, CROP_STYLES, CROP_COLOR, clampBleed } from './utils/pdfGenerator';
import { readPdfFile, pdfTrimMm, pdfBleedMm } from './utils/pdfPages';
import { DEFAULT_PROFILE_ID, UPLOAD_ID, getProfileMeta, loadBundledProfileBytes } from './utils/iccProfiles';
import { fetchScryfallImages } from './utils/scryfall';
import { IconFile, IconAlert, IconDownload, IconImage, IconPlus, IconX, Wordmark } from './components/icons';
import NavTabs from './components/NavTabs';
import ErrorBoundary from './components/ErrorBoundary';
import { useHashRoute, navigate } from './hooks/useHashRoute';
import { stopTutorial, useTutorial } from './tutorial/control';
import HelpTour from './tutorial/HelpTour';
import { HelpAbout } from './components/CreditsPanel';
import TokenHelp from './tokens/TokenHelp';

// Area mazzi caricata solo quando serve (porta con sé Firebase): la stampa resta leggera.
const DecksView = lazy(() => import('./decks/DecksView'));
const HeaderAccount = lazy(() => import('./decks/AccountMenu').then((m) => ({ default: m.HeaderAccount })));
// Tutorial guidato (dal ? di ogni pagina): demo della stampa, della pagina mazzi aperta o di Tokens, caricato al primo avvio.
const PrintTour = lazy(() => import('./tutorial/PrintTour'));
const DeckTour = lazy(() => import('./tutorial/DeckTour'));
const TokenTour = lazy(() => import('./tutorial/TokenTour'));
const TokensPage = lazy(() => import('./tokens/TokensPage'));

// Object URL di una carta: il fronte e, se ha il retro, quello del retro (ognuno il suo, liberati con la carta).
const itemUrls = (it) => (it.back ? [it.preview, it.back.preview] : [it.preview]);
// Un lato come retro: la carta senza id e senza retro (tiene w, colorKind, nome: servono se torna una carta a sé), con un
// object URL nuovo.
const sideOf = (it) => {
  const { id: _id, back: _back, ...side } = it;
  return { ...side, preview: URL.createObjectURL(it.file) };
};

// Lettura numerica da localStorage con default (null/NaN → default, 0 valido).
const readNum = (k, d) => {
  const s = lsGet(k);
  const v = Number(s);
  return s !== null && Number.isFinite(v) ? v : d;
};

export default function App() {
  const [images, setImages] = useState([]);
  const [formatKey, setFormatKey] = useState(() => {
    const s = lsGet('ip:format');
    return s && (PAPER_FORMATS[s] || s === 'custom') ? s : 'A3';
  });
  const [bleedMm, setBleedMm] = useState(() => clampBleed(readNum('ip:bleed', 2)));
  const [bleedStyle, setBleedStyle] = useState(() => lsGet('ip:bleedStyle') || 'auto'); // auto | mirror | stretch | black
  const [dpi, setDpi] = useState(() => readNum('ip:dpi', 600));
  // Qualità JPEG dell'export RGB (0.5–1.0). Più bassa = più compressione, file più piccolo.
  // Non si applica al CMYK (FlateDecode lossless).
  const [quality, setQuality] = useState(() => { const q = readNum('ip:quality', 0.85); return q >= 0.3 && q <= 1 ? q : 0.85; });
  const [cardType, setCardType] = useState(() => lsGet('ip:cardType') || 'mtg');
  const [cardW, setCardW] = useState(() => readNum('ip:cardW', 63) || 63);
  const [cardH, setCardH] = useState(() => readNum('ip:cardH', 88) || 88);
  const [cropMarks, setCropMarks] = useState(() => lsGet('ip:cropMarks') !== '0'); // default on
  const [cropStyle, setCropStyle] = useState(() => { const v = lsGet('ip:cropStyle'); return CROP_STYLES.some((o) => o.value === v) ? v : 'lines'; });
  const [cropColor, setCropColor] = useState(() => { const v = lsGet('ip:cropColor'); return /^#[0-9a-f]{6}$/i.test(v || '') ? v : CROP_COLOR; });
  const [sheetUnit, setSheetUnit] = useState(() => (lsGet('ip:sheetUnit') === 'in' ? 'in' : 'mm'));
  const [sheetW, setSheetW] = useState(() => readNum('ip:sheetW', 210) || 210);
  const [sheetH, setSheetH] = useState(() => readNum('ip:sheetH', 297) || 297);
  // Output: 'rgb' (jsPDF, schermo) | 'cmyk' (PDF/X-1a, stampa). Il profilo ICC NON
  // è persistito (binario; si ri-carica a sessione, come le immagini).
  const [colorMode, setColorMode] = useState(() => (lsGet('ip:colorMode') === 'cmyk' ? 'cmyk' : 'rgb'));
  const [renderIntent, setRenderIntent] = useState(() => (lsGet('ip:renderIntent') === 'perceptual' ? 'perceptual' : 'relative'));
  // Profilo CMYK: id incluso ('fogra39'…) o 'upload'. Persistito (solo l'id).
  const [iccProfileId, setIccProfileId] = useState(() => {
    const v = lsGet('ip:iccProfileId');
    return v === UPLOAD_ID || getProfileMeta(v) ? v : DEFAULT_PROFILE_ID;
  });
  const [uploadedIcc, setUploadedIcc] = useState(null); // { bytes, name } profilo caricato (non persistito)
  const [loading, setLoading] = useState(false);
  const [genProgress, setGenProgress] = useState(null); // { done, total } durante l'export PDF
  const genAbortRef = useRef(null); // AbortController dell'export in corso (per Annulla)
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null); // feedback transitorio { kind:'success'|'error', msg }
  const [upscaling, setUpscaling] = useState(false); // upscale AI in corso (uno alla volta)
  const upscaleAbortRef = useRef(null); // AbortController dell'upscale in corso (Stop nelle impostazioni)
  const [importOpen, setImportOpen] = useState(false);
  const [mpcOpen, setMpcOpen] = useState(false); // import da file XML MPCFill
  const [addMenuOpen, setAddMenuOpen] = useState(false); // menu "+" in sidebar (carica file / Scryfall)
  const [helpOpen, setHelpOpen] = useState(false); // tooltip "?" header (apri al click, non hover)
  const [headerSlot, setHeaderSlot] = useState(null); // header, area mazzi: avatar e ? dell'editor
  const [editingIds, setEditingIds] = useState(null); // carte (stessa carta) di cui cambiare l'art
  // Foglio personalizzato in mm (sheetW/H sono nell'unità scelta: mm o inch).
  const customSheet = formatKey === 'custom'
    ? (sheetUnit === 'in' ? [sheetW * 25.4, sheetH * 25.4] : [sheetW, sheetH])
    : null;
  const { perPage } = getGridInfo(formatKey, bleedMm, cardW, cardH, customSheet);
  const editing = editingIds ? images.find(i => i.id === editingIds[0]) : null;

  // Persiste i settaggi (non le immagini: sono blob, si re-importano in 1 click).
  useEffect(() => {
    lsSet('ip:format', formatKey);
    lsSet('ip:bleed', String(bleedMm));
    lsSet('ip:bleedStyle', bleedStyle);
    lsSet('ip:dpi', String(dpi));
    lsSet('ip:quality', String(quality));
    lsSet('ip:cardType', cardType);
    lsSet('ip:cardW', String(cardW));
    lsSet('ip:cardH', String(cardH));
    lsSet('ip:cropMarks', cropMarks ? '1' : '0');
    lsSet('ip:cropStyle', cropStyle);
    lsSet('ip:cropColor', cropColor);
    lsSet('ip:sheetUnit', sheetUnit);
    lsSet('ip:sheetW', String(sheetW));
    lsSet('ip:sheetH', String(sheetH));
    lsSet('ip:colorMode', colorMode);
    lsSet('ip:renderIntent', renderIntent);
    lsSet('ip:iccProfileId', iccProfileId);
  }, [formatKey, bleedMm, bleedStyle, dpi, quality, cardType, cardW, cardH, cropMarks, cropStyle, cropColor, sheetUnit, sheetW, sheetH, colorMode, renderIntent, iccProfileId]);

  // Revoca gli object URL residui allo smontaggio (evita leak di memoria).
  // imagesRef tiene il riferimento aggiornato senza ri-registrare l'effect.
  const imagesRef = useRef(images);
  imagesRef.current = images;
  // URL di carte rimosse con revoke DIFFERITO (finestra Undo): se l'utente chiude/
  // ricarica entro i 5.3s, il timer non scatta → vanno revocati anche questi allo unmount.
  const pendingRevokesRef = useRef(new Set());
  useEffect(() => () => {
    imagesRef.current.forEach(i => itemUrls(i).forEach(u => URL.revokeObjectURL(u)));
    pendingRevokesRef.current.forEach(url => URL.revokeObjectURL(url));
  }, []);

  // Chiude il menu "+" della sidebar al click fuori o con Esc (stesso contratto degli overlay)
  const addMenuRef = useRef(null);
  useEffect(() => {
    if (!addMenuOpen) return;
    const onDoc = (e) => { if (addMenuRef.current && !addMenuRef.current.contains(e.target)) setAddMenuOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setAddMenuOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [addMenuOpen]);

  // Auto-chiusura del toast (tap per chiudere prima). I toast con azione (es. Undo)
  // restano più a lungo, allineati alla finestra di annullamento (revoke a 5.3s).
  useEffect(() => {
    if (!toast || toast.kind === 'progress') return; // l'avanzamento resta finché non finisce
    const t = setTimeout(() => setToast(null), toast.action ? 5000 : 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // Le immagini NON sono persistite (blob revocati allo unmount): avvisa prima di
  // ricaricare/chiudere se c'è un lavoro in corso, così non si perde un'impaginazione.
  useEffect(() => {
    if (images.length === 0) return;
    const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [images.length]);

  // Chiude il tooltip "?" al click fuori o con Esc
  const helpRef = useRef(null);
  useEffect(() => {
    if (!helpOpen) return;
    // Credits e Privacy aperti da qui stanno nel body: un click dentro non chiude (smonterebbe il pannello).
    const onDoc = (e) => { if (helpRef.current && !helpRef.current.contains(e.target) && !e.target.closest('.modal-overlay')) setHelpOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setHelpOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [helpOpen]);

  // Crea gli item immagine. entries: [{file, bleedMode}]. pdf = pagina di un PDF (file è solo il JPEG dell'anteprima).
  const addItems = (entries) => {
    const newItems = entries.map(({ file, bleedMode, name, set, collector, primary, pdf }) => ({
      file,
      preview: URL.createObjectURL(file),
      id: `${file.name}-${Date.now()}-${Math.random()}`,
      bleedMode: bleedMode || 'none', // 'stretch'/'mirror' per Scryfall, 'none' per upload
      name, set, collector, primary,  // metadati Scryfall per il salvataggio (undefined sugli upload manuali)
      pdf,
    }));
    setImages(prev => [...prev, ...newItems]);
    setError(null);
    // Le pagine PDF vanno in stampa vettoriali: niente larghezza in px (avviso bassa risoluzione, upscale) né profilo CMYK.
    const rasters = newItems.filter((it) => !it.pdf);
    // Decodifica la larghezza nativa (per l'avviso bassa risoluzione vs DPI scelto)
    rasters.forEach((it) => {
      const probe = new Image();
      probe.onload = () => setImages(prev => prev.map(p => (p.id === it.id ? { ...p, w: probe.naturalWidth } : p)));
      probe.src = it.preview;
    });
    // §2: per i JPEG CMYK nativi, leggi il profilo incorporato (APP2) una volta sola
    // qui in add, per l'avviso "profilo diverso dalla destinazione" nell'export CMYK.
    rasters.forEach((it) => {
      (async () => {
        try {
          // Prima i 2 byte di testa: solo un JPEG (FF D8) può essere CMYK, un PNG non si legge tutto.
          const head = new Uint8Array(await it.file.slice(0, 2).arrayBuffer());
          if (head[0] !== 0xff || head[1] !== 0xd8) return;
          const raw = new Uint8Array(await it.file.arrayBuffer());
          const { isCmykJpeg, extractIccFromJpeg } = await import('./utils/cmykRaster');
          if (!isCmykJpeg(raw)) return;
          let embeddedIccName = null;
          const icc = extractIccFromJpeg(raw);
          if (icc) {
            const { readProfileInfo } = await import('./utils/cmykEngine');
            embeddedIccName = (await readProfileInfo(icc)).name || null;
          }
          setImages(prev => prev.map(p => (p.id === it.id ? { ...p, colorKind: 'cmyk', embeddedIccName } : p)));
        } catch { /* non bloccante */ }
      })();
    });
  };

  // Upload manuali (drag&drop / file picker): nessuna abbondanza generata (carta a misura di taglio).
  // Per le carte già al vivo: Bleed style → "Bleed in art", o il toggle per-carta.
  // I PDF: una voce per pagina, e la carta prende la misura di taglio della prima pagina (le altre, se diverse,
  // ci stanno dentro in proporzione). L'abbondanza è quella del PDF, fino al Bleed scelto.
  const handleImagesAdded = async (files) => {
    const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    const imgs = files.filter((f) => !isPdf(f));
    if (imgs.length) addItems(imgs.map(file => ({ file, bleedMode: 'none' })));
    const pages = [];
    const failed = [];
    for (const f of files.filter(isPdf)) {
      try {
        pages.push(...await readPdfFile(f, (i, n) => setToast({ kind: 'progress', msg: `Reading ${f.name}${n > 1 ? `, page ${i + 1} of ${n}` : ''}` })));
      } catch (e) {
        failed.push(e.message || `Could not read ${f.name}.`);
      }
    }
    if (!pages.length) {
      if (failed.length) setToast({ kind: 'error', msg: failed[0] });
      else if (files.some(isPdf)) setToast({ kind: 'error', msg: 'No printable pages in that PDF.' });
      return;
    }
    const [w, h] = pdfTrimMm(pages[0].pdf).map((v) => Math.round(v * 10) / 10);
    setCardType('custom');
    setCardW(w);
    setCardH(h);
    addItems(pages.map(({ file, pdf }) => ({ file, bleedMode: 'full', pdf })));
    const bleed = Math.round(pdfBleedMm(pages[0].pdf) * 10) / 10;
    setToast({
      kind: failed.length ? 'error' : 'success',
      msg: `${pages.length} PDF page${pages.length > 1 ? 's' : ''} added. Card size ${w}×${h} mm, ${bleed > 0 ? `${bleed} mm bleed in the PDF` : 'no bleed in the PDF'}.${failed.length ? ` ${failed[0]}` : ''}`,
    });
  };

  // Rimozione con UNDO: niente revoke immediato. Cattura gli item + indici (puro,
  // da `images` corrente), mostra un toast con azione Undo, e revoca gli object URL
  // solo se l'utente NON annulla (oltre la vita del toast).
  const removeWithUndo = (ids) => {
    const set = new Set(ids);
    const removed = images.map((it, idx) => ({ it, idx })).filter(x => set.has(x.it.id));
    if (removed.length === 0) return;
    setImages(prev => prev.filter(i => !set.has(i.id)));
    let undone = false;
    removed.forEach(({ it }) => itemUrls(it).forEach(u => pendingRevokesRef.current.add(u))); // in attesa di revoke
    const undo = () => {
      undone = true;
      removed.forEach(({ it }) => itemUrls(it).forEach(u => pendingRevokesRef.current.delete(u)));
      setImages(prev => {
        const next = [...prev];
        removed.slice().sort((a, b) => a.idx - b.idx)
          .forEach(({ it, idx }) => next.splice(Math.min(idx, next.length), 0, it));
        return next;
      });
      setToast(null);
    };
    setToast({
      kind: 'success',
      msg: `Removed ${removed.length} card${removed.length > 1 ? 's' : ''}`,
      action: { label: 'Undo', onClick: undo },
    });
    setTimeout(() => {
      if (!undone) removed.forEach(({ it }) => itemUrls(it).forEach(u => { URL.revokeObjectURL(u); pendingRevokesRef.current.delete(u); }));
    }, 5300);
  };

  const handleRemove = (id) => removeWithUndo([id]);

  // Abbondanza on/off per carta: none ↔ stretch. Lo stile globale può poi forzare
  // mirror/black sulle carte che hanno abbondanza. Utile sugli upload manuali.
  // Cambia il modo abbondanza per-carta dopo l'upload, ciclando i 3 stati:
  // none → stretch (genera) → full (già nell'art) → none. Permette di marcare/
  // smarcare una carta come "già con abbondanza" anche se caricata diversamente.
  const handleToggleBleed = (id) => setImages(prev => prev.map(it =>
    it.id === id ? { ...it, bleedMode: nextBleedMode(it.bleedMode) } : it,
  ));

  // Azioni in blocco sulla selezione (preview desktop). Delete passa dall'undo.
  // Bleed in blocco: esito UNIFORME e prevedibile (no cicli per-carta). Se qualche
  // carta selezionata è senza abbondanza → accendile tutte (stretch); altrimenti
  // spegnile tutte. Un solo setImages + feedback toast.
  const handleBleedMany = (ids) => {
    // Le pagine PDF hanno l'abbondanza del PDF: restano fuori.
    const set = new Set(images.filter(it => ids.includes(it.id) && !it.pdf).map(it => it.id));
    if (!set.size) { setToast({ kind: 'error', msg: 'PDF pages keep the bleed from the PDF.' }); return; }
    const anyOff = images.some(it => set.has(it.id) && it.bleedMode === 'none');
    // "on" = accendi SOLO le carte senza abbondanza (none→stretch) e PRESERVA mirror/full
    // (es. full-art Scryfall = mirror): niente downgrade silenzioso. "off" = tutte a none.
    setImages(prev => prev.map(it => {
      if (!set.has(it.id)) return it;
      if (!anyOff) return { ...it, bleedMode: 'none' };
      return it.bleedMode === 'none' ? { ...it, bleedMode: 'stretch' } : it;
    }));
    setToast({ kind: 'success', msg: `Bleed ${anyOff ? 'on' : 'off'} for ${set.size} card${set.size > 1 ? 's' : ''}` });
  };

  // Duplica una o più carte: ogni copia (object URL nuovo) va subito dopo il suo originale.
  const handleDuplicate = (ids) => {
    const set = new Set([].concat(ids));
    setImages(prev => prev.flatMap(it => (set.has(it.id)
      ? [it, { ...it, id: `${it.file.name}-${Date.now()}-${Math.random()}`, preview: URL.createObjectURL(it.file), back: it.back && sideOf(it.back) }]
      : [it])));
    if (set.size > 1) setToast({ kind: 'success', msg: `Duplicated ${set.size} cards` });
  };

  // Fronte/retro. Con almeno un retro l'export mette dopo ogni foglio quello dei retri, a specchio (sheetCells).
  // "Use as back for all": la carta diventa il retro di tutte le altre ed esce dalla coda. Undo come removeWithUndo:
  // la carta e i retri sostituiti restano vivi (revoke differito) finché il toast li può riportare.
  const handleUseAsBack = (id) => {
    const idx = images.findIndex(it => it.id === id);
    const src = images[idx];
    const others = images.filter(it => it.id !== id);
    if (!src || !others.length) return;
    const backs = new Map(others.map(it => [it.id, sideOf(src)]));
    const oldBacks = new Map(others.map(it => [it.id, it.back]));
    const freed = [...itemUrls(src), ...others.filter(it => it.back).map(it => it.back.preview)];
    freed.forEach(u => pendingRevokesRef.current.add(u));
    setImages(prev => prev.filter(it => it.id !== id).map(it => (backs.has(it.id) ? { ...it, back: backs.get(it.id) } : it)));
    let undone = false;
    const undo = () => {
      if (undone) return; // un secondo clic rimetterebbe la carta due volte
      undone = true;
      freed.forEach(u => pendingRevokesRef.current.delete(u));
      // Tornano come prima solo le carte che hanno ancora il retro messo qui (una separata nel frattempo resta com'è).
      const live = new Set(imagesRef.current.filter(it => backs.has(it.id) && backs.get(it.id) === it.back).map(it => it.id));
      backs.forEach((b, cid) => { if (live.has(cid)) URL.revokeObjectURL(b.preview); });
      oldBacks.forEach((b, cid) => { if (b && !live.has(cid)) URL.revokeObjectURL(b.preview); });
      setImages(prev => {
        const next = prev.map(it => (live.has(it.id) ? { ...it, back: oldBacks.get(it.id) } : it));
        next.splice(Math.min(idx, next.length), 0, src);
        return next;
      });
      setToast(null);
    };
    setToast({
      kind: 'success',
      msg: `Back set for ${others.length} card${others.length > 1 ? 's' : ''}. A sheet of backs follows each sheet.`,
      action: { label: 'Undo', onClick: undo },
    });
    setTimeout(() => {
      if (!undone) freed.forEach(u => { URL.revokeObjectURL(u); pendingRevokesRef.current.delete(u); });
    }, 5300);
  };
  // "Pair as front and back": nell'ordine della coda la 1a carta scelta è il fronte e la 2a il suo retro, poi 3a e 4a...
  const handlePairSides = (ids) => {
    const sel = images.filter(it => ids.includes(it.id));
    if (sel.length < 2 || sel.length % 2 || sel.some(it => it.back)) return;
    const backs = new Map();
    for (let i = 0; i < sel.length; i += 2) backs.set(sel[i].id, sideOf(sel[i + 1]));
    const gone = new Set(sel.filter((_, i) => i % 2).map(it => it.id));
    sel.forEach(it => { if (gone.has(it.id)) URL.revokeObjectURL(it.preview); });
    setImages(prev => prev.filter(it => !gone.has(it.id)).map(it => (backs.has(it.id) ? { ...it, back: backs.get(it.id) } : it)));
    setToast({ kind: 'success', msg: `${backs.size} card${backs.size > 1 ? 's' : ''} with front and back. A sheet of backs follows each sheet.` });
  };
  // Separa: il retro torna una carta a sé, subito dopo il suo fronte (il suo object URL passa alla nuova carta).
  const handleSeparateSides = (ids) => {
    const set = new Set([].concat(ids));
    setImages(prev => prev.flatMap(it => {
      if (!set.has(it.id) || !it.back) return [it];
      const { back, ...front } = it;
      return [front, { ...back, id: `${back.file.name}-${Date.now()}-${Math.random()}` }];
    }));
  };

  // Riordino: la carta `id` va all'indice `to` e quella che c'era prende il suo posto
  // (scambio, le altre restano ferme). Ordine = ordine di stampa.
  const handleMove = (id, to) => setImages(prev => {
    const from = prev.findIndex(i => i.id === id);
    if (from === -1 || from === to || to < 0 || to >= prev.length) return prev;
    const next = [...prev];
    [next[from], next[to]] = [next[to], next[from]];
    return next;
  });

  // Cambia art: il box ha già scaricato la stampa Scryfall; sostituisce file+preview
  // (id invariato). meta: { bleedMode, set, collector }. bleedMode mirror/stretch in
  // base a full-art/borderless; set/collector aggiornati sulla stampa scelta.
  // Con più carte (stessa carta selezionata) la stampa va su tutte; un object URL a testa
  // perché ogni carta revoca il proprio alla rimozione.
  const handleReplaceArt = (file, { bleedMode, set, collector } = {}) => {
    const ids = new Set(editingIds);
    setImages(prev => prev.map(it => {
      if (!ids.has(it.id)) return it;
      URL.revokeObjectURL(it.preview);
      return {
        ...it, file, preview: URL.createObjectURL(file),
        bleedMode: bleedMode != null ? bleedMode : it.bleedMode,
        // set lowercase (coerenza con l'import); collector mantiene il case (Scryfall
        // è case-sensitive).
        set: set != null ? set.toLowerCase() : it.set,
        collector: collector != null ? collector : it.collector,
      };
    }));
    setEditingIds(null);
  };

  // Megapixel di una sorgente larga w (l'altezza dalle proporzioni della carta): la base delle stime.
  const megapixels = (w) => (w * w * cardH) / cardW / 1e6;

  // Upscale AI 2× (ESRGAN nel browser) delle carte idonee fra `ids`, o di tutte (ids null: Upscale all nelle
  // impostazioni). I duplicati condividono lo stesso File: si elabora una volta per file, e ogni file finito
  // sostituisce subito le sue carte (aggiorna `w`: il "!" e il contatore si ricalcolano; Stop tiene quelle fatte).
  // Avanzamento e tempo che resta in un toast persistente; la velocità misurata resta per le stime dopo.
  const handleUpscale = async (ids = null) => {
    if (upscaling) return;
    const set = ids == null ? null : new Set([].concat(ids));
    const widths = new Map(images.filter(it => (!set || set.has(it.id)) && canUpscale(it, dpi, cardW)).map(it => [it.file, it.w]));
    const files = [...widths.keys()];
    if (!files.length) return;
    const ctrl = new AbortController();
    upscaleAbortRef.current = ctrl;
    setUpscaling(true);
    const n = files.length;
    const mp = (f) => megapixels(widths.get(f));
    let left = files.reduce((s, f) => s + mp(f), 0); // megapixel ancora da fare
    const saved = upscaleRate(); // ms per megapixel dell'ultima volta (o di default)
    let spent = 0; // ms dei file finiti
    let doneMp = 0; // e i loro megapixel
    let cur = { t0: 0, mp: 0, p: 0 }; // file in corso
    let done = 0;
    // Velocità misurata in questa corsa (file finiti + la parte fatta di quello in corso) appena ce n'è
    // abbastanza, sennò quella salvata: la stima si corregge già durante la prima immagine.
    const measured = () => doneMp + cur.mp * cur.p;
    const rate = () => (measured() > 0.05 ? (spent + performance.now() - cur.t0) / measured() : saved);
    const status = (i, p) => {
      if (p != null) cur.p = p;
      setToast({ kind: 'progress', msg: `Upscaling ${n > 1 ? `${i + 1}/${n} ` : ''}${p == null ? '(loading AI model)'
        : `${Math.round(p * 100)}%${n > 1 ? `, about ${formatEta((left - cur.mp * p) * rate())} left` : ''}`}` });
    };
    status(0, null);
    try {
      await loadUpscaler();
      for (const [i, f] of files.entries()) {
        cur = { t0: performance.now(), mp: mp(f), p: 0 };
        const r = await upscaleFile(f, (p) => status(i, p), ctrl.signal);
        setImages(prev => prev.map(it => {
          if (it.file !== f || (set && !set.has(it.id))) return it;
          URL.revokeObjectURL(it.preview);
          return { ...it, file: r.file, preview: URL.createObjectURL(r.file), w: r.width };
        }));
        spent += performance.now() - cur.t0;
        doneMp += cur.mp;
        left -= cur.mp;
        cur = { t0: performance.now(), mp: 0, p: 0 };
        done += 1;
      }
      setToast({ kind: 'success', msg: `Upscaled ${n} image${n > 1 ? 's' : ''} 2×` });
    } catch (e) {
      setToast(ctrl.signal.aborted
        ? { kind: 'success', msg: `Upscale stopped: ${done} of ${n} done` }
        : { kind: 'error', msg: `Upscale failed${done ? ` after ${done} of ${n}` : ''}: ${e.message || 'unknown error'}` });
    } finally {
      if (measured() > 0.05) saveUpscaleRate(rate());
      upscaleAbortRef.current = null;
      setUpscaling(false);
    }
  };

  // Carica + valida un profilo ICC CMYK personalizzato (.icc). Non persistito (binario).
  // Rifiuta DeviceLink/abstract/named-color: hanno spazio CMYK ma non sono profili di
  // destinazione → non usabili come conversione né come OutputIntent (colori sbagliati).
  const handleIccUpload = async (file) => {
    if (!file) return;
    setError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { readProfileInfo } = await import('./utils/cmykEngine');
      const info = await readProfileInfo(bytes);
      const cls = (info.deviceClass || '').toLowerCase();
      if (cls === 'link' || cls === 'abst' || cls === 'nmcl') {
        throw new Error('This file is a DeviceLink / abstract profile, not a destination profile. Use an output (printer) ICC profile.');
      }
      if (info.space !== 'CMYK') throw new Error('That ICC profile is not a CMYK profile.');
      setUploadedIcc({ bytes, name: info.name || file.name });
      setIccProfileId(UPLOAD_ID);
    } catch (err) {
      setError(err.message || 'Could not read the ICC profile.');
    }
  };
  const handleIccClear = () => { setUploadedIcc(null); setIccProfileId(DEFAULT_PROFILE_ID); };

  const handleGenerate = async () => {
    setError(null);
    setLoading(true);
    const ctrl = new AbortController();
    genAbortRef.current = ctrl;
    setGenProgress({ done: 0, total: images.reduce((n, i) => n + (i.back ? 2 : 1), 0) }); // fronti e retri
    const onProgress = (done, total) => setGenProgress({ done, total });
    try {
      if (colorMode === 'cmyk') {
        // Risolve il profilo attivo: incluso (fetch byte on-demand) o caricato.
        let iccBytes, iccInfo, condition;
        if (iccProfileId === UPLOAD_ID) {
          if (!uploadedIcc) throw new Error('No ICC profile loaded. In the sidebar’s CMYK settings, pick a bundled profile (e.g. Coated FOGRA39) or upload your print shop’s .icc, then export again.');
          iccBytes = uploadedIcc.bytes; iccInfo = uploadedIcc.name; condition = 'CUSTOM';
        } else {
          const meta = getProfileMeta(iccProfileId) || getProfileMeta(DEFAULT_PROFILE_ID);
          iccBytes = await loadBundledProfileBytes(meta.id); iccInfo = meta.info; condition = meta.condition;
        }
        const { generatePDFCmyk } = await import('./utils/pdfGeneratorCmyk');
        await generatePDFCmyk(images, formatKey, bleedMm, dpi, bleedStyle, cardW, cardH, cropMarks, cropStyle, cropColor, customSheet, iccBytes, iccInfo, renderIntent, condition, onProgress, ctrl.signal);
      } else {
        await generatePDF(images, formatKey, bleedMm, dpi, bleedStyle, cardW, cardH, cropMarks, cropStyle, cropColor, customSheet, quality, onProgress, ctrl.signal);
      }
      setToast({ kind: 'success', msg: 'PDF ready. Check your downloads.' });
    } catch (err) {
      // L'utente ha annullato: feedback neutro, non un errore.
      if (err?.name === 'AbortError') setToast({ kind: 'success', msg: 'Export canceled.' });
      else setError(err.message || 'Error generating the PDF.');
    } finally {
      setLoading(false);
      setGenProgress(null);
      genAbortRef.current = null;
    }
  };
  const handleCancelGenerate = () => genAbortRef.current?.abort();

  // Dropzone: drag&drop sull'intera area preview + open() per il bottone "+".
  const { getRootProps, getInputProps, open, isDragActive } = useDropzone({
    accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.webp'], 'application/pdf': ['.pdf'] },
    onDrop: (accepted) => { if (accepted.length > 0) handleImagesAdded(accepted); },
    noClick: true,
    noKeyboard: true,
  });

  // Upscale all (impostazioni, sotto Resolution): carte sotto il DPI scelto e tempo stimato sui file unici,
  // con la velocità misurata (o quella di default) e il caricamento del modello se non è ancora in memoria.
  const belowDpi = images.filter(it => canUpscale(it, dpi, cardW));
  const upscaleInfo = {
    count: belowDpi.length,
    eta: [...new Map(belowDpi.map(it => [it.file, it.w])).values()].reduce((s, w) => s + megapixels(w), 0) * upscaleRate()
      + (upscalerReady() ? 0 : MODEL_LOAD_MS),
    running: upscaling,
    onAll: () => handleUpscale(),
    onStop: () => upscaleAbortRef.current?.abort(),
  };
  const missing = images.length === 0 || perPage === 0 ? 0 : (perPage - (images.length % perPage)) % perPage;
  // Carte la cui sorgente non regge il DPI scelto, stessa soglia del marker "!" nel preview.
  const lowResCount = images.reduce((n, it) => n + (it.w && it.w < dpi * 0.5 * (cardW / 25.4) ? 1 : 0), 0);
  // §2: nome del profilo di destinazione attivo + n. carte CMYK native con profilo
  // incorporato DIVERSO (confronto descrizione lcms ↔ descrizione lcms, normalizzato).
  const targetProfileName = iccProfileId === UPLOAD_ID ? (uploadedIcc?.name || '') : (getProfileMeta(iccProfileId)?.info || '');
  const norm = (s) => (s || '').trim().toLowerCase();
  const profileMismatchCount = colorMode === 'cmyk'
    ? images.reduce((n, it) => n + (it.embeddedIccName && norm(it.embeddedIccName) !== norm(targetProfileName) ? 1 : 0), 0)
    : 0;

  const isMobile = useIsMobile();
  const route = useHashRoute();
  // Tutorial: si chiude se si cambia pagina (link, back); key = layout, passando da telefono a desktop riparte.
  const tutorial = useTutorial();
  useEffect(() => { if (tutorial && tutorial !== route) stopTutorial(); }, [tutorial, route]);
  const inDecks = route.startsWith('/decks') || route.startsWith('/community') || route.startsWith('/dilemmas') || route.startsWith('/help') || route === '/profile' || route.startsWith('/profile/') || route === '/settings';
  const inTokens = route === '/tokens';
  // Feedback dai mazzi (stabile: i listener Firestore lo hanno tra le dipendenze). action = { label,
  // onClick } per un pulsante nel toast (es. Undo); il click esegue l'azione e chiude il toast.
  const notify = useCallback((msg, kind = 'success', action) => setToast({
    kind, msg, ...(action && { action: { label: action.label, onClick: () => { action.onClick(); setToast(null); } } }),
  }), []);

  // "Print deck": scarica le immagini (nella lingua di Settings dove c'è), poi SOSTITUISCE la coda di
  // stampa, o la allunga con add (Settings), e apre la stampa. La conferma la chiede l'editor; la coda
  // vecchia resta intatta se il download fallisce.
  const printingDeck = useRef(false); // un Print deck alla volta: un doppio click non scarica e sostituisce due volte
  const handlePrintDeck = async (entries, add = false) => {
    if (printingDeck.current) return;
    printingDeck.current = true;
    setToast({ kind: 'progress', msg: 'Downloading card images…' });
    try {
      const { files, notFound } = await fetchScryfallImages(entries,
        (done, total) => setToast({ kind: 'progress', msg: `Downloading card images ${done}/${total}` }), { lang: getSettings().cardLang });
      // Nessuna immagine scaricata: la coda vecchia resta com'è.
      if (!files.length) throw new Error('Could not download any card image. Your print queue was not changed.');
      if (!add) setImages((prev) => { prev.forEach((i) => itemUrls(i).forEach(u => URL.revokeObjectURL(u))); return []; });
      addItems(files);
      navigate('/print');
      setToast(notFound.length
        ? { kind: 'error', msg: `${files.length} images ready. Not found: ${notFound.slice(0, 5).join(', ')}${notFound.length > 5 ? ` and ${notFound.length - 5} more` : ''}` }
        : { kind: 'success', msg: `${files.length} images ready to print` });
    } catch (e) {
      setToast({ kind: 'error', msg: e.message || 'Could not download the card images.' });
    } finally {
      printingDeck.current = false;
    }
  };

  const decksNode = (
    <ErrorBoundary>
      <Suspense fallback={<div className="decks-root decks-center"><span className="import-spinner" aria-label="Loading" /></div>}>
        <DecksView route={route} notify={notify} printQueueCount={images.length} onPrintDeck={handlePrintDeck} headerSlot={headerSlot} />
      </Suspense>
    </ErrorBoundary>
  );
  // Tokens: il token creato entra nella coda di stampa come un'immagine caricata (addItems), con l'abbondanza della cornice.
  const tokensNode = (
    <ErrorBoundary message="Couldn’t load Tokens. Check your connection, then retry.">
      <Suspense fallback={<div className="decks-root decks-center"><span className="import-spinner" aria-label="Loading" /></div>}>
        <TokensPage onAdd={addItems} notify={notify} mobile={isMobile} bleedMm={bleedMm} setBleedMm={setBleedMm} />
      </Suspense>
    </ErrorBoundary>
  );
  // Avatar anche nell'header della stampa (nei mazzi lo porta DecksView nell'headerSlot).
  const accountNode = (
    <ErrorBoundary>
      <Suspense fallback={<span className="account-btn account-placeholder" aria-hidden="true" />}>
        <HeaderAccount notify={notify} />
      </Suspense>
    </ErrorBoundary>
  );

  const tutorialNode = tutorial && (
    <ErrorBoundary fallback={null} onError={stopTutorial}>
      <Suspense fallback={null}>
        {inDecks ? <DeckTour key={String(isMobile)} route={tutorial} mobile={isMobile} onClose={stopTutorial} />
          : inTokens ? <TokenTour key={String(isMobile)} mobile={isMobile} onClose={stopTutorial} />
            : <PrintTour key={String(isMobile)} mobile={isMobile} onClose={stopTutorial} />}
      </Suspense>
    </ErrorBoundary>
  );

  // Bundle props condivisi: sia il ramo desktop sia MobileLayout (Tasks 2–4) li consumano.
  const settingsProps = {
    formatKey, setFormatKey, bleedMm, setBleedMm, bleedStyle, setBleedStyle, dpi, setDpi,
    cardType, setCardType, cardW, setCardW, cardH, setCardH, cropMarks, setCropMarks,
    cropStyle, setCropStyle, cropColor, setCropColor, sheetUnit, setSheetUnit, sheetW, setSheetW, sheetH, setSheetH,
    customSheet, quality, setQuality,
    colorMode, setColorMode, renderIntent, setRenderIntent,
    iccProfileId, setIccProfileId, uploadedIcc, onIccUpload: handleIccUpload, onIccClear: handleIccClear,
    profileMismatchCount, upscale: upscaleInfo, hasPdf: images.some(i => i.pdf || i.back?.pdf), hasBacks: images.some(i => i.back),
  };
  const previewProps = {
    images, formatKey, bleedMm, bleedStyle, dpi, cardW, cardH, showCrop: cropMarks, cropStyle, cropColor,
    customSheet, onRemove: handleRemove, onChangeArt: (ids) => setEditingIds([].concat(ids)), onToggleBleed: handleToggleBleed,
    onDuplicate: handleDuplicate, onMove: handleMove, onUpscale: handleUpscale, upscaling, isDragActive, missing,
    onRemoveMany: removeWithUndo, onBleedMany: handleBleedMany,
    onUseAsBack: handleUseAsBack, onPairSides: handlePairSides, onSeparateSides: handleSeparateSides,
  };

  // Ramo mobile: shell a tab + modali condivise (props reali arrivano in Tasks 2–4).
  if (isMobile) {
    return (
      <>
        <MobileLayout
          settingsProps={settingsProps}
          previewProps={previewProps}
          actions={{ onGenerate: handleGenerate,
            onClearError: () => setError(null), onCancelGenerate: handleCancelGenerate, genProgress,
            loading, error, count: images.length, missing, lowResCount, dpi }}
          // onFiles: il tasto Upload mobile è un <label><input type=file> nativo (gesto
          // reale → apre il picker su mobile, dove open() di react-dropzone è inaffidabile).
          addMenu={{ onFiles: handleImagesAdded, onImport: () => setImportOpen(true), onImportMpc: () => setMpcOpen(true) }}
          route={route}
          altBody={inDecks ? decksNode : inTokens ? tokensNode : null}
          headerSlot={setHeaderSlot}
          account={accountNode}
          extras={inTokens ? <><TokenHelp />{accountNode}</> : undefined}
        />
        <ScryfallImportModal open={importOpen} onClose={() => setImportOpen(false)} onImport={addItems} />
        <MpcImportModal open={mpcOpen} onClose={() => setMpcOpen(false)} onImport={addItems} />
        {editing && <ArtPickerModal key={editing.id} card={editing} count={editingIds.length} onClose={() => setEditingIds(null)} onPick={handleReplaceArt} />}
        <CookieBanner />
        <Toast toast={toast} onClose={() => setToast(null)} />
        {tutorialNode}
      </>
    );
  }

  return (
    <div className="app">
      {/* ── Header ── */}
      <header className="app-header">
        <h1 className="brand"><Wordmark height={30} className="wordmark" /></h1>
        <NavTabs area={inDecks ? 'decks' : inTokens ? 'tokens' : 'print'} />
        {inDecks ? <div className="header-slot" ref={setHeaderSlot} /> : inTokens ? <div className="header-slot"><TokenHelp />{accountNode}</div> : (
          <div className={`help${helpOpen ? ' open' : ''}`} ref={helpRef}>
            <button type="button" className="help-btn" aria-label="How it works" title="How it works"
              aria-expanded={helpOpen}
              onClick={() => setHelpOpen((o) => !o)}>?</button>
            <div className="help-tooltip" role="tooltip">
              <strong>How it works</strong>
              <ol>
                <li><b>Add cards</b>. Upload images or PDFs (every page becomes a card, at its own size), or import from Scryfall (paste a card list).</li>
                <li><b>Set up</b>. Sheet &amp; card size, bleed and crop marks in the sidebar.</li>
                <li><b>Tweak</b>. Select as many cards as you like, then use the menu: change art, duplicate, bleed, remove. With several cards selected the menu acts on all of them.</li>
                <li><b>Export</b>. <b>Generate PDF</b> (print-ready).</li>
              </ol>
              <p className="help-controls"><b>Click</b> select or deselect · <b>Right-click</b> options · <b>Drag</b> swap</p>
              <HelpTour onStart={() => setHelpOpen(false)} />
              <HelpAbout />
            </div>
          </div>
        )}
        {!inDecks && !inTokens && accountNode}
      </header>

      {/* ── Body ── */}
      {inDecks ? decksNode : inTokens ? tokensNode : (
        <div className="app-body">

          {/* Sidebar */}
          <aside className="sidebar">
            <div className="sidebar-scroll">
            <PageSettings {...settingsProps} />
            </div>
            <div className="sidebar-section sidebar-export">
              <div className="add-menu-wrap" ref={addMenuRef}>
                {addMenuOpen && (
                  <div className="add-menu" role="menu">
                    <button type="button" role="menuitem" onClick={() => { setAddMenuOpen(false); open(); }}>
                      <IconImage size={15} /> Upload files
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setAddMenuOpen(false); setImportOpen(true); }}>
                      <IconDownload size={15} /> Import from Scryfall
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setAddMenuOpen(false); setMpcOpen(true); }}>
                      <IconFile size={15} /> Import from MPCFill
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  className={`btn-add${addMenuOpen ? ' open' : ''}`}
                  onClick={() => setAddMenuOpen((o) => !o)}
                  aria-haspopup="menu"
                  aria-expanded={addMenuOpen}
                >
                  <IconPlus size={18} /> Add cards
                </button>
              </div>
              <ExportProgress loading={loading} progress={genProgress} disabled={images.length === 0}
                onGenerate={handleGenerate} onCancel={handleCancelGenerate} />
              {error && (
                <div className="info-box info-box-error">
                  <IconAlert size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{error}</span>
                  <button type="button" className="info-box-dismiss" onClick={() => setError(null)} aria-label="Dismiss error" title="Dismiss error">
                    <IconX size={14} />
                  </button>
                </div>
              )}
            </div>
          </aside>

          {/* Main, area drop + preview grande */}
          <main className="main-content" {...getRootProps()}>
            <input {...getInputProps()} />
            <PagePreview {...previewProps} />
          </main>
        </div>
      )}

      <ScryfallImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImport={addItems}
      />

      <MpcImportModal open={mpcOpen} onClose={() => setMpcOpen(false)} onImport={addItems} />

      {editing && (
        <ArtPickerModal
          key={editing.id}
          card={editing}
          count={editingIds.length}
          onClose={() => setEditingIds(null)}
          onPick={handleReplaceArt}
        />
      )}

      <CookieBanner />
      <Toast toast={toast} onClose={() => setToast(null)} />
      {tutorialNode}
    </div>
  );
}
