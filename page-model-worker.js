import * as ort from './vendor/ort/ort.wasm.min.mjs';
import {polygonArea, validQuad} from './vision.js';

const size = 256;
const length = size * size;
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('./vendor/ort/', import.meta.url).href;
ort.env.wasm.initTimeout = 15000;
const modelUrl = new URL('./models/fastvit_t8_h_e_bifpn_256_fp32.onnx', import.meta.url);
const wasmUrl = new URL('./vendor/ort/ort-wasm-simd-threaded.wasm', import.meta.url);
let sessionPromise;
let queue = Promise.resolve();

async function loadSession() {
  const bytes = async url => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('推理文件加载失败');
    return response.arrayBuffer();
  };
  // Fetch the runtime and model together, so a slow connection does not delay the second download.
  const [weights, runtime] = await Promise.all([bytes(modelUrl), bytes(wasmUrl)]);
  ort.env.wasm.wasmBinary = runtime;
  return ort.InferenceSession.create(weights, {
    executionProviders: ['wasm'], graphOptimizationLevel: 'all'
  });
}

function inputTensor(pixels) {
  const data = new Float32Array(length * 3);
  for (let i = 0; i < length; i++) {
    const p = i * 4;
    // The upstream Python inference interface accepts OpenCV BGR images.
    data[i] = pixels[p + 2] / 255;
    data[length + i] = pixels[p + 1] / 255;
    data[length * 2 + i] = pixels[p] / 255;
  }
  return new ort.Tensor('float32', data, [1, 3, size, size]);
}

function locatePeak(heatmap, offset, width, height) {
  let peak = 0, position = 0;
  for (let i = 0; i < width * height; i++) {
    const value = heatmap[offset + i];
    if (value > peak) {
      peak = value;
      position = i;
    }
  }
  const centerX = position % width;
  const centerY = Math.floor(position / width);
  const threshold = peak * .45;
  const radius = Math.max(2, Math.round(Math.min(width, height) * .035));
  let xSum = 0, ySum = 0, weight = 0;
  for (let y = Math.max(0, centerY - radius); y <= Math.min(height - 1, centerY + radius); y++) {
    for (let x = Math.max(0, centerX - radius); x <= Math.min(width - 1, centerX + radius); x++) {
      const value = heatmap[offset + y * width + x];
      if (value <= threshold) continue;
      xSum += x * value;
      ySum += y * value;
      weight += value;
    }
  }
  return {peak, x: (weight ? xSum / weight : centerX) / (width - 1),
    y: (weight ? ySum / weight : centerY) / (height - 1)};
}

function orderCorners(points) {
  const center = {
    x: points.reduce((sum, point) => sum + point.x, 0) / 4,
    y: points.reduce((sum, point) => sum + point.y, 0) / 4
  };
  const sorted = points.slice().sort((a, b) => Math.atan2(a.y - center.y, a.x - center.x) -
    Math.atan2(b.y - center.y, b.x - center.x));
  const start = sorted.reduce((best, point, i) =>
    point.x + point.y < sorted[best].x + sorted[best].y ? i : best, 0);
  return sorted.slice(start).concat(sorted.slice(0, start)).map(({x, y}) => ({x, y}));
}

async function detect(session, pixels) {
  const tensor = inputTensor(pixels);
  const outputs = await session.run({[session.inputNames[0]]: tensor});
  const heatmap = outputs.heatmap ?? outputs[session.outputNames[0]];
  const [, channels, height, width] = heatmap.dims;
  if (channels !== 4 || height < 2 || width < 2) return null;
  const points = Array.from({length: 4}, (_, index) =>
    locatePeak(heatmap.data, index * width * height, width, height));
  const peaks = points.map(({peak}) => peak);
  if (Math.min(...peaks) < .12 || peaks.filter(peak => peak >= .25).length < 3) return null;
  const corners = orderCorners(points);
  const coverage = polygonArea(corners);
  if (!validQuad(corners) || coverage < .065 || coverage > .98 ||
      corners.some(({x, y}) => x < .004 || x > .996 || y < .004 || y > .996)) return null;
  return {corners, confidence: Math.min(...peaks)};
}

self.onmessage = ({data: {id, pixels}}) => {
  queue = queue.then(async () => {
    try {
      sessionPromise ??= loadSession();
      const result = await detect(await sessionPromise, pixels);
      self.postMessage({id, result});
    } catch {
      self.postMessage({id, unavailable: true});
    }
  });
};
