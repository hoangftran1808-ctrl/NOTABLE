import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';
import { jsPDF } from 'jspdf';
import type {
  CreamPaperTheme,
  LanguageCode,
  Notebook,
  NoteTextBlock,
  SlidePage,
} from '../types/notebook';
import {
  buildExerciseExportPlan,
  computePdfFittedImageBox,
  stripVietnameseDiacriticsForPdf,
  type ExerciseExportItem,
  type ExportLayoutMode,
} from '../utils/exportStructure';
import { normalizeVietnameseText, sanitizeFileName } from '../utils/id';
import { latexToReadableUnicode } from '../utils/mathLatexParser';
import { runWithConcurrency } from '../utils/perfUtils';
import { checkNativeHealth, isNativeMacApp, nativeShareFile } from './nativeBridge';
import {
  composeFullPageCanvas,
  renderSurfaceToCanvas,
  type PaperRenderOptions,
} from './pageCompositor';
import {
  getExportScaleForQuality,
  type ExportQualityPreset,
} from '../utils/userSettings';

export type ExportProgressCallback = (completed: number, total: number) => void;

export interface ExportOptions extends PaperRenderOptions {
  exportQuality?: ExportQualityPreset;
  exportMode?: ExportLayoutMode;
  includeTableOfContents?: boolean;
  onlyWithSolution?: boolean;
  lang?: LanguageCode;
}

function resolveExportLayoutMode(options?: ExportOptions): ExportLayoutMode {
  if (
    options?.exportMode === 'problem-solution' ||
    options?.exportMode === 'combined-page'
  ) {
    return options.exportMode;
  }
  if (
    options?.includeTableOfContents !== undefined ||
    options?.onlyWithSolution !== undefined ||
    options?.lang !== undefined
  ) {
    return 'problem-solution';
  }
  return 'combined-page';
}

function buildEditableTextParagraphs(
  blocks: NoteTextBlock[],
  lang: LanguageCode
): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  const formulaPrefix = lang === 'en' ? '• Formula:  ' : '• Công thức:  ';

  for (const blk of blocks) {
    if (blk.kind === 'latex') {
      const unicodeMath = latexToReadableUnicode(blk.content);
      paragraphs.push(
        new Paragraph({
          spacing: { after: 100 },
          indent: { left: 240 },
          children: [
            new TextRun({
              text: `${formulaPrefix}${unicodeMath}`,
              bold: true,
              size: 23,
              color: '1E1B4B',
              font: 'Cambria Math',
            }),
            new TextRun({
              text: `   [LaTeX: ${blk.content}]`,
              size: 19,
              color: '64748B',
              font: 'Consolas',
            }),
          ],
        })
      );
    } else {
      paragraphs.push(
        new Paragraph({
          spacing: { after: 90 },
          indent: { left: 240 },
          children: [
            new TextRun({
              text: `• ${normalizeVietnameseText(blk.content)}`,
              size: 22,
              color: '2C241B',
            }),
          ],
        })
      );
    }
  }

  return paragraphs;
}

const EXPORT_PAGE_CONCURRENCY = 3;

const FALLBACK_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

function safeCanvasToDataUrl(
  canvas: HTMLCanvasElement,
  mimeType = 'image/png',
  quality?: number
): string {
  try {
    const raw = canvas.toDataURL(mimeType, quality);
    if (typeof raw === 'string' && raw.startsWith('data:image/')) {
      return raw;
    }
  } catch {
    // Fallback for headless test DOM (e.g. jsdom without node-canvas)
  }
  return `data:image/png;base64,${FALLBACK_1X1_PNG_BASE64}`;
}

function dataUrlToUint8Array(dataUrl: string | null | undefined): Uint8Array {
  if (!dataUrl || typeof dataUrl !== 'string') {
    return new Uint8Array(0);
  }
  const commaIdx = dataUrl.indexOf(',');
  const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  if (!b64 || typeof atob !== 'function') {
    return new Uint8Array(0);
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error || new Error('Failed to read Blob'));
    reader.readAsArrayBuffer(blob);
  });
}

