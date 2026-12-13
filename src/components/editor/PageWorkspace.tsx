import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ClipboardPaste,
  Eraser,
  ImagePlus,
  Maximize2,
  Minimize2,
  Presentation,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import { cropSlideSnipDataUrl } from '../../services/pageCompositor';
import type {
  BoundingBox,
  CreamPaperTheme,
  InfiniteCamera,
  LanguageCode,
  NoteTextBlock,
  PenToolConfig,
  SlidePage,
  SlideZoomCamera,
  SnipImageBlock,
  SurfaceZone,
} from '../../types/notebook';
import { generateId } from '../../utils/id';
import {
  DEFAULT_INFINITE_CAMERA,
  MAX_INFINITE_ZOOM,
  MIN_INFINITE_ZOOM,
  screenToWorld,
  stepInfiniteZoom,
  zoomCameraAtScreenPoint,
} from '../../utils/infiniteCanvas';
import {
  DEFAULT_SLIDE_ZOOM_CAMERA,
  SLIDE_ZOOM_MAX,
  SLIDE_ZOOM_MIN,
  stepSlideZoom,
  zoomSlideAtPoint,
} from '../../utils/slideZoom';
import {
  clampSplitRatio,
  computeRatioFromPointer,
  DEFAULT_SPLIT_RATIO,
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  SPLIT_RATIO_PRESETS,
} from '../../utils/splitScreen';
import type { AppUserSettings } from '../../utils/userSettings';
import { NoteSurface } from './NoteSurface';

interface PageWorkspaceProps {
  lang: LanguageCode;
  page: SlidePage;
  paperTheme: CreamPaperTheme;
  zoom: number;
  penConfig: PenToolConfig;
  selectedBlockId: string | null;
  onSelectBlock: (id: string | null) => void;
  onMutatePage: (updater: (prev: SlidePage) => SlidePage, recordHistory?: boolean) => void;
  onSwitchToolAfterSnip: () => void;
  onOpenLatexModalForBlock: (block: NoteTextBlock) => void;
  onRecognitionStatusChange: (recognizing: boolean) => void;
  registerManualRecognizeTrigger: (zone: SurfaceZone, fn: () => void) => void;
  onNotesCameraChange?: (camera: InfiniteCamera) => void;
  splitRatio?: number;
  splitSwapped?: boolean;
  isCompactHalfScreen?: boolean;
  onChangeSplitRatio?: (ratio: number) => void;
  onToggleSplitSwapped?: () => void;
  activePasteZone?: SurfaceZone;
  onActivateZone?: (zone: SurfaceZone) => void;
  onRequestPasteImage?: (targetZone: SurfaceZone) => void;
  onRequestInsertImageFile?: (
    file: File,
    targetZone: SurfaceZone,
    anchor?: { x: number; y: number }
  ) => void;
  onNotesViewportSizeChange?: (size: { width: number; height: number }) => void;
  userSettings?: AppUserSettings;
}

