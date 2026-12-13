import type {
  Notebook,
  NotebookFolder,
  NotebookSummary,
  OcrLineBox,
  OcrResult,
} from '../types/notebook';
import { normalizeVietnameseText, sanitizeFileName, sanitizeStorageId } from '../utils/id';
import type { MacWindowTilePosition, WindowRect } from '../utils/splitScreen';

export interface NativeHealthInfo {
  ok: boolean;
  platform: 'macos-native' | 'web';
  visionAvailable: boolean;
  storageDir?: string;
}

let cachedHealth: NativeHealthInfo | null = null;

/**
 * Kiểm tra xem ứng dụng đang chạy bên trong Native macOS Host (WKWebView + Local Swift Server) hay trình duyệt Web.
 */
export async function checkNativeHealth(forceRefresh = false): Promise<NativeHealthInfo> {
  if (cachedHealth && !forceRefresh) {
    return cachedHealth;
  }

  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    cachedHealth = { ok: false, platform: 'web', visionAvailable: false };
    return cachedHealth;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 800);

  try {
    const res = await fetch('/api/health', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      cachedHealth = { ok: false, platform: 'web', visionAvailable: false };
      return cachedHealth;
    }

    const data = await res.json();
    if (data && data.ok === true && data.platform === 'macos-native') {
      cachedHealth = {
        ok: true,
        platform: 'macos-native',
        visionAvailable: Boolean(data.visionAvailable),
        storageDir: typeof data.storageDir === 'string' ? data.storageDir : undefined,
      };
      return cachedHealth;
    }
  } catch {
    clearTimeout(timeoutId);
  }

  cachedHealth = { ok: false, platform: 'web', visionAvailable: false };
  return cachedHealth;
}

export function isNativeMacApp(): boolean {
  return cachedHealth?.ok === true && cachedHealth.platform === 'macos-native';
}

export function getCachedNativeHealth(): NativeHealthInfo | null {
  return cachedHealth;
}

/**
 * Gọi Apple Vision Framework (VNRecognizeTextRequest) trực tiếp trên máy Mac để nhận diện Tiếng Việt & Toán offline.
 */
export async function recognizeWithAppleVision(imageDataUrl: string): Promise<OcrResult> {
  const res = await fetch('/api/ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64: imageDataUrl }),
  });

  if (!res.ok) {
    throw new Error(`Apple Vision OCR HTTP ${res.status}`);
  }

  const payload = await res.json();
  const rawText = typeof payload.text === 'string' ? payload.text : '';
  const rawLines: OcrLineBox[] = Array.isArray(payload.lines)
    ? payload.lines.map((item: { text?: string; confidence?: number; bbox?: number[] }) => ({
        text: normalizeVietnameseText(String(item.text ?? '')),
        confidence: typeof item.confidence === 'number' ? item.confidence : 0.9,
        bbox:
          Array.isArray(item.bbox) && item.bbox.length === 4
            ? [
                Number(item.bbox[0]) || 0,
                Number(item.bbox[1]) || 0,
                Number(item.bbox[2]) || 0,
                Number(item.bbox[3]) || 0,
              ]
            : [0, 0, 1, 1],
      }))
    : [];

  return {
    text: normalizeVietnameseText(rawText).trim(),
    lines: rawLines,
    engine: 'apple-vision',
  };
}

/**
 * Đọc danh sách tóm tắt sổ ghi chú từ ổ cứng macOS (~/Library/Application Support/KemNotePixel/notebooks/).
 */
export async function nativeListNotebooks(): Promise<NotebookSummary[]> {
  const res = await fetch('/api/notebooks', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Native listNotebooks failed: ${res.status}`);
  }
  const items = await res.json();
  return Array.isArray(items) ? items : [];
}

/**
 * Đọc toàn bộ 1 sổ ghi chú từ ổ cứng macOS.
 */
export async function nativeGetNotebook(id: string): Promise<Notebook | null> {
  const safeId = sanitizeStorageId(id);
  if (!safeId) return null;

  const res = await fetch(`/api/notebooks/${encodeURIComponent(safeId)}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Native getNotebook failed: ${res.status}`);
  }
  return (await res.json()) as Notebook;
}

/**
 * Ghi bền vững sổ ghi chú xuống ổ cứng macOS (atomic write).
 */
export async function nativeSaveNotebook(notebook: Notebook): Promise<void> {
  const safeId = sanitizeStorageId(notebook.id);
  if (!safeId) {
    throw new Error('Invalid notebook ID');
  }
  const res = await fetch(`/api/notebooks/${encodeURIComponent(safeId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...notebook, id: safeId }),
  });
  if (!res.ok) {
    throw new Error(`Native saveNotebook failed: ${res.status}`);
  }
}

