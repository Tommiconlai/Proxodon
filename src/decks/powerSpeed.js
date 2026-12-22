// Velocità = mana totale che il mazzo può produrre nei turni 1-4, simulando partite in solitaria (spec
// proxodon-aggiornamento-calcolatore §2 e §7, 22 dicembre 2026). Modulo copiato dalla spec con la stessa logica; nomi in
// inglese come nel resto del codice e la classificazione fuori dalla simulazione, così powerAnalysis applica in mezzo le
// correzioni dell'utente (ramp, terre tappate).
// Carta attesa: { mv, type, text }  ->  Scryfall: cmc, type_line, oracle_text (per le carte a due facce la faccia frontale).
// Contati rituali, Spirit Guide e Mox Opal. Limiti accettati: niente colori, pescate extra, Treasure e rampe da 5 o più.

function rng(seed) { // mulberry32: stesso seme, stesso risultato
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function manaAmount(text) { // mana prodotto da "{T}: Add ...", senza altri costi di mana
  let best = 0;
  for (const line of text.split('\n')) {
    const m = line.match(/^\{T\}(?:, Sacrifice [^:]*)?: Add ([^.]*)/);
    if (!m) continue;
    const first = m[1].split(/, | or /)[0];
    let n = (first.match(/\{[^}]+\}/g) || []).length;
    if (/\bone mana\b/.test(m[1])) n = Math.max(n, 1);
    if (/\btwo mana\b/.test(m[1])) n = 2;
    if (/\bthree mana\b/.test(m[1])) n = 3;
    best = Math.max(best, n);
  }
  // quantità variabile (Bloom Tender, Selvala...): stima prudente di 2
  if (/\{T\}: (?:Add X mana|For each color|Add [^.]* for each)/.test(text)) best = Math.max(best, 2);
  return best;
}

export function classify(c) {
  const t = c.type, x = c.text;
  if (/\bLand\b/.test(t)) {
    const tapped =
      (/enters(?: the battlefield)? tapped\./.test(x) && !/you may (?:have|pay)/i.test(x)) ||
      (/Sacrifice/.test(x) && /onto the battlefield tapped/.test(x) && !/Add/.test(x));
    const amt = /unless|only if|Activate only/.test(x) ? 1 : Math.max(1, manaAmount(x));
    return { k: 'land', mv: 0, tapped, amt };
  }
  // rituali e Spirit Guide: mana una tantum
  const rit = /Instant|Sorcery/.test(t) ? x.match(/(?:^|\n)Add ((?:\{[WUBRGC]\})+)/) : x.match(/Exile [^:]* from your hand: Add ((?:\{[WUBRGC]\})+)/);
  if (rit) return { k: 'mana', mv: /Spirit/.test(t) ? 0 : c.mv, amt: rit[1].match(/\{/g).length, once: true, sac: /sacrifice a creature/.test(x) };
  // Mox Opal: conta quando di solito ha già tre artefatti
  if (/^Metalcraft/m.test(x) && /Add one mana/.test(x)) return { k: 'mana', mv: c.mv, amt: 1, from: 3 };
  const amt = manaAmount(x);
  if (amt > 0 && c.mv <= 4) {
    const once = /doesn't untap during your untap step/.test(x) || /\{T\}, Sacrifice [^:]*: Add/.test(x);
    return { k: 'mana', mv: c.mv, amt, once, delay: /Creature/.test(t), extra: c.mv === 0 && !once };
  }
  if (/Aura/.test(t) && /Enchant (?:land|Forest)/.test(x) && /adds? /.test(x))
    return { k: 'mana', mv: c.mv, amt: 1 };
  if (c.mv <= 4 && !/opponent|Its controller/.test(x) &&
      /[Ss]earch your library for [^.]*(?:land|Forest|Plains|Island|Swamp|Mountain)[^.]*onto the battlefield/.test(x)) {
    const toHand = /the other into your hand/.test(x);
    return { k: 'mana', mv: c.mv, amt: /up to two/.test(x) && !toHand ? 2 : 1, delay: true, toHand };
  }
  return { k: 'other', mv: c.mv };
}

// La simulazione su carte già classificate (una voce per copia; mescola lib sul posto). Sotto 11 carte (7 + 4 pescate)
// la spec non vale: 0.
export function simulateMana(lib, { games = 20000, turns = 4, seed = 1 } = {}) {
  if (lib.length < 7 + turns) return 0;
  const R = rng(seed);
  let total = 0;
  for (let g = 0; g < games; g++) {
    let hand;
    for (let a = 0; a < 2; a++) { // un mulligan gratuito se le terre sono meno di 2 o più di 5
      for (let i = lib.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [lib[i], lib[j]] = [lib[j], lib[i]]; }
      hand = lib.slice(0, 7);
      const n = hand.filter((c) => c.k === 'land').length;
      if (n >= 2 && n <= 5) break;
    }
    const take = (c) => hand.splice(hand.indexOf(c), 1);
    let perm = 0, next = 0; // mana permanente; mana che arriva dal turno dopo
    for (let t = 1; t <= turns; t++) {
      hand.push(lib[6 + t]);
      perm += next; next = 0;
      let free = perm;
      const lands = hand.filter((c) => c.k === 'land');
      const tap = lands.find((c) => c.tapped);
      const untap = lands.filter((c) => !c.tapped).sort((a, b) => b.amt - a.amt)[0];
      const land = tap && (t === 1 || !untap) ? tap : untap;
      if (land) { take(land); perm += land.amt; if (!land.tapped) free += land.amt; }
      let made = free;
      for (const c of hand.filter((c) => c.k === 'mana').sort((a, b) => a.mv - b.mv)) {
        if (!hand.includes(c) || c.mv > free || (c.once && c.amt <= c.mv && t < 3) || t < (c.from || (c.sac ? 2 : 1))) continue;
        if (c.extra) { // Mox a costo 0: costano una carta in più
          if (hand.length < 4) continue;
          const w = hand.filter((x) => x !== c).sort((a, b) => (a.k === 'land' ? 0 : 1) - (b.k === 'land' ? 0 : 1) || a.mv - b.mv)[0];
          take(w);
        }
        take(c); free -= c.mv;
        if (c.delay) next += c.amt;
        else { free += c.amt; made += c.amt; if (!c.once) perm += c.amt; }
        if (c.toHand) hand.push({ k: 'land', mv: 0, tapped: false, amt: 1 });
      }
      total += made;
    }
  }
  return total / games;
}

// Il modulo come nella spec: carte { mv, type, text } → mana medio entro il turno 4, e la Velocità tra 0 e 10.
export const manaByTurn4 = (cards, opt) => simulateMana(cards.map(classify), opt);
export const SPEED = { base: 9, step: 0.8 }; // S = (mana entro il turno 4 − 9) ÷ 0,8
export const speedOf = (mana) => Math.min(10, Math.max(0, (mana - SPEED.base) / SPEED.step));
