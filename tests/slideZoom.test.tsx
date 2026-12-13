import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NoteTextBlockItem,
  SnipImageBlockItem,
} from '../src/components/editor/NoteBlockItem';
import { NoteSurface } from '../src/components/editor/NoteSurface';
import { PageWorkspace } from '../src/components/editor/PageWorkspace';
import type {
  InfiniteCamera,
  NoteTextBlock,
  PenToolConfig,
  SlidePage,
  SlideZoomCamera,
  SnipImageBlock,
} from '../src/types/notebook';
import {
  clampSlidePan,
  clampSlideZoom,
  DEFAULT_SLIDE_ZOOM_CAMERA,
  SLIDE_ZOOM_MAX,
  SLIDE_ZOOM_MIN,
  SLIDE_ZOOM_STEP,
  stepSlideZoom,
  zoomSlideAtPoint,
} from '../src/utils/slideZoom';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_SLIDE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function createDefaultPenConfig(
  overrides?: Partial<PenToolConfig>
): PenToolConfig {
  return {
    activeTool: 'gel',
    color: '#2C241B',
    size: 4,
    fontFamily: 'Mali',
    fontSize: 22,
    autoMagicEnabled: false,
    autoMagicDelayMs: 950,
    autoMagicMode: 'smart',
    ...overrides,
  };
}

function createTestPage(overrides?: Partial<SlidePage>): SlidePage {
  return {
    id: 'page_zoom_1',
    index: 0,
    title: 'Slide 1 — Giải tích',
    layout: 'split',
    slideImageDataUrl: SAMPLE_SLIDE_PNG,
    slideAspectRatio: 16 / 9,
    notesLogicalWidth: 1000,
    notesLogicalHeight: 1100,
    strokes: [],
    textBlocks: [],
    snipBlocks: [],
    ...overrides,
  };
}

function createPointerEventLike(
  type: string,
  init: {
    clientX?: number;
    clientY?: number;
    button?: number;
    pointerId?: number;
  }
): Event {
  const evt = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
  });
  Object.defineProperty(evt, 'pointerId', {
    configurable: true,
    value: init.pointerId ?? 1,
  });
  return evt;
}

