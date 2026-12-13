import { describe, expect, it } from 'vitest';
import type { BoundingBox, InkPoint, InkStroke } from '../src/types/notebook';
import { renderStrokesClusterForOcr } from '../src/utils/inkRenderer';
import {
  computeFountainWidths,
  computeStrokeBoundingBox,
  discretizePixelPoints,
  doesEraserHitStroke,
  isPointInPolygon,
  isStrokeInsideLasso,
  mergeBoundingBoxes,
  translateStroke,
} from '../src/utils/strokeGeometry';

function makePoint(x: number, y: number, t = 0, pressure = 0.5): InkPoint {
  return { x, y, t, pressure };
}

function makeStroke(
  points: InkPoint[],
  overrides: Partial<InkStroke> = {}
): InkStroke {
  return {
    id: overrides.id ?? 'stk_test_1',
    zone: overrides.zone ?? 'notes',
    tool: overrides.tool ?? 'gel',
    color: overrides.color ?? '#2C241B',
    size: overrides.size ?? 6,
    opacity: overrides.opacity ?? 1,
    points,
    createdAt: overrides.createdAt ?? 1700000000000,
  };
}

describe('strokeGeometry — 8 hàm hình học nét vẽ & khoanh vùng', () => {
  describe('1. Happy Path (Luồng chuẩn)', () => {
    it('computeStrokeBoundingBox tính chính xác khung bao nhỏ nhất kèm padding', () => {
      const pts = [
        makePoint(20, 50),
        makePoint(120, 30),
        makePoint(80, 110),
      ];
      expect(computeStrokeBoundingBox(pts)).toEqual({
        x: 20,
        y: 30,
        width: 100,
        height: 80,
      });

      expect(computeStrokeBoundingBox(pts, 10)).toEqual({
        x: 10,
        y: 20,
        width: 120,
        height: 100,
      });
    });

    it('mergeBoundingBoxes gộp chính xác nhiều khung bao rời nhau', () => {
      const boxes: BoundingBox[] = [
        { x: 10, y: 15, width: 40, height: 30 }, // -> max (50, 45)
        { x: 80, y: 5, width: 30, height: 65 },  // -> max (110, 70)
      ];
      expect(mergeBoundingBoxes(boxes, 5)).toEqual({
        x: 5,
        y: 0,
        width: 110,
        height: 75,
      });
    });

    it('computeFountainWidths tạo nét đậm khi viết chậm và nét thanh mảnh khi lướt nhanh trong khoảng [0.42, 1.35] * baseSize', () => {
      const baseSize = 10;
      const slowStroke = [
        makePoint(0, 0, 0),
        makePoint(2, 0, 100), // v = 0.02 px/ms (rất chậm)
        makePoint(4, 0, 200),
        makePoint(6, 0, 300),
      ];
      const fastStroke = [
        makePoint(0, 0, 0),
        makePoint(300, 0, 50), // v = 6.0 px/ms (rất nhanh)
        makePoint(600, 0, 100),
        makePoint(900, 0, 150),
      ];

      const slowWidths = computeFountainWidths(slowStroke, baseSize);
      const fastWidths = computeFountainWidths(fastStroke, baseSize);

      expect(slowWidths).toHaveLength(4);
      expect(fastWidths).toHaveLength(4);

      for (const w of [...slowWidths, ...fastWidths]) {
        expect(w).toBeGreaterThanOrEqual(baseSize * 0.42 - 1e-6);
        expect(w).toBeLessThanOrEqual(baseSize * 1.35 + 1e-6);
      }

      expect(slowWidths[3]).toBeGreaterThan(fastWidths[3]);
      expect(slowWidths[0]).toBeCloseTo(baseSize * 1.35, 2);
      expect(fastWidths[3]).toBeCloseTo(baseSize * 0.42, 2);
    });

    it('discretizePixelPoints rời rạc hóa đường chéo Bresenham đúng bội số lưới và không trùng ô liên tiếp', () => {
      const pts = [makePoint(1, 1), makePoint(17, 13)];
      const cells = discretizePixelPoints(pts, 4);

      expect(cells.length).toBeGreaterThanOrEqual(4);
      expect(cells[0]).toEqual({ x: 0, y: 0 });
      expect(cells[cells.length - 1]).toEqual({ x: 16, y: 12 });

      for (let i = 0; i < cells.length; i++) {
        expect(cells[i].x % 4).toBe(0);
        expect(cells[i].y % 4).toBe(0);
        if (i > 0) {
          const sameAsPrev =
            cells[i].x === cells[i - 1].x && cells[i].y === cells[i - 1].y;
          expect(sameAsPrev).toBe(false);
        }
      }
    });

    it('isPointInPolygon & isStrokeInsideLasso xác định đúng điểm và nét nằm trong vùng khoanh chọn', () => {
      const square = [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ];

      expect(isPointInPolygon({ x: 50, y: 50 }, square)).toBe(true);
      expect(isPointInPolygon({ x: 150, y: 50 }, square)).toBe(false);

      const insideStroke = makeStroke([
        makePoint(20, 20),
        makePoint(60, 60),
        makePoint(80, 75),
      ]);
      const outsideStroke = makeStroke([
        makePoint(130, 130),
        makePoint(180, 190),
      ]);

      expect(isStrokeInsideLasso(insideStroke, square)).toBe(true);
      expect(isStrokeInsideLasso(outsideStroke, square)).toBe(false);
    });

    it('doesEraserHitStroke phát hiện chính xác cục tẩy chạm vào đoạn giữa nét vẽ', () => {
      const stroke = makeStroke([makePoint(10, 50), makePoint(110, 50)], {
        size: 6,
      });
      // Khoảng cách từ (60, 60) tới đoạn y=50 là 10 <= radius(8) + size/2(3) = 11 -> hit!
      expect(doesEraserHitStroke(stroke, { x: 60, y: 60 }, 8)).toBe(true);
      // Khoảng cách từ (60, 70) tới đoạn y=50 là 20 > 11 -> miss!
      expect(doesEraserHitStroke(stroke, { x: 60, y: 70 }, 8)).toBe(false);
    });

    it('translateStroke dịch chuyển toàn bộ tọa độ nét vẽ bất biến (immutable)', () => {
      const original = makeStroke([makePoint(10, 20, 5), makePoint(30, 40, 15)]);
      const moved = translateStroke(original, 15, -10);

      expect(moved.points).toEqual([
        makePoint(25, 10, 5),
        makePoint(45, 30, 15),
      ]);
      // Đảm bảo không làm biến đổi mảng gốc
      expect(original.points[0]).toEqual(makePoint(10, 20, 5));
    });
  });

  describe('2. Edge Cases (Trường hợp biên)', () => {
    it('xử lý an toàn nét vẽ chỉ có 1 điểm đơn duy nhất cho mọi hàm hình học', () => {
      const singlePt = [makePoint(42, 84, 10, 0.8)];
      const singleStroke = makeStroke(singlePt, { size: 8 });

      expect(computeStrokeBoundingBox(singlePt, 0)).toEqual({
        x: 42,
        y: 84,
        width: 0,
        height: 0,
      });

      const widths = computeFountainWidths(singlePt, 8);
      expect(widths).toHaveLength(1);
      expect(widths[0]).toBeGreaterThanOrEqual(8 * 0.42);
      expect(widths[0]).toBeLessThanOrEqual(8 * 1.35);

      const pixels = discretizePixelPoints(singlePt, 4);
      expect(pixels).toEqual([{ x: 40, y: 84 }]);

      // Tẩy chạm đúng 1 điểm đơn (khoảng cách 5 <= radius 6 + 4 = 10)
      expect(doesEraserHitStroke(singleStroke, { x: 47, y: 84 }, 6)).toBe(true);
      expect(doesEraserHitStroke(singleStroke, { x: 70, y: 84 }, 6)).toBe(false);
    });

    it('doesEraserHitStroke KHÔNG xóa nhầm khi tâm tẩy nằm trên đường thẳng kéo dài ngoài hai đầu mút đoạn hữu hạn', () => {
      // Đoạn thẳng nằm ngang từ x = 0 đến x = 100 tại y = 50
      const stroke = makeStroke([makePoint(0, 50), makePoint(100, 50)], {
        size: 4, // size/2 = 2
      });

      // Tâm tẩy tại (125, 50) nằm thẳng hàng y = 50 trên đường kéo dài nhưng cách đầu mút (100, 50) là 25px > threshold (10 + 2 = 12)
      expect(doesEraserHitStroke(stroke, { x: 125, y: 50 }, 10)).toBe(false);
      // Tương tự phía bên trái (-20, 50): khoảng cách 20px > 12
      expect(doesEraserHitStroke(stroke, { x: -20, y: 50 }, 10)).toBe(false);
      // Ngay sát mép phải trong ngưỡng (111, 50): khoảng cách 11px <= 12 -> true
      expect(doesEraserHitStroke(stroke, { x: 111, y: 50 }, 10)).toBe(true);
    });

    it('doesEraserHitStroke xử lý đoạn thẳng suy biến có 2 điểm trùng khít tọa độ (lenSq === 0)', () => {
      const zeroLenStroke = makeStroke(
        [makePoint(50, 50, 0), makePoint(50, 50, 10)],
        { size: 6 }
      );
      expect(doesEraserHitStroke(zeroLenStroke, { x: 55, y: 50 }, 5)).toBe(true);
      expect(doesEraserHitStroke(zeroLenStroke, { x: 75, y: 50 }, 5)).toBe(false);
    });

    it('isStrokeInsideLasso trả về true khi tâm bounding box nằm ngoài nhưng >= 50% điểm nằm trong đa giác lõm', () => {
      const box = [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 50 },
        { x: 0, y: 50 },
      ];
      // 3 điểm nằm trong [0..50, 0..50], 1 điểm vươn xa ra (300, 300) làm tâm bbox rơi ra ngoài tại (155, 155)
      const stroke = makeStroke([
        makePoint(10, 10),
        makePoint(20, 20),
        makePoint(30, 30),
        makePoint(300, 300),
      ]);
      expect(isStrokeInsideLasso(stroke, box)).toBe(true);

      // Ngược lại chỉ có 1/4 (25%) điểm nằm trong và tâm nằm ngoài -> false
      const mostlyOutside = makeStroke([
        makePoint(10, 10),
        makePoint(200, 200),
        makePoint(250, 250),
        makePoint(300, 300),
      ]);
      expect(isStrokeInsideLasso(mostlyOutside, box)).toBe(false);
    });

    it('renderStrokesClusterForOcr bỏ qua cụm nét chấm vô tình quá nhỏ (< 8x8 px) trả về null', () => {
      const tinyDotStroke = makeStroke([
        makePoint(100, 100, 0),
        makePoint(103, 104, 12),
      ]);
      expect(renderStrokesClusterForOcr([tinyDotStroke])).toBeNull();
    });
  });

  describe('3. Failure & Invalid Input Cases (Đầu vào rỗng / suy biến / âm)', () => {
    it('trả về giá trị an toàn không ném lỗi khi mảng điểm / mảng boxes rỗng hoặc padding âm', () => {
      expect(computeStrokeBoundingBox([])).toEqual({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
      });
      expect(computeStrokeBoundingBox([makePoint(10, 20)], -50)).toEqual({
        x: 10,
        y: 20,
        width: 0,
        height: 0,
      });
      expect(mergeBoundingBoxes([])).toEqual({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
      });
      expect(computeFountainWidths([], 10)).toEqual([]);
      expect(discretizePixelPoints([], 4)).toEqual([]);
    });

    it('isPointInPolygon, isStrokeInsideLasso, doesEraserHitStroke xử lý đa giác suy biến (< 3 đỉnh) và bán kính âm', () => {
      const degeneratePoly = [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
      ];
      expect(isPointInPolygon({ x: 50, y: 50 }, [])).toBe(false);
      expect(isPointInPolygon({ x: 50, y: 50 }, degeneratePoly)).toBe(false);

      const emptyStroke = makeStroke([]);
      const validPoly = [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 50, y: 100 },
      ];
      expect(isStrokeInsideLasso(emptyStroke, validPoly)).toBe(false);
      expect(
        isStrokeInsideLasso(makeStroke([makePoint(50, 20)]), degeneratePoly)
      ).toBe(false);

      expect(doesEraserHitStroke(emptyStroke, { x: 0, y: 0 }, 15)).toBe(false);
      // Bán kính âm được kẹp về 0, chỉ còn kích thước nét size/2 = 3
      const stroke = makeStroke([makePoint(10, 10), makePoint(20, 10)], {
        size: 6,
      });
      expect(doesEraserHitStroke(stroke, { x: 15, y: 12 }, -100)).toBe(true);
      expect(doesEraserHitStroke(stroke, { x: 15, y: 20 }, -100)).toBe(false);
    });
  });
});
