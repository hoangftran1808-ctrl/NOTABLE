import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSampleNotebook } from '../src/data/sampleNotebook';
import type { Notebook, OcrResult } from '../src/types/notebook';
import {
  decimateStrokePoints,
  isBoundingBoxInViewport,
  runWithConcurrency,
  SimpleLruCache,
} from '../src/utils/perfUtils';
import {
  exportNotebookToDocxBlob,
  exportNotebookToPdfBlob,
} from '../src/services/exportService';
import { clearImageDecodeCache } from '../src/services/pageCompositor';

const mockCheckNativeHealth = vi.fn();
const mockIsNativeMacApp = vi.fn();
const mockRecognizeWithAppleVision = vi.fn();

vi.mock('../src/services/nativeBridge', () => ({
  checkNativeHealth: (...args: unknown[]) => mockCheckNativeHealth(...args),
  isNativeMacApp: (...args: unknown[]) => mockIsNativeMacApp(...args),
  recognizeWithAppleVision: (...args: unknown[]) =>
    mockRecognizeWithAppleVision(...args),
  nativeShareFile: vi.fn(),
}));

import {
  clearOcrCache,
  recognizeHandwritingImage,
  setOptionalGeminiApiKey,
} from '../src/services/ocrService';

beforeAll(() => {
  if (
    typeof Blob !== 'undefined' &&
    typeof Blob.prototype.arrayBuffer !== 'function'
  ) {
    Blob.prototype.arrayBuffer = function arrayBufferPolyfill(): Promise<ArrayBuffer> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () =>
          reject(reader.error || new Error('Failed to read Blob as ArrayBuffer'));
        reader.readAsArrayBuffer(this);
      });
    };
  }
});

async function readBlobAsUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function createThreePageNotebook(): Notebook {
  const sample = createSampleNotebook();
  const basePage = sample.pages[0];
  const pages = [0, 1, 2].map((idx) => ({
    ...basePage,
    id: `perf_page_${idx + 1}`,
    index: idx,
    title: `Trang kiểm thử hiệu năng ${idx + 1}`,
    strokes: basePage.strokes.map((s) => ({ ...s, id: `${s.id}_${idx}` })),
    textBlocks: basePage.textBlocks.map((b) => ({ ...b, id: `${b.id}_${idx}` })),
    snipBlocks: [],
  }));

  return {
    ...sample,
    id: 'nb_perf_3_pages',
    title: 'Sổ Kiểm Thử Xuất Song Song 3 Trang',
    pages,
  };
}