export const PageWorkspace: React.FC<PageWorkspaceProps> = ({
  lang,
  page,
  paperTheme,
  zoom,
  penConfig,
  selectedBlockId,
  onSelectBlock,
  onMutatePage,
  onSwitchToolAfterSnip,
  onOpenLatexModalForBlock,
  onRecognitionStatusChange,
  registerManualRecognizeTrigger,
  onNotesCameraChange,
  splitRatio,
  splitSwapped = false,
  isCompactHalfScreen = false,
  onChangeSplitRatio,
  onToggleSplitSwapped,
  activePasteZone,
  onActivateZone,
  onRequestPasteImage,
  onRequestInsertImageFile,
  onNotesViewportSizeChange,
  userSettings,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const splitGridRef = useRef<HTMLDivElement | null>(null);
  const slideImageInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [spacePanActive, setSpacePanActive] = useState(false);
  const panDragRef = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);

  const safeRatio = clampSplitRatio(splitRatio ?? DEFAULT_SPLIT_RATIO);
  const leftPercent = Math.round(safeRatio * 100);
  const rightPercent = 100 - leftPercent;

  // Xử lý kéo thả thanh phân cách chia đôi Slide | Giấy
  useEffect(() => {
    if (!isDraggingSplit) return;

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: PointerEvent) => {
      const rect = splitGridRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const nextRatio = computeRatioFromPointer(ev.clientX, rect.left, rect.width);
      onChangeSplitRatio?.(nextRatio);
    };

    const onUp = () => {
      setIsDraggingSplit(false);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);

    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDraggingSplit, onChangeSplitRatio]);

  const handleDividerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingSplit(true);
  };

  const handleDividerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onChangeSplitRatio?.(clampSplitRatio(safeRatio - 0.05));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onChangeSplitRatio?.(clampSplitRatio(safeRatio + 0.05));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChangeSplitRatio?.(MIN_SPLIT_RATIO);
    } else if (e.key === 'End') {
      e.preventDefault();
      onChangeSplitRatio?.(MAX_SPLIT_RATIO);
    } else if (e.key === 'Enter' || e.key === '0') {
      e.preventDefault();
      onChangeSplitRatio?.(DEFAULT_SPLIT_RATIO);
    }
  };

  // Quản lý camera giấy vô hạn riêng cho từng trang theo page.id
  const cameraByPageRef = useRef<Record<string, InfiniteCamera>>({});
  const [notesCamera, setNotesCamera] = useState<InfiniteCamera>(() => ({
    ...DEFAULT_INFINITE_CAMERA,
  }));
  const notesCameraRef = useRef<InfiniteCamera>(notesCamera);
  notesCameraRef.current = notesCamera;

  useEffect(() => {
    const saved = cameraByPageRef.current[page.id] ?? {
      ...DEFAULT_INFINITE_CAMERA,
    };
    setNotesCamera(saved);
    onNotesCameraChange?.(saved);
  }, [page.id, onNotesCameraChange]);

  const handleChangeNotesCamera = useCallback(
    (updater: InfiniteCamera | ((prev: InfiniteCamera) => InfiniteCamera)) => {
      setNotesCamera((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        cameraByPageRef.current[page.id] = next;
        onNotesCameraChange?.(next);
        return next;
      });
    },
    [page.id, onNotesCameraChange]
  );

  // Quản lý Slide Zoom & Focus Slide độc lập cho vùng Slide
  const [slideCamera, setSlideCamera] = useState<SlideZoomCamera>(() => ({
    ...DEFAULT_SLIDE_ZOOM_CAMERA,
  }));
  const [isSlideFocused, setIsSlideFocused] = useState(false);
  const [isNotesMinimized, setIsNotesMinimized] = useState(false);
  const [isNotesFocused, setIsNotesFocused] = useState(false);
  const notesViewportSizeRef = useRef<{ width: number; height: number }>({
    width: 720,
    height: 640,
  });

  const handleNotesViewportSize = useCallback(
    (size: { width: number; height: number }) => {
      notesViewportSizeRef.current = size;
      onNotesViewportSizeChange?.(size);
    },
    [onNotesViewportSizeChange]
  );

  const handleStepNotesZoom = useCallback(
    (direction: 'in' | 'out') => {
      const vp = notesViewportSizeRef.current;
      const focal = { x: vp.width / 2, y: vp.height / 2 };
      handleChangeNotesCamera((prev) =>
        zoomCameraAtScreenPoint(prev, stepInfiniteZoom(prev.zoom, direction), focal)
      );
    },
    [handleChangeNotesCamera]
  );

  const handleSetNotesZoom = useCallback(
    (targetZoom: number) => {
      const vp = notesViewportSizeRef.current;
      const focal = { x: vp.width / 2, y: vp.height / 2 };
      handleChangeNotesCamera((prev) =>
        zoomCameraAtScreenPoint(prev, targetZoom, focal)
      );
    },
    [handleChangeNotesCamera]
  );

  const handleResetNotesZoom = useCallback(() => {
    const vp = notesViewportSizeRef.current;
    const focal = { x: vp.width / 2, y: vp.height / 2 };
    handleChangeNotesCamera((prev) => zoomCameraAtScreenPoint(prev, 1, focal));
  }, [handleChangeNotesCamera]);
  const slideViewportSizeRef = useRef<{ width: number; height: number }>({
    width: 640,
    height: 360,
  });

  const showSlideZone =
    page.layout !== 'blank-dot' && Boolean(page.slideImageDataUrl);

  useEffect(() => {
    setSlideCamera({ ...DEFAULT_SLIDE_ZOOM_CAMERA });
    setIsSlideFocused(false);
    setIsNotesFocused(false);
  }, [page.id]);

  useEffect(() => {
    if (!showSlideZone) {
      setIsSlideFocused(false);
      setIsNotesFocused(false);
      setSlideCamera({ ...DEFAULT_SLIDE_ZOOM_CAMERA });
    }
  }, [showSlideZone]);

  useEffect(() => {
    if (!isSlideFocused && !isNotesFocused) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      setIsSlideFocused(false);
      setIsNotesFocused(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isSlideFocused, isNotesFocused]);

  // Phím tắt Mac ⌘+ / ⌘- / ⌘0 để zoom vùng đang chọn (Slide hoặc Giấy vô hạn)
  useEffect(() => {
    const onZoomKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      const isZoomIn = e.key === '=' || e.key === '+';
      const isZoomOut = e.key === '-' || e.key === '_';
      const isZoomReset = e.key === '0';
      if (!isZoomIn && !isZoomOut && !isZoomReset) return;

      e.preventDefault();
      const targetZone: SurfaceZone =
        showSlideZone && isSlideFocused
          ? 'slide'
          : (showSlideZone && isNotesFocused) || !showSlideZone
            ? 'notes'
            : activePasteZone === 'slide'
              ? 'slide'
              : 'notes';

      if (targetZone === 'slide') {
        if (isZoomReset) {
          setSlideCamera({ ...DEFAULT_SLIDE_ZOOM_CAMERA });
        } else {
          const w = slideViewportSizeRef.current.width;
          const h = slideViewportSizeRef.current.height;
          setSlideCamera((prev) =>
            zoomSlideAtPoint(
              prev,
              stepSlideZoom(prev.zoom, isZoomIn ? 'in' : 'out'),
              w / 2,
              h / 2,
              w,
              h,
              w,
              h
            )
          );
        }
      } else {
        if (isZoomReset) {
          handleResetNotesZoom();
        } else {
          handleStepNotesZoom(isZoomIn ? 'in' : 'out');
        }
      }
    };
    window.addEventListener('keydown', onZoomKey);
    return () => window.removeEventListener('keydown', onZoomKey);
  }, [
    activePasteZone,
    isSlideFocused,
    isNotesFocused,
    showSlideZone,
    handleStepNotesZoom,
    handleResetNotesZoom,
  ]);

  const handleSlideViewportSizeChange = useCallback(
    (size: { width: number; height: number }) => {
      slideViewportSizeRef.current = size;
    },
    []
  );

  const handleStepSlideZoom = (direction: 'in' | 'out') => {
    const { width: w, height: h } = slideViewportSizeRef.current;
    setSlideCamera((prev) =>
      zoomSlideAtPoint(
        prev,
        stepSlideZoom(prev.zoom, direction),
        w / 2,
        h / 2,
        w,
        h,
        w,
        h
      )
    );
  };

  const handleResetSlideZoom = () => {
    setSlideCamera({ ...DEFAULT_SLIDE_ZOOM_CAMERA });
  };

  // Giữ phím Space để kéo trượt bàn làm việc nhanh
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        setSpacePanActive(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePanActive(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (penConfig.activeTool !== 'pan' && !spacePanActive) return;
    const vp = viewportRef.current;
    if (!vp) return;
    panDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: vp.scrollLeft,
      scrollTop: vp.scrollTop,
    };
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panDragRef.current || !viewportRef.current) return;
    const dx = e.clientX - panDragRef.current.startX;
    const dy = e.clientY - panDragRef.current.startY;
    viewportRef.current.scrollLeft = panDragRef.current.scrollLeft - dx;
    viewportRef.current.scrollTop = panDragRef.current.scrollTop - dy;
  };

  const handleViewportPointerUp = () => {
    panDragRef.current = null;
  };

  // Xử lý cắt vùng bài tập từ Slide dán sang vùng đang nhìn thấy trên Giấy chấm bi vô hạn
  const handleSnipFromSlide = async (cropBox: BoundingBox) => {
    const pngUrl = await cropSlideSnipDataUrl(page, cropBox);
    if (!pngUrl) return;

    const targetWidth = Math.min(680, Math.max(240, Math.round(cropBox.width * 0.85)));
    const aspect = cropBox.height / Math.max(1, cropBox.width);
    const targetHeight = Math.max(70, Math.round(targetWidth * aspect));

    const anchor = screenToWorld({ x: 80, y: 60 }, notesCameraRef.current);
    const nearbySnips = (page.snipBlocks || []).filter(
      (b) =>
        b.zone === 'notes' &&
        Math.abs(b.x - anchor.x) < 260 &&
        Math.abs(b.y - anchor.y) < 400
    );
    const offsetCount = nearbySnips.length;

    const newSnip: SnipImageBlock = {
      id: generateId('snip'),
      zone: 'notes',
      imageDataUrl: pngUrl,
      x: Math.round(anchor.x + offsetCount * 24),
      y: Math.round(anchor.y + offsetCount * 28),
      width: targetWidth,
      height: targetHeight,
      caption: t(lang, 'snipDefaultCaption'),
      createdAt: Date.now(),
    };

    onMutatePage((prev) => ({
      ...prev,
      snipBlocks: [...prev.snipBlocks, newSnip],
    }));

    onSelectBlock(newSnip.id);
    onSwitchToolAfterSnip();
  };

  const effectiveSlideFocus = showSlideZone && isSlideFocused;
  const effectiveNotesFocus = showSlideZone && !effectiveSlideFocus && isNotesFocused;
  const isSplitMode =
    showSlideZone && !effectiveSlideFocus && !effectiveNotesFocus && page.layout === 'split';

  const layoutClass = effectiveSlideFocus
    ? 'workspace-grid-slide-focus'
    : effectiveNotesFocus
      ? 'workspace-grid-notes-focus'
      : !showSlideZone
        ? 'workspace-grid-blank'
        : page.layout === 'stacked'
          ? 'workspace-grid-stacked'
          : 'workspace-grid-split';

  const slideCardNode = showSlideZone ? (
    <div
      key="slide-card"
      className="surface-card"
      data-zone-card="slide"
      data-active-paste-zone={activePasteZone === 'slide' ? 'true' : 'false'}
      onPointerDownCapture={() => onActivateZone?.('slide')}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="surface-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          <Presentation size={15} color="var(--accent-coral)" />
          <span className="font-pixel" style={{ fontSize: 19 }}>
            {t(lang, 'zoneSlideLabel')}
          </span>
          <span
            style={{
              fontSize: 12,
              color: 'var(--ink-muted)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {page.title}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
          <div
            className="slide-zoom-controls"
            data-testid="slide-zoom-controls"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              data-testid="slide-zoom-out-btn"
              className="slide-zoom-icon-btn"
              disabled={slideCamera.zoom <= SLIDE_ZOOM_MIN}
              onClick={() => handleStepSlideZoom('out')}
              title={t(lang, 'slideZoomOut')}
              aria-label={t(lang, 'slideZoomOut')}
            >
              <ZoomOut size={13} />
            </button>
            <button
              type="button"
              data-testid="slide-zoom-reset-btn"
              className="slide-zoom-readout-btn font-pixel"
              onClick={handleResetSlideZoom}
              title={t(lang, 'slideZoomReset')}
              aria-label={t(lang, 'slideZoomReset')}
            >
              {Math.round(slideCamera.zoom * 100)}%
            </button>
            <button
              type="button"
              data-testid="slide-zoom-in-btn"
              className="slide-zoom-icon-btn"
              disabled={slideCamera.zoom >= SLIDE_ZOOM_MAX}
              onClick={() => handleStepSlideZoom('in')}
              title={t(lang, 'slideZoomIn')}
              aria-label={t(lang, 'slideZoomIn')}
            >
              <ZoomIn size={13} />
            </button>
          </div>

          <button
            type="button"
            data-testid="slide-focus-toggle-btn"
            aria-pressed={isSlideFocused}
            className={`pixel-btn pixel-btn-sm ${isSlideFocused ? 'pixel-btn-active' : ''}`}
            onClick={() => setIsSlideFocused((prev) => !prev)}
            title={t(lang, isSlideFocused ? 'slideFocusExit' : 'slideFocusEnter')}
            aria-label={t(lang, isSlideFocused ? 'slideFocusExit' : 'slideFocusEnter')}
            style={{ padding: '2px 7px', fontSize: 11.5 }}
          >
            {isSlideFocused ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>

          <input
            ref={slideImageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onRequestInsertImageFile?.(file, 'slide');
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            data-testid="slide-paste-image-btn"
            className="pixel-btn pixel-btn-sm"
            onClick={() => onRequestPasteImage?.('slide')}
            title={t(lang, 'pasteImageShortBtn')}
            style={{ padding: '2px 8px', fontSize: 11.5 }}
          >
            <ClipboardPaste size={12} />
            {t(lang, 'pasteImageShortBtn')}
          </button>
          <button
            type="button"
            data-testid="slide-insert-image-btn"
            className="pixel-btn pixel-btn-sm"
            onClick={() => slideImageInputRef.current?.click()}
            title={t(lang, 'insertImageBtn')}
            style={{ padding: '2px 8px', fontSize: 11.5 }}
          >
            <ImagePlus size={12} />
            {t(lang, 'insertImageBtn')}
          </button>
        </div>
      </div>

      <NoteSurface
        lang={lang}
        zone="slide"
        page={page}
        paperTheme={paperTheme}
        penConfig={penConfig}
        spacePanActive={spacePanActive}
        selectedBlockId={selectedBlockId}
        onSelectBlock={onSelectBlock}
        onMutatePage={onMutatePage}
        onSnipFromSlide={handleSnipFromSlide}
        onOpenLatexModalForBlock={onOpenLatexModalForBlock}
        onRecognitionStatusChange={onRecognitionStatusChange}
        registerManualRecognizeTrigger={registerManualRecognizeTrigger}
        slideCamera={slideCamera}
        onChangeSlideCamera={setSlideCamera}
        onSlideViewportSizeChange={handleSlideViewportSizeChange}
        onExternalImageDrop={(file, z, pt) =>
          onRequestInsertImageFile?.(file, z, pt)
        }
        onActivateZone={onActivateZone}
        userSettings={userSettings}
      />
    </div>
  ) : null;

  const isDockedVerticalNotes = isSplitMode && !isCompactHalfScreen && isNotesMinimized;

  const notesCardNode = isDockedVerticalNotes ? (
    <div
      key="notes-card"
      className="surface-card surface-card-notes-minimized-dock"
      data-zone-card="notes"
      data-notes-minimized="true"
      data-testid="notes-minimized-dock"
      onClick={(e) => {
        e.stopPropagation();
        setIsNotesMinimized(false);
      }}
      title={t(lang, 'notesExpand')}
    >
      <button
        type="button"
        data-testid="notes-minimize-btn"
        className="slide-zoom-icon-btn"
        onClick={(e) => {
          e.stopPropagation();
          setIsNotesMinimized(false);
        }}
        title={t(lang, 'notesExpand')}
        aria-label={t(lang, 'notesExpand')}
      >
        <Maximize2 size={14} />
      </button>
      <Sparkles size={15} color="var(--accent-sage)" />
      <span className="font-pixel notes-dock-vertical-label">
        {t(lang, 'zoneNotesLabel')}
      </span>
    </div>
  ) : (
    <div
      key="notes-card"
      className={`surface-card ${
        isNotesMinimized
          ? 'surface-card-notes-minimized'
          : 'surface-card-notes-infinite'
      }`}
      data-zone-card="notes"
      data-notes-minimized={isNotesMinimized ? 'true' : 'false'}
      data-active-paste-zone={activePasteZone === 'notes' ? 'true' : 'false'}
      onPointerDownCapture={() => onActivateZone?.('notes')}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="surface-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          <Sparkles size={15} color="var(--accent-sage)" />
          <span className="font-pixel" style={{ fontSize: 19 }}>
            {t(lang, 'zoneNotesLabel')}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
          {!isNotesMinimized && (
            <div
              className="slide-zoom-controls"
              data-testid="notes-zoom-controls"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                data-testid="notes-zoom-min-btn"
                className="slide-zoom-pct-btn font-pixel"
                disabled={notesCamera.zoom <= MIN_INFINITE_ZOOM + 0.001}
                onClick={() => handleSetNotesZoom(MIN_INFINITE_ZOOM)}
                title={t(lang, 'notesZoomMin')}
                style={{ minWidth: 34, fontSize: 13 }}
              >
                {Math.round(MIN_INFINITE_ZOOM * 100)}%
              </button>
              <button
                type="button"
                data-testid="notes-zoom-out-btn"
                className="slide-zoom-icon-btn"
                disabled={notesCamera.zoom <= MIN_INFINITE_ZOOM + 0.001}
                onClick={() => handleStepNotesZoom('out')}
                title={t(lang, 'notesZoomOut')}
                aria-label={t(lang, 'notesZoomOut')}
              >
                <ZoomOut size={13} />
              </button>
              <button
                type="button"
                data-testid="notes-zoom-reset-btn"
                className="slide-zoom-pct-btn font-pixel"
                onClick={handleResetNotesZoom}
                title={t(lang, 'notesZoomReset')}
              >
                {Math.round(notesCamera.zoom * 100)}%
              </button>
              <button
                type="button"
                data-testid="notes-zoom-in-btn"
                className="slide-zoom-icon-btn"
                disabled={notesCamera.zoom >= MAX_INFINITE_ZOOM - 0.001}
                onClick={() => handleStepNotesZoom('in')}
                title={t(lang, 'notesZoomIn')}
                aria-label={t(lang, 'notesZoomIn')}
              >
                <ZoomIn size={13} />
              </button>
              <button
                type="button"
                data-testid="notes-zoom-max-btn"
                className="slide-zoom-pct-btn font-pixel"
                disabled={notesCamera.zoom >= MAX_INFINITE_ZOOM - 0.001}
                onClick={() => handleSetNotesZoom(MAX_INFINITE_ZOOM)}
                title={t(lang, 'notesZoomMax')}
                style={{ minWidth: 38, fontSize: 13 }}
              >
                {Math.round(MAX_INFINITE_ZOOM * 100)}%
              </button>
              {showSlideZone && (
                <button
                  type="button"
                  data-testid="notes-focus-btn"
                  className={`slide-zoom-icon-btn ${effectiveNotesFocus ? 'slide-zoom-icon-btn-active' : ''}`}
                  onClick={() => {
                    setIsSlideFocused(false);
                    setIsNotesMinimized(false);
                    setIsNotesFocused((v) => !v);
                  }}
                  title={effectiveNotesFocus ? t(lang, 'notesFocusExit') : t(lang, 'notesFocusEnter')}
                  aria-label={effectiveNotesFocus ? t(lang, 'notesFocusExit') : t(lang, 'notesFocusEnter')}
                >
                  {effectiveNotesFocus ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                </button>
              )}
            </div>
          )}

          {!isNotesMinimized && page.strokes.some((s) => s.zone === 'notes') && (
            <button
              type="button"
              className="pixel-btn pixel-btn-sm"
              onClick={() =>
                onMutatePage((prev) => ({
                  ...prev,
                  strokes: prev.strokes.filter((s) => s.zone !== 'notes'),
                }))
              }
              style={{ padding: '2px 8px', fontSize: 11.5 }}
            >
              <Eraser size={12} />
              {t(lang, 'clearPageInkBtn')}
            </button>
          )}

          {!effectiveNotesFocus && (
            <button
              type="button"
              data-testid="notes-minimize-btn"
              className={`pixel-btn pixel-btn-sm ${isNotesMinimized ? 'pixel-btn-active' : ''}`}
              onClick={() => setIsNotesMinimized((v) => !v)}
              title={isNotesMinimized ? t(lang, 'notesExpand') : t(lang, 'notesMinimize')}
              aria-label={isNotesMinimized ? t(lang, 'notesExpand') : t(lang, 'notesMinimize')}
              style={{ padding: '2px 8px', fontSize: 11.5 }}
            >
              {isNotesMinimized ? <Maximize2 size={12} /> : <Minimize2 size={12} />}
              <span>{isNotesMinimized ? t(lang, 'notesExpand') : t(lang, 'notesMinimize')}</span>
            </button>
          )}
        </div>
      </div>

      {!isNotesMinimized && (
        <NoteSurface
          lang={lang}
          zone="notes"
          page={page}
          paperTheme={paperTheme}
          penConfig={penConfig}
          spacePanActive={spacePanActive}
          selectedBlockId={selectedBlockId}
          onSelectBlock={onSelectBlock}
          onMutatePage={onMutatePage}
          onSnipFromSlide={handleSnipFromSlide}
          onOpenLatexModalForBlock={onOpenLatexModalForBlock}
          onRecognitionStatusChange={onRecognitionStatusChange}
          registerManualRecognizeTrigger={registerManualRecognizeTrigger}
          infiniteCamera={notesCamera}
          onChangeInfiniteCamera={handleChangeNotesCamera}
          onViewportSizeChange={handleNotesViewportSize}
          onExternalImageDrop={(file, z, pt) =>
            onRequestInsertImageFile?.(file, z, pt)
          }
          onActivateZone={onActivateZone}
          userSettings={userSettings}
        />
      )}
    </div>
  );

  const splitDividerNode = (
    <div
      key="split-divider"
      role="separator"
      aria-orientation="vertical"
      aria-valuemin={Math.round(MIN_SPLIT_RATIO * 100)}
      aria-valuemax={Math.round(MAX_SPLIT_RATIO * 100)}
      aria-valuenow={leftPercent}
      tabIndex={0}
      data-testid="split-divider"
      title={t(lang, 'splitRatioResetHint')}
      className={`split-divider ${isDraggingSplit ? 'split-divider-dragging' : ''}`}
      onPointerDown={handleDividerPointerDown}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onChangeSplitRatio?.(DEFAULT_SPLIT_RATIO);
      }}
      onKeyDown={handleDividerKeyDown}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="split-divider-handle" />
      {isDraggingSplit && (
        <div className="split-ratio-pill" data-testid="split-ratio-pill">
          {leftPercent}% | {rightPercent}%
        </div>
      )}
    </div>
  );

  const gridStyle: React.CSSProperties =
    effectiveSlideFocus || effectiveNotesFocus
      ? {
          width: '100%',
          minWidth: 0,
        }
      : {
          width: `${Math.round(zoom * 100)}%`,
          minWidth: isCompactHalfScreen ? 0 : isSplitMode ? 760 : 540,
          transition: isDraggingSplit ? 'none' : 'width 0.12s ease',
        };

  if (isSplitMode) {
    gridStyle.gridTemplateColumns = isCompactHalfScreen
      ? '1fr'
      : isDockedVerticalNotes
        ? splitSwapped
          ? '56px minmax(0, 1fr)'
          : 'minmax(0, 1fr) 56px'
        : `minmax(0, ${safeRatio * 100}%) 14px minmax(0, ${(1 - safeRatio) * 100}%)`;
  }

  return (
    <div
      ref={viewportRef}
      className="workspace-scroll-viewport"
      style={{
        cursor:
          penConfig.activeTool === 'pan' || spacePanActive ? 'grab' : 'default',
      }}
      onPointerDown={handleViewportPointerDown}
      onPointerMove={handleViewportPointerMove}
      onPointerUp={handleViewportPointerUp}
      onClick={() => onSelectBlock(null)}
    >
      {effectiveSlideFocus && (
        <div
          className="slide-focus-banner"
          data-testid="slide-focus-banner"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="font-pixel" style={{ fontSize: 19 }}>
            {t(lang, 'slideFocusBadge')}
          </span>
          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={() => setIsSlideFocused(false)}
          >
            <Minimize2 size={13} />
            {t(lang, 'slideFocusExit')}
          </button>
        </div>
      )}

      {effectiveNotesFocus && (
        <div
          className="slide-focus-banner"
          data-testid="notes-focus-banner"
          style={{ background: 'var(--accent-sage-soft)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <span className="font-pixel" style={{ fontSize: 19 }}>
            {t(lang, 'notesFocusBadge')}
          </span>
          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={() => setIsNotesFocused(false)}
          >
            <Minimize2 size={13} />
            {t(lang, 'notesFocusExit')}
          </button>
        </div>
      )}

      {isSplitMode && (
        <div
          className="split-control-bar"
          style={{
            width: `${Math.round(zoom * 100)}%`,
            minWidth: isCompactHalfScreen ? 0 : 760,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {SPLIT_RATIO_PRESETS.map((preset) => {
              const pLeft = Math.round(preset * 100);
              const pRight = 100 - pLeft;
              const isActive = Math.abs(safeRatio - preset) < 0.015;
              return (
                <button
                  key={preset}
                  type="button"
                  data-testid={`split-preset-${pLeft}`}
                  className={`pixel-btn pixel-btn-sm ${isActive ? 'pixel-btn-active' : ''}`}
                  onClick={() => onChangeSplitRatio?.(preset)}
                >
                  {pLeft}/{pRight}
                </button>
              );
            })}
            <span
              className="font-pixel"
              data-testid="split-ratio-badge"
              style={{
                fontSize: 17,
                padding: '2px 8px',
                background: '#FAF5EA',
                border: '1.5px solid var(--ink-border)',
                borderRadius: 6,
                color: 'var(--ink-text)',
              }}
            >
              {leftPercent}% | {rightPercent}%
            </span>
          </div>

          <button
            type="button"
            data-testid="swap-split-sides-btn"
            className={`pixel-btn pixel-btn-sm ${splitSwapped ? 'pixel-btn-active' : ''}`}
            onClick={() => onToggleSplitSwapped?.()}
            title={t(lang, 'swapSplitSides')}
          >
            <ArrowLeftRight size={13} />
            {t(lang, 'swapSplitSides')}
          </button>
        </div>
      )}

      <div ref={splitGridRef} className={layoutClass} style={gridStyle}>
        {effectiveSlideFocus ? (
          slideCardNode
        ) : effectiveNotesFocus ? (
          notesCardNode
        ) : isSplitMode ? (
          isCompactHalfScreen ? (
            splitSwapped ? (
              <>
                {notesCardNode}
                {slideCardNode}
              </>
            ) : (
              <>
                {slideCardNode}
                {notesCardNode}
              </>
            )
          ) : isDockedVerticalNotes ? (
            splitSwapped ? (
              <>
                {notesCardNode}
                {slideCardNode}
              </>
            ) : (
              <>
                {slideCardNode}
                {notesCardNode}
              </>
            )
          ) : splitSwapped ? (
            <>
              {notesCardNode}
              {splitDividerNode}
              {slideCardNode}
            </>
          ) : (
            <>
              {slideCardNode}
              {splitDividerNode}
              {notesCardNode}
            </>
          )
        ) : (
          <>
            {slideCardNode}
            {notesCardNode}
          </>
        )}
      </div>
    </div>
  );
};
