import type { BoundingBox, InkPoint, InkStroke } from '../types/notebook';

/**
 * Tính khung bao nhỏ nhất của 1 nét vẽ (kèm padding mặc định 0).
 * Nếu points rỗng, trả về { x: 0, y: 0, width: 0, height: 0 }.
 */
export function computeStrokeBoundingBox(points: InkPoint[], padding = 0): BoundingBox {
  if (!points || points.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  const pad = Math.max(0, padding);
  return {
    x: minX - pad,
    y: minY - pad,
    width: Math.max(0, maxX - minX + pad * 2),
    height: Math.max(0, maxY - minY + pad * 2),
  };
}

/**
 * Gộp nhiều BoundingBox thành một khung bao chung.
 */
export function mergeBoundingBoxes(boxes: BoundingBox[], padding = 0): BoundingBox {
  if (!boxes || boxes.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const box of boxes) {
    if (box.x < minX) minX = box.x;
    if (box.y < minY) minY = box.y;
    if (box.x + box.width > maxX) maxX = box.x + box.width;
    if (box.y + box.height > maxY) maxY = box.y + box.height;
  }

  const pad = Math.max(0, padding);
  return {
    x: minX - pad,
    y: minY - pad,
    width: Math.max(0, maxX - minX + pad * 2),
    height: Math.max(0, maxY - minY + pad * 2),
  };
}

/**
 * Tính mảng độ dày biến thiên tại từng điểm cho bút máy (fountain):
 * Khi viết chậm nét đậm tối đa baseSize * 1.35, khi lướt nhanh nét mảnh xuống baseSize * 0.42,
 * làm mượt bằng trung bình trượt hệ số 0.6.
 */
export function computeFountainWidths(points: InkPoint[], baseSize: number): number[] {
  if (!points || points.length === 0) {
    return [];
  }

  const safeBase = Math.max(1, baseSize);
  const minWidth = safeBase * 0.42;
  const maxWidth = safeBase * 1.35;

  if (points.length === 1) {
    const pFactor = 0.85 + Math.min(1, Math.max(0.1, points[0].pressure || 0.5)) * 0.3;
    const single = Math.min(maxWidth, Math.max(minWidth, safeBase * pFactor));
    return [single];
  }

  const widths: number[] = [];
  // Vận tốc đoạn đầu tiên dùng cho điểm khởi đầu
  const firstDx = points[1].x - points[0].x;
  const firstDy = points[1].y - points[0].y;
  const firstDt = Math.max(1, points[1].t - points[0].t);
  const firstV = Math.hypot(firstDx, firstDy) / firstDt;
  const firstRatio = Math.min(1, Math.max(0, (firstV - 0.08) / 2.1));
  let prevSmoothed = maxWidth - firstRatio * (maxWidth - minWidth);
  widths.push(prevSmoothed);

  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const dx = curr.x - prev.x;
    const dy = curr.y - prev.y;
    const dt = Math.max(1, curr.t - prev.t);
    const velocity = Math.hypot(dx, dy) / dt; // px / ms

    const speedRatio = Math.min(1, Math.max(0, (velocity - 0.08) / 2.1));
    let targetWidth = maxWidth - speedRatio * (maxWidth - minWidth);

    // Kết hợp nhẹ lực nhấn nếu thiết bị có stylus/trackpad force
    if (typeof curr.pressure === 'number' && curr.pressure > 0 && curr.pressure !== 0.5) {
      const pressureBoost = 0.85 + Math.min(1, Math.max(0.1, curr.pressure)) * 0.3;
      targetWidth = Math.min(maxWidth, Math.max(minWidth, targetWidth * pressureBoost));
    }

    const smoothed = prevSmoothed * 0.6 + targetWidth * 0.4;
    const clamped = Math.min(maxWidth, Math.max(minWidth, smoothed));
    widths.push(clamped);
    prevSmoothed = clamped;
  }

  return widths;
}

/**
 * Rời rạc hóa đường đi của bút pixel thành các ô vuông thẳng hàng trên lưới stepSize
 * bằng thuật toán đường thẳng lưới Bresenham, loại bỏ các ô trùng lặp liên tiếp.
 */
