import {distance, includePaperEdges, validQuad} from './vision.js';
import {filterNames} from './scan-effects.js';
import {detectWithModel} from './page-model.js';

const $ = id => document.getElementById(id);
const video = $('video');
const overlay = $('overlay');
const stage = $('stage');
const photo = $('photo');
const detector = new Worker(new URL('./vision-worker.js', import.meta.url), {type: 'module'});
const browserStore = document.documentElement.dataset.storage === 'browser' ? await import('./browser-store.js') : null;
if (browserStore) $('records-caption').textContent = '图纸照片、扫描件和识别结果保存在此设备的浏览器中。';
const pending = new Map();
let requestId = 0;
let stream, animation, framePending = false, lastFrame = 0;
let mode = 'idle', track = null, editor = null, dragging = null;
let cameraGeneration = 0, editGeneration = 0;
let liveGuide = null, guidePending = false, lastGuideAt = -Infinity, frameSize = '', clippedPage = false;
let uploadCount = 0, autoHold = null, batchRecords = [], allRecords = [];
let openedRecord = null;
const batch = Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('');
const frame = document.createElement('canvas');
const frameContext = frame.getContext('2d', {willReadFrequently: true});
const defaultCorners = () => [{x: .05, y: .05}, {x: .95, y: .05}, {x: .95, y: .95}, {x: .05, y: .95}];

detector.onmessage = ({data}) => {
  const request = pending.get(data.id);
  if (!request) return;
  pending.delete(data.id);
  if (data.error) request.reject(new Error(data.error));
  else request.resolve(data.result);
};
detector.onerror = () => {
  for (const request of pending.values()) request.reject(new Error('图像处理组件无法启动'));
  pending.clear();
};

function runVision(type, image, options = {}) {
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    pending.set(id, {resolve, reject});
    detector.postMessage({id, type, image, ...options}, [image.data.buffer]);
  });
}

function resizedCanvas(input, maxSide = 2800) {
  const width = input.videoWidth || input.width, height = input.videoHeight || input.height;
  if (!width || !height) throw new Error('相机画面尚未就绪');
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d').drawImage(input, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function drawOnCanvas(pixels) {
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  canvas.getContext('2d').putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0);
  return canvas;
}

function imageRect(width, height) {
  const box = stage.getBoundingClientRect();
  const scale = Math.min(box.width / width, box.height / height);
  const w = width * scale, h = height * scale;
  return {x: (box.width - w) / 2, y: (box.height - h) / 2, w, h, width: box.width, height: box.height};
}

function stageLabel(message, ready = false) {
  const label = $('stage-message');
  label.hidden = !message;
  label.textContent = message;
  label.dataset.ready = ready;
}

