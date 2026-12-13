import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { WaitingLounge } from '../src/components/lounge/WaitingLounge';
import { fetchMacFolders, saveMacFolders } from '../src/services/nativeBridge';
import {
  deleteNotebook,
  duplicateNotebook,
  getNotebook,
  listFolders,
  listNotebooks,
  moveNotebookToFolder,
  saveFolders,
  saveNotebook,
  toNotebookSummary,
} from '../src/services/notebookRepository';
import type {
  Notebook,
  NotebookFolder,
  NotebookSummary,
} from '../src/types/notebook';
import {
  FOLDERS_STORAGE_KEY,
  FOLDER_COLOR_PRESETS,
  MAX_FOLDER_NAME_LENGTH,
  countNotebooksPerFolder,
  createFolderObject,
  filterNotebooksByFolder,
  isValidFolderColor,
  loadFoldersFromLocalStorage,
  sanitizeFolders,
  saveFoldersToLocalStorage,
} from '../src/utils/folderStore';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

async function flushAsyncUi(cycles = 5): Promise<void> {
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

function makeMockSummary(
  id: string,
  title: string,
  folderId?: string | null,
  updatedAt = Date.now()
): NotebookSummary {
  const summary: NotebookSummary = {
    id,
    title,
    starred: false,
    pageCount: 1,
    coverThumbnailDataUrl: null,
    paperTheme: 'warm-cream',
    createdAt: updatedAt - 1000,
    updatedAt,
    sourceType: 'blank',
  };
  if (folderId !== undefined) {
    summary.folderId = folderId;
  }
  return summary;
}

function makeMockNotebook(
  id: string,
  title: string,
  folderId?: string | null
): Notebook {
  const now = Date.now();
  return {
    id,
    title,
    starred: false,
    pageCount: 1,
    coverThumbnailDataUrl: null,
    paperTheme: 'warm-cream',
    createdAt: now,
    updatedAt: now,
    sourceType: 'blank',
    folderId,
    pages: [
      {
        id: `page_${id}`,
        index: 0,
        title: 'Trang 1',
        layout: 'full-notes',
        slideImageDataUrl: null,
        slideWidth: 1200,
        slideHeight: 800,
        strokes: [],
        annotations: [],
      },
    ],
  };
}

function createDragEvent(
  type: string,
  dataMap: Record<string, string> = {},
  files: File[] = []
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const store = new Map<string, string>(Object.entries(dataMap));
  const dataTransfer = {
    types: Array.from(store.keys()),
    files,
    effectAllowed: 'all',
    dropEffect: 'move',
    setData: (format: string, val: string) => {
      store.set(format, val);
      if (!dataTransfer.types.includes(format)) {
        dataTransfer.types.push(format);
      }
    },
    getData: (format: string) => store.get(format) ?? '',
  };
  Object.defineProperty(event, 'dataTransfer', {
    value: dataTransfer,
    configurable: true,
  });
  return event;
}

describe('waitingLoungeFolders — Tạo & Sắp xếp Thư mục ngoài Phòng chờ', () => {
  describe('1. Module thuần src/utils/folderStore.ts', () => {
    beforeEach(() => {
      localStorage.clear();
    });

    it('cung cấp đúng 6 màu preset hợp lệ trong FOLDER_COLOR_PRESETS', () => {
      expect(FOLDER_COLOR_PRESETS).toHaveLength(6);
      for (const hex of FOLDER_COLOR_PRESETS) {
        expect(isValidFolderColor(hex)).toBe(true);
      }
      expect(isValidFolderColor('#fff')).toBe(false);
      expect(isValidFolderColor('red')).toBe(false);
      expect(isValidFolderColor(null)).toBe(false);
      expect(isValidFolderColor('#12345G')).toBe(false);
    });

    it('createFolderObject chuẩn hóa NFC Tiếng Việt, trim khoảng trắng, cắt độ dài và xử lý màu', () => {
      const nfdName = `   ${'Giải tích 1'.normalize('NFD')}   `;
      const created = createFolderObject(nfdName, '#15803d');

      expect(created.id.startsWith('fld_')).toBe(true);
      expect(created.name).toBe('Giải tích 1'.normalize('NFC'));
      expect(created.color).toBe('#15803D');
      expect(created.createdAt).toBeGreaterThan(0);
      expect(created.updatedAt).toBe(created.createdAt);

      // Màu không hợp lệ -> fallback về màu mặc định đầu tiên
      const fallbackColorFolder = createFolderObject('Vật Lý', 'not-a-hex');
      expect(fallbackColorFolder.color).toBe(FOLDER_COLOR_PRESETS[0]);

      // Tên quá dài -> cắt đúng MAX_FOLDER_NAME_LENGTH
      const longName = 'A'.repeat(MAX_FOLDER_NAME_LENGTH + 25);
      const trimmedLong = createFolderObject(longName);
      expect(trimmedLong.name).toHaveLength(MAX_FOLDER_NAME_LENGTH);
    });

    it('createFolderObject ném lỗi khi tên rỗng hoặc chỉ gồm khoảng trắng (Failure Case)', () => {
      expect(() => createFolderObject('')).toThrow('Folder name cannot be empty');
      expect(() => createFolderObject('    \t\n  ')).toThrow(
        'Folder name cannot be empty'
      );
      expect(() => createFolderObject(undefined as unknown as string)).toThrow(
        'Folder name cannot be empty'
      );
    });

    it('sanitizeFolders giữ thư mục hợp lệ, lọc phần tử lỗi/thiếu id/trùng id và chống đầu vào không phải mảng', () => {
      expect(sanitizeFolders(null)).toEqual([]);
      expect(sanitizeFolders(undefined)).toEqual([]);
      expect(sanitizeFolders('invalid')).toEqual([]);
      expect(sanitizeFolders({ id: 'fld_1', name: 'Toán' })).toEqual([]);

      const raw = [
        null,
        'bad-item',
        { id: '', name: 'Thiếu ID', color: '#EA580C' },
        { id: 'fld_no_name', name: '   ', color: '#EA580C' },
        {
          id: 'fld_valid_1',
          name: `  ${'Đại số tuyến tính'.normalize('NFD')}  `,
          color: '#4338ca',
          createdAt: 1700000000000,
          updatedAt: 1700000005000,
        },
        // Trùng ID -> phải bị bỏ qua
        {
          id: 'fld_valid_1',
          name: 'Trùng ID',
          color: '#15803D',
        },
        // ID chứa ký tự Path Traversal & màu hỏng -> được làm sạch + fallback màu
        {
          id: '../fld_safe_2',
          name: 'Hóa học',
          color: 'bad-color',
          createdAt: -10,
        },
      ];

      const cleaned = sanitizeFolders(raw);
      expect(cleaned).toHaveLength(2);
      expect(cleaned[0]).toEqual({
        id: 'fld_valid_1',
        name: 'Đại số tuyến tính'.normalize('NFC'),
        color: '#4338CA',
        createdAt: 1700000000000,
        updatedAt: 1700000005000,
      });
      expect(cleaned[1].id).toBe('fld_safe_2');
      expect(cleaned[1].name).toBe('Hóa học');
      expect(cleaned[1].color).toBe(FOLDER_COLOR_PRESETS[0]);
      expect(cleaned[1].createdAt).toBeGreaterThan(0);
    });

    it('filterNotebooksByFolder & countNotebooksPerFolder xử lý đúng all, unfiled, folderId, sổ cũ và orphan folderId', () => {
      const validIds = new Set(['fld_math', 'fld_phys', 'fld_empty']);
      const notebooks: NotebookSummary[] = [
        makeMockSummary('nb_1', 'Sổ Toán 1', 'fld_math'),
        makeMockSummary('nb_2', 'Sổ Toán 2', 'fld_math'),
        makeMockSummary('nb_3', 'Sổ Lý 1', 'fld_phys'),
        // Sổ cũ không có trường folderId (undefined)
        makeMockSummary('nb_legacy', 'Sổ cũ chưa có folderId'),
        // Sổ có folderId: null
        makeMockSummary('nb_null', 'Sổ unfiled rõ ràng', null),
        // Sổ có folderId mồ côi (orphan - thư mục đã bị xóa)
        makeMockSummary('nb_orphan', 'Sổ mồ côi', 'fld_deleted_999'),
      ];

      const counts = countNotebooksPerFolder(notebooks, validIds);
      expect(counts.all).toBe(6);
      expect(counts.unfiled).toBe(3); // nb_legacy + nb_null + nb_orphan
      expect(counts.byFolder).toEqual({
        fld_math: 2,
        fld_phys: 1,
        fld_empty: 0,
      });

      expect(
        filterNotebooksByFolder(notebooks, 'all', validIds).map((n) => n.id)
      ).toEqual(['nb_1', 'nb_2', 'nb_3', 'nb_legacy', 'nb_null', 'nb_orphan']);

      expect(
        filterNotebooksByFolder(notebooks, 'unfiled', validIds).map((n) => n.id)
      ).toEqual(['nb_legacy', 'nb_null', 'nb_orphan']);

      expect(
        filterNotebooksByFolder(notebooks, 'fld_math', validIds).map((n) => n.id)
      ).toEqual(['nb_1', 'nb_2']);

      expect(
        filterNotebooksByFolder(notebooks, 'fld_empty', validIds)
      ).toEqual([]);

      // Edge case: đầu vào không phải mảng
      expect(
        filterNotebooksByFolder(null as unknown as NotebookSummary[], 'all')
      ).toEqual([]);
      expect(
        countNotebooksPerFolder(null as unknown as NotebookSummary[], validIds)
      ).toEqual({
        all: 0,
        unfiled: 0,
        byFolder: { fld_math: 0, fld_phys: 0, fld_empty: 0 },
      });
    });

    it('loadFoldersFromLocalStorage / saveFoldersToLocalStorage lưu đọc chuẩn và chống JSON hỏng', () => {
      // Trống -> trả [] và không ghi rác vào localStorage
      expect(loadFoldersFromLocalStorage()).toEqual([]);
      expect(localStorage.getItem(FOLDERS_STORAGE_KEY)).toBeNull();

      // JSON hỏng -> không crash, trả []
      localStorage.setItem(FOLDERS_STORAGE_KEY, '{corrupted_json[');
      expect(loadFoldersFromLocalStorage()).toEqual([]);

      // Lưu & đọc lại chuẩn
      const f1 = createFolderObject('Giải tích 1', '#EA580C');
      const f2 = createFolderObject('Vật lý đại cương', '#0284C7');
      saveFoldersToLocalStorage([f1, f2]);

      const reloaded = loadFoldersFromLocalStorage();
      expect(reloaded).toHaveLength(2);
      expect(reloaded[0].name).toBe('Giải tích 1');
      expect(reloaded[1].color).toBe('#0284C7');
    });
  });

  describe('2. Repository (notebookRepository.ts) & Native Bridge (nativeBridge.ts)', () => {
    beforeEach(async () => {
      localStorage.clear();
      const existing = await listNotebooks();
      for (const nb of existing) {
        await deleteNotebook(nb.id);
      }
      localStorage.clear();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('listFolders không ghi rác localStorage; saveFolders + moveNotebookToFolder hoạt động chính xác', async () => {
      const initialFolders = await listFolders();
      expect(initialFolders).toEqual([]);
      expect(localStorage.getItem(FOLDERS_STORAGE_KEY)).toBeNull();

      const mathFolder = createFolderObject('Toán Cao Cấp', '#4338CA');
      const savedFolders = await saveFolders([mathFolder]);
      expect(savedFolders).toHaveLength(1);

      const listedFolders = await listFolders();
      expect(listedFolders).toHaveLength(1);
      expect(listedFolders[0].id).toBe(mathFolder.id);

      // Tạo 1 sổ chưa có thư mục
      const nb = makeMockNotebook('nb_repo_1', 'Bài tập chương 1', null);
      await saveNotebook(nb);
      expect(toNotebookSummary(nb).folderId).toBeNull();

      // Di chuyển sổ vào thư mục
      const movedIn = await moveNotebookToFolder('nb_repo_1', mathFolder.id);
      expect(movedIn).not.toBeNull();
      expect(movedIn!.folderId).toBe(mathFolder.id);

      const loadedAfterIn = await getNotebook('nb_repo_1');
      expect(loadedAfterIn?.folderId).toBe(mathFolder.id);

      // Nhân bản sổ -> bản sao tự giữ nguyên folderId
      const copy = await duplicateNotebook('nb_repo_1');
      expect(copy.folderId).toBe(mathFolder.id);

      // Di chuyển cùng folderId (no-op an toàn)
      const movedSame = await moveNotebookToFolder('nb_repo_1', mathFolder.id);
      expect(movedSame?.folderId).toBe(mathFolder.id);

      // Gỡ sổ về Chưa phân loại (null)
      const movedOut = await moveNotebookToFolder('nb_repo_1', null);
      expect(movedOut).not.toBeNull();
      expect(movedOut!.folderId).toBeNull();

      const loadedAfterOut = await getNotebook('nb_repo_1');
      expect(loadedAfterOut?.folderId).toBeNull();
    });

    it('moveNotebookToFolder với ID không tồn tại trả về null và không crash (Failure Case)', async () => {
      const result = await moveNotebookToFolder('nb_does_not_exist_999', 'fld_1');
      expect(result).toBeNull();

      const emptyIdResult = await moveNotebookToFolder('', 'fld_1');
      expect(emptyIdResult).toBeNull();
    });

    it('fetchMacFolders và saveMacFolders gọi đúng endpoint /api/folders (thành công & lỗi mạng)', async () => {
      const sampleFolders: NotebookFolder[] = [
        createFolderObject('Hóa Hữu Cơ', '#15803D'),
      ];

      // 1) Happy path GET /api/folders
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => sampleFolders,
        } as Response)
        // 2) Happy path PUT /api/folders
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, count: 1 }),
        } as Response)
        // 3) HTTP 500 error on GET
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
        } as Response)
        // 4) HTTP 400 error on PUT
        .mockResolvedValueOnce({
          ok: false,
          status: 400,
        } as Response)
        // 5) Network reject on GET
        .mockRejectedValueOnce(new Error('Network down'))
        // 6) Network reject on PUT
        .mockRejectedValueOnce(new Error('Socket timeout'));

      const fetched = await fetchMacFolders();
      expect(fetched).toEqual(sampleFolders);
      expect(fetchSpy).toHaveBeenNthCalledWith(1, '/api/folders', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      await saveMacFolders(sampleFolders);
      expect(fetchSpy).toHaveBeenNthCalledWith(2, '/api/folders', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sampleFolders),
      });

      await expect(fetchMacFolders()).rejects.toThrow(
        'Native fetchMacFolders failed: 500'
      );
      await expect(saveMacFolders(sampleFolders)).rejects.toThrow(
        'Native saveMacFolders failed: 400'
      );
      await expect(fetchMacFolders()).rejects.toThrow('Network down');
      await expect(saveMacFolders(sampleFolders)).rejects.toThrow(
        'Socket timeout'
      );
    });
  });

  describe('3. UI Phòng chờ, Quản lý Thư mục & Kéo-thả (App, WaitingLounge, NotebookCard)', () => {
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

    it('luồng đầy đủ trên App: hiển thị Thanh Thư mục, tạo/đổi tên thư mục, chuyển sổ qua popover, lọc, và xóa thư mục an toàn giữ nguyên sổ', async () => {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await flushAsyncUi();

      // 1) Kiểm tra Thanh Thư mục hiển thị đầy đủ
      const allTab = container.querySelector('[data-folder-tab="all"]');
      const unfiledTab = container.querySelector('[data-folder-tab="unfiled"]');
      expect(allTab).not.toBeNull();
      expect(unfiledTab).not.toBeNull();
      expect(allTab!.textContent).toContain('Tất cả sổ');
      expect(allTab!.textContent).toContain('1'); // Cuốn sổ mẫu được seed
      expect(unfiledTab!.textContent).toContain('Chưa phân loại');
      expect(unfiledTab!.textContent).toContain('1');

      const createFolderBtn = Array.from(
        container.querySelectorAll('button')
      ).find((b) => b.textContent?.includes('+ Tạo thư mục'));
      expect(createFolderBtn).toBeDefined();

      // 2) Mở modal tạo thư mục, thử submit rỗng -> báo lỗi validate
      await act(async () => {
        createFolderBtn!.click();
      });
      const modalForm = container.querySelector('form') as HTMLFormElement;
      expect(modalForm).not.toBeNull();

      await act(async () => {
        modalForm.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true })
        );
      });
      expect(container.textContent).toContain('Vui lòng nhập tên thư mục.');

      // 3) Nhập tên Tiếng Việt (dạng NFD), chọn màu Xanh Matcha (#15803D) và bấm Tạo
      const nameInput = container.querySelector(
        '#folder-name-input'
      ) as HTMLInputElement;
      expect(nameInput).not.toBeNull();

      const greenColorBtn = container.querySelector(
        'button[data-color="#15803D"]'
      ) as HTMLButtonElement;
      expect(greenColorBtn).not.toBeNull();

      await act(async () => {
        setNativeInputValue(nameInput, 'Giải tích 2'.normalize('NFD'));
        greenColorBtn.click();
      });
      await act(async () => {
        modalForm.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true })
        );
      });
      await flushAsyncUi();

      // Thẻ thư mục mới xuất hiện
      const customFolderTabs = Array.from(
        container.querySelectorAll('[data-folder-tab]')
      ).filter(
        (el) =>
          el.getAttribute('data-folder-tab') !== 'all' &&
          el.getAttribute('data-folder-tab') !== 'unfiled'
      );
      expect(customFolderTabs).toHaveLength(1);
      const createdFolderChip = customFolderTabs[0] as HTMLElement;
      expect(createdFolderChip.textContent).toContain('Giải tích 2');
      expect(createdFolderChip.textContent).toContain('0');

      // 4) Đổi tên thư mục sang "Giải tích 2 - Nâng cao"
      const renameFolderBtn = createdFolderChip.querySelector(
        'button[aria-label="Đổi tên / màu thư mục"]'
      ) as HTMLButtonElement;
      expect(renameFolderBtn).not.toBeNull();
      await act(async () => {
        renameFolderBtn.click();
      });

      const editInput = container.querySelector(
        '#folder-name-input'
      ) as HTMLInputElement;
      const editForm = container.querySelector('form') as HTMLFormElement;
      await act(async () => {
        setNativeInputValue(editInput, 'Giải tích 2 - Nâng cao');
      });
      await act(async () => {
        editForm.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true })
        );
      });
      await flushAsyncUi();

      expect(createdFolderChip.textContent).toContain('Giải tích 2 - Nâng cao');

      // 5) Mở popover "Chuyển vào thư mục" trên NotebookCard để gán sổ mẫu vào thư mục
      const moveBtn = container.querySelector(
        'button[aria-label="Chuyển vào thư mục"]'
      ) as HTMLButtonElement;
      expect(moveBtn).not.toBeNull();
      await act(async () => {
        moveBtn.click();
      });

      const popover = container.querySelector('.folder-move-popover');
      expect(popover).not.toBeNull();

      const folderMenuItem = Array.from(
        popover!.querySelectorAll('button[role="menuitem"]')
      ).find((b) => b.textContent?.includes('Giải tích 2 - Nâng cao'));
      expect(folderMenuItem).toBeDefined();

      await act(async () => {
        (folderMenuItem as HTMLButtonElement).click();
      });
      await flushAsyncUi();

      // Sau khi đưa vào thư mục, sổ không còn hiển thị ngoài màn hình chính (unfiled = 0)
      expect(container.querySelectorAll('.notebook-card')).toHaveLength(0);

      // Lọc theo thư mục vừa tạo -> hiển thị đúng 1 cuốn sổ đó kèm nhãn màu .folder-badge-pill
      await act(async () => {
        createdFolderChip.click();
      });
      await flushAsyncUi();

      expect(container.querySelectorAll('.notebook-card')).toHaveLength(1);
      const badge = container.querySelector('.folder-badge-pill');
      expect(badge).not.toBeNull();
      expect(badge!.textContent).toContain('Giải tích 2 - Nâng cao');
      expect(container.textContent).toContain(
        'Sổ mới tạo sẽ lưu vào thư mục: Giải tích 2 - Nâng cao'
      );

      // Lọc sang "Chưa phân loại" -> lúc này còn 0 sổ
      await act(async () => {
        (unfiledTab as HTMLButtonElement).click();
      });
      expect(container.querySelectorAll('.notebook-card')).toHaveLength(0);

      // Chọn lại thư mục để kiểm chứng Xóa thư mục an toàn khi đang active chính nó
      await act(async () => {
        createdFolderChip.click();
      });

      // 6a) Hủy xác nhận xóa -> thư mục vẫn còn nguyên
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
      const deleteFolderBtn = createdFolderChip.querySelector(
        'button[aria-label="Xóa thư mục (giữ nguyên sổ bên trong)"]'
      ) as HTMLButtonElement;
      expect(deleteFolderBtn).not.toBeNull();

      await act(async () => {
        deleteFolderBtn.click();
      });
      await flushAsyncUi();
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(
        container.querySelectorAll('[data-folder-tab]').length
      ).toBe(3); // all + unfiled + 1 custom

      // 6b) Xác nhận xóa thư mục -> thư mục biến mất, sổ KHÔNG bị xóa và chuyển về Chưa phân loại
      confirmSpy.mockReturnValueOnce(true);
      await act(async () => {
        deleteFolderBtn.click();
      });
      await flushAsyncUi();

      expect(
        container.querySelectorAll('[data-folder-tab]').length
      ).toBe(2); // chỉ còn all + unfiled
      expect(unfiledTab!.classList.contains('folder-chip-active')).toBe(true);
      expect(allTab!.textContent).toContain('1');
      expect(unfiledTab!.textContent).toContain('1');

      // Xác nhận cuốn sổ mẫu vẫn còn nguyên vẹn và không còn folderId
      const remainingNotebooks = await listNotebooks();
      expect(remainingNotebooks).toHaveLength(1);
      expect(remainingNotebooks[0].folderId).toBeNull();
    });

    it('kéo-thả NotebookCard vào thẻ thư mục & Chưa phân loại gọi đúng onMoveNotebookToFolder mà KHÔNG bật .drop-overlay nhập file', async () => {
      const folderMath: NotebookFolder = createFolderObject(
        'Xác suất thống kê',
        '#0284C7'
      );
      const nb1 = makeMockSummary('nb_drag_1', 'Bài tập Xác suất', null);
      const nb2 = makeMockSummary(
        'nb_drag_2',
        'Bài tập Thống kê',
        folderMath.id
      );

      const onMoveNotebookToFolder = vi.fn();
      const onImportFiles = vi.fn();

      await act(async () => {
        root = createRoot(container);
        root.render(
          <WaitingLounge
            notebooks={[nb1, nb2]}
            folders={[folderMath]}
            selectedFolderId="all"
            lang="vi"
            storageMode="indexeddb"
            visionReady={false}
            importProgress={null}
            onChangeLang={vi.fn()}
            onCreateBlankNotebook={vi.fn()}
            onCreateSampleNotebook={vi.fn()}
            onImportFiles={onImportFiles}
            onOpenNotebook={vi.fn()}
            onToggleStar={vi.fn()}
            onRenameNotebook={vi.fn()}
            onDuplicateNotebook={vi.fn()}
            onQuickExportWord={vi.fn()}
            onDeleteNotebook={vi.fn()}
            onOpenSettings={vi.fn()}
            onMoveNotebookToFolder={onMoveNotebookToFolder}
          />
        );
      });

      const loungeRoot = container.querySelector('.lounge-root') as HTMLElement;
      const card1 = container.querySelector(
        '[data-notebook-id="nb_drag_1"]'
      ) as HTMLElement;
      const card2 = container.querySelector(
        '[data-notebook-id="nb_drag_2"]'
      ) as HTMLElement;
      const mathTab = container.querySelector(
        `[data-folder-tab="${folderMath.id}"]`
      ) as HTMLElement;
      const unfiledTab = container.querySelector(
        '[data-folder-tab="unfiled"]'
      ) as HTMLElement;

      expect(card1).not.toBeNull();
      expect(mathTab).not.toBeNull();
      expect(unfiledTab).not.toBeNull();

      // 1) Bắt đầu kéo card1 -> kéo qua .lounge-root -> KHÔNG bật .drop-overlay
      await act(async () => {
        card1.dispatchEvent(createDragEvent('dragstart'));
      });
      await act(async () => {
        loungeRoot.dispatchEvent(
          createDragEvent('dragover', {
            'application/x-kemnote-notebook-id': 'nb_drag_1',
          })
        );
      });
      expect(container.querySelector('.drop-overlay')).toBeNull();

      // 2) Kéo qua thẻ thư mục Xác suất thống kê & thả xuống
      await act(async () => {
        mathTab.dispatchEvent(
          createDragEvent('dragover', {
            'application/x-kemnote-notebook-id': 'nb_drag_1',
          })
        );
      });
      expect(mathTab.classList.contains('folder-chip-drop-target')).toBe(true);
      expect(container.querySelector('.drop-overlay')).toBeNull();

      await act(async () => {
        mathTab.dispatchEvent(
          createDragEvent('drop', {
            'application/x-kemnote-notebook-id': 'nb_drag_1',
          })
        );
      });

      expect(onMoveNotebookToFolder).toHaveBeenCalledTimes(1);
      expect(onMoveNotebookToFolder).toHaveBeenCalledWith(
        'nb_drag_1',
        folderMath.id
      );
      expect(onImportFiles).not.toHaveBeenCalled();
      expect(container.querySelector('.drop-overlay')).toBeNull();

      // 3) Kéo card2 thả vào "Chưa phân loại" -> gọi onMoveNotebookToFolder('nb_drag_2', null)
      await act(async () => {
        card2.dispatchEvent(createDragEvent('dragstart'));
      });
      await act(async () => {
        unfiledTab.dispatchEvent(
          createDragEvent('drop', {
            'application/x-kemnote-notebook-id': 'nb_drag_2',
          })
        );
      });
      expect(onMoveNotebookToFolder).toHaveBeenCalledTimes(2);
      expect(onMoveNotebookToFolder).toHaveBeenLastCalledWith(
        'nb_drag_2',
        null
      );
      expect(onImportFiles).not.toHaveBeenCalled();

      // 4) Kéo tệp hệ thống (không có MIME nội bộ) qua .lounge-root -> VẪN bật .drop-overlay bình thường
      await act(async () => {
        loungeRoot.dispatchEvent(createDragEvent('dragover', { Files: '' }));
      });
      expect(container.querySelector('.drop-overlay')).not.toBeNull();
    });
  });

  describe('4. Kiểm tra tĩnh mã nguồn Swift macOS (macos/KemNoteApp.swift)', () => {
    it('xác nhận macos/KemNoteApp.swift có folders.json, route GET/PUT /api/folders, ghi .atomic qua storageQueue và giữ folderId trong extractNotebookSummary', () => {
      const swiftPath = path.resolve(
        process.cwd(),
        'macos',
        'KemNoteApp.swift'
      );
      expect(fs.existsSync(swiftPath)).toBe(true);
      const src = fs.readFileSync(swiftPath, 'utf-8');

      // 1) Đường dẫn file folders.json trên AppStorage
      expect(src).toContain('let foldersFileURL: URL');
      expect(src).toContain('appendingPathComponent("folders.json")');

      // 2) Route /api/folders hỗ trợ GET & PUT
      expect(src).toContain('decodedPath == "/api/folders"');
      expect(src).toContain('handleGetFolders(connection: connection)');
      expect(src).toContain(
        'handleSaveFolders(body: req.body, connection: connection)'
      );

      // 3) Ghi .atomic qua storageQueue trong handleSaveFolders & trả 400 nếu sai JSON array
      const saveFoldersBlockStart = src.indexOf(
        'private func handleSaveFolders('
      );
      expect(saveFoldersBlockStart).toBeGreaterThan(-1);
      const saveFoldersBlock = src.slice(
        saveFoldersBlockStart,
        saveFoldersBlockStart + 800
      );
      expect(saveFoldersBlock).toContain('storageQueue.sync');
      expect(saveFoldersBlock).toContain('options: .atomic');
      expect(saveFoldersBlock).toContain('400 Bad Request');

      // 4) Giữ trường "folderId" trong extractNotebookSummary cho _index.json
      const summaryBlockStart = src.indexOf(
        'private static func extractNotebookSummary('
      );
      expect(summaryBlockStart).toBeGreaterThan(-1);
      const summaryBlock = src.slice(
        summaryBlockStart,
        summaryBlockStart + 1400
      );
      expect(summaryBlock).toContain('obj["folderId"]');
      expect(summaryBlock).toContain('AppStorage.sanitizeId');
      expect(summaryBlock).toContain('summary["folderId"]');
    });
  });
});
