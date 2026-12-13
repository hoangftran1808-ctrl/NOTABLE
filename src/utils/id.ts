/**
 * Sinh ID duy nhất an toàn và các hàm chuẩn hóa Unicode NFC / chống Path Traversal.
 */
export function generateId(prefix = 'id'): string {
  const safePrefix = sanitizeStorageId(prefix) || 'id';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${safePrefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 10);
  return `${safePrefix}_${ts}_${rnd}`;
}

/**
 * Lọc ID chỉ giữ [a-zA-Z0-9_-] chống Path Traversal tuyệt đối.
 */
export function sanitizeStorageId(rawId: string): string {
  if (!rawId || typeof rawId !== 'string') {
    return '';
  }
  return rawId.replace(/[^a-zA-Z0-9_-]/g, '');
}

/**
 * Chuẩn hóa chuỗi Tiếng Việt từ Unicode tổ hợp (NFD) về dựng sẵn (NFC).
 */
export function normalizeVietnameseText(input: string): string {
  if (!input || typeof input !== 'string') {
    return '';
  }
  try {
    return input.normalize('NFC');
  } catch {
    return input;
  }
}

/**
 * Làm sạch tên file khi lưu hoặc xuất Word/PDF/PNG.
 */
export function sanitizeFileName(name: string, fallback = 'KemNote-Pixel'): string {
  const normalized = normalizeVietnameseText(name || '').trim();
  const cleaned = normalized
    .replace(/[/\\:*?"<>|\u0000-\u001F]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 120) : fallback;
}

/**
 * So sánh chuỗi theo thứ tự số học tự nhiên (slide-1.png < slide-2.png < slide-10.png).
 */
export function naturalCompareStrings(a: string, b: string): number {
  return normalizeVietnameseText(a).localeCompare(normalizeVietnameseText(b), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}
