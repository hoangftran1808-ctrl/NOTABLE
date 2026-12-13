import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Compass,
  Maximize2,
  Scissors,
  Sigma,
  Trash2,
  Type,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import { recognizeHandwritingImage } from '../../services/ocrService';
import {
  computeInfiniteNotesBounds,
  getSurfaceLogicalSize,
} from '../../services/pageCompositor';
import type {
  BoundingBox,
  CreamPaperTheme,
  InfiniteCamera,
  InkPoint,
  InkStroke,
  LanguageCode,
  NoteTextBlock,
  PenToolConfig,
  RecognitionForceMode,
  SlidePage,
  SlideZoomCamera,
  SnipImageBlock,
  SurfaceZone,
} from '../../types/notebook';
import { generateId, normalizeVietnameseText } from '../../utils/id';
import {
  computeFitCameraForBounds,
  DEFAULT_INFINITE_CAMERA,
  screenToWorld,
  worldToScreen,
  zoomCameraAtScreenPoint,
} from '../../utils/infiniteCanvas';
import {
  computePaperPatternBackground,
  resolvePaperPalette,
  type AppUserSettings,
} from '../../utils/userSettings';
import {
  clampSlidePan,
  DEFAULT_SLIDE_ZOOM_CAMERA,
  zoomSlideAtPoint,
} from '../../utils/slideZoom';
import {
  drawInkStroke,
  drawInkStrokes,
  renderStrokesClusterForOcr,
} from '../../utils/inkRenderer';
import {
  convertToLatex,
  isLikelyMathExpression,
} from '../../utils/mathLatexParser';
import {
  computeStrokeBoundingBox,
  doesEraserHitStroke,
  isStrokeInsideLasso,
  mergeBoundingBoxes,
  translateStroke,
} from '../../utils/strokeGeometry';
import {
  decimateStrokePoints,
  isBoundingBoxInViewport,
} from '../../utils/perfUtils';
import { extractImageFileFromDataTransfer } from '../../utils/imagePaste';
import { NoteTextBlockItem, SnipImageBlockItem } from './NoteBlockItem';

interface NoteSurfaceProps {
  lang: LanguageCode;
  zone: SurfaceZone;
  page: SlidePage;
  paperTheme: CreamPaperTheme;
  penConfig: PenToolConfig;
  spacePanActive: boolean;
  selectedBlockId: string | null;
  onSelectBlock: (id: string | null) => void;
  onMutatePage: (updater: (prev: SlidePage) => SlidePage, recordHistory?: boolean) => void;
  onSnipFromSlide: (cropBox: BoundingBox) => void;
  onOpenLatexModalForBlock: (block: NoteTextBlock) => void;
  onRecognitionStatusChange?: (recognizing: boolean) => void;
  registerManualRecognizeTrigger?: (zone: SurfaceZone, fn: () => void) => void;
  infiniteCamera?: InfiniteCamera;
  onChangeInfiniteCamera?: (
    updater: InfiniteCamera | ((prev: InfiniteCamera) => InfiniteCamera)
  ) => void;
  onViewportSizeChange?: (size: { width: number; height: number }) => void;
  onExternalImageDrop?: (
    file: File,
    zone: SurfaceZone,
    dropPoint: { x: number; y: number }
  ) => void;
  onActivateZone?: (zone: SurfaceZone) => void;
  slideCamera?: SlideZoomCamera;
  onChangeSlideCamera?: (
    updater: SlideZoomCamera | ((prev: SlideZoomCamera) => SlideZoomCamera)
  ) => void;
  onSlideViewportSizeChange?: (size: { width: number; height: number }) => void;
  userSettings?: AppUserSettings;
}

