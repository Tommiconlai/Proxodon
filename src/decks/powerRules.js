/**
 * Calcolatore di potenza: tutto ciò che cambia nel tempo sta qui, il calcolo in powerAnalysis.js.
 * Liste fisse, combo note, fasce e regole ufficiali dei bracket (Wizards, aggiornate al 14 dicembre 2026).
 */

// Usata solo se manca il dato game_changer di Scryfall (59 carte, 14 dicembre 2026).
export const GAME_CHANGERS = [
  'Ad Nauseam', 'Ancient Tomb', 'Aura Shards', "Bolas's Citadel", 'Braids, Cabal Minion', 'Chrome Mox', 'Crop Rotation', 'Cyclonic Rift',
  'Demonic Consultation', 'Demonic Tutor', 'Displacer Kitten', 'Drannith Magistrate', 'Enlightened Tutor', 'Entomb', 'Farewell',
  'Field of the Dead', 'Fierce Guardianship', 'Force of Will', "Gaea's Cradle", 'Gamble', 'Gemstone Caverns', 'Gifts Ungiven', 'Glacial Chasm',
  'Grand Arbiter Augustin IV', 'Grim Monolith', 'Griselbrand', 'Humility', 'Imperial Seal', 'Intuition', "Jeska's Will", "Lion's Eye Diamond",
  'Mana Drain', 'Mana Vault', "Mishra's Workshop", 'Mox Amber', 'Mox Diamond', 'Mox Opal', 'Mystical Tutor', 'Narset, Parter of Veils',
  'Natural Order', 'Necropotence', 'Notion Thief', 'Opposition Agent', 'Orcish Bowmasters', 'Rhystic Study', 'Seedborn Muse', "Serra's Sanctum",
  'Smothering Tithe', 'Survival of the Fittest', 'Sylvan Primordial', 'Tainted Pact', "Teferi's Protection", 'Tergrid, God of Fright',
  "Thassa's Oracle", 'The One Ring', 'The Tabernacle at Pendrell Vale', 'Underworld Breach', 'Vampiric Tutor', 'Worldly Tutor',
];

// Game Changer della categoria Permanent Fast Mana: nessuno in B3, al massimo 3 in B4.
export const FAST_MANA_GC = [
  'Ancient Tomb', 'Chrome Mox', "Gaea's Cradle", 'Gemstone Caverns', 'Grim Monolith', "Lion's Eye Diamond", 'Mana Vault', "Mishra's Workshop",
  'Mox Amber', 'Mox Diamond', 'Mox Opal', "Serra's Sanctum",
];

// Fast mana che le regole sul testo non vedono (terre, o carte che rendono più mana di quanto costano).
export const FAST_EXTRA = [
  'Ancient Tomb', 'Burnt Offering', 'Cabal Ritual', 'City of Traitors', 'Culling the Weak', 'Desperate Ritual', 'Elvish Spirit Guide',
  "Gaea's Cradle", 'Gemstone Caverns', 'Grim Monolith', 'Infernal Plunge', 'Jeweled Lotus', "Lion's Eye Diamond", 'Lotus Petal', 'Mana Crypt',
  'Mana Vault', "Mishra's Workshop", 'Pyretic Ritual', 'Seething Song', "Serra's Sanctum", 'Simian Spirit Guide', 'Springleaf Drum',
];

// Mai fast mana, anche se le regole direbbero di sì.
export const NOT_FAST = ['Astral Cornucopia', 'Everflowing Chalice', 'Mox Tantalite'];

// Tutor che non usano le parole "search your library".
export const TUTOR_EXTRA = [
  'Burning Wish', 'Cunning Wish', 'Death Wish', 'Demonic Consultation', 'Glittering Wish', 'Golden Wish', 'Living Wish',
  "Mastermind's Acquisition", 'Ring of Maruf', 'Spoils of the Vault', 'Tainted Pact', 'Wishclaw Talisman',
];

