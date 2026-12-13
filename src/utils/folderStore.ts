import type {
  FolderIconType,
  FolderListSortBy,
  FolderSortPreference,
  NotebookFolder,
  NotebookSummary,
} from '../types/notebook';
import {
  generateId,
  naturalCompareStrings,
  normalizeVietnameseText,
  sanitizeStorageId,
} from './id';

export const FOLDERS_STORAGE_KEY = 'kemnote_folders_v1';
export const MAX_FOLDER_NAME_LENGTH = 60;

export const FOLDER_COLOR_PRESETS = [
  '#EA580C', // Cam San Hô
  '#15803D', // Xanh Matcha
  '#4338CA', // Chàm Cổ Điển
  '#BE185D', // Hồng Quả Mọng
  '#B45309', // Hổ Phách Ấm
  '#0284C7', // Xanh Biển Học Tập
] as const;

export const APPLE_FINDER_BLUE = '#38BDF8' as const;

export const APPLE_FOLDER_COLOR_OPTIONS = [
  APPLE_FINDER_BLUE, // Xanh Apple Finder kinh điển
  ...FOLDER_COLOR_PRESETS,
] as const;

export const FOLDER_ICON_OPTIONS: readonly FolderIconType[] = [
  'default',
  'book',
  'math',
  'star',
  'code',
  'lab',
] as const;

export const FOLDER_SORT_OPTIONS: readonly FolderSortPreference[] = [
  'updated',
  'title',
  'starred',
] as const;

export type FolderColorPreset = (typeof FOLDER_COLOR_PRESETS)[number];
export type FolderFilterId = 'all' | 'unfiled' | string;

export interface FolderNotebookCounts {
  all: number;
  unfiled: number;
  byFolder: Record<string, number>;
}

export interface FolderMutationOptions {
  parentId?: string | null;
  icon?: FolderIconType;
  sortOrder?: FolderSortPreference;
}

export interface ContextMenuPosition {
  left: number;
  top: number;
}

/**
 * Kiểm tra mã màu hex 6 ký tự hợp lệ (#RRGGBB).
 */
export function isValidFolderColor(color: unknown): color is string {
  return typeof color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(color);
}

/**
 * Kiểm tra biểu tượng in chìm hợp lệ của thư mục Apple Finder.
 */
export function isValidFolderIcon(icon: unknown): icon is FolderIconType {
  return (
    typeof icon === 'string' &&
    (FOLDER_ICON_OPTIONS as readonly string[]).includes(icon)
  );
}

/**
 * Kiểm tra tùy chọn sắp xếp mặc định bên trong thư mục.
 */
export function isValidFolderSortPreference(
  sortOrder: unknown
): sortOrder is FolderSortPreference {
  return (
    typeof sortOrder === 'string' &&
    (FOLDER_SORT_OPTIONS as readonly string[]).includes(sortOrder)
  );
}

/**
 * Tạo đối tượng thư mục mới với tên đã chuẩn hóa NFC, cắt độ dài tối đa và màu hợp lệ.
 * Tương thích ngược 100%: chỉ gán các trường optional khi options thực sự được truyền.
 */
export function createFolderObject(
  name: string,
  color?: string,
  options?: FolderMutationOptions
): NotebookFolder {
  const cleanedName = normalizeVietnameseText(typeof name === 'string' ? name : '').trim();
  if (cleanedName.length === 0) {
    throw new Error('Folder name cannot be empty');
  }
  const finalName = cleanedName.slice(0, MAX_FOLDER_NAME_LENGTH);
  const finalColor = isValidFolderColor(color)
    ? color.toUpperCase()
    : FOLDER_COLOR_PRESETS[0];
  const now = Date.now();
  const folder: NotebookFolder = {
    id: generateId('fld'),
    name: finalName,
    color: finalColor,
    createdAt: now,
    updatedAt: now,
  };

  if (options) {
    if (typeof options.parentId === 'string') {
      const safeParentId = sanitizeStorageId(options.parentId);
      if (safeParentId && safeParentId !== folder.id) {
        folder.parentId = safeParentId;
      }
    } else if (options.parentId === null) {
      folder.parentId = null;
    }

    if (isValidFolderIcon(options.icon)) {
      folder.icon = options.icon;
    }

    if (isValidFolderSortPreference(options.sortOrder)) {
      folder.sortOrder = options.sortOrder;
    }
  }

  return folder;
}