async function canvasToBytesFast(
  canvas: HTMLCanvasElement,
  mimeType: 'image/png' | 'image/jpeg' = 'image/png',
  quality?: number
): Promise<Uint8Array> {
  const hasRealCanvas2d = (() => {
    try {
      return typeof canvas.getContext === 'function' && Boolean(canvas.getContext('2d'));
    } catch {
      return false;
    }
  })();

  if (typeof canvas.toBlob === 'function' && hasRealCanvas2d) {
    try {
      const blob = await new Promise<Blob | null>((resolve) => {
        let settled = false;
        const finish = (result: Blob | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(result);
        };
        const timer = setTimeout(() => finish(null), 2500);
        try {
          canvas.toBlob((b) => finish(b), mimeType, quality);
        } catch {
          finish(null);
        }
      });
      if (blob && blob.size > 0) {
        const bytes = await readBlobBytes(blob);
        if (bytes.length > 0) {
          return bytes;
        }
      }
    } catch {
      // Rơi xuống fallback an toàn cho jsdom
    }
  }
  const dataUrl = safeCanvasToDataUrl(canvas, mimeType, quality);
  return dataUrlToUint8Array(dataUrl);
}

async function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: 'image/png' | 'image/jpeg' = 'image/png',
  quality?: number
): Promise<Blob> {
  const bytes = await canvasToBytesFast(canvas, mimeType, quality);
  return new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
}

interface RenderedZonePng {
  width: number;
  height: number;
  pngBytes: Uint8Array;
}

interface RenderedExerciseDocxAssets {
  problem: RenderedZonePng | null;
  solution: RenderedZonePng | null;
}

