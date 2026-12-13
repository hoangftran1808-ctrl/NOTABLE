import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SnipImageBlockItem } from '../src/components/editor/NoteBlockItem';
import { NoteSurface } from '../src/components/editor/NoteSurface';
import { NotebookStudio } from '../src/components/editor/NotebookStudio';
import { readMacClipboardImage } from '../src/services/nativeBridge';
import type {
  Notebook,
  PenToolConfig,
  SlidePage,
  SnipImageBlock,
} from '../src/types/notebook';
import {
  computeInsertedImageRect,
  extractImageFileFromDataTransfer,
  isEditableEventTarget,
  isSupportedImageFile,
  MAX_PASTED_IMAGE_HEIGHT_RATIO,
  MAX_PASTED_IMAGE_WIDTH_RATIO,
  MIN_PASTED_IMAGE_SIZE,
  resizeImageDataUrlIfNeeded,
} from '../src/utils/imagePaste';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_SLIDE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * Tạo buffer PNG tối thiểu chứa chữ ký 8 byte + chunk IHDR chuẩn (width/height big-endian tại offset 16 & 20)
 * để kiểm thử việc đọc kích thước ảnh thật trong môi trường jsdom.
 */
function createPngFileWithHeader(
  width: number,
  height: number,
  name = 'diagram.png',
  mimeType = 'image/png'
): File {
  const bytes = new Uint8Array(33);
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  // Chunk length = 13 (0x0000000D)
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  // Chunk type = "IHDR"
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  // Bit depth 8, color type 6 (RGBA)
  bytes[24] = 8;
  bytes[25] = 6;
  return new File([bytes], name, { type: mimeType });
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

function createTestPage(overrides?: Partial<SlidePage>): SlidePage {
  return {
    id: 'page_paste_1',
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

function createTestNotebook(pageOverrides?: Partial<SlidePage>): Notebook {
  const now = Date.now();
  return {
    id: 'nb_paste_test_01',
    title: 'Sổ kiểm thử Dán ảnh',
    starred: false,
    pageCount: 1,
    coverThumbnailDataUrl: null,
    paperTheme: 'warm-cream',
    createdAt: now,
    updatedAt: now,
    sourceType: 'sample',
    pages: [createTestPage(pageOverrides)],
  };
}

function createMockDataTransfer(opts: {
  items?: Array<{ kind: string; getAsFile?: () => File | null }>;
  files?: File[];
  types?: string[];
}): DataTransfer {
  return {
    items: (opts.items ?? []) as unknown as DataTransferItemList,
    files: (opts.files ?? []) as unknown as FileList,
    types: opts.types ?? (opts.files && opts.files.length > 0 ? ['Files'] : []),
    dropEffect: 'none',
  } as unknown as DataTransfer;
}

function createPointerEventLike(
  type: string,
  coords: { clientX: number; clientY: number }
): Event {
  const evt = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: coords.clientX,
    clientY: coords.clientY,
  });
  return evt;
}

async function flushAsyncTicks(count = 6): Promise<void> {
  for (let i = 0; i < count; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

describe('pasteImageToSlide — Dán ảnh từ ngoài vào Slide (Paste, Drop & Resize)', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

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
    localStorage.clear();
    vi.restoreAllMocks();
  });

  function mountNode(element: React.ReactElement): HTMLDivElement {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(element);
    });
    return container;
  }

  describe('1. Module thuần src/utils/imagePaste.ts', () => {
    describe('isSupportedImageFile', () => {
      it('chấp nhận ảnh .png, .jpg/.jpeg, .webp, .gif theo MIME hợp lệ (kể cả viết hoa/khoảng trắng)', () => {
        expect(isSupportedImageFile({ type: 'image/png', name: 'a.png' })).toBe(true);
        expect(isSupportedImageFile({ type: 'image/jpeg', name: 'b.jpg' })).toBe(true);
        expect(isSupportedImageFile({ type: 'image/webp', name: 'c.webp' })).toBe(true);
        expect(isSupportedImageFile({ type: 'image/gif', name: 'd.gif' })).toBe(true);
        expect(isSupportedImageFile({ type: '  IMAGE/PNG ', name: 'upper' })).toBe(true);
      });

      it('chấp nhận file có MIME rỗng nếu đuôi tệp là .png, .jpg, .jpeg, .webp, .gif (kéo từ Finder)', () => {
        expect(isSupportedImageFile({ type: '', name: 'screenshot.PNG' })).toBe(true);
        expect(isSupportedImageFile({ type: '', name: 'photo.jpg' })).toBe(true);
        expect(isSupportedImageFile({ type: '', name: 'photo.JPEG' })).toBe(true);
        expect(isSupportedImageFile({ type: '', name: 'graphic.webp' })).toBe(true);
        expect(isSupportedImageFile({ type: '', name: 'anim.gif' })).toBe(true);
      });

      it('từ chối .pdf, .txt, .svg, tệp không rõ loại và null/undefined', () => {
        expect(isSupportedImageFile({ type: 'application/pdf', name: 'slides.pdf' })).toBe(false);
        expect(isSupportedImageFile({ type: 'text/plain', name: 'note.txt' })).toBe(false);
        expect(isSupportedImageFile({ type: 'image/svg+xml', name: 'icon.svg' })).toBe(false);
        expect(isSupportedImageFile({ type: '', name: 'document.pdf' })).toBe(false);
        expect(isSupportedImageFile({ type: '', name: 'readme.txt' })).toBe(false);
        expect(isSupportedImageFile(null)).toBe(false);
        expect(isSupportedImageFile(undefined)).toBe(false);
      });
    });

    describe('extractImageFileFromDataTransfer', () => {
      it('trích xuất đúng tệp ảnh từ DataTransfer.items và bỏ qua item không phải ảnh', () => {
        const txtFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
        const pngFile = createPngFileWithHeader(320, 200, 'chart.png');
        const dt = createMockDataTransfer({
          items: [
            { kind: 'string', getAsFile: () => null },
            { kind: 'file', getAsFile: () => txtFile },
            { kind: 'file', getAsFile: () => pngFile },
          ],
        });

        expect(extractImageFileFromDataTransfer(dt)).toBe(pngFile);
      });

      it('fallback trích xuất đúng tệp ảnh từ DataTransfer.files khi items rỗng', () => {
        const pdfFile = new File(['%PDF'], 'lecture.pdf', { type: 'application/pdf' });
        const jpgFile = new File([new Uint8Array([0xff, 0xd8])], 'board.jpg', {
          type: 'image/jpeg',
        });
        const dt = createMockDataTransfer({
          items: [],
          files: [pdfFile, jpgFile],
        });

        expect(extractImageFileFromDataTransfer(dt)).toBe(jpgFile);
      });

      it('trả về null khi không có ảnh hợp lệ hoặc dataTransfer là null/undefined', () => {
        const txtFile = new File(['abc'], 'a.txt', { type: 'text/plain' });
        const dtNoImg = createMockDataTransfer({
          items: [{ kind: 'file', getAsFile: () => txtFile }],
          files: [txtFile],
        });

        expect(extractImageFileFromDataTransfer(dtNoImg)).toBeNull();
        expect(extractImageFileFromDataTransfer(null)).toBeNull();
        expect(extractImageFileFromDataTransfer(undefined)).toBeNull();
      });
    });

    describe('computeInsertedImageRect', () => {
      it('giữ nguyên tỷ lệ khung hình và thu nhỏ vừa khung Slide (<= 52% width & <= 55% height)', () => {
        const slideBounds = { width: 1200, height: 675 };
        const rect = computeInsertedImageRect(3840, 2160, slideBounds);

        const maxW = Math.round(slideBounds.width * MAX_PASTED_IMAGE_WIDTH_RATIO);
        const maxH = Math.round(slideBounds.height * MAX_PASTED_IMAGE_HEIGHT_RATIO);

        expect(rect.width).toBeLessThanOrEqual(maxW);
        expect(rect.height).toBeLessThanOrEqual(maxH);
        // Giữ tỷ lệ 16:9 (sai số làm tròn pixel <= 0.02)
        expect(Math.abs(rect.width / rect.height - 16 / 9)).toBeLessThan(0.02);
        // Căn giữa trong Slide khi không có anchor
        expect(rect.x).toBe(Math.round((slideBounds.width - rect.width) / 2));
        expect(rect.y).toBe(Math.round((slideBounds.height - rect.height) / 2));
      });

      it('đặt đúng quanh anchor khi có tọa độ thả và kẹp biên an toàn trên Slide', () => {
        const slideBounds = { width: 1200, height: 675 };
        const centeredAtDrop = computeInsertedImageRect(
          400,
          200,
          slideBounds,
          { x: 500, y: 300 },
          { allowNegativeCoords: false, margin: 16 }
        );
        expect(centeredAtDrop.width).toBe(400);
        expect(centeredAtDrop.height).toBe(200);
        expect(centeredAtDrop.x).toBe(300);
        expect(centeredAtDrop.y).toBe(200);

        // Thả sát góc trên-trái (0, 0) phải kẹp vào margin = 16
        const clampedTopLeft = computeInsertedImageRect(
          400,
          200,
          slideBounds,
          { x: 0, y: 0 },
          { allowNegativeCoords: false, margin: 16 }
        );
        expect(clampedTopLeft.x).toBe(16);
        expect(clampedTopLeft.y).toBe(16);
      });

      it('hỗ trợ tọa độ âm trên giấy vô hạn (allowNegativeCoords: true) và staggerIndex lệch 24px', () => {
        const notesRect = computeInsertedImageRect(
          300,
          200,
          { width: 1000, height: 760 },
          { x: -120, y: -80 },
          { allowNegativeCoords: true }
        );
        expect(notesRect.x).toBe(-270);
        expect(notesRect.y).toBe(-180);

        const slideBounds = { width: 1200, height: 675 };
        const first = computeInsertedImageRect(300, 200, slideBounds, undefined, {
          staggerIndex: 0,
        });
        const second = computeInsertedImageRect(300, 200, slideBounds, undefined, {
          staggerIndex: 1,
        });
        expect(second.x - first.x).toBe(24);
        expect(second.y - first.y).toBe(24);
      });

      it('phóng ảnh siêu nhỏ đạt ngưỡng cầm nắm >= 96px và kẹp an toàn khi đầu vào là 0 / âm / NaN / Infinity', () => {
        const tinyRect = computeInsertedImageRect(24, 24, { width: 1200, height: 675 });
        expect(tinyRect.width).toBeGreaterThanOrEqual(MIN_PASTED_IMAGE_SIZE);
        expect(tinyRect.height).toBeGreaterThanOrEqual(MIN_PASTED_IMAGE_SIZE);

        const zeroRect = computeInsertedImageRect(0, 0, { width: 1200, height: 675 });
        const nanRect = computeInsertedImageRect(Number.NaN, Number.POSITIVE_INFINITY, {
          width: Number.NaN,
          height: -100,
        });

        for (const r of [zeroRect, nanRect]) {
          expect(Number.isFinite(r.x)).toBe(true);
          expect(Number.isFinite(r.y)).toBe(true);
          expect(Number.isFinite(r.width)).toBe(true);
          expect(Number.isFinite(r.height)).toBe(true);
          expect(r.width).toBeGreaterThan(0);
          expect(r.height).toBeGreaterThan(0);
        }
      });
    });

    describe('resizeImageDataUrlIfNeeded', () => {
      it('chạy tức thì không treo trên jsdom và đọc đúng kích thước từ PNG IHDR', async () => {
        const pngFile = createPngFileWithHeader(840, 420, 'formula.png');
        const start = Date.now();
        const result = await resizeImageDataUrlIfNeeded(pngFile);
        const elapsedMs = Date.now() - start;

        expect(elapsedMs).toBeLessThan(1500);
        expect(result.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
        expect(result.width).toBe(840);
        expect(result.height).toBe(420);
        expect(result.mimeType).toBe('image/png');
      });

      it('trả về kích thước fallback dương hợp lệ cho blob JPEG không có PNG IHDR và khi maxEdge không hợp lệ', async () => {
        const jpgBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], {
          type: 'image/jpeg',
        });
        const result = await resizeImageDataUrlIfNeeded(jpgBlob, Number.NaN);

        expect(result.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
        expect(result.width).toBeGreaterThan(0);
        expect(result.height).toBeGreaterThan(0);
        expect(result.mimeType).toBe('image/jpeg');
      });
    });

    describe('isEditableEventTarget', () => {
      it('trả về true cho <input>, <textarea>, <select> và vùng contentEditable', () => {
        const input = document.createElement('input');
        const textarea = document.createElement('textarea');
        const select = document.createElement('select');
        const editableDiv = document.createElement('div');
        editableDiv.setAttribute('contenteditable', 'true');
        const childSpan = document.createElement('span');
        editableDiv.appendChild(childSpan);

        expect(isEditableEventTarget(input)).toBe(true);
        expect(isEditableEventTarget(textarea)).toBe(true);
        expect(isEditableEventTarget(select)).toBe(true);
        expect(isEditableEventTarget(editableDiv)).toBe(true);
        expect(isEditableEventTarget(childSpan)).toBe(true);
      });

      it('trả về false cho <div> thường, <canvas>, <button> và null', () => {
        const div = document.createElement('div');
        const canvas = document.createElement('canvas');
        const button = document.createElement('button');

        expect(isEditableEventTarget(div)).toBe(false);
        expect(isEditableEventTarget(canvas)).toBe(false);
        expect(isEditableEventTarget(button)).toBe(false);
        expect(isEditableEventTarget(null)).toBe(false);
      });
    });
  });

  describe('2. Native Bridge — readMacClipboardImage (src/services/nativeBridge.ts)', () => {
    it('trả về ảnh hợp lệ khi GET /api/clipboard/image thành công', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          imageDataUrl: SAMPLE_SLIDE_PNG,
          width: 640,
          height: 360,
          mimeType: 'image/png',
        }),
      });
      vi.stubGlobal('fetch', fetchMock);

      const res = await readMacClipboardImage();
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/clipboard/image',
        expect.objectContaining({ method: 'GET' })
      );
      expect(res).toEqual({
        ok: true,
        imageDataUrl: SAMPLE_SLIDE_PNG,
        width: 640,
        height: 360,
        mimeType: 'image/png',
      });
    });

    it('trả về { ok: false } an toàn khi clipboard không có ảnh, HTTP 500 hoặc lỗi mạng', async () => {
      // Case 1: ok: false (no_image)
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ ok: false, reason: 'no_image' }),
        })
      );
      expect(await readMacClipboardImage()).toEqual({ ok: false, reason: 'no_image' });

      // Case 2: HTTP 500
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
          json: async () => ({ error: 'Internal Server Error' }),
        })
      );
      expect(await readMacClipboardImage()).toEqual({ ok: false, reason: 'http_error' });

      // Case 3: Network rejection
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Failed to fetch')));
      expect(await readMacClipboardImage()).toEqual({ ok: false, reason: 'network_error' });
    });
  });

  describe('3. UI Dán ảnh, Kéo-thả, Nút bấm & Resize Handle', () => {
    it('hiển thị nút Dán ảnh (⌘V) & Chèn ảnh trên Slide Header và Topbar trong NotebookStudio', () => {
      const host = mountNode(
        <NotebookStudio
          lang="vi"
          initialNotebook={createTestNotebook()}
          penConfig={createDefaultPenConfig()}
          isMacNative={false}
          onUpdatePenConfig={vi.fn()}
          onSaveNotebook={vi.fn().mockResolvedValue(undefined)}
          onBackToLounge={vi.fn()}
          onChangeLang={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      );

      const slidePasteBtn = host.querySelector(
        '[data-testid="slide-paste-image-btn"]'
      ) as HTMLButtonElement | null;
      const slideInsertBtn = host.querySelector(
        '[data-testid="slide-insert-image-btn"]'
      ) as HTMLButtonElement | null;
      const topbarPasteBtn = host.querySelector(
        '[data-testid="topbar-paste-image-btn"]'
      ) as HTMLButtonElement | null;
      const topbarInsertBtn = host.querySelector(
        '[data-testid="topbar-insert-image-btn"]'
      ) as HTMLButtonElement | null;

      expect(slidePasteBtn).not.toBeNull();
      expect(slideInsertBtn).not.toBeNull();
      expect(topbarPasteBtn).not.toBeNull();
      expect(topbarInsertBtn).not.toBeNull();
      expect(slidePasteBtn?.textContent).toContain('Dán ảnh (⌘V)');
      expect(slideInsertBtn?.textContent).toContain('Chèn ảnh');
    });

    it('SnipImageBlockItem hiển thị tay nắm data-testid="snip-resize-handle" khi selected và giữ tỷ lệ trên cả slide lẫn notes', () => {
      const slideSnip: SnipImageBlock = {
        id: 'img_slide_1',
        zone: 'slide',
        imageDataUrl: SAMPLE_SLIDE_PNG,
        x: 100,
        y: 80,
        width: 300,
        height: 150, // tỷ lệ 2:1
        caption: 'Ảnh dán từ ngoài',
        createdAt: Date.now(),
      };
      const onUpdateSlide = vi.fn();

      // Test trên zone="slide" với renderScale=0.5, dragScale=0.5
      const hostSlide = mountNode(
        <SnipImageBlockItem
          lang="vi"
          snip={slideSnip}
          renderScale={0.5}
          dragScale={0.5}
          selected={true}
          onSelect={vi.fn()}
          onUpdate={onUpdateSlide}
          onDelete={vi.fn()}
        />
      );

      const handleSlide = hostSlide.querySelector(
        '[data-testid="snip-resize-handle"]'
      ) as HTMLElement | null;
      expect(handleSlide).not.toBeNull();
      expect(handleSlide?.getAttribute('role')).toBe('slider');

      // Kéo sang phải 50px màn hình với dragScale=0.5 => +100px logic => width=400, height=200
      act(() => {
        handleSlide?.dispatchEvent(
          createPointerEventLike('pointerdown', { clientX: 200, clientY: 200 })
        );
      });
      act(() => {
        window.dispatchEvent(
          createPointerEventLike('pointermove', { clientX: 250, clientY: 210 })
        );
      });
      expect(onUpdateSlide).toHaveBeenLastCalledWith('img_slide_1', {
        width: 400,
        height: 200,
      });

      // Thả chuột bằng pointercancel -> không còn nhận sự kiện kéo tiếp theo
      act(() => {
        window.dispatchEvent(
          createPointerEventLike('pointercancel', { clientX: 250, clientY: 210 })
        );
      });
      const callCountAfterCancel = onUpdateSlide.mock.calls.length;
      act(() => {
        window.dispatchEvent(
          createPointerEventLike('pointermove', { clientX: 400, clientY: 400 })
        );
      });
      expect(onUpdateSlide.mock.calls.length).toBe(callCountAfterCancel);

      // Unmount và test trên zone="notes" với zoom 2.0 (dragScale=2) + kẹp ngưỡng tối thiểu 96px
      act(() => {
        root?.unmount();
      });
      root = null;
      if (container && container.parentNode) {
        container.parentNode.removeChild(container);
        container = null;
      }

      const notesSnip: SnipImageBlock = {
        ...slideSnip,
        id: 'img_notes_1',
        zone: 'notes',
        width: 200,
        height: 100,
      };
      const onUpdateNotes = vi.fn();
      const hostNotes = mountNode(
        <SnipImageBlockItem
          lang="vi"
          snip={notesSnip}
          renderScale={1}
          dragScale={2}
          allowNegativeCoords={true}
          selected={true}
          onSelect={vi.fn()}
          onUpdate={onUpdateNotes}
          onDelete={vi.fn()}
        />
      );

      const handleNotes = hostNotes.querySelector(
        '[data-testid="snip-resize-handle"]'
      ) as HTMLElement | null;
      expect(handleNotes).not.toBeNull();

      // Kéo sang phải 80px với dragScale=2 => +40px logic => width=240, height=120
      act(() => {
        handleNotes?.dispatchEvent(
          createPointerEventLike('pointerdown', { clientX: 100, clientY: 100 })
        );
        window.dispatchEvent(
          createPointerEventLike('pointermove', { clientX: 180, clientY: 110 })
        );
      });
      expect(onUpdateNotes).toHaveBeenLastCalledWith('img_notes_1', {
        width: 240,
        height: 120,
      });

      // Kéo thu nhỏ cực mạnh -> kẹp tối thiểu >= 96px cho cạnh chính (width=96, height=48)
      act(() => {
        window.dispatchEvent(
          createPointerEventLike('pointermove', { clientX: -500, clientY: -500 })
        );
        window.dispatchEvent(
          createPointerEventLike('pointerup', { clientX: -500, clientY: -500 })
        );
      });
      const lastNotesPatch = onUpdateNotes.mock.calls.at(-1)?.[1] as {
        width: number;
        height: number;
      };
      expect(lastNotesPatch.width).toBeGreaterThanOrEqual(96);
      expect(lastNotesPatch.height).toBeGreaterThanOrEqual(48);
    });

    it('NoteSurface nhận kéo-thả tệp ảnh PNG trên cả slide & notes và bỏ qua tệp .txt an toàn', () => {
      const onDropSlide = vi.fn();
      const onActivateSlide = vi.fn();
      const page = createTestPage();

      const host = mountNode(
        <NoteSurface
          lang="vi"
          zone="slide"
          page={page}
          paperTheme="warm-cream"
          penConfig={createDefaultPenConfig()}
          spacePanActive={false}
          selectedBlockId={null}
          onSelectBlock={vi.fn()}
          onMutatePage={vi.fn()}
          onSnipFromSlide={vi.fn()}
          onOpenLatexModalForBlock={vi.fn()}
          onExternalImageDrop={onDropSlide}
          onActivateZone={onActivateSlide}
        />
      );

      const stage = host.querySelector('.note-surface-stage') as HTMLDivElement;
      expect(stage).not.toBeNull();

      // Thả file PNG hợp lệ
      const pngFile = createPngFileWithHeader(300, 200, 'drop.png');
      const dropPngEvent = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(dropPngEvent, 'dataTransfer', {
        value: createMockDataTransfer({ files: [pngFile], types: ['Files'] }),
      });
      Object.defineProperty(dropPngEvent, 'clientX', { value: 120 });
      Object.defineProperty(dropPngEvent, 'clientY', { value: 90 });

      act(() => {
        stage.dispatchEvent(dropPngEvent);
      });

      expect(onActivateSlide).toHaveBeenCalledWith('slide');
      expect(onDropSlide).toHaveBeenCalledTimes(1);
      expect(onDropSlide.mock.calls[0][0]).toBe(pngFile);
      expect(onDropSlide.mock.calls[0][1]).toBe('slide');
      expect(Number.isFinite(onDropSlide.mock.calls[0][2].x)).toBe(true);
      expect(Number.isFinite(onDropSlide.mock.calls[0][2].y)).toBe(true);

      // Thả file .txt không phải ảnh -> bỏ qua an toàn
      const txtFile = new File(['hello'], 'readme.txt', { type: 'text/plain' });
      const dropTxtEvent = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(dropTxtEvent, 'dataTransfer', {
        value: createMockDataTransfer({ files: [txtFile], types: ['Files'] }),
      });

      act(() => {
        stage.dispatchEvent(dropTxtEvent);
      });

      expect(onDropSlide).toHaveBeenCalledTimes(1);
    });

    it('sự kiện paste toàn cục với ảnh PNG chèn ảnh vào zone="slide", nhưng KHÔNG kích hoạt khi target là <input>', async () => {
      const host = mountNode(
        <NotebookStudio
          lang="vi"
          initialNotebook={createTestNotebook()}
          penConfig={createDefaultPenConfig()}
          isMacNative={false}
          onUpdatePenConfig={vi.fn()}
          onSaveNotebook={vi.fn().mockResolvedValue(undefined)}
          onBackToLounge={vi.fn()}
          onChangeLang={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      );

      const slideCard = host.querySelector('[data-zone-card="slide"]') as HTMLElement;
      expect(slideCard).not.toBeNull();
      expect(slideCard.querySelectorAll('[data-testid="snip-resize-handle"]').length).toBe(0);

      // Case 1: Paste khi đang gõ trong <input> tiêu đề -> PHẢI bị bỏ qua và không preventDefault
      const titleInput = host.querySelector(
        '.studio-topbar-title-input'
      ) as HTMLInputElement;
      expect(titleInput).not.toBeNull();

      const pngForInput = createPngFileWithHeader(400, 240, 'ignored.png');
      const pasteInInput = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(pasteInInput, 'clipboardData', {
        value: createMockDataTransfer({
          items: [{ kind: 'file', getAsFile: () => pngForInput }],
          files: [pngForInput],
        }),
      });

      act(() => {
        titleInput.dispatchEvent(pasteInInput);
      });
      await flushAsyncTicks();

      expect(pasteInInput.defaultPrevented).toBe(false);
      expect(slideCard.querySelectorAll('[data-testid="snip-resize-handle"]').length).toBe(0);

      // Case 2: Paste toàn cục trên window với ảnh PNG -> chèn ảnh mới vào zone="slide" + hiện toast
      const pngForSlide = createPngFileWithHeader(600, 300, 'pasted.png');
      const pasteGlobal = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(pasteGlobal, 'clipboardData', {
        value: createMockDataTransfer({
          items: [{ kind: 'file', getAsFile: () => pngForSlide }],
          files: [pngForSlide],
        }),
      });

      act(() => {
        window.dispatchEvent(pasteGlobal);
      });
      await flushAsyncTicks();

      expect(pasteGlobal.defaultPrevented).toBe(true);
      expect(slideCard.querySelectorAll('[data-testid="snip-resize-handle"]').length).toBe(1);
      const toast = host.querySelector('[data-testid="studio-paste-toast"]');
      expect(toast).not.toBeNull();
      expect(toast?.textContent).toContain('Slide');
    });

    it('trên trang blank-dot không có Slide, sự kiện paste tự động định tuyến ảnh vào zone="notes"', async () => {
      const blankNotebook = createTestNotebook({
        layout: 'blank-dot',
        slideImageDataUrl: null,
      });

      const host = mountNode(
        <NotebookStudio
          lang="vi"
          initialNotebook={blankNotebook}
          penConfig={createDefaultPenConfig()}
          isMacNative={false}
          onUpdatePenConfig={vi.fn()}
          onSaveNotebook={vi.fn().mockResolvedValue(undefined)}
          onBackToLounge={vi.fn()}
          onChangeLang={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      );

      expect(host.querySelector('[data-zone-card="slide"]')).toBeNull();
      const notesCard = host.querySelector('[data-zone-card="notes"]') as HTMLElement;
      expect(notesCard).not.toBeNull();

      const pngFile = createPngFileWithHeader(500, 350, 'blank_paste.png');
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: createMockDataTransfer({
          items: [{ kind: 'file', getAsFile: () => pngFile }],
          files: [pngFile],
        }),
      });

      act(() => {
        window.dispatchEvent(pasteEvent);
      });
      await flushAsyncTicks();

      expect(notesCard.querySelectorAll('[data-testid="snip-resize-handle"]').length).toBe(1);
    });

    it('khi isMacNative=true và clipboardData rỗng, sự kiện paste fallback gọi GET /api/clipboard/image và chèn vào Slide', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          imageDataUrl: SAMPLE_SLIDE_PNG,
          width: 480,
          height: 300,
          mimeType: 'image/png',
        }),
      });
      vi.stubGlobal('fetch', fetchMock);

      const host = mountNode(
        <NotebookStudio
          lang="vi"
          initialNotebook={createTestNotebook()}
          penConfig={createDefaultPenConfig()}
          isMacNative={true}
          onUpdatePenConfig={vi.fn()}
          onSaveNotebook={vi.fn().mockResolvedValue(undefined)}
          onBackToLounge={vi.fn()}
          onChangeLang={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      );

      const emptyPaste = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(emptyPaste, 'clipboardData', {
        value: createMockDataTransfer({ items: [], files: [] }),
      });

      act(() => {
        window.dispatchEvent(emptyPaste);
      });
      await flushAsyncTicks();

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/clipboard/image',
        expect.objectContaining({ method: 'GET' })
      );
      const slideCard = host.querySelector('[data-zone-card="slide"]') as HTMLElement;
      expect(slideCard.querySelectorAll('[data-testid="snip-resize-handle"]').length).toBe(1);
    });
  });

  describe('4. Kiểm tra tĩnh Native macOS Host (macos/KemNoteApp.swift)', () => {
    it('xác nhận route GET /api/clipboard/image đọc NSPasteboard.general ưu tiên file URL ảnh thật và gọi downscaleCGImageIfNeeded', () => {
      const swiftPath = path.resolve(process.cwd(), 'macos/KemNoteApp.swift');
      const swiftSource = fs.readFileSync(swiftPath, 'utf-8');

      expect(swiftSource).toContain('decodedPath == "/api/clipboard/image" && req.method == "GET"');
      expect(swiftSource).toContain('handleReadClipboardImage(connection: connection)');
      expect(swiftSource).toContain('NSPasteboard.general');
      expect(swiftSource).toContain('.urlReadingFileURLsOnly: true');
      expect(swiftSource).toContain('NSImage(contentsOf: fileURL)');
      expect(swiftSource).toContain('Self.downscaleCGImageIfNeeded(rawCGImage, maxEdge: 1600)');

      // Đảm bảo ưu tiên đọc file URL từ Finder TRƯỚC khi fallback NSImage(pasteboard: pb)
      const fileUrlReadIdx = swiftSource.indexOf('.urlReadingFileURLsOnly: true');
      const pasteboardFallbackIdx = swiftSource.indexOf('NSImage(pasteboard: pb)');
      expect(fileUrlReadIdx).toBeGreaterThan(-1);
      expect(pasteboardFallbackIdx).toBeGreaterThan(fileUrlReadIdx);
    });
  });
});