describe('performanceOptimizations — Kiểm thử 5 trụ cột tối ưu hiệu năng KemNote Pixel', () => {
  describe('1. runWithConcurrency (src/utils/perfUtils.ts)', () => {
    it('giữ nguyên thứ tự kết quả results[index] dù các worker kết thúc lệch thứ tự', async () => {
      const delays = [45, 25, 5, 35, 10];
      const completionOrder: number[] = [];

      const results = await runWithConcurrency(
        delays,
        3,
        async (delayMs, index) => {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          completionOrder.push(index);
          return `item-${index}-delay-${delayMs}`;
        }
      );

      expect(results).toEqual([
        'item-0-delay-45',
        'item-1-delay-25',
        'item-2-delay-5',
        'item-3-delay-35',
        'item-4-delay-10',
      ]);
      // Item 2 (5ms) phải kết thúc trước item 0 (45ms)
      expect(completionOrder.indexOf(2)).toBeLessThan(completionOrder.indexOf(0));
    });

    it('không bao giờ vượt quá giới hạn concurrency và gọi onItemDone đủ items.length lần', async () => {
      const items = [1, 2, 3, 4, 5, 6, 7, 8];
      const concurrency = 3;
      let activeCount = 0;
      let maxActive = 0;
      const progressCalls: Array<{ completed: number; total: number }> = [];

      const results = await runWithConcurrency(
        items,
        concurrency,
        async (n) => {
          activeCount += 1;
          maxActive = Math.max(maxActive, activeCount);
          await new Promise((resolve) => setTimeout(resolve, 12));
          activeCount -= 1;
          return n * 10;
        },
        (completed, total) => {
          progressCalls.push({ completed, total });
        }
      );

      expect(results).toEqual([10, 20, 30, 40, 50, 60, 70, 80]);
      expect(activeCount).toBe(0);
      expect(maxActive).toBeGreaterThan(1);
      expect(maxActive).toBeLessThanOrEqual(concurrency);
      expect(progressCalls).toHaveLength(items.length);
      expect(progressCalls.map((c) => c.completed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect(progressCalls.every((c) => c.total === items.length)).toBe(true);
    });

    it('Edge cases: mảng rỗng [] trả về [], concurrency <= 0 / NaN / Infinity đều chạy an toàn', async () => {
      const worker = vi.fn(async (x: number) => x + 1);
      const onDone = vi.fn();

      const emptyRes = await runWithConcurrency([], 4, worker, onDone);
      expect(emptyRes).toEqual([]);
      expect(worker).not.toHaveBeenCalled();
      expect(onDone).not.toHaveBeenCalled();

      // concurrency <= 0 và NaN fallback về 1 (chạy tuần tự)
      for (const badConcurrency of [0, -5, Number.NaN]) {
        let active = 0;
        let maxActive = 0;
        const res = await runWithConcurrency(
          [1, 2, 3],
          badConcurrency,
          async (n) => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            await new Promise((resolve) => setTimeout(resolve, 5));
            active -= 1;
            return n * 2;
          }
        );
        expect(res).toEqual([2, 4, 6]);
        expect(maxActive).toBe(1);
      }

      // concurrency = Infinity vẫn hoàn thành an toàn
      const infRes = await runWithConcurrency(
        [1, 2, 3],
        Number.POSITIVE_INFINITY,
        async (n) => n + 100
      );
      expect(infRes).toEqual([101, 102, 103]);
    });

    it('Failure case: khi 1 worker reject, propagate đúng lỗi và không treo', async () => {
      const boomError = new Error('Worker #2 thất bại đột ngột');

      await expect(
        runWithConcurrency([0, 1, 2, 3, 4], 2, async (item) => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          if (item === 2) {
            throw boomError;
          }
          return item;
        })
      ).rejects.toThrow('Worker #2 thất bại đột ngột');
    });
  });

  describe('2. decimateStrokePoints (src/utils/perfUtils.ts)', () => {
    it('lọc bớt các điểm sub-pixel quá sát nhau và luôn giữ điểm đầu tiên & điểm cuối cùng', () => {
      const rawPoints = [
        { x: 0, y: 0, pressure: 0.5 },
        { x: 0.2, y: 0.1, pressure: 0.5 },
        { x: 0.4, y: 0.2, pressure: 0.5 },
        { x: 0.8, y: 0.3, pressure: 0.5 },
        { x: 2.0, y: 0.0, pressure: 0.6 }, // cách điểm đầu 2.0 >= 1.5 -> giữ
        { x: 2.3, y: 0.2, pressure: 0.6 },
        { x: 2.5, y: 0.4, pressure: 0.6 },
        { x: 2.6, y: 0.5, pressure: 0.7 }, // điểm cuối dù gần vẫn PHẢI giữ
      ];
      const snapshot = rawPoints.map((p) => ({ ...p }));

      const decimated = decimateStrokePoints(rawPoints, 1.5);

      expect(decimated.length).toBeLessThan(rawPoints.length);
      expect(decimated[0]).toEqual(rawPoints[0]);
      expect(decimated[decimated.length - 1]).toEqual(rawPoints[rawPoints.length - 1]);
      expect(decimated).toEqual([
        rawPoints[0],
        rawPoints[4],
        rawPoints[rawPoints.length - 1],
      ]);
      // Không mutate mảng đầu vào
      expect(rawPoints).toEqual(snapshot);
    });

    it('Edge cases: mảng 0, 1, 2 điểm trả bản sao nguyên vẹn; minDistance <= 0 hoặc NaN giữ nguyên toàn bộ', () => {
      expect(decimateStrokePoints([], 1.5)).toEqual([]);

      const onePt = [{ x: 10, y: 20 }];
      const resOne = decimateStrokePoints(onePt, 1.5);
      expect(resOne).toEqual(onePt);
      expect(resOne).not.toBe(onePt);

      const twoPts = [
        { x: 10, y: 20 },
        { x: 10.1, y: 20.1 },
      ];
      const resTwo = decimateStrokePoints(twoPts, 10);
      expect(resTwo).toEqual(twoPts);
      expect(resTwo).not.toBe(twoPts);

      const dense = [
        { x: 0, y: 0 },
        { x: 0.1, y: 0.1 },
        { x: 0.2, y: 0.2 },
        { x: 0.3, y: 0.3 },
      ];
      expect(decimateStrokePoints(dense, 0)).toEqual(dense);
      expect(decimateStrokePoints(dense, -2)).toEqual(dense);
      expect(decimateStrokePoints(dense, Number.NaN)).toEqual(dense);

      // Mọi điểm trung gian trùng điểm đầu -> vẫn giữ [đầu, cuối]
      const collapsed = [
        { x: 5, y: 5 },
        { x: 5, y: 5 },
        { x: 5, y: 5 },
        { x: 5, y: 5 },
      ];
      expect(decimateStrokePoints(collapsed, 2)).toEqual([
        { x: 5, y: 5 },
        { x: 5, y: 5 },
      ]);
    });
  });

  describe('3. isBoundingBoxInViewport (src/utils/perfUtils.ts)', () => {
    const viewport = { x: 100, y: 200, width: 800, height: 600 };

    it('trả true khi nằm trong, giao cắt hoặc nằm trong vùng đệm padding', () => {
      // Nằm gọn trong viewport
      expect(
        isBoundingBoxInViewport({ x: 200, y: 300, width: 100, height: 100 }, viewport)
      ).toBe(true);

      // Giao cắt góc trên-trái
      expect(
        isBoundingBoxInViewport({ x: 50, y: 150, width: 60, height: 60 }, viewport)
      ).toBe(true);

      // Nằm ngoài 40px nhưng padding = 80 -> true
      expect(
        isBoundingBoxInViewport(
          { x: 10, y: 250, width: 50, height: 50 },
          viewport,
          80
        )
      ).toBe(true);

      // Chấm mực 1 điểm (width = 0, height = 0) chạm đúng biên
      expect(
        isBoundingBoxInViewport({ x: 100, y: 200, width: 0, height: 0 }, viewport)
      ).toBe(true);
    });

    it('trả false khi nằm hoàn toàn ngoài khung nhìn (4 phía & tọa độ âm trên giấy vô hạn)', () => {
      // Ngoài bên trái
      expect(
        isBoundingBoxInViewport({ x: 0, y: 300, width: 50, height: 50 }, viewport)
      ).toBe(false);
      // Ngoài bên phải
      expect(
        isBoundingBoxInViewport({ x: 950, y: 300, width: 50, height: 50 }, viewport)
      ).toBe(false);
      // Ngoài phía trên
      expect(
        isBoundingBoxInViewport({ x: 300, y: 50, width: 50, height: 50 }, viewport)
      ).toBe(false);
      // Ngoài phía dưới
      expect(
        isBoundingBoxInViewport({ x: 300, y: 850, width: 50, height: 50 }, viewport)
      ).toBe(false);

      // Tọa độ âm trên giấy vô hạn
      const negativeViewport = { x: -1200, y: -900, width: 600, height: 500 };
      expect(
        isBoundingBoxInViewport(
          { x: -1000, y: -700, width: 80, height: 80 },
          negativeViewport
        )
      ).toBe(true);
      expect(
        isBoundingBoxInViewport(
          { x: -2500, y: -700, width: 80, height: 80 },
          negativeViewport,
          50
        )
      ).toBe(false);

      // padding âm hoặc NaN chuẩn hóa về 0
      expect(
        isBoundingBoxInViewport({ x: 0, y: 300, width: 90, height: 50 }, viewport, -50)
      ).toBe(false);
      expect(
        isBoundingBoxInViewport(
          { x: 0, y: 300, width: 90, height: 50 },
          viewport,
          Number.NaN
        )
      ).toBe(false);
    });
  });

  describe('4. SimpleLruCache (src/utils/perfUtils.ts)', () => {
    it('tự động đẩy phần tử ít dùng nhất (LRU), làm mới thứ tự khi get(), hỗ trợ has/delete/clear/size', () => {
      const cache = new SimpleLruCache<string, number>(3);

      cache.set('a', 1);
      cache.set('b', 2);
      cache.set('c', 3);
      expect(cache.size).toBe(3);

      // Làm mới 'a' -> thứ tự LRU hiện tại là b (cũ nhất), c, a (mới nhất)
      expect(cache.get('a')).toBe(1);
      // has() không làm thay đổi thứ tự LRU của 'b'
      expect(cache.has('b')).toBe(true);

      // Thêm 'd' -> phải đuổi 'b'
      cache.set('d', 4);
      expect(cache.size).toBe(3);
      expect(cache.has('b')).toBe(false);
      expect(cache.get('b')).toBeUndefined();
      expect(cache.has('a')).toBe(true);
      expect(cache.has('c')).toBe(true);
      expect(cache.has('d')).toBe(true);

      // Cập nhật key đã tồn tại 'c' không làm tăng size và không đuổi key khác
      cache.set('c', 33);
      expect(cache.size).toBe(3);
      expect(cache.get('c')).toBe(33);
      expect(cache.has('a')).toBe(true);
      expect(cache.has('d')).toBe(true);

      // delete & clear
      expect(cache.delete('a')).toBe(true);
      expect(cache.delete('non-existent')).toBe(false);
      expect(cache.size).toBe(2);

      cache.clear();
      expect(cache.size).toBe(0);
      expect(cache.has('c')).toBe(false);
    });

    it('Edge cases: maxSize <= 0 kẹp về 1 an toàn và lưu đúng giá trị falsy (0, "", false, null)', () => {
      const clampedZero = new SimpleLruCache<string, unknown>(0);
      clampedZero.set('k1', 0);
      expect(clampedZero.size).toBe(1);
      expect(clampedZero.get('k1')).toBe(0);

      clampedZero.set('k2', false);
      expect(clampedZero.size).toBe(1);
      expect(clampedZero.has('k1')).toBe(false);
      expect(clampedZero.get('k2')).toBe(false);

      const clampedNeg = new SimpleLruCache<string, unknown>(-10);
      clampedNeg.set('empty', '');
      expect(clampedNeg.get('empty')).toBe('');
      clampedNeg.set('nil', null);
      expect(clampedNeg.size).toBe(1);
      expect(clampedNeg.get('nil')).toBeNull();
    });
  });

  describe('5. Song song hóa Xuất Word (.docx) & PDF (.pdf) kèm onProgress (src/services/exportService.ts)', () => {
    beforeEach(() => {
      clearImageDecodeCache();
    });

    it('exportNotebookToDocxBlob trên sổ 3 trang gọi onProgress đủ 3 lần (cuối cùng completed === 3) và xuất Blob ZIP/DOCX hợp lệ', async () => {
      const nb = createThreePageNotebook();
      const progressEvents: Array<{ completed: number; total: number }> = [];

      const blob = await exportNotebookToDocxBlob(nb, (completed, total) => {
        progressEvents.push({ completed, total });
      });

      expect(blob).toBeInstanceOf(Blob);
      expect(blob.size).toBeGreaterThan(100);

      expect(progressEvents).toHaveLength(3);
      expect(progressEvents.every((e) => e.total === 3)).toBe(true);
      expect(progressEvents.map((e) => e.completed)).toEqual([1, 2, 3]);
      expect(progressEvents[progressEvents.length - 1]).toEqual({
        completed: 3,
        total: 3,
      });

      // Xác thực chữ ký ZIP PK (0x50 0x4B) của định dạng .docx OpenXML
      const bytes = await readBlobAsUint8Array(blob);
      expect(bytes[0]).toBe(0x50);
      expect(bytes[1]).toBe(0x4b);
    });

    it('exportNotebookToPdfBlob trên sổ 3 trang gọi onProgress đủ 3 lần (cuối cùng completed === 3) và xuất Blob PDF hợp lệ', async () => {
      const nb = createThreePageNotebook();
      const progressEvents: Array<{ completed: number; total: number }> = [];

      const blob = await exportNotebookToPdfBlob(nb, (completed, total) => {
        progressEvents.push({ completed, total });
      });

      expect(blob).toBeInstanceOf(Blob);
      expect(blob.size).toBeGreaterThan(100);

      expect(progressEvents).toHaveLength(3);
      expect(progressEvents.every((e) => e.total === 3)).toBe(true);
      expect(progressEvents.map((e) => e.completed)).toEqual([1, 2, 3]);
      expect(progressEvents[progressEvents.length - 1]).toEqual({
        completed: 3,
        total: 3,
      });

      // Xác thực header %PDF-
      const bytes = await readBlobAsUint8Array(blob);
      const header = new TextDecoder().decode(bytes.slice(0, 5));
      expect(header).toBe('%PDF-');
    });
  });

  describe('6. OCR LRU Cache (src/services/ocrService.ts)', () => {
    const sampleImgA = 'data:image/png;base64,AAAA_HANDWRITING_SAMPLE_A_12345';
    const sampleImgB = 'data:image/png;base64,BBBB_HANDWRITING_SAMPLE_B_67890';

    beforeEach(() => {
      clearOcrCache();
      setOptionalGeminiApiKey('');
      vi.clearAllMocks();
      mockCheckNativeHealth.mockResolvedValue({
        ok: true,
        platform: 'macos-native',
        visionAvailable: true,
      });
      mockIsNativeMacApp.mockReturnValue(true);
    });

    afterEach(() => {
      clearOcrCache();
      setOptionalGeminiApiKey('');
    });

    it('gọi recognizeHandwritingImage 2 lần cùng imageBase64 chỉ gọi Apple Vision backend đúng 1 lần và clearOcrCache() xóa sạch cache', async () => {
      const visionPayload: OcrResult = {
        text: 'Phương trình bậc hai: x^2 + 2x + 1 = 0',
        lines: [
          {
            text: 'Phương trình bậc hai: x^2 + 2x + 1 = 0',
            confidence: 0.96,
            bbox: [0.1, 0.2, 0.8, 0.3],
          },
        ],
        engine: 'apple-vision',
      };
      mockRecognizeWithAppleVision.mockResolvedValue(visionPayload);

      const first = await recognizeHandwritingImage(sampleImgA);
      const second = await recognizeHandwritingImage(sampleImgA);

      expect(first.engine).toBe('apple-vision');
      expect(first.text).toBe(visionPayload.text.normalize('NFC'));
      expect(second).toEqual(first);
      // Lần 2 trúng cache tức thì -> chỉ gọi backend đúng 1 lần
      expect(mockRecognizeWithAppleVision).toHaveBeenCalledTimes(1);

      // Mutate kết quả trả về không làm hỏng dữ liệu trong cache
      second.lines[0].bbox[0] = 999;
      const third = await recognizeHandwritingImage(sampleImgA);
      expect(third.lines[0].bbox[0]).toBe(0.1);
      expect(mockRecognizeWithAppleVision).toHaveBeenCalledTimes(1);

      // Gọi clearOcrCache() -> lần gọi tiếp theo phải gọi lại backend
      clearOcrCache();
      await recognizeHandwritingImage(sampleImgA);
      expect(mockRecognizeWithAppleVision).toHaveBeenCalledTimes(2);
    });

    it('không cache kết quả engine fallback hoặc kết quả chuỗi rỗng', async () => {
      // Trường hợp 1: Apple Vision trả chuỗi rỗng / toàn khoảng trắng -> KHÔNG cache
      mockRecognizeWithAppleVision.mockResolvedValueOnce({
        text: '   ',
        lines: [],
        engine: 'apple-vision',
      });
      mockRecognizeWithAppleVision.mockResolvedValueOnce({
        text: 'Đã nhận diện thành công ở lần thử lại',
        lines: [
          {
            text: 'Đã nhận diện thành công ở lần thử lại',
            confidence: 0.95,
            bbox: [0, 0, 1, 1],
          },
        ],
        engine: 'apple-vision',
      });

      const emptyRes = await recognizeHandwritingImage(sampleImgB);
      expect(emptyRes.text.trim()).toBe('');

      const retryRes = await recognizeHandwritingImage(sampleImgB);
      expect(retryRes.text).toBe('Đã nhận diện thành công ở lần thử lại');
      expect(mockRecognizeWithAppleVision).toHaveBeenCalledTimes(2);

      // Trường hợp 2: Engine fallback (không có native & không có Gemini key) -> KHÔNG cache
      clearOcrCache();
      vi.clearAllMocks();
      mockCheckNativeHealth.mockResolvedValue({
        ok: false,
        platform: 'web',
        visionAvailable: false,
      });
      mockIsNativeMacApp.mockReturnValue(false);

      const fallbackRes1 = await recognizeHandwritingImage(sampleImgA);
      expect(fallbackRes1.engine).toBe('fallback');
      expect(fallbackRes1.text).toBe('');

      // Sau đó bật lại native Apple Vision -> phải gọi backend (không bị kẹt cache fallback)
      mockIsNativeMacApp.mockReturnValue(true);
      mockRecognizeWithAppleVision.mockResolvedValueOnce({
        text: 'Khôi phục từ Apple Vision',
        lines: [
          { text: 'Khôi phục từ Apple Vision', confidence: 0.9, bbox: [0, 0, 1, 1] },
        ],
        engine: 'apple-vision',
      });

      const recovered = await recognizeHandwritingImage(sampleImgA);
      expect(recovered.engine).toBe('apple-vision');
      expect(recovered.text).toBe('Khôi phục từ Apple Vision');
      expect(mockRecognizeWithAppleVision).toHaveBeenCalledTimes(1);

      // Trường hợp 3: Chuỗi ảnh rỗng trả về fallback ngay lập tức
      const emptyInputRes = await recognizeHandwritingImage('');
      expect(emptyInputRes).toEqual({ text: '', lines: [], engine: 'fallback' });
    });
  });

  describe('7. Kiểm chứng tĩnh tối ưu Native macOS (macos/KemNoteApp.swift)', () => {
    it('chứa đầy đủ cơ chế chỉ mục _index.json, storageQueue, downscaleCGImageIfNeeded, OCR bất đồng bộ và hardening', () => {
      const swiftPath = path.resolve(__dirname, '../macos/KemNoteApp.swift');
      const swiftCode = fs.readFileSync(swiftPath, 'utf8');

      expect(swiftCode).toContain('_index.json');
      expect(swiftCode).toContain('storageQueue');
      expect(swiftCode).toContain('downscaleCGImageIfNeeded');
      expect(swiftCode).toContain('DispatchQueue.global(qos: .userInitiated)');
      expect(swiftCode).toContain('deinit');
      expect(swiftCode).toContain('connection.cancel()');
    });
  });
});
