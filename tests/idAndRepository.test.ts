import { beforeEach, describe, expect, it } from 'vitest';
import {
  deleteNotebook,
  duplicateNotebook,
  filterAndSortNotebooks,
  getNotebook,
  initRepository,
  listNotebooks,
  saveNotebook,
} from '../src/services/notebookRepository';
import { createBlankDotPage } from '../src/services/slideImporter';
import type { Notebook, NotebookSummary } from '../src/types/notebook';
import {
  generateId,
  naturalCompareStrings,
  normalizeVietnameseText,
  sanitizeFileName,
  sanitizeStorageId,
} from '../src/utils/id';

describe('idAndRepository — Chuẩn hóa Tiếng Việt NFC, Chống Path Traversal & Vòng đời Lưu trữ Sổ', () => {
  beforeEach(async () => {
    localStorage.clear();
    const existing = await listNotebooks();
    for (const item of existing) {
      await deleteNotebook(item.id);
    }
    localStorage.clear();
  });

  describe('1. Happy Path (Luồng chuẩn)', () => {
    it('normalizeVietnameseText chuẩn hóa chuỗi Tiếng Việt tổ hợp (NFD) về dựng sẵn (NFC)', () => {
      const originalNfc = 'Sổ Ghi Chú Giải Tích & Đại Số Tuyến Tính'.normalize('NFC');
      const decomposedNfd = originalNfc.normalize('NFD');

      // Trong NFD độ dài code-unit lớn hơn NFC do dấu tách rời
      expect(decomposedNfd.length).toBeGreaterThan(originalNfc.length);

      const normalized = normalizeVietnameseText(decomposedNfd);
      expect(normalized).toBe(originalNfc);
      expect(normalized.length).toBe(originalNfc.length);
    });

    it('naturalCompareStrings sắp xếp tự nhiên tên tệp slide số học (slide-2 < slide-10)', () => {
      const rawFiles = [
        'slide-10.png',
        'slide-2.png',
        'slide-1.png',
        'slide-20.png',
        'slide-3.png',
      ];
      const sorted = [...rawFiles].sort(naturalCompareStrings);
      expect(sorted).toEqual([
        'slide-1.png',
        'slide-2.png',
        'slide-3.png',
        'slide-10.png',
        'slide-20.png',
      ]);
    });

    it('generateId luôn sinh ID duy nhất với tiền tố an toàn', () => {
      const id1 = generateId('nb');
      const id2 = generateId('nb');
      expect(id1).toMatch(/^nb_[a-zA-Z0-9_-]+$/);
      expect(id1).not.toBe(id2);
    });

    it('vòng đời notebookRepository hoàn chỉnh: seed sổ mẫu -> lưu NFC -> đọc -> nhân bản -> xóa', async () => {
      const repoInfo = await initRepository();
      expect(repoInfo.mode).toBe('indexeddb');

      // Lần đầu mở ứng dụng phải tự động seed 1 cuốn sổ mẫu 3 trang
      const seededList = await listNotebooks();
      expect(seededList).toHaveLength(1);
      expect(seededList[0].sourceType).toBe('sample');
      expect(seededList[0].pageCount).toBe(3);

      // Đảm bảo dữ liệu Notebook KHÔNG BAO GIỜ bị lưu nhầm vào localStorage
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i) || '';
        const val = localStorage.getItem(key) || '';
        expect(val.length).toBeLessThan(100);
      }

      // Tạo và lưu một cuốn sổ mới có tiêu đề ở dạng NFD
      const nfdTitle = 'Bài tập Xác suất Thống kê Chương 4'.normalize('NFD');
      const customNb: Notebook = {
        id: 'nb_xstk_01',
        title: nfdTitle,
        starred: false,
        pageCount: 0,
        coverThumbnailDataUrl: null,
        paperTheme: 'soft-ivory',
        createdAt: Date.now() - 5000,
        updatedAt: Date.now() - 5000,
        sourceType: 'blank',
        pages: [
          createBlankDotPage(0, 'Trang 1: Phân phối chuẩn'.normalize('NFD')),
          createBlankDotPage(1, 'Trang 2: Kiểm định giả thuyết'),
        ],
      };

      await saveNotebook(customNb);

      const loaded = await getNotebook('nb_xstk_01');
      expect(loaded).not.toBeNull();
      expect(loaded!.title).toBe('Bài tập Xác suất Thống kê Chương 4'.normalize('NFC'));
      expect(loaded!.pageCount).toBe(2);
      expect(loaded!.pages[0].title).toBe('Trang 1: Phân phối chuẩn'.normalize('NFC'));

      // Nhân bản sổ ghi chú
      const duplicated = await duplicateNotebook('nb_xstk_01', '(Bản sao)');
      expect(duplicated.id).not.toBe('nb_xstk_01');
      expect(duplicated.title).toBe('Bài tập Xác suất Thống kê Chương 4 (Bản sao)');
      expect(duplicated.pages).toHaveLength(2);
      expect(duplicated.pages[0].id).not.toBe(loaded!.pages[0].id);

      const afterDupList = await listNotebooks();
      expect(afterDupList).toHaveLength(3);

      // Xóa sổ gốc, bản sao vẫn tồn tại độc lập
      await deleteNotebook('nb_xstk_01');
      expect(await getNotebook('nb_xstk_01')).toBeNull();
      expect(await getNotebook(duplicated.id)).not.toBeNull();
    });

    it('filterAndSortNotebooks hỗ trợ tìm kiếm Tiếng Việt không dấu / có dấu, lọc Gắn sao & Gần đây', () => {
      const now = Date.now();
      const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
      const items: NotebookSummary[] = [
        {
          id: 'nb_1',
          title: 'Giải Tích 2 — Chuỗi Fourier',
          starred: true,
          pageCount: 4,
          coverThumbnailDataUrl: null,
          paperTheme: 'warm-cream',
          createdAt: now - 1000,
          updatedAt: now - 1000,
          sourceType: 'pdf',
        },
        {
          id: 'nb_2',
          title: 'Đại Số Tuyến Tính & Ma Trận',
          starred: false,
          pageCount: 2,
          coverThumbnailDataUrl: null,
          paperTheme: 'warm-cream',
          createdAt: now - 500,
          updatedAt: now - 500,
          sourceType: 'pptx',
        },
        {
          id: 'nb_3',
          title: 'Cấu Trúc Dữ Liệu & Đồ Thị',
          starred: true,
          pageCount: 6,
          coverThumbnailDataUrl: null,
          paperTheme: 'vintage-oat',
          createdAt: thirtyDaysAgo,
          updatedAt: thirtyDaysAgo,
          sourceType: 'blank',
        },
      ];

      // Tìm kiếm không dấu (bao gồm chữ Đ -> d)
      const searchNoAccent = filterAndSortNotebooks(
        items,
        'dai so tuyen tinh',
        'all',
        'updated'
      );
      expect(searchNoAccent.map((n) => n.id)).toEqual(['nb_2']);

      const searchDoThi = filterAndSortNotebooks(items, 'do thi', 'all', 'updated');
      expect(searchDoThi.map((n) => n.id)).toEqual(['nb_3']);

      // Lọc Gắn sao
      const starredOnly = filterAndSortNotebooks(items, '', 'starred', 'updated');
      expect(starredOnly.map((n) => n.id)).toEqual(['nb_1', 'nb_3']);

      // Lọc Gần đây (trong 14 ngày)
      const recentOnly = filterAndSortNotebooks(items, '', 'recent', 'updated');
      expect(recentOnly.map((n) => n.id)).toEqual(['nb_2', 'nb_1']);

      // Sắp xếp theo Tên A -> Z
      const byTitle = filterAndSortNotebooks(items, '', 'all', 'title');
      expect(byTitle.map((n) => n.id)).toEqual(['nb_3', 'nb_2', 'nb_1']);
    });
  });

  describe('2. Edge Cases (Trường hợp biên)', () => {
    it('listNotebooks KHÔNG tự ý tạo lại sổ mẫu sau khi người dùng đã chủ động xóa hết sổ', async () => {
      const initial = await listNotebooks();
      expect(initial).toHaveLength(1);

      await deleteNotebook(initial[0].id);
      const afterClear = await listNotebooks();
      expect(afterClear).toHaveLength(0);
    });

    it('sanitizeFileName loại bỏ ký tự cấm của hệ thống tệp, dấu chấm đầu/cuối và cắt gọn tên quá dài', () => {
      expect(sanitizeFileName('..//Bài giải: Tích phân * 2026?<>|..')).toBe(
        '--Bài giải- Tích phân - 2026----'
      );
      expect(sanitizeFileName('...///...')).toBe('---');
      expect(sanitizeFileName('   ...   ', 'So-Mac-Dinh')).toBe('So-Mac-Dinh');

      const veryLong = 'A'.repeat(200);
      expect(sanitizeFileName(veryLong).length).toBe(120);
    });
  });

  describe('3. Failure & Security Cases (Chống Path Traversal & Bắt lỗi ID hỏng)', () => {
    it('sanitizeStorageId lọc sạch hoàn toàn payload Path Traversal ../../etc/passwd và command injection', () => {
      expect(sanitizeStorageId('../../etc/passwd')).toBe('etcpasswd');
      expect(sanitizeStorageId('../../../')).toBe('');
      expect(sanitizeStorageId('..\\..\\Windows\\System32')).toBe(
        'WindowsSystem32'
      );
      expect(sanitizeStorageId('nb_01; rm -rf /')).toBe('nb_01rm-rf');
      expect(sanitizeStorageId('')).toBe('');
    });

    it('getNotebook & deleteNotebook xử lý an toàn ID rỗng hoặc chỉ toàn ký tự ../ mà không ném lỗi', async () => {
      expect(await getNotebook('../../../')).toBeNull();
      expect(await getNotebook('')).toBeNull();
      await expect(deleteNotebook('../../../')).resolves.toBeUndefined();
    });

    it('duplicateNotebook ném lỗi rõ ràng khi truyền ID sổ không tồn tại', async () => {
      await expect(
        duplicateNotebook('nb_khong_ton_tai_99999')
      ).rejects.toThrow(/Notebook not found/);
    });
  });
});
