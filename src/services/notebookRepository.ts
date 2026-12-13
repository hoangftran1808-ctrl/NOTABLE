import { createSampleNotebook } from '../data/sampleNotebook';
import type { Notebook, NotebookFolder, NotebookSummary } from '../types/notebook';
import {
  loadFoldersFromLocalStorage,
  sanitizeFolders,
  saveFoldersToLocalStorage,
} from '../utils/folderStore';
import {
  generateId,
  naturalCompareStrings,
  normalizeVietnameseText,
  sanitizeStorageId,
} from '../utils/id';
import {
  checkNativeHealth,
  fetchMacFolders,
  nativeDeleteNotebook,
  nativeGetNotebook,
  nativeListNotebooks,
  nativeSaveNotebook,
  saveMacFolders,
} from './nativeBridge';

const IDB_NAME = 'KemNotePixelDB';
const IDB_VERSION = 1;
const IDB_STORE = 'notebooks';
const SEEDED_FLAG_KEY = 'kemnote_seeded_v1';

let storageMode: 'macos-disk' | 'indexeddb' = 'indexeddb';
let initialized = false;

// Bộ nhớ dự phòng cho môi trường kiểm thử không có IndexedDB (ví dụ jsdom)
const memoryStore = new Map<string, Notebook>();

function stripVietnameseDiacritics(input: string): string {
  return normalizeVietnameseText(input)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function normalizeFolderIdValue(folderId: unknown): string | null {
  return typeof folderId === 'string' && folderId.trim().length > 0
    ? sanitizeStorageId(folderId) || null
    : null;
}

export function toNotebookSummary(nb: Notebook): NotebookSummary {
  const safeFolderId = normalizeFolderIdValue(nb.folderId);
  return {
    id: nb.id,
    title: normalizeVietnameseText(nb.title),
    starred: Boolean(nb.starred),
    pageCount: Array.isArray(nb.pages) ? nb.pages.length : nb.pageCount || 0,
    coverThumbnailDataUrl:
      nb.pages?.[0]?.slideImageDataUrl ?? nb.coverThumbnailDataUrl ?? null,
    paperTheme: nb.paperTheme || 'warm-cream',
    createdAt: nb.createdAt,
    updatedAt: nb.updatedAt,
    sourceType: nb.sourceType || 'blank',
    folderId: safeFolderId,
  };
}

function openIndexedDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

async function idbGetAllNotebooks(): Promise<Notebook[]> {
  const db = await openIndexedDb();
  if (!db) {
    return Array.from(memoryStore.values());
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const store = tx.objectStore(IDB_STORE);
    const req = store.getAll();
    req.onsuccess = () => {
      db.close();
      resolve((req.result as Notebook[]) || []);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('IndexedDB getAll failed'));
    };
  });
}

async function idbGetNotebook(id: string): Promise<Notebook | null> {
  const safeId = sanitizeStorageId(id);
  if (!safeId) return null;

  const db = await openIndexedDb();
  if (!db) {
    return memoryStore.get(safeId) ?? null;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const store = tx.objectStore(IDB_STORE);
    const req = store.get(safeId);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as Notebook) ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('IndexedDB get failed'));
    };
  });
}

async function idbPutNotebook(notebook: Notebook): Promise<void> {
  const safeId = sanitizeStorageId(notebook.id);
  if (!safeId) throw new Error('Invalid notebook ID');
  const cleanRecord: Notebook = { ...notebook, id: safeId };

  const db = await openIndexedDb();
  if (!db) {
    memoryStore.set(safeId, JSON.parse(JSON.stringify(cleanRecord)) as Notebook);
    return;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.put(cleanRecord);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('IndexedDB put failed'));
    };
  });
}

async function idbDeleteNotebook(id: string): Promise<void> {
  const safeId = sanitizeStorageId(id);
  if (!safeId) return;

  const db = await openIndexedDb();
  if (!db) {
    memoryStore.delete(safeId);
    return;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.delete(safeId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('IndexedDB delete failed'));
    };
  });
}

function hasSeededFlag(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SEEDED_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

function markSeededFlag(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SEEDED_FLAG_KEY, '1');
    }
  } catch {
    // Bỏ qua nếu môi trường chặn localStorage
  }
}

