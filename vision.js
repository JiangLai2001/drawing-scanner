const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

export function polygonArea(points) {
  return Math.abs(points.reduce((area, point, index) => {
    const next = points[(index + 1) % points.length];
    return area + point.x * next.y - next.x * point.y;
  }, 0)) / 2;
}

export function validQuad(points) {
  return points.length === 4 && polygonArea(points) > 0.02 &&
    points.every((point, index) => cross(point, points[(index + 1) % 4], points[(index + 2) % 4]) > 0.002);
}

function convexHull(points) {
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  const half = iterable => {
    const result = [];
    for (const point of iterable) {
      while (result.length > 1 && cross(result.at(-2), result.at(-1), point) <= 0) result.pop();
      result.push(point);
    }
    result.pop();
    return result;
  };
  return half(points).concat(half(points.reverse()));
}

function quadrilateral(hull) {
  const corners = [...hull];
  while (corners.length > 4) {
    let weakest = 0;
    let smallest = Infinity;
    for (let i = 0; i < corners.length; i++) {
      const bend = Math.abs(cross(corners.at(i - 1), corners[i], corners[(i + 1) % corners.length]));
      if (bend < smallest) {
        weakest = i;
        smallest = bend;
      }
    }
    corners.splice(weakest, 1);
  }
  const topLeft = corners.reduce((best, point, i) =>
    point.x + point.y < corners[best].x + corners[best].y ? i : best, 0);
  return corners.slice(topLeft).concat(corners.slice(0, topLeft));
}

