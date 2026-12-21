import { CanvasTexture, SRGBColorSpace } from 'three';

// Original illuminated leaf, drawn locally so the Forge view needs no asset host.
export function manuscriptCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = 896;
  canvas.height = 512;
  const c = canvas.getContext('2d')!;
  const paper = c.createRadialGradient(448, 256, 80, 448, 256, 505);
  paper.addColorStop(0, '#fff0c5');
  paper.addColorStop(0.82, '#e6bc76');
  paper.addColorStop(1, '#985c29');
  c.fillStyle = paper;
  c.fillRect(0, 0, 896, 512);
  const blue = '#193c61', gold = '#efbb58', red = '#992e21';
  for (const [inset, color] of [[12, red], [26, blue], [42, gold], [51, red]] as const) {
    c.strokeStyle = color;
    c.lineWidth = inset === 26 ? 24 : 4;
    c.strokeRect(inset, inset, 896 - inset * 2, 512 - inset * 2);
  }
  function jewel(x: number, y: number, radius: number) {
    c.save();
    c.translate(x, y);
    c.fillStyle = gold;
    for (let i = 0; i < 8; i++) {
      c.rotate(Math.PI / 4);
      c.fillRect(-radius / 6, 0, radius / 3, radius);
    }
    c.restore();
  }
  for (let x = 32; x < 896; x += 32) {
    jewel(x, 26, 10);
    jewel(x, 486, 10);
  }
  c.fillStyle = blue;
  c.fillRect(75, 79, 150, 166);
  c.fillStyle = gold;
  c.font = 'bold 148px Georgia';
  c.fillText('R', 91, 213);
  c.fillStyle = red;
  c.font = 'bold 46px Georgia';
  c.fillText('THE ROYAL MANUSCRIPT', 246, 123, 563);
  // Broken strokes suggest rows of ink at gallery scale.
  for (let row = 0; row < 12; row++) {
    const y = 153 + row * 24;
    c.fillStyle = row % 5 === 0 ? red : '#452514';
    for (let x = row < 4 ? 244 : 78; x < (row > 6 ? 652 : 813); x += 9) {
      if ((x + row * 7) % 53 < 8) continue;
      c.fillRect(x, y, 10, 4);
      c.fillRect(x + 2, y - 4 - (x * row % 7), 4, 15);
    }
  }
  for (const [r, color] of [[68, gold], [60, red], [49, '#761e16']] as const) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(746, 372, r, 0, 2 * Math.PI);
    c.fill();
  }
  jewel(746, 372, 39);
  return canvas;
}

export function manuscriptMap() {
  const map = new CanvasTexture(manuscriptCanvas());
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}
