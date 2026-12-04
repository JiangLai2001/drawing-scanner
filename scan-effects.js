export const filters = ['bw', 'detail', 'enhance', 'gray', 'color'];
export const filterNames = {bw: '黑白', detail: '高清增强', enhance: '去阴影', gray: '灰度', color: '原色'};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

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

function levelPaper(tones, width, height) {
  const result = new Uint8ClampedArray(tones.length);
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
      result[i] = (tones[i] / localWhite - .08) * 270;
    }
  }
  return result;
}

function sauvola(tones, width, height) {
  const columns = new Uint32Array(width);
  const squares = new Uint32Array(width);
  const binary = new Uint8Array(tones.length);
  const radius = Math.max(9, Math.round(Math.min(width, height) * .026));
  const addRow = (y, sign) => {
    for (let x = 0; x < width; x++) {
      const tone = tones[y * width + x];
      columns[x] += sign * tone;
      squares[x] += sign * tone * tone;
    }
  };
  for (let y = 0; y <= radius && y < height; y++) addRow(y, 1);
  for (let y = 0; y < height; y++) {
    const rows = Math.min(height - 1, y + radius) - Math.max(0, y - radius) + 1;
    let sum = 0, squared = 0;
    for (let x = 0; x <= radius && x < width; x++) {
      sum += columns[x];
      squared += squares[x];
    }
    for (let x = 0; x < width; x++) {
      const count = rows * (Math.min(width - 1, x + radius) - Math.max(0, x - radius) + 1);
      const mean = sum / count;
      const deviation = Math.sqrt(Math.max(0, squared / count - mean * mean));
      const threshold = clamp(mean * (1 + .16 * (deviation / 128 - 1)), 40, 232);
      const i = y * width + x;
      binary[i] = tones[i] < threshold ? 0 : 255;
      if (x >= radius) {
        sum -= columns[x - radius];
        squared -= squares[x - radius];
      }
      if (x + radius + 1 < width) {
        sum += columns[x + radius + 1];
        squared += squares[x + radius + 1];
      }
    }
    if (y >= radius) addRow(y - radius, -1);
    if (y + radius + 1 < height) addRow(y + radius + 1, 1);
  }
  return binary;
}

function localContrast(tones, width, height) {
  const step = Math.max(24, Math.round(Math.min(width, height) / 8));
  const columns = Math.ceil(width / step), rows = Math.ceil(height / step);
  const hist = new Uint32Array(columns * rows * 256);
  const table = new Uint8ClampedArray(hist.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tile = Math.floor(y / step) * columns + Math.floor(x / step);
      hist[tile * 256 + tones[y * width + x]]++;
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const offset = (row * columns + column) * 256;
      const area = Math.min(step, height - row * step) * Math.min(step, width - column * step);
      const cap = Math.max(1, Math.round(area * 3 / 256));
      let surplus = 0, sum = 0;
      for (let i = 0; i < 256; i++) surplus += Math.max(0, hist[offset + i] - cap);
      for (let i = 0; i < 256; i++) {
        sum += Math.min(cap, hist[offset + i]) + surplus / 256;
        table[offset + i] = 255 * sum / area;
      }
    }
  }
  const result = new Uint8ClampedArray(tones.length);
  for (let y = 0; y < height; y++) {
    const v = clamp(y / step - .5, 0, rows - 1);
    const row = Math.floor(v), nextRow = Math.min(rows - 1, row + 1), fy = v - row;
    for (let x = 0; x < width; x++) {
      const u = clamp(x / step - .5, 0, columns - 1);
      const column = Math.floor(u), nextColumn = Math.min(columns - 1, column + 1), fx = u - column;
      const i = y * width + x, tone = tones[i];
      const top = table[(row * columns + column) * 256 + tone] * (1 - fx) +
        table[(row * columns + nextColumn) * 256 + tone] * fx;
      const bottom = table[(nextRow * columns + column) * 256 + tone] * (1 - fx) +
        table[(nextRow * columns + nextColumn) * 256 + tone] * fx;
      result[i] = tone * .66 + (top * (1 - fy) + bottom * fy) * .34;
    }
  }
  return result;
}

export function applyFilter(page, filter) {
  if (filter === 'color') return page;
  const {width, height, data} = page;
  const tones = new Uint8Array(width * height);
  for (let i = 0; i < tones.length; i++) {
    const p = i * 4;
    tones[i] = Math.round(.299 * data[p] + .587 * data[p + 1] + .114 * data[p + 2]);
  }
  const leveled = filter === 'gray' ? tones : levelPaper(tones, width, height);
  const values = filter === 'detail' ? localContrast(leveled, width, height) :
    filter === 'bw' ? sauvola(leveled, width, height) : leveled;
  const output = new Uint8ClampedArray(data.length);
  for (let i = 0; i < values.length; i++) {
    const p = i * 4;
    let value = values[i];
    if (filter === 'detail' && i >= width && i < values.length - width && i % width !== 0 && i % width !== width - 1) {
      const blurred = (values[i - 1] + values[i + 1] + values[i - width] + values[i + width]) / 4;
      value += .38 * (value - blurred);
    }
    const saturation = filter === 'detail' ? .58 : 0;
    output[p] = value + saturation * (data[p] - tones[i]);
    output[p + 1] = value + saturation * (data[p + 1] - tones[i]);
    output[p + 2] = value + saturation * (data[p + 2] - tones[i]);
    output[p + 3] = 255;
  }
  return {width, height, data: output};
}
