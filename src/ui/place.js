import { $, setText } from './dom.js';

/** Nombre del tramo por el que va el coche, sobre el mapa. Solo lo tienen los circuitos reales. */
export function showPlace(track, car) {
  const { name } = track.blocks[track.blockOf[car.index]];
  $('hud-place').hidden = !name;
  if (name) setText($('hud-place'), name);
}
