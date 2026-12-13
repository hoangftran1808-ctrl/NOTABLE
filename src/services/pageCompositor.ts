import type {
  BoundingBox,
  CreamPaperTheme,
  NoteTextBlock,
  SlidePage,
  SnipImageBlock,
  SurfaceZone,
} from '../types/notebook';
import { normalizeVietnameseText } from '../utils/id';
import { drawInkStrokes } from '../utils/inkRenderer';
import { latexToReadableUnicode } from '../utils/mathLatexParser';
import {
  computeStrokeBoundingBox,
  mergeBoundingBoxes,
} from '../utils/strokeGeometry';
import { SimpleLruCache } from '../utils/perfUtils';
import {
  hexToRgba,
  resolvePaperPalette,
  type PaperPatternType,
} from '../utils/userSettings';

export const MAX_EXPORT_CANVAS_DIM = 4096;

export interface PaperRenderOptions {
  paperPattern?: PaperPatternType;
  gridSpacing?: number;
  gridOpacity?: number;
  customPaperBg?: string;
  customPaperDot?: string;
}

const IMAGE_DECODE_CACHE_LIMIT = 64;
const imageDecodeCache = new SimpleLruCache<
  string,
  Promise<HTMLImageElement | null>
>(IMAGE_DECODE_CACHE_LIMIT);

export function clearImageDecodeCache(): void {
  imageDecodeCache.clear();
}

export const PAPER_THEME_COLORS: Record<
  CreamPaperTheme,
  { bg: string; dot: string; border: string }
> = {
  'warm-cream': { bg: '#FAF3E0', dot: '#C8BBAE', border: '#2C241B' },
  'soft-ivory': { bg: '#FDF8EC', dot: '#D1C5B7', border: '#2C241B' },
  'vintage-oat': { bg: '#F4E9CD', dot: '#BCAE9E', border: '#2C241B' },
  'matcha-mist': { bg: '#ECF4E8', dot: '#A9C2A1', border: '#2C241B' },
  'sakura-blush': { bg: '#FDF0F2', dot: '#DFB3BC', border: '#2C241B' },
  'sky-pastel': { bg: '#EDF5FC', dot: '#A9C4DC', border: '#2C241B' },
  'lavender-milk': { bg: '#F4EFFB', dot: '#C1B3D9', border: '#2C241B' },
  'peach-latte': { bg: '#FDF2E6', dot: '#DFBA98', border: '#2C241B' },
  'slate-blueprint': { bg: '#1E293B', dot: '#475569', border: '#2C241B' },
  'midnight-ink': { bg: '#1A1B26', dot: '#3B3E52', border: '#2C241B' },
  custom: { bg: '#FAF3E0', dot: '#C8BBAE', border: '#2C241B' },
};

export function getSurfaceLogicalSize(
  page: SlidePage,
  zone: SurfaceZone
): { width: number; height: number } {
  if (zone === 'slide') {
    const width = 1200;
    const ratio =
      Number.isFinite(page.slideAspectRatio) && page.slideAspectRatio > 0.2
        ? page.slideAspectRatio
        : 16 / 9;
    return {
      width,
      height: Math.max(400, Math.round(width / ratio)),
    };
  }

  return {
    width: Math.max(600, page.notesLogicalWidth || 1000),
    height: Math.max(600, page.notesLogicalHeight || 1100),
  };
}

function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  if (!src || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  const cached = imageDecodeCache.get(src);
  if (cached) {
    return cached;
  }

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => {
      imageDecodeCache.delete(src);
      resolve(null);
    };
    img.src = src;
  });

  imageDecodeCache.set(src, promise);
  return promise;
}

/**
 * Tính khung bao thế giới (World BoundingBox) bao trọn toàn bộ nội dung trên giấy chấm bi vô hạn (zone === 'notes'):
 * gồm nét mực (strokes), khối chữ Cute / công thức LaTeX (textBlocks) và ảnh cắt đề (snipBlocks),
 * hỗ trợ đầy đủ cả tọa độ âm và dương rất xa, kèm lề margin (mặc định 64px).
 * Nếu trang chưa có bất kỳ nội dung nào trên vùng 'notes', trả về khung giấy mặc định (0, 0, notesLogicalWidth, notesLogicalHeight).
 */
