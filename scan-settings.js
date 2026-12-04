import {validQuad} from './vision.js';
import {filters} from './scan-effects.js';

export function scanSettings(value) {
  if (!value || typeof value !== 'object' || !filters.includes(value.filter) ||
      !Number.isInteger(value.turns) || value.turns < 0 || value.turns > 3 || !Array.isArray(value.corners)) return null;
  const corners = value.corners.map(point => ({x: point?.x, y: point?.y}));
  if (!corners.every(({x, y}) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 1 && y >= 0 && y <= 1) ||
      !validQuad(corners)) return null;
  return {filter: value.filter, turns: value.turns, corners};
}
