import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotebookStudio } from '../src/components/editor/NotebookStudio';
import { tileMacWindow } from '../src/services/nativeBridge';
import type { Notebook, PenToolConfig } from '../src/types/notebook';
import {
  clampSplitRatio,
  COMPACT_MAC_HALF_WIDTH,
  computeMacTileFrame,
  computeRatioFromPointer,
  DEFAULT_MAC_WINDOW_SIZE,
  DEFAULT_SPLIT_RATIO,
  isCompactMacHalfScreen,
  loadSavedSplitRatio,
  loadSavedSplitSwapped,
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  saveSplitRatio,
  saveSplitSwapped,
  SPLIT_RATIO_STORAGE_KEY,
  SPLIT_SWAPPED_STORAGE_KEY,
} from '../src/utils/splitScreen';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_SLIDE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function createSplitTestNotebook(): Notebook {
  const now = Date.now();
  return {
    id: 'nb_split_test_01',
    title: 'Ghi chú Chia đôi Mac',
    starred: false,
    pageCount: 1,
    coverThumbnailDataUrl: null,
    paperTheme: 'warm-cream',
    createdAt: now,
    updatedAt: now,
    sourceType: 'sample',
    pages: [
      {
        id: 'page_split_1',
        index: 0,
        title: 'Slide 1 — Tích phân',
        layout: 'split',
        slideImageDataUrl: SAMPLE_SLIDE_PNG,
        slideAspectRatio: 16 / 9,
        notesLogicalWidth: 1000,
        notesLogicalHeight: 1100,
        strokes: [],
        textBlocks: [],
        snipBlocks: [],
      },
    ],
  };
}

function createDefaultPenConfig(): PenToolConfig {
  return {
    activeTool: 'gel',
    color: '#2C241B',
    size: 4,
    fontFamily: 'Mali',
    fontSize: 22,
    autoMagicEnabled: false,
    autoMagicDelayMs: 950,
    autoMagicMode: 'smart',
  };
}

function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
}