export function computeInfiniteNotesBounds(
  page: SlidePage,
  margin = 64
): BoundingBox {
  const notesStrokes = (page.strokes || []).filter((s) => s.zone === 'notes');
  const notesTexts = (page.textBlocks || []).filter((b) => b.zone === 'notes');
  const notesSnips = (page.snipBlocks || []).filter((b) => b.zone === 'notes');

  const boxes: BoundingBox[] = [];

  for (const stroke of notesStrokes) {
    if (stroke.points && stroke.points.length > 0) {
      boxes.push(
        computeStrokeBoundingBox(stroke.points, Math.max(4, stroke.size || 4))
      );
    }
  }

  for (const block of notesTexts) {
    const boxW = Math.max(160, block.width || 420);
    const fontSize = Math.max(
      14,
      block.fontSize || (block.kind === 'latex' ? 24 : 22)
    );
    const rawText =
      block.kind === 'latex'
        ? latexToReadableUnicode(block.content)
        : block.content;
    const charsPerLine = Math.max(
      10,
      Math.floor((boxW - 24) / Math.max(9, fontSize * 0.56))
    );
    const paragraphs = normalizeVietnameseText(rawText || '').split('\n');
    const totalLines = paragraphs.reduce(
      (sum, p) => sum + Math.max(1, Math.ceil(p.length / charsPerLine)),
      0
    );
    const boxH =
      block.kind === 'latex'
        ? Math.max(fontSize + 40, totalLines * Math.round(fontSize * 1.5) + 32)
        : Math.max(fontSize + 24, totalLines * Math.round(fontSize * 1.42) + 20);

    boxes.push({
      x: block.x,
      y: block.y,
      width: boxW,
      height: boxH,
    });
  }

  for (const snip of notesSnips) {
    const captionPad = snip.caption ? 24 : 0;
    boxes.push({
      x: snip.x,
      y: snip.y - captionPad,
      width: Math.max(20, snip.width),
      height: Math.max(20, snip.height + captionPad),
    });
  }

  if (boxes.length === 0) {
    return {
      x: 0,
      y: 0,
      width: Math.max(600, page.notesLogicalWidth || 1000),
      height: Math.max(600, page.notesLogicalHeight || 1100),
    };
  }

  const merged = mergeBoundingBoxes(boxes, Math.max(0, margin));
  const minW = 600;
  const minH = 500;
  let { x, y, width, height } = merged;

  if (width < minW) {
    x -= (minW - width) / 2;
    width = minW;
  }
  if (height < minH) {
    y -= (minH - height) / 2;
    height = minH;
  }

  return {
    x: Math.floor(x),
    y: Math.floor(y),
    width: Math.ceil(width),
    height: Math.ceil(height),
  };
}

function drawPaperBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  paperTheme: CreamPaperTheme,
  offsetX = 0,
  offsetY = 0,
  options?: PaperRenderOptions
): void {
  const palette = resolvePaperPalette(paperTheme, options);
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  const pattern: PaperPatternType = options?.paperPattern ?? 'dots';
  if (pattern === 'blank') {
    return;
  }

  const rawSpacing = options?.gridSpacing ?? 22;
  const step = Number.isFinite(rawSpacing)
    ? Math.min(36, Math.max(16, rawSpacing))
    : 22;
  const rawOpacity = options?.gridOpacity ?? 85;
  const opacity = Number.isFinite(rawOpacity)
    ? Math.min(100, Math.max(20, rawOpacity))
    : 85;
  const patternColor = hexToRgba(palette.dot, opacity);

  const startX = ((offsetX % step) + step) % step;
  const startY = ((offsetY % step) + step) % step;

  if (pattern === 'dots') {
    const radius = 1.3;
    ctx.fillStyle = patternColor;
    for (let y = startY; y < height; y += step) {
      for (let x = startX; x < width; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }

  ctx.save();
  ctx.strokeStyle = patternColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (pattern === 'grid') {
    for (let x = startX; x < width; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
  }
  for (let y = startY; y < height; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.restore();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const rawParagraphs = normalizeVietnameseText(text).split('\n');
  const allLines: string[] = [];

  for (const para of rawParagraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      allLines.push('');
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${line} ${words[i]}`;
      if (ctx.measureText(candidate).width <= Math.max(80, maxWidth)) {
        line = candidate;
      } else {
        allLines.push(line);
        line = words[i];
      }
    }
    allLines.push(line);
  }

  return allLines;
}

async function drawSnipBlocks(
  ctx: CanvasRenderingContext2D,
  snips: SnipImageBlock[]
): Promise<void> {
  for (const snip of snips) {
    const img = await loadImageSafe(snip.imageDataUrl);
    ctx.save();

    // Khung giấy cắt bài tập có bóng đổ Pixel nhẹ
    ctx.fillStyle = '#2C241B';
    ctx.fillRect(snip.x + 3, snip.y + 3, snip.width, snip.height);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(snip.x, snip.y, snip.width, snip.height);

    if (img) {
      const innerW = Math.max(8, snip.width - 8);
      const innerH = Math.max(8, snip.height - 8);
      const natW = img.naturalWidth || img.width || innerW;
      const natH = img.naturalHeight || img.height || innerH;
      const fitScale = Math.min(
        innerW / Math.max(1, natW),
        innerH / Math.max(1, natH)
      );
      const drawW = Math.max(4, natW * fitScale);
      const drawH = Math.max(4, natH * fitScale);
      const drawX = snip.x + 4 + (innerW - drawW) / 2;
      const drawY = snip.y + 4 + (innerH - drawH) / 2;
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
    }

    ctx.strokeStyle = '#2C241B';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(snip.x, snip.y, snip.width, snip.height);
    ctx.setLineDash([]);

    if (snip.caption) {
      ctx.fillStyle = '#EA580C';
      ctx.font = 'bold 13px "Quicksand", sans-serif';
      ctx.fillText(
        normalizeVietnameseText(snip.caption),
        snip.x + 6,
        Math.max(14, snip.y - 6)
      );
    }

    ctx.restore();
  }
}

function drawTextBlocksOnCanvas(
  ctx: CanvasRenderingContext2D,
  blocks: NoteTextBlock[]
): void {
  for (const block of blocks) {
    ctx.save();
    const maxW = Math.max(120, block.width || 420);

    if (block.kind === 'latex') {
      const readableMath = latexToReadableUnicode(block.content);
      const fontSize = Math.max(16, block.fontSize || 24);
      ctx.font = `600 ${fontSize}px "Georgia", "Times New Roman", "Quicksand", serif`;

      const lines = wrapTextLines(ctx, readableMath, maxW - 36);
      const lineHeight = Math.round(fontSize * 1.45);
      const boxHeight = Math.max(fontSize + 24, lines.length * lineHeight + 20);
      const measuredMax = Math.max(
        ...lines.map((l) => ctx.measureText(l).width),
        120
      );
      const boxWidth = Math.min(maxW, Math.max(160, measuredMax + 42));

      // Bóng thẻ công thức
      ctx.fillStyle = 'rgba(44, 36, 27, 0.14)';
      ctx.fillRect(block.x + 3, block.y + 3, boxWidth, boxHeight);

      // Nền thẻ công thức Toán học tinh tế
      ctx.fillStyle = '#FFFDF8';
      ctx.fillRect(block.x, block.y, boxWidth, boxHeight);

      ctx.strokeStyle = '#15803D';
      ctx.lineWidth = 2;
      ctx.strokeRect(block.x, block.y, boxWidth, boxHeight);

      // Thanh nhấn bên trái màu xanh Matcha
      ctx.fillStyle = '#15803D';
      ctx.fillRect(block.x, block.y, 6, boxHeight);

      ctx.fillStyle = block.color || '#1E1B4B';
      ctx.textBaseline = 'top';
      lines.forEach((line, idx) => {
        ctx.fillText(line, block.x + 16, block.y + 11 + idx * lineHeight);
      });
    } else {
      const fontSize = Math.max(14, block.fontSize || 22);
      const fontName = block.fontFamily || 'Mali';
      ctx.font = `600 ${fontSize}px "${fontName}", "Quicksand", sans-serif`;
      ctx.fillStyle = block.color || '#2C241B';
      ctx.textBaseline = 'top';

      const lines = wrapTextLines(ctx, block.content, maxW - 12);
      const lineHeight = Math.round(fontSize * 1.38);
      lines.forEach((line, idx) => {
        ctx.fillText(line, block.x + 4, block.y + 4 + idx * lineHeight);
      });
    }

    ctx.restore();
  }
}

/**
 * Kết xuất 1 vùng ('slide' hoặc 'notes') ra HTMLCanvasElement độ phân giải cao.
 */
export async function renderSurfaceToCanvas(
  page: SlidePage,
  zone: SurfaceZone,
  paperTheme: CreamPaperTheme = 'warm-cream',
  scale = 1.5,
  paperOptions?: PaperRenderOptions
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');

  if (zone === 'notes') {
    const bounds = computeInfiniteNotesBounds(page, 64);
    const effectiveScale = Math.min(
      scale,
      MAX_EXPORT_CANVAS_DIM / Math.max(1, bounds.width, bounds.height)
    );
    canvas.width = Math.max(1, Math.round(bounds.width * effectiveScale));
    canvas.height = Math.max(1, Math.round(bounds.height * effectiveScale));

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return canvas;
    }

    ctx.save();
    ctx.scale(effectiveScale, effectiveScale);

    const rawSpacing = paperOptions?.gridSpacing ?? 22;
    const step = Number.isFinite(rawSpacing)
      ? Math.min(36, Math.max(16, rawSpacing))
      : 22;
    const offsetX = ((-bounds.x % step) + step) % step;
    const offsetY = ((-bounds.y % step) + step) % step;
    drawPaperBackground(
      ctx,
      bounds.width,
      bounds.height,
      paperTheme,
      offsetX,
      offsetY,
      paperOptions
    );

    ctx.translate(-bounds.x, -bounds.y);

    const zoneSnips = (page.snipBlocks || []).filter((b) => b.zone === 'notes');
    if (zoneSnips.length > 0) {
      await drawSnipBlocks(ctx, zoneSnips);
    }

    const zoneStrokes = (page.strokes || []).filter((s) => s.zone === 'notes');
    drawInkStrokes(ctx, zoneStrokes);

    const zoneTexts = (page.textBlocks || []).filter((t) => t.zone === 'notes');
    drawTextBlocksOnCanvas(ctx, zoneTexts);

    ctx.restore();
    return canvas;
  }

  const logical = getSurfaceLogicalSize(page, zone);
  canvas.width = Math.max(1, Math.round(logical.width * scale));
  canvas.height = Math.max(1, Math.round(logical.height * scale));

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return canvas;
  }

  ctx.save();
  ctx.scale(scale, scale);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, logical.width, logical.height);

  if (page.slideImageDataUrl) {
    const slideImg = await loadImageSafe(page.slideImageDataUrl);
    if (slideImg) {
      ctx.drawImage(slideImg, 0, 0, logical.width, logical.height);
    }
  }

  const zoneSnips = (page.snipBlocks || []).filter((b) => b.zone === zone);
  if (zoneSnips.length > 0) {
    await drawSnipBlocks(ctx, zoneSnips);
  }

  const zoneStrokes = (page.strokes || []).filter((s) => s.zone === zone);
  drawInkStrokes(ctx, zoneStrokes);

  const zoneTexts = (page.textBlocks || []).filter((t) => t.zone === zone);
  drawTextBlocksOnCanvas(ctx, zoneTexts);

  ctx.restore();
  return canvas;
}

/**
 * Ghép trọn bộ vùng Slide + vùng Giấy chấm bi màu kem của 1 trang theo đúng layout ('split', 'stacked', 'blank-dot').
 */
export async function composeFullPageCanvas(
  page: SlidePage,
  paperTheme: CreamPaperTheme = 'warm-cream',
  scale = 1.4,
  paperOptions?: PaperRenderOptions
): Promise<HTMLCanvasElement> {
  if (page.layout === 'blank-dot' || !page.slideImageDataUrl) {
    return await renderSurfaceToCanvas(
      page,
      'notes',
      paperTheme,
      scale,
      paperOptions
    );
  }

  const [slideCanvas, notesCanvas] = await Promise.all([
    renderSurfaceToCanvas(page, 'slide', paperTheme, scale, paperOptions),
    renderSurfaceToCanvas(page, 'notes', paperTheme, scale, paperOptions),
  ]);

  const gap = Math.round(24 * scale);
  const pad = Math.round(24 * scale);

  const composed = document.createElement('canvas');

  try {
    if (page.layout === 'split') {
      // Chuẩn hóa chiều rộng cột Slide và cột Giấy chấm bi cân đối
      const colSlideW = slideCanvas.width;
      const colSlideH = slideCanvas.height;
      const colNotesW = notesCanvas.width;
      const colNotesH = notesCanvas.height;

      composed.width = pad * 2 + colSlideW + gap + colNotesW;
      composed.height = pad * 2 + Math.max(colSlideH, colNotesH);

      const ctx = composed.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#F5EFE4';
        ctx.fillRect(0, 0, composed.width, composed.height);

        // Cột trái: Slide
        ctx.strokeStyle = '#2C241B';
        ctx.lineWidth = Math.max(2, Math.round(2 * scale));
        ctx.drawImage(slideCanvas, pad, pad);
        ctx.strokeRect(pad, pad, colSlideW, colSlideH);

        // Cột phải: Giấy chấm bi màu kem
        const notesX = pad + colSlideW + gap;
        ctx.drawImage(notesCanvas, notesX, pad);
        ctx.strokeRect(notesX, pad, colNotesW, colNotesH);
      }
      return composed;
    }

    // Layout 'stacked' (Trên - Dưới)
    const targetWidth = Math.max(slideCanvas.width, notesCanvas.width);
    const slideScaledH = Math.round(
      slideCanvas.height * (targetWidth / Math.max(1, slideCanvas.width))
    );
    const notesScaledH = Math.round(
      notesCanvas.height * (targetWidth / Math.max(1, notesCanvas.width))
    );

    composed.width = pad * 2 + targetWidth;
    composed.height = pad * 2 + slideScaledH + gap + notesScaledH;

    const ctx = composed.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#F5EFE4';
      ctx.fillRect(0, 0, composed.width, composed.height);

      ctx.strokeStyle = '#2C241B';
      ctx.lineWidth = Math.max(2, Math.round(2 * scale));

      ctx.drawImage(slideCanvas, pad, pad, targetWidth, slideScaledH);
      ctx.strokeRect(pad, pad, targetWidth, slideScaledH);

      const notesY = pad + slideScaledH + gap;
      ctx.drawImage(notesCanvas, pad, notesY, targetWidth, notesScaledH);
      ctx.strokeRect(pad, notesY, targetWidth, notesScaledH);
    }

    return composed;
  } finally {
    slideCanvas.width = 0;
    slideCanvas.height = 0;
    notesCanvas.width = 0;
    notesCanvas.height = 0;
  }
}

/**
 * Cắt một vùng đề bài (cropRect theo tọa độ logic của vùng 'slide') thành PNG Data URL
 * để dán trực tiếp sang vùng giấy chấm bi màu kem.
 */
export async function cropSlideSnipDataUrl(
  page: SlidePage,
  cropRect: BoundingBox
): Promise<string | null> {
  if (cropRect.width < 12 || cropRect.height < 12) {
    return null;
  }

  const logical = getSurfaceLogicalSize(page, 'slide');
  const scale = 1.6;
  const slideCanvas = await renderSurfaceToCanvas(page, 'slide', 'warm-cream', scale);
  let out: HTMLCanvasElement | null = null;

  try {
    const sx = Math.max(0, Math.min(logical.width - 4, cropRect.x)) * scale;
    const sy = Math.max(0, Math.min(logical.height - 4, cropRect.y)) * scale;
    const sw = Math.min(slideCanvas.width - sx, cropRect.width * scale);
    const sh = Math.min(slideCanvas.height - sy, cropRect.height * scale);

    if (sw < 8 || sh < 8) {
      return null;
    }

    out = document.createElement('canvas');
    out.width = Math.round(sw);
    out.height = Math.round(sh);
    const ctx = out.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(
      slideCanvas,
      Math.round(sx),
      Math.round(sy),
      Math.round(sw),
      Math.round(sh),
      0,
      0,
      out.width,
      out.height
    );

    return out.toDataURL('image/png');
  } finally {
    slideCanvas.width = 0;
    slideCanvas.height = 0;
    if (out) {
      out.width = 0;
      out.height = 0;
    }
  }
}
