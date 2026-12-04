import {parseTitle} from './ocr-fields.js';
import {scanSettings} from './scan-settings.js';

const namespace = 'drawing-scanner:' + new URL('.', import.meta.url).pathname;
const change = new EventTarget();
const images = new Map();
let opened, engine, inQueue = Promise.resolve();

function database() {
  if (!opened) {
    opened = new Promise((resolve, reject) => {
      const request = indexedDB.open(namespace, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('drawings', {keyPath: 'id'});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('浏览器无法打开本地图纸记录'));
    });
  }
  return opened;
}

function readable(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error || new Error('无法保存到浏览器'));
  });
}

function present(row) {
  const imageKey = row.id + '/' + (row.revision || '');
  if (!images.has(imageKey)) {
    images.set(imageKey, {
      original: URL.createObjectURL(row.original),
      scan: URL.createObjectURL(row.scan)
    });
  }
  const {title, manualName, original, scan, ...details} = row;
  return {...details, ...images.get(imageKey)};
}

async function readRows() {
  const db = await database();
  return readable(db.transaction('drawings').objectStore('drawings').getAll());
}

export async function listDrawings() {
  const rows = await readRows();
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows.map(present);
}

function notify() {
  change.dispatchEvent(new Event('change'));
}

async function updateDrawing(id, mutate) {
  const db = await database();
  const transaction = db.transaction('drawings', 'readwrite');
  const completion = committed(transaction);
  const store = transaction.objectStore('drawings');
  let updated;
  const request = store.getAll();
  request.onsuccess = () => {
    const rows = request.result;
    const row = rows.find(drawing => drawing.id === id);
    if (!row) return;
    updated = mutate(row, rows);
    store.put(updated);
  };
  await completion;
  if (!updated) throw new Error('没有找到这张图纸');
  notify();
  return updated;
}

export async function renameDrawing(id, name) {
  name = name.trim();
  if (!name || name.length > 120) throw new Error('图纸名称需要 1 到 120 个字符');
  return present(await updateDrawing(id, row => ({...row, name, manualName: true})));
}

async function loadEngine() {
  if (!globalThis.Tesseract) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('./ocr/tesseract.min.js', import.meta.url).href;
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error('无法加载文字识别组件'));
      };
      document.head.append(script);
    });
  }
  const {createWorker, OEM, PSM} = globalThis.Tesseract;
  const worker = await new Promise((resolve, reject) => {
    createWorker(['chi_sim', 'eng'], OEM.LSTM_ONLY, {
      workerPath: new URL('./ocr/worker.min.js', import.meta.url).href,
      corePath: new URL('./ocr/tesseract-core-lstm.wasm.js', import.meta.url).href,
      langPath: new URL('./ocr/lang', import.meta.url).href,
      workerBlobURL: false,
      errorHandler: message => reject(new Error(String(message).slice(0, 200)))
    }).then(resolve, reject);
  });
  await worker.setParameters({tessedit_pageseg_mode: PSM.SPARSE_TEXT});
  return worker;
}

async function recognize(id) {
  const drawing = await updateDrawing(id, row => ({...row, status: 'processing'}));
  try {
    if (!engine) engine = await loadEngine();
    const {data} = await engine.recognize(drawing.title);
    const {name, number, text} = parseTitle(data.text.trim().slice(0, 6000));
    await updateDrawing(id, (row, rows) => {
      if (row.revision !== drawing.revision) return row;
      const duplicate = number && rows.some(item => item.id !== id && item.number.toUpperCase() === number);
      const issue = duplicate ? '识别到重复图号 ' + number :
        number ? '' : '标题栏未提取到有效图号，已分配临时编号';
      return {...row, name: row.manualName ? row.name : name || row.name,
        number: issue ? temporaryNumber(row.id) : number, status: issue ? 'review' : 'complete', ocr: text, issue};
    });
  } catch {
    await updateDrawing(id, row => row.revision === drawing.revision ? {
      ...row, number: temporaryNumber(row.id), status: 'review', issue: '标题栏识别失败，已分配临时编号'
    } : row);
  }
}

function enqueue(id) {
  inQueue = inQueue.then(() => recognize(id)).catch(error => console.error(error));
}

const temporaryNumber = id => 'DRAW-' + id.slice(0, 8).toUpperCase();
const imageBlob = async url => (await fetch(url)).blob();

export async function addDrawing({batch, original, scan, title, settings}) {
  const [originalBlob, scanBlob, titleBlob] = await Promise.all(
    [original, scan, title].map(imageBlob)
  );
  const id = crypto.randomUUID();
  const shortId = id.slice(0, 8).toUpperCase();
  const row = {id, batch, name: '图纸 ' + shortId, number: temporaryNumber(id),
    original: originalBlob, scan: scanBlob, title: titleBlob, status: 'queued', ocr: '', issue: '',
    createdAt: new Date().toISOString(), manualName: false, settings: scanSettings(settings)};
  const db = await database();
  const transaction = db.transaction('drawings', 'readwrite');
  const completion = committed(transaction);
  transaction.objectStore('drawings').add(row);
  await completion;
  notify();
  enqueue(row.id);
  return present(row);
}

export async function replaceDrawing(id, {scan, title, settings}) {
  const checked = scanSettings(settings);
  if (!checked) throw new Error('裁剪范围或滤镜设置不正确');
  const [scanBlob, titleBlob] = await Promise.all([scan, title].map(imageBlob));
  const revision = crypto.randomUUID();
  const updated = await updateDrawing(id, row => ({
    ...row, revision, settings: checked, scan: scanBlob, title: titleBlob, status: 'queued', issue: '', ocr: ''
  }));
  enqueue(id);
  return present(updated);
}

export function subscribe(callback) {
  change.addEventListener('change', callback);
  readRows().then(rows => {
    rows.filter(row => ['queued', 'processing'].includes(row.status)).forEach(row => enqueue(row.id));
  }).catch(error => console.error(error));
}
