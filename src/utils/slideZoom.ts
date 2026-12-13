import type { SlideZoomCamera } from '../types/notebook';

export type { SlideZoomCamera };

export const SLIDE_ZOOM_MIN = 0.5;
export const SLIDE_ZOOM_MAX = 4.0;
export const SLIDE_ZOOM_STEP = 0.25;

export const DEFAULT_SLIDE_ZOOM_CAMERA: SlideZoomCamera = {
  zoom: 1,
  panX: 0,
  panY: 0,
};

export function clampSlideZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(SLIDE_ZOOM_MAX, Math.max(SLIDE_ZOOM_MIN, zoom));
}

export function stepSlideZoom(
  currentZoom: number,
  direction: 'in' | 'out',
  step = SLIDE_ZOOM_STEP
): number {
  const safeCurrent = clampSlideZoom(currentZoom);
  const safeStep = Number.isFinite(step) && step > 0 ? step : SLIDE_ZOOM_STEP;
  const delta = direction === 'in' ? safeStep : -safeStep;
  const rounded = Math.round((safeCurrent + delta) * 10000) / 10000;
  return clampSlideZoom(rounded);
}

export function clampSlidePan(
  panX: number,
  panY: number,
  zoom: number,
  viewportWidth: number,
  viewportHeight: number,
  baseWidth: number,
  baseHeight: number
): { panX: number; panY: number } {
  if (
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    !Number.isFinite(baseWidth) ||
    !Number.isFinite(baseHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    baseWidth <= 0 ||
    baseHeight <= 0
  ) {
    return { panX: 0, panY: 0 };
  }

  const safeZoom = clampSlideZoom(zoom);
  const safePanX = Number.isFinite(panX) ? panX : 0;
  const safePanY = Number.isFinite(panY) ? panY : 0;

  const scaledW = baseWidth * safeZoom;
  const scaledH = baseHeight * safeZoom;

  const clampedX =
    scaledW <= viewportWidth
      ? (viewportWidth - scaledW) / 2
      : Math.min(0, Math.max(viewportWidth - scaledW, safePanX));

  const clampedY =
    scaledH <= viewportHeight
      ? (viewportHeight - scaledH) / 2
      : Math.min(0, Math.max(viewportHeight - scaledH, safePanY));

  return {
    panX: clampedX === 0 ? 0 : clampedX,
    panY: clampedY === 0 ? 0 : clampedY,
  };
}

export function zoomSlideAtPoint(
  camera: SlideZoomCamera,
  nextZoom: number,
  screenX: number,
  screenY: number,
  viewportWidth: number,
  viewportHeight: number,
  baseWidth: number,
  baseHeight: number
): SlideZoomCamera {
  const prevZoom = clampSlideZoom(camera.zoom);
  const targetZoom = clampSlideZoom(nextZoom);
  const prevPanX = Number.isFinite(camera.panX) ? camera.panX : 0;
  const prevPanY = Number.isFinite(camera.panY) ? camera.panY : 0;

  const fx = Number.isFinite(screenX)
    ? screenX
    : Number.isFinite(viewportWidth)
      ? viewportWidth / 2
      : 0;
  const fy = Number.isFinite(screenY)
    ? screenY
    : Number.isFinite(viewportHeight)
      ? viewportHeight / 2
      : 0;

  const localX = (fx - prevPanX) / prevZoom;
  const localY = (fy - prevPanY) / prevZoom;

  const rawPanX = fx - localX * targetZoom;
  const rawPanY = fy - localY * targetZoom;

  const clamped = clampSlidePan(
    rawPanX,
    rawPanY,
    targetZoom,
    viewportWidth,
    viewportHeight,
    baseWidth,
    baseHeight
  );

  return {
    zoom: targetZoom,
    panX: clamped.panX,
    panY: clamped.panY,
  };
}
