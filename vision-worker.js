import {blackAndWhite, detectPage, straighten} from './vision.js';

self.onmessage = ({data}) => {
  const {id, type, image, corners, maxSide} = data;
  try {
    if (type === 'detect') {
      self.postMessage({id, result: detectPage(image)});
      return;
    }
    const corrected = straighten(image, corners, maxSide);
    const scan = blackAndWhite(corrected);
    self.postMessage({id, result: {corrected, scan}}, [corrected.data.buffer, scan.data.buffer]);
  } catch (error) {
    self.postMessage({id, error: error.message});
  }
};
