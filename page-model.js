let worker;
let unavailable = false;
let warmed = false;
let sequence = 0;
const waiting = new Map();

function finish(id, result) {
  const request = waiting.get(id);
  if (!request) return;
  clearTimeout(request.timeout);
  waiting.delete(id);
  request.resolve(result);
}

function shutDown() {
  unavailable = true;
  worker?.terminate();
  for (const id of waiting.keys()) finish(id, null);
}

export function detectWithModel(source) {
  if (unavailable) return Promise.resolve(null);
  if (!worker) {
    try {
      worker = new Worker(new URL('./page-model-worker.js', import.meta.url), {type: 'module'});
      worker.onerror = shutDown;
      worker.onmessage = ({data}) => {
        if (data.unavailable) {
          shutDown();
          return;
        }
        warmed = true;
        finish(data.id, data.result);
      };
    } catch {
      shutDown();
      return Promise.resolve(null);
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.drawImage(source, 0, 0, 256, 256);
  const pixels = ctx.getImageData(0, 0, 256, 256).data;
  const id = ++sequence;
  return new Promise(resolve => {
    // A slow model download must never hold the user's scanned page indefinitely.
    const timeout = setTimeout(() => finish(id, null), warmed ? 5000 : 15000);
    waiting.set(id, {resolve, timeout});
    worker.postMessage({id, pixels}, [pixels.buffer]);
  });
}
