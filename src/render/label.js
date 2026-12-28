import * as THREE from 'three';

/** Cartel con el nombre que flota sobre un coche. */
export function createLabel(text, color) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = '700 44px "Barlow Condensed", sans-serif';
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 36;
  canvas.height = 64;
  ctx.font = font;
  ctx.fillStyle = 'rgba(20, 27, 48, 0.82)';
  ctx.fillRect(0, 0, canvas.width, 64);
  ctx.fillStyle = color;
  ctx.fillRect(0, 56, canvas.width, 8);
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 18, 30);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, sizeAttenuation: true });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set((canvas.width / 64) * 0.75, 0.75, 1);
  sprite.position.y = 2.5;
  return sprite;
}

export function disposeLabel(label) {
  label.removeFromParent();
  label.material.map.dispose();
  label.material.dispose();
}