describe('slideZoom — Phóng to / Thu nhỏ, Pan & Focus Slide độc lập', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  const mount = (node: React.ReactNode) => {
    if (!container) {
      container = document.createElement('div');
      document.body.appendChild(container);
    }
    if (!root) {
      root = createRoot(container);
    }
    act(() => {
      root?.render(node);
    });
    return container;
  };

  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1280,
    });
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
      container = null;
    }
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. THUẦN TOÁN HỌC (src/utils/slideZoom.ts)
  // =========================================================================
  describe('1. Thuần toán học (src/utils/slideZoom.ts)', () => {
    describe('clampSlideZoom', () => {
      it('giữ nguyên các giá trị hợp lệ trong đoạn [0.5, 4.0]', () => {
        expect(clampSlideZoom(0.5)).toBe(0.5);
        expect(clampSlideZoom(0.75)).toBe(0.75);
        expect(clampSlideZoom(1)).toBe(1);
        expect(clampSlideZoom(1.25)).toBe(1.25);
        expect(clampSlideZoom(2.5)).toBe(2.5);
        expect(clampSlideZoom(4.0)).toBe(4.0);
      });

      it('kẹp giá trị < 0.5 về 0.5 và > 4.0 về 4.0', () => {
        expect(clampSlideZoom(0.49)).toBe(SLIDE_ZOOM_MIN);
        expect(clampSlideZoom(0)).toBe(SLIDE_ZOOM_MIN);
        expect(clampSlideZoom(-5)).toBe(SLIDE_ZOOM_MIN);
        expect(clampSlideZoom(4.01)).toBe(SLIDE_ZOOM_MAX);
        expect(clampSlideZoom(12)).toBe(SLIDE_ZOOM_MAX);
      });

      it('xử lý NaN, Infinity, -Infinity trả về mặc định 1', () => {
        expect(clampSlideZoom(Number.NaN)).toBe(1);
        expect(clampSlideZoom(Number.POSITIVE_INFINITY)).toBe(1);
        expect(clampSlideZoom(Number.NEGATIVE_INFINITY)).toBe(1);
      });
    });

    describe('stepSlideZoom', () => {
      it('tăng/giảm đúng bước 0.25 không phát sinh sai số dấu phẩy động', () => {
        let z = 1;
        z = stepSlideZoom(z, 'in');
        expect(z).toBe(1.25);
        z = stepSlideZoom(z, 'in');
        expect(z).toBe(1.5);
        z = stepSlideZoom(z, 'out');
        expect(z).toBe(1.25);
        z = stepSlideZoom(z, 'out');
        expect(z).toBe(1);
        z = stepSlideZoom(z, 'out');
        expect(z).toBe(0.75);
        z = stepSlideZoom(z, 'out');
        expect(z).toBe(0.5);

        // Kiểm tra làm tròn IEEE-754 với bước 0.1 (0.1 + 0.2 = 0.30000000000000004)
        expect(stepSlideZoom(stepSlideZoom(1, 'in', 0.1), 'in', 0.2)).toBe(1.3);
      });

      it('kẹp chặt tại biên 0.5 và 4.0 khi bấm quá giới hạn', () => {
        expect(stepSlideZoom(0.5, 'out')).toBe(SLIDE_ZOOM_MIN);
        expect(stepSlideZoom(0.6, 'out')).toBe(SLIDE_ZOOM_MIN);
        expect(stepSlideZoom(4.0, 'in')).toBe(SLIDE_ZOOM_MAX);
        expect(stepSlideZoom(3.9, 'in')).toBe(SLIDE_ZOOM_MAX);
      });

      it('xử lý an toàn khi step <= 0, NaN, Infinity hoặc currentZoom không hợp lệ', () => {
        expect(stepSlideZoom(1, 'in', 0)).toBe(1 + SLIDE_ZOOM_STEP);
        expect(stepSlideZoom(1, 'in', -0.5)).toBe(1 + SLIDE_ZOOM_STEP);
        expect(stepSlideZoom(1, 'out', Number.NaN)).toBe(1 - SLIDE_ZOOM_STEP);
        expect(stepSlideZoom(1, 'in', Number.POSITIVE_INFINITY)).toBe(
          1 + SLIDE_ZOOM_STEP
        );
        expect(stepSlideZoom(Number.NaN, 'in')).toBe(1 + SLIDE_ZOOM_STEP);
        expect(stepSlideZoom(Number.POSITIVE_INFINITY, 'out')).toBe(
          1 - SLIDE_ZOOM_STEP
        );
      });
    });

    describe('clampSlidePan', () => {
      it('khi zoom <= 1: tự căn giữa gọn gàng và không sinh -0', () => {
        const atHalf = clampSlidePan(120, -80, 0.5, 640, 360, 640, 360);
        expect(atHalf).toEqual({ panX: 160, panY: 90 });

        const atOne = clampSlidePan(-0, -0, 1, 640, 360, 640, 360);
        expect(atOne).toEqual({ panX: 0, panY: 0 });
        expect(Object.is(atOne.panX, 0)).toBe(true);
        expect(Object.is(atOne.panY, 0)).toBe(true);

        const at75 = clampSlidePan(999, -999, 0.75, 800, 400, 800, 400);
        expect(at75).toEqual({ panX: 100, panY: 50 });
      });

      it('khi zoom > 1: kẹp panX/panY trong [viewport - scaled, 0] để không trượt mất slide', () => {
        // viewport 640x360, zoom 2 => scaled 1280x720 => panX in [-640, 0], panY in [-360, 0]
        expect(clampSlidePan(-200, -150, 2, 640, 360, 640, 360)).toEqual({
          panX: -200,
          panY: -150,
        });

        // Vượt biên dương (> 0) -> kẹp về 0 (không phải -0)
        const overPositive = clampSlidePan(150, 80, 2, 640, 360, 640, 360);
        expect(overPositive).toEqual({ panX: 0, panY: 0 });
        expect(Object.is(overPositive.panX, 0)).toBe(true);
        expect(Object.is(overPositive.panY, 0)).toBe(true);

        // Vượt biên âm (< viewport - scaled) -> kẹp về viewport - scaled
        const overNegative = clampSlidePan(-999, -800, 2, 640, 360, 640, 360);
        expect(overNegative).toEqual({ panX: -640, panY: -360 });
      });

      it('edge/failure case: kích thước <= 0 hoặc NaN/Infinity trả về { panX: 0, panY: 0 } không NaN', () => {
        expect(clampSlidePan(10, 20, 2, 0, 360, 640, 360)).toEqual({
          panX: 0,
          panY: 0,
        });
        expect(clampSlidePan(10, 20, 2, 640, -10, 640, 360)).toEqual({
          panX: 0,
          panY: 0,
        });
        expect(clampSlidePan(10, 20, 2, 640, 360, 0, 360)).toEqual({
          panX: 0,
          panY: 0,
        });
        expect(clampSlidePan(10, 20, 2, 640, 360, 640, -1)).toEqual({
          panX: 0,
          panY: 0,
        });
        expect(clampSlidePan(10, 20, 2, Number.NaN, 360, 640, 360)).toEqual({
          panX: 0,
          panY: 0,
        });
        expect(
          clampSlidePan(Number.NaN, Number.POSITIVE_INFINITY, 2, 640, 360, 640, 360)
        ).toEqual({ panX: 0, panY: 0 });
      });
    });

    describe('zoomSlideAtPoint', () => {
      it('phóng to/thu nhỏ giữ cố định điểm cục bộ dưới con trỏ chuột (trong giới hạn clamp)', () => {
        const initial: SlideZoomCamera = { zoom: 1, panX: 0, panY: 0 };
        const screenX = 300;
        const screenY = 180;
        const w = 640;
        const h = 360;

        // Tọa độ cục bộ dưới con trỏ trước khi zoom
        const localBeforeX = (screenX - initial.panX) / initial.zoom;
        const localBeforeY = (screenY - initial.panY) / initial.zoom;

        const zoomedIn = zoomSlideAtPoint(initial, 2, screenX, screenY, w, h, w, h);
        expect(zoomedIn.zoom).toBe(2);
        expect(zoomedIn.panX).toBe(-300);
        expect(zoomedIn.panY).toBe(-180);

        const localAfterX = (screenX - zoomedIn.panX) / zoomedIn.zoom;
        const localAfterY = (screenY - zoomedIn.panY) / zoomedIn.zoom;
        expect(localAfterX).toBeCloseTo(localBeforeX, 6);
        expect(localAfterY).toBeCloseTo(localBeforeY, 6);

        // Phóng to tiếp lên 3x tại một điểm khác vẫn bảo toàn điểm dưới con trỏ
        const screenX2 = 400;
        const screenY2 = 200;
        const local2BeforeX = (screenX2 - zoomedIn.panX) / zoomedIn.zoom;
        const local2BeforeY = (screenY2 - zoomedIn.panY) / zoomedIn.zoom;

        const zoomedMore = zoomSlideAtPoint(
          zoomedIn,
          3,
          screenX2,
          screenY2,
          w,
          h,
          w,
          h
        );
        expect(zoomedMore.zoom).toBe(3);
        expect((screenX2 - zoomedMore.panX) / zoomedMore.zoom).toBeCloseTo(
          local2BeforeX,
          6
        );
        expect((screenY2 - zoomedMore.panY) / zoomedMore.zoom).toBeCloseTo(
          local2BeforeY,
          6
        );
      });

      it('kẹp biên hợp lý khi zoom gần mép và căn giữa khi thu nhỏ về <= 1', () => {
        const cam: SlideZoomCamera = { zoom: 2, panX: -100, panY: -50 };
        const zoomedOut = zoomSlideAtPoint(cam, 0.5, 50, 50, 640, 360, 640, 360);
        expect(zoomedOut).toEqual({ zoom: 0.5, panX: 160, panY: 90 });

        // Zoom tại góc (0, 0) không cho panX > 0
        const atOrigin = zoomSlideAtPoint(
          DEFAULT_SLIDE_ZOOM_CAMERA,
          2,
          0,
          0,
          640,
          360,
          640,
          360
        );
        expect(atOrigin).toEqual({ zoom: 2, panX: 0, panY: 0 });
      });

      it('không bao giờ sinh NaN hoặc Infinity khi đầu vào hỏng', () => {
        const res = zoomSlideAtPoint(
          { zoom: Number.NaN, panX: Number.NaN, panY: Number.POSITIVE_INFINITY },
          Number.NaN,
          Number.NaN,
          Number.NEGATIVE_INFINITY,
          640,
          360,
          640,
          360
        );
        expect(Number.isFinite(res.zoom)).toBe(true);
        expect(Number.isFinite(res.panX)).toBe(true);
        expect(Number.isFinite(res.panY)).toBe(true);
        expect(res).toEqual({ zoom: 1, panX: 0, panY: 0 });

        const zeroVp = zoomSlideAtPoint(
          DEFAULT_SLIDE_ZOOM_CAMERA,
          2,
          100,
          100,
          0,
          0,
          0,
          0
        );
        expect(zeroVp).toEqual({ zoom: 2, panX: 0, panY: 0 });
      });
    });
  });

  // =========================================================================
  // 2. UI SLIDE ZOOM & FOCUS EXPAND TRÊN PageWorkspace
  // =========================================================================
  describe('2. UI Slide Zoom & Focus Expand (PageWorkspace)', () => {
    function renderWorkspace(overrides?: {
      page?: SlidePage;
      onNotesCameraChange?: (cam: InfiniteCamera) => void;
    }) {
      const page = overrides?.page ?? createTestPage();
      return mount(
        <PageWorkspace
          lang="vi"
          page={page}
          paperTheme="warm-cream"
          zoom={1}
          penConfig={createDefaultPenConfig()}
          selectedBlockId={null}
          onSelectBlock={vi.fn()}
          onMutatePage={vi.fn()}
          onSwitchToolAfterSnip={vi.fn()}
          onOpenLatexModalForBlock={vi.fn()}
          onRecognitionStatusChange={vi.fn()}
          registerManualRecognizeTrigger={vi.fn()}
          onNotesCameraChange={overrides?.onNotesCameraChange}
          splitRatio={0.5}
          onChangeSplitRatio={vi.fn()}
        />
      );
    }

    it('hiển thị đầy đủ thanh điều khiển Slide Zoom (−, 100%, +) và nút Focus Slide trên Slide Header', () => {
      const el = renderWorkspace();

      const controls = el.querySelector('[data-testid="slide-zoom-controls"]');
      const outBtn = el.querySelector(
        '[data-testid="slide-zoom-out-btn"]'
      ) as HTMLButtonElement | null;
      const resetBtn = el.querySelector(
        '[data-testid="slide-zoom-reset-btn"]'
      ) as HTMLButtonElement | null;
      const inBtn = el.querySelector(
        '[data-testid="slide-zoom-in-btn"]'
      ) as HTMLButtonElement | null;
      const focusBtn = el.querySelector(
        '[data-testid="slide-focus-toggle-btn"]'
      ) as HTMLButtonElement | null;

      expect(controls).not.toBeNull();
      expect(outBtn).not.toBeNull();
      expect(resetBtn).not.toBeNull();
      expect(inBtn).not.toBeNull();
      expect(focusBtn).not.toBeNull();

      expect(resetBtn?.textContent?.trim()).toBe('100%');
      expect(outBtn?.disabled).toBe(false);
      expect(inBtn?.disabled).toBe(false);
      expect(focusBtn?.getAttribute('aria-pressed')).toBe('false');
    });

    it('bấm + lên 125% -> 150%, bấm − về 125%, bấm 125% đặt lại 100%, và cập nhật transform + pan hint', () => {
      const notesCameraSpy = vi.fn();
      const el = renderWorkspace({ onNotesCameraChange: notesCameraSpy });

      const outBtn = el.querySelector(
        '[data-testid="slide-zoom-out-btn"]'
      ) as HTMLButtonElement;
      const resetBtn = el.querySelector(
        '[data-testid="slide-zoom-reset-btn"]'
      ) as HTMLButtonElement;
      const inBtn = el.querySelector(
        '[data-testid="slide-zoom-in-btn"]'
      ) as HTMLButtonElement;
      const zoomLayer = el.querySelector(
        '[data-testid="slide-zoom-layer"]'
      ) as HTMLDivElement;

      expect(zoomLayer).not.toBeNull();
      expect(zoomLayer.classList.contains('slide-zoom-layer')).toBe(true);
      expect(zoomLayer.style.transform).toBe('translate(0px, 0px) scale(1)');
      // Ở 100%, chưa hiện gợi ý pan
      expect(el.querySelector('[data-testid="slide-zoom-pan-hint"]')).toBeNull();

      const callsBeforeSlideZoom = notesCameraSpy.mock.calls.length;

      // Bấm + lần 1 -> 125%
      act(() => {
        inBtn.click();
      });
      expect(resetBtn.textContent?.trim()).toBe('125%');
      expect(zoomLayer.style.transform).toMatch(
        /^translate\(-?\d+(\.\d+)?px, -?\d+(\.\d+)?px\) scale\(1\.25\)$/
      );
      expect(
        el.querySelector('[data-testid="slide-zoom-pan-hint"]')
      ).not.toBeNull();

      // Bấm + lần 2 -> 150%
      act(() => {
        inBtn.click();
      });
      expect(resetBtn.textContent?.trim()).toBe('150%');
      expect(zoomLayer.style.transform).toMatch(/scale\(1\.5\)$/);

      // Bấm − -> 125%
      act(() => {
        outBtn.click();
      });
      expect(resetBtn.textContent?.trim()).toBe('125%');
      expect(zoomLayer.style.transform).toMatch(/scale\(1\.25\)$/);

      // Bấm 125% (reset) -> 100%
      act(() => {
        resetBtn.click();
      });
      expect(resetBtn.textContent?.trim()).toBe('100%');
      expect(zoomLayer.style.transform).toBe('translate(0px, 0px) scale(1)');
      expect(el.querySelector('[data-testid="slide-zoom-pan-hint"]')).toBeNull();

      // Độc lập hoàn toàn: zoom Slide không kích hoạt cập nhật notesCamera
      expect(notesCameraSpy.mock.calls.length).toBe(callsBeforeSlideZoom);
    });

    it('vô hiệu hóa nút − tại 50% và nút + tại 400%', () => {
      const el = renderWorkspace();
      const outBtn = el.querySelector(
        '[data-testid="slide-zoom-out-btn"]'
      ) as HTMLButtonElement;
      const resetBtn = el.querySelector(
        '[data-testid="slide-zoom-reset-btn"]'
      ) as HTMLButtonElement;
      const inBtn = el.querySelector(
        '[data-testid="slide-zoom-in-btn"]'
      ) as HTMLButtonElement;

      // 100% -> 75% -> 50%
      act(() => {
        outBtn.click();
        outBtn.click();
      });
      expect(resetBtn.textContent?.trim()).toBe('50%');
      expect(outBtn.disabled).toBe(true);
      expect(inBtn.disabled).toBe(false);

      // Reset về 100%, bấm + 12 lần lên 400%
      act(() => {
        resetBtn.click();
      });
      act(() => {
        for (let i = 0; i < 12; i++) {
          inBtn.click();
        }
      });
      expect(resetBtn.textContent?.trim()).toBe('400%');
      expect(inBtn.disabled).toBe(true);
      expect(outBtn.disabled).toBe(false);
    });

    it('bấm nút Focus Slide ẩn cột ghi chú & hiện banner; Esc không thoát khi đang gõ trong <input> nhưng thoát ngay khi ngoài input', () => {
      const el = renderWorkspace();
      const focusBtn = el.querySelector(
        '[data-testid="slide-focus-toggle-btn"]'
      ) as HTMLButtonElement;

      // Ban đầu: chế độ chia đôi có cả notes-card & split-divider
      expect(el.querySelector('[data-zone-card="notes"]')).not.toBeNull();
      expect(el.querySelector('[data-testid="split-divider"]')).not.toBeNull();
      expect(el.querySelector('[data-testid="slide-focus-banner"]')).toBeNull();

      // Bật Focus Slide
      act(() => {
        focusBtn.click();
      });

      expect(focusBtn.getAttribute('aria-pressed')).toBe('true');
      expect(el.querySelector('[data-zone-card="notes"]')).toBeNull();
      expect(el.querySelector('[data-testid="split-divider"]')).toBeNull();
      expect(
        el.querySelector('[data-testid="slide-focus-banner"]')
      ).not.toBeNull();
      expect(el.querySelector('.workspace-grid-slide-focus')).not.toBeNull();

      // Nhấn Escape khi target là <input> -> KHÔNG được thoát Focus
      const tempInput = document.createElement('input');
      document.body.appendChild(tempInput);
      tempInput.focus();
      act(() => {
        tempInput.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });
      expect(
        el.querySelector('[data-testid="slide-focus-banner"]')
      ).not.toBeNull();
      expect(el.querySelector('[data-zone-card="notes"]')).toBeNull();
      tempInput.remove();

      // Nhấn Escape bên ngoài input -> thoát Focus quay về chia đôi
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });

      expect(el.querySelector('[data-testid="slide-focus-banner"]')).toBeNull();
      expect(el.querySelector('[data-zone-card="notes"]')).not.toBeNull();
      expect(el.querySelector('[data-testid="split-divider"]')).not.toBeNull();
      expect(
        el
          .querySelector('[data-testid="slide-focus-toggle-btn"]')
          ?.getAttribute('aria-pressed')
      ).toBe('false');
    });

    it('đổi sang trang slide khác (page.id đổi) tự động đặt lại slideZoom = 100% và thoát Focus Slide', () => {
      const page1 = createTestPage({ id: 'page_1', title: 'Slide 1' });
      const page2 = createTestPage({ id: 'page_2', title: 'Slide 2' });

      const el = renderWorkspace({ page: page1 });

      const inBtn = el.querySelector(
        '[data-testid="slide-zoom-in-btn"]'
      ) as HTMLButtonElement;
      const focusBtn = el.querySelector(
        '[data-testid="slide-focus-toggle-btn"]'
      ) as HTMLButtonElement;

      // Zoom lên 150% và bật Focus Slide ở page 1
      act(() => {
        inBtn.click();
        inBtn.click();
        focusBtn.click();
      });

      expect(
        el.querySelector('[data-testid="slide-zoom-reset-btn"]')?.textContent?.trim()
      ).toBe('150%');
      expect(
        el.querySelector('[data-testid="slide-focus-banner"]')
      ).not.toBeNull();

      // Chuyển sang page 2
      renderWorkspace({ page: page2 });

      expect(
        el.querySelector('[data-testid="slide-zoom-reset-btn"]')?.textContent?.trim()
      ).toBe('100%');
      expect(el.querySelector('[data-testid="slide-focus-banner"]')).toBeNull();
      expect(el.querySelector('[data-zone-card="notes"]')).not.toBeNull();
      expect(
        (el.querySelector('[data-testid="slide-zoom-layer"]') as HTMLDivElement)
          .style.transform
      ).toBe('translate(0px, 0px) scale(1)');
    });
  });

  // =========================================================================
  // 3. TƯƠNG TÁC NoteSurface & NoteBlockItem Ở MỌI MỨC SLIDE ZOOM
  // =========================================================================
  describe('3. Tương tác NoteSurface (Wheel, Pan, Drop) & NoteBlockItem dragScale', () => {
    it('Ctrl+Wheel phóng to quanh con trỏ; Wheel thường chỉ preventDefault & pan khi zoom > 1', () => {
      let currentCamera: SlideZoomCamera = { ...DEFAULT_SLIDE_ZOOM_CAMERA };
      const handleChangeCamera = vi.fn(
        (
          updater:
            | SlideZoomCamera
            | ((prev: SlideZoomCamera) => SlideZoomCamera)
        ) => {
          currentCamera =
            typeof updater === 'function' ? updater(currentCamera) : updater;
        }
      );

      const renderSurface = (cam: SlideZoomCamera) =>
        mount(
          <NoteSurface
            lang="vi"
            zone="slide"
            page={createTestPage()}
            paperTheme="warm-cream"
            penConfig={createDefaultPenConfig()}
            spacePanActive={false}
            selectedBlockId={null}
            onSelectBlock={vi.fn()}
            onMutatePage={vi.fn()}
            onSnipFromSlide={vi.fn()}
            onOpenLatexModalForBlock={vi.fn()}
            slideCamera={cam}
            onChangeSlideCamera={handleChangeCamera}
          />
        );

      const el = renderSurface(currentCamera);
      const stage = el.querySelector('.note-surface-stage-slide') as HTMLDivElement;
      expect(stage).not.toBeNull();

      // 1. Khi zoom <= 1: wheel thường KHÔNG preventDefault để nhường cuộn trang
      const plainWheelAt100 = new WheelEvent('wheel', {
        deltaX: 20,
        deltaY: 40,
        cancelable: true,
        bubbles: true,
      });
      act(() => {
        stage.dispatchEvent(plainWheelAt100);
      });
      expect(plainWheelAt100.defaultPrevented).toBe(false);

      // 2. Ctrl + Wheel: PHẢI preventDefault và phóng to Slide
      const ctrlWheel = new WheelEvent('wheel', {
        deltaY: -100,
        ctrlKey: true,
        clientX: 200,
        clientY: 100,
        cancelable: true,
        bubbles: true,
      });
      act(() => {
        stage.dispatchEvent(ctrlWheel);
      });
      expect(ctrlWheel.defaultPrevented).toBe(true);
      expect(currentCamera.zoom).toBeGreaterThan(1);

      // Re-render với camera mới (zoom > 1)
      renderSurface(currentCamera);
      const panBefore = { panX: currentCamera.panX, panY: currentCamera.panY };

      // 3. Khi zoom > 1: wheel thường PHẢI preventDefault và pan Slide
      const plainWheelZoomed = new WheelEvent('wheel', {
        deltaX: 30,
        deltaY: 20,
        cancelable: true,
        bubbles: true,
      });
      act(() => {
        stage.dispatchEvent(plainWheelZoomed);
      });
      expect(plainWheelZoomed.defaultPrevented).toBe(true);
      expect(
        currentCamera.panX !== panBefore.panX ||
          currentCamera.panY !== panBefore.panY
      ).toBe(true);
    });

    it('công cụ Pan cho phép kéo trượt trực tiếp trên canvas khi zoom > 1 và nhường khi zoom <= 1', () => {
      let cam: SlideZoomCamera = { zoom: 1, panX: 0, panY: 0 };
      const onChangeSlideCamera = vi.fn(
        (
          updater:
            | SlideZoomCamera
            | ((prev: SlideZoomCamera) => SlideZoomCamera)
        ) => {
          cam = typeof updater === 'function' ? updater(cam) : updater;
        }
      );

      const renderPanSurface = (camera: SlideZoomCamera) =>
        mount(
          <NoteSurface
            lang="vi"
            zone="slide"
            page={createTestPage()}
            paperTheme="warm-cream"
            penConfig={createDefaultPenConfig({ activeTool: 'pan' })}
            spacePanActive={false}
            selectedBlockId={null}
            onSelectBlock={vi.fn()}
            onMutatePage={vi.fn()}
            onSnipFromSlide={vi.fn()}
            onOpenLatexModalForBlock={vi.fn()}
            slideCamera={camera}
            onChangeSlideCamera={onChangeSlideCamera}
          />
        );

      // Tại zoom = 1 với công cụ Pan -> canvas.style.pointerEvents === 'none'
      const el = renderPanSurface(cam);
      const canvas = el.querySelector('canvas.note-ink-canvas') as HTMLCanvasElement;
      expect(canvas.style.pointerEvents).toBe('none');

      // Tại zoom = 2 với công cụ Pan -> canvas.style.pointerEvents === 'auto' và kéo pan được
      cam = { zoom: 2, panX: -100, panY: -80 };
      renderPanSurface(cam);
      expect(canvas.style.pointerEvents).toBe('auto');

      act(() => {
        canvas.dispatchEvent(
          createPointerEventLike('pointerdown', {
            clientX: 200,
            clientY: 150,
            button: 0,
            pointerId: 7,
          })
        );
        canvas.dispatchEvent(
          createPointerEventLike('pointermove', {
            clientX: 240,
            clientY: 170,
            pointerId: 7,
          })
        );
        canvas.dispatchEvent(
          createPointerEventLike('pointerup', {
            clientX: 240,
            clientY: 170,
            pointerId: 7,
          })
        );
      });

      expect(cam.panX).toBe(-60);
      expect(cam.panY).toBe(-60);
    });

    it('kéo và resize SnipImageBlockItem & NoteTextBlockItem chính xác khi dragScale nhỏ (< 0.2, VD zoom Slide 50% trên cột hẹp)', () => {
      const onUpdateSnip = vi.fn();
      const onUpdateText = vi.fn();

      const snip: SnipImageBlock = {
        id: 'snip_small_scale',
        zone: 'slide',
        imageDataUrl: SAMPLE_SLIDE_PNG,
        x: 100,
        y: 100,
        width: 200,
        height: 100,
        createdAt: Date.now(),
      };
      const textBlock: NoteTextBlock = {
        id: 'txt_small_scale',
        zone: 'slide',
        kind: 'text',
        content: 'Ghi chú nhỏ',
        x: 100,
        y: 120,
        width: 240,
        fontSize: 22,
        color: '#2C241B',
        fontFamily: 'Mali',
        createdAt: Date.now(),
      };

      // Giả lập cột hẹp (renderScale = 0.32) và Slide zoom 50% => dragScale = 0.16 (< ngưỡng sàn cũ 0.2)
      const el = mount(
        <div>
          <SnipImageBlockItem
            lang="vi"
            snip={snip}
            renderScale={0.32}
            dragScale={0.16}
            selected={true}
            onSelect={vi.fn()}
            onUpdate={onUpdateSnip}
            onDelete={vi.fn()}
          />
          <NoteTextBlockItem
            lang="vi"
            block={textBlock}
            renderScale={0.32}
            dragScale={0.16}
            selected={true}
            onSelect={vi.fn()}
            onUpdate={onUpdateText}
            onOpenLatexModal={vi.fn()}
            onDelete={vi.fn()}
          />
        </div>
      );

      // Kéo Snip sang phải 16px màn hình -> dx logic = 16 / 0.16 = 100 => nextX = 200
      const resizeHandle = el.querySelector(
        '[data-testid="snip-resize-handle"]'
      ) as HTMLDivElement;
      expect(resizeHandle).not.toBeNull();

      act(() => {
        resizeHandle.dispatchEvent(
          createPointerEventLike('pointerdown', { clientX: 50, clientY: 50 })
        );
        window.dispatchEvent(
          createPointerEventLike('pointermove', { clientX: 66, clientY: 50 })
        );
        window.dispatchEvent(
          createPointerEventLike('pointerup', { clientX: 66, clientY: 50 })
        );
      });

      expect(onUpdateSnip).toHaveBeenCalled();
      const lastSnipPatch =
        onUpdateSnip.mock.calls[onUpdateSnip.mock.calls.length - 1][1];
      // origW = 200, dw = 16 / 0.16 = 100 => nextW = 300 (nếu bị kẹp 0.2 sẽ sai thành 280)
      expect(lastSnipPatch.width).toBe(300);

      // Kéo NoteTextBlockItem sang phải 16px màn hình -> dx logic = 100 => nextX = 200
      const textContentNode = Array.from(el.querySelectorAll('div')).find(
        (d) => d.textContent === 'Ghi chú nhỏ'
      ) as HTMLDivElement;
      expect(textContentNode).not.toBeNull();

      act(() => {
        textContentNode.dispatchEvent(
          createPointerEventLike('pointerdown', { clientX: 100, clientY: 100 })
        );
        window.dispatchEvent(
          createPointerEventLike('pointermove', { clientX: 116, clientY: 100 })
        );
        window.dispatchEvent(
          createPointerEventLike('pointerup', { clientX: 116, clientY: 100 })
        );
      });

      expect(onUpdateText).toHaveBeenCalled();
      const lastTextPatch =
        onUpdateText.mock.calls[onUpdateText.mock.calls.length - 1][1];
      expect(lastTextPatch.x).toBe(200);
    });
  });
});
