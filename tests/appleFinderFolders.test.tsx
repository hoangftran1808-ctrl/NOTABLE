import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { AppleFolderIcon } from '../src/components/lounge/AppleFolderIcon';
import { WaitingLounge } from '../src/components/lounge/WaitingLounge';
import {
  deleteNotebook,
  listFolders,
  listNotebooks,
  saveFolders,
  saveNotebook,
} from '../src/services/notebookRepository';
import type {
  FolderIconType,
  Notebook,
  NotebookFolder,
  NotebookSummary,
} from '../src/types/notebook';
import {
  APPLE_FINDER_BLUE,
  APPLE_FOLDER_COLOR_OPTIONS,
  FOLDER_COLOR_PRESETS,
  FOLDER_ICON_OPTIONS,
  clampContextMenuPosition,
  createFolderObject,
  getChildFolders,
  getFolderBreadcrumbs,
  getFolderPathLabel,
  isDescendantFolder,
  reparentChildrenOnDelete,
  sanitizeFolders,
  sortFoldersAppleStyle,
} from '../src/utils/folderStore';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

async function flushAsyncUi(cycles = 6): Promise<void> {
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

function setNativeSelectValue(select: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLSelectElement.prototype,
    'value'
  )?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function makeFolder(
  overrides: Partial<NotebookFolder> & { id: string; name: string }
): NotebookFolder {
  return {
    color: APPLE_FINDER_BLUE,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  };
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

function dispatchContextMenu(
  target: Element,
  clientX = 240,
  clientY = 180
): MouseEvent {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    button: 2,
  });
  target.dispatchEvent(event);
  return event;
}