/**
 * Chuẩn hóa và lọc sạch danh sách thư mục từ nguồn lưu trữ không tin cậy.
 * Tương thích ngược 100%: không tự chèn thêm optional fields nếu dữ liệu gốc không có,
 * đồng thời gỡ bỏ parentId mồ côi và phá vỡ mọi chu trình cha-con.
 */
export function sanitizeFolders(raw: unknown): NotebookFolder[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const seenIds = new Set<string>();
  const result: NotebookFolder[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    const rec = item as Record<string, unknown>;
    const safeId = sanitizeStorageId(String(rec.id ?? ''));
    if (!safeId || seenIds.has(safeId)) {
      continue;
    }

    const cleanName = normalizeVietnameseText(String(rec.name ?? ''))
      .trim()
      .slice(0, MAX_FOLDER_NAME_LENGTH);
    if (!cleanName) {
      continue;
    }

    const cleanColor = isValidFolderColor(rec.color)
      ? rec.color.toUpperCase()
      : FOLDER_COLOR_PRESETS[0];

    const createdAt =
      typeof rec.createdAt === 'number' &&
      Number.isFinite(rec.createdAt) &&
      rec.createdAt > 0
        ? rec.createdAt
        : Date.now();

    const updatedAt =
      typeof rec.updatedAt === 'number' &&
      Number.isFinite(rec.updatedAt) &&
      rec.updatedAt > 0
        ? rec.updatedAt
        : createdAt;

    seenIds.add(safeId);

    const folder: NotebookFolder = {
      id: safeId,
      name: cleanName,
      color: cleanColor,
      createdAt,
      updatedAt,
    };

    if (typeof rec.parentId === 'string') {
      const safeParentId = sanitizeStorageId(rec.parentId);
      if (safeParentId && safeParentId !== safeId) {
        folder.parentId = safeParentId;
      }
    }

    if (isValidFolderIcon(rec.icon)) {
      folder.icon = rec.icon;
    }

    if (isValidFolderSortPreference(rec.sortOrder)) {
      folder.sortOrder = rec.sortOrder;
    }

    result.push(folder);
  }

  // Hậu kiểm toàn vẹn đồ thị cha-con: gỡ orphan parent & phá vỡ chu trình
  const folderById = new Map(result.map((f) => [f.id, f]));
  for (const folder of result) {
    if (!folder.parentId) continue;

    if (!folderById.has(folder.parentId) || folder.parentId === folder.id) {
      delete folder.parentId;
      continue;
    }

    const visited = new Set<string>([folder.id]);
    let cursor: string | null | undefined = folder.parentId;
    let hasCycle = false;

    while (cursor) {
      if (visited.has(cursor)) {
        hasCycle = true;
        break;
      }
      visited.add(cursor);
      cursor = folderById.get(cursor)?.parentId ?? null;
    }

    if (hasCycle) {
      delete folder.parentId;
    }
  }

  return result;
}

/**
 * Truy vết chuỗi đường dẫn (Breadcrumb) từ thư mục gốc đến folderId hiện tại.
 * Bảo vệ chống vòng lặp vô hạn bằng visited Set.
 */
export function getFolderBreadcrumbs(
  folders: NotebookFolder[],
  folderId: string | null | undefined
): NotebookFolder[] {
  if (!Array.isArray(folders) || !folderId) {
    return [];
  }

  const map = new Map(folders.map((f) => [f.id, f]));
  const chain: NotebookFolder[] = [];
  const visited = new Set<string>();
  let currentId: string | null | undefined = folderId;

  while (currentId && !visited.has(currentId)) {
    const node = map.get(currentId);
    if (!node) break;
    visited.add(node.id);
    chain.unshift(node);
    currentId = node.parentId ?? null;
  }

  return chain;
}

/**
 * Lấy danh sách thư mục con trực tiếp của parentId.
 * Khi parentId là null/rỗng, trả về các thư mục cấp gốc (bao gồm cả thư mục có parentId mồ côi để không bao giờ bị ẩn).
 */
export function getChildFolders(
  folders: NotebookFolder[],
  parentId: string | null | undefined
): NotebookFolder[] {
  if (!Array.isArray(folders)) {
    return [];
  }

  const normalizedParent =
    typeof parentId === 'string' && parentId.trim().length > 0 ? parentId : null;

  if (normalizedParent === null) {
    const validIds = new Set(folders.map((f) => f.id));
    return folders.filter(
      (f) =>
        !f.parentId ||
        f.parentId === f.id ||
        !validIds.has(f.parentId)
    );
  }

  return folders.filter(
    (f) => f.parentId === normalizedParent && f.id !== normalizedParent
  );
}

