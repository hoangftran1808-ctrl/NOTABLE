import type { BoundingBox, InfiniteCamera } from '../types/notebook';

export const MIN_INFINITE_ZOOM = 0.1;
export const MAX_INFINITE_ZOOM = 5.0;
export const DOT_GRID_STEP = 22;

/** Tăng/giảm mức zoom giấy vô hạn theo bước thông minh phủ trọn [10% .. 500%]. */
export function stepInfiniteZoom(currentZoom: number, direction: 'in' | 'out'): number {
  const z = clampInfiniteZoom(currentZoom);
  let delta: number;
  if (direction === 'in') {
    if (z < 0.5 - 1e-6) delta = 0.1;
    else if (z < 2.0 - 1e-6) delta = 0.25;
    else delta = 0.5;
    return clampInfiniteZoom(Math.round((z + delta) * 100) / 100);
  }
  if (z <= 0.5 + 1e-6) delta = 0.1;
  else if (z <= 2.0 + 1e-6) delta = 0.25;
  else delta = 0.5;
  return clampInfiniteZoom(Math.round((z - delta) * 100) / 100);
}

export const DEFAULT_INFINITE_CAMERA: InfiniteCamera = {
  panX: 0,
  panY: 0,
  zoom: 1,
};

/** Kẹp mức zoom an toàn trong [MIN_INFINITE_ZOOM, MAX_INFINITE_ZOOM]; trả về 1 nếu NaN/Infinity. */
export function clampInfiniteZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return 1;
  }
  return Math.min(MAX_INFINITE_ZOOM, Math.max(MIN_INFINITE_ZOOM, zoom));
}

/** Chuyển tọa độ màn hình (tương đối góc trên-trái viewport) sang tọa độ Thế giới (World Space). */
export function screenToWorld(
  screenPoint: { x: number; y: number },
  camera: InfiniteCamera
): { x: number; y: number } {
  const z = clampInfiniteZoom(camera.zoom);
  return {
    x: (screenPoint.x - camera.panX) / z,
    y: (screenPoint.y - camera.panY) / z,
  };
}

/** Chuyển tọa độ Thế giới (World Space) sang tọa độ màn hình (tương đối góc trên-trái viewport). */
export function worldToScreen(
  worldPoint: { x: number; y: number },
  camera: InfiniteCamera
): { x: number; y: number } {
  const z = clampInfiniteZoom(camera.zoom);
  return {
    x: worldPoint.x * z + camera.panX,
    y: worldPoint.y * z + camera.panY,
  };
}

/**
 * Phóng to/thu nhỏ camera quanh một điểm mốc màn hình (thường là vị trí con trỏ chuột)
 * sao cho điểm World nằm ngay dưới con trỏ giữ nguyên vị trí màn hình sau khi zoom.
 */
export function zoomCameraAtScreenPoint(
  camera: InfiniteCamera,
  nextZoom: number,
  focalScreenPoint: { x: number; y: number }
): InfiniteCamera {
  const worldFocal = screenToWorld(focalScreenPoint, camera);
  const nextZ = clampInfiniteZoom(nextZoom);
  return {
    panX: focalScreenPoint.x - worldFocal.x * nextZ,
    panY: focalScreenPoint.y - worldFocal.y * nextZ,
    zoom: nextZ,
  };
}

/**
 * Tính CSS backgroundSize & backgroundPosition cho nền giấy chấm bi vô hạn.
 * Dùng phép chia dư dương ((pan % step) + step) % step để tránh lệch dấu chấm khi kéo rất xa.
 */
export function computeDotGridBackgroundStyle(
  camera: InfiniteCamera,
  baseStep = DOT_GRID_STEP
): { backgroundSize: string; backgroundPosition: string } {
  const z = clampInfiniteZoom(camera.zoom);
  const safeBase = Number.isFinite(baseStep) && baseStep > 0 ? baseStep : DOT_GRID_STEP;
  const step = Math.max(4, safeBase * z);
  const posX = ((camera.panX % step) + step) % step;
  const posY = ((camera.panY % step) + step) % step;
  return {
    backgroundSize: `${step.toFixed(3)}px ${step.toFixed(3)}px`,
    backgroundPosition: `${posX.toFixed(3)}px ${posY.toFixed(3)}px`,
  };
}

/**
 * Tính camera tối ưu để căn vừa toàn bộ BoundingBox nội dung vào giữa khung nhìn viewport.
 * - Giới hạn zoom tự căn trong [MIN_INFINITE_ZOOM, 1.25] để tránh phóng quá to khi chỉ có 1 nét nhỏ.
 * - Nếu viewport hoặc bounds không hợp lệ (<= 0), trả về DEFAULT_INFINITE_CAMERA.
 */
export function computeFitCameraForBounds(
  bounds: BoundingBox,
  viewportWidth: number,
  viewportHeight: number,
  padding = 36
): InfiniteCamera {
  if (
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height) ||
    !Number.isFinite(bounds.x) ||
    !Number.isFinite(bounds.y) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    bounds.width <= 0 ||
    bounds.height <= 0
  ) {
    return { ...DEFAULT_INFINITE_CAMERA };
  }

  const safePadding = Number.isFinite(padding) && padding >= 0 ? padding : 36;
  const availW = Math.max(80, viewportWidth - safePadding * 2);
  const availH = Math.max(80, viewportHeight - safePadding * 2);
  const rawZoom = Math.min(availW / bounds.width, availH / bounds.height);
  const zoom = Math.min(1.25, clampInfiniteZoom(rawZoom));
  const panX = (viewportWidth - bounds.width * zoom) / 2 - bounds.x * zoom;
  const panY = (viewportHeight - bounds.height * zoom) / 2 - bounds.y * zoom;

  return { panX, panY, zoom };
}