/**
 * Xóa sổ ghi chú khỏi ổ cứng macOS.
 */
export async function nativeDeleteNotebook(id: string): Promise<void> {
  const safeId = sanitizeStorageId(id);
  if (!safeId) return;

  const res = await fetch(`/api/notebooks/${encodeURIComponent(safeId)}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Native deleteNotebook failed: ${res.status}`);
  }
}

/**
 * Đọc danh sách thư mục từ ổ cứng macOS (~/Library/Application Support/KemNotePixel/folders.json).
 */
export async function fetchMacFolders(): Promise<NotebookFolder[]> {
  const res = await fetch('/api/folders', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Native fetchMacFolders failed: ${res.status}`);
  }
  const items = await res.json();
  return Array.isArray(items) ? (items as NotebookFolder[]) : [];
}

/**
 * Ghi bền vững danh sách thư mục xuống ổ cứng macOS (atomic write).
 */
export async function saveMacFolders(folders: NotebookFolder[]): Promise<void> {
  const res = await fetch('/api/folders', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(folders),
  });
  if (!res.ok) {
    throw new Error(`Native saveMacFolders failed: ${res.status}`);
  }
}

/**
 * Chuyển Blob sang chuỗi Base64 thuần (không kèm tiền tố data:...).
 */
export async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Mở hộp thoại Chia sẻ gốc của macOS (NSSharingServicePicker), hộp thoại Lưu (NSSavePanel),
 * hoặc lưu vào ~/Downloads và hiển thị trong Finder.
 */
export async function nativeShareFile(params: {
  blob: Blob;
  fileName: string;
  mimeType: string;
  action: 'shareSheet' | 'saveDialog' | 'revealInFinder';
}): Promise<{ ok: boolean; savedPath?: string }> {
  const dataBase64 = await blobToBase64(params.blob);
  const cleanName = sanitizeFileName(params.fileName);

  const res = await fetch('/api/share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dataBase64,
      fileName: cleanName,
      mimeType: params.mimeType,
      action: params.action,
    }),
  });

  if (!res.ok) {
    throw new Error(`Native share failed: ${res.status}`);
  }
  return await res.json();
}

export interface MacWindowTileResponse {
  ok: boolean;
  position?: MacWindowTilePosition;
  frame?: WindowRect;
  error?: string;
}

/**
 * Gọi Native Swift Host để chia cửa sổ KemNote Pixel sang Nửa Trái / Nửa Phải / Phóng kín / Căn giữa màn hình Mac.
 * Trả về { ok: false } an toàn nếu đang chạy trên Web Browser.
 */
export async function tileMacWindow(
  position: MacWindowTilePosition
): Promise<MacWindowTileResponse> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { ok: false, error: 'Browser environment unavailable' };
  }
  try {
    const res = await fetch('/api/window/tile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ position }),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        error: payload?.error || `HTTP ${res.status}`,
      };
    }
    return {
      ok: Boolean(payload?.ok),
      position: payload?.position ?? position,
      frame: payload?.frame,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export interface MacClipboardImageResult {
  ok: boolean;
  imageDataUrl?: string;
  width?: number;
  height?: number;
  mimeType?: string;
  reason?: string;
}

/**
 * Đọc ảnh trực tiếp từ NSPasteboard của macOS thông qua Native Swift Host (GET /api/clipboard/image).
 * Luôn trả về { ok: false, reason } an toàn (không throw) nếu không có ảnh hoặc lỗi mạng.
 */
export async function readMacClipboardImage(): Promise<MacClipboardImageResult> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { ok: false, reason: 'unavailable' };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);

  try {
    const res = await fetch('/api/clipboard/image', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      return { ok: false, reason: 'http_error' };
    }

    const payload = await res.json().catch(() => null);
    if (
      payload?.ok === true &&
      typeof payload.imageDataUrl === 'string' &&
      payload.imageDataUrl.startsWith('data:image/')
    ) {
      return {
        ok: true,
        imageDataUrl: payload.imageDataUrl,
        width: typeof payload.width === 'number' ? payload.width : undefined,
        height: typeof payload.height === 'number' ? payload.height : undefined,
        mimeType:
          typeof payload.mimeType === 'string' ? payload.mimeType : 'image/png',
      };
    }

    return {
      ok: false,
      reason: typeof payload?.reason === 'string' ? payload.reason : 'no_image',
    };
  } catch {
    clearTimeout(timeoutId);
    return { ok: false, reason: 'network_error' };
  }
}