function components(mask, width, height, minSize, minSpan) {
  const areas = [];
  const queue = new Int32Array(mask.length);
  for (let seed = 0; seed < mask.length; seed++) {
    if (!mask[seed]) continue;
    mask[seed] = 0;
    queue[0] = seed;
    let head = 0, tail = 1;
    let left = width, right = 0, top = height, bottom = 0;
    const outline = [];
    while (head < tail) {
      const pos = queue[head++];
      const x = pos % width, y = Math.floor(pos / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      // One sample in three keeps the hull inexpensive on filled components.
      if (head % 3 === 0) outline.push({x, y});
      for (const next of [x > 0 ? pos - 1 : -1, x + 1 < width ? pos + 1 : -1, pos - width, pos + width]) {
        if (next < 0 || !mask[next]) continue;
        mask[next] = 0;
        queue[tail++] = next;
      }
    }
    if (tail >= minSize && right - left > minSpan && bottom - top > minSpan) {
      areas.push(convexHull(outline));
    }
  }
  return areas;
}

function otsu(histogram, count, sum) {
  let leftCount = 0, leftSum = 0, best = -1, threshold = 127;
  for (let tone = 0; tone < 255; tone++) {
    leftCount += histogram[tone];
    leftSum += tone * histogram[tone];
    const rightCount = count - leftCount;
    if (!leftCount || !rightCount) continue;
    const difference = leftSum / leftCount - (sum - leftSum) / rightCount;
    const betweenVariance = leftCount * rightCount * difference ** 2;
    if (betweenVariance > best) {
      best = betweenVariance;
      threshold = tone;
    }
  }
  return threshold;
}

function refineOutline(corners, sample, width, height) {
  const radius = Math.max(6, Math.round(Math.min(width, height) * .031));
  const sides = corners.map((start, index) => {
    const end = corners[(index + 1) % 4];
    const length = distance(start, end);
    const dx = end.x - start.x, dy = end.y - start.y;
    const nx = -dy / length, ny = dx / length;
    const observations = [];
    for (let i = 2; i < 19; i++) {
      const t = i / 20 - .5, fraction = t + .5;
      const x = start.x + dx * fraction, y = start.y + dy * fraction;
      let best = 17;
      let offset = 0;
      for (let shift = -radius; shift <= radius; shift++) {
        const inside = sample(x + nx * (shift + 2), y + ny * (shift + 2));
        const outside = sample(x + nx * (shift - 2), y + ny * (shift - 2));
        const evidence = Math.abs(inside - outside) - 1.6 * Math.abs(shift);
        if (evidence > best) {
          best = evidence;
          offset = shift;
        }
      }
      if (best > 17) observations.push({t, offset});
    }
    let move = 0, slope = 0;
    if (observations.length >= 9) {
      const center = observations.map(({offset}) => offset).sort((a, b) => a - b).at(Math.floor(observations.length / 2));
      const good = observations.filter(({offset}) => Math.abs(offset - center) <= Math.max(3, radius * .7));
      const averageT = good.reduce((sum, {t}) => sum + t, 0) / good.length;
      const averageOffset = good.reduce((sum, {offset}) => sum + offset, 0) / good.length;
      const variance = good.reduce((sum, {t}) => sum + (t - averageT) ** 2, 0);
      if (good.length >= 8 && variance > .15) {
        slope = clamp(good.reduce((sum, {t, offset}) => sum + (t - averageT) * (offset - averageOffset), 0) / variance, -radius * 1.5, radius * 1.5);
        move = averageOffset - slope * averageT;
      }
    }
    return {
      x: start.x + nx * (move - slope / 2), y: start.y + ny * (move - slope / 2),
      dx: dx + nx * slope, dy: dy + ny * slope
    };
  });
  return corners.map((corner, i) => {
    const a = sides.at(i - 1), b = sides[i];
    const divisor = a.dx * b.dy - a.dy * b.dx;
    if (Math.abs(divisor) < 1) return corner;
    const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / divisor;
    const adjusted = {x: a.x + t * a.dx, y: a.y + t * a.dy};
    return distance(adjusted, corner) < radius * 1.55 ? adjusted : corner;
  });
}

export function detectPage({data, width, height}) {
  const pixels = width * height;
  const grayscale = new Uint8Array(pixels);
  const histogram = new Uint32Array(256);
  let sum = 0;
  for (let i = 0; i < pixels; i++) {
    const offset = i * 4;
    const value = Math.round(data[offset] * .299 + data[offset + 1] * .587 + data[offset + 2] * .114);
    grayscale[i] = value;
    histogram[value]++;
    sum += value;
  }
  const gradient = new Uint16Array(pixels);
  const edges = new Uint8Array(pixels);
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const p = y * width + x;
      const left = grayscale[p - width - 1] + 2 * grayscale[p - 1] + grayscale[p + width - 1];
      const right = grayscale[p - width + 1] + 2 * grayscale[p + 1] + grayscale[p + width + 1];
      const above = grayscale[p - width - 1] + 2 * grayscale[p - width] + grayscale[p - width + 1];
      const below = grayscale[p + width - 1] + 2 * grayscale[p + width] + grayscale[p + width + 1];
      const strength = Math.abs(left - right) + Math.abs(above - below);
      gradient[p] = strength;
      if (strength > 96) {
        edges[p] = edges[p - 1] = edges[p + 1] = edges[p - width] = edges[p + width] = 1;
      }
    }
  }
  const minSpan = Math.min(width, height) * .28;
  const hulls = components(edges, width, height, Math.round(minSpan * 2), minSpan);
  const split = otsu(histogram, pixels, sum);
  // Bright or dark paper can give a connected outline even when individual edges have small gaps.
  for (const brighter of [true, false]) {
    const mask = Uint8Array.from(grayscale, value => (value > split) === brighter ? 1 : 0);
    hulls.push(...components(mask, width, height, Math.round(pixels * .065), minSpan));
  }

  let winner = null;
  const sample = (x, y) => grayscale[clamp(Math.round(y), 0, height - 1) * width + clamp(Math.round(x), 0, width - 1)];
  for (const outline of hulls) {
    if (outline.length < 4) continue;
    const corners = quadrilateral(outline);
    const area = polygonArea(corners) / pixels;
    const normalized = corners.map(point => ({x: point.x / (width - 1), y: point.y / (height - 1)}));
    if (area < .12 || area > .95 || !validQuad(normalized)) continue;
    if (corners.some(({x, y}) => x < 3 || y < 3 || x > width - 4 || y > height - 4)) continue;
    if (polygonArea(outline) > area * pixels * 1.19) continue;
    let support = 0, contrast = 0, weakest = 1;
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4];
      const length = distance(a, b);
      const nx = (a.y - b.y) / length, ny = (b.x - a.x) / length;
      let edgeHits = 0;
      for (let j = 1; j <= 15; j++) {
        const t = j / 16;
        const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
        contrast += sample(x + nx * 8, y + ny * 8) - sample(x - nx * 8, y - ny * 8);
        for (let shift = -5; shift <= 5; shift++) {
          const column = clamp(Math.round(x + nx * shift), 0, width - 1);
          const row = clamp(Math.round(y + ny * shift), 0, height - 1);
          if (gradient[row * width + column] > 63) {
            edgeHits++;
            break;
          }
        }
      }
      support += edgeHits / 15;
      weakest = Math.min(weakest, edgeHits / 15);
    }
    if (weakest < .27 || support < 2.3) continue;
    // Full sheets usually cover more area and have consistent contrast around their perimeter.
    const score = area * .7 + support / 4 * .23 + clamp(Math.abs(contrast / 60) / 90, 0, 1) * .26;
    if (!winner || score > winner.score) winner = {corners: normalized, score};
  }
  if (winner) {
    const estimate = winner.corners.map(({x, y}) => ({x: x * (width - 1), y: y * (height - 1)}));
    const refined = refineOutline(estimate, sample, width, height)
      .map(({x, y}) => ({x: x / (width - 1), y: y / (height - 1)}));
    if (validQuad(refined) && refined.every(({x, y}) => x > .004 && x < .996 && y > .004 && y < .996)) winner.corners = refined;
  }
  return winner;
}

