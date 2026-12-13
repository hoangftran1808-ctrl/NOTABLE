import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { deleteNotebook, listNotebooks } from '../src/services/notebookRepository';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const DESKTOP_APP_PATH = path.join(os.homedir(), 'Desktop', 'KemNote Pixel.app');

async function flushAsyncUi(cycles = 4): Promise<void> {
  for (let i = 0; i < cycles; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value'
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('uiAndDesktopBundle — Giao diện React Studio & Gói ứng dụng macOS Desktop (.app)', () => {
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

  describe('1. Happy Path — Render React UI, Đa ngôn ngữ VI/EN & Điều hướng Sổ ghi chú', () => {
    it('render trang chờ WaitingLounge mặc định Tiếng Việt kèm cuốn sổ mẫu được seed tự động', async () => {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await flushAsyncUi();

      const text = container.textContent || '';
      expect(text).toContain('NOTABLE');
      expect(text).toContain('Leo Hoàng-hoangftran1808@gmail.com');
      expect(text).toContain('PHÒNG CHỜ SỔ GHI CHÚ');
      expect(text).toContain('BẮT ĐẦU SỔ GHI CHÚ MỚI');
      expect(text).toContain('Sổ Giấy Chấm Bi Kem');
      expect(text).toContain('Bài Tập Giải Tích & Đại Số Tuyến Tính (Mẫu)');
    });

    it('chuyển đổi mượt ngôn ngữ Tiếng Việt (VI) <-> Tiếng Anh (EN) và đồng bộ localStorage', async () => {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await flushAsyncUi();

      const langBtn = container.querySelector(
        'button[title="Switch Language VI / EN"]'
      ) as HTMLButtonElement | null;
      expect(langBtn).not.toBeNull();
      expect(langBtn!.textContent).toContain('VI');

      // Chuyển sang Tiếng Anh
      await act(async () => {
        langBtn!.click();
      });

      expect(container.textContent).toContain('NOTEBOOK WAITING LOUNGE');
      expect(container.textContent).toContain('START A NEW NOTEBOOK');
      expect(container.textContent).toContain('Cream Dot-Grid Pad');
      expect(localStorage.getItem('kemnote_lang_v1')).toBe('en');

      // Chuyển ngược về Tiếng Việt
      await act(async () => {
        langBtn!.click();
      });

      expect(container.textContent).toContain('PHÒNG CHỜ SỔ GHI CHÚ');
      expect(localStorage.getItem('kemnote_lang_v1')).toBe('vi');
    });

    it('mở sổ ghi chú mẫu vào không gian học tập NotebookStudio, hiển thị công thức KaTeX và quay lại Phòng chờ', async () => {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await flushAsyncUi();

      const openBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.includes('Mở sổ')
      );
      expect(openBtn).toBeDefined();

      await act(async () => {
        openBtn!.click();
      });
      await flushAsyncUi();

      // Đã chuyển vào NotebookStudio
      const studioText = container.textContent || '';
      expect(studioText).toContain('Phòng chờ');
      expect(studioText).toContain('+ Công thức LaTeX');
      expect(studioText).toContain('+ Chữ Cute');
      expect(studioText).toContain('Lưu Word & Chia sẻ');
      expect(studioText).toContain('AUTO-MAGIC');
      expect(studioText).toContain('SLIDE BÀI GIẢNG / ĐỀ BÀI');
      expect(studioText).toContain('GIẤY CHẤM BI MÀU KEM');

      // Xác nhận các khối công thức Toán mẫu đã được KaTeX kết xuất ra DOM thực tế
      const katexElements = container.querySelectorAll('.katex');
      expect(katexElements.length).toBeGreaterThanOrEqual(2);

      // Mở hộp thoại Chèn Công thức LaTeX
      const insertMathBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.includes('+ Công thức LaTeX')
      );
      expect(insertMathBtn).toBeDefined();
      await act(async () => {
        insertMathBtn!.click();
      });
      expect(container.textContent).toContain(
        'CHÈN & CHỈNH SỬA CÔNG THỨC TOÁN LATEX'
      );

      // Đóng hộp thoại và quay về Phòng chờ
      const closeModalBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.trim() === 'Đóng'
      );
      await act(async () => {
        closeModalBtn?.click();
      });

      const backBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.includes('Phòng chờ')
      );
      expect(backBtn).toBeDefined();
      await act(async () => {
        backBtn!.click();
      });
      await flushAsyncUi();

      expect(container.textContent).toContain('PHÒNG CHỜ SỔ GHI CHÚ');
    });
  });

  describe('2. Edge & Failure Cases trên Giao diện UI', () => {
    it('thanh tìm kiếm hỗ trợ gõ không dấu và hiển thị trạng thái trống an toàn khi không khớp sổ nào', async () => {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await flushAsyncUi();

      const searchInput = container.querySelector(
        '.lounge-search-input'
      ) as HTMLInputElement | null;
      expect(searchInput).not.toBeNull();

      // Tìm kiếm từ khóa không tồn tại -> hiện Empty State
      await act(async () => {
        setNativeInputValue(searchInput!, 'Mon hoc khong ton tai XYZ 999');
      });
      expect(container.textContent).toContain(
        'Chưa có sổ ghi chú nào khớp bộ lọc'
      );

      // Tìm kiếm không dấu "dai so tuyen tinh" -> khớp lại sổ mẫu Tiếng Việt có dấu!
      await act(async () => {
        setNativeInputValue(searchInput!, 'dai so tuyen tinh');
      });
      expect(container.textContent).toContain(
        'Bài Tập Giải Tích & Đại Số Tuyến Tính (Mẫu)'
      );
    });

    it('bắt lỗi an toàn qua cảnh báo mà không làm sập giao diện khi kéo-thả tệp .pptx hỏng vào WaitingLounge', async () => {
      const alertSpy = vi
        .spyOn(window, 'alert')
        .mockImplementation(() => undefined);

      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await flushAsyncUi();

      const fileInputs = container.querySelectorAll('input[type="file"]');
      expect(fileInputs.length).toBeGreaterThanOrEqual(2);
      const pptxInput = fileInputs[1] as HTMLInputElement;

      const brokenFile = new File(
        [new Uint8Array([0xde, 0xad, 0xbe, 0xef])],
        'broken-slide.pptx',
        {
          type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        }
      );

      Object.defineProperty(pptxInput, 'files', {
        value: [brokenFile],
        configurable: true,
      });

      await act(async () => {
        pptxInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await flushAsyncUi();

      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(String(alertSpy.mock.calls[0][0])).toMatch(/PowerPoint|\.pptx/);
      // Giao diện Phòng chờ vẫn sống nguyên vẹn
      expect(container.textContent).toContain('PHÒNG CHỜ SỔ GHI CHÚ');
    });
  });

  describe.skipIf(!fs.existsSync(DESKTOP_APP_PATH))(
    '3. Kiểm chứng Thực tế Gói Ứng dụng macOS Desktop (~/Desktop/KemNote Pixel.app)',
    () => {
    it('tồn tại đầy đủ cấu trúc chuẩn Apple Application Bundle ngoài Desktop', () => {
      expect(fs.existsSync(DESKTOP_APP_PATH)).toBe(true);
      expect(fs.statSync(DESKTOP_APP_PATH).isDirectory()).toBe(true);

      const infoPlistPath = path.join(DESKTOP_APP_PATH, 'Contents', 'Info.plist');
      const binaryPath = path.join(
        DESKTOP_APP_PATH,
        'Contents',
        'MacOS',
        'KemNotePixel'
      );
      const iconPath = path.join(
        DESKTOP_APP_PATH,
        'Contents',
        'Resources',
        'AppIcon.icns'
      );
      const webappIndexPath = path.join(
        DESKTOP_APP_PATH,
        'Contents',
        'Resources',
        'webapp',
        'index.html'
      );

      expect(fs.existsSync(infoPlistPath)).toBe(true);
      expect(fs.existsSync(binaryPath)).toBe(true);
      expect(fs.existsSync(iconPath)).toBe(true);
      expect(fs.existsSync(webappIndexPath)).toBe(true);
    });

    it('Contents/Info.plist hợp lệ chuẩn Apple XML Plist (plutil -lint) và khai báo đúng Identifier, Executable, Icon, Retina HiDPI', () => {
      const infoPlistPath = path.join(DESKTOP_APP_PATH, 'Contents', 'Info.plist');
      const lintOut = execFileSync('/usr/bin/plutil', ['-lint', infoPlistPath], {
        encoding: 'utf8',
      });
      expect(lintOut).toContain('OK');

      const plistXml = fs.readFileSync(infoPlistPath, 'utf8');
      expect(plistXml).toContain('com.antigravity.kemnotepixel');
      expect(plistXml).toContain('<string>KemNotePixel</string>');
      expect(plistXml).toContain('<string>AppIcon</string>');
      expect(plistXml).toContain('<key>NSHighResolutionCapable</key>');
    });

    it('Contents/MacOS/KemNotePixel là tệp thực thi Mach-O 64-bit arm64 có quyền chạy và chữ ký codesign hợp lệ', () => {
      const binaryPath = path.join(
        DESKTOP_APP_PATH,
        'Contents',
        'MacOS',
        'KemNotePixel'
      );

      // Kiểm tra quyền thực thi (X_OK) và kích thước binary thực tế
      expect(() => fs.accessSync(binaryPath, fs.constants.X_OK)).not.toThrow();
      const binStat = fs.statSync(binaryPath);
      expect(binStat.size).toBeGreaterThan(100_000);

      const fileInfo = execFileSync('/usr/bin/file', [binaryPath], {
        encoding: 'utf8',
      });
      expect(fileInfo).toContain('Mach-O 64-bit executable');

      // Kiểm tra chữ ký số ad-hoc toàn vẹn trên đĩa
      expect(() =>
        execFileSync('/usr/bin/codesign', [
          '--verify',
          '--deep',
          '--strict',
          DESKTOP_APP_PATH,
        ])
      ).not.toThrow();
    });

    it('Contents/Resources/AppIcon.icns có magic header icns chuẩn và webapp bundle chứa đủ index.html, KaTeX offline fonts & PDF Worker', () => {
      const iconPath = path.join(
        DESKTOP_APP_PATH,
        'Contents',
        'Resources',
        'AppIcon.icns'
      );
      const iconBuffer = fs.readFileSync(iconPath);
      expect(iconBuffer.length).toBeGreaterThan(50_000);
      expect(iconBuffer.subarray(0, 4).toString('ascii')).toBe('icns');

      const webappDir = path.join(
        DESKTOP_APP_PATH,
        'Contents',
        'Resources',
        'webapp'
      );
      const indexHtml = fs.readFileSync(
        path.join(webappDir, 'index.html'),
        'utf8'
      );
      expect(indexHtml).toContain('VT323');
      expect(indexHtml).toContain('Mali');
      expect(indexHtml).toContain('Quicksand');

      const assetsDir = path.join(webappDir, 'assets');
      const assetFiles = fs.readdirSync(assetsDir);
      expect(assetFiles.some((f) => f.endsWith('.js'))).toBe(true);
      expect(assetFiles.some((f) => f.endsWith('.css'))).toBe(true);
      expect(assetFiles.some((f) => f.includes('pdf.worker'))).toBe(true);
      expect(assetFiles.some((f) => f.startsWith('KaTeX_'))).toBe(true);
    });
  });
});