function renderStage() {
  const live = mode === 'live', editing = mode === 'edit';
  $('placeholder').hidden = mode !== 'idle';
  video.hidden = !live;
  photo.hidden = !editing;
  overlay.hidden = !live && !editing;
  $('idle-controls').hidden = mode !== 'idle';
  $('live-controls').hidden = !live;
  $('edit-controls').hidden = !editing;
  $('scan-filters').hidden = !editing;
  overlay.classList.toggle('adjustable', editing && !editor.preview && !editor.rendering);
  if (!live && !editing) {
    stageLabel('');
    return;
  }
  const image = editing ? editor.preview || editor.source : video;
  const width = image.videoWidth || image.width, height = image.videoHeight || image.height;
  if (!width || !height) return;
  const bounds = imageRect(width, height);
  const ratio = Math.min(devicePixelRatio, 2);
  overlay.width = Math.max(1, Math.round(bounds.width * ratio));
  overlay.height = Math.max(1, Math.round(bounds.height * ratio));
  const ctx = overlay.getContext('2d');
  ctx.scale(ratio, ratio);
  if (editing) {
    photo.width = width;
    photo.height = height;
    photo.getContext('2d').drawImage(image, 0, 0);
  }
  const corners = editing ? (editor.preview ? null : editor.corners) : track?.corners;
  const ready = editing || track?.stable;
  if (corners) {
    const points = corners.map(point => ({x: bounds.x + point.x * bounds.w, y: bounds.y + point.y * bounds.h}));
    ctx.fillStyle = ready ? '#72ffb629' : '#ffc8651b';
    ctx.beginPath();
    points.forEach(({x, y}, i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fill();
    const stroke = ready ? '#7affba' : '#ffce6d';
    ctx.strokeStyle = '#10241eda';
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = ready ? 2.7 : 2.2;
    ctx.stroke();
    for (const {x, y} of points) {
      ctx.fillStyle = '#0f392a';
      ctx.beginPath();
      ctx.arc(x, y, editing ? 8 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  if (editing) {
    stageLabel(editor.detecting ? '正在精裁纸张边框' : editor.rendering ? '正在生成预览' :
      editor.preview ? filterNames[editor.filter] + '扫描预览' :
      editor.model && !editor.adjusted ? '模型已找到边框，可拖动四角微调' : '拖动四角可以微调裁剪范围',
    Boolean(editor.preview || editor.model && !editor.adjusted));
  } else if (autoHold && $('auto-shutter').checked) {
    stageLabel('已拍摄，请换下一张');
  } else if (clippedPage) {
    stageLabel('请退远一点，让纸张四角都进入画面');
  } else if (track?.stable) {
    stageLabel($('auto-shutter').checked ? '已对齐，即将拍摄' : '边框已对齐，可以拍摄', true);
  } else {
    stageLabel(track ? '请保持手机稳定' : '请将纸张四角放入画面');
  }
}

function frameSignature(data, width, height) {
  const values = [];
  for (let row = 1; row < 8; row++) {
    for (let col = 1; col < 10; col++) {
      const i = (Math.floor(row * height / 8) * width + Math.floor(col * width / 10)) * 4;
      values.push((data[i] + data[i + 1] + data[i + 2]) / 3);
    }
  }
  return values;
}

function sceneChange(a, b) {
  return a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;
}

function requestLiveGuide(time, signature, generation, size) {
  const interval = track?.stable ? 1100 : 650;
  if (guidePending || time - lastGuideAt < interval) return;
  lastGuideAt = time;
  guidePending = true;
  detectWithModel(frame).then(result => {
    if (generation === cameraGeneration && mode === 'live' && size === frameSize) {
      liveGuide = result ? {corners: result.corners, signature, at: performance.now()} : null;
    }
  }).catch(() => {
    liveGuide = null;
  }).finally(() => {
    guidePending = false;
  });
}

function followCorners(corners, previous) {
  if (!previous) return corners;
  // A diamond-shaped sheet can swap which corner sorts first as the phone moves.
  return corners.reduce((best, _, offset) => {
    const shifted = corners.slice(offset).concat(corners.slice(0, offset));
    const error = shifted.reduce((sum, point, i) => sum + distance(point, previous[i]), 0);
    return error < best.error ? {corners: shifted, error} : best;
  }, {corners, error: Infinity}).corners;
}

function processLiveFrame(time) {
  if (!stream || mode !== 'live') return;
  animation = requestAnimationFrame(processLiveFrame);
  if (framePending || time - lastFrame < 95 || video.readyState < 2) return;
  lastFrame = time;
  const scale = Math.min(1, 400 / Math.max(video.videoWidth, video.videoHeight));
  frame.width = Math.round(video.videoWidth * scale);
  frame.height = Math.round(video.videoHeight * scale);
  const size = frame.width + 'x' + frame.height;
  if (frameSize !== size) {
    frameSize = size;
    liveGuide = null;
    track = null;
  }
  frameContext.drawImage(video, 0, 0, frame.width, frame.height);
  const image = frameContext.getImageData(0, 0, frame.width, frame.height);
  const signature = frameSignature(image.data, frame.width, frame.height);
  const generation = cameraGeneration;
  requestLiveGuide(time, signature, generation, size);
  const guide = liveGuide && time - liveGuide.at < 1650 && sceneChange(signature, liveGuide.signature) < 9 ?
    liveGuide.corners : undefined;
  framePending = true;
  runVision('detect', image, {guide}).then(result => {
    if (mode !== 'live' || generation !== cameraGeneration) return;
    clippedPage = Boolean(result?.clipped);
    if (!result?.corners) {
      track = !clippedPage && track && time - track.lastSeen < 220 && sceneChange(signature, track.signature) < 11 ?
        {...track, since: time, stable: false} : null;
      if (autoHold) {
        if (clippedPage) autoHold.missingSince = null;
        else {
          autoHold.missingSince ??= time;
          if (time - autoHold.missingSince > 350) autoHold = null;
        }
      }
      renderStage();
      return;
    }
    if (autoHold) {
      const change = sceneChange(signature, autoHold.signature);
      if (change > 30) autoHold = null;
      else autoHold.missingSince = null;
    }
    const aligned = followCorners(result.corners, track?.raw);
    const motion = track ? Math.max(...track.raw.map((point, i) => distance(point, aligned[i]))) : Infinity;
    const since = motion < .025 ? track.since : time;
    const proportion = motion < .012 ? .36 : .7;
    const corners = motion < .075 ? aligned.map((point, i) => ({
      x: point.x * proportion + track.corners[i].x * (1 - proportion),
      y: point.y * proportion + track.corners[i].y * (1 - proportion)
    })) : aligned;
    track = {corners, raw: aligned, stable: time - since >= 330, since, signature, lastSeen: time};
    renderStage();
    if (!autoHold && $('auto-shutter').checked && time - since > 600) capture();
  }).catch(error => {
    if (generation === cameraGeneration) setNotice(error.message);
  }).finally(() => { framePending = false; });
}

function setNotice(message = '') {
  $('notice').textContent = message;
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    setNotice('实时相机需要 HTTPS 或电脑的 localhost。你仍可导入照片并扫描。');
    return;
  }
  $('start-camera').disabled = true;
  const generation = ++cameraGeneration;
  try {
    const next = await navigator.mediaDevices.getUserMedia({
      audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 2560}, height: {ideal: 1920}}
    });
    if (generation !== cameraGeneration || $('capture-view').hidden) {
      next.getTracks().forEach(track => track.stop());
      return;
    }
    stream = next;
    video.srcObject = stream;
    await video.play();
    if (generation !== cameraGeneration || stream !== next) return;
    mode = 'live';
    renderStage();
    setNotice();
    animation = requestAnimationFrame(processLiveFrame);
  } catch (error) {
    if (generation !== cameraGeneration) return;
    stopCamera();
    const message = error.name === 'NotAllowedError' ? '请允许浏览器使用相机，再重试。' :
      '相机暂时无法打开，请检查设备，也可以先导入照片。';
    setNotice(message);
  } finally {
    $('start-camera').disabled = false;
  }
}

function stopCamera() {
  cameraGeneration++;
  cancelAnimationFrame(animation);
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
  video.srcObject = null;
  track = null;
  autoHold = null;
  liveGuide = null;
  frameSize = '';
  clippedPage = false;
  lastGuideAt = -Infinity;
  if (mode === 'live') mode = 'idle';
  renderStage();
}

async function preciseCorners(source) {
  const model = await detectWithModel(source);
  const small = resizedCanvas(source, 550);
  const result = await runVision('detect', imagePixels(small), {guide: model?.corners});
  return {corners: result?.corners && includePaperEdges(result.corners), model: result?.source === 'model', clipped: result?.clipped};
}

function capture() {
  try {
    const source = resizedCanvas(video);
    const corners = track?.corners;
    if (track?.signature) autoHold = {signature: track.signature, missingSince: null};
    if (corners && track.stable) {
      queuePage(source, {corners, turns: 0, filter: 'bw'}, {refine: true});
    } else {
      editPhoto(source, corners);
    }
  } catch (error) {
    setNotice(error.message);
  }
}

async function editPhoto(source, corners, record = null) {
  const generation = ++editGeneration;
  cancelAnimationFrame(animation);
  mode = 'edit';
  const reuseSavedCrop = Boolean(record && corners);
  editor = {source, record, corners: corners || defaultCorners(), filter: record?.settings?.filter || 'bw',
    turns: record?.settings?.turns || 0, preview: null, detecting: !reuseSavedCrop};
  $('save-page').textContent = record ? '更新扫描件' : '保存扫描件';
  $('toggle-preview').textContent = '预览扫描件';
  $('scan-filters').querySelector('input[value="' + editor.filter + '"]').checked = true;
  setEditBusy(!reuseSavedCrop);
  renderStage();
  if (reuseSavedCrop) return;
  try {
    const detected = await preciseCorners(source);
    if (generation !== editGeneration || editor.adjusted) return;
    if (detected.corners) {
      editor.corners = detected.corners;
      editor.model = detected.model;
    } else if (!corners) {
      setNotice(detected.clipped ? '纸张有部分超出画面，建议退远一点重拍，也可以手动调整裁剪。' :
        '未找到完整纸张轮廓，请拖动四角确认裁剪范围。');
    }
  } catch (error) {
    setNotice(error.message);
  } finally {
    if (generation === editGeneration) {
      editor.detecting = false;
      setEditBusy(false);
      renderStage();
    }
  }
}

function setEditBusy(busy) {
  for (const id of ['save-page', 'toggle-preview', 'rotate-page', 'scan-filters']) $(id).disabled = busy;
}

function finishEditing() {
  editGeneration++;
  editor = null;
  dragging = null;
  mode = stream ? 'live' : 'idle';
  setNotice();
  renderStage();
  if (stream) animation = requestAnimationFrame(processLiveFrame);
}

function imagePixels(canvas) {
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
}

async function togglePreview() {
  if (editor.preview) {
    editor.preview = null;
    $('toggle-preview').textContent = '预览扫描件';
    renderStage();
    return;
  }
  await showPreview();
}

async function showPreview() {
  const current = editor;
  if (!current || current.rendering) return;
  current.rendering = true;
  setEditBusy(true);
  renderStage();
  try {
    const small = resizedCanvas(current.source, 1000);
    const {scan} = await runVision('scan', imagePixels(small), {
      corners: current.corners, filter: current.filter, turns: current.turns, maxSide: 1000
    });
    if (editor !== current) return;
    editor.preview = drawOnCanvas(scan);
    $('toggle-preview').textContent = '调整裁剪';
  } catch (error) {
    if (editor === current) setNotice(error.message);
  } finally {
    if (editor === current) {
      current.rendering = false;
      setEditBusy(false);
      renderStage();
    }
  }
}

async function api(path, options) {
  const response = await fetch(path, options);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || '请求失败');
  return payload;
}

function renderBatch() {
  $('batch-count').textContent = batchRecords.length + ' 张';
  $('batch-empty').hidden = batchRecords.length !== 0;
  $('batch-list').replaceChildren(...batchRecords.map(recordCard));
  $('batch-actions').hidden = !batchRecords.some(record => !record.local);
}

async function imageOutputs(source, settings) {
  const {corrected, scan} = await runVision('scan', imagePixels(source), settings);
  const fixed = drawOnCanvas(corrected);
  const title = document.createElement('canvas');
  title.width = Math.round(fixed.width * .65);
  title.height = Math.round(fixed.height * .36);
  title.getContext('2d').drawImage(fixed, fixed.width - title.width, fixed.height - title.height,
    title.width, title.height, 0, 0, title.width, title.height);
  return {settings, scan: drawOnCanvas(scan).toDataURL('image/jpeg', .91), title: title.toDataURL('image/jpeg', .94)};
}

function sendDrawing(path, method, drawing) {
  return api(path, {method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(drawing)});
}

async function queuePage(source, settings, {refine = false} = {}) {
  const entry = {local: true, name: '扫描件 ' + (batchRecords.length + 1), status: 'processing', scan: source.toDataURL('image/jpeg', .77)};
  batchRecords.unshift(entry);
  renderBatch();
  uploadCount++;
  try {
    if (refine) {
      const detected = await preciseCorners(source);
      if (detected.clipped) {
        entry.status = 'crop-review';
        entry.retry = () => {
          batchRecords = batchRecords.filter(row => row !== entry);
          renderBatch();
          editPhoto(source);
        };
        setNotice('这张图纸的四角没有拍全，可点击本次扫描中的缩略图复核。');
        return;
      }
      if (detected.corners) settings = {...settings, corners: detected.corners};
    }
    const outputs = await imageOutputs(source, settings);
    entry.scan = outputs.scan;
    const drawing = {...outputs, batch, original: source.toDataURL('image/jpeg', .88)};
    const record = browserStore ? await browserStore.addDrawing(drawing) : await sendDrawing('/api/drawings', 'POST', drawing);
    batchRecords = batchRecords.map(row => row === entry ? record : row);
    if (!video.hidden) stageLabel('已拍摄，可继续拍下一张', true);
    setNotice('扫描件已保存，正在识别标题栏。');
  } catch (error) {
    entry.status = 'failed';
    entry.retry = () => {
      batchRecords = batchRecords.filter(row => row !== entry);
      queuePage(source, settings);
    };
    setNotice('保存失败：' + error.message + '。可点该记录重试。');
  } finally {
    uploadCount--;
    renderBatch();
    if (!$('history-view').hidden) refreshRecords();
  }
}

async function replacePage(current, settings) {
  setEditBusy(true);
  $('discard').disabled = true;
  uploadCount++;
  try {
    const drawing = await imageOutputs(current.source, settings);
    const record = browserStore ? await browserStore.replaceDrawing(current.record.id, drawing) :
      await sendDrawing('/api/drawings/' + current.record.id + '/scan', 'PUT', drawing);
    batchRecords = batchRecords.map(row => row.id === record.id ? record : row);
    allRecords = allRecords.map(row => row.id === record.id ? record : row);
    renderBatch();
    if (editor === current) {
      finishEditing();
      changeTab(true);
      openRecord(record);
      $('record-message').textContent = '扫描件已更新，正在重新识别标题栏。';
    }
  } catch (error) {
    setNotice(error.message);
  } finally {
    if (editor === current || !editor) {
      setEditBusy(false);
      $('discard').disabled = false;
    }
    uploadCount--;
  }
}

const statuses = {queued: '等待识别', processing: '处理中', complete: '已识别', review: '待复核',
  failed: '保存失败，点击重试', 'crop-review': '四角未拍全，点击复核'};

function recordCard(record) {
  const button = document.createElement('button');
  button.className = 'record-card';
  button.type = 'button';
  const thumbnail = document.createElement('img');
  thumbnail.alt = '';
  thumbnail.src = record.scan;
  thumbnail.loading = 'lazy';
  const text = document.createElement('span');
  const name = document.createElement('strong');
  name.textContent = record.name;
  const status = document.createElement('small');
  status.textContent = [record.number, statuses[record.status]].filter(Boolean).join(' · ');
  text.append(name, status);
  button.append(thumbnail, text);
  button.disabled = record.local && !record.retry;
  button.addEventListener('click', () => record.retry ? record.retry() : openRecord(record));
  return button;
}

let refreshing = false;
async function refreshRecords() {
  if (refreshing) return;
  refreshing = true;
  try {
    allRecords = browserStore ? await browserStore.listDrawings() : await api('/api/drawings');
    const byId = new Map(allRecords.map(record => [record.id, record]));
    let changed = false;
    batchRecords = batchRecords.map(record => {
      const latest = byId.get(record.id);
      if (!latest || latest.status === record.status && latest.name === record.name &&
          latest.number === record.number && latest.scan === record.scan) return record;
      changed = true;
      return latest;
    });
    if (changed) renderBatch();
    if (!$('history-view').hidden) {
      const history = $('history-list');
      const key = JSON.stringify(allRecords.map(record => [record.id, record.name, record.status, record.number, record.scan]));
      if (history.dataset.key !== key) {
        history.replaceChildren(...allRecords.map(recordCard));
        history.dataset.key = key;
      }
      $('history-message').textContent = allRecords.length ? '' : '还没有保存的图纸。';
    }
    if ($('record-dialog').open) {
      const updated = byId.get($('record-dialog').dataset.id);
      if (updated) fillRecordStatus(updated);
    }
  } catch (error) {
    if (!$('history-view').hidden) $('history-message').textContent = '读取图纸记录失败：' + error.message;
  } finally {
    refreshing = false;
  }
}

function fillRecordStatus(record) {
  openedRecord = record;
  $('record-number').textContent = record.number;
  $('record-status').textContent = statuses[record.status] + (record.issue ? ' · ' + record.issue : '');
  $('record-ocr').value = record.ocr || '';
  $('record-download').download = record.number + '.jpg';
  if ($('record-image').getAttribute('src') !== record.scan) {
    $('record-image').src = record.scan;
    $('record-download').href = record.scan;
  }
}

function openRecord(record) {
  const dialog = $('record-dialog');
  dialog.dataset.id = record.id;
  $('record-original').href = record.original;
  $('record-name').value = record.name;
  $('record-message').textContent = '';
  fillRecordStatus(record);
  if (!dialog.open) dialog.showModal();
}

function changeTab(history) {
  if (history) stopCamera();
  $('capture-view').hidden = history;
  $('history-view').hidden = !history;
  for (const [id, selected] of [['scan-tab', !history], ['history-tab', history]]) {
    $(id).classList.toggle('active', selected);
    if (selected) $(id).setAttribute('aria-current', 'page');
    else $(id).removeAttribute('aria-current');
  }
  if (history) refreshRecords();
  else renderStage();
}

$('start-camera').onclick = startCamera;
$('choose-photo').onclick = () => $('import-file').click();
$('stop-camera').onclick = stopCamera;
$('snap').onclick = capture;
$('scan-tab').onclick = () => changeTab(false);
$('history-tab').onclick = () => changeTab(true);
$('discard').onclick = () => {
  const record = editor.record;
  finishEditing();
  if (record) {
    changeTab(true);
    openRecord(record);
  }
};
$('toggle-preview').onclick = togglePreview;
$('scan-filters').onchange = event => {
  editor.filter = event.target.value;
  showPreview();
};
$('rotate-page').onclick = () => {
  editor.turns = (editor.turns + 1) % 4;
  showPreview();
};
$('auto-shutter').onchange = renderStage;
$('save-page').onclick = () => {
  const {source, corners, turns, filter, record} = editor;
  const settings = {corners, turns, filter};
  if (record) {
    replacePage(editor, settings);
    return;
  }
  finishEditing();
  queuePage(source, settings);
};
$('import-file').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = resizedCanvas(bitmap);
    bitmap.close();
    setNotice();
    await editPhoto(canvas);
  } catch {
    setNotice('无法打开该照片。请试试 JPEG 或 PNG。');
  }
};
$('sample').onclick = async () => {
  const button = $('sample');
  button.disabled = true;
  try {
    const {samplePhoto} = await import('./sample.js');
    setNotice();
    await editPhoto(samplePhoto());
  } finally {
    button.disabled = false;
  }
};

