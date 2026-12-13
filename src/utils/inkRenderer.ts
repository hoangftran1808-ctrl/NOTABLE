import type { BoundingBox, InkStroke } from '../types/notebook';
import {
  computeFountainWidths,
  computeStrokeBoundingBox,
  discretizePixelPoints,
  mergeBoundingBoxes,
} from './strokeGeometry';

export interface DrawStrokeOptions {
  selected?: boolean;
  overrideColor?: string;
  overrideOpacity?: number;
}

/**
 * Vẽ 1 nét bút (gel, fountain, highlighter, pixel) lên Canvas 2D.
 * Đảm bảo ctx.save() / ctx.restore() chặt chẽ để highlighter (multiply) không ảnh hưởng nét sau.
 */
export function drawInkStroke(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  options?: DrawStrokeOptions
): void {
  const { points } = stroke;
  if (!points || points.length === 0) return;

  ctx.save();

  const color = options?.overrideColor ?? stroke.color;
  const isHighlighter = stroke.tool === 'highlighter';

  if (isHighlighter) {
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = options?.overrideOpacity ?? (stroke.opacity || 0.35);
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = options?.overrideOpacity ?? (stroke.opacity || 1.0);
  }

  // Viền sáng nhẹ khi nét đang được chọn bằng công cụ Lasso
  if (options?.selected) {
    ctx.shadowColor = '#4338CA';
    ctx.shadowBlur = 6;
  }

  if (stroke.tool === 'pixel') {
    const stepSize = Math.max(2, Math.round(stroke.size / 2));
    const cells = discretizePixelPoints(points, stepSize);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = color;
    const pixelSize = Math.max(stepSize, Math.round(stroke.size * 0.85));
    const halfOffset = Math.floor((pixelSize - stepSize) / 2);
    for (const cell of cells) {
      ctx.fillRect(cell.x - halfOffset, cell.y - halfOffset, pixelSize, pixelSize);
    }
    ctx.restore();
    return;
  }

  if (stroke.tool === 'fountain') {
    const widths = computeFountainWidths(points, stroke.size);
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (points.length === 1) {
      ctx.beginPath();
      ctx.arc(points[0].x, points[0].y, widths[0] / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const w = (widths[i] + widths[i + 1]) / 2;
      ctx.beginPath();
      ctx.lineWidth = w;
      if (i > 0) {
        const prevMidX = (points[i - 1].x + p0.x) / 2;
        const prevMidY = (points[i - 1].y + p0.y) / 2;
        const currMidX = (p0.x + p1.x) / 2;
        const currMidY = (p0.y + p1.y) / 2;
        ctx.moveTo(prevMidX, prevMidY);
        ctx.quadraticCurveTo(p0.x, p0.y, currMidX, currMidY);
      } else {
        const currMidX = (p0.x + p1.x) / 2;
        const currMidY = (p0.y + p1.y) / 2;
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(currMidX, currMidY);
      }
      ctx.stroke();
    }

    // Đoạn cuối cùng đến điểm kết thúc
    const lastIdx = points.length - 1;
    const prevLast = points[lastIdx - 1];
    const lastPt = points[lastIdx];
    ctx.beginPath();
    ctx.lineWidth = widths[lastIdx];
    ctx.moveTo((prevLast.x + lastPt.x) / 2, (prevLast.y + lastPt.y) / 2);
    ctx.lineTo(lastPt.x, lastPt.y);
    ctx.stroke();

    ctx.restore();
    return;
  }

  // Bút 'gel' và 'highlighter': Đường cong mượt Quadratic Bezier
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = isHighlighter ? Math.max(14, stroke.size * 2.2) : stroke.size;
  ctx.lineCap = isHighlighter ? 'round' : 'round';
  ctx.lineJoin = 'round';

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);

  if (points.length === 2) {
    ctx.lineTo(points[1].x, points[1].y);
  } else {
    for (let i = 1; i < points.length - 1; i++) {
      const midX = (points[i].x + points[i + 1].x) / 2;
      const midY = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
    }
    const penult = points[points.length - 2];
    const last = points[points.length - 1];
    ctx.quadraticCurveTo(penult.x, penult.y, last.x, last.y);
  }

  ctx.stroke();
  ctx.restore();
}

/**
 * Vẽ danh sách các nét mực theo thứ tự (ưu tiên vẽ highlighter ở lớp dưới để không đè mực thường).
 */
export function drawInkStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: InkStroke[],
  selectedIds?: ReadonlySet<string>
): void {
  if (!strokes || strokes.length === 0) return;

  // Vẽ dạ quang trước, bút mực sau để chữ luôn nổi rõ
  for (const s of strokes) {
    if (s.tool === 'highlighter') {
      drawInkStroke(ctx, s, { selected: selectedIds?.has(s.id) });
    }
  }
  for (const s of strokes) {
    if (s.tool !== 'highlighter') {
      drawInkStroke(ctx, s, { selected: selectedIds?.has(s.id) });
    }
  }
}

/**
 * Kết xuất cụm nét chữ viết tay ra ảnh PNG nền trắng tương phản cao để gửi cho Apple Vision OCR.
 * Nếu cụm nét quá nhỏ (< 8x8 px — chỉ là chấm vô tình), trả về null để giữ nguyên nét mực gốc!
 */
export function renderStrokesClusterForOcr(
  strokes: InkStroke[]
): { dataUrl: string; bbox: BoundingBox } | null {
  const handwritingStrokes = strokes.filter((s) => s.tool !== 'highlighter' && s.points.length > 0);
  if (handwritingStrokes.length === 0) {
    return null;
  }

  const rawBoxes = handwritingStrokes.map((s) => computeStrokeBoundingBox(s.points, 0));
  const rawMerged = mergeBoundingBoxes(rawBoxes, 0);

  // Edge case #3: Cụm nét chấm nhỏ vô tình (width < 8 && height < 8) -> không nhận diện, giữ nguyên mực
  if (rawMerged.width < 8 && rawMerged.height < 8) {
    return null;
  }

  const maxStrokeSize = Math.max(...handwritingStrokes.map((s) => s.size), 4);
  const pad = Math.max(26, maxStrokeSize * 2.5);
  const paddedBox = mergeBoundingBoxes(rawBoxes, pad);

  const scale = 2; // 2x supersampling giúp Apple Vision nhận diện dấu Tiếng Việt & mũ Toán cực chính xác
  const canvasWidth = Math.min(2800, Math.max(64, Math.ceil(paddedBox.width * scale)));
  const canvasHeight = Math.min(2800, Math.max(64, Math.ceil(paddedBox.height * scale)));

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }

  // Nền trắng tinh khiết tương phản tối đa với mực đen
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  const scaleX = canvasWidth / Math.max(1, paddedBox.width);
  const scaleY = canvasHeight / Math.max(1, paddedBox.height);
  const uniformScale = Math.min(scaleX, scaleY);

  ctx.save();
  ctx.scale(uniformScale, uniformScale);
  ctx.translate(-paddedBox.x, -paddedBox.y);

  for (const s of handwritingStrokes) {
    drawInkStroke(ctx, s, {
      overrideColor: '#111111',
      overrideOpacity: 1.0,
    });
  }
  ctx.restore();

  return {
    dataUrl:
      canvas.toDataURL('image/png') ||
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
    bbox: rawMerged,
  };
}
