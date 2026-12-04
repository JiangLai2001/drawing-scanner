import {PDFDocument} from './vendor/pdf-lib.esm.min.js';

export async function downloadPdf(records, name) {
  const pdf = await PDFDocument.create();
  for (const record of records) {
    const response = await fetch(record.scan);
    if (!response.ok) throw new Error('无法读取扫描件');
    const image = await pdf.embedJpg(await response.arrayBuffer());
    const landscape = image.width > image.height;
    const [width, height] = landscape ? [841.89, 595.28] : [595.28, 841.89];
    const page = pdf.addPage([width, height]);
    const fit = image.scaleToFit(width - 28, height - 28);
    page.drawImage(image, {...fit, x: (width - fit.width) / 2, y: (height - fit.height) / 2});
  }
  const bytes = await pdf.save();
  const url = URL.createObjectURL(new Blob([bytes], {type: 'application/pdf'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') + '.pdf';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
