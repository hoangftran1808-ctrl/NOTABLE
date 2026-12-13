export type MacWindowTilePosition = 'left' | 'right' | 'fill' | 'center';

export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_SPLIT_RATIO = 0.5;
export const MIN_SPLIT_RATIO = 0.25;
export const MAX_SPLIT_RATIO = 0.75;
export const COMPACT_MAC_HALF_WIDTH = 920;
export const DEFAULT_MAC_WINDOW_SIZE = { width: 1380, height: 880 } as const;

export const SPLIT_RATIO_STORAGE_KEY = 'kemnote_split_ratio_v1';
export const SPLIT_SWAPPED_STORAGE_KEY = 'kemnote_split_swapped_v1';
export const SPLIT_RATIO_PRESETS = [0.4, 0.5, 0.6] as const;

/**
 * Kẹp tỷ lệ chia đôi màn hình trong ứng dụng vào khoảng [min, max] an toàn,
 * xử lý NaN / Infinity và làm tròn 4 chữ số thập phân để tránh sai số dấu phẩy động.
 */
export function clampSplitRatio(
  ratio: number,
  min = MIN_SPLIT_RATIO,
  max = MAX_SPLIT_RATIO
): number {
  if (!Number.isFinite(ratio)) {
    return DEFAULT_SPLIT_RATIO;
  }

  const safeMin = Number.isFinite(min) ? min : MIN_SPLIT_RATIO;
  const safeMax = Number.isFinite(max) ? max : MAX_SPLIT_RATIO;
  const lo = Math.min(safeMin, safeMax);
  const hi = Math.max(safeMin, safeMax);

  const clamped = Math.min(hi, Math.max(lo, ratio));
  return Math.round(clamped * 10000) / 10000;
}

/**
 * Tính khung cửa sổ mục tiêu trên màn hình macOS (theo visibleFrame đã trừ Dock & Menu Bar)
 * cho 4 chế độ chuẩn Mac: left, right, fill, center.
 */
export function computeMacTileFrame(
  visibleFrame: WindowRect,
  position: MacWindowTilePosition,
  defaultSize: { width: number; height: number } = DEFAULT_MAC_WINDOW_SIZE
): WindowRect {
  const vx = Number.isFinite(visibleFrame.x) ? visibleFrame.x : 0;
  const vy = Number.isFinite(visibleFrame.y) ? visibleFrame.y : 0;
  const vw = Number.isFinite(visibleFrame.width) ? Math.max(0, visibleFrame.width) : 0;
  const vh = Number.isFinite(visibleFrame.height) ? Math.max(0, visibleFrame.height) : 0;

  switch (position) {
    case 'left': {
      const width = Math.floor(vw / 2);
      return { x: vx, y: vy, width, height: vh };
    }
    case 'right': {
      const leftWidth = Math.floor(vw / 2);
      const rightWidth = vw - leftWidth;
      return { x: vx + leftWidth, y: vy, width: rightWidth, height: vh };
    }
    case 'fill':
      return { x: vx, y: vy, width: vw, height: vh };
    case 'center': {
      const reqW = Number.isFinite(defaultSize.width)
        ? Math.max(0, defaultSize.width)
        : DEFAULT_MAC_WINDOW_SIZE.width;
      const reqH = Number.isFinite(defaultSize.height)
        ? Math.max(0, defaultSize.height)
        : DEFAULT_MAC_WINDOW_SIZE.height;
      const targetW = Math.min(reqW, vw);
      const targetH = Math.min(reqH, vh);
      const cx = vx + Math.floor((vw - targetW) / 2);
      const cy = vy + Math.floor((vh - targetH) / 2);
      return { x: cx, y: cy, width: targetW, height: targetH };
    }
  }
}

/**
 * Nhận diện cửa sổ đang ở kích thước nửa màn hình Mac (ví dụ ~700px–720px trên MacBook 13"/14"/15").
 */
export function isCompactMacHalfScreen(viewportWidth: number): boolean {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return false;
  }
  return viewportWidth <= COMPACT_MAC_HALF_WIDTH;
}

/**
 * Tính tỷ lệ chia đôi mới từ vị trí con trỏ ngang (clientX) trong khung split container.
 */
export function computeRatioFromPointer(
  clientX: number,
  containerLeft: number,
  containerWidth: number,
  min = MIN_SPLIT_RATIO,
  max = MAX_SPLIT_RATIO
): number {
  if (
    !Number.isFinite(clientX) ||
    !Number.isFinite(containerLeft) ||
    !Number.isFinite(containerWidth) ||
    containerWidth <= 0
  ) {
    return DEFAULT_SPLIT_RATIO;
  }

  const raw = (clientX - containerLeft) / containerWidth;
  return clampSplitRatio(raw, min, max);
}

/**
 * Đọc tỷ lệ chia đôi đã lưu trong localStorage (an toàn SSR / Private Mode / dữ liệu lỗi).
 */
export function loadSavedSplitRatio(): number {
  try {
    if (typeof localStorage === 'undefined') {
      return DEFAULT_SPLIT_RATIO;
    }
    const raw = localStorage.getItem(SPLIT_RATIO_STORAGE_KEY);
    if (raw === null || raw.trim() === '') {
      return DEFAULT_SPLIT_RATIO;
    }
    return clampSplitRatio(Number(raw));
  } catch {
    return DEFAULT_SPLIT_RATIO;
  }
}

/**
 * Lưu tỷ lệ chia đôi vào localStorage sau khi đã chuẩn hóa.
 */
export function saveSplitRatio(ratio: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(clampSplitRatio(ratio)));
  } catch {
    // Bỏ qua lỗi quota / private mode
  }
}

/**
 * Đọc trạng thái đảo chiều Trái ↔ Phải của Split View từ localStorage.
 */
export function loadSavedSplitSwapped(): boolean {
  try {
    if (typeof localStorage === 'undefined') {
      return false;
    }
    return localStorage.getItem(SPLIT_SWAPPED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Lưu trạng thái đảo chiều Trái ↔ Phải của Split View vào localStorage.
 */
export function saveSplitSwapped(swapped: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SPLIT_SWAPPED_STORAGE_KEY, swapped ? '1' : '0');
  } catch {
    // Bỏ qua lỗi quota / private mode
  }
}
