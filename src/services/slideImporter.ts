import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import type { SlidePage } from '../types/notebook';
import {
  generateId,
  naturalCompareStrings,
  normalizeVietnameseText,
} from '../utils/id';
import { runWithConcurrency } from '../utils/perfUtils';

const SLIDE_IMPORT_CONCURRENCY = 4;

function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

// Cấu hình Web Worker cho pdfjs-dist (Vite tự động bundle file worker cho cả Web & macOS Local Server)
try {
  if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
  }
} catch {
  // Bỏ qua trong môi trường Node/Vitest thuần
}

export type SlideImportProgressCallback = (
  current: number,
  total: number,
  label: string
) => void;

/**
 * Tạo nhanh một trang giấy chấm bi màu kem thuần túy.
 */
export function createBlankDotPage(index: number, title?: string): SlidePage {
  return {
    id: generateId('page'),
    index,
    title: normalizeVietnameseText(title || `Trang giấy chấm bi ${index + 1}`),
    layout: 'blank-dot',
    slideImageDataUrl: null,
    slideAspectRatio: 16 / 9,
    notesLogicalWidth: 1000,
    notesLogicalHeight: 1100,
    strokes: [],
    textBlocks: [],
    snipBlocks: [],
  };
}

function createSlidePageFromImage(
  index: number,
  title: string,
  imageDataUrl: string,
  aspectRatio: number
): SlidePage {
  return {
    id: generateId('page'),
    index,
    title: normalizeVietnameseText(title),
    layout: 'split',
    slideImageDataUrl: imageDataUrl,
    slideAspectRatio: Number.isFinite(aspectRatio) && aspectRatio > 0.2 ? aspectRatio : 16 / 9,
    notesLogicalWidth: 1000,
    notesLogicalHeight: 1100,
    strokes: [],
    textBlocks: [],
    snipBlocks: [],
  };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể đọc dữ liệu hình ảnh.'));
    img.src = src;
  });
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Lỗi đọc tệp hình ảnh.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Nhập tệp PDF nhiều trang qua pdfjs-dist và kết xuất từng trang thành ảnh sắc nét (~1440px rộng).
 */
export async function importPdfFile(
  file: File,
  onProgress?: SlideImportProgressCallback
): Promise<SlidePage[]> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const total = pdf.numPages;
  const baseName = normalizeVietnameseText(file.name.replace(/\.pdf$/i, ''));
  const pageNumbers = Array.from({ length: total }, (_, idx) => idx + 1);

  return await runWithConcurrency(
    pageNumbers,
    SLIDE_IMPORT_CONCURRENCY,
    async (pageNum, idx) => {
      const pdfPage = await pdf.getPage(pageNum);
      const unscaledViewport = pdfPage.getViewport({ scale: 1 });
      const targetWidth = 1440;
      const scale = Math.min(
        3.0,
        Math.max(1.2, targetWidth / Math.max(1, unscaledViewport.width))
      );
      const viewport = pdfPage.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);

      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas 2D context không khả dụng khi đọc PDF.');
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await pdfPage.render({
          canvasContext: ctx,
          viewport,
        }).promise;

        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        const aspect = viewport.width / Math.max(1, viewport.height);
        return createSlidePageFromImage(idx, `Slide ${pageNum}`, dataUrl, aspect);
      } finally {
        pdfPage.cleanup?.();
        releaseCanvas(canvas);
      }
    },
    (completed, tot) => {
      onProgress?.(completed, tot, `${baseName} — Slide ${completed}/${tot}`);
    }
  );
}

/**
 * Nhập danh sách nhiều tệp ảnh (PNG, JPG, WEBP), tự động sắp xếp thứ tự tự nhiên và tối ưu kích thước.
 */