/**
 * Kiểm tra candidateParentId có phải là chính folderId hoặc là con/cháu của folderId hay không.
 * Dùng để chặn vòng lặp cha-con khi chọn vị trí "Ở đâu?".
 */
export function isDescendantFolder(
  folders: NotebookFolder[],
  candidateParentId: string | null | undefined,
  folderId: string
): boolean {
  if (!candidateParentId || !folderId) {
    return false;
  }
  if (candidateParentId === folderId) {
    return true;
  }
  if (!Array.isArray(folders)) {
    return false;
  }

  const map = new Map(folders.map((f) => [f.id, f]));
  const visited = new Set<string>();
  let cursor: string | null | undefined = candidateParentId;

  while (cursor && !visited.has(cursor)) {
    if (cursor === folderId) {
      return true;
    }
    visited.add(cursor);
    cursor = map.get(cursor)?.parentId ?? null;
  }

  return false;
}

/**
 * Sắp xếp danh sách thư mục phong cách Apple macOS Finder.
 */
export function sortFoldersAppleStyle(
  folders: NotebookFolder[],
  sortBy: FolderListSortBy,
  countsByFolder?: Record<string, number>
): NotebookFolder[] {
  if (!Array.isArray(folders)) {
    return [];
  }

  const colorRank = (hex: string): number => {
    const upper = (hex || '').toUpperCase();
    const idx = (APPLE_FOLDER_COLOR_OPTIONS as readonly string[]).indexOf(upper);
    return idx === -1 ? APPLE_FOLDER_COLOR_OPTIONS.length : idx;
  };

  return [...folders].sort((a, b) => {
    switch (sortBy) {
      case 'updated':
        return (
          b.updatedAt - a.updatedAt || naturalCompareStrings(a.name, b.name)
        );
      case 'count': {
        const countA = countsByFolder?.[a.id] ?? 0;
        const countB = countsByFolder?.[b.id] ?? 0;
        return countB - countA || naturalCompareStrings(a.name, b.name);
      }
      case 'color': {
        const rankA = colorRank(a.color);
        const rankB = colorRank(b.color);
        if (rankA !== rankB) {
          return rankA - rankB;
        }
        const hexCompare = (a.color || '')
          .toUpperCase()
          .localeCompare((b.color || '').toUpperCase());
        return hexCompare || naturalCompareStrings(a.name, b.name);
      }
      case 'name':
      default:
        return naturalCompareStrings(a.name, b.name);
    }
  });
}

/**
 * Kẹp tọa độ menu ngữ cảnh chuột phải vào trong khung viewport,
 * tự động lật sang trái / lên trên khi gần mép phải hoặc mép đáy.
 */
export function clampContextMenuPosition(
  x: number,
  y: number,
  menuW: number,
  menuH: number,
  viewportW: number,
  viewportH: number,
  margin = 8
): ContextMenuPosition {
  const safeMargin = Math.max(0, Number.isFinite(margin) ? margin : 8);
  const safeX = Number.isFinite(x) ? x : 0;
  const safeY = Number.isFinite(y) ? y : 0;
  const safeW = Math.max(0, Number.isFinite(menuW) ? menuW : 0);
  const safeH = Math.max(0, Number.isFinite(menuH) ? menuH : 0);
  const safeVW = Math.max(0, Number.isFinite(viewportW) ? viewportW : 0);
  const safeVH = Math.max(0, Number.isFinite(viewportH) ? viewportH : 0);

  const maxLeft = Math.max(safeMargin, safeVW - safeW - safeMargin);
  const maxTop = Math.max(safeMargin, safeVH - safeH - safeMargin);

  let left = safeX + safeW + safeMargin > safeVW ? safeX - safeW : safeX;
  left = Math.min(Math.max(safeMargin, left), maxLeft);

  let top = safeY + safeH + safeMargin > safeVH ? safeY - safeH : safeY;
  top = Math.min(Math.max(safeMargin, top), maxTop);

  return {
    left: Math.round(left),
    top: Math.round(top),
  };
}

/**
 * Lấy nhãn đường dẫn phân cấp của thư mục (ví dụ "Giải tích 1 / Đề cương").
 */