describe('appleFinderFolders — Menu chuột phải macOS & Thư mục phong cách Apple Finder', () => {
  describe('1. Các hàm thuần mới trong src/utils/folderStore.ts', () => {
    it('getFolderBreadcrumbs trả đúng chuỗi Cha -> Con -> Cháu và chống vòng lặp vô hạn (Cycle)', () => {
      const root = makeFolder({ id: 'fld_a', name: 'Môn học' });
      const child = makeFolder({
        id: 'fld_b',
        name: 'Giải tích 1',
        parentId: 'fld_a',
      });
      const grandChild = makeFolder({
        id: 'fld_c',
        name: 'Chương 1',
        parentId: 'fld_b',
      });

      const chain = getFolderBreadcrumbs([root, child, grandChild], 'fld_c');
      expect(chain.map((f) => f.id)).toEqual(['fld_a', 'fld_b', 'fld_c']);
      expect(chain.map((f) => f.name)).toEqual([
        'Môn học',
        'Giải tích 1',
        'Chương 1',
      ]);
      expect(getFolderPathLabel([root, child, grandChild], 'fld_c')).toBe(
        'Môn học / Giải tích 1 / Chương 1'
      );

      // Edge cases: không tồn tại / null / undefined / mảng sai kiểu
      expect(getFolderBreadcrumbs([root], 'fld_missing')).toEqual([]);
      expect(getFolderBreadcrumbs([root], null)).toEqual([]);
      expect(getFolderBreadcrumbs([root], undefined)).toEqual([]);
      expect(
        getFolderBreadcrumbs(null as unknown as NotebookFolder[], 'fld_a')
      ).toEqual([]);

      // Failure/Cycle case: dữ liệu hỏng có chu trình A -> B -> A
      const cycA = makeFolder({
        id: 'cyc_a',
        name: 'Cycle A',
        parentId: 'cyc_b',
      });
      const cycB = makeFolder({
        id: 'cyc_b',
        name: 'Cycle B',
        parentId: 'cyc_a',
      });
      const cycChain = getFolderBreadcrumbs([cycA, cycB], 'cyc_a');
      expect(cycChain.length).toBeLessThanOrEqual(2);
      expect(new Set(cycChain.map((f) => f.id)).size).toBe(cycChain.length);

      // Self-cycle A -> A
      const selfCyc = makeFolder({
        id: 'self_a',
        name: 'Self',
        parentId: 'self_a',
      });
      expect(getFolderBreadcrumbs([selfCyc], 'self_a').map((f) => f.id)).toEqual([
        'self_a',
      ]);
    });

    it('getChildFolders lọc đúng cấp gốc, con trực tiếp và xử lý an toàn orphan parentId', () => {
      const root1 = makeFolder({ id: 'fld_r1', name: 'Toán' });
      const root2 = makeFolder({ id: 'fld_r2', name: 'Lý', parentId: null });
      const child1 = makeFolder({
        id: 'fld_c1',
        name: 'Chương 1',
        parentId: 'fld_r1',
      });
      const child2 = makeFolder({
        id: 'fld_c2',
        name: 'Chương 2',
        parentId: 'fld_r1',
      });
      const grandChild = makeFolder({
        id: 'fld_gc1',
        name: 'Mục 1.1',
        parentId: 'fld_c1',
      });
      const orphan = makeFolder({
        id: 'fld_orphan',
        name: 'Thư mục mồ côi',
        parentId: 'fld_deleted_parent',
      });
      const selfParent = makeFolder({
        id: 'fld_self',
        name: 'Tự làm cha',
        parentId: 'fld_self',
      });

      const all = [root1, root2, child1, child2, grandChild, orphan, selfParent];

      // Cấp gốc (null / undefined / '') phải gồm root1, root2 + orphan + selfParent để không ẩn mất dữ liệu
      const rootIds = getChildFolders(all, null).map((f) => f.id);
      expect(rootIds).toEqual(['fld_r1', 'fld_r2', 'fld_orphan', 'fld_self']);
      expect(getChildFolders(all, undefined).map((f) => f.id)).toEqual(rootIds);
      expect(getChildFolders(all, '   ').map((f) => f.id)).toEqual(rootIds);

      // Con trực tiếp của fld_r1 (không gồm grandChild)
      expect(getChildFolders(all, 'fld_r1').map((f) => f.id)).toEqual([
        'fld_c1',
        'fld_c2',
      ]);

      // Con trực tiếp của fld_c1
      expect(getChildFolders(all, 'fld_c1').map((f) => f.id)).toEqual([
        'fld_gc1',
      ]);

      // Không có con
      expect(getChildFolders(all, 'fld_r2')).toEqual([]);

      // Self-parent không được coi là con của chính nó
      expect(getChildFolders(all, 'fld_self')).toEqual([]);

      // Edge case: không phải mảng
      expect(
        getChildFolders(null as unknown as NotebookFolder[], null)
      ).toEqual([]);
    });

    it('isDescendantFolder chặn gán vào chính nó hoặc con/cháu, cho phép thư mục hợp lệ khác', () => {
      const a = makeFolder({ id: 'fld_a', name: 'A' });
      const b = makeFolder({ id: 'fld_b', name: 'B', parentId: 'fld_a' });
      const c = makeFolder({ id: 'fld_c', name: 'C', parentId: 'fld_b' });
      const sibling = makeFolder({ id: 'fld_s', name: 'Sibling' });
      const list = [a, b, c, sibling];

      // Chính nó -> true (chặn)
      expect(isDescendantFolder(list, 'fld_a', 'fld_a')).toBe(true);
      // Con trực tiếp -> true (chặn)
      expect(isDescendantFolder(list, 'fld_b', 'fld_a')).toBe(true);
      // Cháu -> true (chặn)
      expect(isDescendantFolder(list, 'fld_c', 'fld_a')).toBe(true);
      // Con trực tiếp của B -> true (chặn)
      expect(isDescendantFolder(list, 'fld_c', 'fld_b')).toBe(true);

      // Hợp lệ -> false
      expect(isDescendantFolder(list, 'fld_s', 'fld_a')).toBe(false);
      expect(isDescendantFolder(list, 'fld_a', 'fld_b')).toBe(false);
      expect(isDescendantFolder(list, 'fld_a', 'fld_c')).toBe(false);
      expect(isDescendantFolder(list, null, 'fld_a')).toBe(false);
      expect(isDescendantFolder(list, undefined, 'fld_a')).toBe(false);
      expect(isDescendantFolder(list, 'fld_s', '')).toBe(false);

      // Edge/Cycle case: không treo vòng lặp nếu dữ liệu có cycle X <-> Y
      const cycX = makeFolder({ id: 'x', name: 'X', parentId: 'y' });
      const cycY = makeFolder({ id: 'y', name: 'Y', parentId: 'x' });
      expect(isDescendantFolder([cycX, cycY], 'x', 'z')).toBe(false);
      expect(isDescendantFolder([cycX, cycY], 'x', 'y')).toBe(true);
    });

    it('sortFoldersAppleStyle sắp xếp đúng theo name (tự nhiên Tiếng Việt), updated, count, color', () => {
      const f1 = makeFolder({
        id: 'f1',
        name: 'Chương 10',
        color: FOLDER_COLOR_PRESETS[2], // #4338CA
        updatedAt: 1000,
      });
      const f2 = makeFolder({
        id: 'f2',
        name: 'Chương 2',
        color: APPLE_FINDER_BLUE, // #38BDF8 (rank 0)
        updatedAt: 3000,
      });
      const f3 = makeFolder({
        id: 'f3',
        name: 'Bài tập lớn',
        color: FOLDER_COLOR_PRESETS[0], // #EA580C (rank 1)
        updatedAt: 2000,
      });
      const f4 = makeFolder({
        id: 'f4',
        name: 'Áo giáp',
        color: '#999999', // ngoài preset -> xếp sau cùng
        updatedAt: 2000,
      });

      const source = [f1, f2, f3, f4];

      // 1) Theo tên tự nhiên Tiếng Việt + số học: Áo giáp < Bài tập lớn < Chương 2 < Chương 10
      const byName = sortFoldersAppleStyle(source, 'name');
      expect(byName.map((f) => f.id)).toEqual(['f4', 'f3', 'f2', 'f1']);
      // Không mutate mảng gốc
      expect(source.map((f) => f.id)).toEqual(['f1', 'f2', 'f3', 'f4']);

      // 2) Theo updatedAt giảm dần (tie-break 2000 theo tên: Áo giáp < Bài tập lớn)
      const byUpdated = sortFoldersAppleStyle(source, 'updated');
      expect(byUpdated.map((f) => f.id)).toEqual(['f2', 'f4', 'f3', 'f1']);

      // 3) Theo count giảm dần (tie-break theo tên)
      const counts = { f1: 5, f2: 1, f3: 5, f4: 0 };
      const byCount = sortFoldersAppleStyle(source, 'count', counts);
      expect(byCount.map((f) => f.id)).toEqual(['f3', 'f1', 'f2', 'f4']);

      // 4) Theo color theo thứ tự APPLE_FOLDER_COLOR_OPTIONS (#38BDF8 -> #EA580C -> #4338CA -> ngoài preset)
      const byColor = sortFoldersAppleStyle(source, 'color');
      expect(byColor.map((f) => f.id)).toEqual(['f2', 'f3', 'f1', 'f4']);

      // Edge case: không phải mảng
      expect(
        sortFoldersAppleStyle(null as unknown as NotebookFolder[], 'name')
      ).toEqual([]);
    });

    it('clampContextMenuPosition luôn giữ menu gọn trong viewport kể cả góc (1400, 900) và giá trị lỗi', () => {
      // Giữa màn hình -> giữ nguyên
      expect(clampContextMenuPosition(300, 200, 248, 360, 1440, 900)).toEqual({
        left: 300,
        top: 200,
      });

      // Sát góc dưới-phải (1400, 900) trên viewport 1440x900
      const bottomRight = clampContextMenuPosition(
        1400,
        900,
        248,
        360,
        1440,
        900
      );
      expect(bottomRight.left).toBeGreaterThanOrEqual(8);
      expect(bottomRight.top).toBeGreaterThanOrEqual(8);
      expect(bottomRight.left + 248 + 8).toBeLessThanOrEqual(1440);
      expect(bottomRight.top + 360 + 8).toBeLessThanOrEqual(900);

      // Tọa độ âm -> kẹp tối thiểu >= 8
      const negative = clampContextMenuPosition(-100, -50, 248, 360, 1280, 800);
      expect(negative).toEqual({ left: 8, top: 8 });

      // Viewport quá nhỏ hơn cả kích thước menu -> vẫn >= 8, không âm
      const tinyViewport = clampContextMenuPosition(
        180,
        180,
        248,
        360,
        200,
        200
      );
      expect(tinyViewport.left).toBe(8);
      expect(tinyViewport.top).toBe(8);

      // Giá trị NaN / Infinity -> không trả NaN
      const nonFinite = clampContextMenuPosition(
        Number.NaN,
        Number.POSITIVE_INFINITY,
        248,
        360,
        1280,
        800
      );
      expect(Number.isFinite(nonFinite.left)).toBe(true);
      expect(Number.isFinite(nonFinite.top)).toBe(true);
      expect(nonFinite.left).toBeGreaterThanOrEqual(8);
      expect(nonFinite.top).toBeGreaterThanOrEqual(8);
    });

    it('reparentChildrenOnDelete nâng cấp thư mục con lên ông nội khi xóa thư mục trung gian và lên gốc khi xóa thư mục gốc', () => {
      const a = makeFolder({ id: 'fld_a', name: 'A' });
      const b = makeFolder({ id: 'fld_b', name: 'B', parentId: 'fld_a' });
      const c = makeFolder({ id: 'fld_c', name: 'C', parentId: 'fld_b' });
      const d = makeFolder({ id: 'fld_d', name: 'D', parentId: 'fld_b' });

      // Xóa trung gian B -> C và D được nâng lên parentId = A
      const afterDeleteB = reparentChildrenOnDelete([a, b, c, d], 'fld_b');
      expect(afterDeleteB.map((f) => f.id)).toEqual(['fld_a', 'fld_c', 'fld_d']);
      expect(afterDeleteB.find((f) => f.id === 'fld_c')?.parentId).toBe('fld_a');
      expect(afterDeleteB.find((f) => f.id === 'fld_d')?.parentId).toBe('fld_a');

      // Xóa thư mục gốc A -> C và D được đưa lên gốc (không còn parentId)
      const afterDeleteA = reparentChildrenOnDelete(afterDeleteB, 'fld_a');
      expect(afterDeleteA.map((f) => f.id)).toEqual(['fld_c', 'fld_d']);
      expect(afterDeleteA[0].parentId).toBeUndefined();
      expect(afterDeleteA[1].parentId).toBeUndefined();

      // Xóa ID không tồn tại -> giữ nguyên danh sách
      expect(reparentChildrenOnDelete([a, b], 'fld_not_found')).toHaveLength(2);
      // Không phải mảng -> []
      expect(
        reparentChildrenOnDelete(null as unknown as NotebookFolder[], 'fld_a')
      ).toEqual([]);
    });

    it('sanitizeFolders bảo toàn optional fields hợp lệ, phá chu trình và gỡ orphan parentId', () => {
      const raw = [
        {
          id: 'fld_root',
          name: 'Gốc',
          color: APPLE_FINDER_BLUE,
          createdAt: 1700000000000,
          updatedAt: 1700000000000,
          icon: 'math',
          sortOrder: 'starred',
        },
        {
          id: 'fld_child',
          name: 'Con hợp lệ',
          color: '#15803D',
          parentId: 'fld_root',
          icon: 'invalid-icon',
          sortOrder: 'invalid-sort',
        },
        {
          id: 'fld_orphan',
          name: 'Mồ côi',
          color: '#EA580C',
          parentId: 'fld_nonexistent',
        },
        {
          id: 'fld_cyc1',
          name: 'Cyc 1',
          color: '#4338CA',
          parentId: 'fld_cyc2',
        },
        {
          id: 'fld_cyc2',
          name: 'Cyc 2',
          color: '#BE185D',
          parentId: 'fld_cyc1',
        },
      ];

      const cleaned = sanitizeFolders(raw);
      expect(cleaned).toHaveLength(5);

      const root = cleaned.find((f) => f.id === 'fld_root')!;
      expect(root.icon).toBe('math');
      expect(root.sortOrder).toBe('starred');
      expect('parentId' in root).toBe(false);

      const child = cleaned.find((f) => f.id === 'fld_child')!;
      expect(child.parentId).toBe('fld_root');
      expect('icon' in child).toBe(false);
      expect('sortOrder' in child).toBe(false);

      const orphan = cleaned.find((f) => f.id === 'fld_orphan')!;
      expect(orphan.parentId).toBeUndefined();

      // Chu trình cyc1 <-> cyc2 phải bị phá (ít nhất 1 node không còn parentId)
      const cyc1 = cleaned.find((f) => f.id === 'fld_cyc1')!;
      const cyc2 = cleaned.find((f) => f.id === 'fld_cyc2')!;
      expect(Boolean(cyc1.parentId && cyc2.parentId)).toBe(false);
    });
  });

  describe('2. Component AppleFolderIcon.tsx', () => {
    let container: HTMLDivElement;
    let root: Root | null = null;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
    });

    afterEach(() => {
      if (root) {
        act(() => {
          root?.unmount();
        });
        root = null;
      }
      container.remove();
    });

    it('render đầy đủ SVG 3D macOS Folder cho cả 6 biểu tượng in chìm và không trùng lặp gradient/filter ID', () => {
      const icons: FolderIconType[] = [...FOLDER_ICON_OPTIONS];
      root = createRoot(container);
      act(() => {
        root!.render(
          <div>
            {icons.map((icon, idx) => (
              <AppleFolderIcon
                key={icon}
                color={APPLE_FOLDER_COLOR_OPTIONS[idx]}
                icon={icon}
                size={60}
                isOpen={idx === 1}
              />
            ))}
          </div>
        );
      });

      const svgs = Array.from(container.querySelectorAll('svg'));
      expect(svgs).toHaveLength(6);

      for (let i = 0; i < icons.length; i++) {
        const svg = svgs[i];
        expect(svg.getAttribute('viewBox')).toBe('0 0 64 54');
        expect(svg.getAttribute('aria-hidden')).toBe('true');
        expect(svg.getAttribute('data-folder-icon')).toBe(icons[i]);
        expect(svg.getAttribute('data-folder-color')).toBe(
          APPLE_FOLDER_COLOR_OPTIONS[i]
        );
      }

      // Default icon không có glyph in chìm (chỉ 2 path tai sau + nắp trước)
      expect(svgs[0].querySelectorAll('path').length).toBe(2);
      // 5 biểu tượng còn lại đều có thêm path biểu tượng in chìm
      for (let i = 1; i < icons.length; i++) {
        expect(svgs[i].querySelectorAll('path').length).toBeGreaterThan(2);
      }

      // Trạng thái isOpen={true} (index 1) có mép giấy trắng #FFFDF8
      expect(svgs[1].querySelector('rect[fill="#FFFDF8"]')).not.toBeNull();
      expect(svgs[0].querySelector('rect[fill="#FFFDF8"]')).toBeNull();

      // Toàn bộ linearGradient & filter ID phải độc nhất tuyệt đối
      const gradIds = Array.from(
        container.querySelectorAll('linearGradient')
      ).map((el) => el.getAttribute('id'));
      expect(gradIds).toHaveLength(12); // 2 gradients x 6 icons
      expect(new Set(gradIds).size).toBe(12);

      const filterIds = Array.from(container.querySelectorAll('filter')).map(
        (el) => el.getAttribute('id')
      );
      expect(filterIds).toHaveLength(6);
      expect(new Set(filterIds).size).toBe(6);
    });

    it('fallback màu an toàn về #38BDF8 khi truyền màu không hợp lệ', () => {
      root = createRoot(container);
      act(() => {
        root!.render(<AppleFolderIcon color="not-a-color" />);
      });
      const svg = container.querySelector('svg');
      expect(svg?.getAttribute('data-folder-color')).toBe('#38BDF8');
      expect(svg?.getAttribute('data-folder-icon')).toBe('default');
    });
  });

  describe('3. UI Menu chuột phải macOS, Bảng 3 câu hỏi & Finder View trong WaitingLounge', () => {
    let container: HTMLDivElement;
    let root: Root | null = null;

    beforeEach(() => {
      localStorage.clear();
      container = document.createElement('div');
      document.body.appendChild(container);
    });

    afterEach(() => {
      if (root) {
        act(() => {
          root?.unmount();
        });
        root = null;
      }
      container.remove();
      vi.restoreAllMocks();
    });

    function renderLounge(
      props: Partial<React.ComponentProps<typeof WaitingLounge>> = {}
    ) {
      root = createRoot(container);
      const defaultProps: React.ComponentProps<typeof WaitingLounge> = {
        notebooks: [],
        folders: [],
        lang: 'vi',
        storageMode: 'indexeddb',
        visionReady: false,
        importProgress: null,
        onChangeLang: vi.fn(),
        onCreateBlankNotebook: vi.fn(),
        onCreateSampleNotebook: vi.fn(),
        onImportFiles: vi.fn(),
        onOpenNotebook: vi.fn(),
        onToggleStar: vi.fn(),
        onRenameNotebook: vi.fn(),
        onDuplicateNotebook: vi.fn(),
        onQuickExportWord: vi.fn(),
        onDeleteNotebook: vi.fn(),
        onOpenSettings: vi.fn(),
        onCreateFolder: vi.fn(),
        onUpdateFolder: vi.fn(),
        onDeleteFolder: vi.fn(),
        onMoveNotebookToFolder: vi.fn(),
        ...props,
      };
      act(() => {
        root!.render(<WaitingLounge {...defaultProps} />);
      });
      return defaultProps;
    }

    it('chuột phải lên Phòng chờ mở menu Apple macOS, Esc và click ngoài đóng menu, không chặn input', () => {
      const props = renderLounge();
      const loungeRoot = container.querySelector('.lounge-root')!;
      expect(
        container.querySelector('[data-testid="lounge-context-menu"]')
      ).toBeNull();

      // Chuột phải lên vùng trống Phòng chờ
      act(() => {
        dispatchContextMenu(loungeRoot, 320, 220);
      });

      const menu = container.querySelector(
        '[data-testid="lounge-context-menu"]'
      ) as HTMLElement | null;
      expect(menu).not.toBeNull();
      expect(menu!.textContent).toContain('Tạo thư mục mới...');
      expect(menu!.textContent).toContain('Tạo sổ mới tại đây');
      expect(menu!.textContent).toContain('Sắp xếp thư mục theo');
      expect(menu!.textContent).toContain('Kiểu hiển thị thư mục');

      // Nhấn Escape -> đóng menu
      act(() => {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });
      expect(
        container.querySelector('[data-testid="lounge-context-menu"]')
      ).toBeNull();

      // Mở lại -> bấm "Tạo sổ mới tại đây" gọi onCreateBlankNotebook
      act(() => {
        dispatchContextMenu(loungeRoot, 200, 150);
      });
      const newNbItem = Array.from(
        container.querySelectorAll('[data-testid="lounge-context-menu"] button')
      ).find((b) => b.textContent?.includes('Tạo sổ mới tại đây')) as
        | HTMLButtonElement
        | undefined;
      expect(newNbItem).toBeDefined();
      act(() => {
        newNbItem!.click();
      });
      expect(props.onCreateBlankNotebook).toHaveBeenCalledTimes(1);
      expect(
        container.querySelector('[data-testid="lounge-context-menu"]')
      ).toBeNull();

      // Mở lại -> mousedown bên ngoài đóng menu
      act(() => {
        dispatchContextMenu(loungeRoot, 200, 150);
      });
      expect(
        container.querySelector('[data-testid="lounge-context-menu"]')
      ).not.toBeNull();
      act(() => {
        document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      });
      expect(
        container.querySelector('[data-testid="lounge-context-menu"]')
      ).toBeNull();

      // Edge case: chuột phải trên ô input tìm kiếm KHÔNG bật menu tùy chỉnh
      const searchInput = container.querySelector('.lounge-search-input')!;
      act(() => {
        dispatchContextMenu(searchInput, 100, 30);
      });
      expect(
        container.querySelector('[data-testid="lounge-context-menu"]')
      ).toBeNull();
    });

    it('bấm Tạo thư mục mới từ menu chuột phải mở Modal 3 câu hỏi + Live Preview và chặn submit tên rỗng', () => {
      const onCreateFolder = vi.fn();
      renderLounge({ onCreateFolder });
      const loungeRoot = container.querySelector('.lounge-root')!;

      act(() => {
        dispatchContextMenu(loungeRoot, 300, 200);
      });

      const newFolderItem = Array.from(
        container.querySelectorAll('[data-testid="lounge-context-menu"] button')
      ).find((b) => b.textContent?.includes('Tạo thư mục mới')) as
        | HTMLButtonElement
        | undefined;
      expect(newFolderItem).toBeDefined();

      act(() => {
        newFolderItem!.click();
      });

      const modal = container.querySelector(
        '[data-testid="folder-modal"]'
      ) as HTMLElement | null;
      expect(modal).not.toBeNull();
      expect(modal!.textContent).toContain('1. Tên gì?');
      expect(modal!.textContent).toContain('2. Ở đâu?');
      expect(modal!.textContent).toContain('3. Như thế nào?');

      const preview = modal!.querySelector(
        '[data-testid="folder-preview-card"]'
      )!;
      expect(preview).not.toBeNull();
      expect(preview.textContent).toContain('Thư mục chưa đặt tên');
      expect(preview.querySelector('svg')?.getAttribute('data-folder-color')).toBe(
        APPLE_FINDER_BLUE
      );

      // Failure case: submit tên rỗng
      const submitBtn = modal!.querySelector(
        '[data-testid="folder-submit-btn"]'
      ) as HTMLButtonElement;
      act(() => {
        submitBtn.click();
      });
      expect(modal!.textContent).toContain('Vui lòng nhập tên thư mục.');
      expect(onCreateFolder).not.toHaveBeenCalled();

      // Nhập tên, chọn biểu tượng math và sắp xếp starred -> Live Preview cập nhật ngay
      const nameInput = modal!.querySelector(
        '[data-testid="folder-name-input"]'
      ) as HTMLInputElement;
      const mathIconBtn = modal!.querySelector(
        'button[data-folder-icon-opt="math"]'
      ) as HTMLButtonElement;
      const starredSortBtn = modal!.querySelector(
        'button[data-folder-sort-opt="starred"]'
      ) as HTMLButtonElement;

      act(() => {
        setNativeInputValue(nameInput, 'Giải tích 1');
        mathIconBtn.click();
        starredSortBtn.click();
      });

      expect(preview.textContent).toContain('Giải tích 1');
      expect(preview.querySelector('svg')?.getAttribute('data-folder-icon')).toBe(
        'math'
      );

      act(() => {
        submitBtn.click();
      });
      expect(onCreateFolder).toHaveBeenCalledWith(
        'Giải tích 1',
        APPLE_FINDER_BLUE,
        {
          parentId: null,
          icon: 'math',
          sortOrder: 'starred',
        }
      );
    });

    it('chuyển đổi chế độ Biểu tượng Apple <-> Danh sách và sắp xếp thư mục kiểu Finder chính xác', () => {
      const f1 = makeFolder({
        id: 'fld_1',
        name: 'Vật lý 2',
        color: FOLDER_COLOR_PRESETS[0],
        updatedAt: 1000,
      });
      const f2 = makeFolder({
        id: 'fld_2',
        name: 'Giải tích 1',
        color: APPLE_FINDER_BLUE,
        updatedAt: 3000,
      });
      const f3 = makeFolder({
        id: 'fld_3',
        name: 'Hóa đại cương',
        color: FOLDER_COLOR_PRESETS[1],
        updatedAt: 2000,
      });

      const notebooks = [
        makeMockSummary('nb_1', 'Sổ 1', 'fld_1'),
        makeMockSummary('nb_2', 'Sổ 2', 'fld_1'),
        makeMockSummary('nb_3', 'Sổ 3', 'fld_3'),
      ];

      renderLounge({ folders: [f1, f2, f3], notebooks });

      // Mặc định ở chế độ Biểu tượng Apple (Icons Grid)
      expect(container.querySelector('.finder-icons-grid')).not.toBeNull();
      expect(container.querySelector('.finder-list-view')).toBeNull();

      const getRenderedOrder = () =>
        Array.from(
          container.querySelectorAll(
            '.finder-icons-grid [data-folder-tab], .finder-list-view [data-folder-tab]'
          )
        ).map((el) => el.getAttribute('data-folder-tab'));

      // Mặc định sắp xếp theo name: Giải tích 1 -> Hóa đại cương -> Vật lý 2
      expect(getRenderedOrder()).toEqual(['fld_2', 'fld_3', 'fld_1']);

      // Đổi sang chế độ Danh sách (List View)
      const listBtn = container.querySelector(
        '[data-testid="folder-view-list"]'
      ) as HTMLButtonElement;
      act(() => {
        listBtn.click();
      });
      expect(container.querySelector('.finder-list-view')).not.toBeNull();
      expect(container.querySelector('.finder-icons-grid')).toBeNull();
      expect(localStorage.getItem('kemnote_folder_view_v1')).toBe('list');

      // Sắp xếp theo Số lượng sổ (count): fld_1 (2) -> fld_3 (1) -> fld_2 (0)
      const sortSelect = container.querySelector(
        '[data-testid="folder-sort-select"]'
      ) as HTMLSelectElement;
      act(() => {
        setNativeSelectValue(sortSelect, 'count');
      });
      expect(getRenderedOrder()).toEqual(['fld_1', 'fld_3', 'fld_2']);

      // Sắp xếp theo Mới nhất (updated): fld_2 (3000) -> fld_3 (2000) -> fld_1 (1000)
      act(() => {
        setNativeSelectValue(sortSelect, 'updated');
      });
      expect(getRenderedOrder()).toEqual(['fld_2', 'fld_3', 'fld_1']);

      // Sắp xếp theo Màu thẻ (color): fld_2 (#38BDF8) -> fld_1 (#EA580C) -> fld_3 (#15803D)
      act(() => {
        setNativeSelectValue(sortSelect, 'color');
      });
      expect(getRenderedOrder()).toEqual(['fld_2', 'fld_1', 'fld_3']);

      // Chuyển lại sang chế độ Biểu tượng Apple
      const iconsBtn = container.querySelector(
        '[data-testid="folder-view-icons"]'
      ) as HTMLButtonElement;
      act(() => {
        iconsBtn.click();
      });
      expect(container.querySelector('.finder-icons-grid')).not.toBeNull();
      expect(localStorage.getItem('kemnote_folder_view_v1')).toBe('icons');
    });

    it('kéo-thả sổ lên Breadcrumb Path Bar gọi đúng onMoveNotebookToFolder mà không bật dropzone nhập file', () => {
      const parent = makeFolder({ id: 'fld_parent', name: 'Giải tích 1' });
      const child = makeFolder({
        id: 'fld_child',
        name: 'Chương 1',
        parentId: 'fld_parent',
      });
      const nb = makeMockSummary('nb_drag_1', 'Sổ bài tập', 'fld_child');
      const onMoveNotebookToFolder = vi.fn();

      renderLounge({
        folders: [parent, child],
        notebooks: [nb],
        selectedFolderId: 'fld_child',
        onMoveNotebookToFolder,
      });

      const breadcrumbs = container.querySelector(
        '[data-testid="folder-breadcrumbs"]'
      )!;
      expect(breadcrumbs).not.toBeNull();

      const parentCrumb = breadcrumbs.querySelector(
        '[data-breadcrumb-id="fld_parent"]'
      )!;
      const rootCrumb = breadcrumbs.querySelector('[data-breadcrumb-id="root"]')!;

      // Kéo sổ thả lên Breadcrumb thư mục cha
      act(() => {
        parentCrumb.dispatchEvent(
          createDragEvent('dragover', {
            'application/x-kemnote-notebook-id': 'nb_drag_1',
          })
        );
      });
      expect(container.querySelector('.drop-overlay')).toBeNull();

      act(() => {
        parentCrumb.dispatchEvent(
          createDragEvent('drop', {
            'application/x-kemnote-notebook-id': 'nb_drag_1',
          })
        );
      });
      expect(onMoveNotebookToFolder).toHaveBeenCalledWith(
        'nb_drag_1',
        'fld_parent'
      );

      // Kéo sổ thả lên Breadcrumb Phòng chờ (root) -> folderId = null
      act(() => {
        rootCrumb.dispatchEvent(
          createDragEvent('drop', {
            'application/x-kemnote-notebook-id': 'nb_drag_1',
          })
        );
      });
      expect(onMoveNotebookToFolder).toHaveBeenCalledWith('nb_drag_1', null);
    });
  });

  describe('4. Tích hợp End-to-End với App.tsx: Thư mục lồng nhau, Breadcrumb & Xóa thư mục cha an toàn', () => {
    let container: HTMLDivElement;
    let root: Root | null = null;

    beforeEach(async () => {
      localStorage.clear();
      const existing = await listNotebooks();
      for (const nb of existing) {
        await deleteNotebook(nb.id);
      }
      await saveFolders([]);
      localStorage.clear();

      container = document.createElement('div');
      document.body.appendChild(container);
    });

    afterEach(async () => {
      if (root) {
        act(() => {
          root?.unmount();
        });
        root = null;
      }
      container.remove();
      vi.restoreAllMocks();
    });

    it('tạo thư mục cha "Giải tích 1" -> chuột phải tạo thư mục con "Chương 1" (math + #38BDF8) -> mở sâu hiện Breadcrumb & chặn vòng lặp khi sửa', async () => {
      root = createRoot(container);
      act(() => {
        root!.render(<App />);
      });
      await flushAsyncUi();

      // 1) Chuột phải Phòng chờ -> Tạo thư mục cha "Giải tích 1"
      const loungeRoot = container.querySelector('.lounge-root')!;
      act(() => {
        dispatchContextMenu(loungeRoot, 280, 180);
      });
      const ctxNewFolder = Array.from(
        container.querySelectorAll('[data-testid="lounge-context-menu"] button')
      ).find((b) => b.textContent?.includes('Tạo thư mục mới')) as
        | HTMLButtonElement
        | undefined;
      expect(ctxNewFolder).toBeDefined();
      act(() => {
        ctxNewFolder!.click();
      });

      const nameInput1 = container.querySelector(
        '[data-testid="folder-name-input"]'
      ) as HTMLInputElement;
      const submitBtn1 = container.querySelector(
        '[data-testid="folder-submit-btn"]'
      ) as HTMLButtonElement;
      act(() => {
        setNativeInputValue(nameInput1, 'Giải tích 1');
      });
      act(() => {
        submitBtn1.click();
      });
      await flushAsyncUi();

      const savedAfterParent = await listFolders();
      expect(savedAfterParent).toHaveLength(1);
      const parentFolder = savedAfterParent[0];
      expect(parentFolder.name).toBe('Giải tích 1');

      // 2) Chuột phải trực tiếp lên thẻ thư mục "Giải tích 1" -> "Tạo thư mục con bên trong..."
      const parentTile = container.querySelector(
        `[data-testid="folder-chip-${parentFolder.id}"]`
      )!;
      expect(parentTile).not.toBeNull();

      act(() => {
        dispatchContextMenu(parentTile, 300, 260);
      });

      const folderMenu = container.querySelector(
        '[data-testid="lounge-context-menu"]'
      )!;
      expect(folderMenu.textContent).toContain('Mở thư mục');
      expect(folderMenu.textContent).toContain('Tạo thư mục con bên trong...');

      const newSubBtn = Array.from(folderMenu.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Tạo thư mục con bên trong')
      ) as HTMLButtonElement;
      act(() => {
        newSubBtn.click();
      });

      // Kiểm chứng mục "2. Ở đâu?" đã tự chọn sẵn "Giải tích 1"
      const parentSelect = container.querySelector(
        '[data-testid="folder-parent-select"]'
      ) as HTMLSelectElement;
      expect(parentSelect.value).toBe(parentFolder.id);

      // Nhập "Chương 1", chọn biểu tượng math và màu Xanh Finder #38BDF8
      const nameInput2 = container.querySelector(
        '[data-testid="folder-name-input"]'
      ) as HTMLInputElement;
      const mathBtn = container.querySelector(
        'button[data-folder-icon-opt="math"]'
      ) as HTMLButtonElement;
      const finderBlueBtn = container.querySelector(
        `button[data-color="${APPLE_FINDER_BLUE}"]`
      ) as HTMLButtonElement;
      const submitBtn2 = container.querySelector(
        '[data-testid="folder-submit-btn"]'
      ) as HTMLButtonElement;

      act(() => {
        setNativeInputValue(nameInput2, 'Chương 1');
        mathBtn.click();
        finderBlueBtn.click();
      });
      act(() => {
        submitBtn2.click();
      });
      await flushAsyncUi();

      const savedAfterChild = await listFolders();
      expect(savedAfterChild).toHaveLength(2);
      const childFolder = savedAfterChild.find((f) => f.name === 'Chương 1')!;
      expect(childFolder).toBeDefined();
      expect(childFolder.parentId).toBe(parentFolder.id);
      expect(childFolder.icon).toBe('math');
      expect(childFolder.color).toBe(APPLE_FINDER_BLUE);

      // 3) Kiểm chứng chống vòng lặp cha-con khi sửa thư mục cha "Giải tích 1"
      const editParentBtn = container.querySelector(
        `[data-testid="folder-edit-${parentFolder.id}"]`
      ) as HTMLButtonElement;
      act(() => {
        editParentBtn.click();
      });
      const editParentSelect = container.querySelector(
        '[data-testid="folder-parent-select"]'
      ) as HTMLSelectElement;
      const optionValues = Array.from(editParentSelect.options).map(
        (o) => o.value
      );
      expect(optionValues).toContain('');
      expect(optionValues).not.toContain(parentFolder.id);
      expect(optionValues).not.toContain(childFolder.id);

      // Đóng modal sửa
      const cancelBtn = container.querySelector(
        '[data-testid="folder-modal"] .modal-footer button[type="button"]'
      ) as HTMLButtonElement;
      expect(cancelBtn).not.toBeNull();
      act(() => {
        cancelBtn.click();
      });

      // 4) Mở sâu vào "Giải tích 1" (double-click) rồi chọn "Chương 1" -> kiểm chứng Breadcrumb Path Bar
      act(() => {
        parentTile.dispatchEvent(
          new MouseEvent('dblclick', { bubbles: true, cancelable: true })
        );
      });
      await flushAsyncUi();

      const childTile = container.querySelector(
        `[data-testid="folder-chip-${childFolder.id}"]`
      ) as HTMLElement | null;
      expect(childTile).not.toBeNull();
      expect(
        childTile!
          .querySelector('svg[data-folder-icon]')
          ?.getAttribute('data-folder-icon')
      ).toBe('math');

      act(() => {
        childTile!.click();
      });
      await flushAsyncUi();

      const breadcrumbs = container.querySelector(
        '[data-testid="folder-breadcrumbs"]'
      )!;
      expect(breadcrumbs).not.toBeNull();
      expect(breadcrumbs.textContent).toContain('Phòng chờ');
      expect(breadcrumbs.textContent).toContain('Giải tích 1');
      expect(breadcrumbs.textContent).toContain('Chương 1');
    });

    it('xóa thư mục cha an toàn: thư mục con được đẩy lên cấp ngoài cùng và sổ chuyển về Chưa phân loại, không mất dữ liệu', async () => {
      const parent = createFolderObject('Giải tích 1', APPLE_FINDER_BLUE, {
        icon: 'math',
      });
      const child = createFolderObject('Chương 1', '#15803D', {
        parentId: parent.id,
        icon: 'book',
      });
      await saveFolders([parent, child]);

      const nbInParent = makeMockNotebook(
        'nb_in_parent',
        'Bài tập tuần 1',
        parent.id
      );
      await saveNotebook(nbInParent);

      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);

      root = createRoot(container);
      act(() => {
        root!.render(<App />);
      });
      await flushAsyncUi();

      // Xác nhận ban đầu ở cấp gốc chỉ hiển thị thư mục cha "Giải tích 1"
      expect(
        container.querySelector(`[data-testid="folder-chip-${parent.id}"]`)
      ).not.toBeNull();
      expect(
        container.querySelector(`[data-testid="folder-chip-${child.id}"]`)
      ).toBeNull();

      // Bấm xóa thư mục cha "Giải tích 1"
      const deleteParentBtn = container.querySelector(
        `[data-testid="folder-delete-${parent.id}"]`
      ) as HTMLButtonElement;
      act(() => {
        deleteParentBtn.click();
      });
      await flushAsyncUi();

      // Phải hiển thị cảnh báo có thư mục con
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(confirmSpy.mock.calls[0][0]).toContain('1 thư mục con');

      // Kiểm chứng dữ liệu lưu trữ: cha bị xóa, con lên gốc (parentId undefined)
      const remainingFolders = await listFolders();
      expect(remainingFolders).toHaveLength(1);
      expect(remainingFolders[0].id).toBe(child.id);
      expect(remainingFolders[0].parentId).toBeUndefined();

      // Thư mục con giờ hiển thị ngay ở cấp ngoài cùng trên UI
      expect(
        container.querySelector(`[data-testid="folder-chip-${child.id}"]`)
      ).not.toBeNull();

      // Sổ bên trong KHÔNG bị mất mà chuyển về Chưa phân loại (folderId: null)
      const remainingNotebooks = await listNotebooks();
      expect(remainingNotebooks).toHaveLength(1);
      expect(remainingNotebooks[0].id).toBe('nb_in_parent');
      expect(remainingNotebooks[0].folderId).toBeNull();

      // Click tab Chưa phân loại -> vẫn thấy "Bài tập tuần 1"
      const unfiledBtn = container.querySelector(
        '[data-testid="folder-chip-unfiled"]'
      ) as HTMLButtonElement;
      act(() => {
        unfiledBtn.click();
      });
      await flushAsyncUi();
      expect(container.textContent).toContain('Bài tập tuần 1');
    });
  });
});