export async function importImageFiles(
  imageFiles: File[],
  onProgress?: SlideImportProgressCallback
): Promise<SlidePage[]> {
  const sorted = [...imageFiles].sort((a, b) => naturalCompareStrings(a.name, b.name));
  const cleanTitles = sorted.map((file) =>
    normalizeVietnameseText(
      file.name.replace(/\.(png|jpe?g|webp|gif|bmp)$/i, '')
    )
  );

  return await runWithConcurrency(
    sorted,
    SLIDE_IMPORT_CONCURRENCY,
    async (file, i) => {
      const cleanTitle = cleanTitles[i];
      const rawUrl = await readFileAsDataUrl(file);
      const img = await loadImageElement(rawUrl);

      const maxEdge = 1600;
      let w = img.naturalWidth || img.width || 1280;
      let h = img.naturalHeight || img.height || 720;
      if (w > maxEdge || h > maxEdge) {
        const ratio = Math.min(maxEdge / w, maxEdge / h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      let finalDataUrl = rawUrl;

      try {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const isPng = /\.png$/i.test(file.name);
          finalDataUrl = isPng
            ? canvas.toDataURL('image/png')
            : canvas.toDataURL('image/jpeg', 0.9);
        }
      } finally {
        releaseCanvas(canvas);
      }

      return createSlidePageFromImage(
        i,
        `Slide ${i + 1}: ${cleanTitle}`,
        finalDataUrl,
        w / Math.max(1, h)
      );
    },
    (completed, tot) => {
      onProgress?.(completed, tot, `Slide ${completed}/${tot}`);
    }
  );
}

/**
 * Hỗ trợ tự động xuống dòng (word-wrap) chuẩn Tiếng Việt trên Canvas 2D.
 */
function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = normalizeVietnameseText(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let currentLine = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${currentLine} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      currentLine = candidate;
    } else {
      lines.push(currentLine);
      currentLine = words[i];
    }
  }
  lines.push(currentLine);
  return lines;
}

function guessImageMimeFromPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/jpeg';
}

/**
 * Nhập tệp bài giảng PowerPoint (.pptx): giải nén bằng JSZip, trích xuất văn bản (<a:p>/<a:t>)
 * và hình ảnh minh họa (ppt/media/*) theo từng slide rồi kết xuất lên Canvas 16:9 sắc nét.
 */