export function getFolderPathLabel(
  folders: NotebookFolder[],
  folderId: string
): string {
  const chain = getFolderBreadcrumbs(folders, folderId);
  if (chain.length === 0) {
    return folders.find((f) => f.id === folderId)?.name ?? '';
  }
  return chain.map((f) => f.name).join(' / ');
}

/**
 * Khi xóa một thư mục cha, nâng cấp toàn bộ thư mục con trực tiếp lên cấp cha của thư mục bị xóa
 * (nếu xóa thư mục gốc thì con được đưa lên gốc, bỏ thuộc tính parentId).
 */
export function reparentChildrenOnDelete(
  folders: NotebookFolder[],
  deletedFolderId: string
): NotebookFolder[] {
  if (!Array.isArray(folders)) {
    return [];
  }

  const target = folders.find((f) => f.id === deletedFolderId);
  if (!target) {
    return [...folders];
  }

  const promotedParentId =
    typeof target.parentId === 'string' && target.parentId.trim().length > 0
      ? target.parentId
      : null;
  const now = Date.now();

  return folders
    .filter((f) => f.id !== deletedFolderId)
    .map((f) => {
      if (f.parentId !== deletedFolderId) {
        return f;
      }
      if (promotedParentId && promotedParentId !== f.id) {
        return {
          ...f,
          parentId: promotedParentId,
          updatedAt: now,
        };
      }
      const promoted: NotebookFolder = {
        ...f,
        updatedAt: now,
      };
      delete promoted.parentId;
      return promoted;
    });
}

/**
 * Xác định folderId hiệu lực của một cuốn sổ (sổ không có folderId hoặc trỏ tới thư mục không tồn tại -> null).
 */
function resolveEffectiveFolderId(
  nb: NotebookSummary,
  validFolderIds?: Set<string>
): string | null {
  if (typeof nb.folderId !== 'string' || nb.folderId.trim().length === 0) {
    return null;
  }
  if (validFolderIds && !validFolderIds.has(nb.folderId)) {
    return null;
  }
  return nb.folderId;
}

/**
 * Lọc danh sách sổ ghi chú theo tab thư mục ('all', 'unfiled', hoặc một folderId cụ thể).
 */
export function filterNotebooksByFolder(
  notebooks: NotebookSummary[],
  selectedFolderId: string | 'all' | 'unfiled',
  validFolderIds?: Set<string>
): NotebookSummary[] {
  if (!Array.isArray(notebooks)) {
    return [];
  }
  if (selectedFolderId === 'all') {
    return [...notebooks];
  }
  if (selectedFolderId === 'unfiled') {
    return notebooks.filter((nb) => resolveEffectiveFolderId(nb, validFolderIds) === null);
  }
  return notebooks.filter(
    (nb) => resolveEffectiveFolderId(nb, validFolderIds) === selectedFolderId
  );
}

/**
 * Đếm số lượng sổ tổng cộng, chưa phân loại, và theo từng thư mục.
 */
export function countNotebooksPerFolder(
  notebooks: NotebookSummary[],
  validFolderIds?: Set<string>
): FolderNotebookCounts {
  const byFolder: Record<string, number> = {};
  if (validFolderIds) {
    for (const fid of validFolderIds) {
      byFolder[fid] = 0;
    }
  }

  if (!Array.isArray(notebooks)) {
    return { all: 0, unfiled: 0, byFolder };
  }

  let unfiled = 0;
  for (const nb of notebooks) {
    const fid = resolveEffectiveFolderId(nb, validFolderIds);
    if (fid === null) {
      unfiled += 1;
    } else {
      byFolder[fid] = (byFolder[fid] ?? 0) + 1;
    }
  }

  return {
    all: notebooks.length,
    unfiled,
    byFolder,
  };
}

/**
 * Đọc danh sách thư mục từ localStorage (an toàn, không ghi rác khi trống hoặc lỗi).
 */
export function loadFoldersFromLocalStorage(): NotebookFolder[] {
  try {
    if (typeof localStorage === 'undefined') {
      return [];
    }
    const raw = localStorage.getItem(FOLDERS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    return sanitizeFolders(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * Lưu danh sách thư mục đã chuẩn hóa xuống localStorage.
 */
export function saveFoldersToLocalStorage(folders: NotebookFolder[]): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    const clean = sanitizeFolders(folders);
    localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Bỏ qua an toàn nếu bị chặn QuotaExceeded hoặc chế độ riêng tư
  }
}
