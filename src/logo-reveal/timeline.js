/*
 * Chorégraphie de la scène, en « temps de scène » et non en secondes : le
 * scroll fait avancer ce temps de SCENE_START à SCENE_END sur la phase
 * « reveal » de la piste. Repris de la section .logo-reveal de
 * sonywalkman.aiziza.com, recalé sur la géométrie du logo LMWR.
 */
export const SCENE_START = 2.73;
export const SCENE_END = 28.2;

/*
 * Découpage de la piste, en unités de hauteur d'écran (svh). La piste est
 * mesurée de son entrée par le bas de l'écran (`top bottom`) jusqu'à sa sortie
 * (`bottom bottom`) : sa hauteur totale vaut donc la somme des phases.
 */
const PHASES = [
  ['reveal', 560], // le logo émerge du showreel, vire au métal, puis s'aplatit
  ['hold', 70], // logo bleu métal, posé
  ['transitioned', 170], // les rideaux de couleur descendent
];
export const TRACK_LENGTH = PHASES.reduce((sum, [, length]) => sum + length, 0);
export const PROGRESS = {};
PHASES.reduce((sum, [name, length]) => {
  PROGRESS[name] = (sum + length) / TRACK_LENGTH;
  return sum + length;
}, 0);

/*
 * Le point de la face avant du logo où la scène démarre : le fût du « L »,
 * en coordonnées de scène (logo de 6,65 unités de large, centré sur l'origine).
 * Toute l'image du showreel y est projetée sur une zone minuscule (MACRO_SIZE) :
 * caméra collée dessus, on ne voit que la vidéo, plein cadre.
 */
export const MACRO_CENTER = { x: -3.02, y: -0.28 };
export const MACRO_SIZE = { width: 0.42, height: 0.42 * 9 / 16 };

// Format d'impression de la vidéo sur le plan de fond (16/9).
export const PRINT_SIZE = [13.6, 13.6 * 9 / 16];
// …et sur la face avant du logo : deux fois plus serrée, pour qu'il se détache.
export const LOGO_PRINT_SIZE = [6.8, 6.8 * 9 / 16];

// [temps, position caméra, cible, roulis]
const KEYS = [
  [2.7, [-3.06, -0.275, 0.94], [-3.06, -0.28, 0.65], 0.025],
  [4.5, [-3.03, -0.27, 1.0], [-3.03, -0.28, 0.65], 0.045],
  [6.5, [-3.0, -0.28, 1.03], [-3.0, -0.28, 0.65], 0.09],
  [8.5, [-2.95, -0.28, 1.12], [-2.95, -0.28, 0.65], 0.16],
  [10, [-2.45, -0.06, 1.62], [-2.8, -0.28, 0.56], 0.14],
  [11.5, [-0.15, 0.55, 2.25], [-1.7, -0.15, 0.4], 0.15],
  [13, [1.5, 1.28, 3.31], [-0.8, -0.05, 0.36], 0.14],
  [14, [2.7, 2.18, 3.7], [0.1, -0.06, 0.34], -0.05],
  [15, [3.8, 3.5, 3.25], [0.48, -0.1, 0.32], -0.11],
  [16, [2.7, 4.25, 3.53], [0.12, -0.1, 0.3], -0.13],
  [17, [0.75, 4.6, 4.74], [-0.12, -0.07, 0.28], -0.15],
  [18, [-0.6, 3.6, 6.55], [-0.04, -0.02, 0.27], 0.12],
  [19, [-1.02, 1.9, 9.1], [0, 0, 0.26], 0.14],
  [20, [-0.45, 0.55, 9.4], [0, 0, 0.2], 0.045],
  [21, [-0.08, 0.08, 9.05], [0, 0, 0.1], 0.008],
  [22, [0, 0, 9], [0, 0, 0], 0],
  [24.6, [0, 0, 9], [0, 0, 0], 0],
  [26.6, [0, 0, 10.65], [0, 0, 0], 0],
  [29.77, [0, 0, 10.7], [0, 0, 0], 0],
];

const value = (index, channel, axis) => (channel === 3 ? KEYS[index][3] : KEYS[index][channel][axis]);

// Hermite cubique, tangentes par différences finies (Catmull-Rom non uniforme).
function hermite(time, index, channel, axis) {
  const [t0] = KEYS[index];
  const [t1] = KEYS[index + 1];
  const span = t1 - t0;
  const s = clamp((time - t0) / span);
  const prev = Math.max(0, index - 1);
  const next = Math.min(KEYS.length - 1, index + 2);
  const p0 = value(index, channel, axis);
  const p1 = value(index + 1, channel, axis);
  const m0 = index === 0 ? 0 : (p1 - value(prev, channel, axis)) / (t1 - KEYS[prev][0]);
  const m1 = index + 1 === KEYS.length - 1 ? 0 : (value(next, channel, axis) - p0) / (KEYS[next][0] - t0);
  const s2 = s * s;
  const s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * span * m0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * span * m1;
}

/** Place la caméra sur le chemin au temps donné ; renvoie la cible visée. */
export function placeCamera(camera, time) {
  let index = 0;
  while (index < KEYS.length - 2 && time >= KEYS[index + 1][0]) index++;
  const sample = (channel) => [0, 1, 2].map((axis) => hermite(time, index, channel, axis));

  const [x, y, z] = sample(2);
  camera.position.set(...sample(1));
  camera.lookAt(x, y, z);
  camera.updateMatrixWorld();
  // Roulis absolu : on corrige celui que lookAt a laissé.
  const m = camera.matrixWorldInverse.elements;
  camera.rotateZ(hermite(time, index, 3, 0) - Math.atan2(-m[1], m[0]));
  camera.updateMatrixWorld();
  return { x, y, z };
}

/** États dérivés du temps de scène. */
export function sceneState(time) {
  return {
    finish: smoothstep(20.15, 23.5, time), // impression → bleu métal
    dark: smoothstep(19.7, 23.5, time), // le plan imprimé s'éteint
    openingTint: 1 - smoothstep(3.9, 4.7, time), // bichromie bleue d'ouverture
    exposure: smoothstep(2.73, 4.6, time), // fondu au noir d'entrée
    glow: 1 - smoothstep(19, 21, time),
    orbit: 1 - 0.4 * smoothstep(20.5, 22, time),
    flat: smoothstep(24.8, 27, time), // retour au logo 2D d'origine, aplat bleu
  };
}

export const clamp = (x, min = 0, max = 1) => Math.max(min, Math.min(max, x));

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Progression locale de `progress` entre deux bornes, bornée à [0, 1]. */
export const range = ([from, to], progress) => clamp((progress - from) / (to - from));