describe('macSplitScreen — Chia đôi màn hình thích hợp cho Mac (3 lớp)', () => {
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    localStorage.clear();
    setViewportWidth(1280);
  });

  afterEach(() => {
    localStorage.clear();
    setViewportWidth(originalInnerWidth);
    vi.restoreAllMocks();
  });

  describe('1. Thuần toán học & Storage Helpers (src/utils/splitScreen.ts)', () => {
    describe('clampSplitRatio', () => {
      it('giữ nguyên các giá trị hợp lệ trong đoạn [0.25, 0.75]', () => {
        expect(clampSplitRatio(0.25)).toBe(0.25);
        expect(clampSplitRatio(0.4)).toBe(0.4);
        expect(clampSplitRatio(0.5)).toBe(0.5);
        expect(clampSplitRatio(0.625)).toBe(0.625);
        expect(clampSplitRatio(0.75)).toBe(0.75);
      });

      it('kẹp giá trị nhỏ hơn 0.25 về 0.25 và lớn hơn 0.75 về 0.75', () => {
        expect(clampSplitRatio(0.1)).toBe(MIN_SPLIT_RATIO);
        expect(clampSplitRatio(0)).toBe(MIN_SPLIT_RATIO);
        expect(clampSplitRatio(-3.5)).toBe(MIN_SPLIT_RATIO);
        expect(clampSplitRatio(0.8)).toBe(MAX_SPLIT_RATIO);
        expect(clampSplitRatio(1.5)).toBe(MAX_SPLIT_RATIO);
      });

      it('xử lý NaN, Infinity, -Infinity trả về mặc định 0.5 và tự hoán đổi nếu min > max', () => {
        expect(clampSplitRatio(Number.NaN)).toBe(DEFAULT_SPLIT_RATIO);
        expect(clampSplitRatio(Number.POSITIVE_INFINITY)).toBe(DEFAULT_SPLIT_RATIO);
        expect(clampSplitRatio(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_SPLIT_RATIO);
        expect(clampSplitRatio(0.2, 0.7, 0.3)).toBe(0.3);
        expect(clampSplitRatio(0.9, 0.7, 0.3)).toBe(0.7);
      });
    });

    describe('computeMacTileFrame', () => {
      it('tính chính xác nửa trái (left) và nửa phải (right) nối liền khít không đè hoặc hở pixel', () => {
        const visibleFrame = { x: 70, y: 25, width: 1439, height: 875 };

        const left = computeMacTileFrame(visibleFrame, 'left');
        const right = computeMacTileFrame(visibleFrame, 'right');

        expect(left).toEqual({
          x: 70,
          y: 25,
          width: Math.floor(1439 / 2), // 719
          height: 875,
        });
        expect(right).toEqual({
          x: 70 + 719, // 789
          y: 25,
          width: 1439 - 719, // 720
          height: 875,
        });
        // Nối liền khít: right.x === left.x + left.width và tổng width khớp 100%
        expect(right.x).toBe(left.x + left.width);
        expect(left.width + right.width).toBe(visibleFrame.width);
        expect(left.y).toBe(visibleFrame.y);
        expect(right.y).toBe(visibleFrame.y);
        expect(left.height).toBe(visibleFrame.height);
        expect(right.height).toBe(visibleFrame.height);
      });

      it('tính chính xác chế độ fill khớp nguyên visibleFrame', () => {
        const visibleFrame = { x: 0, y: 40, width: 1512, height: 904 };
        expect(computeMacTileFrame(visibleFrame, 'fill')).toEqual(visibleFrame);
      });

      it('căn giữa chính xác trên màn hình lớn và tự kẹp trên MacBook 13" nhỏ hơn defaultSize', () => {
        const largeScreen = { x: 0, y: 30, width: 2560, height: 1410 };
        const centeredLarge = computeMacTileFrame(largeScreen, 'center');
        expect(centeredLarge).toEqual({
          x: Math.floor((2560 - DEFAULT_MAC_WINDOW_SIZE.width) / 2),
          y: 30 + Math.floor((1410 - DEFAULT_MAC_WINDOW_SIZE.height) / 2),
          width: DEFAULT_MAC_WINDOW_SIZE.width,
          height: DEFAULT_MAC_WINDOW_SIZE.height,
        });

        // MacBook 13" visibleFrame nhỏ hơn defaultSize (1380x880)
        const macBook13 = { x: 0, y: 24, width: 1280, height: 760 };
        const centeredSmall = computeMacTileFrame(macBook13, 'center');
        expect(centeredSmall).toEqual({
          x: 0,
          y: 24,
          width: 1280,
          height: 760,
        });
        expect(centeredSmall.width).toBeLessThanOrEqual(macBook13.width);
        expect(centeredSmall.height).toBeLessThanOrEqual(macBook13.height);
      });

      it('an toàn khi visibleFrame có giá trị âm hoặc NaN (Failure case)', () => {
        const badFrame = { x: Number.NaN, y: Number.NaN, width: -50, height: Number.NaN };
        expect(computeMacTileFrame(badFrame, 'left')).toEqual({
          x: 0,
          y: 0,
          width: 0,
          height: 0,
        });
      });
    });

    describe('isCompactMacHalfScreen', () => {
      it('trả về true khi viewportWidth <= 920 và false khi > 920', () => {
        expect(isCompactMacHalfScreen(680)).toBe(true);
        expect(isCompactMacHalfScreen(720)).toBe(true);
        expect(isCompactMacHalfScreen(COMPACT_MAC_HALF_WIDTH)).toBe(true);
        expect(isCompactMacHalfScreen(COMPACT_MAC_HALF_WIDTH + 1)).toBe(false);
        expect(isCompactMacHalfScreen(1024)).toBe(false);
        expect(isCompactMacHalfScreen(1440)).toBe(false);
      });

      it('trả về false với đầu vào không hợp lệ (0, âm, NaN, Infinity)', () => {
        expect(isCompactMacHalfScreen(0)).toBe(false);
        expect(isCompactMacHalfScreen(-700)).toBe(false);
        expect(isCompactMacHalfScreen(Number.NaN)).toBe(false);
        expect(isCompactMacHalfScreen(Number.POSITIVE_INFINITY)).toBe(false);
      });
    });

    describe('computeRatioFromPointer', () => {
      it('tính đúng tỷ lệ từ vị trí con trỏ và kẹp trong [0.25, 0.75]', () => {
        expect(computeRatioFromPointer(600, 100, 1000)).toBe(0.5);
        expect(computeRatioFromPointer(500, 100, 1000)).toBe(0.4);
        expect(computeRatioFromPointer(700, 100, 1000)).toBe(0.6);
        // Vượt biên trái / phải -> kẹp
        expect(computeRatioFromPointer(120, 100, 1000)).toBe(0.25);
        expect(computeRatioFromPointer(-50, 100, 1000)).toBe(0.25);
        expect(computeRatioFromPointer(1050, 100, 1000)).toBe(0.75);
      });

      it('trả về 0.5 không NaN khi containerWidth <= 0 hoặc tham số không hữu hạn', () => {
        expect(computeRatioFromPointer(400, 100, 0)).toBe(0.5);
        expect(computeRatioFromPointer(400, 100, -200)).toBe(0.5);
        expect(computeRatioFromPointer(Number.NaN, 100, 1000)).toBe(0.5);
        expect(computeRatioFromPointer(400, Number.NaN, 1000)).toBe(0.5);
      });
    });

    describe('Storage helpers (loadSavedSplitRatio / saveSplitRatio / loadSavedSplitSwapped / saveSplitSwapped)', () => {
      it('lưu và đọc lại tỷ lệ chia đôi & trạng thái đảo chiều chính xác', () => {
        expect(loadSavedSplitRatio()).toBe(0.5);
        expect(loadSavedSplitSwapped()).toBe(false);

        saveSplitRatio(0.6);
        expect(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBe('0.6');
        expect(loadSavedSplitRatio()).toBe(0.6);

        saveSplitRatio(0.95);
        expect(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBe('0.75');
        expect(loadSavedSplitRatio()).toBe(0.75);

        saveSplitSwapped(true);
        expect(localStorage.getItem(SPLIT_SWAPPED_STORAGE_KEY)).toBe('1');
        expect(loadSavedSplitSwapped()).toBe(true);

        saveSplitSwapped(false);
        expect(localStorage.getItem(SPLIT_SWAPPED_STORAGE_KEY)).toBe('0');
        expect(loadSavedSplitSwapped()).toBe(false);
      });

      it('an toàn khi localStorage chứa dữ liệu hỏng ("abc", rỗng, ngoài biên) hoặc ném lỗi', () => {
        localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, 'abc');
        expect(loadSavedSplitRatio()).toBe(0.5);

        localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, '   ');
        expect(loadSavedSplitRatio()).toBe(0.5);

        localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, '999');
        expect(loadSavedSplitRatio()).toBe(0.75);

        localStorage.setItem(SPLIT_SWAPPED_STORAGE_KEY, 'corrupted');
        expect(loadSavedSplitSwapped()).toBe(false);

        const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
          throw new Error('Quota / Private Mode error');
        });
        expect(loadSavedSplitRatio()).toBe(0.5);
        expect(loadSavedSplitSwapped()).toBe(false);
        getItemSpy.mockRestore();
      });
    });
  });

  describe('2. Native Bridge — tileMacWindow (src/services/nativeBridge.ts)', () => {
    it('gọi POST /api/window/tile thành công và trả về { ok: true, position, frame }', async () => {
      const mockFrame = { x: 0, y: 25, width: 720, height: 875 };
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({ ok: true, position: 'left', frame: mockFrame }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const res = await tileMacWindow('left');

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/window/tile',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ position: 'left' }),
        })
      );
      expect(res).toEqual({
        ok: true,
        position: 'left',
        frame: mockFrame,
      });
    });

    it('xử lý an toàn lỗi HTTP 500 trả về { ok: false } không crash (Failure case)', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('Internal Server Error', { status: 500 })
      );

      const res = await tileMacWindow('right');
      expect(res.ok).toBe(false);
      expect(res.error).toBe('HTTP 500');
    });

    it('xử lý an toàn lỗi mạng (network rejection) trả về { ok: false } không crash (Failure case)', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Failed to fetch'));

      const res = await tileMacWindow('fill');
      expect(res).toEqual({
        ok: false,
        error: 'Failed to fetch',
      });
    });
  });

  describe('3. UI Chia đôi, Sidebar Toggle & Mac Tile Controls (NotebookStudio + PageWorkspace)', () => {
    let container: HTMLDivElement;
    let root: Root | null = null;

    beforeEach(() => {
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
    });

    async function renderStudio(isMacNative = false): Promise<void> {
      const nb = createSplitTestNotebook();
      const pen = createDefaultPenConfig();
      await act(async () => {
        root = createRoot(container);
        root.render(
          <NotebookStudio
            lang="vi"
            initialNotebook={nb}
            penConfig={pen}
            isMacNative={isMacNative}
            onUpdatePenConfig={vi.fn()}
            onSaveNotebook={vi.fn().mockResolvedValue(undefined)}
            onBackToLounge={vi.fn()}
            onChangeLang={vi.fn()}
            onOpenSettings={vi.fn()}
          />
        );
      });
    }

    it('hiển thị thanh phân cách role="separator", đổi tỷ lệ qua nút 40/60 & 60/40, double-click đặt lại 50%, và đảo chiều Trái ↔ Phải', async () => {
      await renderStudio(false);

      const divider = container.querySelector('[role="separator"]') as HTMLDivElement | null;
      expect(divider).not.toBeNull();
      expect(divider!.getAttribute('aria-valuenow')).toBe('50');

      const badge = container.querySelector('[data-testid="split-ratio-badge"]');
      expect(badge?.textContent).toContain('50% | 50%');

      // Bấm nút preset 40/60
      const preset40 = container.querySelector(
        '[data-testid="split-preset-40"]'
      ) as HTMLButtonElement | null;
      expect(preset40).not.toBeNull();
      await act(async () => {
        preset40!.click();
      });
      expect(divider!.getAttribute('aria-valuenow')).toBe('40');
      expect(badge?.textContent).toContain('40% | 60%');
      expect(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBe('0.4');

      // Bấm nút preset 60/40
      const preset60 = container.querySelector(
        '[data-testid="split-preset-60"]'
      ) as HTMLButtonElement | null;
      expect(preset60).not.toBeNull();
      await act(async () => {
        preset60!.click();
      });
      expect(divider!.getAttribute('aria-valuenow')).toBe('60');
      expect(badge?.textContent).toContain('60% | 40%');
      expect(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBe('0.6');

      // Double-click lên thanh phân cách đặt lại 50%
      await act(async () => {
        divider!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      });
      expect(divider!.getAttribute('aria-valuenow')).toBe('50');
      expect(badge?.textContent).toContain('50% | 50%');
      expect(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBe('0.5');

      // Kiểm tra thứ tự ban đầu của 2 khung: slide trước, notes sau
      const getZoneOrder = () =>
        Array.from(container.querySelectorAll('[data-zone-card]')).map((el) =>
          el.getAttribute('data-zone-card')
        );
      expect(getZoneOrder()).toEqual(['slide', 'notes']);

      // Bấm nút Đảo chiều Trái ↔ Phải
      const swapBtn = container.querySelector(
        '[data-testid="swap-split-sides-btn"]'
      ) as HTMLButtonElement | null;
      expect(swapBtn).not.toBeNull();
      await act(async () => {
        swapBtn!.click();
      });
      expect(getZoneOrder()).toEqual(['notes', 'slide']);
      expect(localStorage.getItem(SPLIT_SWAPPED_STORAGE_KEY)).toBe('1');

      // Bấm lại lần nữa để đảo về ban đầu
      await act(async () => {
        swapBtn!.click();
      });
      expect(getZoneOrder()).toEqual(['slide', 'notes']);
      expect(localStorage.getItem(SPLIT_SWAPPED_STORAGE_KEY)).toBe('0');
    });

    it('nút Ẩn/Hiện Sidebar và phím tắt ⌘\\ bật/tắt SlideSidebar (bỏ qua khi focus trong input)', async () => {
      await renderStudio(false);

      expect(container.querySelector('.slide-sidebar')).not.toBeNull();

      const toggleBtn = container.querySelector(
        '[data-testid="toggle-sidebar-btn"]'
      ) as HTMLButtonElement | null;
      expect(toggleBtn).not.toBeNull();
      expect(toggleBtn!.getAttribute('aria-pressed')).toBe('true');

      // Bấm nút ẩn Sidebar
      await act(async () => {
        toggleBtn!.click();
      });
      expect(container.querySelector('.slide-sidebar')).toBeNull();
      expect(toggleBtn!.getAttribute('aria-pressed')).toBe('false');

      // Nhấn phím tắt ⌘\ để hiện lại Sidebar
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: '\\',
            code: 'Backslash',
            metaKey: true,
            bubbles: true,
          })
        );
      });
      expect(container.querySelector('.slide-sidebar')).not.toBeNull();
      expect(toggleBtn!.getAttribute('aria-pressed')).toBe('true');

      // Khi đang gõ trong ô input tiêu đề sổ -> phím tắt ⌘\ không được ẩn Sidebar
      const titleInput = container.querySelector(
        '.studio-topbar-title-input'
      ) as HTMLInputElement | null;
      expect(titleInput).not.toBeNull();
      await act(async () => {
        titleInput!.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: '\\',
            code: 'Backslash',
            metaKey: true,
            bubbles: true,
          })
        );
      });
      expect(container.querySelector('.slide-sidebar')).not.toBeNull();
    });

    it('tự động thu gọn Sidebar và ẩn thanh phân cách dọc khi thu hẹp cửa sổ về nửa màn hình Mac (720px)', async () => {
      await renderStudio(false);

      expect(container.querySelector('.slide-sidebar')).not.toBeNull();
      expect(container.querySelector('[role="separator"]')).not.toBeNull();

      // Thu hẹp cửa sổ xuống 720px (nửa màn hình MacBook 14")
      await act(async () => {
        setViewportWidth(720);
        window.dispatchEvent(new Event('resize'));
      });

      expect(container.querySelector('.slide-sidebar')).toBeNull();
      expect(container.querySelector('[role="separator"]')).toBeNull();

      // Người dùng vẫn có thể bấm nút mở lại Sidebar thủ công khi cần
      const toggleBtn = container.querySelector(
        '[data-testid="toggle-sidebar-btn"]'
      ) as HTMLButtonElement | null;
      await act(async () => {
        toggleBtn!.click();
      });
      expect(container.querySelector('.slide-sidebar')).not.toBeNull();
    });

    it('cụm nút Mac Window Tile chỉ hiển thị khi isMacNative={true} và gọi đúng API POST /api/window/tile', async () => {
      // 1. Khi isMacNative = false (trình duyệt Web) -> không hiển thị
      await renderStudio(false);
      expect(container.querySelector('[data-testid="mac-tile-controls"]')).toBeNull();

      // Unmount và render lại với isMacNative = true
      await act(async () => {
        root?.unmount();
      });
      root = null;

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({ ok: true, position: 'left', frame: { x: 0, y: 0, width: 720, height: 900 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      await renderStudio(true);

      const controls = container.querySelector('[data-testid="mac-tile-controls"]');
      expect(controls).not.toBeNull();

      const leftBtn = container.querySelector('[data-testid="mac-tile-left"]') as HTMLButtonElement;
      const rightBtn = container.querySelector('[data-testid="mac-tile-right"]') as HTMLButtonElement;
      const fillBtn = container.querySelector('[data-testid="mac-tile-fill"]') as HTMLButtonElement;
      expect(leftBtn).not.toBeNull();
      expect(rightBtn).not.toBeNull();
      expect(fillBtn).not.toBeNull();

      await act(async () => {
        leftBtn.click();
      });
      expect(fetchSpy).toHaveBeenLastCalledWith(
        '/api/window/tile',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ position: 'left' }),
        })
      );

      await act(async () => {
        rightBtn.click();
      });
      expect(fetchSpy).toHaveBeenLastCalledWith(
        '/api/window/tile',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ position: 'right' }),
        })
      );

      await act(async () => {
        fillBtn.click();
      });
      expect(fetchSpy).toHaveBeenLastCalledWith(
        '/api/window/tile',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ position: 'fill' }),
        })
      );
    });
  });

  describe('4. Kiểm tra tĩnh mã nguồn macOS Native Host (macos/KemNoteApp.swift)', () => {
    it('xác nhận tích hợp đủ minSize 480x540, .fullScreenPrimary, POST /api/window/tile và WindowTilingHelper', () => {
      const swiftPath = path.resolve(process.cwd(), 'macos/KemNoteApp.swift');
      expect(fs.existsSync(swiftPath)).toBe(true);

      const swiftSource = fs.readFileSync(swiftPath, 'utf8');

      expect(swiftSource).toContain('minSize = NSSize(width: 480, height: 540)');
      expect(swiftSource).toContain('.fullScreenPrimary');
      expect(swiftSource).toContain('enum WindowTilingHelper');
      expect(swiftSource).toContain('"/api/window/tile"');
      expect(swiftSource).toContain('req.method == "POST"');
      expect(swiftSource).toContain('NSApp.windowsMenu = windowMenu');
      expect(swiftSource).toContain('Tile Left Half');
      expect(swiftSource).toContain('Tile Right Half');
      expect(swiftSource).toContain('Fill Screen');
      expect(swiftSource).toContain('Center Window');
    });
  });
});
