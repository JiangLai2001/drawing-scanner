import {detectPage, straighten} from './vision.js';
import {applyFilter, rotatePage} from './scan-effects.js';

self.onmessage = ({data}) => {
  const {id, type, image, corners, guide, maxSide, filter = 'bw', turns = 0} = data;
  try {
    if (type === 'detect') {
      self.postMessage({id, result: detectPage(image, guide)});
      return;
    }
    const corrected = rotatePage(straighten(image, corners, maxSide), turns);
    const scan = applyFilter(corrected, filter);
    const buffers = [...new Set([corrected.data.buffer, scan.data.buffer])];
    self.postMessage({id, result: {corrected, scan}}, buffers);
  } catch (error) {
    self.postMessage({id, error: error.message});
  }
};