$('record-edit').onclick = async () => {
  const record = openedRecord;
  const button = $('record-edit');
  button.disabled = true;
  try {
    const original = await fetch(record.original);
    if (!original.ok) throw new Error('无法打开原图');
    const bitmap = await createImageBitmap(await original.blob());
    const canvas = resizedCanvas(bitmap);
    bitmap.close();
    if (!$('record-dialog').open || openedRecord.id !== record.id) return;
    stopCamera();
    $('record-dialog').close();
    changeTab(false);
    await editPhoto(canvas, record.settings?.corners, record);
  } catch (error) {
    $('record-message').textContent = error.message;
  } finally {
    button.disabled = false;
  }
};

async function exportDrawings(records, name, button, message) {
  button.disabled = true;
  try {
    const {downloadPdf} = await import('./export-pdf.js');
    await downloadPdf(records, name);
  } catch (error) {
    message.textContent = '无法导出 PDF：' + error.message;
  } finally {
    button.disabled = false;
  }
}

$('batch-pdf').onclick = () => exportDrawings(batchRecords.filter(row => !row.local).reverse(),
  '图纸扫描', $('batch-pdf'), $('notice'));
$('record-pdf').onclick = () => exportDrawings([openedRecord], openedRecord.name,
  $('record-pdf'), $('record-message'));

