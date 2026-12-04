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
      if (x > 0 && mask[pos - 1]) { mask[pos - 1] = 0; queue[tail++] = pos - 1; }
      if (x + 1 < width && mask[pos + 1]) { mask[pos + 1] = 0; queue[tail++] = pos + 1; }
      if (mask[pos - width]) { mask[pos - width] = 0; queue[tail++] = pos - width; }
      if (mask[pos + width]) { mask[pos + width] = 0; queue[tail++] = pos + width; }
    }
    if (tail >= minSize && right - left > minSpan && bottom - top > minSpan) {
      const touches = Number(left <= 1) + Number(top <= 1) + Number(right >= width - 2) + Number(bottom >= height - 2);
      areas.push({hull: convexHull(outline), touches, size: tail});
    }
  }
  return areas;
}

function median(values) {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}

function includesPoint(points, point) {
  return points.every((start, i) => cross(start, points[(i + 1) % points.length], point) >= 0);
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
      let best = 8;
      let offset = 0;
      for (let shift = -radius; shift <= radius; shift++) {
        const inside = sample(x + nx * (shift + 2), y + ny * (shift + 2));
        const outside = sample(x + nx * (shift - 2), y + ny * (shift - 2));
        const innerBand = sample(x + nx * (shift + 5), y + ny * (shift + 5));
        const outerBand = sample(x + nx * (shift - 5), y + ny * (shift - 5));
        const evidence = Math.abs(inside - outside) * .55 + Math.abs(innerBand - outerBand) * .45 - .95 * Math.abs(shift);
        if (evidence > best) {
          best = evidence;
          offset = shift;
        }
      }
      if (best > 8) observations.push({t, offset});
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

function boundaryEvidence(points, sample, gradient, width, height) {
  const span = Math.min(width, height);
  const far = clamp(Math.round(span * .046), 8, 20);
  const near = Math.max(3, Math.round(far / 3));
  const evidence = points.map((a, index) => {
    const b = points[(index + 1) % 4];
    const length = distance(a, b);
    const nx = (a.y - b.y) / length, ny = (b.x - a.x) / length;
    let edges = 0;
    const differences = [];
    for (let j = 2; j < 15; j++) {
      const t = j / 16;
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      const inside = (sample(x + nx * near, y + ny * near) + sample(x + nx * far, y + ny * far)) / 2;
      const outside = (sample(x - nx * near, y - ny * near) + sample(x - nx * far, y - ny * far)) / 2;
      differences.push(inside - outside);
      for (let shift = -near; shift <= near; shift++) {
        const column = clamp(Math.round(x + nx * shift), 0, width - 1);
        const row = clamp(Math.round(y + ny * shift), 0, height - 1);
        if (gradient[row * width + column] > 29) {
          edges++;
          break;
        }
      }
    }
    return {edges: edges / differences.length, contrast: median(differences)};
  });
  const broad = Math.abs(median(evidence.map(side => side.contrast)));
  const sides = evidence.filter(side => side.edges >= .3 || Math.abs(side.contrast) >= 5).length;
  const support = evidence.reduce((sum, side) => sum + side.edges, 0) / 4;
  return {broad, sides, support};
}

export function detectPage({data, width, height}, guide) {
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
      if (strength > 37) {
        edges[p] = edges[p - 1] = edges[p + 1] = edges[p - width] = edges[p + width] = 1;
      }
    }
  }
  const minSpan = Math.min(width, height) * .25;
  const hulls = components(edges, width, height, Math.round(minSpan * 2), minSpan)
    .map(({hull}) => ({hull, source: 'edge'}));
  const sample = (x, y) => grayscale[clamp(Math.round(y), 0, height - 1) * width + clamp(Math.round(x), 0, width - 1)];
  const split = otsu(histogram, pixels, sum);
  const center = median([.35, .5, .65].flatMap(y => [.35, .5, .65].map(x => sample(x * width, y * height))));
  const border = median(Array.from({length: 9}, (_, i) => {
    const t = (i + 1) / 10;
    return [sample(t * width, 1), sample(t * width, height - 2), sample(1, t * height), sample(width - 2, t * height)];
  }).flat());
  const foregroundBright = center >= border;
  const thresholds = [{tone: split, brighter: true}, {tone: split, brighter: false}];
  if (Math.abs(center - border) >= 4) {
    const tone = Math.round((center + border) / 2);
    if (Math.abs(tone - split) > 2) thresholds.push({tone, brighter: foregroundBright});
  }
  let clipped = null;
  for (const {tone, brighter} of thresholds) {
    const mask = Uint8Array.from(grayscale, value => (value > tone) === brighter ? 1 : 0);
    for (const {hull, touches, size} of components(mask, width, height, Math.round(pixels * .075), minSpan)) {
      if (!touches) {
        hulls.push({hull, source: 'paper'});
        continue;
      }
      if (touches < 4 && size > pixels * .2 && brighter === foregroundBright &&
          Math.abs(center - border) >= 9 && includesPoint(hull, {x: width / 2, y: height / 2})) {
        const area = polygonArea(hull) / pixels;
        if (!clipped || area > clipped.area) clipped = {hull, area};
      }
    }
  }
  if (guide && validQuad(guide)) {
    hulls.unshift({hull: guide.map(({x, y}) => ({x: x * (width - 1), y: y * (height - 1)})), source: 'model'});
  }

  let winner = null;
  for (const {hull: outline, source} of hulls) {
    if (outline.length < 4) continue;
    const corners = source === 'model' ? outline : quadrilateral(outline);
    const area = polygonArea(corners) / pixels;
    const normalized = corners.map(point => ({x: point.x / (width - 1), y: point.y / (height - 1)}));
    if (area < .08 || area > .98 || !validQuad(normalized)) continue;
    if (corners.some(({x, y}) => x < 1.5 || y < 1.5 || x > width - 2.5 || y > height - 2.5)) continue;
    if (polygonArea(outline) > area * pixels * 1.22) continue;
    const {broad, sides, support} = boundaryEvidence(corners, sample, gradient, width, height);
    if (source !== 'model' && (sides < 3 || broad < 3.5 && source !== 'paper' || support < .26 && broad < 8)) continue;
    const score = area * .83 + support * .16 + clamp(broad / 25, 0, 1) * .24 +
      (source === 'model' ? .13 : 0);
    if (!winner || score > winner.score) winner = {corners: normalized, source, score, area};
  }
  if (clipped) {
    const alongFrame = winner && [
      point => point.x < .018, point => point.x > .982,
      point => point.y < .018, point => point.y > .982
    ].some(test => winner.corners.filter(test).length >= 2);
    const insideClippedSheet = winner && winner.area < clipped.area * .84 &&
      winner.corners.every(({x, y}) => includesPoint(clipped.hull, {x: x * (width - 1), y: y * (height - 1)}));
    if (!winner || alongFrame || insideClippedSheet) return {clipped: true};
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

export function includePaperEdges(corners, margin = .012) {
  if (!validQuad(corners)) return corners;
  const [a, b, c, d, e, f, g, h] = projective(UNIT, corners);
  const padded = UNIT.map(point => {
    const x = point.x === 0 ? -margin : 1 + margin;
    const y = point.y === 0 ? -margin : 1 + margin;
    const z = g * x + h * y + 1;
    return {x: clamp((a * x + b * y + c) / z, 0, 1), y: clamp((d * x + e * y + f) / z, 0, 1)};
  });
  return validQuad(padded) ? padded : corners;
}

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
