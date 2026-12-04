import {blackAndWhite} from './vision.js';

export const filters = ['bw', 'enhance', 'gray', 'color'];
export const filterNames = {bw: '黑白', enhance: '去阴影', gray: '灰度', color: '原色'};

export function rotatePage(page, turns = 0) {
  const {width, height, data} = page;
  if (!turns) return page;
  const horizontal = turns % 2 === 1;
  const outWidth = horizontal ? height : width;
  const outHeight = horizontal ? width : height;
  const result = new Uint8ClampedArray(data.length);
  const input = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const output = new Uint32Array(result.buffer);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const xx = turns === 1 ? height - 1 - y : turns === 2 ? width - 1 - x : y;
      const yy = turns === 1 ? x : turns === 2 ? height - 1 - y : width - 1 - x;
      output[yy * outWidth + xx] = input[y * width + x];
    }
  }
  return {width: outWidth, height: outHeight, data: result};
}

function illumination(tones, width, height, step) {
  const columns = Math.ceil(width / step), rows = Math.ceil(height / step);
  const bins = new Uint32Array(columns * rows * 256);
  const background = new Float32Array(columns * rows);
  for (let y = 0; y < height; y++) {
    const binRow = Math.floor(y / step) * columns;
    for (let x = 0; x < width; x++) {
      const tile = binRow + Math.floor(x / step);
      bins[tile * 256 + tones[y * width + x]]++;
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const tile = row * columns + column;
      const area = Math.min(step, height - row * step) * Math.min(step, width - column * step);
      const target = Math.ceil(area * .82);
      let sum = 0, tone = 0;
      while (tone < 255 && (sum += bins[tile * 256 + tone]) < target) tone++;
      background[tile] = Math.max(tone, 52);
    }
  }
  return {background, columns, rows};
}

export function applyFilter(page, filter) {
  if (filter === 'color') return page;
  if (filter === 'bw') return blackAndWhite(page);
  const {width, height, data} = page;
  const tones = new Uint8Array(width * height);
  for (let i = 0; i < tones.length; i++) {
    const p = i * 4;
    tones[i] = Math.round(.299 * data[p] + .587 * data[p + 1] + .114 * data[p + 2]);
  }
  const output = new Uint8ClampedArray(data.length);
  if (filter === 'gray') {
    for (let i = 0; i < tones.length; i++) {
      const offset = i * 4;
      output[offset] = output[offset + 1] = output[offset + 2] = tones[i];
      output[offset + 3] = 255;
    }
    return {width, height, data: output};
  }
  const step = Math.max(24, Math.round(Math.min(width, height) / 10));
  const {background, columns, rows} = illumination(tones, width, height, step);
  for (let y = 0; y < height; y++) {
    const v = Math.max(0, Math.min(rows - 1, y / step - .5));
    const row = Math.floor(v), nextRow = Math.min(rows - 1, row + 1), fy = v - row;
    for (let x = 0; x < width; x++) {
      const u = Math.max(0, Math.min(columns - 1, x / step - .5));
      const column = Math.floor(u), nextColumn = Math.min(columns - 1, column + 1), fx = u - column;
      const top = background[row * columns + column] * (1 - fx) + background[row * columns + nextColumn] * fx;
      const bottom = background[nextRow * columns + column] * (1 - fx) + background[nextRow * columns + nextColumn] * fx;
      const localWhite = top * (1 - fy) + bottom * fy;
      const i = y * width + x;
      // Normalize the local paper tone while keeping intermediate shades for fine drawing details.
      const value = Math.max(0, (tones[i] / localWhite - .08) * 270);
      const offset = i * 4;
      output[offset] = output[offset + 1] = output[offset + 2] = value;
      output[offset + 3] = 255;
    }
  }
  return {width, height, data: output};
}