overlay.onpointerdown = event => {
  if (mode !== 'edit' || editor.preview) return;
  const bounds = imageRect(editor.source.width, editor.source.height);
  const rect = overlay.getBoundingClientRect();
  const cursor = {x: event.clientX - rect.left, y: event.clientY - rect.top};
  const index = editor.corners.findIndex(({x, y}) => distance(cursor, {x: bounds.x + x * bounds.w, y: bounds.y + y * bounds.h}) < 28);
  if (index < 0) return;
  dragging = index;
  editor.adjusted = true;
  overlay.setPointerCapture(event.pointerId);
};
overlay.onpointermove = event => {
  if (dragging === null || mode !== 'edit') return;
  const box = overlay.getBoundingClientRect();
  const bounds = imageRect(editor.source.width, editor.source.height);
  const normalize = (value, origin, length) => Math.min(1, Math.max(0, (value - origin) / length));
  const point = {x: normalize(event.clientX - box.left, bounds.x, bounds.w), y: normalize(event.clientY - box.top, bounds.y, bounds.h)};
  const corners = editor.corners.map((existing, index) => index === dragging ? point : existing);
  if (!validQuad(corners)) return;
  editor.corners = corners;
  renderStage();
};
overlay.onlostpointercapture = () => { dragging = null; };