export function discretizePixelPoints(
  points: InkPoint[],
  stepSize: number
): Array<{ x: number; y: number }> {
  if (!points || points.length === 0) {
    return [];
  }

  const grid = Math.max(2, Math.round(stepSize));
  const result: Array<{ x: number; y: number }> = [];

  const pushCell = (gx: number, gy: number) => {
    const px = gx * grid;
    const py = gy * grid;
    const last = result[result.length - 1];
    if (!last || last.x !== px || last.y !== py) {
      result.push({ x: px, y: py });
    }
  };

  let x0 = Math.floor(points[0].x / grid);
  let y0 = Math.floor(points[0].y / grid);
  pushCell(x0, y0);

  for (let i = 1; i < points.length; i++) {
    const x1 = Math.floor(points[i].x / grid);
    const y1 = Math.floor(points[i].y / grid);

    let cx = x0;
    let cy = y0;
    const dx = Math.abs(x1 - cx);
    const dy = Math.abs(y1 - cy);
    const sx = cx < x1 ? 1 : -1;
    const sy = cy < y1 ? 1 : -1;
    let err = dx - dy;

    while (true) {
      pushCell(cx, cy);
      if (cx === x1 && cy === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        cx += sx;
      }
      if (e2 < dx) {
        err += dx;
        cy += sy;
      }
    }

    x0 = x1;
    y0 = y1;
  }

  return result;
}

/**
 * Thuật toán Ray-Casting kiểm tra điểm nằm trong đa giác khép kín của công cụ lasso.
 * Nếu polygon.length < 3 trả về false.
 */
export function isPointInPolygon(
  point: { x: number; y: number },
  polygon: Array<{ x: number; y: number }>
): boolean {
  if (!polygon || polygon.length < 3) {
    return false;
  }

  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }

  return inside;
}

/**
 * Trả về true nếu tâm của stroke nằm trong lassoPolygon
 * HOẶC có ít nhất 50% số điểm mẫu của stroke nằm trong lassoPolygon.
 */
export function isStrokeInsideLasso(
  stroke: InkStroke,
  lassoPolygon: Array<{ x: number; y: number }>
): boolean {
  if (!stroke || !stroke.points || stroke.points.length === 0) {
    return false;
  }
  if (!lassoPolygon || lassoPolygon.length < 3) {
    return false;
  }

  const bbox = computeStrokeBoundingBox(stroke.points);
  const center = {
    x: bbox.x + bbox.width / 2,
    y: bbox.y + bbox.height / 2,
  };

  if (isPointInPolygon(center, lassoPolygon)) {
    return true;
  }

  let insideCount = 0;
  for (const pt of stroke.points) {
    if (isPointInPolygon(pt, lassoPolygon)) {
      insideCount++;
    }
  }

  return insideCount / stroke.points.length >= 0.5;
}

/**
 * Tính khoảng cách ngắn nhất từ điểm P đến đoạn thẳng AB.
 */
function distancePointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;

  if (lenSq === 0) {
    return Math.hypot(px - ax, py - ay);
  }

  let t = ((px - ax) * vx + (py - ay) * vy) / lenSq;
  t = Math.max(0, Math.min(1, t));

  const projX = ax + t * vx;
  const projY = ay + t * vy;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Kiểm tra khoảng cách từ eraserCenter tới từng đoạn thẳng nối các điểm liên tiếp của stroke;
 * trả về true nếu khoảng cách <= eraserRadius + stroke.size / 2.
 */
export function doesEraserHitStroke(
  stroke: InkStroke,
  eraserCenter: { x: number; y: number },
  eraserRadius: number
): boolean {
  if (!stroke || !stroke.points || stroke.points.length === 0) {
    return false;
  }

  const threshold = Math.max(0, eraserRadius) + stroke.size / 2;

  if (stroke.points.length === 1) {
    const pt = stroke.points[0];
    return Math.hypot(eraserCenter.x - pt.x, eraserCenter.y - pt.y) <= threshold;
  }

  for (let i = 0; i < stroke.points.length - 1; i++) {
    const p1 = stroke.points[i];
    const p2 = stroke.points[i + 1];
    const dist = distancePointToSegment(
      eraserCenter.x,
      eraserCenter.y,
      p1.x,
      p1.y,
      p2.x,
      p2.y
    );
    if (dist <= threshold) {
      return true;
    }
  }

  return false;
}

/**
 * Dịch chuyển toàn bộ tọa độ points của nét vẽ một đoạn (dx, dy).
 */
export function translateStroke(stroke: InkStroke, dx: number, dy: number): InkStroke {
  return {
    ...stroke,
    points: stroke.points.map((pt) => ({
      ...pt,
      x: pt.x + dx,
      y: pt.y + dy,
    })),
  };
}
