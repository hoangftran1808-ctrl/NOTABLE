import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  CheckCircle2,
  ClipboardPaste,
  Columns,
  FileDown,
  FileText,
  Globe,
  ImagePlus,
  Loader2,
  Maximize2,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Redo2,
  Rows,
  Settings,
  Sigma,
  Sparkles,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import {
  readMacClipboardImage,
  tileMacWindow,
} from '../../services/nativeBridge';
import { getSurfaceLogicalSize } from '../../services/pageCompositor';
import {
  createBlankDotPage,
  importSlideFiles,
} from '../../services/slideImporter';
import type {
  InfiniteCamera,
  LanguageCode,
  Notebook,
  NoteTextBlock,
  PageLayoutMode,
  PenToolConfig,
  SlidePage,
  SnipImageBlock,
  SurfaceZone,
} from '../../types/notebook';
import { generateId, normalizeVietnameseText } from '../../utils/id';
import {
  computeInsertedImageRect,
  extractImageFileFromDataTransfer,
  isEditableEventTarget,
  isSupportedImageFile,
  resizeImageDataUrlIfNeeded,
} from '../../utils/imagePaste';
import {
  DEFAULT_INFINITE_CAMERA,
  screenToWorld,
} from '../../utils/infiniteCanvas';
import {
  clampSplitRatio,
  isCompactMacHalfScreen,
  loadSavedSplitRatio,
  loadSavedSplitSwapped,
  saveSplitRatio,
  saveSplitSwapped,
  type MacWindowTilePosition,
} from '../../utils/splitScreen';
import type { AppUserSettings } from '../../utils/userSettings';
import { MathFormulaModal } from '../modals/MathFormulaModal';
import { ShareExportModal } from '../modals/ShareExportModal';
import { PageWorkspace } from './PageWorkspace';
import { SlideSidebar } from './SlideSidebar';
import { ToolPalette } from './ToolPalette';

interface NotebookStudioProps {
  lang: LanguageCode;
  initialNotebook: Notebook;
  penConfig: PenToolConfig;
  isMacNative: boolean;
  userSettings?: AppUserSettings;
  onUpdatePenConfig: (patch: Partial<PenToolConfig>) => void;
  onSaveNotebook: (notebook: Notebook) => Promise<void>;
  onBackToLounge: () => void;
  onChangeLang: (lang: LanguageCode) => void;
  onOpenSettings: () => void;
}