// Return a projective transform mapping the four source points to the four target points.
export function projective(source, target) {
  const matrix = source.flatMap(({x, y}, i) => {
    const {x: u, y: v} = target[i];
    return [[x, y, 1, 0, 0, 0, -x * u, -y * u, u], [0, 0, 0, x, y, 1, -x * v, -y * v, v]];
  });
  for (let i = 0; i < 8; i++) {
    let pivot = i;
    for (let r = i + 1; r < 8; r++) {
      if (Math.abs(matrix[r][i]) > Math.abs(matrix[pivot][i])) pivot = r;
    }
    [matrix[i], matrix[pivot]] = [matrix[pivot], matrix[i]];
    const divisor = matrix[i][i];
    if (Math.abs(divisor) < 1e-10) throw new Error('四角位置无效，请重新调整');
    for (let c = i; c <= 8; c++) matrix[i][c] /= divisor;
    for (let r = 0; r < 8; r++) {
      if (r === i) continue;
      const factor = matrix[r][i];
      for (let c = i; c <= 8; c++) matrix[r][c] -= factor * matrix[i][c];
    }
  }
  return matrix.map(row => row[8]);
}

export const UNIT = [{x: 0, y: 0}, {x: 1, y: 0}, {x: 1, y: 1}, {x: 0, y: 1}];

export function straighten(image, corners, maxSide = 2400) {
  const sourceWidth = image.width, sourceHeight = image.height;
  const points = corners.map(({x, y}) => ({x: x * (sourceWidth - 1), y: y * (sourceHeight - 1)}));
  const naturalWidth = (distance(points[0], points[1]) + distance(points[2], points[3])) / 2;
  const naturalHeight = (distance(points[0], points[3]) + distance(points[1], points[2])) / 2;
  const scale = Math.min(1, maxSide / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(2, Math.round(naturalWidth * scale));
  const height = Math.max(2, Math.round(naturalHeight * scale));
  const [a, b, c, d, e, f, g, h] = projective(UNIT, points);
  const data = new Uint8ClampedArray(width * height * 4);
  const input = image.data;
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const z = g * u + h * v + 1;
      const sx = clamp((a * u + b * v + c) / z, 0, sourceWidth - 1.001);
      const sy = clamp((d * u + e * v + f) / z, 0, sourceHeight - 1.001);
      const left = Math.floor(sx), top = Math.floor(sy);
      const dx = sx - left, dy = sy - top;
      const start = (top * sourceWidth + left) * 4;
      const offset = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const i = start + channel;
        const upper = input[i] + dx * (input[i + 4] - input[i]);
        const lower = input[i + sourceWidth * 4] + dx * (input[i + sourceWidth * 4 + 4] - input[i + sourceWidth * 4]);
        data[offset + channel] = upper + dy * (lower - upper);
      }
      data[offset + 3] = 255;
    }
  }
  return {width, height, data};
}

export function blackAndWhite({width, height, data}) {
  const channels = new Uint8Array(width * height);
  const step = width + 1;
  const integral = new Uint32Array(step * (height + 1));
  for (let y = 0; y < height; y++) {
    let total = 0;
    for (let x = 0; x < width; x++) {
      const p = y * width + x, i = p * 4, slot = (y + 1) * step + x + 1;
      const gray = Math.round(.299 * data[i] + .587 * data[i + 1] + .114 * data[i + 2]);
      channels[p] = gray;
      total += gray;
      integral[slot] = integral[slot - step] + total;
    }
  }
  const output = new Uint8ClampedArray(data.length);
  const radius = Math.max(8, Math.round(Math.min(width, height) * .024));
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius), bottom = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - radius), right = Math.min(width, x + radius + 1);
      const sum = integral[bottom * step + right] - integral[top * step + right] -
        integral[bottom * step + left] + integral[top * step + left];
      const mean = sum / ((right - left) * (bottom - top));
      const p = y * width + x, i = p * 4;
      const threshold = clamp(mean - 12, 50, 224);
      output[i] = output[i + 1] = output[i + 2] = channels[p] < threshold ? 0 : 255;
      output[i + 3] = 255;
    }
  }
  return {width, height, data: output};
}