async function renderZoneToPngBytes(
  page: SlidePage,
  zone: 'slide' | 'notes',
  paperTheme: CreamPaperTheme,
  scale: number,
  options?: ExportOptions
): Promise<RenderedZonePng> {
  const canvas = await renderSurfaceToCanvas(page, zone, paperTheme, scale, options);
  try {
    const width = canvas.width;
    const height = canvas.height;
    const pngBytes = await canvasToBytesFast(canvas, 'image/png');
    return { width, height, pngBytes };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function exportNotebookToProblemSolutionDocxBlob(
  notebook: Notebook,
  onProgress?: ExportProgressCallback,
  options?: ExportOptions
): Promise<Blob> {
  const fullPlan = buildExerciseExportPlan(notebook, false);
  const items: ExerciseExportItem[] = options?.onlyWithSolution
    ? fullPlan.filter((item) => item.hasSolution)
    : fullPlan;
  const solvedCount = fullPlan.filter((item) => item.hasSolution).length;
  const lang: LanguageCode = options?.lang ?? 'vi';
  const includeToc = options?.includeTableOfContents ?? true;

  const children: Paragraph[] = [];
  const titleText = normalizeVietnameseText(
    notebook.title || (lang === 'en' ? 'KemNote Pixel Notebook' : 'Sổ ghi chú KemNote Pixel')
  );
  const exportedDateStr = new Date().toLocaleString(lang === 'en' ? 'en-US' : 'vi-VN');

  const statsSummary =
    lang === 'en'
      ? `Exported from KemNote Pixel • Total exercises: ${fullPlan.length} • Solved: ${solvedCount}/${fullPlan.length} • Exported: ${exportedDateStr}`
      : `Xuất từ KemNote Pixel • Tổng số bài: ${fullPlan.length} • Đã có bài giải: ${solvedCount}/${fullPlan.length} • Thời gian: ${exportedDateStr}`;

  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.LEFT,
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: titleText,
          bold: true,
          size: 40,
          color: '2C241B',
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 280 },
      border: {
        bottom: {
          color: 'EA580C',
          space: 6,
          style: BorderStyle.SINGLE,
          size: 12,
        },
      },
      children: [
        new TextRun({
          text: statsSummary,
          italics: true,
          size: 20,
          color: '57534E',
        }),
      ],
    })
  );

  if (includeToc && items.length > 0) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 120, after: 120 },
        children: [
          new TextRun({
            text: lang === 'en' ? 'TABLE OF CONTENTS' : 'MỤC LỤC BÀI TẬP',
            bold: true,
            size: 24,
            color: '2C241B',
          }),
        ],
      })
    );

    for (const item of items) {
      const itemLabel =
        lang === 'en'
          ? `• Exercise ${item.exerciseNumber}: ${item.title}  `
          : `• Bài ${item.exerciseNumber}: ${item.title}  `;
      const statusText = item.hasSolution
        ? lang === 'en'
          ? '[Solved]'
          : '[Đã có bài giải]'
        : lang === 'en'
          ? '[Not solved yet]'
          : '[Chưa có bài giải]';

      children.push(
        new Paragraph({
          spacing: { after: 70 },
          indent: { left: 220 },
          children: [
            new TextRun({
              text: itemLabel,
              size: 21,
              color: '2C241B',
            }),
            new TextRun({
              text: statusText,
              bold: item.hasSolution,
              italics: !item.hasSolution,
              size: 20,
              color: item.hasSolution ? '15803D' : '78716C',
            }),
          ],
        })
      );
    }
  }

  if (items.length === 0) {
    children.push(
      new Paragraph({
        spacing: { before: 200, after: 200 },
        children: [
          new TextRun({
            text:
              lang === 'en'
                ? 'No solved exercises match the filter.'
                : 'Không có bài nào có lời giải phù hợp bộ lọc.',
            italics: true,
            size: 22,
            color: '78716C',
          }),
        ],
      })
    );

    const emptyDoc = new Document({
      creator: 'KemNote Pixel Studio',
      title: titleText,
      description: 'Sổ ghi chú & bài giải slide xuất từ KemNote Pixel',
      sections: [{ properties: {}, children }],
    });
    return await Packer.toBlob(emptyDoc);
  }

  // Bước 1 (song song): Kết xuất riêng Slide Đề bài và Giấy Bài giải bằng runWithConcurrency
  const docxScale = options?.exportQuality
    ? getExportScaleForQuality(options.exportQuality)
    : 1.35;
  const paperTheme = notebook.paperTheme || 'warm-cream';

  const renderedItems = await runWithConcurrency<
    ExerciseExportItem,
    RenderedExerciseDocxAssets
  >(
    items,
    EXPORT_PAGE_CONCURRENCY,
    async (item) => {
      const [problem, solution] = await Promise.all([
        item.hasProblemSlide
          ? renderZoneToPngBytes(item.page, 'slide', paperTheme, docxScale, options)
          : Promise.resolve(null),
        item.hasSolution
          ? renderZoneToPngBytes(item.page, 'notes', paperTheme, docxScale, options)
          : Promise.resolve(null),
      ]);
      return { problem, solution };
    },
    onProgress
  );

  // Bước 2 (tuần tự theo từng bài): Lắp ráp OpenXML có cấu trúc Đề bài + Bài giải
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const assets = renderedItems[idx];

    const exerciseHeading =
      lang === 'en'
        ? `Exercise ${item.exerciseNumber}: ${item.title}`
        : `Bài ${item.exerciseNumber}: ${item.title}`;

    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        pageBreakBefore: idx > 0,
        spacing: { before: 160, after: 140 },
        children: [
          new TextRun({
            text: exerciseHeading,
            bold: true,
            size: 28,
            color: '2C241B',
          }),
        ],
      })
    );

    // Mục 1: ĐỀ BÀI (SLIDE / FILE ĐỀ)
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 100, after: 100 },
        children: [
          new TextRun({
            text:
              lang === 'en'
                ? '1. PROBLEM (SLIDE / SHEET)'
                : '1. ĐỀ BÀI (SLIDE / FILE ĐỀ)',
            bold: true,
            size: 24,
            color: 'EA580C',
          }),
        ],
      })
    );

    if (item.hasProblemSlide) {
      if (
        assets?.problem &&
        assets.problem.pngBytes.length > 0 &&
        assets.problem.width > 0 &&
        assets.problem.height > 0
      ) {
        const maxDocWidth = 600;
        const targetH = Math.max(
          100,
          Math.round(maxDocWidth * (assets.problem.height / assets.problem.width))
        );
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 160 },
            children: [
              new ImageRun({
                type: 'png',
                data: assets.problem.pngBytes,
                transformation: {
                  width: maxDocWidth,
                  height: targetH,
                },
              }),
            ],
          })
        );
      }
      if (item.problemTextBlocks.length > 0) {
        children.push(...buildEditableTextParagraphs(item.problemTextBlocks, lang));
      }
    } else {
      children.push(
        new Paragraph({
          spacing: { after: 140 },
          indent: { left: 180 },
          children: [
            new TextRun({
              text:
                lang === 'en'
                  ? '(Freeform dot-grid sheet — no attached problem slide)'
                  : '(Trang giấy chấm bi tự do — không kèm slide đề bài)',
              italics: true,
              size: 20,
              color: '78716C',
            }),
          ],
        })
      );
    }

    // Mục 2: BÀI GIẢI
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 160, after: 100 },
        children: [
          new TextRun({
            text: lang === 'en' ? '2. SOLUTION' : '2. BÀI GIẢI',
            bold: true,
            size: 24,
            color: '15803D',
          }),
        ],
      })
    );

    if (item.hasSolution) {
      if (
        assets?.solution &&
        assets.solution.pngBytes.length > 0 &&
        assets.solution.width > 0 &&
        assets.solution.height > 0
      ) {
        const maxDocWidth = 600;
        const targetH = Math.max(
          100,
          Math.round(maxDocWidth * (assets.solution.height / assets.solution.width))
        );
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 180 },
            children: [
              new ImageRun({
                type: 'png',
                data: assets.solution.pngBytes,
                transformation: {
                  width: maxDocWidth,
                  height: targetH,
                },
              }),
            ],
          })
        );
      }

      if (item.solutionTextBlocks.length > 0) {
        children.push(
          new Paragraph({
            heading: HeadingLevel.HEADING_3,
            spacing: { before: 100, after: 90 },
            children: [
              new TextRun({
                text:
                  lang === 'en'
                    ? 'Editable Notes & Formulas:'
                    : 'Nội dung Ghi chú & Công thức (Có thể chỉnh sửa):',
                bold: true,
                size: 22,
                color: '15803D',
              }),
            ],
          })
        );
        children.push(...buildEditableTextParagraphs(item.solutionTextBlocks, lang));
      }
    } else {
      children.push(
        new Paragraph({
          spacing: { after: 160 },
          indent: { left: 180 },
          children: [
            new TextRun({
              text:
                lang === 'en'
                  ? '(No solution recorded for this exercise yet)'
                  : '(Chưa có bài giải cho bài này)',
              italics: true,
              size: 20,
              color: '78716C',
            }),
          ],
        })
      );
    }
  }

  const doc = new Document({
    creator: 'KemNote Pixel Studio',
    title: titleText,
    description: 'Sổ ghi chú & bài giải slide xuất từ KemNote Pixel',
    sections: [
      {
        properties: {},
        children,
      },
    ],
  });

  return await Packer.toBlob(doc);
}

