/** Modalidades. Cada circuito pertenece a una sola y el menú solo ofrece lo que tiene sentido en ella. */
export const TIME_TRIAL = 'contrarreloj'; // solo en pista, contra el crono o contra fantasmas
export const GRID_RACE = 'carrera'; //       parrilla, varias vueltas y contacto real entre coches

/**
 * Circuitos. Cada uno es una cadena de bloques sobre una cuadrícula de `unit` metros:
 *
 *   S4      recta de 4 unidades
 *   L2 R2   curva de 90° a izquierda / derecha con radio 2
 *   XL3/1   chicane: avanza 3 y se desplaza 1 a la izquierda (XR a la derecha)
 *   ...+6   cualquier bloque puede subir o bajar N metros (S3+6, R2-4)
 *
 * `mode` es la modalidad. Los de carrera llevan muros en los bordes en vez de caída.
 * `banking` es el peralte de las curvas más cerradas, en grados; las amplias tienen menos.
 * El recorrido debe cerrar (volver al inicio con el mismo rumbo y altura);
 * `buildTrack` lanza un error que indica cuánto falta si no lo hace.
 */
export const TRACK_DEFS = [
  {
    id: 'valle',
    mode: TIME_TRIAL,
    name: 'Valle',
    difficulty: 'Fácil',
    blurb: 'Curvas amplias y una loma suave. El circuito base.',
    unit: 24,
    roadWidth: 14,
    shoulder: 3,
    banking: 5,
    checkpoints: 6,
    layout: 'S5 R3 S2+5 R2 L2 R2 S4-5 R2 S2 R1 L1 S3 R2',
    theme: { ground: '#7fb069', groundAlt: '#74a65f', shoulder: '#cdbd92', road: '#4a4e69', sky: '#a9d6e5', haze: '#e6f2ef', accent: '#ff6b4a' },
  },
  {
    id: 'costa',
    mode: TIME_TRIAL,
    name: 'Costa',
    difficulty: 'Media',
    blurb: 'Horquillas encadenadas, una chicane y dos cambios de rasante.',
    unit: 24,
    roadWidth: 14,
    shoulder: 3,
    banking: 4,
    checkpoints: 9,
    layout: 'S6 L2+4 S1 R1 R1 S3-4 XR3/1 R2 S2+5 L1 S1 R2 S3-5 R1 R1 L1 L2 S1 R2 R2 S3',
    theme: { ground: '#e3c98f', groundAlt: '#dabd7f', shoulder: '#b98f5f', road: '#3f4c6b', sky: '#8fd3e8', haze: '#f4efdf', accent: '#1fa3a3' },
  },
  {
    id: 'cumbre',
    mode: TIME_TRIAL,
    name: 'Cumbre',
    difficulty: 'Difícil',
    blurb: 'Largo y rápido: sube hasta 13 m y baja a fondo hacia curvas cerradas.',
    unit: 24,
    roadWidth: 13,
    shoulder: 2.5,
    banking: 6,
    checkpoints: 9,
    layout: 'S4 L2 XL4/1+7 S1 R1 S2 L1 L1 S5+6 L2 S1 R1 R1 S3-6 L2 S2 L3-7 S3 L1 R1 S1 L3 S3',
    theme: { ground: '#c9d6df', groundAlt: '#bccbd6', shoulder: '#8ea6b8', road: '#46424f', sky: '#9db9d9', haze: '#eef1f5', accent: '#e0457b' },
  },
  {
    id: 'ribera',
    mode: GRID_RACE,
    name: 'Ribera',
    difficulty: 'Equilibrado',
    blurb: 'Ancho de sobra para ir en paralelo: recta larga, frenada fuerte y curvas rápidas enlazadas.',
    unit: 28,
    roadWidth: 22,
    shoulder: 3,
    banking: 4,
    checkpoints: 12,
    layout: 'S6 L1 S3 R1 L2 L2 S8+3 L2 S1 R2 S1 R2 S1 L2 S1 L3 XL4/1-3 L2 S10',
    theme: { ground: '#8fbf8a', groundAlt: '#84b47f', shoulder: '#b9b4a6', road: '#43465a', sky: '#8ec9f0', haze: '#eef4f3', accent: '#2f7de1' },
  },
  {
    id: 'llanura',
    mode: GRID_RACE,
    name: 'Llanura',
    difficulty: 'Alta velocidad',
    blurb: 'Medio kilómetro de recta para ir a rebufo, curvas largas de apoyo y dos frenadas fuertes.',
    unit: 28,
    roadWidth: 24,
    shoulder: 5,
    banking: 5,
    checkpoints: 16,
    layout: 'S8 L4+4 S3 XR5/1 S4 L3+3 S3 R3 S1 L1 S2 L2 S3 R3-2 S4 L3 S12-5 L1 S10',
    theme: { ground: '#d8c27a', groundAlt: '#cfb86d', shoulder: '#c9a888', road: '#3e4350', sky: '#9fd0f2', haze: '#f6efdc', accent: '#e4572e' },
  },
  {
    id: 'cantera',
    mode: GRID_RACE,
    name: 'Cantera',
    difficulty: 'Técnico',
    blurb: 'Tres horquillas, chicanes y curvas enlazadas. Se adelanta con la frenada, no con el motor.',
    unit: 28,
    roadWidth: 22,
    shoulder: 4,
    banking: 3,
    checkpoints: 16,
    layout: 'S8 L1 L1 S1 R2+2 S3 L2+2 R1 L1 S1 L1 S2 R1 R1 S2 L1 S1 R2+2 L1 L1 S5-4 R1 S1 XL3/1 S1 L1 S3 L1 S6-2 XR3/1 S6',
    theme: { ground: '#c98f6b', groundAlt: '#bf8460', shoulder: '#d9c3a5', road: '#46424c', sky: '#a7c8dd', haze: '#f3e6da', accent: '#f2a541' },
  },
];

export const tracksFor = (mode) => TRACK_DEFS.filter((t) => t.mode === mode);

export const getTrackDef = (id) => TRACK_DEFS.find((t) => t.id === id) ?? TRACK_DEFS[0];