export async function importPptxFile(
  file: File,
  onProgress?: SlideImportProgressCallback
): Promise<SlidePage[]> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    throw new Error('Tệp PowerPoint (.pptx) không hợp lệ hoặc bị hỏng cấu trúc nén.');
  }

  const slideEntries: Array<{ num: number; path: string }> = [];
  zip.forEach((relativePath) => {
    const m = relativePath.match(/^ppt\/slides\/slide(\d+)\.xml$/i);
    if (m) {
      slideEntries.push({ num: parseInt(m[1], 10), path: relativePath });
    }
  });

  if (slideEntries.length === 0) {
    throw new Error('Tệp PowerPoint (.pptx) không hợp lệ hoặc không chứa trang slide nào.');
  }

  slideEntries.sort((a, b) => a.num - b.num);

  const rawPages = await runWithConcurrency(
    slideEntries,
    SLIDE_IMPORT_CONCURRENCY,
    async (entry, idx) => {
      const xmlContent = await zip.file(entry.path)?.async('string');
      if (!xmlContent) return null;

      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(xmlContent, 'application/xml');

      // Trích xuất các đoạn văn bản từ <a:p> -> các thẻ <a:t>
      const paragraphs: string[] = [];
      const pNodes = Array.from(xmlDoc.getElementsByTagName('*')).filter(
        (el) => el.localName === 'p'
      );

      for (const pNode of pNodes) {
        const tNodes = Array.from(pNode.getElementsByTagName('*')).filter(
          (el) => el.localName === 't'
        );
        const lineText = normalizeVietnameseText(
          tNodes.map((tNode) => tNode.textContent || '').join('')
        ).trim();
        if (lineText.length > 0) {
          paragraphs.push(lineText);
        }
      }

      // Tìm các ảnh minh họa nhúng trong slide qua ppt/slides/_rels/slideN.xml.rels
      const relPath = `ppt/slides/_rels/slide${entry.num}.xml.rels`;
      const mediaImages: HTMLImageElement[] = [];
      const relFile = zip.file(relPath);
      if (relFile) {
        const relXml = await relFile.async('string');
        const relDoc = parser.parseFromString(relXml, 'application/xml');
        const relNodes = Array.from(relDoc.getElementsByTagName('*')).filter(
          (el) => el.localName === 'Relationship'
        );

        for (const rel of relNodes) {
          const target = rel.getAttribute('Target') || '';
          if (/media\/.+\.(png|jpe?g|webp|gif)$/i.test(target)) {
            const normalizedMediaPath = target.startsWith('../')
              ? `ppt/${target.replace(/^\.\.\//, '')}`
              : target.replace(/^\//, '');
            const mediaEntry = zip.file(normalizedMediaPath);
            if (mediaEntry) {
              try {
                const b64 = await mediaEntry.async('base64');
                const mime = guessImageMimeFromPath(normalizedMediaPath);
                const imgEl = await loadImageElement(`data:${mime};base64,${b64}`);
                mediaImages.push(imgEl);
              } catch {
                // Bỏ qua ảnh định dạng đặc thù như EMF/WMF không hỗ trợ trên trình duyệt
              }
            }
          }
        }
      }

      // Kết xuất Slide lên Canvas 16:9 (1280 x 720)
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;

      const slideTitle = paragraphs[0] || `Slide ${idx + 1}`;
      const bodyParagraphs = paragraphs.slice(1);
      let slideDataUrl = '';

      try {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          // Nền kem sáng sạch đẹp
          ctx.fillStyle = '#FFFDF8';
          ctx.fillRect(0, 0, 1280, 720);

          ctx.strokeStyle = '#2C241B';
          ctx.lineWidth = 4;
          ctx.strokeRect(18, 18, 1244, 684);

          // Thanh tiêu đề Slide
          ctx.fillStyle = '#1E293B';
          ctx.fillRect(20, 20, 1240, 102);

          // Badge số thứ tự slide
          ctx.fillStyle = '#EA580C';
          ctx.fillRect(46, 44, 134, 52);
          ctx.fillStyle = '#FFFDF8';
          ctx.font = 'bold 24px "VT323", "Courier New", monospace';
          ctx.fillText(`SLIDE ${String(idx + 1).padStart(2, '0')}`, 62, 78);

          // Tiêu đề chính của Slide
          ctx.fillStyle = '#FFFDF8';
          ctx.font = 'bold 30px "Quicksand", "Plus Jakarta Sans", sans-serif';
          const titleLines = wrapCanvasText(ctx, slideTitle, 1020);
          ctx.fillText(titleLines[0] || slideTitle, 202, 74);
          if (titleLines[1]) {
            ctx.font = '600 22px "Quicksand", sans-serif';
            ctx.fillText(titleLines[1], 202, 104);
          }

          const hasImages = mediaImages.length > 0;
          const textMaxWidth = hasImages ? 680 : 1140;

          // Vẽ nội dung văn bản / đề bài
          let cursorY = 172;
          ctx.fillStyle = '#2C241B';
          ctx.font = '600 24px "Quicksand", "Plus Jakarta Sans", sans-serif';

          if (bodyParagraphs.length === 0 && !hasImages) {
            ctx.fillStyle = '#78716C';
            ctx.font = 'italic 23px "Quicksand", sans-serif';
            ctx.fillText('(Slide chỉ chứa tiêu đề hoặc đối tượng đồ họa vector)', 56, cursorY);
          } else {
            for (const para of bodyParagraphs) {
              if (cursorY > 660) break;
              const wrapped = wrapCanvasText(ctx, `• ${para}`, textMaxWidth);
              for (const wLine of wrapped) {
                if (cursorY > 668) break;
                ctx.fillText(wLine, 56, cursorY);
                cursorY += 36;
              }
              cursorY += 10;
            }
          }

          // Vẽ hình ảnh minh họa trích xuất từ ppt/media/* ở cột bên phải (hoặc chính giữa nếu ít chữ)
          if (hasImages) {
            const imgAreaX = bodyParagraphs.length > 0 ? 770 : 140;
            const imgAreaW = bodyParagraphs.length > 0 ? 450 : 1000;
            const perImgH = Math.floor(500 / Math.min(2, mediaImages.length));
            let imgY = 152;

            for (let m = 0; m < Math.min(2, mediaImages.length); m++) {
              const mImg = mediaImages[m];
              const iw = mImg.naturalWidth || mImg.width || 400;
              const ih = mImg.naturalHeight || mImg.height || 300;
              const fitScale = Math.min(imgAreaW / iw, (perImgH - 16) / ih);
              const dw = Math.round(iw * fitScale);
              const dh = Math.round(ih * fitScale);
              const dx = imgAreaX + Math.round((imgAreaW - dw) / 2);

              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(dx - 6, imgY - 6, dw + 12, dh + 12);
              ctx.strokeStyle = '#D6CCC2';
              ctx.lineWidth = 2;
              ctx.strokeRect(dx - 6, imgY - 6, dw + 12, dh + 12);
              ctx.drawImage(mImg, dx, imgY, dw, dh);

              imgY += dh + 26;
            }
          }

          slideDataUrl = canvas.toDataURL('image/jpeg', 0.9);
        }
      } finally {
        releaseCanvas(canvas);
      }

      return createSlidePageFromImage(
        idx,
        `Slide ${idx + 1}: ${slideTitle.slice(0, 48)}`,
        slideDataUrl,
        16 / 9
      );
    },
    (completed, tot) => {
      onProgress?.(completed, tot, `PPTX Slide ${completed}/${tot}`);
    }
  );

  const pages: SlidePage[] = rawPages
    .filter((p): p is SlidePage => p !== null)
    .map((p, i) => ({ ...p, index: i }));

  if (pages.length === 0) {
    throw new Error('Không trích xuất được trang slide nào từ tệp .pptx này.');
  }

  return pages;
}