$('rename-form').onsubmit = async event => {
  event.preventDefault();
  const id = $('record-dialog').dataset.id;
  try {
    const name = $('record-name').value;
    const updated = browserStore ? await browserStore.renameDrawing(id, name) : await api('/api/drawings/' + id, {
      method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})
    });
    $('record-name').value = updated.name;
    $('record-message').textContent = '名称已保存';
    fillRecordStatus(updated);
    refreshRecords();
  } catch (error) {
    $('record-message').textContent = error.message;
  }
};

new ResizeObserver(renderStage).observe(stage);
window.addEventListener('pagehide', stopCamera);
window.addEventListener('beforeunload', event => {
  if (uploadCount) event.preventDefault();
});
function refreshVisibleRecords() {
  if (!$('history-view').hidden || batchRecords.some(record => !record.local && ['queued', 'processing'].includes(record.status)) ||
      $('record-dialog').open) refreshRecords();
}
if (browserStore) {
  browserStore.subscribe(refreshVisibleRecords);
} else {
  const events = new EventSource('/api/drawings/events');
  events.onmessage = refreshVisibleRecords;
  events.onopen = refreshVisibleRecords;
}
setInterval(refreshVisibleRecords, 2400);
renderStage();
for (const id of ['scan-tab', 'history-tab', 'start-camera', 'choose-photo', 'sample']) $(id).disabled = false;