export const NotebookStudio: React.FC<NotebookStudioProps> = ({
  lang,
  initialNotebook,
  penConfig,
  isMacNative,
  userSettings,
  onUpdatePenConfig,
  onSaveNotebook,
  onBackToLounge,
  onChangeLang,
  onOpenSettings,
}) => {
  const [notebook, setNotebook] = useState<Notebook>(initialNotebook);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [zoom, setZoom] = useState(1.0);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);

  // Undo / Redo stacks cho trang hiện tại
  const [undoStack, setUndoStack] = useState<SlidePage[]>([]);
  const [redoStack, setRedoStack] = useState<SlidePage[]>([]);

  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [importBanner, setImportBanner] = useState<string | null>(null);

  // Split Screen & Responsive Mac Half-Screen states
  const [isCompactHalfScreen, setIsCompactHalfScreen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? isCompactMacHalfScreen(window.innerWidth) : false
  );
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? !isCompactMacHalfScreen(window.innerWidth) : true
  );
  const [splitRatio, setSplitRatio] = useState<number>(() => loadSavedSplitRatio());
  const [splitSwapped, setSplitSwapped] = useState<boolean>(() => loadSavedSplitSwapped());
  const [activeMacTile, setActiveMacTile] = useState<MacWindowTilePosition | null>(null);
  const prevCompactRef = useRef<boolean>(isCompactHalfScreen);

  // Tự động thu gọn Sidebar khi thu hẹp cửa sổ về nửa màn hình Mac (<= 920px)
  const autoCollapseSidebar = userSettings?.autoCollapseSidebarOnHalfScreen ?? true;
  useEffect(() => {
    const onResize = () => {
      const compact = isCompactMacHalfScreen(window.innerWidth);
      setIsCompactHalfScreen(compact);
      if (compact !== prevCompactRef.current) {
        prevCompactRef.current = compact;
        if (autoCollapseSidebar) {
          setSidebarOpen(!compact);
        }
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [autoCollapseSidebar]);

  const handleChangeSplitRatio = useCallback((next: number) => {
    const clamped = clampSplitRatio(next);
    setSplitRatio(clamped);
    saveSplitRatio(clamped);
  }, []);

  const handleToggleSplitSwapped = useCallback(() => {
    setSplitSwapped((prev) => {
      const next = !prev;
      saveSplitSwapped(next);
      return next;
    });
  }, []);

  const handleMacWindowTile = useCallback(async (pos: MacWindowTilePosition) => {
    setActiveMacTile(pos);
    await tileMacWindow(pos);
  }, []);

  // Modals
  const [showShareModal, setShowShareModal] = useState(false);
  const [mathModalTarget, setMathModalTarget] = useState<{
    mode: 'insert' | 'edit';
    block?: NoteTextBlock;
  } | null>(null);

  const saveDebounceRef = useRef<number | null>(null);
  const latestNotebookRef = useRef<Notebook>(notebook);
  latestNotebookRef.current = notebook;

  const manualRecognizeTriggersRef = useRef<
    Partial<Record<SurfaceZone, () => void>>
  >({});
  const notesCameraRef = useRef<InfiniteCamera>({ ...DEFAULT_INFINITE_CAMERA });
  const handleNotesCameraChange = useCallback((camera: InfiniteCamera) => {
    notesCameraRef.current = camera;
  }, []);

  // External Image Paste states & refs
  const [activePasteZone, setActivePasteZone] = useState<SurfaceZone>(() => {
    const first = initialNotebook.pages[0];
    return first && first.layout !== 'blank-dot' && first.slideImageDataUrl
      ? 'slide'
      : 'notes';
  });
  const [pasteToast, setPasteToast] = useState<{
    message: string;
    tone: 'success' | 'info';
  } | null>(null);
  const pasteToastTimerRef = useRef<number | null>(null);
  const notesViewportSizeRef = useRef<{ width: number; height: number }>({
    width: 720,
    height: 640,
  });
  const topbarImageInputRef = useRef<HTMLInputElement | null>(null);
  const handleNotesViewportSizeChange = useCallback(
    (size: { width: number; height: number }) => {
      notesViewportSizeRef.current = size;
    },
    []
  );

  useEffect(() => {
    return () => {
      if (pasteToastTimerRef.current !== null) {
        window.clearTimeout(pasteToastTimerRef.current);
        pasteToastTimerRef.current = null;
      }
    };
  }, []);

  const showPasteToast = useCallback(
    (message: string, tone: 'success' | 'info' = 'success') => {
      if (pasteToastTimerRef.current !== null) {
        window.clearTimeout(pasteToastTimerRef.current);
      }
      setPasteToast({ message, tone });
      pasteToastTimerRef.current = window.setTimeout(() => {
        pasteToastTimerRef.current = null;
        setPasteToast(null);
      }, 2600);
    },
    []
  );

  // Đồng bộ nếu prop paperTheme từ SettingsModal thay đổi
  useEffect(() => {
    if (initialNotebook.paperTheme !== notebook.paperTheme) {
      setNotebook((prev) => ({
        ...prev,
        paperTheme: initialNotebook.paperTheme,
      }));
    }
  }, [initialNotebook.paperTheme, notebook.paperTheme]);

  // Lên lịch lưu tự động bền vững theo autoSaveDelayMs
  const autoSaveDelayMs = userSettings?.autoSaveDelayMs ?? 450;
  const scheduleAutoSave = useCallback(
    (nextNotebook: Notebook) => {
      setSaveState('saving');
      if (saveDebounceRef.current !== null) {
        window.clearTimeout(saveDebounceRef.current);
      }
      saveDebounceRef.current = window.setTimeout(async () => {
        saveDebounceRef.current = null;
        try {
          await onSaveNotebook(nextNotebook);
        } finally {
          setSaveState('saved');
        }
      }, autoSaveDelayMs);
    },
    [onSaveNotebook, autoSaveDelayMs]
  );

  // Lưu ngay lập tức trước khi rời Studio về Phòng chờ
  const handleExitToLounge = async () => {
    if (saveDebounceRef.current !== null) {
      window.clearTimeout(saveDebounceRef.current);
      saveDebounceRef.current = null;
    }
    await onSaveNotebook(latestNotebookRef.current);
    onBackToLounge();
  };

  const currentPage: SlidePage =
    notebook.pages[activePageIndex] ||
    notebook.pages[0] ||
    createBlankDotPage(0);
  const currentPageRef = useRef<SlidePage>(currentPage);
  currentPageRef.current = currentPage;

  const mutateCurrentPage = useCallback(
    (updater: (prev: SlidePage) => SlidePage, recordHistory = true) => {
      setNotebook((prevNb) => {
        const idx = Math.min(activePageIndex, prevNb.pages.length - 1);
        const oldPage = prevNb.pages[idx];
        if (!oldPage) return prevNb;

        if (recordHistory) {
          setUndoStack((st) => [...st.slice(-24), oldPage]);
          setRedoStack([]);
        }

        const nextPage = updater(oldPage);
        const nextPages = [...prevNb.pages];
        nextPages[idx] = nextPage;
        const updatedNb: Notebook = {
          ...prevNb,
          pages: nextPages,
          pageCount: nextPages.length,
          updatedAt: Date.now(),
        };
        scheduleAutoSave(updatedNb);
        return updatedNb;
      });
    },
    [activePageIndex, scheduleAutoSave]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prevUndo) => {
      if (prevUndo.length === 0) return prevUndo;
      const restored = prevUndo[prevUndo.length - 1];
      setNotebook((prevNb) => {
        const idx = Math.min(activePageIndex, prevNb.pages.length - 1);
        const current = prevNb.pages[idx];
        if (current) {
          setRedoStack((r) => [...r, current]);
        }
        const nextPages = [...prevNb.pages];
        nextPages[idx] = restored;
        const updated = { ...prevNb, pages: nextPages, updatedAt: Date.now() };
        scheduleAutoSave(updated);
        return updated;
      });
      return prevUndo.slice(0, -1);
    });
  }, [activePageIndex, scheduleAutoSave]);

  const handleRedo = useCallback(() => {
    setRedoStack((prevRedo) => {
      if (prevRedo.length === 0) return prevRedo;
      const restored = prevRedo[prevRedo.length - 1];
      setNotebook((prevNb) => {
        const idx = Math.min(activePageIndex, prevNb.pages.length - 1);
        const current = prevNb.pages[idx];
        if (current) {
          setUndoStack((u) => [...u, current]);
        }
        const nextPages = [...prevNb.pages];
        nextPages[idx] = restored;
        const updated = { ...prevNb, pages: nextPages, updatedAt: Date.now() };
        scheduleAutoSave(updated);
        return updated;
      });
      return prevRedo.slice(0, -1);
    });
  }, [activePageIndex, scheduleAutoSave]);

  // Hỗ trợ phím tắt Cmd+Z / Cmd+Shift+Z và Cmd+\ toàn cục trong Studio
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if ((e.metaKey || e.ctrlKey) && (e.key === '\\' || e.code === 'Backslash')) {
        e.preventDefault();
        setSidebarOpen((prev) => !prev);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const handleSelectPage = (index: number) => {
    setActivePageIndex(index);
    setSelectedBlockId(null);
    setUndoStack([]);
    setRedoStack([]);
    const nextPage = notebook.pages[index];
    setActivePasteZone(
      nextPage && nextPage.layout !== 'blank-dot' && nextPage.slideImageDataUrl
        ? 'slide'
        : 'notes'
    );
  };

  const resolveTargetPasteZone = useCallback(
    (preferred?: SurfaceZone): SurfaceZone => {
      const pg = currentPageRef.current;
      const hasVisibleSlide =
        pg.layout !== 'blank-dot' && Boolean(pg.slideImageDataUrl);
      if (!hasVisibleSlide) return 'notes';
      return preferred ?? activePasteZone;
    },
    [activePasteZone]
  );

  const insertPastedImageToZone = useCallback(
    (
      image: { dataUrl: string; width: number; height: number },
      preferredZone?: SurfaceZone,
      anchor?: { x: number; y: number }
    ) => {
      const targetZone = resolveTargetPasteZone(preferredZone);
      const pg = currentPageRef.current;
      let rect;

      if (targetZone === 'slide') {
        const bounds = getSurfaceLogicalSize(pg, 'slide');
        const staggerIndex = (pg.snipBlocks || []).filter(
          (b) => b.zone === 'slide'
        ).length;
        rect = computeInsertedImageRect(
          image.width,
          image.height,
          bounds,
          anchor,
          { allowNegativeCoords: false, staggerIndex }
        );
      } else {
        const fallbackCenter = screenToWorld(
          {
            x: notesViewportSizeRef.current.width / 2,
            y: notesViewportSizeRef.current.height / 2,
          },
          notesCameraRef.current
        );
        const staggerIndex = (pg.snipBlocks || []).filter(
          (b) => b.zone === 'notes'
        ).length;
        rect = computeInsertedImageRect(
          image.width,
          image.height,
          { width: 1000, height: 760 },
          anchor ?? fallbackCenter,
          { allowNegativeCoords: true, staggerIndex }
        );
      }

      const newBlock: SnipImageBlock = {
        id: generateId('img'),
        zone: targetZone,
        imageDataUrl: image.dataUrl,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        caption: t(lang, 'pastedImageDefaultCaption'),
        createdAt: Date.now(),
      };

      mutateCurrentPage((prev) => ({
        ...prev,
        snipBlocks: [...(prev.snipBlocks || []), newBlock],
      }));
      setSelectedBlockId(newBlock.id);
      showPasteToast(
        t(
          lang,
          targetZone === 'slide'
            ? 'pastedImageToSlideToast'
            : 'pastedImageToNotesToast'
        ),
        'success'
      );
    },
    [lang, mutateCurrentPage, resolveTargetPasteZone, showPasteToast]
  );

  const handleInsertExternalImageFile = useCallback(
    async (
      file: File,
      targetZone?: SurfaceZone,
      anchor?: { x: number; y: number }
    ) => {
      if (!isSupportedImageFile(file)) {
        showPasteToast(t(lang, 'unsupportedImageFileToast'), 'info');
        return;
      }
      const processed = await resizeImageDataUrlIfNeeded(file);
      if (!processed.dataUrl) return;
      insertPastedImageToZone(processed, targetZone, anchor);
    },
    [insertPastedImageToZone, lang, showPasteToast]
  );

  const handlePasteFromClipboardButton = useCallback(
    async (preferredZone?: SurfaceZone) => {
      if (isMacNative) {
        const nativeImg = await readMacClipboardImage();
        if (nativeImg.ok && nativeImg.imageDataUrl) {
          insertPastedImageToZone(
            {
              dataUrl: nativeImg.imageDataUrl,
              width: nativeImg.width || 640,
              height: nativeImg.height || 400,
            },
            preferredZone
          );
          return;
        }
      }

      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.read === 'function'
      ) {
        try {
          const items = await navigator.clipboard.read();
          const candidateMimes = [
            'image/png',
            'image/jpeg',
            'image/webp',
            'image/gif',
          ];
          for (const item of items) {
            const matchedMime = candidateMimes.find((m) =>
              item.types.includes(m)
            );
            if (matchedMime) {
              const blob = await item.getType(matchedMime);
              const processed = await resizeImageDataUrlIfNeeded(blob);
              if (processed.dataUrl) {
                insertPastedImageToZone(processed, preferredZone);
                return;
              }
            }
          }
        } catch {
          // Permission denied or clipboard empty -> show friendly toast below
        }
      }

      showPasteToast(t(lang, 'noClipboardImageToast'), 'info');
    },
    [insertPastedImageToZone, isMacNative, lang, showPasteToast]
  );

  // Lắng nghe sự kiện paste toàn cục (⌘V / Ctrl+V) để dán ảnh trực tiếp vào Slide / Giấy chấm bi
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditableEventTarget(e.target)) {
        return;
      }

      const file = extractImageFileFromDataTransfer(e.clipboardData);
      if (file) {
        e.preventDefault();
        void handleInsertExternalImageFile(file);
        return;
      }

      if (isMacNative) {
        void readMacClipboardImage().then((res) => {
          if (res.ok && res.imageDataUrl) {
            insertPastedImageToZone({
              dataUrl: res.imageDataUrl,
              width: res.width || 640,
              height: res.height || 400,
            });
          }
        });
      }
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleInsertExternalImageFile, insertPastedImageToZone, isMacNative]);

  const handleAddBlankDotPage = () => {
    setNotebook((prev) => {
      const newPage = createBlankDotPage(prev.pages.length);
      const nextPages = [...prev.pages, newPage];
      const updated: Notebook = {
        ...prev,
        pages: nextPages,
        pageCount: nextPages.length,
        updatedAt: Date.now(),
      };
      scheduleAutoSave(updated);
      setActivePageIndex(nextPages.length - 1);
      return updated;
    });
  };

  const handleAppendSlideFiles = async (files: File[]) => {
    try {
      const imported = await importSlideFiles(files, (curr, total, label) => {
        setImportBanner(
          t(lang, 'importingSlides', { current: curr, total, label })
        );
      });
      setImportBanner(null);
      if (imported.length === 0) return;

      setNotebook((prev) => {
        const startIdx = prev.pages.length;
        const reindexed = imported.map((p, i) => ({
          ...p,
          index: startIdx + i,
        }));
        const nextPages = [...prev.pages, ...reindexed];
        const updated: Notebook = {
          ...prev,
          pages: nextPages,
          pageCount: nextPages.length,
          updatedAt: Date.now(),
        };
        scheduleAutoSave(updated);
        setActivePageIndex(startIdx);
        return updated;
      });
    } catch (err) {
      setImportBanner(null);
      window.alert((err as Error)?.message || 'Slide import failed');
    }
  };

  const handleMovePage = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= notebook.pages.length) return;

    setNotebook((prev) => {
      const nextPages = [...prev.pages];
      const [moved] = nextPages.splice(index, 1);
      nextPages.splice(target, 0, moved);
      const normalized = nextPages.map((p, idx) => ({ ...p, index: idx }));
      const updated = {
        ...prev,
        pages: normalized,
        updatedAt: Date.now(),
      };
      scheduleAutoSave(updated);
      return updated;
    });
    setActivePageIndex(target);
  };

  const handleDeletePage = (index: number) => {
    if (notebook.pages.length <= 1) return;
    if (!window.confirm(t(lang, 'deletePageConfirm'))) return;

    setNotebook((prev) => {
      const nextPages = prev.pages
        .filter((_, idx) => idx !== index)
        .map((p, idx) => ({ ...p, index: idx }));
      const updated = {
        ...prev,
        pages: nextPages,
        pageCount: nextPages.length,
        updatedAt: Date.now(),
      };
      scheduleAutoSave(updated);
      setActivePageIndex((curr) => Math.max(0, Math.min(curr, nextPages.length - 1)));
      return updated;
    });
  };

  const handleChangeLayout = (layout: PageLayoutMode) => {
    mutateCurrentPage((prev) => ({
      ...prev,
      layout,
    }));
  };

  const handleInsertCuteText = () => {
    const anchor = screenToWorld({ x: 56, y: 56 }, notesCameraRef.current);
    const nearbyBlocks = currentPage.textBlocks.filter(
      (b) =>
        b.zone === 'notes' &&
        Math.abs(b.x - anchor.x) < 260 &&
        Math.abs(b.y - anchor.y) < 360
    );
    const stagger = nearbyBlocks.length * 36;
    const newBlk: NoteTextBlock = {
      id: generateId('blk'),
      zone: 'notes',
      kind: 'text',
      content:
        lang === 'vi'
          ? 'Ghi chú mới (nhấp đúp để chỉnh sửa chữ Tiếng Việt)...'
          : 'New cute note (double-click to edit)...',
      x: Math.round(anchor.x),
      y: Math.round(anchor.y + stagger),
      width: 640,
      fontSize: penConfig.fontSize || 23,
      color:
        penConfig.color === '#FACC15' || penConfig.color === '#38BDF8'
          ? '#2C241B'
          : penConfig.color,
      fontFamily: penConfig.fontFamily || 'Mali',
      createdAt: Date.now(),
    };
    mutateCurrentPage((prev) => ({
      ...prev,
      textBlocks: [...prev.textBlocks, newBlk],
    }));
    setSelectedBlockId(newBlk.id);
  };

  const handleConfirmLatexModal = (latex: string) => {
    if (!mathModalTarget) return;
    if (mathModalTarget.mode === 'edit' && mathModalTarget.block) {
      const targetId = mathModalTarget.block.id;
      mutateCurrentPage((prev) => ({
        ...prev,
        textBlocks: prev.textBlocks.map((b) =>
          b.id === targetId ? { ...b, kind: 'latex', content: latex } : b
        ),
      }));
    } else {
      const anchor = screenToWorld({ x: 60, y: 60 }, notesCameraRef.current);
      const nearbyBlocks = currentPage.textBlocks.filter(
        (b) =>
          b.zone === 'notes' &&
          Math.abs(b.x - anchor.x) < 260 &&
          Math.abs(b.y - anchor.y) < 360
      );
      const stagger = nearbyBlocks.length * 42;
      const newBlk: NoteTextBlock = {
        id: generateId('blk'),
        zone: 'notes',
        kind: 'latex',
        content: latex,
        x: Math.round(anchor.x),
        y: Math.round(anchor.y + stagger),
        width: 680,
        fontSize: 25,
        color: '#1E1B4B',
        fontFamily: penConfig.fontFamily || 'Mali',
        createdAt: Date.now(),
      };
      mutateCurrentPage((prev) => ({
        ...prev,
        textBlocks: [...prev.textBlocks, newBlk],
      }));
      setSelectedBlockId(newBlk.id);
    }
    setMathModalTarget(null);
  };

  const handleManualRecognizeClick = () => {
    const hasNotesInk = currentPage.strokes.some(
      (s) => s.zone === 'notes' && s.tool !== 'highlighter'
    );
    const hasSlideInk = currentPage.strokes.some(
      (s) => s.zone === 'slide' && s.tool !== 'highlighter'
    );

    if (hasNotesInk && manualRecognizeTriggersRef.current.notes) {
      manualRecognizeTriggersRef.current.notes();
    } else if (hasSlideInk && manualRecognizeTriggersRef.current.slide) {
      manualRecognizeTriggersRef.current.slide();
    } else {
      window.alert(t(lang, 'noInkToRecognize'));
    }
  };

  return (
    <div className="studio-root">
      {/* Studio Topbar */}
      <header className="studio-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={() => void handleExitToLounge()}
          >
            <ArrowLeft size={15} />
            {t(lang, 'backToLounge')}
          </button>

          <button
            type="button"
            data-testid="toggle-sidebar-btn"
            aria-pressed={sidebarOpen}
            className={`pixel-btn pixel-btn-sm ${sidebarOpen ? 'pixel-btn-active' : ''}`}
            onClick={() => setSidebarOpen((prev) => !prev)}
            title={t(lang, sidebarOpen ? 'toggleSidebarHide' : 'toggleSidebarShow')}
          >
            {sidebarOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
          </button>

          <input
            type="text"
            className="pixel-input studio-topbar-title-input"
            value={notebook.title}
            onChange={(e) => {
              const nextTitle = normalizeVietnameseText(e.target.value);
              setNotebook((prev) => {
                const updated = { ...prev, title: nextTitle };
                scheduleAutoSave(updated);
                return updated;
              });
            }}
          />

          <span
            className="pixel-badge"
            style={{
              background: isRecognizing
                ? '#E0E7FF'
                : saveState === 'saving'
                  ? '#FEF3C7'
                  : 'var(--accent-sage-soft)',
              color: isRecognizing
                ? 'var(--accent-indigo)'
                : saveState === 'saving'
                  ? '#92400E'
                  : 'var(--accent-sage)',
            }}
          >
            {isRecognizing ? (
              <>
                <Loader2 size={13} />
                {t(lang, 'recognizingInk')}
              </>
            ) : saveState === 'saving' ? (
              <>
                <Loader2 size={13} />
                {t(lang, 'statusSaving')}
              </>
            ) : (
              <>
                <CheckCircle2 size={13} />
                {t(lang, 'statusSaved')}
              </>
            )}
          </span>
        </div>

        {/* Undo / Redo, Zoom & Page Layout */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title={t(lang, 'undo')}
          >
            <Undo2 size={14} />
          </button>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            title={t(lang, 'redo')}
          >
            <Redo2 size={14} />
          </button>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 3,
              background: '#FAF5EA',
              border: '2px solid var(--ink-border)',
              borderRadius: 8,
              padding: '2px 5px',
            }}
          >
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.1).toFixed(2))))}
              style={{ background: 'none', border: 'none', cursor: 'pointer' }}
            >
              <ZoomOut size={14} />
            </button>
            <span
              className="font-pixel"
              onClick={() => setZoom(1.0)}
              style={{ fontSize: 17, minWidth: 42, textAlign: 'center', cursor: 'pointer' }}
            >
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}
              style={{ background: 'none', border: 'none', cursor: 'pointer' }}
            >
              <ZoomIn size={14} />
            </button>
          </div>

          {currentPage.slideImageDataUrl && (
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className={`pixel-btn pixel-btn-sm ${
                  currentPage.layout === 'split' ? 'pixel-btn-active' : ''
                }`}
                onClick={() => handleChangeLayout('split')}
                title={t(lang, 'layoutSplit')}
              >
                <Columns size={14} />
              </button>
              <button
                type="button"
                className={`pixel-btn pixel-btn-sm ${
                  currentPage.layout === 'stacked' ? 'pixel-btn-active' : ''
                }`}
                onClick={() => handleChangeLayout('stacked')}
                title={t(lang, 'layoutStacked')}
              >
                <Rows size={14} />
              </button>
              <button
                type="button"
                className={`pixel-btn pixel-btn-sm ${
                  currentPage.layout === 'blank-dot' ? 'pixel-btn-active' : ''
                }`}
                onClick={() => handleChangeLayout('blank-dot')}
                title={t(lang, 'layoutBlankDot')}
              >
                <FileText size={14} />
              </button>
              {currentPage.layout === 'split' && (
                <button
                  type="button"
                  data-testid="topbar-swap-sides-btn"
                  className={`pixel-btn pixel-btn-sm ${
                    splitSwapped ? 'pixel-btn-active' : ''
                  }`}
                  onClick={handleToggleSplitSwapped}
                  title={t(lang, 'swapSplitSides')}
                >
                  <ArrowLeftRight size={14} />
                </button>
              )}
            </div>
          )}

          {isMacNative && (
            <div className="mac-tile-group" data-testid="mac-tile-controls">
              <button
                type="button"
                data-testid="mac-tile-left"
                className={`pixel-btn pixel-btn-sm ${
                  activeMacTile === 'left' ? 'pixel-btn-active' : ''
                }`}
                onClick={() => void handleMacWindowTile('left')}
                title={t(lang, 'macTileLeft')}
              >
                <PanelLeft size={14} />
              </button>
              <button
                type="button"
                data-testid="mac-tile-right"
                className={`pixel-btn pixel-btn-sm ${
                  activeMacTile === 'right' ? 'pixel-btn-active' : ''
                }`}
                onClick={() => void handleMacWindowTile('right')}
                title={t(lang, 'macTileRight')}
              >
                <PanelRight size={14} />
              </button>
              <button
                type="button"
                data-testid="mac-tile-fill"
                className={`pixel-btn pixel-btn-sm ${
                  activeMacTile === 'fill' ? 'pixel-btn-active' : ''
                }`}
                onClick={() => void handleMacWindowTile('fill')}
                title={t(lang, 'macTileFill')}
              >
                <Maximize2 size={14} />
              </button>
            </div>
          )}
        </div>

        {/* Quick Insert, Recognize & Save as Word / Share */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <input
            ref={topbarImageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void handleInsertExternalImageFile(file);
              }
              e.target.value = '';
            }}
          />

          <button
            type="button"
            data-testid="topbar-paste-image-btn"
            className="pixel-btn pixel-btn-sm"
            onClick={() => void handlePasteFromClipboardButton()}
            title={t(lang, 'pasteImageShortBtn')}
          >
            <ClipboardPaste size={14} />
            {t(lang, 'pasteImageBtn')}
          </button>

          <button
            type="button"
            data-testid="topbar-insert-image-btn"
            className="pixel-btn pixel-btn-sm"
            onClick={() => topbarImageInputRef.current?.click()}
            title={t(lang, 'insertImageBtn')}
          >
            <ImagePlus size={14} />
            {t(lang, 'insertImageBtn')}
          </button>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={handleInsertCuteText}
          >
            <Type size={14} />
            {t(lang, 'insertTextBtn')}
          </button>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm pixel-btn-sage"
            onClick={() => setMathModalTarget({ mode: 'insert' })}
          >
            <Sigma size={14} />
            {t(lang, 'insertMathBtn')}
          </button>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm pixel-btn-indigo"
            onClick={handleManualRecognizeClick}
          >
            <Sparkles size={14} />
            {t(lang, 'convertInkNowBtn')}
          </button>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm pixel-btn-coral"
            onClick={() => setShowShareModal(true)}
          >
            <FileDown size={14} />
            {t(lang, 'shareAndSaveBtn')}
          </button>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={() => onChangeLang(lang === 'vi' ? 'en' : 'vi')}
          >
            <Globe size={14} />
            {lang.toUpperCase()}
          </button>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={onOpenSettings}
          >
            <Settings size={14} />
          </button>
        </div>
      </header>

      {/* Pen & Auto-Magic Palette */}
      <ToolPalette
        lang={lang}
        config={penConfig}
        onChange={onUpdatePenConfig}
      />

      {importBanner && (
        <div
          style={{
            padding: '8px 16px',
            background: '#FFEDD5',
            borderBottom: '2px solid var(--ink-border)',
            fontWeight: 700,
            fontSize: 13,
            color: '#9A3412',
          }}
        >
          {importBanner}
        </div>
      )}

      {/* Main Split Workspace: Slide Sidebar + Page Workspace */}
      <div className="studio-body">
        {sidebarOpen && (
          <SlideSidebar
            lang={lang}
            pages={notebook.pages}
            activePageIndex={activePageIndex}
            paperTheme={notebook.paperTheme || 'warm-cream'}
            userSettings={userSettings}
            onSelectPage={handleSelectPage}
            onAddBlankDotPage={handleAddBlankDotPage}
            onAppendSlideFiles={handleAppendSlideFiles}
            onMovePage={handleMovePage}
            onDeletePage={handleDeletePage}
          />
        )}

        <PageWorkspace
          lang={lang}
          page={currentPage}
          paperTheme={notebook.paperTheme || 'warm-cream'}
          zoom={zoom}
          penConfig={penConfig}
          selectedBlockId={selectedBlockId}
          onSelectBlock={setSelectedBlockId}
          onMutatePage={mutateCurrentPage}
          onSwitchToolAfterSnip={() => onUpdatePenConfig({ activeTool: 'gel' })}
          onOpenLatexModalForBlock={(blk) =>
            setMathModalTarget({ mode: 'edit', block: blk })
          }
          onRecognitionStatusChange={setIsRecognizing}
          registerManualRecognizeTrigger={(z, fn) => {
            manualRecognizeTriggersRef.current[z] = fn;
          }}
          onNotesCameraChange={handleNotesCameraChange}
          splitRatio={splitRatio}
          splitSwapped={splitSwapped}
          isCompactHalfScreen={isCompactHalfScreen}
          onChangeSplitRatio={handleChangeSplitRatio}
          onToggleSplitSwapped={handleToggleSplitSwapped}
          activePasteZone={activePasteZone}
          onActivateZone={setActivePasteZone}
          onRequestPasteImage={(targetZone) =>
            void handlePasteFromClipboardButton(targetZone)
          }
          onRequestInsertImageFile={(file, targetZone, anchor) =>
            void handleInsertExternalImageFile(file, targetZone, anchor)
          }
          onNotesViewportSizeChange={handleNotesViewportSizeChange}
          userSettings={userSettings}
        />
      </div>

      {pasteToast && (
        <div
          role="status"
          data-testid="studio-paste-toast"
          className={`studio-paste-toast ${
            pasteToast.tone === 'info' ? 'studio-paste-toast-info' : ''
          }`}
        >
          {pasteToast.message}
        </div>
      )}

      {/* Modals */}
      {mathModalTarget && (
        <MathFormulaModal
          lang={lang}
          initialLatex={mathModalTarget.block?.content || ''}
          isEditing={mathModalTarget.mode === 'edit'}
          onConfirm={handleConfirmLatexModal}
          onClose={() => setMathModalTarget(null)}
        />
      )}

      {showShareModal && (
        <ShareExportModal
          lang={lang}
          notebook={notebook}
          currentPage={currentPage}
          isMacNative={isMacNative}
          userSettings={userSettings}
          onClose={() => setShowShareModal(false)}
        />
      )}
    </div>
  );
};