/**
 * Tự động phân loại và nhập danh sách tệp bài giảng (PDF, PNG/JPG/WEBP, PPTX).
 */
export async function importSlideFiles(
  files: File[],
  onProgress?: SlideImportProgressCallback
): Promise<SlidePage[]> {
  if (!files || files.length === 0) return [];

  const pdfFiles: File[] = [];
  const pptxFiles: File[] = [];
  const imageFiles: File[] = [];

  for (const file of files) {
    const lower = normalizeVietnameseText(file.name).toLowerCase();
    const mime = (file.type || '').toLowerCase();

    if (lower.endsWith('.pdf') || mime === 'application/pdf') {
      pdfFiles.push(file);
    } else if (
      lower.endsWith('.pptx') ||
      mime.includes('presentationml.presentation')
    ) {
      pptxFiles.push(file);
    } else if (
      /\.(png|jpe?g|webp|gif|bmp)$/i.test(lower) ||
      mime.startsWith('image/')
    ) {
      imageFiles.push(file);
    }
  }

  const allPages: SlidePage[] = [];

  for (const pdf of pdfFiles) {
    const pages = await importPdfFile(pdf, onProgress);
    allPages.push(...pages);
  }

  for (const pptx of pptxFiles) {
    const pages = await importPptxFile(pptx, onProgress);
    allPages.push(...pages);
  }

  if (imageFiles.length > 0) {
    const pages = await importImageFiles(imageFiles, onProgress);
    allPages.push(...pages);
  }

  return allPages.map((p, idx) => ({
    ...p,
    index: idx,
  }));
}
