import JSZip from 'jszip';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createSampleNotebook } from '../src/data/sampleNotebook';
import {
  exportCurrentPageToPngBlob,
  exportNotebookToDocxBlob,
  exportNotebookToPdfBlob,
} from '../src/services/exportService';
import {
  createBlankDotPage,
  importSlideFiles,
} from '../src/services/slideImporter';
import type { Notebook } from '../src/types/notebook';

// Bổ sung Web API chuẩn Blob.prototype.arrayBuffer bị thiếu trong jsdom v25 (trình duyệt thật & WKWebView đều có sẵn)
beforeAll(() => {
  if (typeof Blob !== 'undefined' && typeof Blob.prototype.arrayBuffer !== 'function') {
    Blob.prototype.arrayBuffer = function arrayBufferPolyfill(): Promise<ArrayBuffer> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error || new Error('Failed to read Blob as ArrayBuffer'));
        reader.readAsArrayBuffer(this);
      });
    };
  }
});

function buildSlideXml(paragraphs: string[]): string {
  const pXml = paragraphs
    .map(
      (text) =>
        `<a:p><a:r><a:t>${text
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')}</a:t></a:r></a:p>`
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
       xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:txBody>${pXml}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;
}

async function readBlobAsUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    const ab = await blob.arrayBuffer();
    return new Uint8Array(ab);
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe('importAndExport — Nhập bài giảng (.pptx), Tạo giấy chấm bi & Xuất Word (.docx) / PDF / PNG', () => {
  describe('1. Happy Path (Luồng chuẩn)', () => {
    it('createBlankDotPage khởi tạo trang giấy chấm bi màu kem đúng chuẩn kích thước logic và NFC', () => {
      const page = createBlankDotPage(
        0,
        'Trang nháp Định lý Lagrange'.normalize('NFD')
      );
      expect(page.layout).toBe('blank-dot');
      expect(page.slideImageDataUrl).toBeNull();
      expect(page.notesLogicalWidth).toBe(1000);
      expect(page.notesLogicalHeight).toBe(1100);
      expect(page.title).toBe('Trang nháp Định lý Lagrange'.normalize('NFC'));
      expect(page.strokes).toEqual([]);
      expect(page.textBlocks).toEqual([]);
      expect(page.snipBlocks).toEqual([]);
    });

    it('importSlideFiles giải nén tệp .pptx hợp lệ, sắp xếp đúng thứ tự slide1 -> slide2 -> slide10 và chuẩn hóa Tiếng Việt NFC', async () => {
      const zip = new JSZip();
      // Cố tình chèn slide10 và slide2 trước slide1 để kiểm chứng sắp xếp số thứ tự slide
      zip.file(
        'ppt/slides/slide10.xml',
        buildSlideXml([
          'Tổng kết & Bài tập về nhà',
          'Giải phương trình vi phân cấp hai tuyến tính.',
        ])
      );
      zip.file(
        'ppt/slides/slide2.xml',
        buildSlideXml([
          'Định lý Cơ bản của Giải tích'.normalize('NFD'),
          'Liên hệ giữa đạo hàm và tích phân xác định.',
        ])
      );
      zip.file(
        'ppt/slides/slide1.xml',
        buildSlideXml([
          'Chương 1: Tích Phân Xác Định',
          'Bài tập 1: Tính diện tích hình phẳng giới hạn bởi parabol.',
        ])
      );

      const pptxBytes = await zip.generateAsync({ type: 'uint8array' });
      const pptxFile = new File([pptxBytes], 'Bai-Giang-Giai-Tich.pptx', {
        type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      });

      const onProgress = vi.fn();
      const pages = await importSlideFiles([pptxFile], onProgress);

      expect(pages).toHaveLength(3);
      expect(onProgress).toHaveBeenCalledTimes(3);
      expect(pages[0].index).toBe(0);
      expect(pages[0].layout).toBe('split');
      expect(pages[0].title).toContain('Slide 1: Chương 1: Tích Phân Xác Định');
      expect(pages[1].title).toBe(
        'Slide 2: Định lý Cơ bản của Giải tích'.normalize('NFC')
      );
      expect(pages[2].title).toContain('Slide 3: Tổng kết & Bài tập về nhà');
    });

    it('exportNotebookToDocxBlob tạo gói OpenXML .docx hợp lệ chứa đầy đủ văn bản Tiếng Việt và mã công thức LaTeX chỉnh sửa được trong word/document.xml', async () => {
      const sample = createSampleNotebook();
      const customNotebook: Notebook = {
        ...sample,
        title: 'Sổ Bài Giải Giải Tích — Kiểm Thử Xuất Word',
      };

      const docxBlob = await exportNotebookToDocxBlob(customNotebook);
      expect(docxBlob).toBeInstanceOf(Blob);
      expect(docxBlob.size).toBeGreaterThan(1500);

      // Dùng JSZip mở ngược tệp .docx để kiểm chứng cấu trúc OpenXML thực tế
      const docxBytes = await readBlobAsUint8Array(docxBlob);
      const openedZip = await JSZip.loadAsync(docxBytes);

      expect(openedZip.file('[Content_Types].xml')).not.toBeNull();
      const docXmlFile = openedZip.file('word/document.xml');
      expect(docXmlFile).not.toBeNull();

      const documentXml = await docXmlFile!.async('string');
      // Kiểm chứng tiêu đề Tiếng Việt có dấu
      expect(documentXml).toContain('Sổ Bài Giải Giải Tích — Kiểm Thử Xuất Word');
      // Kiểm chứng đoạn ghi chú Tiếng Việt có thể chỉnh sửa
      expect(documentXml).toContain(
        'Nội dung Ghi chú &amp; Công thức (Có thể chỉnh sửa):'
      );
      expect(documentXml).toContain(
        'Lời giải Bài tập 1.1 — Tính nguyên hàm từng số hạng:'
      );
      // Kiểm chứng mã công thức LaTeX thực sự được xuất thành văn bản chỉnh sửa được
      expect(documentXml).toContain('\\int_{0}^{1}');
      expect(documentXml).toContain('\\lambda^{2} - 7\\lambda + 10 = 0');
      // Kiểm chứng có nhúng hình ảnh trang kết xuất trong word/media/ và đủ thẻ <w:drawing> cho từng trang
      const mediaFiles = Object.keys(openedZip.files).filter((p) =>
        p.startsWith('word/media/')
      );
      expect(mediaFiles.length).toBeGreaterThanOrEqual(1);
      const drawingCount = (documentXml.match(/<w:drawing>/g) || []).length;
      expect(drawingCount).toBe(sample.pages.length);
    });

    it('exportNotebookToPdfBlob và exportCurrentPageToPngBlob xuất đúng định dạng nhị phân chuẩn (%PDF- và PNG Signature)', async () => {
      const sample = createSampleNotebook();

      const pdfBlob = await exportNotebookToPdfBlob(sample);
      const pdfBytes = await readBlobAsUint8Array(pdfBlob);
      expect(pdfBytes.length).toBeGreaterThan(500);
      const pdfHeader = new TextDecoder().decode(pdfBytes.slice(0, 5));
      expect(pdfHeader).toBe('%PDF-');

      const pngBlob = await exportCurrentPageToPngBlob(
        sample.pages[0],
        'warm-cream'
      );
      const pngBytes = await readBlobAsUint8Array(pngBlob);
      expect(pngBytes.length).toBeGreaterThan(40);
      // Magic header của PNG: 0x89 0x50 ('P') 0x4E ('N') 0x47 ('G')
      expect(Array.from(pngBytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    });
  });

  describe('2. Edge Cases (Trường hợp biên)', () => {
    it('importSlideFiles trả về mảng rỗng an toàn khi danh sách tệp rỗng hoặc chỉ chứa định dạng không hỗ trợ', async () => {
      expect(await importSlideFiles([])).toEqual([]);

      const unsupportedTxt = new File(
        ['Ghi chú văn bản thuần'],
        'ghi-chu.txt',
        { type: 'text/plain' }
      );
      const unsupportedJson = new File(['{"a":1}'], 'data.json', {
        type: 'application/json',
      });
      const result = await importSlideFiles([unsupportedTxt, unsupportedJson]);
      expect(result).toEqual([]);
    });

    it('exportNotebookToDocxBlob & exportNotebookToPdfBlob hoạt động ổn định với sổ chỉ có 1 trang giấy chấm bi trắng không có textBlocks', async () => {
      const emptyBlankNb: Notebook = {
        id: 'nb_empty_blank',
        title: 'Sổ Trắng Chấm Bi',
        starred: false,
        pageCount: 1,
        coverThumbnailDataUrl: null,
        paperTheme: 'vintage-oat',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        sourceType: 'blank',
        pages: [createBlankDotPage(0)],
      };

      const docxBlob = await exportNotebookToDocxBlob(emptyBlankNb);
      expect(docxBlob.size).toBeGreaterThan(800);

      const pdfBlob = await exportNotebookToPdfBlob(emptyBlankNb);
      expect(pdfBlob.size).toBeGreaterThan(300);
    });
  });

  describe('3. Failure Cases (Bắt lỗi tệp .pptx hỏng / rỗng / PDF lỗi)', () => {
    it('importSlideFiles bắt lỗi và ném thông báo rõ ràng khi tệp .pptx bị hỏng cấu trúc ZIP', async () => {
      const corruptedBytes = new Uint8Array([0x00, 0xff, 0x13, 0x37, 0xdead & 0xff]);
      const brokenPptx = new File([corruptedBytes], 'bai-giang-hong.pptx', {
        type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      });

      await expect(importSlideFiles([brokenPptx])).rejects.toThrow(
        /Tệp PowerPoint \(\.pptx\) không hợp lệ hoặc bị hỏng cấu trúc nén/
      );
    });

    it('importSlideFiles bắt lỗi khi tệp .pptx là file ZIP hợp lệ nhưng không chứa bất kỳ slide XML nào', async () => {
      const emptyZip = new JSZip();
      emptyZip.file('[Content_Types].xml', '<Types></Types>');
      const zipBytes = await emptyZip.generateAsync({ type: 'uint8array' });
      const noSlidePptx = new File([zipBytes], 'khong-co-slide.pptx', {
        type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      });

      await expect(importSlideFiles([noSlidePptx])).rejects.toThrow(
        /không chứa trang slide nào/
      );
    });

    it('importSlideFiles bắt lỗi khi truyền tệp .pdf giả mạo / hỏng dữ liệu nhị phân', async () => {
      const invalidPdf = new File(
        [new TextEncoder().encode('NOT_A_VALID_PDF_BINARY')],
        'slide-loi.pdf',
        { type: 'application/pdf' }
      );

      await expect(importSlideFiles([invalidPdf])).rejects.toThrow();
    });
  });
});
