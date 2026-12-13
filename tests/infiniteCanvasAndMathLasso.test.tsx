import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { NoteSurface } from '../src/components/editor/NoteSurface';
import { createSampleNotebook } from '../src/data/sampleNotebook';
import {
  exportCurrentPageToPngBlob,
  exportNotebookToDocxBlob,
} from '../src/services/exportService';
import { deleteNotebook, listNotebooks } from '../src/services/notebookRepository';
import {
  computeInfiniteNotesBounds,
  MAX_EXPORT_CANVAS_DIM,
  renderSurfaceToCanvas,
} from '../src/services/pageCompositor';
import { createBlankDotPage } from '../src/services/slideImporter';
import type {
  InfiniteCamera,
  Notebook,
  PenToolConfig,
  SlidePage,
} from '../src/types/notebook';
import {
  clampInfiniteZoom,
  computeDotGridBackgroundStyle,
  computeFitCameraForBounds,
  DEFAULT_INFINITE_CAMERA,
  DOT_GRID_STEP,
  MAX_INFINITE_ZOOM,
  MIN_INFINITE_ZOOM,
  screenToWorld,
  worldToScreen,
  zoomCameraAtScreenPoint,
} from '../src/utils/infiniteCanvas';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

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

async function flushAsyncUi(cycles = 4): Promise<void> {
  for (let i = 0; i < cycles; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

function parsePxPair(cssValue: string): [number, number] {
  const parts = cssValue.trim().split(/\s+/);
  expect(parts).toHaveLength(2);
  return [parseFloat(parts[0]), parseFloat(parts[1])];
}

describe('infiniteCanvasAndMathLasso — Giấy Chấm Bi Vô Hạn & ∑ Khoanh Toán Tùy Chọn', () => {
  // =========================================================================
  // 1. INFINITE CANVAS PURE MATH (src/utils/infiniteCanvas.ts)
  // =========================================================================
  describe('1. Infinite Canvas Math (src/utils/infiniteCanvas.ts)', () => {
    it('screenToWorld và worldToScreen là phép biến đổi nghịch đảo chính xác trên cả tọa độ âm và dương ở nhiều mức zoom', () => {
      const testPoints = [
        { x: -1200, y: -850 },
        { x: 3400, y: 2100 },
        { x: 0, y: 0 },
        { x: -42.75, y: 999.25 },
      ];
      const cameras: InfiniteCamera[] = [
        { panX: 0, panY: 0, zoom: 1.0 },
        { panX: 320, panY: -180, zoom: 0.5 },
        { panX: -1450, panY: 640, zoom: 2.2 },
      ];

      for (const cam of cameras) {
        for (const worldPt of testPoints) {
          const screenPt = worldToScreen(worldPt, cam);
          const roundTripWorld = screenToWorld(screenPt, cam);
          expect(roundTripWorld.x).toBeCloseTo(worldPt.x, 6);
          expect(roundTripWorld.y).toBeCloseTo(worldPt.y, 6);

          const roundTripScreen = worldToScreen(roundTripWorld, cam);
          expect(roundTripScreen.x).toBeCloseTo(screenPt.x, 6);
          expect(roundTripScreen.y).toBeCloseTo(screenPt.y, 6);
        }
      }
    });

    it('zoomCameraAtScreenPoint giữ cố định điểm thế giới ngay dưới con trỏ khi zoom vào và zoom ra', () => {
      const initialCam: InfiniteCamera = { panX: -240, panY: 165, zoom: 0.8 };
      const focalCursor = { x: 412, y: 289 };

      const worldBefore = screenToWorld(focalCursor, initialCam);

      // Zoom vào (0.8 -> 2.1)
      const zoomedIn = zoomCameraAtScreenPoint(initialCam, 2.1, focalCursor);
      expect(zoomedIn.zoom).toBeCloseTo(2.1, 6);
      const worldAfterIn = screenToWorld(focalCursor, zoomedIn);
      expect(worldAfterIn.x).toBeCloseTo(worldBefore.x, 6);
      expect(worldAfterIn.y).toBeCloseTo(worldBefore.y, 6);

      // Zoom ra (2.1 -> 0.5)
      const zoomedOut = zoomCameraAtScreenPoint(zoomedIn, 0.5, focalCursor);
      expect(zoomedOut.zoom).toBeCloseTo(0.5, 6);
      const worldAfterOut = screenToWorld(focalCursor, zoomedOut);
      expect(worldAfterOut.x).toBeCloseTo(worldBefore.x, 6);
      expect(worldAfterOut.y).toBeCloseTo(worldBefore.y, 6);
    });

    it('clampInfiniteZoom và zoomCameraAtScreenPoint kẹp chặt zoom trong [0.1, 5.0] và chống NaN/Infinity', () => {
      expect(MIN_INFINITE_ZOOM).toBe(0.1);
      expect(MAX_INFINITE_ZOOM).toBe(5.0);

      expect(clampInfiniteZoom(0.01)).toBe(0.1);
      expect(clampInfiniteZoom(-5)).toBe(0.1);
      expect(clampInfiniteZoom(0.1)).toBe(0.1);
      expect(clampInfiniteZoom(1.25)).toBe(1.25);
      expect(clampInfiniteZoom(5.0)).toBe(5.0);
      expect(clampInfiniteZoom(10)).toBe(5.0);
      expect(clampInfiniteZoom(Number.NaN)).toBe(1);
      expect(clampInfiniteZoom(Number.POSITIVE_INFINITY)).toBe(1);
      expect(clampInfiniteZoom(Number.NEGATIVE_INFINITY)).toBe(1);

      const cam: InfiniteCamera = { panX: 100, panY: -50, zoom: 1 };
      const clampedLow = zoomCameraAtScreenPoint(cam, 0.05, { x: 200, y: 150 });
      expect(clampedLow.zoom).toBe(0.1);
      expect(Number.isFinite(clampedLow.panX)).toBe(true);
      expect(Number.isFinite(clampedLow.panY)).toBe(true);

      const clampedHigh = zoomCameraAtScreenPoint(cam, 99, { x: 200, y: 150 });
      expect(clampedHigh.zoom).toBe(5.0);
      expect(Number.isFinite(clampedHigh.panX)).toBe(true);
      expect(Number.isFinite(clampedHigh.panY)).toBe(true);
    });

    it('computeDotGridBackgroundStyle đồng bộ backgroundSize & backgroundPosition kể cả khi panX/panY âm rất lớn', () => {
      const camNeg: InfiniteCamera = {
        panX: -123456.78,
        panY: -98765.43,
        zoom: 1.5,
      };
      const expectedStep = DOT_GRID_STEP * 1.5; // 33px
      const style = computeDotGridBackgroundStyle(camNeg);

      const [sizeX, sizeY] = parsePxPair(style.backgroundSize);
      const [posX, posY] = parsePxPair(style.backgroundPosition);

      expect(sizeX).toBeCloseTo(expectedStep, 3);
      expect(sizeY).toBeCloseTo(expectedStep, 3);
      // Offset phải luôn nằm trong [0, step) để chấm bi không nhảy giật
      expect(posX).toBeGreaterThanOrEqual(0);
      expect(posX).toBeLessThan(expectedStep);
      expect(posY).toBeGreaterThanOrEqual(0);
      expect(posY).toBeLessThan(expectedStep);

      // Edge case: baseStep không hợp lệ -> fallback về DOT_GRID_STEP
      const fallbackStyle = computeDotGridBackgroundStyle(
        { panX: -50, panY: -30, zoom: 1 },
        Number.NaN
      );
      const [fbSizeX] = parsePxPair(fallbackStyle.backgroundSize);
      expect(fbSizeX).toBeCloseTo(DOT_GRID_STEP, 3);
    });

    it('computeFitCameraForBounds căn giữa chính xác nội dung ở tọa độ âm/xa và an toàn với edge/failure cases', () => {
      const bounds = { x: -800, y: -500, width: 1600, height: 1000 };
      const vpW = 1000;
      const vpH = 700;
      const fitCam = computeFitCameraForBounds(bounds, vpW, vpH, 40);

      expect(fitCam.zoom).toBeGreaterThanOrEqual(MIN_INFINITE_ZOOM);
      expect(fitCam.zoom).toBeLessThanOrEqual(1.25);

      // Tâm của bounds phải rơi chính xác vào tâm viewport
      const worldCenter = {
        x: bounds.x + bounds.width / 2,
        y: bounds.y + bounds.height / 2,
      };
      const screenCenter = worldToScreen(worldCenter, fitCam);
      expect(screenCenter.x).toBeCloseTo(vpW / 2, 4);
      expect(screenCenter.y).toBeCloseTo(vpH / 2, 4);

      // Edge cases / Failure cases: bounds rỗng, viewport 0, kích thước âm, NaN -> trả DEFAULT_INFINITE_CAMERA không sinh NaN/Infinity
      const invalidCases = [
        computeFitCameraForBounds({ x: 0, y: 0, width: 0, height: 100 }, 800, 600),
        computeFitCameraForBounds({ x: 0, y: 0, width: 100, height: 0 }, 800, 600),
        computeFitCameraForBounds({ x: 0, y: 0, width: -50, height: 100 }, 800, 600),
        computeFitCameraForBounds({ x: 10, y: 10, width: 200, height: 200 }, 0, 600),
        computeFitCameraForBounds({ x: 10, y: 10, width: 200, height: 200 }, 800, 0),
        computeFitCameraForBounds(
          { x: Number.NaN, y: 0, width: 200, height: 200 },
          800,
          600
        ),
        computeFitCameraForBounds(
          { x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 200 },
          800,
          600
        ),
      ];

      for (const cam of invalidCases) {
        expect(cam).toEqual(DEFAULT_INFINITE_CAMERA);
        expect(Number.isFinite(cam.panX)).toBe(true);
        expect(Number.isFinite(cam.panY)).toBe(true);
        expect(Number.isFinite(cam.zoom)).toBe(true);
      }
    });
  });

  // =========================================================================
  // 2. INFINITE EXPORT BOUNDS & COMPOSITOR (src/services/pageCompositor.ts)
  // =========================================================================
  describe('2. Infinite Export Bounds & Compositor (src/services/pageCompositor.ts)', () => {
    it('computeInfiniteNotesBounds trên trang trống trả khung mặc định hợp lệ (width >= 1000, height >= 900)', () => {
      const emptyPage = createBlankDotPage(0, 'Trang trống vô hạn');
      const bounds = computeInfiniteNotesBounds(emptyPage);

      expect(bounds.x).toBe(0);
      expect(bounds.y).toBe(0);
      expect(bounds.width).toBeGreaterThanOrEqual(1000);
      expect(bounds.height).toBeGreaterThanOrEqual(900);
    });

    it('computeInfiniteNotesBounds bao trọn 100% nét mực, khối LaTeX và ảnh Snip ở cả tọa độ âm (-600, -450) lẫn xa (2400, 1800) kèm lề', () => {
      const page: SlidePage = createBlankDotPage(0, 'Trang vô hạn đa phần tử');
      page.strokes.push({
        id: 'stroke-neg',
        zone: 'notes',
        tool: 'gel',
        color: '#2C241B',
        size: 6,
        opacity: 1,
        createdAt: Date.now(),
        points: [
          { x: -600, y: -450, pressure: 0.5, t: 1 },
          { x: -420, y: -320, pressure: 0.6, t: 2 },
        ],
      });
      page.textBlocks.push({
        id: 'latex-far',
        zone: 'notes',
        kind: 'latex',
        content: '\\int_{0}^{1} x^2 \\, dx = \\frac{1}{3}',
        x: 2400,
        y: 1800,
        width: 360,
        fontSize: 24,
        color: '#1E1B4B',
        fontFamily: 'Mali',
        createdAt: Date.now(),
      });
      page.snipBlocks.push({
        id: 'snip-mid',
        zone: 'notes',
        imageDataUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
        x: -200,
        y: 950,
        width: 320,
        height: 180,
        caption: 'Đề bài cắt từ Slide',
        createdAt: Date.now(),
      });
      // Thêm 1 nét thuộc vùng 'slide' ở tọa độ rất xa để đảm bảo KHÔNG bị tính nhầm vào 'notes'
      page.strokes.push({
        id: 'stroke-slide-only',
        zone: 'slide',
        tool: 'gel',
        color: '#EA580C',
        size: 5,
        opacity: 1,
        createdAt: Date.now(),
        points: [
          { x: 9999, y: 9999, pressure: 0.5, t: 1 },
          { x: 10050, y: 10050, pressure: 0.5, t: 2 },
        ],
      });

      const margin = 64;
      const bounds = computeInfiniteNotesBounds(page, margin);

      // Bao trọn điểm cực tiểu (-600, -450) kèm lề
      expect(bounds.x).toBeLessThanOrEqual(-600 - margin);
      expect(bounds.y).toBeLessThanOrEqual(-450 - margin);

      // Bao trọn khối LaTeX xa (2400 + 360 = 2760, 1800 + boxH) kèm lề
      expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(2400 + 360 + margin);
      expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(1800 + 60 + margin);

      // Không bị kéo tới 9999 do nét thuộc zone 'slide'
      expect(bounds.x + bounds.width).toBeLessThan(5000);
      expect(bounds.y + bounds.height).toBeLessThan(5000);
    });

    it('renderSurfaceToCanvas giới hạn kích thước <= MAX_EXPORT_CANVAS_DIM (4096) chống OOM khi 2 nét cách nhau cực xa và xuất PNG/DOCX thành công', async () => {
      const page = createBlankDotPage(0, 'Trang cực rộng');
      page.strokes.push(
        {
          id: 's-far-neg',
          zone: 'notes',
          tool: 'gel',
          color: '#2C241B',
          size: 5,
          opacity: 1,
          createdAt: Date.now(),
          points: [
            { x: -6000, y: -4000, pressure: 0.5, t: 1 },
            { x: -5900, y: -3950, pressure: 0.5, t: 2 },
          ],
        },
        {
          id: 's-far-pos',
          zone: 'notes',
          tool: 'gel',
          color: '#2C241B',
          size: 5,
          opacity: 1,
          createdAt: Date.now(),
          points: [
            { x: 6000, y: 4000, pressure: 0.5, t: 3 },
            { x: 6100, y: 4050, pressure: 0.5, t: 4 },
          ],
        }
      );

      const canvas = await renderSurfaceToCanvas(page, 'notes', 'warm-cream', 1.5);
      expect(canvas.width).toBeGreaterThan(0);
      expect(canvas.height).toBeGreaterThan(0);
      expect(canvas.width).toBeLessThanOrEqual(MAX_EXPORT_CANVAS_DIM);
      expect(canvas.height).toBeLessThanOrEqual(MAX_EXPORT_CANVAS_DIM);

      // Kiểm chứng xuất PNG & DOCX thực tế từ sổ có tọa độ âm
      const nb: Notebook = {
        ...createSampleNotebook(),
        pages: [page],
        pageCount: 1,
      };
      const pngBlob = await exportCurrentPageToPngBlob(page, 'warm-cream');
      expect(pngBlob.type).toBe('image/png');
      expect(pngBlob.size).toBeGreaterThan(0);

      const docxBlob = await exportNotebookToDocxBlob(nb);
      expect(docxBlob.size).toBeGreaterThan(100);
    });
  });

  // =========================================================================
  // 3. OPT-IN MATH LASSO & INFINITE HUD UI
  // =========================================================================
  describe('3. Opt-in Math Lasso & Infinite HUD UI (App / NotebookStudio / NoteSurface)', () => {
    let container: HTMLDivElement;
    let root: Root | null = null;

    beforeEach(async () => {
      localStorage.clear();
      const items = await listNotebooks();
      for (const nb of items) {
        await deleteNotebook(nb.id);
      }
      localStorage.clear();

      container = document.createElement('div');
      document.body.appendChild(container);
    });

    afterEach(async () => {
      if (root) {
        await act(async () => {
          root?.unmount();
        });
        root = null;
      }
      container.remove();
      vi.restoreAllMocks();
    });

    it('mặc định bỏ nút mở rộng giấy cũ, hiển thị công cụ ∑ Khoanh Toán chọn được, Auto-Magic mặc định text-only và có HUD Về gốc / Tự căn (Fit)', async () => {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await flushAsyncUi();

      // Mở cuốn sổ mẫu vào NotebookStudio
      const openBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.includes('Mở sổ')
      );
      expect(openBtn).toBeDefined();

      await act(async () => {
        openBtn!.click();
      });
      await flushAsyncUi();

      const studioText = container.textContent || '';

      // 1) Không còn nút "+ Mở rộng thêm giấy chấm bi"
      expect(studioText).not.toContain('Mở rộng thêm giấy chấm bi');

      // 2) Chế độ Auto-Magic mặc định là 'text-only' (Chỉ Chữ Cute)
      const selects = Array.from(container.querySelectorAll('select'));
      const autoMagicSelect = selects.find((sel) =>
        Array.from(sel.options).some((opt) => opt.value === 'text-only')
      );
      expect(autoMagicSelect).toBeDefined();
      expect(autoMagicSelect!.value).toBe('text-only');

      // 3) Thanh công cụ hiển thị rõ nút "∑ Khoanh Toán" và có thể chọn được
      const mathLassoBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.includes('∑ Khoanh Toán')
      );
      expect(mathLassoBtn).toBeDefined();

      await act(async () => {
        mathLassoBtn!.click();
      });
      expect(mathLassoBtn!.className).toContain('pixel-btn-sage');
      // Banner hướng dẫn khoanh Toán xuất hiện
      expect(container.textContent).toContain(
        'Khoanh quanh cụm nét công thức để chuyển riêng vùng đó sang KaTeX LaTeX!'
      );

      // 4) Thanh HUD điều hướng giấy vô hạn hiển thị tọa độ, zoom, "Về gốc (0,0)" và "Tự căn (Fit)"
      const hud = container.querySelector('.infinite-notes-hud');
      expect(hud).not.toBeNull();
      const hudText = hud!.textContent || '';
      expect(hudText).toContain('X:');
      expect(hudText).toContain('Y:');
      expect(hudText).toContain('100%');
      expect(hudText).toContain('Về gốc (0,0)');
      expect(hudText).toContain('Tự căn (Fit)');

      // Tương tác bấm Zoom In -> % tăng, bấm Về gốc (0,0) -> về 100%, bấm Tự căn (Fit) không lỗi
      const zoomInBtn = hud!.querySelector(
        'button[aria-label="Zoom in notes"]'
      ) as HTMLButtonElement | null;
      expect(zoomInBtn).not.toBeNull();
      await act(async () => {
        zoomInBtn!.click();
      });
      expect(hud!.textContent).not.toContain('100%');

      const resetOriginBtn = Array.from(hud!.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Về gốc (0,0)')
      );
      expect(resetOriginBtn).toBeDefined();
      await act(async () => {
        resetOriginBtn!.click();
      });
      expect(hud!.textContent).toContain('100%');

      const fitBtn = Array.from(hud!.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Tự căn (Fit)')
      );
      expect(fitBtn).toBeDefined();
      await act(async () => {
        fitBtn!.click();
      });
      expect(hud!.textContent).toMatch(/\d+%/);
    });

    it('chuyển ngôn ngữ sang Tiếng Anh (EN) hiển thị đúng nhãn ∑ Math Lasso, Origin (0,0) và Fit Content', async () => {
      localStorage.setItem('kemnote_lang_v1', 'en');
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await flushAsyncUi();

      const openBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.includes('Open')
      );
      expect(openBtn).toBeDefined();
      await act(async () => {
        openBtn!.click();
      });
      await flushAsyncUi();

      const text = container.textContent || '';
      expect(text).toContain('∑ Math Lasso');
      expect(text).toContain('Origin (0,0)');
      expect(text).toContain('Fit Content');
      expect(text).not.toContain('Extend Dot-Grid Paper');
    });

    it('Edge Case: NoteSurface với công cụ math-lasso khoanh vùng trống không gây lỗi và không thay đổi trang', async () => {
      const page = createBlankDotPage(0, 'Trang kiểm thử math-lasso trống');
      const onMutatePage = vi.fn();
      const onRecognitionStatusChange = vi.fn();
      const penConfig: PenToolConfig = {
        activeTool: 'math-lasso',
        color: '#2C241B',
        size: 5,
        fontFamily: 'Mali',
        fontSize: 22,
        autoMagicEnabled: true,
        autoMagicDelayMs: 1400,
        autoMagicMode: 'text-only',
      };

      await act(async () => {
        root = createRoot(container);
        root.render(
          <NoteSurface
            lang="vi"
            zone="notes"
            page={page}
            paperTheme="warm-cream"
            penConfig={penConfig}
            spacePanActive={false}
            selectedBlockId={null}
            onSelectBlock={() => {}}
            onMutatePage={onMutatePage}
            onSnipFromSlide={() => {}}
            onOpenLatexModalForBlock={() => {}}
            onRecognitionStatusChange={onRecognitionStatusChange}
          />
        );
      });

      const canvas = container.querySelector('canvas');
      expect(canvas).not.toBeNull();
      // Mock setPointerCapture/releasePointerCapture cho jsdom
      canvas!.setPointerCapture = vi.fn();
      canvas!.releasePointerCapture = vi.fn();
      vi.spyOn(canvas!, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 720,
        height: 640,
        right: 720,
        bottom: 640,
        x: 0,
        y: 0,
        toJSON: () => {},
      });

      await act(async () => {
        canvas!.dispatchEvent(
          new MouseEvent('pointerdown', {
            bubbles: true,
            button: 0,
            clientX: 100,
            clientY: 100,
          })
        );
        canvas!.dispatchEvent(
          new MouseEvent('pointermove', {
            bubbles: true,
            clientX: 200,
            clientY: 100,
          })
        );
        canvas!.dispatchEvent(
          new MouseEvent('pointermove', {
            bubbles: true,
            clientX: 150,
            clientY: 200,
          })
        );
        canvas!.dispatchEvent(
          new MouseEvent('pointerup', {
            bubbles: true,
            button: 0,
            clientX: 150,
            clientY: 200,
          })
        );
      });

      expect(onRecognitionStatusChange).not.toHaveBeenCalled();
      expect(onMutatePage).not.toHaveBeenCalled();
    });
  });
});