export const NoteSurface: React.FC<NoteSurfaceProps> = ({
  lang,
  zone,
  page,
  paperTheme,
  penConfig,
  spacePanActive,
  selectedBlockId,
  onSelectBlock,
  onMutatePage,
  onSnipFromSlide,
  onOpenLatexModalForBlock,
  onRecognitionStatusChange,
  registerManualRecognizeTrigger,
  infiniteCamera,
  onChangeInfiniteCamera,
  onViewportSizeChange,
  onExternalImageDrop,
  onActivateZone,
  slideCamera,
  onChangeSlideCamera,
  onSlideViewportSizeChange,
  userSettings,
}) => {
  const isInfinite = zone === 'notes';

  const stageRef = useRef<HTMLDivElement | null>(null);
  const slideContentRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const logicalSize = useMemo(() => getSurfaceLogicalSize(page, zone), [page, zone]);
  const [stageWidth, setStageWidth] = useState<number>(logicalSize.width * 0.6);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 720,
    height: 640,
  });

  // Fallback internal camera when rendered standalone without parent-controlled infiniteCamera
  const [internalCamera, setInternalCamera] = useState<InfiniteCamera>({
    ...DEFAULT_INFINITE_CAMERA,
  });
  const camera = infiniteCamera ?? internalCamera;
  const cameraRef = useRef<InfiniteCamera>(camera);
  cameraRef.current = camera;

  const updateInfiniteCamera = useCallback(
    (updater: InfiniteCamera | ((prev: InfiniteCamera) => InfiniteCamera)) => {
      if (onChangeInfiniteCamera) {
        onChangeInfiniteCamera(updater);
      } else {
        setInternalCamera((prev) =>
          typeof updater === 'function' ? updater(prev) : updater
        );
      }
    },
    [onChangeInfiniteCamera]
  );

  // Fallback internal slide camera when rendered standalone without parent-controlled slideCamera
  const [internalSlideCamera, setInternalSlideCamera] = useState<SlideZoomCamera>({
    ...DEFAULT_SLIDE_ZOOM_CAMERA,
  });
  const activeSlideCamera = slideCamera ?? internalSlideCamera;
  const slideCameraRef = useRef<SlideZoomCamera>(activeSlideCamera);
  slideCameraRef.current = activeSlideCamera;

  const updateSlideCamera = useCallback(
    (updater: SlideZoomCamera | ((prev: SlideZoomCamera) => SlideZoomCamera)) => {
      if (onChangeSlideCamera) {
        onChangeSlideCamera(updater);
      } else {
        setInternalSlideCamera((prev) =>
          typeof updater === 'function' ? updater(prev) : updater
        );
      }
    },
    [onChangeSlideCamera]
  );

  // Refs luôn giữ state mới nhất cho timer bất đồng bộ (Auto-Magic)
  const pageRef = useRef(page);
  pageRef.current = page;
  const penConfigRef = useRef(penConfig);
  penConfigRef.current = penConfig;

  const activeStrokeRef = useRef<InkStroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const autoMagicTimerRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const redrawCanvasRef = useRef<() => void>(() => {});
  const pendingClusterIdsRef = useRef<Set<string>>(new Set());

  // Infinite Pan & Slide Pan drag state
  const infinitePanRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const slidePanRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  // Lasso / Math-Lasso state
  const [lassoPath, setLassoPath] = useState<Array<{ x: number; y: number }>>([]);
  const [selectedStrokeIds, setSelectedStrokeIds] = useState<Set<string>>(new Set());
  const lassoMoveRef = useRef<{ lastX: number; lastY: number } | null>(null);

  // Snip marquee state
  const [snipMarquee, setSnipMarquee] = useState<BoundingBox | null>(null);
  const snipStartRef = useRef<{ x: number; y: number } | null>(null);

  // External image drag & drop state
  const dragEnterCounterRef = useRef(0);
  const [isImageDragOver, setIsImageDragOver] = useState(false);

  const hasDraggedFiles = (dt: DataTransfer | null): boolean =>
    Boolean(dt && Array.from(dt.types || []).includes('Files'));

  const handleStageDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragEnterCounterRef.current += 1;
    setIsImageDragOver(true);
  };

  const handleStageDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleStageDragLeave = () => {
    if (dragEnterCounterRef.current > 0) {
      dragEnterCounterRef.current -= 1;
    }
    if (dragEnterCounterRef.current <= 0) {
      dragEnterCounterRef.current = 0;
      setIsImageDragOver(false);
    }
  };

  const handleStageDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragEnterCounterRef.current = 0;
    setIsImageDragOver(false);

    const imgFile = extractImageFileFromDataTransfer(e.dataTransfer);
    if (!imgFile) return;

    const rect = stageRef.current?.getBoundingClientRect();
    let dropPoint: { x: number; y: number };
    if (isInfinite) {
      dropPoint = screenToWorld(
        {
          x: e.clientX - (rect?.left ?? 0),
          y: e.clientY - (rect?.top ?? 0),
        },
        cameraRef.current
      );
    } else {
      const contentRect = slideContentRef.current?.getBoundingClientRect();
      let effLeft: number;
      let effTop: number;
      let effW: number;
      let effH: number;
      if (contentRect && contentRect.width > 0 && contentRect.height > 0) {
        effLeft = contentRect.left;
        effTop = contentRect.top;
        effW = contentRect.width;
        effH = contentRect.height;
      } else {
        const baseW = rect && rect.width > 0 ? rect.width : Math.max(1, stageWidth);
        const baseH = rect && rect.height > 0 ? rect.height : Math.max(1, stageHeight);
        effLeft = (rect?.left ?? 0) + slideCameraRef.current.panX;
        effTop = (rect?.top ?? 0) + slideCameraRef.current.panY;
        effW = Math.max(1, baseW * slideCameraRef.current.zoom);
        effH = Math.max(1, baseH * slideCameraRef.current.zoom);
      }
      const rawX = ((e.clientX - effLeft) / effW) * logicalSize.width;
      const rawY = ((e.clientY - effTop) / effH) * logicalSize.height;
      dropPoint = {
        x: Math.max(0, Math.min(logicalSize.width, rawX)),
        y: Math.max(0, Math.min(logicalSize.height, rawY)),
      };
    }

    onActivateZone?.(zone);
    onExternalImageDrop?.(imgFile, zone, dropPoint);
  };

  // Fallback inline recognition popover khi chạy trên trình duyệt Web không có Apple Vision / API Key
  const [fallbackPromptState, setFallbackPromptState] = useState<{
    strokeIds: string[];
    bbox: BoundingBox;
    draft: string;
    forceMode: RecognitionForceMode;
  } | null>(null);

  const renderScale = stageWidth / Math.max(1, logicalSize.width);
  const stageHeight = Math.round(logicalSize.height * renderScale);
  const stageWidthRef = useRef<number>(stageWidth);
  stageWidthRef.current = stageWidth;
  const stageHeightRef = useRef<number>(stageHeight);
  stageHeightRef.current = stageHeight;

  const zoneStrokes = useMemo(
    () => (page.strokes || []).filter((s) => s.zone === zone),
    [page.strokes, zone]
  );

  const zoneStrokeBounds = useMemo(() => {
    const map = new Map<string, BoundingBox>();
    for (const s of zoneStrokes) {
      if (s.points && s.points.length > 0) {
        map.set(s.id, computeStrokeBoundingBox(s.points, Math.max(4, s.size)));
      }
    }
    return map;
  }, [zoneStrokes]);

  const zoneTextBlocks = useMemo(
    () => (page.textBlocks || []).filter((b) => b.zone === zone),
    [page.textBlocks, zone]
  );

  const zoneSnipBlocks = useMemo(
    () => (page.snipBlocks || []).filter((b) => b.zone === zone),
    [page.snipBlocks, zone]
  );

  // Đo kích thước thực tế của stage bằng ResizeObserver
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const updateSize = () => {
      if (el.clientWidth > 40) {
        setStageWidth(el.clientWidth);
      }
      if (isInfinite && el.clientWidth > 40 && el.clientHeight > 40) {
        const next = { width: el.clientWidth, height: el.clientHeight };
        setViewportSize(next);
        onViewportSizeChange?.(next);
      }
    };
    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [isInfinite, onViewportSizeChange]);

  // Đồng bộ kích thước viewport vùng Slide & tự động re-clamp khi đổi kích thước cột Split / Focus
  useEffect(() => {
    if (isInfinite) return;
    onSlideViewportSizeChange?.({ width: stageWidth, height: stageHeight });
  }, [isInfinite, stageWidth, stageHeight, onSlideViewportSizeChange]);

  useEffect(() => {
    if (isInfinite) return;
    updateSlideCamera((prev) => {
      const clamped = clampSlidePan(
        prev.panX,
        prev.panY,
        prev.zoom,
        stageWidth,
        stageHeight,
        stageWidth,
        stageHeight
      );
      if (clamped.panX === prev.panX && clamped.panY === prev.panY) {
        return prev;
      }
      return { ...prev, panX: clamped.panX, panY: clamped.panY };
    });
  }, [isInfinite, stageWidth, stageHeight, updateSlideCamera]);

  // Xử lý sự kiện wheel & Mac trackpad pinch cho vùng Slide (leading-edge rAF coalesced chống lag)
  useEffect(() => {
    if (isInfinite) return;
    const el = stageRef.current;
    if (!el) return;

    let rafId: number | null = null;
    let pendingPanX = 0;
    let pendingPanY = 0;
    let pendingZoomFactor = 1;
    let pendingFocalX = 0;
    let pendingFocalY = 0;
    let hasPendingZoom = false;

    const flush = () => {
      rafId = null;
      const w = stageWidthRef.current;
      const h = stageHeightRef.current;
      const doZoom = hasPendingZoom;
      const zFactor = pendingZoomFactor;
      const fx = pendingFocalX;
      const fy = pendingFocalY;
      const dx = pendingPanX;
      const dy = pendingPanY;
      pendingPanX = 0;
      pendingPanY = 0;
      pendingZoomFactor = 1;
      hasPendingZoom = false;

      if (doZoom) {
        updateSlideCamera((prev) =>
          zoomSlideAtPoint(prev, prev.zoom * zFactor, fx, fy, w, h, w, h)
        );
      } else if (dx !== 0 || dy !== 0) {
        updateSlideCamera((prev) => ({
          ...prev,
          ...clampSlidePan(prev.panX - dx, prev.panY - dy, prev.zoom, w, h, w, h),
        }));
      }
    };

    const scheduleFlush = () => {
      if (rafId !== null) return;
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(flush);
      } else {
        flush();
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        const rect = el.getBoundingClientRect();
        const factor = Math.exp(-e.deltaY * 0.01);
        if (rafId === null) {
          // Leading-edge immediate apply for zero latency
          const w = stageWidthRef.current;
          const h = stageHeightRef.current;
          updateSlideCamera((prev) =>
            zoomSlideAtPoint(prev, prev.zoom * factor, e.clientX - rect.left, e.clientY - rect.top, w, h, w, h)
          );
          scheduleFlush();
        } else {
          pendingZoomFactor *= factor;
          pendingFocalX = e.clientX - rect.left;
          pendingFocalY = e.clientY - rect.top;
          hasPendingZoom = true;
        }
        return;
      }

      if (slideCameraRef.current.zoom > 1) {
        e.preventDefault();
        e.stopPropagation();
        if (hasPendingZoom) {
          flush();
        }
        if (rafId === null) {
          const w = stageWidthRef.current;
          const h = stageHeightRef.current;
          updateSlideCamera((prev) => ({
            ...prev,
            ...clampSlidePan(prev.panX - e.deltaX, prev.panY - e.deltaY, prev.zoom, w, h, w, h),
          }));
          scheduleFlush();
        } else {
          pendingPanX += e.deltaX;
          pendingPanY += e.deltaY;
          flush();
        }
      }
    };

    const onMacPinch = (ev: Event) => {
      const detail = (ev as CustomEvent<{ magnification: number; clientX: number; clientY: number }>).detail;
      if (!detail || !Number.isFinite(detail.magnification)) return;
      const rect = el.getBoundingClientRect();
      if (
        detail.clientX < rect.left ||
        detail.clientX > rect.right ||
        detail.clientY < rect.top ||
        detail.clientY > rect.bottom
      ) {
        return;
      }
      const factor = Math.exp(detail.magnification * 1.4);
      const fx = detail.clientX - rect.left;
      const fy = detail.clientY - rect.top;
      if (rafId === null) {
        const w = stageWidthRef.current;
        const h = stageHeightRef.current;
        updateSlideCamera((prev) =>
          zoomSlideAtPoint(prev, prev.zoom * factor, fx, fy, w, h, w, h)
        );
        scheduleFlush();
      } else {
        pendingZoomFactor *= factor;
        pendingFocalX = fx;
        pendingFocalY = fy;
        hasPendingZoom = true;
      }
    };

    let gestureBaseScale = 1;
    const onGestureStart = (ev: Event) => {
      ev.preventDefault();
      gestureBaseScale = 1;
    };
    const onGestureChange = (ev: Event) => {
      ev.preventDefault();
      const g = ev as unknown as { scale?: number; clientX?: number; clientY?: number };
      if (!g.scale || !Number.isFinite(g.scale) || g.scale <= 0) return;
      const ratio = g.scale / gestureBaseScale;
      gestureBaseScale = g.scale;
      const rect = el.getBoundingClientRect();
      const fx = (g.clientX ?? rect.left + rect.width / 2) - rect.left;
      const fy = (g.clientY ?? rect.top + rect.height / 2) - rect.top;
      const w = stageWidthRef.current;
      const h = stageHeightRef.current;
      updateSlideCamera((prev) =>
        zoomSlideAtPoint(prev, prev.zoom * ratio, fx, fy, w, h, w, h)
      );
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart, { passive: false });
    el.addEventListener('gesturechange', onGestureChange, { passive: false });
    window.addEventListener('kemnote-mac-pinch', onMacPinch);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      window.removeEventListener('kemnote-mac-pinch', onMacPinch);
      if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [isInfinite, updateSlideCamera]);

  // Xử lý sự kiện wheel & Mac trackpad pinch cho giấy vô hạn (leading-edge rAF coalesced chống lag)
  useEffect(() => {
    if (!isInfinite) return;
    const el = stageRef.current;
    if (!el) return;

    let rafId: number | null = null;
    let pendingPanX = 0;
    let pendingPanY = 0;
    let pendingZoomFactor = 1;
    let pendingFocalX = 0;
    let pendingFocalY = 0;
    let hasPendingZoom = false;

    const flush = () => {
      rafId = null;
      const doZoom = hasPendingZoom;
      const zFactor = pendingZoomFactor;
      const fx = pendingFocalX;
      const fy = pendingFocalY;
      const dx = pendingPanX;
      const dy = pendingPanY;
      pendingPanX = 0;
      pendingPanY = 0;
      pendingZoomFactor = 1;
      hasPendingZoom = false;

      if (doZoom) {
        updateInfiniteCamera((prev) =>
          zoomCameraAtScreenPoint(prev, prev.zoom * zFactor, { x: fx, y: fy })
        );
      } else if (dx !== 0 || dy !== 0) {
        updateInfiniteCamera((prev) => ({
          ...prev,
          panX: prev.panX - dx,
          panY: prev.panY - dy,
        }));
      }
    };

    const scheduleFlush = () => {
      if (rafId !== null) return;
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(flush);
      } else {
        flush();
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect();
        const factor = Math.exp(-e.deltaY * 0.01);
        const fx = e.clientX - rect.left;
        const fy = e.clientY - rect.top;
        if (rafId === null) {
          updateInfiniteCamera((prev) =>
            zoomCameraAtScreenPoint(prev, prev.zoom * factor, { x: fx, y: fy })
          );
          scheduleFlush();
        } else {
          pendingZoomFactor *= factor;
          pendingFocalX = fx;
          pendingFocalY = fy;
          hasPendingZoom = true;
        }
      } else {
        if (rafId === null) {
          updateInfiniteCamera((prev) => ({
            ...prev,
            panX: prev.panX - e.deltaX,
            panY: prev.panY - e.deltaY,
          }));
          scheduleFlush();
        } else {
          pendingPanX += e.deltaX;
          pendingPanY += e.deltaY;
        }
      }
    };

    const onMacPinch = (ev: Event) => {
      const detail = (ev as CustomEvent<{ magnification: number; clientX: number; clientY: number }>).detail;
      if (!detail || !Number.isFinite(detail.magnification)) return;
      const rect = el.getBoundingClientRect();
      if (
        detail.clientX < rect.left ||
        detail.clientX > rect.right ||
        detail.clientY < rect.top ||
        detail.clientY > rect.bottom
      ) {
        return;
      }
      const factor = Math.exp(detail.magnification * 1.4);
      const fx = detail.clientX - rect.left;
      const fy = detail.clientY - rect.top;
      if (rafId === null) {
        updateInfiniteCamera((prev) =>
          zoomCameraAtScreenPoint(prev, prev.zoom * factor, { x: fx, y: fy })
        );
        scheduleFlush();
      } else {
        pendingZoomFactor *= factor;
        pendingFocalX = fx;
        pendingFocalY = fy;
        hasPendingZoom = true;
      }
    };

    let gestureBaseScale = 1;
    const onGestureStart = (ev: Event) => {
      ev.preventDefault();
      gestureBaseScale = 1;
    };
    const onGestureChange = (ev: Event) => {
      ev.preventDefault();
      const g = ev as unknown as { scale?: number; clientX?: number; clientY?: number };
      if (!g.scale || !Number.isFinite(g.scale) || g.scale <= 0) return;
      const ratio = g.scale / gestureBaseScale;
      gestureBaseScale = g.scale;
      const rect = el.getBoundingClientRect();
      const fx = (g.clientX ?? rect.left + rect.width / 2) - rect.left;
      const fy = (g.clientY ?? rect.top + rect.height / 2) - rect.top;
      updateInfiniteCamera((prev) =>
        zoomCameraAtScreenPoint(prev, prev.zoom * ratio, { x: fx, y: fy })
      );
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart, { passive: false });
    el.addEventListener('gesturechange', onGestureChange, { passive: false });
    window.addEventListener('kemnote-mac-pinch', onMacPinch);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      window.removeEventListener('kemnote-mac-pinch', onMacPinch);
      if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [isInfinite, updateInfiniteCamera]);

  // Reset bộ chọn Lasso khi chuyển trang
  useEffect(() => {
    setSelectedStrokeIds(new Set());
    setLassoPath([]);
    setSnipMarquee(null);
    setFallbackPromptState(null);
    pendingClusterIdsRef.current.clear();
    if (autoMagicTimerRef.current !== null) {
      window.clearTimeout(autoMagicTimerRef.current);
      autoMagicTimerRef.current = null;
    }
  }, [page.id]);

  // Vẽ lại Canvas mực ở chuẩn HiDPI / Retina
  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    let effectiveSlideDpr = dpr;
    if (!isInfinite) {
      // Lượng tử hóa DPR thành 2 bậc cố định để KHÔNG cấp phát lại GPU texture mỗi frame khi zoom!
      const zoomTier = activeSlideCamera.zoom > 1.75 ? 1.5 : 1;
      const rawDpr = Math.min(3, dpr * zoomTier);
      const maxDim = Math.max(1, stageWidth, stageHeight);
      effectiveSlideDpr = Math.min(rawDpr, 3072 / maxDim);
    }
    const targetW = isInfinite
      ? Math.max(1, Math.round(viewportSize.width * dpr))
      : Math.max(1, Math.round(stageWidth * effectiveSlideDpr));
    const targetH = isInfinite
      ? Math.max(1, Math.round(viewportSize.height * dpr))
      : Math.max(1, Math.round(stageHeight * effectiveSlideDpr));

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    if (isInfinite) {
      ctx.scale(dpr, dpr);
      ctx.translate(camera.panX, camera.panY);
      ctx.scale(camera.zoom, camera.zoom);
    } else {
      ctx.scale(effectiveSlideDpr * renderScale, effectiveSlideDpr * renderScale);
    }

    // 1. Vẽ các nét đã lưu thuộc zone này (có Frustum Culling trên giấy vô hạn)
    if (isInfinite) {
      const topLeft = screenToWorld({ x: 0, y: 0 }, camera);
      const bottomRight = screenToWorld(
        { x: viewportSize.width, y: viewportSize.height },
        camera
      );
      const viewportWorld: BoundingBox = {
        x: topLeft.x,
        y: topLeft.y,
        width: bottomRight.x - topLeft.x,
        height: bottomRight.y - topLeft.y,
      };
      const visibleStrokes = zoneStrokes.filter((s) => {
        const box = zoneStrokeBounds.get(s.id);
        return !box || isBoundingBoxInViewport(box, viewportWorld, 80);
      });
      drawInkStrokes(ctx, visibleStrokes, selectedStrokeIds);
    } else {
      drawInkStrokes(ctx, zoneStrokes, selectedStrokeIds);
    }

    // 2. Vẽ nét đang kéo trực tiếp
    if (activeStrokeRef.current) {
      drawInkStroke(ctx, activeStrokeRef.current);
    }

    // 3. Vẽ đường khoanh vùng Lasso / Math-Lasso nếu đang kéo
    if (lassoPath.length > 1) {
      const isMathLasso = penConfig.activeTool === 'math-lasso';
      ctx.save();
      ctx.strokeStyle = isMathLasso ? '#15803D' : '#4338CA';
      ctx.fillStyle = isMathLasso
        ? 'rgba(21, 128, 61, 0.12)'
        : 'rgba(67, 56, 202, 0.08)';
      ctx.lineWidth = 2 / Math.max(0.35, isInfinite ? camera.zoom : renderScale);
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(lassoPath[0].x, lassoPath[0].y);
      for (let i = 1; i < lassoPath.length; i++) {
        ctx.lineTo(lassoPath[i].x, lassoPath[i].y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 4. Vẽ khung Marquee cho công cụ cắt đề Slide Snip
    if (snipMarquee && snipMarquee.width > 2 && snipMarquee.height > 2) {
      ctx.save();
      ctx.strokeStyle = '#EA580C';
      ctx.fillStyle = 'rgba(234, 88, 12, 0.11)';
      ctx.lineWidth = 2.5 / Math.max(0.4, renderScale);
      ctx.setLineDash([8, 5]);
      ctx.fillRect(
        snipMarquee.x,
        snipMarquee.y,
        snipMarquee.width,
        snipMarquee.height
      );
      ctx.strokeRect(
        snipMarquee.x,
        snipMarquee.y,
        snipMarquee.width,
        snipMarquee.height
      );
      ctx.restore();
    }

    ctx.restore();
  }, [
    isInfinite,
    viewportSize.width,
    viewportSize.height,
    camera.panX,
    camera.panY,
    camera.zoom,
    stageWidth,
    stageHeight,
    renderScale,
    activeSlideCamera.zoom,
    zoneStrokes,
    zoneStrokeBounds,
    selectedStrokeIds,
    lassoPath,
    snipMarquee,
    penConfig.activeTool,
  ]);

  redrawCanvasRef.current = redrawCanvas;

  const scheduleRedraw = useCallback(() => {
    if (typeof requestAnimationFrame !== 'function') {
      redrawCanvasRef.current();
      return;
    }
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      redrawCanvasRef.current();
    });
  }, []);

  useEffect(() => {
    return () => {
      if (autoMagicTimerRef.current !== null) {
        window.clearTimeout(autoMagicTimerRef.current);
        autoMagicTimerRef.current = null;
      }
      if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    redrawCanvas();
  }, [redrawCanvas]);

  const convertRecognizedTextToBlock = useCallback(
    (
      rawText: string,
      bbox: BoundingBox,
      strokeIdsToReplace: string[],
      ocrLines?: Array<{
        text: string;
        confidence: number;
        bbox: [number, number, number, number];
      }>,
      forceMode: RecognitionForceMode = 'auto'
    ) => {
      const normalized = normalizeVietnameseText(rawText).trim();
      // Edge case: OCR trả về chuỗi rỗng -> giữ nguyên nét mực gốc!
      if (!normalized) return;

      const cfg = penConfigRef.current;
      const shouldBeMath =
        forceMode === 'math-only'
          ? true
          : forceMode === 'text-only'
            ? false
            : cfg.autoMagicMode === 'math-only'
              ? true
              : cfg.autoMagicMode === 'text-only'
                ? false
                : isLikelyMathExpression(normalized, ocrLines);

      const finalContent = shouldBeMath
        ? convertToLatex(normalized, ocrLines)
        : normalized;

      if (!finalContent) return;

      const idSet = new Set(strokeIdsToReplace);
      const blockX = isInfinite
        ? Math.round(bbox.x)
        : Math.max(12, Math.min(logicalSize.width - 180, Math.round(bbox.x)));
      const blockY = isInfinite
        ? Math.round(bbox.y)
        : Math.max(12, Math.round(bbox.y));
      const blockWidth = isInfinite
        ? Math.max(260, Math.round(Math.max(bbox.width + 80, 380)))
        : Math.max(
            260,
            Math.min(logicalSize.width - 24, Math.round(Math.max(bbox.width + 80, 380)))
          );

      const newBlock: NoteTextBlock = {
        id: generateId('blk'),
        zone,
        kind: shouldBeMath ? 'latex' : 'text',
        content: finalContent,
        rawRecognizedText: normalized,
        x: blockX,
        y: blockY,
        width: blockWidth,
        fontSize: shouldBeMath ? 24 : cfg.fontSize || 23,
        color:
          cfg.color === '#FACC15' || cfg.color === '#38BDF8'
            ? '#2C241B'
            : cfg.color || '#2C241B',
        fontFamily: cfg.fontFamily || 'Mali',
        createdAt: Date.now(),
      };

      onMutatePage((prev) => ({
        ...prev,
        strokes: prev.strokes.filter((s) => !idSet.has(s.id)),
        textBlocks: [...prev.textBlocks, newBlock],
      }));

      setSelectedStrokeIds(new Set());
      onSelectBlock(newBlock.id);
    },
    [zone, isInfinite, logicalSize.width, onMutatePage, onSelectBlock]
  );

  /**
   * Thực thi nhận diện OCR cho một danh sách nét bút cụ thể.
   */
  const runRecognitionForStrokes = useCallback(
    async (
      targetStrokes: InkStroke[],
      allowManualFallbackPrompt: boolean,
      forceMode: RecognitionForceMode = 'auto'
    ) => {
      const rendered = renderStrokesClusterForOcr(targetStrokes);
      // Nét chấm nhỏ < 8x8 -> bỏ qua, giữ nguyên nét mực
      if (!rendered) return;

      const targetIds = targetStrokes
        .filter((s) => s.tool !== 'highlighter')
        .map((s) => s.id);

      onRecognitionStatusChange?.(true);
      try {
        const result = await recognizeHandwritingImage(rendered.dataUrl);
        if (result.text && result.text.trim().length > 0) {
          convertRecognizedTextToBlock(
            result.text,
            rendered.bbox,
            targetIds,
            result.lines,
            forceMode
          );
        } else if (result.engine === 'fallback' && allowManualFallbackPrompt) {
          setFallbackPromptState({
            strokeIds: targetIds,
            bbox: rendered.bbox,
            draft: '',
            forceMode,
          });
        }
      } finally {
        onRecognitionStatusChange?.(false);
      }
    },
    [convertRecognizedTextToBlock, onRecognitionStatusChange]
  );

  // Đăng ký hàm "Nhận diện ngay" lên NotebookStudio
  useEffect(() => {
    registerManualRecognizeTrigger?.(zone, () => {
      const currentZoneStrokes = (pageRef.current.strokes || []).filter(
        (s) => s.zone === zone && s.tool !== 'highlighter'
      );
      if (currentZoneStrokes.length === 0) return;

      const target =
        selectedStrokeIds.size > 0
          ? currentZoneStrokes.filter((s) => selectedStrokeIds.has(s.id))
          : pendingClusterIdsRef.current.size > 0
            ? currentZoneStrokes.filter((s) => pendingClusterIdsRef.current.has(s.id))
            : currentZoneStrokes;

      pendingClusterIdsRef.current.clear();
      if (target.length > 0) {
        void runRecognitionForStrokes(target, true, 'auto');
      }
    });
  }, [zone, registerManualRecognizeTrigger, runRecognitionForStrokes, selectedStrokeIds]);

  // Chuyển tọa độ chuột màn hình sang tọa độ Thế giới (notes vô hạn) hoặc logic (slide)
  const getLogicalPoint = (e: React.PointerEvent): InkPoint => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) {
      return { x: 0, y: 0, pressure: 0.5, t: performance.now() };
    }

    if (isInfinite) {
      const world = screenToWorld(
        { x: e.clientX - rect.left, y: e.clientY - rect.top },
        cameraRef.current
      );
      return {
        x: world.x,
        y: world.y,
        pressure: e.pressure && e.pressure > 0 ? e.pressure : 0.5,
        t: performance.now(),
      };
    }

    const x = ((e.clientX - rect.left) / rect.width) * logicalSize.width;
    const y = ((e.clientY - rect.top) / rect.height) * logicalSize.height;
    return {
      x: Math.max(0, Math.min(logicalSize.width, x)),
      y: Math.max(0, Math.min(logicalSize.height, y)),
      pressure: e.pressure && e.pressure > 0 ? e.pressure : 0.5,
      t: performance.now(),
    };
  };

  // Khung bao các nét đang được chọn bằng Lasso
  const lassoSelectionBox = useMemo(() => {
    if (selectedStrokeIds.size === 0) return null;
    const picked = zoneStrokes.filter((s) => selectedStrokeIds.has(s.id));
    if (picked.length === 0) return null;
    return mergeBoundingBoxes(
      picked.map((s) => computeStrokeBoundingBox(s.points, s.size)),
      10
    );
  }, [selectedStrokeIds, zoneStrokes]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const isPanTrigger =
      e.button === 1 || penConfig.activeTool === 'pan' || spacePanActive;

    // Pan trực tiếp trên giấy vô hạn (chuột giữa, công cụ Pan, hoặc giữ phím Space)
    if (isInfinite && isPanTrigger) {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      infinitePanRef.current = {
        pointerId: e.pointerId,
        lastX: e.clientX,
        lastY: e.clientY,
      };
      setIsPanning(true);
      return;
    }

    // Pan trực tiếp trên vùng Slide khi đang phóng to > 100%
    if (!isInfinite && slideCameraRef.current.zoom > 1 && isPanTrigger) {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      slidePanRef.current = {
        pointerId: e.pointerId,
        lastX: e.clientX,
        lastY: e.clientY,
      };
      setIsPanning(true);
      return;
    }

    if (e.button !== 0) return;

    // Trên vùng Slide: nếu đang chọn công cụ Pan hoặc giữ phím Space -> nhường cho PageWorkspace kéo cuộn
    if (penConfig.activeTool === 'pan' || spacePanActive) {
      return;
    }

    // Hủy ngay bộ đếm Auto-Magic khi người dùng đặt bút viết nét kế tiếp!
    if (autoMagicTimerRef.current !== null) {
      window.clearTimeout(autoMagicTimerRef.current);
      autoMagicTimerRef.current = null;
    }

    onSelectBlock(null);
    const pt = getLogicalPoint(e);
    activePointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);

    const tool = penConfig.activeTool;

    if (tool === 'snip') {
      snipStartRef.current = { x: pt.x, y: pt.y };
      setSnipMarquee({ x: pt.x, y: pt.y, width: 0, height: 0 });
      return;
    }

    if (tool === 'math-lasso') {
      setSelectedStrokeIds(new Set());
      setLassoPath([{ x: pt.x, y: pt.y }]);
      return;
    }

    if (tool === 'lasso') {
      // Nếu nhấn bên trong khung đã chọn -> kéo di chuyển cụm nét!
      if (
        lassoSelectionBox &&
        pt.x >= lassoSelectionBox.x &&
        pt.x <= lassoSelectionBox.x + lassoSelectionBox.width &&
        pt.y >= lassoSelectionBox.y &&
        pt.y <= lassoSelectionBox.y + lassoSelectionBox.height
      ) {
        lassoMoveRef.current = { lastX: pt.x, lastY: pt.y };
        return;
      }

      setSelectedStrokeIds(new Set());
      setLassoPath([{ x: pt.x, y: pt.y }]);
      return;
    }

    if (tool === 'eraser') {
      const eraserRadius = Math.max(10, penConfig.size * 1.6);
      const hitAny = zoneStrokes.some((s) =>
        doesEraserHitStroke(s, pt, eraserRadius)
      );
      if (hitAny) {
        onMutatePage((prev) => ({
          ...prev,
          strokes: prev.strokes.filter(
            (s) => s.zone !== zone || !doesEraserHitStroke(s, pt, eraserRadius)
          ),
        }));
      }
      return;
    }

    // 4 loại bút vẽ: gel, fountain, highlighter, pixel
    setSelectedStrokeIds(new Set());
    const strokeTool = tool;
    activeStrokeRef.current = {
      id: generateId('stk'),
      zone,
      tool: strokeTool,
      color: penConfig.color,
      size: penConfig.size,
      opacity: strokeTool === 'highlighter' ? 0.35 : 1.0,
      points: [pt],
      createdAt: Date.now(),
    };
    scheduleRedraw();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (
      infinitePanRef.current &&
      infinitePanRef.current.pointerId === e.pointerId
    ) {
      const dx = e.clientX - infinitePanRef.current.lastX;
      const dy = e.clientY - infinitePanRef.current.lastY;
      infinitePanRef.current.lastX = e.clientX;
      infinitePanRef.current.lastY = e.clientY;
      updateInfiniteCamera((prev) => ({
        ...prev,
        panX: prev.panX + dx,
        panY: prev.panY + dy,
      }));
      return;
    }

    if (slidePanRef.current && slidePanRef.current.pointerId === e.pointerId) {
      const dx = e.clientX - slidePanRef.current.lastX;
      const dy = e.clientY - slidePanRef.current.lastY;
      slidePanRef.current.lastX = e.clientX;
      slidePanRef.current.lastY = e.clientY;
      const w = stageWidthRef.current;
      const h = stageHeightRef.current;
      updateSlideCamera((prev) => ({
        ...prev,
        ...clampSlidePan(prev.panX + dx, prev.panY + dy, prev.zoom, w, h, w, h),
      }));
      return;
    }

    if (activePointerIdRef.current !== e.pointerId) return;
    if (penConfig.activeTool === 'pan' || spacePanActive) return;

    const pt = getLogicalPoint(e);
    const tool = penConfig.activeTool;

    if (tool === 'snip' && snipStartRef.current) {
      const x = Math.min(snipStartRef.current.x, pt.x);
      const y = Math.min(snipStartRef.current.y, pt.y);
      const width = Math.abs(pt.x - snipStartRef.current.x);
      const height = Math.abs(pt.y - snipStartRef.current.y);
      setSnipMarquee({ x, y, width, height });
      return;
    }

    if (tool === 'math-lasso') {
      setLassoPath((prev) => [...prev, { x: pt.x, y: pt.y }]);
      return;
    }

    if (tool === 'lasso') {
      if (lassoMoveRef.current && selectedStrokeIds.size > 0) {
        const dx = pt.x - lassoMoveRef.current.lastX;
        const dy = pt.y - lassoMoveRef.current.lastY;
        lassoMoveRef.current = { lastX: pt.x, lastY: pt.y };
        onMutatePage(
          (prev) => ({
            ...prev,
            strokes: prev.strokes.map((s) =>
              s.zone === zone && selectedStrokeIds.has(s.id)
                ? translateStroke(s, dx, dy)
                : s
            ),
          }),
          false
        );
        return;
      }

      setLassoPath((prev) => [...prev, { x: pt.x, y: pt.y }]);
      return;
    }

    if (tool === 'eraser') {
      const eraserRadius = Math.max(10, penConfig.size * 1.6);
      const hitAny = zoneStrokes.some((s) =>
        doesEraserHitStroke(s, pt, eraserRadius)
      );
      if (hitAny) {
        onMutatePage((prev) => ({
          ...prev,
          strokes: prev.strokes.filter(
            (s) => s.zone !== zone || !doesEraserHitStroke(s, pt, eraserRadius)
          ),
        }));
      }
      return;
    }

    if (activeStrokeRef.current) {
      const pts = activeStrokeRef.current.points;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.2) {
        pts.push(pt);
        scheduleRedraw();
      }
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (
      infinitePanRef.current &&
      infinitePanRef.current.pointerId === e.pointerId
    ) {
      infinitePanRef.current = null;
      setIsPanning(false);
      try {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore if not captured
      }
      return;
    }

    if (slidePanRef.current && slidePanRef.current.pointerId === e.pointerId) {
      slidePanRef.current = null;
      setIsPanning(false);
      try {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore if not captured
      }
      return;
    }

    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured
    }

    const tool = penConfig.activeTool;

    if (tool === 'snip') {
      const marquee = snipMarquee;
      snipStartRef.current = null;
      setSnipMarquee(null);
      if (zone === 'slide' && marquee && marquee.width >= 16 && marquee.height >= 16) {
        onSnipFromSlide(marquee);
      }
      return;
    }

    if (tool === 'math-lasso') {
      if (lassoPath.length >= 3) {
        const pickedStrokes = zoneStrokes.filter(
          (s) => s.tool !== 'highlighter' && isStrokeInsideLasso(s, lassoPath)
        );
        if (pickedStrokes.length > 0) {
          void runRecognitionForStrokes(pickedStrokes, true, 'math-only');
        }
      }
      setLassoPath([]);
      return;
    }

    if (tool === 'lasso') {
      if (lassoMoveRef.current) {
        lassoMoveRef.current = null;
        return;
      }
      if (lassoPath.length >= 3) {
        const picked = new Set<string>();
        for (const s of zoneStrokes) {
          if (isStrokeInsideLasso(s, lassoPath)) {
            picked.add(s.id);
          }
        }
        setSelectedStrokeIds(picked);
      }
      setLassoPath([]);
      return;
    }

    if (activeStrokeRef.current) {
      const rawStroke = activeStrokeRef.current;
      activeStrokeRef.current = null;
      const minDist = userSettings?.strokeMinDistance ?? 1.5;
      const finishedStroke: InkStroke = {
        ...rawStroke,
        points:
          minDist > 0
            ? decimateStrokePoints(rawStroke.points, minDist)
            : rawStroke.points,
      };

      onMutatePage((prev) => ({
        ...prev,
        strokes: [...prev.strokes, finishedStroke],
      }));

      // Bắt đầu đếm ngược Auto-Magic tại thời điểm nhấc bút
      if (finishedStroke.tool !== 'highlighter') {
        pendingClusterIdsRef.current.add(finishedStroke.id);

        if (penConfigRef.current.autoMagicEnabled) {
          if (autoMagicTimerRef.current !== null) {
            window.clearTimeout(autoMagicTimerRef.current);
          }
          autoMagicTimerRef.current = window.setTimeout(() => {
            autoMagicTimerRef.current = null;
            const clusterIds = new Set(pendingClusterIdsRef.current);
            pendingClusterIdsRef.current.clear();

            if (clusterIds.size === 0) return;
            const clusterStrokes = (pageRef.current.strokes || []).filter(
              (s) => s.zone === zone && clusterIds.has(s.id)
            );
            if (clusterStrokes.length > 0) {
              void runRecognitionForStrokes(clusterStrokes, false, 'auto');
            }
          }, penConfigRef.current.autoMagicDelayMs || 950);
        }
      }
    }
  };

  const cursorStyle = isPanning
    ? 'grabbing'
    : penConfig.activeTool === 'pan' || spacePanActive
      ? 'grab'
      : penConfig.activeTool === 'snip'
        ? 'crosshair'
        : penConfig.activeTool === 'eraser'
          ? 'cell'
          : 'crosshair';

  const resolvedPalette = useMemo(
    () => resolvePaperPalette(paperTheme, userSettings),
    [paperTheme, userSettings]
  );

  const patternBg = useMemo(
    () =>
      isInfinite
        ? computePaperPatternBackground(
            userSettings?.paperPattern ?? 'dots',
            userSettings?.gridSpacing ?? 22,
            resolvedPalette.dot,
            userSettings?.gridOpacity ?? 85,
            camera.panX,
            camera.panY,
            camera.zoom
          )
        : undefined,
    [
      isInfinite,
      userSettings,
      resolvedPalette.dot,
      camera.panX,
      camera.panY,
      camera.zoom,
    ]
  );

  // Tọa độ tâm màn hình hiển thị trên HUD giấy vô hạn
  const centerWorld = useMemo(
    () =>
      isInfinite
        ? screenToWorld(
            { x: viewportSize.width / 2, y: viewportSize.height / 2 },
            camera
          )
        : { x: 0, y: 0 },
    [isInfinite, viewportSize.width, viewportSize.height, camera]
  );

  // Tính tọa độ màn hình cho khung bao Lasso & thanh nổi
  const lassoScreenRect = useMemo(() => {
    if (!lassoSelectionBox) return null;
    if (isInfinite) {
      const topLeft = worldToScreen(
        { x: lassoSelectionBox.x, y: lassoSelectionBox.y },
        camera
      );
      return {
        x: topLeft.x,
        y: topLeft.y,
        width: lassoSelectionBox.width * camera.zoom,
        height: lassoSelectionBox.height * camera.zoom,
      };
    }
    return {
      x: lassoSelectionBox.x * renderScale,
      y: lassoSelectionBox.y * renderScale,
      width: lassoSelectionBox.width * renderScale,
      height: lassoSelectionBox.height * renderScale,
    };
  }, [lassoSelectionBox, isInfinite, camera, renderScale]);

  const lassoToolbarPos = useMemo(() => {
    if (!lassoSelectionBox || !lassoScreenRect) return null;
    const rawX = isInfinite
      ? lassoScreenRect.x
      : lassoSelectionBox.x * renderScale * activeSlideCamera.zoom +
        activeSlideCamera.panX;
    const rawY = isInfinite
      ? lassoScreenRect.y
      : lassoSelectionBox.y * renderScale * activeSlideCamera.zoom +
        activeSlideCamera.panY;
    const maxW = isInfinite ? viewportSize.width : stageWidth;
    const maxH = isInfinite ? viewportSize.height : stageHeight;
    return {
      left: Math.min(Math.max(8, maxW - 340), Math.max(8, rawX)),
      top: Math.min(Math.max(8, maxH - 52), Math.max(8, rawY - 44)),
    };
  }, [
    lassoSelectionBox,
    lassoScreenRect,
    isInfinite,
    renderScale,
    activeSlideCamera.zoom,
    activeSlideCamera.panX,
    activeSlideCamera.panY,
    viewportSize.width,
    viewportSize.height,
    stageWidth,
    stageHeight,
  ]);

  const fallbackScreenPos = useMemo(() => {
    if (!fallbackPromptState) return null;
    const rawPos = isInfinite
      ? worldToScreen(
          { x: fallbackPromptState.bbox.x, y: fallbackPromptState.bbox.y },
          camera
        )
      : {
          x:
            fallbackPromptState.bbox.x * renderScale * activeSlideCamera.zoom +
            activeSlideCamera.panX,
          y:
            fallbackPromptState.bbox.y * renderScale * activeSlideCamera.zoom +
            activeSlideCamera.panY,
        };
    const maxW = isInfinite ? viewportSize.width : stageWidth;
    const maxH = isInfinite ? viewportSize.height : stageHeight;
    return {
      left: Math.min(Math.max(12, maxW - 320), Math.max(12, rawPos.x)),
      top: Math.min(Math.max(12, maxH - 180), Math.max(12, rawPos.y)),
    };
  }, [
    fallbackPromptState,
    isInfinite,
    camera,
    renderScale,
    activeSlideCamera.zoom,
    activeSlideCamera.panX,
    activeSlideCamera.panY,
    viewportSize.width,
    viewportSize.height,
    stageWidth,
    stageHeight,
  ]);

  const handleHudZoom = (deltaFactor: number) => {
    const centerScreen = {
      x: viewportSize.width / 2,
      y: viewportSize.height / 2,
    };
    updateInfiniteCamera((prev) =>
      zoomCameraAtScreenPoint(prev, prev.zoom * deltaFactor, centerScreen)
    );
  };

  const handleHudZoomReset100 = () => {
    const centerScreen = {
      x: viewportSize.width / 2,
      y: viewportSize.height / 2,
    };
    updateInfiniteCamera((prev) =>
      zoomCameraAtScreenPoint(prev, 1, centerScreen)
    );
  };

  const handleHudResetOrigin = () => {
    updateInfiniteCamera({ ...DEFAULT_INFINITE_CAMERA });
  };

  const handleHudFitContent = () => {
    const bounds = computeInfiniteNotesBounds(page, 64);
    const fitCam = computeFitCameraForBounds(
      bounds,
      viewportSize.width,
      viewportSize.height,
      36
    );
    updateInfiniteCamera(fitCam);
  };

  const renderBlocks = () => (
    <>
      {zoneSnipBlocks.map((snip) => (
        <SnipImageBlockItem
          key={snip.id}
          lang={lang}
          snip={snip}
          renderScale={isInfinite ? 1 : renderScale}
          dragScale={isInfinite ? camera.zoom : renderScale * activeSlideCamera.zoom}
          allowNegativeCoords={isInfinite}
          selected={selectedBlockId === snip.id}
          onSelect={(id) => onSelectBlock(id)}
          onUpdate={(id, patch: Partial<SnipImageBlock>) => {
            onMutatePage((prev) => ({
              ...prev,
              snipBlocks: prev.snipBlocks.map((b) =>
                b.id === id ? { ...b, ...patch } : b
              ),
            }));
          }}
          onDelete={(id) => {
            onMutatePage((prev) => ({
              ...prev,
              snipBlocks: prev.snipBlocks.filter((b) => b.id !== id),
            }));
            onSelectBlock(null);
          }}
        />
      ))}

      {zoneTextBlocks.map((blk) => (
        <NoteTextBlockItem
          key={blk.id}
          lang={lang}
          block={blk}
          renderScale={isInfinite ? 1 : renderScale}
          dragScale={isInfinite ? camera.zoom : renderScale * activeSlideCamera.zoom}
          allowNegativeCoords={isInfinite}
          selected={selectedBlockId === blk.id}
          onSelect={(id) => onSelectBlock(id)}
          onUpdate={(id, patch) => {
            onMutatePage((prev) => ({
              ...prev,
              textBlocks: prev.textBlocks.map((b) =>
                b.id === id ? { ...b, ...patch } : b
              ),
            }));
          }}
          onOpenLatexModal={onOpenLatexModalForBlock}
          onDelete={(id) => {
            onMutatePage((prev) => ({
              ...prev,
              textBlocks: prev.textBlocks.filter((b) => b.id !== id),
            }));
            onSelectBlock(null);
          }}
        />
      ))}
    </>
  );

  const canvasNode = (
    <canvas
      ref={canvasRef}
      className="note-ink-canvas"
      style={{
        cursor: cursorStyle,
        pointerEvents:
          !isInfinite &&
          activeSlideCamera.zoom <= 1 &&
          (penConfig.activeTool === 'pan' || spacePanActive)
            ? 'none'
            : 'auto',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      onPointerCancel={handlePointerUpOrCancel}
    />
  );

  const lassoDashedBoxNode =
    lassoScreenRect && selectedStrokeIds.size > 0 ? (
      <div
        style={{
          position: 'absolute',
          left: lassoScreenRect.x,
          top: lassoScreenRect.y,
          width: lassoScreenRect.width,
          height: lassoScreenRect.height,
          border: '2px dashed #4338CA',
          borderRadius: 8,
          background: 'rgba(67, 56, 202, 0.05)',
          pointerEvents: 'none',
          zIndex: 12,
        }}
      />
    ) : null;

  return (
    <div
      ref={stageRef}
      className={`note-surface-stage ${
        isInfinite
          ? `note-surface-stage-infinite dot-grid-paper paper-theme-${paperTheme}${
              resolvedPalette.isDark ? ' paper-surface-dark' : ''
            }`
          : 'note-surface-stage-slide'
      }`}
      data-paper-pattern={isInfinite ? (userSettings?.paperPattern ?? 'dots') : undefined}
      onPointerDownCapture={() => onActivateZone?.(zone)}
      onDragEnter={handleStageDragEnter}
      onDragOver={handleStageDragOver}
      onDragLeave={handleStageDragLeave}
      onDrop={handleStageDrop}
      style={
        isInfinite
          ? {
              backgroundColor: resolvedPalette.bg,
              backgroundImage: patternBg?.backgroundImage,
              backgroundSize: patternBg?.backgroundSize,
              backgroundPosition: patternBg?.backgroundPosition,
            }
          : {
              height: stageHeight,
            }
      }
    >
      {isInfinite ? (
        <>
          {/* Lớp Canvas vẽ mực tốc độ cao */}
          {canvasNode}

          {/* Khung bao đứt nét trực quan quanh cụm nét Lasso */}
          {lassoDashedBoxNode}

          {/* Lớp hiển thị Khối ảnh Snip và Khối Chữ Cute / Công thức KaTeX */}
          <div className="note-blocks-layer">
            <div
              className="infinite-world-layer"
              style={{
                transform: `translate(${camera.panX}px, ${camera.panY}px) scale(${camera.zoom})`,
              }}
            >
              {renderBlocks()}
            </div>
          </div>
        </>
      ) : (
        <div
          ref={slideContentRef}
          className="slide-zoom-layer"
          data-testid="slide-zoom-layer"
          style={{
            width: stageWidth,
            height: stageHeight,
            transform: `translate(${activeSlideCamera.panX}px, ${activeSlideCamera.panY}px) scale(${activeSlideCamera.zoom})`,
          }}
        >
          {/* Nền ảnh Slide nếu là vùng 'slide' */}
          {zone === 'slide' && page.slideImageDataUrl && (
            <img
              src={page.slideImageDataUrl}
              alt={page.title}
              draggable={false}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'fill',
                pointerEvents: 'none',
                zIndex: 1,
              }}
            />
          )}

          {/* Lớp Canvas vẽ mực tốc độ cao */}
          {canvasNode}

          {/* Khung bao đứt nét trực quan quanh cụm nét Lasso (tự scale theo Slide) */}
          {lassoDashedBoxNode}

          {/* Lớp hiển thị Khối ảnh Snip và Khối Chữ Cute / Công thức KaTeX */}
          <div className="note-blocks-layer">{renderBlocks()}</div>
        </div>
      )}

      {isImageDragOver && (
        <div
          className="surface-drop-highlight"
          data-testid={`surface-drop-highlight-${zone}`}
        >
          <span>
            {t(
              lang,
              zone === 'slide' ? 'dropImageOnSlideHint' : 'dropImageOnNotesHint'
            )}
          </span>
        </div>
      )}

      {/* Banner hướng dẫn nhỏ khi chọn công cụ Snip trên vùng Slide */}
      {zone === 'slide' && penConfig.activeTool === 'snip' && (
        <div
          style={{
            position: 'absolute',
            top: 10,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 25,
            background: '#EA580C',
            color: '#FFFDF8',
            padding: '5px 12px',
            borderRadius: 8,
            border: '2px solid #2C241B',
            boxShadow: '2px 2px 0px #2C241B',
            fontSize: 12.5,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            pointerEvents: 'none',
          }}
        >
          <Scissors size={14} />
          <span>{t(lang, 'snipInstruction')}</span>
        </div>
      )}

      {/* Banner hướng dẫn khi chọn công cụ ∑ Khoanh Toán */}
      {penConfig.activeTool === 'math-lasso' && (
        <div
          style={{
            position: 'absolute',
            top: 10,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 25,
            background: '#15803D',
            color: '#FFFDF8',
            padding: '5px 12px',
            borderRadius: 8,
            border: '2px solid #2C241B',
            boxShadow: '2px 2px 0px #2C241B',
            fontSize: 12.5,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          <Sigma size={14} />
          <span>{t(lang, 'mathLassoInstruction')}</span>
        </div>
      )}

      {/* Thanh hành động nổi cho vùng chọn Lasso (3 nút: ✎ Chữ Cute | ∑ Chuyển LaTeX | Xóa nét) */}
      {lassoToolbarPos && selectedStrokeIds.size > 0 && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            left: lassoToolbarPos.left,
            top: lassoToolbarPos.top,
            zIndex: 28,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            background: '#FFFDF8',
            border: '2px solid #2C241B',
            borderRadius: 8,
            padding: '4px 8px',
            boxShadow: '3px 3px 0px #2C241B',
          }}
        >
          <button
            type="button"
            className="pixel-btn pixel-btn-sm pixel-btn-indigo"
            onClick={() => {
              const picked = zoneStrokes.filter((s) =>
                selectedStrokeIds.has(s.id)
              );
              void runRecognitionForStrokes(picked, true, 'text-only');
            }}
          >
            <Type size={13} />
            {t(lang, 'lassoConvertTextBtn')}
          </button>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm pixel-btn-sage"
            onClick={() => {
              const picked = zoneStrokes.filter((s) =>
                selectedStrokeIds.has(s.id)
              );
              void runRecognitionForStrokes(picked, true, 'math-only');
            }}
          >
            <Sigma size={13} />
            {t(lang, 'lassoConvertLatexBtn')}
          </button>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            style={{ color: 'var(--danger-red)' }}
            onClick={() => {
              onMutatePage((prev) => ({
                ...prev,
                strokes: prev.strokes.filter(
                  (s) => !selectedStrokeIds.has(s.id)
                ),
              }));
              setSelectedStrokeIds(new Set());
            }}
          >
            <Trash2 size={13} />
            {t(lang, 'lassoDeleteBtn')}
          </button>
        </div>
      )}

      {/* Hộp nhập nhanh dự phòng khi chạy trên Web độc lập không có Apple Vision */}
      {fallbackPromptState && fallbackScreenPos && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            left: fallbackScreenPos.left,
            top: fallbackScreenPos.top,
            width: 308,
            zIndex: 40,
            background: '#FFFDF8',
            border: '2.5px solid #2C241B',
            borderRadius: 10,
            padding: 12,
            boxShadow: '4px 4px 0px #2C241B',
          }}
        >
          <div
            className="font-pixel"
            style={{
              fontSize: 19,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 6,
            }}
          >
            <span>{t(lang, 'manualRecognizePromptTitle')}</span>
            <button
              type="button"
              onClick={() => setFallbackPromptState(null)}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              <X size={14} />
            </button>
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginBottom: 8 }}>
            {t(lang, 'manualRecognizeHint')}
          </div>
          <input
            type="text"
            className="pixel-input"
            autoFocus
            value={fallbackPromptState.draft}
            placeholder="VD: Ghi chú  hoặc  int_0^1 x^2 dx"
            onChange={(e) =>
              setFallbackPromptState((prev) =>
                prev ? { ...prev, draft: e.target.value } : null
              )
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter' && fallbackPromptState.draft.trim()) {
                convertRecognizedTextToBlock(
                  fallbackPromptState.draft,
                  fallbackPromptState.bbox,
                  fallbackPromptState.strokeIds,
                  undefined,
                  fallbackPromptState.forceMode
                );
                setFallbackPromptState(null);
              }
              if (e.key === 'Escape') {
                setFallbackPromptState(null);
              }
            }}
            style={{ width: '100%', marginBottom: 8 }}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
            <button
              type="button"
              className="pixel-btn pixel-btn-sm pixel-btn-sage"
              onClick={() => {
                if (fallbackPromptState.draft.trim()) {
                  convertRecognizedTextToBlock(
                    fallbackPromptState.draft,
                    fallbackPromptState.bbox,
                    fallbackPromptState.strokeIds,
                    undefined,
                    fallbackPromptState.forceMode
                  );
                }
                setFallbackPromptState(null);
              }}
            >
              <Check size={13} /> OK
            </button>
          </div>
        </div>
      )}

      {/* Gợi ý kéo trượt khi Slide đang phóng to > 100% */}
      {!isInfinite && activeSlideCamera.zoom > 1 && (
        <div
          className="slide-zoom-pan-hint"
          data-testid="slide-zoom-pan-hint"
        >
          {t(lang, 'slideZoomPanHint')}
        </div>
      )}

      {/* Thanh HUD điều hướng góc dưới-phải cho giấy vô hạn */}
      {isInfinite && (userSettings?.showInfiniteHud ?? true) && (
        <div
          className="infinite-notes-hud"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          title={t(lang, 'hudInfiniteHint')}
        >
          <span className="infinite-notes-hud-coords">
            X: {Math.round(centerWorld.x)}, Y: {Math.round(centerWorld.y)}
          </span>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 3,
              background: '#FAF5EA',
              border: '1.5px solid var(--ink-border)',
              borderRadius: 6,
              padding: '1px 4px',
            }}
          >
            <button
              type="button"
              onClick={() => handleHudZoom(1 / 1.15)}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                padding: 2,
              }}
              aria-label="Zoom out notes"
            >
              <ZoomOut size={13} />
            </button>
            <span
              className="font-pixel"
              onClick={handleHudZoomReset100}
              style={{
                fontSize: 16,
                minWidth: 38,
                textAlign: 'center',
                cursor: 'pointer',
              }}
              title="100%"
            >
              {Math.round(camera.zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => handleHudZoom(1.15)}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                padding: 2,
              }}
              aria-label="Zoom in notes"
            >
              <ZoomIn size={13} />
            </button>
          </div>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={handleHudResetOrigin}
            style={{ padding: '3px 7px', fontSize: 11.5 }}
          >
            <Compass size={12} />
            {t(lang, 'hudResetOrigin')}
          </button>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={handleHudFitContent}
            style={{ padding: '3px 7px', fontSize: 11.5 }}
          >
            <Maximize2 size={12} />
            {t(lang, 'hudFitContent')}
          </button>
        </div>
      )}
    </div>
  );
};