/**
 * Khởi tạo tầng lưu trữ bền vững: ưu tiên ổ cứng macOS (~/Library/Application Support/KemNotePixel/notebooks/),
 * fallback về IndexedDB dung lượng lớn khi chạy trên trình duyệt độc lập.
 */
export async function initRepository(): Promise<{
  mode: 'macos-disk' | 'indexeddb';
  storagePath?: string;
}> {
  const health = await checkNativeHealth();
  if (health.ok && health.platform === 'macos-native') {
    storageMode = 'macos-disk';
    initialized = true;
    return { mode: 'macos-disk', storagePath: health.storageDir };
  }

  storageMode = 'indexeddb';
  await openIndexedDb().then((db) => db?.close()).catch(() => null);
  initialized = true;
  return { mode: 'indexeddb' };
}

export function getRepositoryMode(): 'macos-disk' | 'indexeddb' {
  return storageMode;
}

/**
 * Lấy danh sách tóm tắt toàn bộ sổ ghi chú (tự động tạo cuốn sổ bài tập mẫu ở lần mở đầu tiên).
 */
export async function listNotebooks(): Promise<NotebookSummary[]> {
  if (!initialized) {
    await initRepository();
  }

  let summaries: NotebookSummary[] = [];

  if (storageMode === 'macos-disk') {
    try {
      summaries = await nativeListNotebooks();
    } catch {
      const all = await idbGetAllNotebooks();
      summaries = all.map(toNotebookSummary);
    }
  } else {
    const all = await idbGetAllNotebooks();
    summaries = all.map(toNotebookSummary);
  }

  if (summaries.length === 0 && !hasSeededFlag()) {
    const sample = createSampleNotebook();
    await saveNotebook(sample);
    markSeededFlag();
    summaries = [toNotebookSummary(sample)];
  } else if (summaries.length > 0) {
    markSeededFlag();
  }

  return summaries.sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Đọc trọn bộ 1 sổ ghi chú theo ID.
 */
export async function getNotebook(id: string): Promise<Notebook | null> {
  if (!initialized) {
    await initRepository();
  }

  const safeId = sanitizeStorageId(id);
  if (!safeId) return null;

  if (storageMode === 'macos-disk') {
    try {
      const nb = await nativeGetNotebook(safeId);
      if (nb) return nb;
    } catch {
      // Fallback sang IndexedDB nếu kết nối tạm gián đoạn
    }
  }

  return await idbGetNotebook(safeId);
}

/**
 * Lưu bền vững sổ ghi chú (tự động cập nhật updatedAt, pageCount, coverThumbnailDataUrl).
 */
export async function saveNotebook(notebook: Notebook): Promise<void> {
  if (!initialized) {
    await initRepository();
  }

  const safeId = sanitizeStorageId(notebook.id) || generateId('nb');
  const now = Date.now();
  const normalizedPages = (notebook.pages || []).map((p, idx) => ({
    ...p,
    index: idx,
    title: normalizeVietnameseText(p.title || `Trang ${idx + 1}`),
  }));

  const safeFolderId = normalizeFolderIdValue(notebook.folderId);

  const updated: Notebook = {
    ...notebook,
    id: safeId,
    title: normalizeVietnameseText(notebook.title || 'Sổ ghi chú không tên'),
    pageCount: normalizedPages.length,
    coverThumbnailDataUrl:
      normalizedPages[0]?.slideImageDataUrl ?? notebook.coverThumbnailDataUrl ?? null,
    updatedAt: now,
    folderId: safeFolderId,
    pages: normalizedPages,
  };

  if (storageMode === 'macos-disk') {
    await nativeSaveNotebook(updated);
  } else {
    await idbPutNotebook(updated);
  }
}

/**
 * Xóa sổ ghi chú theo ID.
 */
export async function deleteNotebook(id: string): Promise<void> {
  if (!initialized) {
    await initRepository();
  }

  const safeId = sanitizeStorageId(id);
  if (!safeId) return;

  if (storageMode === 'macos-disk') {
    await nativeDeleteNotebook(safeId);
  }
  await idbDeleteNotebook(safeId).catch(() => undefined);
}

/**
 * Nhân bản một sổ ghi chú thành bản sao độc lập.
 */
export async function duplicateNotebook(id: string, copyLabel = '(Bản sao)'): Promise<Notebook> {
  const original = await getNotebook(id);
  if (!original) {
    throw new Error(`Notebook not found: ${id}`);
  }

  const now = Date.now();
  const clonedPages = original.pages.map((page, idx) => ({
    ...JSON.parse(JSON.stringify(page)),
    id: generateId('page'),
    index: idx,
  }));

  const copy: Notebook = {
    ...JSON.parse(JSON.stringify(original)),
    id: generateId('nb'),
    title: `${normalizeVietnameseText(original.title)} ${copyLabel}`.trim(),
    createdAt: now,
    updatedAt: now,
    pageCount: clonedPages.length,
    pages: clonedPages,
  };

  await saveNotebook(copy);
  return copy;
}

/**
 * Đọc danh sách thư mục học tập (ưu tiên ổ đĩa macOS Native, fallback localStorage).
 * Không tự ý ghi rác vào localStorage khi chưa có thư mục.
 */
export async function listFolders(): Promise<NotebookFolder[]> {
  if (!initialized) {
    await initRepository();
  }

  if (storageMode === 'macos-disk') {
    try {
      const raw = await fetchMacFolders();
      return sanitizeFolders(raw);
    } catch {
      return loadFoldersFromLocalStorage();
    }
  }

  return loadFoldersFromLocalStorage();
}

/**
 * Lưu danh sách thư mục học tập bền vững (chuẩn hóa trước khi lưu).
 */
export async function saveFolders(folders: NotebookFolder[]): Promise<NotebookFolder[]> {
  if (!initialized) {
    await initRepository();
  }

  const clean = sanitizeFolders(folders);

  if (storageMode === 'macos-disk') {
    try {
      await saveMacFolders(clean);
      saveFoldersToLocalStorage(clean);
    } catch {
      saveFoldersToLocalStorage(clean);
    }
  } else {
    saveFoldersToLocalStorage(clean);
  }

  return clean;
}

/**
 * Chuyển một cuốn sổ ghi chú vào thư mục đích (hoặc null để đưa về Chưa phân loại).
 */
export async function moveNotebookToFolder(
  notebookId: string,
  folderId: string | null
): Promise<Notebook | null> {
  if (!initialized) {
    await initRepository();
  }

  const existing = await getNotebook(notebookId);
  if (!existing) {
    return null;
  }

  const nextFolderId = normalizeFolderIdValue(folderId);
  const currentFolderId = normalizeFolderIdValue(existing.folderId);

  if (currentFolderId === nextFolderId) {
    return existing;
  }

  const updated: Notebook = {
    ...existing,
    folderId: nextFolderId,
  };
  await saveNotebook(updated);
  return updated;
}

/**
 * Hàm thuần lọc và sắp xếp danh sách sổ ghi chú trên Trang chờ (Waiting Lounge).
 */
export function filterAndSortNotebooks(
  notebooks: NotebookSummary[],
  query: string,
  filter: 'all' | 'starred' | 'recent',
  sortBy: 'updated' | 'title' | 'starred'
): NotebookSummary[] {
  if (!Array.isArray(notebooks)) return [];

  const trimmedQuery = normalizeVietnameseText(query || '').trim().toLowerCase();
  const asciiQuery = stripVietnameseDiacritics(trimmedQuery);
  const recentCutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;

  const filtered = notebooks.filter((nb) => {
    if (filter === 'starred' && !nb.starred) {
      return false;
    }
    if (filter === 'recent' && nb.updatedAt < recentCutoff) {
      return false;
    }

    if (trimmedQuery.length > 0) {
      const titleNorm = normalizeVietnameseText(nb.title || '').toLowerCase();
      const titleAscii = stripVietnameseDiacritics(nb.title || '');
      if (!titleNorm.includes(trimmedQuery) && !titleAscii.includes(asciiQuery)) {
        return false;
      }
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sortBy === 'starred') {
      if (a.starred !== b.starred) {
        return a.starred ? -1 : 1;
      }
      return b.updatedAt - a.updatedAt;
    }
    if (sortBy === 'title') {
      return naturalCompareStrings(a.title, b.title);
    }
    return b.updatedAt - a.updatedAt;
  });
}
