import * as pdfjsLib from 'pdfjs-dist';
// ?worker&inline: воркер инлайнится в бандл и работает из file:// (Electron)
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&inline';
import type { ImageEl, Pt } from './types';

let workerReady = false;
function ensurePdfWorker(): void {
  if (workerReady) return;
  workerReady = true;
  if (!pdfjsLib.GlobalWorkerOptions.workerPort) {
    pdfjsLib.GlobalWorkerOptions.workerPort = new PdfWorker();
  }
}

const PDF_PAGE_W = 900; // юниты сцены
const PDF_PAGE_GAP = 48;
const PDF_MAX_PAGES = 30;

export async function renderPdfPages(
  dataUrl: string,
  origin: () => Pick<Pt, 'x' | 'y'>,
  nextId: () => string,
): Promise<ImageEl[]> {
  ensurePdfWorker();
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(base64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  // без eval: CSP запрещает его, а pdf.js иначе пробует new Function для шрифтов
  const pdf = await pdfjsLib.getDocument({ data: u8, isEvalSupported: false }).promise;
  const cv = document.createElement('canvas');
  try {
    const { x, y: top } = origin();
    let y = top;
    const imgs: ImageEl[] = [];
    const pages = Math.min(pdf.numPages, PDF_MAX_PAGES);
    for (let p = 1; p <= pages; p++) {
      const page = await pdf.getPage(p);
      try {
        const vp0 = page.getViewport({ scale: 1 });
        const scale = PDF_PAGE_W / vp0.width;
        const vp = page.getViewport({ scale: scale * 2 }); // 2x для чёткости
        cv.width = Math.ceil(vp.width);
        cv.height = Math.ceil(vp.height);
        const c2 = cv.getContext('2d')!;
        c2.fillStyle = '#ffffff';
        c2.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: c2, viewport: vp }).promise;
        const h = vp0.height * scale;
        imgs.push({ id: nextId(), type: 'image', src: cv.toDataURL('image/jpeg', 0.9), x, y, w: PDF_PAGE_W, h });
        y += h + PDF_PAGE_GAP;
      } finally {
        page.cleanup();
      }
    }
    return imgs;
  } finally {
    cv.width = 0;
    cv.height = 0;
    await pdf.destroy();
  }
}
