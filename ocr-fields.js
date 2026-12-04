export function parseTitle(text) {
  const clean = text.normalize('NFKC').replace(/[–—−]/g, '-');
  const labeled = clean.matchAll(/(?:图[ \t]*(?:纸[ \t]*)?(?:编[ \t]*号|号)|(?:SHEET|DRAWING)[ \t]*(?:NO\.?|NUMBER|#))[ \t]*[:：]?[ \t]*([A-Z0-9][A-Z0-9./-]*(?:[ \t]*[-./][ \t]*[A-Z0-9]+)*)/gi);
  const unlabelled = clean.match(/\b[A-Z]{1,5}[-.]\d{2,6}(?:[-.][A-Z0-9]+)?\b/);
  const candidates = [...Array.from(labeled, match => match[1]), unlabelled?.[0]];
  const number = candidates.filter(Boolean).map(value => value.replace(/\s+/g, '').replace(/[./-]+$/, '').toUpperCase())
    .find(value => value.length >= 2 && value.length <= 32 && /\d/.test(value)) || null;
  const name = clean.match(/(?:图[ \t]*(?:纸[ \t]*)?名(?:称)?|(?:SHEET|DRAWING)[ \t]*TITLE)[ \t]*[:：]?[ \t]*([^\r\n]{2,100})/i)?.[1]
    ?.trim().replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '') || null;
  return {name, number, text};
}