// Land denial di massa secondo la definizione dei bracket.
export const MLD = [
  'Acid Rain', 'Apocalypse', 'Armageddon', 'Back to Basics', 'Bearer of the Heavens', 'Blood Moon', 'Boil', 'Boom // Bust', 'Burning of Xinye',
  'Cataclysm', 'Catastrophe', 'Choke', 'Cleansing', 'Contamination', 'Death Cloud', 'Decree of Annihilation', 'Destructive Force', 'Devastation',
  'Epicenter', 'Flashfires', 'Global Ruin', 'Hokori, Dust Drinker', 'Ice Cauldron', 'Impending Disaster', 'Infernal Darkness', 'Jokulhaups',
  'Keldon Firebombers', 'Mageta the Lion', 'Magus of the Moon', 'Mana Breach', 'Myojin of Infinite Rage', 'Obliterate', 'Overburden', 'Pox',
  'Price of Glory', 'Ravages of War', 'Restore Balance', 'Rising Waters', 'Ritual of Subdual', 'Ruination', 'Sire of Ruin', 'Smallpox', 'Stasis',
  'Static Orb', 'Sunder', 'Tangle Wire', 'Thoughts of Ruin', 'Tsunami', 'Upheaval', 'Vorinclex, Voice of Hunger', 'Wildfire', 'Winter Orb',
  'Worldslayer',
];

// Le combo più famose: valgono anche con Spellbook spento.
export const COMBOS = [
  "Thassa's Oracle + Demonic Consultation", "Thassa's Oracle + Tainted Pact", 'Laboratory Maniac + Demonic Consultation',
  'Laboratory Maniac + Tainted Pact', 'Jace, Wielder of Mysteries + Demonic Consultation', 'Jace, Wielder of Mysteries + Tainted Pact',
  'Isochron Scepter + Dramatic Reversal', 'Kiki-Jiki, Mirror Breaker + Zealous Conscripts', 'Kiki-Jiki, Mirror Breaker + Pestermite',
  'Kiki-Jiki, Mirror Breaker + Deceiver Exarch', 'Kiki-Jiki, Mirror Breaker + Felidar Guardian', 'Kiki-Jiki, Mirror Breaker + Restoration Angel',
  'Kiki-Jiki, Mirror Breaker + Village Bell-Ringer', 'Kiki-Jiki, Mirror Breaker + Bounding Krasis', 'Kiki-Jiki, Mirror Breaker + Corridor Monitor',
  'Splinter Twin + Pestermite', 'Splinter Twin + Deceiver Exarch', 'Splinter Twin + Village Bell-Ringer', 'Splinter Twin + Bounding Krasis',
  'Saheeli Rai + Felidar Guardian', 'Heliod, Sun-Crowned + Walking Ballista', 'Devoted Druid + Vizier of Remedies', 'Exquisite Blood + Sanguine Bond',
  'Exquisite Blood + Vito, Thorn of the Dusk Rose', 'Exquisite Blood + Marauding Blight-Priest', 'Bloodthirsty Conqueror + Sanguine Bond',
  'Bloodthirsty Conqueror + Vito, Thorn of the Dusk Rose', 'Food Chain + Eternal Scourge', 'Food Chain + Misthollow Griffin',
  'Food Chain + Squee, the Immortal', 'Worldgorger Dragon + Animate Dead', 'Worldgorger Dragon + Necromancy', 'Worldgorger Dragon + Dance of the Dead',
  'Basalt Monolith + Rings of Brighthearth', 'Basalt Monolith + Power Artifact', 'Grim Monolith + Power Artifact', 'Basalt Monolith + Forsaken Monument',
  'Kinnan, Bonder Prodigy + Basalt Monolith', 'Dualcaster Mage + Twinflame', 'Dualcaster Mage + Heat Shimmer', 'Deadeye Navigator + Peregrine Drake',
  'Deadeye Navigator + Palinchron', 'Bloom Tender + Freed from the Real', "Bloom Tender + Pemmin's Aura", 'Niv-Mizzet, Parun + Curiosity',
  'Niv-Mizzet, Parun + Ophidian Eye', 'Niv-Mizzet, Parun + Tandem Lookout', 'Niv-Mizzet, the Firemind + Curiosity',
  'Niv-Mizzet, the Firemind + Ophidian Eye', 'Niv-Mizzet, the Firemind + Tandem Lookout', "Painter's Servant + Grindstone",
  'Helm of Obedience + Rest in Peace', 'Godo, Bandit Warlord + Helm of the Host', 'Aggravated Assault + Sword of Feast and Famine',
  'Mindcrank + Duskmantle Guildmage', 'Earthcraft + Squirrel Nest', 'Professor Onyx + Chain of Smog', 'Witherbloom Apprentice + Chain of Smog',
  'Chatterfang, Squirrel General + Pitiless Plunderer', 'Scurry Oak + Ivy Lane Denizen', 'Pili-Pala + Grand Architect',
  "Auriok Salvagers + Lion's Eye Diamond", "Underworld Breach + Lion's Eye Diamond + Brain Freeze",
  "Bolas's Citadel + Sensei's Divining Top + Aetherflux Reservoir", 'Ghostly Flicker + Archaeomancer + Peregrine Drake',
  'Ghostly Flicker + Mnemonic Wall + Peregrine Drake', "Nim Deathmantle + Ashnod's Altar + Grave Titan",
].map((c) => c.split(' + '));

