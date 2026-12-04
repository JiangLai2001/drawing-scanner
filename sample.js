import {projective, UNIT} from './vision.js';

export function samplePhoto() {
  const paper = document.createElement('canvas');
  paper.width = 1040;
  paper.height = 720;
  const ctx = paper.getContext('2d');
  ctx.fillStyle = '#f7f5eb';
  ctx.fillRect(0, 0, paper.width, paper.height);
  ctx.strokeStyle = '#273333';
  ctx.lineWidth = 3;
  ctx.strokeRect(36, 32, 968, 656);
  ctx.fillStyle = '#243535';
  ctx.font = '28px sans-serif';
  ctx.fillText('一层平面图', 82, 102);
  ctx.lineWidth = 8;
  ctx.strokeRect(146, 162, 714, 336);
  ctx.beginPath();
  ctx.moveTo(458, 162);
  ctx.lineTo(458, 318);
  ctx.moveTo(458, 389);
  ctx.lineTo(458, 498);
  ctx.moveTo(655, 162);
  ctx.lineTo(655, 277);
  ctx.lineTo(860, 277);
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(458, 388, 69, -Math.PI / 2, 0);
  ctx.stroke();
  ctx.font = '22px sans-serif';
  ctx.fillText('设备间', 215, 288);
  ctx.fillText('走廊', 528, 338);
  ctx.fillText('储藏间', 705, 235);
  ctx.fillText('会议室', 682, 420);
  ctx.strokeRect(548, 562, 456, 126);
  ctx.beginPath();
  ctx.moveTo(548, 608);
  ctx.lineTo(1004, 608);
  ctx.moveTo(548, 650);
  ctx.lineTo(1004, 650);
  ctx.stroke();
  ctx.font = '28px Arial, sans-serif';
  ctx.fillText('图号  SHEET NO: A-102', 570, 596);
  ctx.fillText('图名  一层平面图', 570, 639);
  ctx.font = '20px sans-serif';
  ctx.fillText('比例  1:100', 570, 677);

  const out = document.createElement('canvas');
  out.width = 1280;
  out.height = 930;
  const output = out.getContext('2d');
  const pixels = output.createImageData(out.width, out.height);
  const original = ctx.getImageData(0, 0, paper.width, paper.height);
  const quad = [{x: .17, y: .17}, {x: .89, y: .123}, {x: .84, y: .84}, {x: .1, y: .755}];
  const [a, b, c, d, e, f, g, h] = projective(quad, UNIT);
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const px = x / out.width, py = y / out.height;
      const z = g * px + h * py + 1;
      const u = (a * px + b * py + c) / z, v = (d * px + e * py + f) / z;
      const target = (y * out.width + x) * 4;
      const onPaper = u >= 0 && u < 1 && v >= 0 && v < 1;
      if (onPaper) {
        const offset = (Math.floor(v * paper.height) * paper.width + Math.floor(u * paper.width)) * 4;
        const light = 0.94 - py * .16 + .09 * Math.sin(px * 3);
        for (let channel = 0; channel < 3; channel++) pixels.data[target + channel] = original.data[offset + channel] * light;
      } else {
        const shadow = u > 0 && u < 1.024 && v > 0 && v < 1.026 ? 19 : 0;
        const grain = Math.sin(y * .128 + Math.cos(x * .014) * 2) * 2.6 + Math.sin(y / 2.4) * 1.2;
        pixels.data[target] = 75 + grain - shadow;
        pixels.data[target + 1] = 62 + grain - shadow;
        pixels.data[target + 2] = 49 + grain - shadow;
      }
      pixels.data[target + 3] = 255;
    }
  }
  output.putImageData(pixels, 0, 0);
  return out;
}
