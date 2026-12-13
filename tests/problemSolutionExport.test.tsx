import JSZip from 'jszip';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShareExportModal } from '../src/components/modals/ShareExportModal';
import * as exportService from '../src/services/exportService';
import {
  exportNotebookToDocxBlob,
  exportNotebookToPdfBlob,
} from '../src/services/exportService';
import { createBlankDotPage } from '../src/services/slideImporter';
import type { Notebook, NoteTextBlock, SlidePage } from '../src/types/notebook';
import {
  buildExerciseExportPlan,
  computePdfFittedImageBox,
  countSolvedExercises,
  DEFAULT_EXPORT_LAYOUT_MODE,
  READING_ORDER_ROW_TOLERANCE_PX,
  sortBlocksReadingOrder,
  stripVietnameseDiacriticsForPdf,
} from '../src/utils/exportStructure';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

// Polyfill Blob.prototype.arrayBuffer for jsdom v25
beforeAll(() => {
  if (typeof Blob !== 'undefined' && typeof Blob.prototype.arrayBuffer !== 'function') {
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

function makeTextBlock(overrides: Partial<NoteTextBlock> & { id: string; content: string }): NoteTextBlock {
  return {
    kind: 'text',
    zone: 'notes',
    x: 50,
    y: 50,
    fontSize: 18,
    color: '#2C241B',
    createdAt: 1000,
    ...overrides,
  };
}

function createMixedExerciseNotebook(): Notebook {
  const now = 1700000000000;

  // Bài 1: Có cả Đề bài (Slide) và Bài giải (Notes với text + LaTeX + stroke)
  const page1: SlidePage = {
    id: 'pg_ex1',
    index: 0,
    title: 'Tính tích phân xác định'.normalize('NFD'),
    layout: 'split',
    slideImageDataUrl: TINY_PNG_DATA_URL,
    slideWidth: 1000,
    slideHeight: 560,
    notesLogicalWidth: 1000,
    notesLogicalHeight: 1100,
    strokes: [
      {
        id: 'st_notes_1',
        tool: 'pen',
        zone: 'notes',
        color: '#2C241B',
        size: 3,
        opacity: 1,
        points: [
          { x: 40, y: 80 },
          { x: 180, y: 85 },
        ],
      },
    ],
    textBlocks: [
      // Cố tình đặt ngược thứ tự để kiểm chứng sortBlocksReadingOrder trong file Word xuất ra
      makeTextBlock({
        id: 'tb_row2_right',
        zone: 'notes',
        kind: 'latex',
        content: '\\int_{0}^{1} x^{2} dx = \\frac{1}{3}',
        x: 300,
        y: 220,
        createdAt: 3,
      }),
      makeTextBlock({
        id: 'tb_row1_right',
        zone: 'notes',
        kind: 'text',
        content: 'Bước 1B: Thay cận tích phân',
        x: 420,
        y: 112, // Trong ngưỡng 24px so với y=100 -> cùng hàng 1, nằm bên phải
        createdAt: 2,
      }),
      makeTextBlock({
        id: 'tb_row1_left',
        zone: 'notes',
        kind: 'text',
        content: 'Bước 1A: Tìm nguyên hàm F(x)',
        x: 80,
        y: 100,
        createdAt: 1,
      }),
      makeTextBlock({
        id: 'tb_slide_note',
        zone: 'slide',
        kind: 'text',
        content: 'Ghi chú trực tiếp trên Đề bài 1',
        x: 60,
        y: 60,
        createdAt: 4,
      }),
    ],
    snipBlocks: [],
  };

  // Bài 2: Chỉ có Đề bài (Slide), CHƯA có bài giải
  const page2: SlidePage = {
    id: 'pg_ex2',
    index: 1,
    title: 'Phương trình vi phân cấp 2',
    layout: 'split',
    slideImageDataUrl: TINY_PNG_DATA_URL,
    slideWidth: 1000,
    slideHeight: 560,
    notesLogicalWidth: 1000,
    notesLogicalHeight: 1100,
    strokes: [],
    textBlocks: [],
    snipBlocks: [],
  };

  // Bài 3: Giấy chấm bi tự do — KHÔNG có slide đề bài, CHỈ có bài giải
  const page3: SlidePage = {
    ...createBlankDotPage(2, 'Ghi chú nháp định lý Rolle'),
    id: 'pg_ex3',
    textBlocks: [
      makeTextBlock({
        id: 'tb_ex3_sol',
        zone: 'notes',
        kind: 'text',
        content: 'Hàm f liên tục trên [a, b] và khả vi trên (a, b)',
        x: 100,
        y: 120,
      }),
    ],
  };

  return {
    id: 'nb_mixed_export',
    title: 'Sổ Bài Tập Giải Tích — Kiểm Thử Đề & Bài Giải',
    starred: false,
    pageCount: 3,
    coverThumbnailDataUrl: null,
    paperTheme: 'warm-cream',
    createdAt: now,
    updatedAt: now,
    sourceType: 'pdf',
    pages: [page1, page2, page3],
  };
}

describe('problemSolutionExport — Xuất tài liệu kèm Đề bài & Bài giải theo từng bài', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. MODULE THUẦN: src/utils/exportStructure.ts
  // =========================================================================
  describe('1. Module thuần src/utils/exportStructure.ts', () => {
    it('DEFAULT_EXPORT_LAYOUT_MODE là problem-solution và READING_ORDER_ROW_TOLERANCE_PX là 24', () => {
      expect(DEFAULT_EXPORT_LAYOUT_MODE).toBe('problem-solution');
      expect(READING_ORDER_ROW_TOLERANCE_PX).toBe(24);
    });

    it('sortBlocksReadingOrder sắp xếp từ trên xuống dưới, trái sang phải trong ngưỡng <= 24px, hỗ trợ tọa độ âm và không đột biến mảng gốc', () => {
      const b1 = makeTextBlock({ id: 'neg_row_right', content: 'A2', x: -50, y: -140, createdAt: 10 });
      const b2 = makeTextBlock({ id: 'neg_row_left', content: 'A1', x: -320, y: -150, createdAt: 20 });
      const b3 = makeTextBlock({ id: 'mid_row_right', content: 'B2', x: 400, y: 124, createdAt: 30 });
      const b4 = makeTextBlock({ id: 'mid_row_left', content: 'B1', x: 50, y: 100, createdAt: 40 });
      const b5 = makeTextBlock({ id: 'next_row', content: 'C1', x: 10, y: 130, createdAt: 50 }); // |130 - 100| = 30 > 24 -> hàng mới

      const input = [b5, b3, b1, b4, b2];
      const snapshotIds = input.map((b) => b.id);

      const sorted = sortBlocksReadingOrder(input);

      // Không đột biến mảng gốc
      expect(input.map((b) => b.id)).toEqual(snapshotIds);
      // Thứ tự đọc: (-320,-150) -> (-50,-140) -> (50,100) -> (400,124) -> (10,130)
      expect(sorted.map((b) => b.id)).toEqual([
        'neg_row_left',
        'neg_row_right',
        'mid_row_left',
        'mid_row_right',
        'next_row',
      ]);
    });

    it('sortBlocksReadingOrder xử lý an toàn mảng rỗng và đầu vào bất hợp lệ', () => {
      expect(sortBlocksReadingOrder([])).toEqual([]);
      expect(sortBlocksReadingOrder(null as unknown as NoteTextBlock[])).toEqual([]);
      expect(sortBlocksReadingOrder(undefined as unknown as NoteTextBlock[])).toEqual([]);
    });

    it('buildExerciseExportPlan phân loại chính xác hasProblemSlide / hasSolution, tách textBlocks theo zone và chuẩn hóa tiêu đề NFC', () => {
      const nb = createMixedExerciseNotebook();
      // Thêm trang 4: slideImageDataUrl = null nhưng có highlight trên vùng slide
      const page4: SlidePage = {
        ...createBlankDotPage(3, '   '),
        id: 'pg_ex4',
        strokes: [
          {
            id: 'st_slide_hl',
            tool: 'highlighter',
            zone: 'slide',
            color: '#FDE047',
            size: 16,
            opacity: 0.4,
            points: [
              { x: 10, y: 10 },
              { x: 90, y: 10 },
            ],
          },
        ],
      };
      // Thêm trang 5: trang trắng hoàn toàn với title rỗng
      const page5: SlidePage = {
        ...createBlankDotPage(4),
        id: 'pg_ex5',
        title: '',
      };

      const fullNb: Notebook = {
        ...nb,
        pageCount: 5,
        pages: [...nb.pages, page4, page5],
      };

      const plan = buildExerciseExportPlan(fullNb, false);
      expect(plan).toHaveLength(5);

      // Bài 1: Slide + Solution, tiêu đề chuẩn NFC, textBlocks đã tách zone & sắp thứ tự đọc
      expect(plan[0].exerciseNumber).toBe(1);
      expect(plan[0].title).toBe('Tính tích phân xác định'.normalize('NFC'));
      expect(plan[0].hasProblemSlide).toBe(true);
      expect(plan[0].hasSolution).toBe(true);
      expect(plan[0].problemTextBlocks.map((b) => b.id)).toEqual(['tb_slide_note']);
      expect(plan[0].solutionTextBlocks.map((b) => b.id)).toEqual([
        'tb_row1_left',
        'tb_row1_right',
        'tb_row2_right',
      ]);

      // Bài 2: Chỉ có Slide
      expect(plan[1].exerciseNumber).toBe(2);
      expect(plan[1].hasProblemSlide).toBe(true);
      expect(plan[1].hasSolution).toBe(false);

      // Bài 3: Giấy chấm bi tự do (chỉ có Solution)
      expect(plan[2].exerciseNumber).toBe(3);
      expect(plan[2].hasProblemSlide).toBe(false);
      expect(plan[2].hasSolution).toBe(true);

      // Bài 4: Không có slideImageDataUrl nhưng có stroke trên zone 'slide' -> hasProblemSlide = true, title fallback 'Bài 4'
      expect(plan[3].exerciseNumber).toBe(4);
      expect(plan[3].title).toBe('Bài 4');
      expect(plan[3].hasProblemSlide).toBe(true);
      expect(plan[3].hasSolution).toBe(false);

      // Bài 5: Trang trắng hoàn toàn
      expect(plan[4].exerciseNumber).toBe(5);
      expect(plan[4].title).toBe('Bài 5');
      expect(plan[4].hasProblemSlide).toBe(false);
      expect(plan[4].hasSolution).toBe(false);
    });

    it('buildExerciseExportPlan với onlyWithSolution = true chỉ giữ bài đã giải và bảo toàn exerciseNumber gốc; an toàn với sổ 0 trang', () => {
      const nb = createMixedExerciseNotebook();
      const filtered = buildExerciseExportPlan(nb, true);

      expect(filtered).toHaveLength(2);
      expect(filtered.map((item) => item.exerciseNumber)).toEqual([1, 3]);
      expect(filtered.every((item) => item.hasSolution)).toBe(true);

      const emptyNb: Notebook = { ...nb, pageCount: 0, pages: [] };
      expect(buildExerciseExportPlan(emptyNb, false)).toEqual([]);
      expect(buildExerciseExportPlan(emptyNb, true)).toEqual([]);
    });

    it('computePdfFittedImageBox giữ đúng tỷ lệ khung hình không tràn maxW/maxH và xử lý biên 0/âm/NaN/Infinity an toàn', () => {
      // Ảnh ngang 1600x900 trong khung 190x200 -> bị giới hạn bởi maxW = 190
      const wide = computePdfFittedImageBox(1600, 900, 190, 200);
      expect(wide.width).toBeCloseTo(190, 5);
      expect(wide.height).toBeCloseTo(106.875, 5);
      expect(wide.width / wide.height).toBeCloseTo(1600 / 900, 5);

      // Ảnh dọc 600x1200 trong khung 190x150 -> bị giới hạn bởi maxH = 150
      const tall = computePdfFittedImageBox(600, 1200, 190, 150);
      expect(tall.height).toBeCloseTo(150, 5);
      expect(tall.width).toBeCloseTo(75, 5);
      expect(tall.width / tall.height).toBeCloseTo(0.5, 5);

      // Trường hợp biên / dữ liệu hỏng
      expect(computePdfFittedImageBox(0, 100, 190, 200)).toEqual({ width: 0, height: 0 });
      expect(computePdfFittedImageBox(100, -50, 190, 200)).toEqual({ width: 0, height: 0 });
      expect(computePdfFittedImageBox(NaN, 100, 190, 200)).toEqual({ width: 0, height: 0 });
      expect(computePdfFittedImageBox(100, Infinity, 190, 200)).toEqual({ width: 0, height: 0 });
      expect(computePdfFittedImageBox(100, 100, 0, 200)).toEqual({ width: 0, height: 0 });
      expect(computePdfFittedImageBox(100, 100, 190, -10)).toEqual({ width: 0, height: 0 });
    });

    it('countSolvedExercises đếm chính xác bài đã giải / tổng số bài', () => {
      const nb = createMixedExerciseNotebook();
      expect(countSolvedExercises(nb)).toEqual({ solved: 2, total: 3 });

      const emptyNb: Notebook = { ...nb, pageCount: 0, pages: [] };
      expect(countSolvedExercises(emptyNb)).toEqual({ solved: 0, total: 0 });
    });

    it('stripVietnameseDiacriticsForPdf bỏ dấu Tiếng Việt chuẩn (kể cả Đ/đ), chuyển em/en-dash và lọc ký tự ngoài ASCII', () => {
      expect(
        stripVietnameseDiacriticsForPdf('Định lý Cơ bản — Đạo hàm & Tích phân xác định')
      ).toBe('Dinh ly Co ban - Dao ham & Tich phan xac dinh');
      expect(stripVietnameseDiacriticsForPdf('đoạn thẳng – điểm cực trị 📐✨')).toBe(
        'doan thang - diem cuc tri'
      );
      expect(stripVietnameseDiacriticsForPdf('')).toBe('');
      expect(stripVietnameseDiacriticsForPdf(null as unknown as string)).toBe('');
    });
  });

  // =========================================================================
  // 2. XUẤT WORD (.docx) CHẾ ĐỘ 'problem-solution' (exportService.ts)
  // =========================================================================
  describe('2. Xuất Word (.docx) chế độ problem-solution (exportService.ts)', () => {
    it('Happy Path (VI): sinh .docx hợp lệ chứa Mục lục, tách rõ ĐỀ BÀI & BÀI GIẢI, sắp đúng thứ tự đọc, bài chưa giải không chèn ảnh thừa', async () => {
      const nb = createMixedExerciseNotebook();
      const onProgress = vi.fn();

      const blob = await exportNotebookToDocxBlob(nb, onProgress, {
        exportMode: 'problem-solution',
        includeTableOfContents: true,
        onlyWithSolution: false,
        lang: 'vi',
      });

      expect(blob).toBeInstanceOf(Blob);
      expect(blob.size).toBeGreaterThan(1500);
      expect(onProgress).toHaveBeenCalled();
      expect(onProgress).toHaveBeenLastCalledWith(3, 3);

      const bytes = await readBlobAsUint8Array(blob);
      const zip = await JSZip.loadAsync(bytes);
      const docXmlFile = zip.file('word/document.xml');
      expect(docXmlFile).not.toBeNull();

      const xml = await docXmlFile!.async('string');

      // 1) Mục lục bài tập & thống kê
      expect(xml).toContain('MỤC LỤC BÀI TẬP');
      expect(xml).toContain('Tổng số bài: 3');
      expect(xml).toContain('Đã có bài giải: 2/3');
      expect(xml).toContain('[Đã có bài giải]');
      expect(xml).toContain('[Chưa có bài giải]');

      // 2) Tiêu đề tách bạch ĐỀ BÀI và BÀI GIẢI
      expect(xml).toContain('Bài 1: Tính tích phân xác định');
      expect(xml).toContain('Bài 2: Phương trình vi phân cấp 2');
      expect(xml).toContain('Bài 3: Ghi chú nháp định lý Rolle');
      expect(xml).toContain('1. ĐỀ BÀI (SLIDE / FILE ĐỀ)');
      expect(xml).toContain('2. BÀI GIẢI');

      // 3) Khối lời giải Tiếng Việt & công thức LaTeX được sắp xếp đúng thứ tự đọc
      const idx1A = xml.indexOf('Bước 1A: Tìm nguyên hàm F(x)');
      const idx1B = xml.indexOf('Bước 1B: Thay cận tích phân');
      const idxFormula = xml.indexOf('\\int_{0}^{1} x^{2} dx = \\frac{1}{3}');
      expect(idx1A).toBeGreaterThan(-1);
      expect(idx1B).toBeGreaterThan(idx1A);
      expect(idxFormula).toBeGreaterThan(idx1B);

      // Ghi chú trên vùng slide cũng được xuất ở mục Đề bài
      expect(xml).toContain('Ghi chú trực tiếp trên Đề bài 1');

      // 4) Bài 2 chưa giải hiện thông báo & Bài 3 tự do hiện chú thích không kèm slide
      expect(xml).toContain('(Chưa có bài giải cho bài này)');
      expect(xml).toContain('(Trang giấy chấm bi tự do — không kèm slide đề bài)');

      // 5) Số lượng ảnh nhúng <w:drawing> chính xác:
      // Bài 1: 2 ảnh (Slide + Notes), Bài 2: 1 ảnh (Slide only, KHÔNG ảnh trống cho Notes), Bài 3: 1 ảnh (Notes only) => 4 ảnh
      const drawingCount = (xml.match(/<w:drawing>/g) || []).length;
      expect(drawingCount).toBe(4);
    });

    it('Hỗ trợ song ngữ lang: en và tắt mục lục (includeTableOfContents: false)', async () => {
      const nb = createMixedExerciseNotebook();
      const blob = await exportNotebookToDocxBlob(nb, undefined, {
        exportMode: 'problem-solution',
        includeTableOfContents: false,
        lang: 'en',
      });

      const zip = await JSZip.loadAsync(await readBlobAsUint8Array(blob));
      const xml = await zip.file('word/document.xml')!.async('string');

      expect(xml).not.toContain('TABLE OF CONTENTS');
      expect(xml).toContain('Exercise 1: Tính tích phân xác định');
      expect(xml).toContain('1. PROBLEM (SLIDE / SHEET)');
      expect(xml).toContain('2. SOLUTION');
      expect(xml).toContain('Editable Notes &amp; Formulas:');
      expect(xml).toContain('• Formula:');
      expect(xml).toContain('(No solution recorded for this exercise yet)');
      expect(xml).toContain('(Freeform dot-grid sheet — no attached problem slide)');
    });

    it('onlyWithSolution: true chỉ xuất các bài đã có bài giải (giữ nguyên số bài 1 và 3)', async () => {
      const nb = createMixedExerciseNotebook();
      const blob = await exportNotebookToDocxBlob(nb, undefined, {
        exportMode: 'problem-solution',
        includeTableOfContents: true,
        onlyWithSolution: true,
        lang: 'vi',
      });

      const zip = await JSZip.loadAsync(await readBlobAsUint8Array(blob));
      const xml = await zip.file('word/document.xml')!.async('string');

      expect(xml).toContain('Bài 1: Tính tích phân xác định');
      expect(xml).toContain('Bài 3: Ghi chú nháp định lý Rolle');
      expect(xml).not.toContain('Bài 2: Phương trình vi phân cấp 2');
      // Bài 1 (2 ảnh) + Bài 3 (1 ảnh) = 3 ảnh
      expect((xml.match(/<w:drawing>/g) || []).length).toBe(3);
    });

    it('Edge/Failure Case: onlyWithSolution: true khi KHÔNG có bài nào đã giải -> không crash, vẫn sinh .docx hợp lệ', async () => {
      const nb = createMixedExerciseNotebook();
      const unsolvedOnlyNb: Notebook = {
        ...nb,
        pageCount: 1,
        pages: [nb.pages[1]], // Chỉ có Bài 2 chưa giải
      };

      const blobVi = await exportNotebookToDocxBlob(unsolvedOnlyNb, undefined, {
        exportMode: 'problem-solution',
        onlyWithSolution: true,
        lang: 'vi',
      });
      const zipVi = await JSZip.loadAsync(await readBlobAsUint8Array(blobVi));
      const xmlVi = await zipVi.file('word/document.xml')!.async('string');

      expect(xmlVi).toContain('Không có bài nào có lời giải phù hợp bộ lọc.');
      expect((xmlVi.match(/<w:drawing>/g) || []).length).toBe(0);

      const blobEn = await exportNotebookToDocxBlob(unsolvedOnlyNb, undefined, {
        exportMode: 'problem-solution',
        onlyWithSolution: true,
        lang: 'en',
      });
      const zipEn = await JSZip.loadAsync(await readBlobAsUint8Array(blobEn));
      const xmlEn = await zipEn.file('word/document.xml')!.async('string');
      expect(xmlEn).toContain('No solved exercises match the filter.');
    });

    it('Tương thích ngược: exportMode combined-page giữ nguyên bố cục ghép trang cũ (3 <w:drawing> cho 3 trang)', async () => {
      const nb = createMixedExerciseNotebook();
      const blob = await exportNotebookToDocxBlob(nb, undefined, {
        exportMode: 'combined-page',
      });

      const zip = await JSZip.loadAsync(await readBlobAsUint8Array(blob));
      const xml = await zip.file('word/document.xml')!.async('string');

      expect(xml).toContain('Trang 1: Tính tích phân xác định');
      expect(xml).not.toContain('1. ĐỀ BÀI (SLIDE / FILE ĐỀ)');
      expect((xml.match(/<w:drawing>/g) || []).length).toBe(nb.pages.length);
    });
  });

  // =========================================================================
  // 3. XUẤT PDF (.pdf) CHẾ ĐỘ 'problem-solution' (exportService.ts)
  // =========================================================================
  describe('3. Xuất PDF (.pdf) chế độ problem-solution (exportService.ts)', () => {
    it('Happy Path: tạo PDF hợp lệ (%PDF-), gọi onProgress đầy đủ cho sổ hỗn hợp (đề+giải, chỉ đề, chỉ giải)', async () => {
      const nb = createMixedExerciseNotebook();
      const onProgress = vi.fn();

      const pdfBlob = await exportNotebookToPdfBlob(nb, onProgress, {
        exportMode: 'problem-solution',
        lang: 'vi',
      });

      expect(pdfBlob).toBeInstanceOf(Blob);
      const bytes = await readBlobAsUint8Array(pdfBlob);
      expect(bytes.length).toBeGreaterThan(500);
      expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
      expect(onProgress).toHaveBeenCalled();
      expect(onProgress).toHaveBeenLastCalledWith(3, 3);
    });

    it('Tự động tách 2 trang liền kề khi nội dung Đề bài + Bài giải lớn vượt chiều cao khả dụng A4', async () => {
      const nb = createMixedExerciseNotebook();
      // Tạo bài giải có nội dung trải dài theo chiều dọc (từ y=40 đến y=1600) để naturalProbH + naturalSolH > availH (262mm)
      const tallPage: SlidePage = {
        ...nb.pages[0],
        strokes: [
          ...nb.pages[0].strokes,
          {
            id: 'st_notes_tall_bottom',
            tool: 'pen',
            zone: 'notes',
            color: '#2C241B',
            size: 3,
            opacity: 1,
            points: [
              { x: 60, y: 1580 },
              { x: 320, y: 1600 },
            ],
          },
        ],
      };
      const singleLargeExerciseNb: Notebook = {
        ...nb,
        pageCount: 1,
        pages: [tallPage],
      };

      const pdfBlob = await exportNotebookToPdfBlob(singleLargeExerciseNb, undefined, {
        exportMode: 'problem-solution',
        lang: 'vi',
      });

      const bytes = await readBlobAsUint8Array(pdfBlob);
      const pdfText = new TextDecoder('latin1').decode(bytes);
      expect(pdfText.slice(0, 5)).toBe('%PDF-');
      // Kiểm chứng trực tiếp trong PDF page tree: 1 bài lớn phải tách thành đúng 2 trang (/Count 2)
      expect(pdfText).toMatch(/\/Type\s*\/Pages[\s\S]*?\/Count\s+2\b/);
    });

    it('Đặt chung 1 trang A4 duy nhất khi cả Đề bài và Bài giải đều nhỏ gọn vừa khung', async () => {
      const nb = createMixedExerciseNotebook();
      const compactPage: SlidePage = {
        ...nb.pages[0],
        slideWidth: 1000,
        slideHeight: 450, // naturalProbH ~ 85.5mm
        notesLogicalWidth: 1000,
        notesLogicalHeight: 500, // naturalSolH ~ 95mm -> tổng ~ 198.5mm <= 262mm
      };
      const compactNb: Notebook = {
        ...nb,
        pageCount: 1,
        pages: [compactPage],
      };

      const pdfBlob = await exportNotebookToPdfBlob(compactNb, undefined, {
        exportMode: 'problem-solution',
        lang: 'en',
      });

      const bytes = await readBlobAsUint8Array(pdfBlob);
      const pdfText = new TextDecoder('latin1').decode(bytes);
      expect(pdfText.slice(0, 5)).toBe('%PDF-');
      // Kiểm chứng trực tiếp trong PDF page tree: bài nhỏ gọn nằm trọn trên đúng 1 trang (/Count 1)
      expect(pdfText).toMatch(/\/Type\s*\/Pages[\s\S]*?\/Count\s+1\b/);
    });

    it('Edge/Failure Case: PDF với onlyWithSolution: true (cả khi có bài giải lẫn khi 0 bài đã giải) và trang trắng hoàn toàn', async () => {
      const nb = createMixedExerciseNotebook();

      // Có 2 bài đã giải
      const filteredBlob = await exportNotebookToPdfBlob(nb, undefined, {
        exportMode: 'problem-solution',
        onlyWithSolution: true,
        lang: 'vi',
      });
      const filteredBytes = await readBlobAsUint8Array(filteredBlob);
      expect(new TextDecoder().decode(filteredBytes.slice(0, 5))).toBe('%PDF-');

      // 0 bài đã giải
      const unsolvedNb: Notebook = {
        ...nb,
        pageCount: 1,
        pages: [nb.pages[1]],
      };
      const emptyFilteredBlob = await exportNotebookToPdfBlob(unsolvedNb, undefined, {
        exportMode: 'problem-solution',
        onlyWithSolution: true,
        lang: 'en',
      });
      const emptyBytes = await readBlobAsUint8Array(emptyFilteredBlob);
      expect(new TextDecoder().decode(emptyBytes.slice(0, 5))).toBe('%PDF-');

      // Trang trắng hoàn toàn
      const blankNb: Notebook = {
        ...nb,
        pageCount: 1,
        pages: [createBlankDotPage(0, 'Trang trống')],
      };
      const blankBlob = await exportNotebookToPdfBlob(blankNb, undefined, {
        exportMode: 'problem-solution',
        lang: 'vi',
      });
      const blankBytes = await readBlobAsUint8Array(blankBlob);
      expect(new TextDecoder().decode(blankBytes.slice(0, 5))).toBe('%PDF-');
    });
  });

  // =========================================================================
  // 4. GIAO DIỆN ShareExportModal.tsx
  // =========================================================================
  describe('4. Giao diện ShareExportModal.tsx', () => {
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

    it('Mặc định chọn problem-solution, hiện đủ 2 checkbox kèm bộ đếm x/y, và chuyển đổi mượt sang combined-page', async () => {
      const nb = createMixedExerciseNotebook();

      await act(async () => {
        root = createRoot(container);
        root.render(
          <ShareExportModal
            lang="vi"
            notebook={nb}
            currentPage={nb.pages[0]}
            isMacNative={false}
            onClose={vi.fn()}
          />
        );
      });

      const problemSolBtn = container.querySelector(
        '[data-testid="export-mode-problem-solution"]'
      ) as HTMLButtonElement | null;
      const combinedBtn = container.querySelector(
        '[data-testid="export-mode-combined-page"]'
      ) as HTMLButtonElement | null;
      const tocCheckbox = container.querySelector(
        '[data-testid="export-opt-toc"]'
      ) as HTMLInputElement | null;
      const onlySolvedCheckbox = container.querySelector(
        '[data-testid="export-opt-only-solved"]'
      ) as HTMLInputElement | null;

      expect(problemSolBtn).not.toBeNull();
      expect(combinedBtn).not.toBeNull();
      expect(problemSolBtn!.getAttribute('aria-pressed')).toBe('true');
      expect(combinedBtn!.getAttribute('aria-pressed')).toBe('false');
      expect(problemSolBtn!.textContent).toContain('Đề bài kèm Bài giải theo từng bài');
      expect(combinedBtn!.textContent).toContain('Ghép nguyên trang như màn hình');

      // 2 checkbox hiển thị với trạng thái mặc định chuẩn & badge bộ đếm 2/3 bài
      expect(tocCheckbox).not.toBeNull();
      expect(tocCheckbox!.checked).toBe(true);
      expect(onlySolvedCheckbox).not.toBeNull();
      expect(onlySolvedCheckbox!.checked).toBe(false);
      expect(container.textContent).toContain('2/3 bài');

      // Chuyển sang chế độ Ghép nguyên trang -> ẩn 2 checkbox
      await act(async () => {
        combinedBtn!.click();
      });

      expect(combinedBtn!.getAttribute('aria-pressed')).toBe('true');
      expect(problemSolBtn!.getAttribute('aria-pressed')).toBe('false');
      expect(container.querySelector('[data-testid="export-opt-toc"]')).toBeNull();
      expect(container.querySelector('[data-testid="export-opt-only-solved"]')).toBeNull();

      // Chuyển ngược về Đề bài kèm Bài giải -> hiện lại 2 checkbox
      await act(async () => {
        problemSolBtn!.click();
      });

      expect(problemSolBtn!.getAttribute('aria-pressed')).toBe('true');
      expect(container.querySelector('[data-testid="export-opt-toc"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="export-opt-only-solved"]')).not.toBeNull();
    });

    it('Hiển thị đúng nhãn Tiếng Anh (lang: en) và truyền đúng ExportOptions khi người dùng bấm xuất Word (.docx)', async () => {
      const nb = createMixedExerciseNotebook();
      const fakeBlob = new Blob(['PK'], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      const docxSpy = vi
        .spyOn(exportService, 'exportNotebookToDocxBlob')
        .mockResolvedValue(fakeBlob);
      const shareSpy = vi
        .spyOn(exportService, 'shareOrDownloadFile')
        .mockResolvedValue(undefined);

      await act(async () => {
        root = createRoot(container);
        root.render(
          <ShareExportModal
            lang="en"
            notebook={nb}
            currentPage={nb.pages[0]}
            isMacNative={false}
            onClose={vi.fn()}
          />
        );
      });

      expect(container.textContent).toContain('Problem & Solution Per Exercise');
      expect(container.textContent).toContain('2/3 solved');

      // Bật "Only export exercises with solutions" và tắt "Include TOC"
      const tocCheckbox = container.querySelector(
        '[data-testid="export-opt-toc"]'
      ) as HTMLInputElement;
      const onlySolvedCheckbox = container.querySelector(
        '[data-testid="export-opt-only-solved"]'
      ) as HTMLInputElement;

      await act(async () => {
        tocCheckbox.click();
        onlySolvedCheckbox.click();
      });

      expect(tocCheckbox.checked).toBe(false);
      expect(onlySolvedCheckbox.checked).toBe(true);

      // Tìm nút tải về (.docx) và bấm
      const buttons = Array.from(container.querySelectorAll('button'));
      const downloadDocxBtn = buttons.find((b) =>
        (b.textContent || '').includes('(.docx)')
      );
      expect(downloadDocxBtn).toBeDefined();

      await act(async () => {
        downloadDocxBtn!.click();
      });

      expect(docxSpy).toHaveBeenCalledTimes(1);
      const passedOptions = docxSpy.mock.calls[0][2];
      expect(passedOptions).toMatchObject({
        exportMode: 'problem-solution',
        includeTableOfContents: false,
        onlyWithSolution: true,
        lang: 'en',
      });
      expect(shareSpy).toHaveBeenCalledTimes(1);
    });
  });
});
