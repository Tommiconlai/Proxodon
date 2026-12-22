import { simulateMana } from './powerSpeed.js';

// Worker della Velocità: le carte classificate di una lista (speed in powerAnalysis) → mana medio entro il turno 4.
// Fuori dalla pagina perché 20.000 partite costano 40-70 ms da computer e di più da telefono, a ogni cambio della lista.
self.onmessage = ({ data }) => self.postMessage(simulateMana(data));