/**
 * Xuất toàn bộ Sổ ghi chú ra tệp Microsoft Word (.docx) chuẩn:
 * - Chế độ 'problem-solution': Trang bìa + Mục lục + Từng bài tách rõ Đề bài & Bài giải + Văn bản/LaTeX chỉnh sửa được
 * - Chế độ 'combined-page': Giữ nguyên khung ghép trang toàn cảnh như trên màn hình
 */
export async function exportNotebookToDocxBlob(
  notebook: Notebook,
  onProgress?: ExportProgressCallback,
  options?: ExportOptions
): Promise<Blob> {
  if (resolveExportLayoutMode(options) === 'problem-solution') {
    return await exportNotebookToProblemSolutionDocxBlob(notebook, onProgress, options);
  }

  const children: Paragraph[] = [];
  const titleText = normalizeVietnameseText(notebook.title || 'Sổ ghi chú KemNote Pixel');
  const exportedDateStr = new Date().toLocaleString('vi-VN');

  // Phần mở đầu tài liệu
  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.LEFT,
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: titleText,
          bold: true,
          size: 40,
          color: '2C241B',
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 300 },
      border: {
        bottom: {
          color: 'EA580C',
          space: 6,
          style: BorderStyle.SINGLE,
          size: 12,
        },
      },
      children: [
        new TextRun({
          text: `Xuất từ KemNote Pixel • Số trang: ${notebook.pages.length} • Thời gian: ${exportedDateStr}`,
          italics: true,
          size: 20,
          color: '57534E',
        }),
      ],
    })
  );

  // Bước 1 (song song): Kết xuất hình ảnh toàn trang theo concurrency = 3
  const docxScale = options?.exportQuality
    ? getExportScaleForQuality(options.exportQuality)
    : 1.35;
  const renderedPages = await runWithConcurrency(
    notebook.pages,
    EXPORT_PAGE_CONCURRENCY,
    async (page) => {
      const pageCanvas = await composeFullPageCanvas(
        page,
        notebook.paperTheme || 'warm-cream',
        docxScale,
        options
      );
      try {
        const width = pageCanvas.width;
        const height = pageCanvas.height;
        const pngBytes = await canvasToBytesFast(pageCanvas, 'image/png');
        return { width, height, pngBytes };
      } finally {
        pageCanvas.width = 0;
        pageCanvas.height = 0;
      }
    },
    onProgress
  );

  // Bước 2 (tuần tự theo đúng thứ tự trang): Đóng gói OpenXML
  for (let i = 0; i < notebook.pages.length; i++) {
    const page = notebook.pages[i];
    const rendered = renderedPages[i];
    const pageTitle = normalizeVietnameseText(page.title || `Trang ${i + 1}`);

    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        pageBreakBefore: i > 0,
        spacing: { before: 160, after: 160 },
        children: [
          new TextRun({
            text: `Trang ${i + 1}: ${pageTitle}`,
            bold: true,
            size: 28,
            color: 'EA580C',
          }),
        ],
      })
    );

    if (rendered && rendered.pngBytes.length > 0 && rendered.width > 0 && rendered.height > 0) {
      const maxDocWidth = 610;
      const ratio = rendered.height / rendered.width;
      const targetW = maxDocWidth;
      const targetH = Math.max(120, Math.round(maxDocWidth * ratio));

      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 220 },
          children: [
            new ImageRun({
              type: 'png',
              data: rendered.pngBytes,
              transformation: {
                width: targetW,
                height: targetH,
              },
            }),
          ],
        })
      );
    }

    // Xuất thêm phần văn bản Tiếng Việt & Công thức Toán chỉnh sửa được
    const sortedBlocks = [...(page.textBlocks || [])].sort((a, b) => a.y - b.y || a.x - b.x);
    if (sortedBlocks.length > 0) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 140, after: 100 },
          children: [
            new TextRun({
              text: 'Nội dung Ghi chú & Công thức (Có thể chỉnh sửa):',
              bold: true,
              size: 23,
              color: '15803D',
            }),
          ],
        })
      );

      for (const blk of sortedBlocks) {
        if (blk.kind === 'latex') {
          const unicodeMath = latexToReadableUnicode(blk.content);
          children.push(
            new Paragraph({
              spacing: { after: 100 },
              indent: { left: 240 },
              children: [
                new TextRun({
                  text: `• Công thức:  ${unicodeMath}`,
                  bold: true,
                  size: 23,
                  color: '1E1B4B',
                  font: 'Cambria Math',
                }),
                new TextRun({
                  text: `   [LaTeX: ${blk.content}]`,
                  size: 19,
                  color: '64748B',
                  font: 'Consolas',
                }),
              ],
            })
          );
        } else {
          children.push(
            new Paragraph({
              spacing: { after: 90 },
              indent: { left: 240 },
              children: [
                new TextRun({
                  text: `• ${normalizeVietnameseText(blk.content)}`,
                  size: 22,
                  color: '2C241B',
                }),
              ],
            })
          );
        }
      }
    }
  }

  const doc = new Document({
    creator: 'KemNote Pixel Studio',
    title: titleText,
    description: 'Sổ ghi chú & bài giải slide xuất từ KemNote Pixel',
    sections: [
      {
        properties: {},
        children,
      },
    ],
  });

  return await Packer.toBlob(doc);
}