export const FACTORS = [
  ['S', 'Speed'], ['I', 'Interaction'], ['C', 'Consistency'], ['W', 'Win line'], ['M', 'Mana base'],
];
export const DEFAULT_WEIGHTS = { S: 0.3, I: 0.2, C: 0.2, W: 0.2, M: 0.1 };

// Linee di vittoria: valore della modalità nel fattore W.
export const WIN_LINES = { combo2fast: 10, combo2: 8, combo3: 6, value: 3.5, combat: 1.5 };
export const WIN_LABEL = {
  combo2fast: 'Fast two-card combo', combo2: 'Two-card combo', combo3: 'Three-card combo', value: 'Value', combat: 'Combat',
};

// Fasce dell'indice (spec proxodon-aggiornamento-calcolatore §3, 22 dicembre 2026, al posto di quelle del 16 dicembre):
// sotto 4 B1-2, da 4 B3, da 5,5 B4, da 8,5 B5. Taratura provvisoria della nuova Velocità su sei mazzi: le soglie stanno
// solo qui. from = da quel valore in su, value = il bracket più alto della fascia (per il confronto con le regole),
// label = sul quadrante e nel verdetto.
export const TIERS = [
  { id: 'b12', name: 'B1-2', label: 'B1-2', from: 0, value: 2 },
  { id: 'b3', name: 'B3', label: 'B3', from: 4, value: 3 },
  { id: 'b4', name: 'B4', label: 'B4', from: 5.5, value: 4 },
  { id: 'b5', name: 'B5', label: 'B5', from: 8.5, value: 5 },
];
// Sul valore a due decimali, quello che si vede: un 3.996 mostrato 4.00 è già B3.
const hundredths = (p) => Math.round(p * 100);
export const tierOf = (p) => TIERS.findLast((t) => hundredths(p) >= hundredths(t.from));
// Al confine: a meno di EDGE da una soglia (in centesimi, niente errori di virgola) → le due fasce, sennò null.
const EDGE = 0.3;
export const edgeOf = (p) => {
  const i = TIERS.findIndex((t, k) => k > 0 && Math.abs(hundredths(p) - hundredths(t.from)) < hundredths(EDGE));
  return i > 0 ? [TIERS[i - 1], TIERS[i]] : null;
};

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Regole ufficiali: una riga per condizione, min = il bracket minimo se scatta, items = le carte che la fanno scattare.
// Game Changer fino a 3 in B3 (nessuno fast mana), fino a 6 in B4 (al massimo 3 fast mana). Combo a due carte da B4,
// land denial di massa solo in B5. Turni extra (spec §5): fino al B3 conta l'intenzione di farne più di uno, che la lista
// non mostra, quindi min 0: un avviso, il bracket non sale. B1 e B2 hanno le stesse regole: le separa solo il gioco.
export const ruleChecks = ({ gameChangers, fastGameChangers, twoCardCombos, mld, extraTurns }) => [
  { id: 'gc', on: gameChangers.length > 0, min: gameChangers.length > 6 ? 5 : gameChangers.length > 3 ? 4 : 3,
    text: plural(gameChangers.length, 'Game Changer'), off: 'No Game Changers', items: gameChangers.map((c) => c.name) },
  { id: 'fast', on: fastGameChangers.length > 0, min: fastGameChangers.length > 3 ? 5 : 4,
    text: plural(fastGameChangers.length, 'fast-mana Game Changer'), off: 'No fast-mana Game Changers', items: fastGameChangers.map((c) => c.name) },
  { id: 'combo', on: twoCardCombos.length > 0, min: 4, text: plural(twoCardCombos.length, 'two-card combo'),
    off: 'No two-card combos', items: twoCardCombos.map((c) => c.cards.join(' + ')) },
  { id: 'mld', on: mld.length > 0, min: 5, text: 'Mass land denial', off: 'No mass land denial', items: mld.map((c) => c.name) },
  { id: 'turns', on: extraTurns.length > 0, min: 0, text: plural(extraTurns.length, 'extra-turn card'), off: 'No extra turns',
    items: extraTurns.map((c) => c.name) },
];
