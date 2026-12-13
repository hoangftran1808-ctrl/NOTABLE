import type { Notebook, NoteTextBlock, SlidePage } from '../types/notebook';
import { normalizeVietnameseText } from './id';

export type ExportLayoutMode = 'problem-solution' | 'combined-page';

export const DEFAULT_EXPORT_LAYOUT_MODE: ExportLayoutMode = 'problem-solution';

export const READING_ORDER_ROW_TOLERANCE_PX = 24;

export interface ExerciseExportItem {
  exerciseNumber: number; // 1-based theo thứ tự trang gốc trong sổ (1, 2, 3, ...)
  page: SlidePage;
  title: string; // Tiêu đề sạch chuẩn NFC
  hasProblemSlide: boolean;
  hasSolution: boolean;
  problemTextBlocks: NoteTextBlock[]; // zone === 'slide', đã sắp xếp theo thứ tự đọc
  solutionTextBlocks: NoteTextBlock[]; // zone === 'notes', đã sắp xếp theo thứ tự đọc
}

export interface PdfFittedBox {
  width: number;
  height: number;
}

/**
 * Sắp xếp danh sách khối chữ / công thức theo thứ tự đọc tự nhiên (từ trên xuống dưới,
 * trong cùng hàng trong ngưỡng READING_ORDER_ROW_TOLERANCE_PX từ trái sang phải).
 * Dùng thuật toán phân hàng bắc cầu (Row-Bucketing), không đột biến mảng đầu vào,
 * hỗ trợ đầy đủ cả tọa độ âm trên giấy chấm bi vô hạn.
 */
export function sortBlocksReadingOrder(blocks: NoteTextBlock[]): NoteTextBlock[] {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return [];
  }

  const sortedByY = [...blocks].sort((a, b) => {
    const dy = (a.y || 0) - (b.y || 0);
    if (dy !== 0) return dy;
    const dx = (a.x || 0) - (b.x || 0);
    if (dx !== 0) return dx;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });

  const rows: NoteTextBlock[][] = [];
  let currentRow: NoteTextBlock[] = [sortedByY[0]];
  let rowAnchorY = sortedByY[0].y || 0;

  for (let i = 1; i < sortedByY.length; i++) {
    const block = sortedByY[i];
    const blockY = block.y || 0;
    if (Math.abs(blockY - rowAnchorY) <= READING_ORDER_ROW_TOLERANCE_PX) {
      currentRow.push(block);
    } else {
      rows.push(currentRow);
      currentRow = [block];
      rowAnchorY = blockY;
    }
  }
  rows.push(currentRow);

  const result: NoteTextBlock[] = [];
  for (const row of rows) {
    row.sort((a, b) => {
      const dx = (a.x || 0) - (b.x || 0);
      if (dx !== 0) return dx;
      const dy = (a.y || 0) - (b.y || 0);
      if (dy !== 0) return dy;
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
    for (const block of row) {
      result.push(block);
    }
  }

  return result;
}

/**
 * Phân rã sổ ghi chú thành kế hoạch xuất từng bài gồm rõ phần Đề bài (slide)
 * và phần Bài giải (notes). Khi `onlyWithSolution = true`, vẫn giữ nguyên
 * `exerciseNumber` gốc (1-based) để học sinh đối chiếu khớp số bài trên slide.
 */
export function buildExerciseExportPlan(
  notebook: Notebook,
  onlyWithSolution = false
): ExerciseExportItem[] {
  if (!notebook || !Array.isArray(notebook.pages) || notebook.pages.length === 0) {
    return [];
  }

  const items: ExerciseExportItem[] = notebook.pages.map((page, idx) => {
    const exerciseNumber = idx + 1;
    const strokes = Array.isArray(page.strokes) ? page.strokes : [];
    const textBlocks = Array.isArray(page.textBlocks) ? page.textBlocks : [];
    const snipBlocks = Array.isArray(page.snipBlocks) ? page.snipBlocks : [];

    const slideStrokes = strokes.filter((s) => s.zone === 'slide');
    const slideBlocks = textBlocks.filter((b) => b.zone === 'slide');
    const slideSnips = snipBlocks.filter((s) => s.zone === 'slide');

    const notesStrokes = strokes.filter((s) => s.zone === 'notes');
    const notesBlocks = textBlocks.filter((b) => b.zone === 'notes');
    const notesSnips = snipBlocks.filter((s) => s.zone === 'notes');

    const hasProblemSlide =
      Boolean(page.slideImageDataUrl) ||
      slideStrokes.length > 0 ||
      slideBlocks.length > 0 ||
      slideSnips.length > 0;

    const hasSolution =
      notesStrokes.length > 0 ||
      notesBlocks.length > 0 ||
      notesSnips.length > 0;

    const cleanedTitle = normalizeVietnameseText((page.title || '').trim());
    const title = cleanedTitle.length > 0 ? cleanedTitle : `Bài ${exerciseNumber}`;

    return {
      exerciseNumber,
      page,
      title,
      hasProblemSlide,
      hasSolution,
      problemTextBlocks: sortBlocksReadingOrder(slideBlocks),
      solutionTextBlocks: sortBlocksReadingOrder(notesBlocks),
    };
  });

  if (onlyWithSolution) {
    return items.filter((item) => item.hasSolution);
  }

  return items;
}

/**
 * Tính kích thước khung ảnh vừa vặn trong hộp giới hạn (maxW x maxH) cho PDF
 * mà vẫn giữ nguyên tỷ lệ khung hình thực tế.
 */
export function computePdfFittedImageBox(
  imgW: number,
  imgH: number,
  maxW: number,
  maxH: number
): PdfFittedBox {
  if (
    !Number.isFinite(imgW) ||
    !Number.isFinite(imgH) ||
    !Number.isFinite(maxW) ||
    !Number.isFinite(maxH) ||
    imgW <= 0 ||
    imgH <= 0 ||
    maxW <= 0 ||
    maxH <= 0
  ) {
    return { width: 0, height: 0 };
  }

  const scale = Math.min(maxW / imgW, maxH / imgH);
  return {
    width: imgW * scale,
    height: imgH * scale,
  };
}

/**
 * Đếm số bài đã có bài giải trên tổng số bài trong sổ ghi chú.
 */
export function countSolvedExercises(notebook: Notebook): {
  solved: number;
  total: number;
} {
  const plan = buildExerciseExportPlan(notebook, false);
  return {
    solved: plan.filter((item) => item.hasSolution).length,
    total: plan.length,
  };
}

/**
 * Chuẩn hóa chuỗi tiếng Việt về ASCII in được cho dải Header Bar vẽ bằng
 * font mặc định `helvetica` của jsPDF (tránh vỡ dấu tiếng Việt WinAnsi).
 */
export function stripVietnameseDiacriticsForPdf(input: string): string {
  if (!input || typeof input !== 'string') {
    return '';
  }

  const normalized = normalizeVietnameseText(input);
  return normalized
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