interface RenderedZonePdfImage {
  width: number;
  height: number;
  imgData: string;
  imgFormat: 'PNG' | 'JPEG';
}

interface RenderedExercisePdfAssets {
  problem: RenderedZonePdfImage | null;
  solution: RenderedZonePdfImage | null;
}

async function renderZoneToPdfImage(
  page: SlidePage,
  zone: 'slide' | 'notes',
  paperTheme: CreamPaperTheme,
  scale: number,
  options?: ExportOptions
): Promise<RenderedZonePdfImage> {
  const canvas = await renderSurfaceToCanvas(page, zone, paperTheme, scale, options);
  try {
    const width = canvas.width;
    const height = canvas.height;
    const imgData =
      width > 0 && height > 0
        ? safeCanvasToDataUrl(canvas, 'image/jpeg', 0.90)
        : '';
    const imgFormat: 'PNG' | 'JPEG' = imgData.startsWith('data:image/png')
      ? 'PNG'
      : 'JPEG';
    return { width, height, imgData, imgFormat };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function drawExerciseHeaderBar(
  pdf: jsPDF,
  titleText: string,
  pageW: number,
  margin: number
): void {
  const contentW = pageW - margin * 2;
  const headerH = 11;

  // Nền kem ấm #FAF3E0 + viền mực #2C241B
  pdf.setFillColor(250, 243, 224);
  pdf.setDrawColor(44, 36, 27);
  pdf.setLineWidth(0.4);
  pdf.rect(margin, margin, contentW, headerH, 'FD');

  // Dải nhấn bên trái rộng 3mm màu cam #EA580C
  pdf.setFillColor(234, 88, 12);
  pdf.rect(margin, margin, 3, headerH, 'F');

  // Tiêu đề ASCII sạch chuẩn font helvetica
  const cleanAscii = stripVietnameseDiacriticsForPdf(titleText);
  const clipped =
    cleanAscii.length > 82 ? `${cleanAscii.slice(0, 79)}...` : cleanAscii;

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.setTextColor(44, 36, 27);
  pdf.text(clipped, margin + 6, margin + 7.2);
}

function drawPdfSectionLabel(
  pdf: jsPDF,
  label: string,
  x: number,
  y: number,
  rgb: [number, number, number]
): void {
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(rgb[0], rgb[1], rgb[2]);
  pdf.text(label, x, y + 4);
}

function drawPdfFramedImage(
  pdf: jsPDF,
  img: RenderedZonePdfImage,
  margin: number,
  contentW: number,
  topY: number,
  maxW: number,
  maxH: number
): number {
  const fitted = computePdfFittedImageBox(img.width, img.height, maxW, maxH);
  if (fitted.width <= 0 || fitted.height <= 0) {
    return 0;
  }

  const offsetX = margin + (contentW - fitted.width) / 2;
  pdf.addImage(
    img.imgData,
    img.imgFormat,
    offsetX,
    topY,
    fitted.width,
    fitted.height
  );

  // Khung viền mảnh #D6CCBE
  pdf.setDrawColor(214, 204, 190);
  pdf.setLineWidth(0.25);
  pdf.rect(offsetX, topY, fitted.width, fitted.height, 'S');

  return fitted.height;
}

async function exportNotebookToProblemSolutionPdfBlob(
  notebook: Notebook,
  onProgress?: ExportProgressCallback,
  options?: ExportOptions
): Promise<Blob> {
  const items = buildExerciseExportPlan(notebook, Boolean(options?.onlyWithSolution));
  const lang: LanguageCode = options?.lang ?? 'vi';
  const pdfScale = options?.exportQuality
    ? getExportScaleForQuality(options.exportQuality)
    : 1.45;
  const paperTheme = notebook.paperTheme || 'warm-cream';

  // Bước 1 (song song): Kết xuất riêng Slide Đề bài & Giấy Bài giải
  const renderedItems = await runWithConcurrency<
    ExerciseExportItem,
    RenderedExercisePdfAssets
  >(
    items,
    EXPORT_PAGE_CONCURRENCY,
    async (item) => {
      const [problem, solution] = await Promise.all([
        item.hasProblemSlide
          ? renderZoneToPdfImage(item.page, 'slide', paperTheme, pdfScale, options)
          : Promise.resolve(null),
        item.hasSolution
          ? renderZoneToPdfImage(item.page, 'notes', paperTheme, pdfScale, options)
          : Promise.resolve(null),
      ]);
      return { problem, solution };
    },
    onProgress
  );

  // Bước 2 (tuần tự): Dàn trang A4 Dọc
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = 210;
  const pageH = 297;
  const margin = 10;
  const contentW = pageW - margin * 2; // 190mm
  const headerH = 11;
  const sectionLabelH = 6;
  const sectionGap = 6;
  const bodyTop = margin + headerH + 4; // 25mm
  const availH = pageH - margin - bodyTop; // 262mm

  if (items.length === 0) {
    const safeBookTitle =
      stripVietnameseDiacriticsForPdf(notebook.title || '') || 'KemNote Pixel';
    drawExerciseHeaderBar(pdf, safeBookTitle, pageW, margin);
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(10.5);
    pdf.setTextColor(120, 113, 108);
    pdf.text(
      lang === 'en'
        ? 'No solved exercises match the filter.'
        : 'Khong co bai nao co loi giai phu hop bo loc.',
      margin,
      bodyTop + 10
    );
    return pdf.output('blob');
  }

  const probLabel = lang === 'en' ? '1. PROBLEM (SLIDE)' : '1. DE BAI (SLIDE)';
  const solLabel = lang === 'en' ? '2. SOLUTION' : '2. BAI GIAI';
  const freeformSolLabel =
    lang === 'en'
      ? 'SOLUTION (FREEFORM DOT-GRID)'
      : 'BAI GIAI (GIAY CHAM BI TU DO)';

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const assets = renderedItems[idx];

    if (idx > 0) {
      pdf.addPage('a4', 'portrait');
    }

    const safeTitle =
      stripVietnameseDiacriticsForPdf(item.title) ||
      (lang === 'en'
        ? `Exercise ${item.exerciseNumber}`
        : `Bai ${item.exerciseNumber}`);
    const headerTitle =
      lang === 'en'
        ? `EXERCISE ${item.exerciseNumber}: ${safeTitle}`
        : `BAI ${item.exerciseNumber}: ${safeTitle}`;

    drawExerciseHeaderBar(pdf, headerTitle, pageW, margin);

    const prob = assets?.problem ?? null;
    const sol = assets?.solution ?? null;
    const hasProbImg = Boolean(
      item.hasProblemSlide && prob && prob.width > 0 && prob.height > 0 && prob.imgData
    );
    const hasSolImg = Boolean(
      item.hasSolution && sol && sol.width > 0 && sol.height > 0 && sol.imgData
    );

    if (hasProbImg && prob && hasSolImg && sol) {
      // Trường hợp 1: Có cả Đề bài VÀ Bài giải
      const naturalProbH = (prob.height / prob.width) * contentW;
      const naturalSolH = (sol.height / sol.width) * contentW;
      const neededSinglePageH =
        sectionLabelH + naturalProbH + sectionGap + sectionLabelH + naturalSolH;

      if (neededSinglePageH <= availH) {
        // Vừa đẹp trên 1 trang A4
        drawPdfSectionLabel(pdf, probLabel, margin, bodyTop, [234, 88, 12]);
        const drawnProbH = drawPdfFramedImage(
          pdf,
          prob,
          margin,
          contentW,
          bodyTop + sectionLabelH,
          contentW,
          naturalProbH
        );

        const solSectionY = bodyTop + sectionLabelH + drawnProbH + sectionGap;
        drawPdfSectionLabel(pdf, solLabel, margin, solSectionY, [21, 128, 61]);
        drawPdfFramedImage(
          pdf,
          sol,
          margin,
          contentW,
          solSectionY + sectionLabelH,
          contentW,
          naturalSolH
        );
      } else {
        // Tự động tách 2 trang liền kề để chữ & công thức to, rõ nét nhất
        drawPdfSectionLabel(pdf, probLabel, margin, bodyTop, [234, 88, 12]);
        drawPdfFramedImage(
          pdf,
          prob,
          margin,
          contentW,
          bodyTop + sectionLabelH,
          contentW,
          availH - sectionLabelH
        );

        pdf.addPage('a4', 'portrait');
        const contHeaderTitle =
          lang === 'en'
            ? `EXERCISE ${item.exerciseNumber} (CONT.) - SOLUTION`
            : `BAI ${item.exerciseNumber} (TIEP) - BAI GIAI`;
        drawExerciseHeaderBar(pdf, contHeaderTitle, pageW, margin);
        drawPdfSectionLabel(pdf, solLabel, margin, bodyTop, [21, 128, 61]);
        drawPdfFramedImage(
          pdf,
          sol,
          margin,
          contentW,
          bodyTop + sectionLabelH,
          contentW,
          availH - sectionLabelH
        );
      }
    } else if (hasProbImg && prob) {
      // Trường hợp 2: Chỉ có Đề bài, chưa có Bài giải
      drawPdfSectionLabel(pdf, probLabel, margin, bodyTop, [234, 88, 12]);
      const drawnProbH = drawPdfFramedImage(
        pdf,
        prob,
        margin,
        contentW,
        bodyTop + sectionLabelH,
        contentW,
        Math.max(20, availH - sectionLabelH - 14)
      );

      pdf.setFont('helvetica', 'italic');
      pdf.setFontSize(10);
      pdf.setTextColor(120, 113, 108);
      pdf.text(
        lang === 'en'
          ? '(No solution recorded for this exercise)'
          : '(Chua co bai giai cho bai nay)',
        margin,
        bodyTop + sectionLabelH + drawnProbH + 8
      );
    } else if (hasSolImg && sol) {
      // Trường hợp 3: Chỉ có Bài giải (giấy chấm bi tự do)
      drawPdfSectionLabel(pdf, freeformSolLabel, margin, bodyTop, [21, 128, 61]);
      drawPdfFramedImage(
        pdf,
        sol,
        margin,
        contentW,
        bodyTop + sectionLabelH,
        contentW,
        availH - sectionLabelH
      );
    } else {
      // Trường hợp 4: Trang trắng hoàn toàn
      pdf.setFont('helvetica', 'italic');
      pdf.setFontSize(10.5);
      pdf.setTextColor(120, 113, 108);
      pdf.text(
        lang === 'en' ? '(Empty note page)' : '(Trang ghi chu trong)',
        margin,
        bodyTop + 10
      );
    }
  }

  return pdf.output('blob');
}

/**
 * Xuất toàn bộ Sổ ghi chú ra tệp PDF nhiều trang:
 * - Chế độ 'problem-solution': Dàn trang A4 Dọc theo từng bài (Đề bài + Bài giải, tự tách 2 trang nếu dài)
 * - Chế độ 'combined-page': Tự động xoay A4 Ngang cho 'split' và A4 Dọc cho 'stacked'/'blank-dot'
 */
export async function exportNotebookToPdfBlob(
  notebook: Notebook,
  onProgress?: ExportProgressCallback,
  options?: ExportOptions
): Promise<Blob> {
  if (resolveExportLayoutMode(options) === 'problem-solution') {
    return await exportNotebookToProblemSolutionPdfBlob(notebook, onProgress, options);
  }

  const pages = notebook.pages.length > 0 ? notebook.pages : [];
  const firstOrientation =
    pages[0]?.layout === 'split' && pages[0]?.slideImageDataUrl
      ? 'landscape'
      : 'portrait';

  // Bước 1 (song song): Kết xuất canvas từng trang và mã hóa JPEG 0.90
  const pdfScale = options?.exportQuality
    ? getExportScaleForQuality(options.exportQuality)
    : 1.45;
  const renderedPages = await runWithConcurrency(
    pages,
    EXPORT_PAGE_CONCURRENCY,
    async (page) => {
      const canvas = await composeFullPageCanvas(
        page,
        notebook.paperTheme || 'warm-cream',
        pdfScale,
        options
      );
      try {
        const width = canvas.width;
        const height = canvas.height;
        const imgData =
          width > 0 && height > 0
            ? safeCanvasToDataUrl(canvas, 'image/jpeg', 0.90)
            : '';
        const imgFormat = imgData.startsWith('data:image/png') ? 'PNG' : 'JPEG';
        return { width, height, imgData, imgFormat };
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    },
    onProgress
  );

  // Bước 2 (tuần tự): Tạo tệp PDF
  const pdf = new jsPDF({
    orientation: firstOrientation,
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const rendered = renderedPages[i];
    const orientation =
      page.layout === 'split' && page.slideImageDataUrl ? 'landscape' : 'portrait';

    if (i > 0) {
      pdf.addPage('a4', orientation);
    }

    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const margin = 8;

    if (rendered && rendered.width > 0 && rendered.height > 0 && rendered.imgData) {
      const availW = pageW - margin * 2;
      const availH = pageH - margin * 2;
      const scale = Math.min(availW / rendered.width, availH / rendered.height);
      const drawW = rendered.width * scale;
      const drawH = rendered.height * scale;
      const offsetX = (pageW - drawW) / 2;
      const offsetY = (pageH - drawH) / 2;

      pdf.addImage(
        rendered.imgData,
        rendered.imgFormat,
        offsetX,
        offsetY,
        drawW,
        drawH
      );
    }
  }

  return pdf.output('blob');
}

/**
 * Xuất trang đang mở thành ảnh PNG độ phân giải cao.
 */
export async function exportCurrentPageToPngBlob(
  page: SlidePage,
  paperTheme: CreamPaperTheme = 'warm-cream',
  options?: ExportOptions
): Promise<Blob> {
  const pngScale = options?.exportQuality
    ? getExportScaleForQuality(options.exportQuality)
    : 1.8;
  const canvas = await composeFullPageCanvas(
    page,
    paperTheme,
    pngScale,
    options
  );
  try {
    return await canvasToBlob(canvas, 'image/png');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Chia sẻ qua macOS Native Share Sheet (NSSharingServicePicker), hộp thoại NSSavePanel,
 * mở trong Finder, hoặc tải xuống trên trình duyệt Web.
 */
export async function shareOrDownloadFile(
  blob: Blob,
  fileName: string,
  mimeType: string,
  action: 'download' | 'macos-share' | 'reveal-finder'
): Promise<void> {
  const cleanName = sanitizeFileName(fileName);
  await checkNativeHealth();

  if (isNativeMacApp()) {
    const nativeAction =
      action === 'macos-share'
        ? 'shareSheet'
        : action === 'reveal-finder'
          ? 'revealInFinder'
          : 'saveDialog';
    await nativeShareFile({
      blob,
      fileName: cleanName,
      mimeType,
      action: nativeAction,
    });
    return;
  }

  // Chế độ trình duyệt Web: thử Web Share API nếu người dùng bấm Chia sẻ
  if (
    action === 'macos-share' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    try {
      const shareFile = new File([blob], cleanName, { type: mimeType });
      if (!navigator.canShare || navigator.canShare({ files: [shareFile] })) {
        await navigator.share({
          title: cleanName,
          files: [shareFile],
        });
        return;
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return;
      }
      // Rơi xuống tải tệp truyền thống nếu trình duyệt không cho share file
    }
  }

  // Tải tệp xuống máy qua thẻ <a download>
  if (typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = cleanName;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}
