import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  BookPlus,
  Check,
  ChevronRight,
  Code2,
  Edit3,
  FileSpreadsheet,
  FileUp,
  FlaskConical,
  Folder,
  FolderHeart,
  FolderOpen,
  FolderPlus,
  Globe,
  LayoutGrid,
  List,
  Search,
  Settings,
  Sigma,
  Sparkles,
  Star,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { t, type TranslationKey } from '../../i18n/translations';
import { filterAndSortNotebooks } from '../../services/notebookRepository';
import type {
  FolderDisplayMode,
  FolderIconType,
  FolderListSortBy,
  FolderSortPreference,
  LanguageCode,
  NotebookFolder,
  NotebookSummary,
} from '../../types/notebook';
import {
  APPLE_FINDER_BLUE,
  APPLE_FOLDER_COLOR_OPTIONS,
  FOLDER_ICON_OPTIONS,
  FOLDER_SORT_OPTIONS,
  MAX_FOLDER_NAME_LENGTH,
  clampContextMenuPosition,
  countNotebooksPerFolder,
  filterNotebooksByFolder,
  getChildFolders,
  getFolderBreadcrumbs,
  getFolderPathLabel,
  isDescendantFolder,
  sortFoldersAppleStyle,
  type FolderMutationOptions,
} from '../../utils/folderStore';
import { normalizeVietnameseText } from '../../utils/id';
import type { AppUserSettings } from '../../utils/userSettings';
import { AppleFolderIcon } from './AppleFolderIcon';
import { NotebookCard } from './NotebookCard';

const FOLDER_VIEW_STORAGE_KEY = 'kemnote_folder_view_v1';
const FOLDER_SORT_STORAGE_KEY = 'kemnote_folder_sort_v1';

interface WaitingLoungeProps {
  notebooks: NotebookSummary[];
  folders?: NotebookFolder[];
  selectedFolderId?: string | 'all' | 'unfiled';
  lang: LanguageCode;
  storageMode: 'macos-disk' | 'indexeddb';
  visionReady: boolean;
  importProgress: string | null;
  userSettings?: AppUserSettings;
  onChangeLang: (lang: LanguageCode) => void;
  onCreateBlankNotebook: () => void;
  onCreateSampleNotebook: () => void;
  onImportFiles: (files: File[]) => void;
  onOpenNotebook: (id: string) => void;
  onToggleStar: (id: string) => void;
  onRenameNotebook: (id: string, title: string) => void;
  onDuplicateNotebook: (id: string) => void;
  onQuickExportWord: (id: string) => void;
  onDeleteNotebook: (id: string) => void;
  onOpenSettings: () => void;
  onSelectFolder?: (folderId: string | 'all' | 'unfiled') => void;
  onCreateFolder?: (
    name: string,
    color: string,
    options?: FolderMutationOptions
  ) => void;
  onUpdateFolder?: (
    folderId: string,
    name: string,
    color: string,
    options?: FolderMutationOptions
  ) => void;
  onDeleteFolder?: (folderId: string) => void;
  onMoveNotebookToFolder?: (notebookId: string, folderId: string | null) => void;
}

type FolderModalState =
  | { mode: 'create' }
  | { mode: 'edit'; folder: NotebookFolder }
  | null;

type LoungeContextMenuState =
  | { kind: 'lounge'; x: number; y: number }
  | { kind: 'folder'; x: number; y: number; folder: NotebookFolder }
  | null;

function loadInitialFolderViewMode(): FolderDisplayMode {
  try {
    const saved = localStorage.getItem(FOLDER_VIEW_STORAGE_KEY);
    return saved === 'list' ? 'list' : 'icons';
  } catch {
    return 'icons';
  }
}

function loadInitialFolderSortBy(): FolderListSortBy {
  try {
    const saved = localStorage.getItem(FOLDER_SORT_STORAGE_KEY);
    if (
      saved === 'name' ||
      saved === 'updated' ||
      saved === 'count' ||
      saved === 'color'
    ) {
      return saved;
    }
  } catch {
    // Fallback
  }
  return 'name';
}

const ICON_LABEL_KEYS: Record<FolderIconType, TranslationKey> = {
  default: 'folderIconDefault',
  book: 'folderIconBook',
  math: 'folderIconMath',
  star: 'folderIconStar',
  code: 'folderIconCode',
  lab: 'folderIconLab',
};

const SORT_PREF_LABEL_KEYS: Record<FolderSortPreference, TranslationKey> = {
  updated: 'sortByUpdated',
  title: 'sortByTitle',
  starred: 'sortByStarred',
};

function renderIconOptionGlyph(opt: FolderIconType): React.ReactNode {
  switch (opt) {
    case 'book':
      return <BookOpen size={14} />;
    case 'math':
      return <Sigma size={14} />;
    case 'star':
      return <Star size={14} />;
    case 'code':
      return <Code2 size={14} />;
    case 'lab':
      return <FlaskConical size={14} />;
    case 'default':
    default:
      return <Folder size={14} />;
  }
}

export const WaitingLounge: React.FC<WaitingLoungeProps> = ({
  notebooks,
  folders = [],
  selectedFolderId,
  lang,
  importProgress,
  userSettings,
  onChangeLang,
  onCreateBlankNotebook,
  onCreateSampleNotebook,
  onImportFiles,
  onOpenNotebook,
  onToggleStar,
  onRenameNotebook,
  onDuplicateNotebook,
  onQuickExportWord,
  onDeleteNotebook,
  onOpenSettings,
  onSelectFolder,
  onCreateFolder,
  onUpdateFolder,
  onDeleteFolder,
  onMoveNotebookToFolder,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'starred' | 'recent'>('all');
  const [sortBy, setSortBy] = useState<FolderSortPreference>('updated');
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // Fallback nội bộ nếu component cha không quản lý selectedFolderId
  const [internalSelectedFolderId, setInternalSelectedFolderId] = useState<
    string | 'all' | 'unfiled'
  >('unfiled');
  const activeFolderId = selectedFolderId ?? internalSelectedFolderId;
  const handleSelectFolder = (nextId: string | 'all' | 'unfiled') => {
    if (onSelectFolder) {
      onSelectFolder(nextId);
    } else {
      setInternalSelectedFolderId(nextId);
    }
  };

  // Apple Finder navigation & display state
  const [browseParentId, setBrowseParentId] = useState<string | null>(null);
  const [folderViewMode, setFolderViewMode] = useState<FolderDisplayMode>(
    loadInitialFolderViewMode
  );
  const [folderSortBy, setFolderSortBy] = useState<FolderListSortBy>(
    loadInitialFolderSortBy
  );
  const [contextMenu, setContextMenu] = useState<LoungeContextMenuState>(null);

  // State kéo-thả nội bộ thẻ sổ -> thẻ thư mục / Breadcrumb
  const [draggingNotebookId, setDraggingNotebookId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | 'unfiled' | null>(null);

  // State modal tạo / sửa thư mục 3 phần ("Tên gì?" / "Ở đâu?" / "Như thế nào?")
  const [folderModalState, setFolderModalState] = useState<FolderModalState>(null);
  const [folderDraftName, setFolderDraftName] = useState('');
  const [folderDraftParentId, setFolderDraftParentId] = useState<string | null>(null);
  const [folderDraftColor, setFolderDraftColor] = useState<string>(APPLE_FINDER_BLUE);
  const [folderDraftIcon, setFolderDraftIcon] = useState<FolderIconType>('default');
  const [folderDraftSortOrder, setFolderDraftSortOrder] =
    useState<FolderSortPreference>('updated');
  const [folderFormError, setFolderFormError] = useState<string | null>(null);

  const pdfImageInputRef = useRef<HTMLInputElement | null>(null);
  const pptxInputRef = useRef<HTMLInputElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  const validFolderIds = useMemo(
    () => new Set(folders.map((f) => f.id)),
    [folders]
  );
  const folderMap = useMemo(
    () => new Map(folders.map((f) => [f.id, f])),
    [folders]
  );
  const effectiveBrowseParentId =
    browseParentId && validFolderIds.has(browseParentId) ? browseParentId : null;

  const folderCounts = useMemo(
    () => countNotebooksPerFolder(notebooks, validFolderIds),
    [notebooks, validFolderIds]
  );
  const folderScopedNotebooks = useMemo(() => {
    // Khi người dùng gõ từ khóa tìm kiếm ở màn hình chính, tìm trên toàn bộ sổ (kể cả trong thư mục)
    if (activeFolderId === 'unfiled' && searchQuery.trim().length > 0) {
      return notebooks;
    }
    return filterNotebooksByFolder(notebooks, activeFolderId, validFolderIds);
  }, [notebooks, activeFolderId, validFolderIds, searchQuery]);
  const visibleNotebooks = useMemo(
    () =>
      filterAndSortNotebooks(
        folderScopedNotebooks,
        searchQuery,
        filterMode,
        sortBy
      ),
    [folderScopedNotebooks, searchQuery, filterMode, sortBy]
  );

  const activeFolder =
    activeFolderId !== 'all' && activeFolderId !== 'unfiled'
      ? (folderMap.get(activeFolderId) ?? null)
      : null;

  // Đồng bộ cách sắp xếp mặc định bên trong thư mục khi chọn thư mục có cấu hình sortOrder
  useEffect(() => {
    if (activeFolder?.sortOrder) {
      setSortBy(activeFolder.sortOrder);
    }
  }, [activeFolder?.id, activeFolder?.sortOrder]);

  // Lưu tùy chọn chế độ hiển thị & sắp xếp thư mục Apple Finder
  const handleChangeFolderViewMode = (mode: FolderDisplayMode) => {
    setFolderViewMode(mode);
    try {
      localStorage.setItem(FOLDER_VIEW_STORAGE_KEY, mode);
    } catch {
      // Bỏ qua an toàn
    }
  };

  const handleChangeFolderSortBy = (nextSort: FolderListSortBy) => {
    setFolderSortBy(nextSort);
    try {
      localStorage.setItem(FOLDER_SORT_STORAGE_KEY, nextSort);
    } catch {
      // Bỏ qua an toàn
    }
  };

  // Tự động đóng Apple macOS Context Menu khi click ngoài, nhấn Escape, hoặc cuộn trang
  useEffect(() => {
    if (!contextMenu) return;

    const handleMouseDown = (ev: MouseEvent) => {
      if (
        contextMenuRef.current &&
        !contextMenuRef.current.contains(ev.target as Node)
      ) {
        setContextMenu(null);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setContextMenu(null);
      }
    };
    const handleScroll = () => {
      setContextMenu(null);
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [contextMenu]);

  // Danh sách thư mục hiển thị ở cấp đang duyệt
  const visibleFolders = useMemo(
    () =>
      sortFoldersAppleStyle(
        getChildFolders(folders, effectiveBrowseParentId),
        folderSortBy,
        folderCounts.byFolder
      ),
    [folders, effectiveBrowseParentId, folderSortBy, folderCounts.byFolder]
  );

  // Số lượng thư mục con trực tiếp của mỗi thư mục
  const childCountByFolder = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const f of folders) {
      if (f.parentId && validFolderIds.has(f.parentId) && f.parentId !== f.id) {
        counts[f.parentId] = (counts[f.parentId] ?? 0) + 1;
      }
    }
    return counts;
  }, [folders, validFolderIds]);

  // Breadcrumb Path Bar (hiển thị khi đang chọn thư mục hoặc đang duyệt bên trong thư mục con)
  const breadcrumbTargetId = activeFolder?.id ?? effectiveBrowseParentId;
  const breadcrumbs = useMemo(
    () => getFolderBreadcrumbs(folders, breadcrumbTargetId),
    [folders, breadcrumbTargetId]
  );

  // Dải thư mục con trực tiếp nếu đang chọn 1 thư mục có con mà chưa double-click đi vào trong
  const activeDirectSubfolders = useMemo(() => {
    if (!activeFolder || effectiveBrowseParentId === activeFolder.id) {
      return [];
    }
    return sortFoldersAppleStyle(
      getChildFolders(folders, activeFolder.id),
      folderSortBy,
      folderCounts.byFolder
    );
  }, [
    activeFolder,
    effectiveBrowseParentId,
    folders,
    folderSortBy,
    folderCounts.byFolder,
  ]);

  // Danh sách thư mục cha hợp lệ cho mục "2. Ở đâu?" trong Modal (chống vòng lặp cha-con)
  const availableParentFolders = useMemo(() => {
    const sortedAll = sortFoldersAppleStyle(folders, 'name', folderCounts.byFolder);
    if (folderModalState?.mode === 'edit') {
      const editingId = folderModalState.folder.id;
      return sortedAll.filter(
        (candidate) => !isDescendantFolder(folders, candidate.id, editingId)
      );
    }
    return sortedAll;
  }, [folders, folderModalState, folderCounts.byFolder]);

  const isInternalNotebookDrag = (e: React.DragEvent): boolean => {
    if (draggingNotebookId !== null) return true;
    const types = Array.from(e.dataTransfer?.types || []);
    return types.includes('application/x-kemnote-notebook-id');
  };

  const openCreateFolderModal = (presetParentId?: string | null) => {
    const resolvedParent =
      presetParentId !== undefined
        ? presetParentId
        : (activeFolder?.id ?? effectiveBrowseParentId ?? null);
    setFolderDraftName('');
    setFolderDraftParentId(resolvedParent);
    setFolderDraftColor(APPLE_FINDER_BLUE);
    setFolderDraftIcon('default');
    setFolderDraftSortOrder('updated');
    setFolderFormError(null);
    setFolderModalState({ mode: 'create' });
  };

  const openEditFolderModal = (folder: NotebookFolder) => {
    setFolderDraftName(folder.name);
    setFolderDraftParentId(folder.parentId ?? null);
    setFolderDraftColor(folder.color);
    setFolderDraftIcon(folder.icon ?? 'default');
    setFolderDraftSortOrder(folder.sortOrder ?? 'updated');
    setFolderFormError(null);
    setFolderModalState({ mode: 'edit', folder });
  };

  const handleSubmitFolderModal = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeVietnameseText(folderDraftName).trim();
    if (!cleaned) {
      setFolderFormError(t(lang, 'folderNameRequired'));
      return;
    }
    const mutationOptions: FolderMutationOptions = {
      parentId: folderDraftParentId,
      icon: folderDraftIcon,
      sortOrder: folderDraftSortOrder,
    };
    if (folderModalState?.mode === 'create') {
      onCreateFolder?.(cleaned, folderDraftColor, mutationOptions);
    } else if (folderModalState?.mode === 'edit') {
      onUpdateFolder?.(
        folderModalState.folder.id,
        cleaned,
        folderDraftColor,
        mutationOptions
      );
    }
    setFolderModalState(null);
    setFolderFormError(null);
  };

  const handleDropOnFolder = (
    e: React.DragEvent,
    targetFolderId: string | null
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const nbId =
      e.dataTransfer?.getData('application/x-kemnote-notebook-id') ||
      draggingNotebookId;
    setDropTargetId(null);
    setDraggingNotebookId(null);
    setIsDraggingOver(false);
    if (nbId && onMoveNotebookToFolder) {
      onMoveNotebookToFolder(nbId, targetFolderId);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (fileList && fileList.length > 0) {
      onImportFiles(Array.from(fileList));
    }
    e.target.value = '';
  };

  const handleLoungeContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      target.closest(
        'input, textarea, select, [contenteditable="true"], .modal-backdrop'
      )
    ) {
      return;
    }
    e.preventDefault();
    setContextMenu({ kind: 'lounge', x: e.clientX, y: e.clientY });
  };

  const handleFolderContextMenu = (
    e: React.MouseEvent,
    folder: NotebookFolder
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ kind: 'folder', x: e.clientX, y: e.clientY, folder });
  };

  const contextMenuPos = useMemo(() => {
    if (!contextMenu) return null;
    const viewportW =
      typeof window !== 'undefined' ? window.innerWidth : 1280;
    const viewportH =
      typeof window !== 'undefined' ? window.innerHeight : 800;
    const menuW = 248;
    const menuH = contextMenu.kind === 'lounge' ? 360 : 196;
    return clampContextMenuPosition(
      contextMenu.x,
      contextMenu.y,
      menuW,
      menuH,
      viewportW,
      viewportH
    );
  }, [contextMenu]);

  const previewLocationPath = useMemo(() => {
    if (!folderDraftParentId) {
      return t(lang, 'folderLocationRoot');
    }
    const parentPath = getFolderPathLabel(folders, folderDraftParentId);
    if (!parentPath) {
      return t(lang, 'folderLocationRoot');
    }
    return `${t(lang, 'folderBreadcrumbRoot')} › ${parentPath.replace(/ \/ /g, ' › ')}`;
  }, [folderDraftParentId, folders, lang]);

  const formatFolderDate = (ts: number): string =>
    new Date(ts).toLocaleDateString(lang === 'vi' ? 'vi-VN' : 'en-US', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });

  return (
    <div
      className="lounge-root"
      onContextMenu={handleLoungeContextMenu}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isInternalNotebookDrag(e)) {
          setIsDraggingOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setIsDraggingOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingOver(false);
        if (isInternalNotebookDrag(e)) {
          setDraggingNotebookId(null);
          setDropTargetId(null);
          return;
        }
        const dropped = Array.from(e.dataTransfer.files || []);
        if (dropped.length > 0) {
          onImportFiles(dropped);
        }
      }}
    >
      {isDraggingOver && (
        <div className="drop-overlay">
          <UploadCloud size={56} color="var(--accent-coral)" />
          <div className="font-pixel" style={{ fontSize: 32, color: 'var(--ink-text)' }}>
            {t(lang, 'dropzoneHint')}
          </div>
        </div>
      )}

      {/* Hidden File Inputs */}
      <input
        ref={pdfImageInputRef}
        type="file"
        accept=".pdf,image/png,image/jpeg,image/webp,image/gif"
        multiple
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />
      <input
        ref={pptxInputRef}
        type="file"
        accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />

      {/* Sticky Top Header */}
      <header className="lounge-header">
        <div className="lounge-brand">
          <div className="lounge-logo-box">
            <span className="font-pixel" style={{ fontSize: 26, fontWeight: 700 }}>
              Σπ
            </span>
          </div>
          <div>
            <div className="font-pixel" style={{ fontSize: 28, color: 'var(--ink-text)' }}>
              {t(lang, 'appName')}
            </div>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-muted)' }}>
              {t(lang, 'appTagline')}
            </div>
          </div>
        </div>

        <div className="lounge-search-wrap">
          <Search
            size={18}
            color="var(--ink-muted)"
            style={{ position: 'absolute', left: 13, pointerEvents: 'none' }}
          />
          <input
            type="text"
            className="lounge-search-input"
            placeholder={t(lang, 'searchPlaceholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={() => onChangeLang(lang === 'vi' ? 'en' : 'vi')}
            title="Switch Language VI / EN"
          >
            <Globe size={14} />
            {lang === 'vi' ? 'VI 🇻🇳' : 'EN 🇬🇧'}
          </button>

          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={onOpenSettings}
          >
            <Settings size={15} />
            {t(lang, 'settingsBtn')}
          </button>
        </div>
      </header>

      <main className="lounge-container">
        {importProgress && (
          <div
            className="pixel-card"
            style={{
              padding: '14px 18px',
              marginBottom: 20,
              background: '#FFEDD5',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              fontWeight: 700,
              color: '#9A3412',
            }}
          >
            <Sparkles size={20} />
            <span>{importProgress}</span>
          </div>
        )}

        {/* Google Docs style "Start a new notebook" Template Strip */}
        <section className="template-strip">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <h2
                  className="font-pixel"
                  style={{ margin: 0, fontSize: 25, color: 'var(--ink-text)' }}
                >
                  {t(lang, 'startNewSection')}
                </h2>
                {activeFolder && (
                  <span
                    className="folder-target-hint-pill"
                    style={{
                      borderColor: activeFolder.color,
                      color: activeFolder.color,
                      backgroundColor: `${activeFolder.color}18`,
                    }}
                  >
                    <span
                      className="folder-color-dot"
                      style={{ background: activeFolder.color }}
                    />
                    <span>
                      {t(lang, 'newNotebookInFolderHint', {
                        name: activeFolder.name,
                      })}
                    </span>
                  </span>
                )}
              </div>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-muted)', marginTop: 2 }}>
                {t(lang, 'loungeSubtitle')}
              </div>
            </div>

            <div
              style={{
                fontSize: 12.5,
                fontWeight: 700,
                color: 'var(--accent-coral)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <UploadCloud size={16} />
              <span>{t(lang, 'dropzoneHint')}</span>
            </div>
          </div>

          <div className="template-grid">
            <button
              type="button"
              className="template-card"
              onClick={onCreateBlankNotebook}
            >
              <div
                className="template-icon-frame dot-grid-paper paper-theme-warm-cream"
                style={{ color: 'var(--ink-text)' }}
              >
                <BookPlus size={24} />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>
                  {t(lang, 'tplBlankTitle')}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                  {t(lang, 'tplBlankDesc')}
                </div>
              </div>
            </button>

            <button
              type="button"
              className="template-card"
              onClick={() => pdfImageInputRef.current?.click()}
            >
              <div
                className="template-icon-frame"
                style={{ background: '#FFEDD5', color: 'var(--accent-coral)' }}
              >
                <FileUp size={24} />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>
                  {t(lang, 'tplSlideTitle')}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                  {t(lang, 'tplSlideDesc')}
                </div>
              </div>
            </button>

            <button
              type="button"
              className="template-card"
              onClick={() => pptxInputRef.current?.click()}
            >
              <div
                className="template-icon-frame"
                style={{ background: '#E0E7FF', color: 'var(--accent-indigo)' }}
              >
                <FileSpreadsheet size={24} />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>
                  {t(lang, 'tplPptxTitle')}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                  {t(lang, 'tplPptxDesc')}
                </div>
              </div>
            </button>

            <button
              type="button"
              className="template-card"
              onClick={onCreateSampleNotebook}
            >
              <div
                className="template-icon-frame"
                style={{ background: '#DCFCE7', color: 'var(--accent-sage)' }}
              >
                <Sparkles size={24} />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>
                  {t(lang, 'tplSampleTitle')}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                  {t(lang, 'tplSampleDesc')}
                </div>
              </div>
            </button>
          </div>
        </section>

        {/* Apple macOS Finder Study Folders Bar */}
        <section
          className="folders-bar-section"
          data-testid="folders-bar"
          aria-label={t(lang, 'foldersBarTitle')}
        >
          <div className="folders-bar-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <FolderOpen size={18} color="var(--accent-coral)" />
              <h2 className="font-pixel" style={{ margin: 0, fontSize: 22 }}>
                {t(lang, 'foldersBarTitle')}
              </h2>
              <span className="folders-drag-hint">
                {t(lang, 'folderRightClickHint')}
              </span>
            </div>

            <div className="finder-toolbar-controls">
              <select
                className="pixel-input finder-sort-select"
                data-testid="folder-sort-select"
                aria-label={t(lang, 'ctxSortFoldersBy')}
                value={folderSortBy}
                onChange={(e) =>
                  handleChangeFolderSortBy(e.target.value as FolderListSortBy)
                }
              >
                <option value="name">{t(lang, 'folderSortName')}</option>
                <option value="updated">{t(lang, 'folderSortUpdated')}</option>
                <option value="count">{t(lang, 'folderSortCount')}</option>
                <option value="color">{t(lang, 'folderSortColor')}</option>
              </select>

              <div
                className="finder-segmented"
                role="group"
                aria-label={t(lang, 'ctxFolderViewMode')}
              >
                <button
                  type="button"
                  data-testid="folder-view-icons"
                  className={`finder-segmented-btn${folderViewMode === 'icons' ? ' active' : ''}`}
                  aria-pressed={folderViewMode === 'icons'}
                  onClick={() => handleChangeFolderViewMode('icons')}
                >
                  <LayoutGrid size={13} />
                  <span>{t(lang, 'folderViewIcons')}</span>
                </button>
                <button
                  type="button"
                  data-testid="folder-view-list"
                  className={`finder-segmented-btn${folderViewMode === 'list' ? ' active' : ''}`}
                  aria-pressed={folderViewMode === 'list'}
                  onClick={() => handleChangeFolderViewMode('list')}
                >
                  <List size={13} />
                  <span>{t(lang, 'folderViewList')}</span>
                </button>
              </div>

              <button
                type="button"
                data-testid="create-folder-btn"
                className="pixel-btn pixel-btn-sm pixel-btn-coral"
                onClick={() => openCreateFolderModal()}
              >
                <FolderPlus size={14} />
                {t(lang, 'folderCreateBtn')}
              </button>
            </div>
          </div>

          {/* Quick Filter Chips: All & Unfiled */}
          <div className="folders-chips-row">
            <button
              type="button"
              data-folder-tab="all"
              data-testid="folder-chip-all"
              className={`folder-chip${activeFolderId === 'all' ? ' folder-chip-active' : ''}`}
              onClick={() => {
                handleSelectFolder('all');
                setBrowseParentId(null);
              }}
            >
              <FolderHeart size={14} color="var(--accent-coral)" />
              <span>{t(lang, 'folderAll')}</span>
              <span className="folder-chip-count">{folderCounts.all}</span>
            </button>

            <button
              type="button"
              data-folder-tab="unfiled"
              data-testid="folder-chip-unfiled"
              className={`folder-chip${activeFolderId === 'unfiled' ? ' folder-chip-active' : ''}${dropTargetId === 'unfiled' ? ' folder-chip-drop-target' : ''}`}
              onClick={() => {
                setBrowseParentId(null);
                handleSelectFolder('unfiled');
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDropTargetId('unfiled');
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDropTargetId((prev) => (prev === 'unfiled' ? null : prev));
                }
              }}
              onDrop={(e) => handleDropOnFolder(e, null)}
            >
              <Folder size={14} color="var(--ink-muted)" />
              <span>{t(lang, 'folderUnfiled')}</span>
              <span className="folder-chip-count">{folderCounts.unfiled}</span>
            </button>
          </div>

          {/* Apple Finder Breadcrumb Path Bar */}
          {breadcrumbs.length > 0 && (
            <nav
              className="finder-breadcrumbs"
              data-testid="folder-breadcrumbs"
              aria-label="Breadcrumb"
            >
              <button
                type="button"
                data-breadcrumb-id="root"
                className={`finder-breadcrumb-item${dropTargetId === 'bc-root' ? ' finder-breadcrumb-drop-target' : ''}`}
                onClick={() => {
                  setBrowseParentId(null);
                  handleSelectFolder('unfiled');
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropTargetId('bc-root');
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setDropTargetId((prev) => (prev === 'bc-root' ? null : prev));
                  }
                }}
                onDrop={(e) => handleDropOnFolder(e, null)}
              >
                <FolderHeart size={13} />
                <span>{t(lang, 'folderBreadcrumbRoot')}</span>
              </button>

              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                const bcDropKey = `bc-${crumb.id}`;
                const isBcDrop = dropTargetId === bcDropKey;
                return (
                  <React.Fragment key={crumb.id}>
                    <ChevronRight
                      size={13}
                      className="finder-breadcrumb-sep"
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      data-breadcrumb-id={crumb.id}
                      className={`finder-breadcrumb-item${isLast ? ' active' : ''}${isBcDrop ? ' finder-breadcrumb-drop-target' : ''}`}
                      onClick={() => {
                        handleSelectFolder(crumb.id);
                        if (!isLast && (childCountByFolder[crumb.id] ?? 0) > 0) {
                          setBrowseParentId(crumb.id);
                        } else {
                          setBrowseParentId(crumb.parentId ?? null);
                        }
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDropTargetId(bcDropKey);
                      }}
                      onDragLeave={(e) => {
                        if (
                          !e.currentTarget.contains(
                            e.relatedTarget as Node | null
                          )
                        ) {
                          setDropTargetId((prev) =>
                            prev === bcDropKey ? null : prev
                          );
                        }
                      }}
                      onDrop={(e) => handleDropOnFolder(e, crumb.id)}
                    >
                      <span
                        className="folder-color-dot"
                        style={{ background: crumb.color }}
                      />
                      <span>{crumb.name}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </nav>
          )}

          {/* Apple Finder Folder Grid (Icons) OR List View */}
          {visibleFolders.length > 0 &&
            (folderViewMode === 'icons' ? (
              <div className="finder-icons-grid">
                {visibleFolders.map((folder) => {
                  const isActive = activeFolderId === folder.id;
                  const isDropTarget = dropTargetId === folder.id;
                  const count = folderCounts.byFolder[folder.id] ?? 0;
                  const subCount = childCountByFolder[folder.id] ?? 0;

                  return (
                    <div
                      key={folder.id}
                      role="button"
                      tabIndex={0}
                      data-folder-tab={folder.id}
                      data-testid={`folder-chip-${folder.id}`}
                      className={`finder-folder-tile${isActive ? ' folder-chip-active' : ''}${isDropTarget ? ' folder-chip-drop-target' : ''}`}
                      onClick={() => handleSelectFolder(folder.id)}
                      onDoubleClick={() => {
                        handleSelectFolder(folder.id);
                        setBrowseParentId(folder.id);
                      }}
                      onContextMenu={(e) => handleFolderContextMenu(e, folder)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectFolder(folder.id);
                        }
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDropTargetId(folder.id);
                      }}
                      onDragLeave={(e) => {
                        if (
                          !e.currentTarget.contains(
                            e.relatedTarget as Node | null
                          )
                        ) {
                          setDropTargetId((prev) =>
                            prev === folder.id ? null : prev
                          );
                        }
                      }}
                      onDrop={(e) => handleDropOnFolder(e, folder.id)}
                    >
                      <div className="finder-folder-tile-actions">
                        <button
                          type="button"
                          data-testid={`folder-edit-${folder.id}`}
                          className="folder-chip-action-btn"
                          title={t(lang, 'folderRenameTitle')}
                          aria-label={t(lang, 'folderRenameTitle')}
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditFolderModal(folder);
                          }}
                        >
                          <Edit3 size={12} />
                        </button>
                        <button
                          type="button"
                          data-testid={`folder-delete-${folder.id}`}
                          className="folder-chip-action-btn folder-chip-action-danger"
                          title={t(lang, 'folderDeleteTitle')}
                          aria-label={t(lang, 'folderDeleteTitle')}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteFolder?.(folder.id);
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>

                      <div className="finder-folder-tile-icon">
                        <AppleFolderIcon
                          color={folder.color}
                          icon={folder.icon ?? 'default'}
                          size={58}
                          isOpen={isActive || isDropTarget}
                        />
                      </div>

                      <div className="finder-folder-tile-name" title={folder.name}>
                        {folder.name}
                      </div>

                      <div className="finder-folder-tile-meta">
                        <span>{t(lang, 'folderItemsCount', { count })}</span>
                        {subCount > 0 && (
                          <span>
                            {' · '}
                            {t(lang, 'folderSubCount', { count: subCount })}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="finder-list-view">
                {visibleFolders.map((folder) => {
                  const isActive = activeFolderId === folder.id;
                  const isDropTarget = dropTargetId === folder.id;
                  const count = folderCounts.byFolder[folder.id] ?? 0;
                  const subCount = childCountByFolder[folder.id] ?? 0;

                  return (
                    <div
                      key={folder.id}
                      role="button"
                      tabIndex={0}
                      data-folder-tab={folder.id}
                      data-testid={`folder-chip-${folder.id}`}
                      className={`finder-list-row${isActive ? ' folder-chip-active' : ''}${isDropTarget ? ' folder-chip-drop-target' : ''}`}
                      onClick={() => handleSelectFolder(folder.id)}
                      onDoubleClick={() => {
                        handleSelectFolder(folder.id);
                        setBrowseParentId(folder.id);
                      }}
                      onContextMenu={(e) => handleFolderContextMenu(e, folder)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectFolder(folder.id);
                        }
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDropTargetId(folder.id);
                      }}
                      onDragLeave={(e) => {
                        if (
                          !e.currentTarget.contains(
                            e.relatedTarget as Node | null
                          )
                        ) {
                          setDropTargetId((prev) =>
                            prev === folder.id ? null : prev
                          );
                        }
                      }}
                      onDrop={(e) => handleDropOnFolder(e, folder.id)}
                    >
                      <div className="finder-list-name">
                        <AppleFolderIcon
                          color={folder.color}
                          icon={folder.icon ?? 'default'}
                          size={28}
                          isOpen={isActive || isDropTarget}
                        />
                        <span className="finder-list-title" title={folder.name}>
                          {folder.name}
                        </span>
                        {subCount > 0 && (
                          <span className="finder-list-subbadge">
                            {t(lang, 'folderSubCount', { count: subCount })}
                          </span>
                        )}
                      </div>

                      <div className="finder-list-meta">
                        <span className="folder-chip-count">
                          {t(lang, 'folderItemsCount', { count })}
                        </span>
                        <span className="finder-list-date">
                          {formatFolderDate(folder.updatedAt)}
                        </span>
                        <span
                          className="folder-color-dot"
                          style={{ background: folder.color }}
                        />
                        <span className="folder-chip-actions">
                          <button
                            type="button"
                            data-testid={`folder-edit-${folder.id}`}
                            className="folder-chip-action-btn"
                            title={t(lang, 'folderRenameTitle')}
                            aria-label={t(lang, 'folderRenameTitle')}
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditFolderModal(folder);
                            }}
                          >
                            <Edit3 size={12} />
                          </button>
                          <button
                            type="button"
                            data-testid={`folder-delete-${folder.id}`}
                            className="folder-chip-action-btn folder-chip-action-danger"
                            title={t(lang, 'folderDeleteTitle')}
                            aria-label={t(lang, 'folderDeleteTitle')}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteFolder?.(folder.id);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}

          {/* Dải Thư mục con trực tiếp khi đang chọn 1 thư mục cha có con */}
          {activeFolder && activeDirectSubfolders.length > 0 && (
            <div className="finder-subfolders-strip">
              <div className="finder-subfolders-heading">
                <FolderOpen size={14} color="var(--accent-coral)" />
                <span>
                  {t(lang, 'folderSubfoldersHeading', {
                    name: activeFolder.name,
                  })}
                </span>
              </div>
              <div className="finder-subfolders-row">
                {activeDirectSubfolders.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    className="finder-subfolder-pill"
                    onClick={() => {
                      setBrowseParentId(activeFolder.id);
                      handleSelectFolder(sub.id);
                    }}
                    onContextMenu={(e) => handleFolderContextMenu(e, sub)}
                  >
                    <AppleFolderIcon
                      color={sub.color}
                      icon={sub.icon ?? 'default'}
                      size={22}
                    />
                    <span>{sub.name}</span>
                    <span className="folder-chip-count">
                      {folderCounts.byFolder[sub.id] ?? 0}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Filter & Sort Controls */}
        <section>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <FolderHeart size={20} color="var(--accent-coral)" />
              <h2 className="font-pixel" style={{ margin: 0, fontSize: 25 }}>
                {t(lang, 'loungeTitle')} ({visibleNotebooks.length})
              </h2>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`pixel-btn pixel-btn-sm ${filterMode === 'all' ? 'pixel-btn-active' : ''}`}
                onClick={() => setFilterMode('all')}
              >
                {t(lang, 'filterAll')}
              </button>
              <button
                type="button"
                className={`pixel-btn pixel-btn-sm ${filterMode === 'starred' ? 'pixel-btn-active' : ''}`}
                onClick={() => setFilterMode('starred')}
              >
                ★ {t(lang, 'filterStarred')}
              </button>
              <button
                type="button"
                className={`pixel-btn pixel-btn-sm ${filterMode === 'recent' ? 'pixel-btn-active' : ''}`}
                onClick={() => setFilterMode('recent')}
              >
                {t(lang, 'filterRecent')}
              </button>

              <select
                className="pixel-input"
                value={sortBy}
                onChange={(e) =>
                  setSortBy(e.target.value as FolderSortPreference)
                }
                style={{ padding: '5px 10px', fontSize: 13 }}
              >
                <option value="updated">{t(lang, 'sortByUpdated')}</option>
                <option value="title">{t(lang, 'sortByTitle')}</option>
                <option value="starred">{t(lang, 'sortByStarred')}</option>
              </select>
            </div>
          </div>

          {visibleNotebooks.length === 0 ? (
            <div
              className="pixel-card dot-grid-paper paper-theme-warm-cream"
              style={{
                marginTop: 22,
                padding: '46px 24px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <div className="font-pixel" style={{ fontSize: 26 }}>
                {activeFolder && !searchQuery.trim() && filterMode === 'all'
                  ? t(lang, 'emptyFolderTitle', { name: activeFolder.name })
                  : t(lang, 'emptyLoungeTitle')}
              </div>
              <div style={{ fontSize: 14.5, color: 'var(--ink-muted)', maxWidth: 460 }}>
                {activeFolder && !searchQuery.trim() && filterMode === 'all'
                  ? t(lang, 'emptyFolderDesc')
                  : t(lang, 'emptyLoungeDesc')}
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
                <button
                  type="button"
                  className="pixel-btn pixel-btn-coral"
                  onClick={onCreateBlankNotebook}
                >
                  <BookPlus size={16} />
                  {t(lang, 'tplBlankTitle')}
                </button>
                <button
                  type="button"
                  className="pixel-btn"
                  onClick={() => pdfImageInputRef.current?.click()}
                >
                  <FileUp size={16} />
                  {t(lang, 'tplSlideTitle')}
                </button>
              </div>
            </div>
          ) : (
            <div className="notebooks-grid">
              {visibleNotebooks.map((nb) => {
                const currentFolder =
                  typeof nb.folderId === 'string' && nb.folderId
                    ? (folderMap.get(nb.folderId) ?? null)
                    : null;
                return (
                  <NotebookCard
                    key={nb.id}
                    notebook={nb}
                    lang={lang}
                    userSettings={userSettings}
                    folders={folders}
                    currentFolder={currentFolder}
                    onOpen={onOpenNotebook}
                    onToggleStar={onToggleStar}
                    onRename={onRenameNotebook}
                    onDuplicate={onDuplicateNotebook}
                    onQuickExportWord={onQuickExportWord}
                    onDelete={onDeleteNotebook}
                    onMoveToFolder={onMoveNotebookToFolder}
                    onDragStartNotebook={(id) => setDraggingNotebookId(id)}
                    onDragEndNotebook={() => {
                      setDraggingNotebookId(null);
                      setDropTargetId(null);
                    }}
                  />
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* Apple macOS Frosted-Glass Context Menu */}
      {contextMenu && contextMenuPos && (
        <div
          ref={contextMenuRef}
          className="macos-context-menu"
          data-testid="lounge-context-menu"
          role="menu"
          style={{ left: contextMenuPos.left, top: contextMenuPos.top }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {contextMenu.kind === 'lounge' ? (
            <>
              <button
                type="button"
                role="menuitem"
                className="macos-menu-item"
                onClick={() => {
                  setContextMenu(null);
                  openCreateFolderModal();
                }}
              >
                <span className="macos-menu-item-left">
                  <FolderPlus size={14} />
                  <span>{t(lang, 'ctxNewFolder')}</span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="macos-menu-item"
                onClick={() => {
                  setContextMenu(null);
                  onCreateBlankNotebook();
                }}
              >
                <span className="macos-menu-item-left">
                  <BookPlus size={14} />
                  <span>{t(lang, 'ctxNewNotebookHere')}</span>
                </span>
              </button>

              <div className="macos-menu-divider" />
              <div className="macos-menu-section-label">
                {t(lang, 'ctxSortFoldersBy')}
              </div>

              {(
                [
                  ['name', 'folderSortName'],
                  ['updated', 'folderSortUpdated'],
                  ['count', 'folderSortCount'],
                  ['color', 'folderSortColor'],
                ] as const
              ).map(([sortKey, labelKey]) => (
                <button
                  key={sortKey}
                  type="button"
                  role="menuitemradio"
                  aria-checked={folderSortBy === sortKey}
                  className="macos-menu-item"
                  onClick={() => {
                    handleChangeFolderSortBy(sortKey);
                    setContextMenu(null);
                  }}
                >
                  <span className="macos-menu-item-left">
                    <span className="macos-menu-check">
                      {folderSortBy === sortKey && <Check size={13} />}
                    </span>
                    <span>{t(lang, labelKey)}</span>
                  </span>
                </button>
              ))}

              <div className="macos-menu-divider" />
              <div className="macos-menu-section-label">
                {t(lang, 'ctxFolderViewMode')}
              </div>

              <button
                type="button"
                role="menuitemradio"
                aria-checked={folderViewMode === 'icons'}
                className="macos-menu-item"
                onClick={() => {
                  handleChangeFolderViewMode('icons');
                  setContextMenu(null);
                }}
              >
                <span className="macos-menu-item-left">
                  <span className="macos-menu-check">
                    {folderViewMode === 'icons' && <Check size={13} />}
                  </span>
                  <span>{t(lang, 'folderViewIcons')}</span>
                </span>
              </button>

              <button
                type="button"
                role="menuitemradio"
                aria-checked={folderViewMode === 'list'}
                className="macos-menu-item"
                onClick={() => {
                  handleChangeFolderViewMode('list');
                  setContextMenu(null);
                }}
              >
                <span className="macos-menu-item-left">
                  <span className="macos-menu-check">
                    {folderViewMode === 'list' && <Check size={13} />}
                  </span>
                  <span>{t(lang, 'folderViewList')}</span>
                </span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                className="macos-menu-item"
                onClick={() => {
                  const target = contextMenu.folder;
                  setContextMenu(null);
                  handleSelectFolder(target.id);
                  setBrowseParentId(target.id);
                }}
              >
                <span className="macos-menu-item-left">
                  <FolderOpen size={14} />
                  <span>{t(lang, 'ctxOpenFolder')}</span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="macos-menu-item"
                onClick={() => {
                  const target = contextMenu.folder;
                  setContextMenu(null);
                  openCreateFolderModal(target.id);
                }}
              >
                <span className="macos-menu-item-left">
                  <FolderPlus size={14} />
                  <span>{t(lang, 'ctxNewSubfolder')}</span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="macos-menu-item"
                onClick={() => {
                  const target = contextMenu.folder;
                  setContextMenu(null);
                  openEditFolderModal(target);
                }}
              >
                <span className="macos-menu-item-left">
                  <Edit3 size={14} />
                  <span>{t(lang, 'ctxEditFolder')}</span>
                </span>
              </button>

              <div className="macos-menu-divider" />

              <button
                type="button"
                role="menuitem"
                className="macos-menu-item macos-menu-item-danger"
                onClick={() => {
                  const target = contextMenu.folder;
                  setContextMenu(null);
                  onDeleteFolder?.(target.id);
                }}
              >
                <span className="macos-menu-item-left">
                  <Trash2 size={14} />
                  <span>{t(lang, 'ctxDeleteFolder')}</span>
                </span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Create / Edit Folder Modal: 3-Part ("Tên gì?" / "Ở đâu?" / "Như thế nào?") + Live Apple Folder Preview */}
      {folderModalState && (
        <div
          className="modal-backdrop"
          onClick={() => setFolderModalState(null)}
        >
          <div
            className="modal-panel macos-folder-modal"
            data-testid="folder-modal"
            style={{ maxWidth: 520 }}
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <FolderPlus size={20} color="var(--accent-coral)" />
                <h3 className="font-pixel" style={{ margin: 0, fontSize: 24 }}>
                  {folderModalState.mode === 'create'
                    ? t(lang, 'folderModalCreateTitle')
                    : t(lang, 'folderModalEditTitle')}
                </h3>
              </div>
              <button
                type="button"
                className="pixel-btn pixel-btn-sm"
                aria-label={t(lang, 'cancelBtn')}
                onClick={() => setFolderModalState(null)}
              >
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleSubmitFolderModal}>
              <div className="modal-body" style={{ gap: 16 }}>
                {/* Live Apple Folder Preview */}
                <div
                  className="folder-live-preview-card"
                  data-testid="folder-preview-card"
                >
                  <AppleFolderIcon
                    color={folderDraftColor}
                    icon={folderDraftIcon}
                    size={68}
                  />
                  <div className="folder-live-preview-info">
                    <div className="folder-live-preview-name">
                      {folderDraftName.trim() ||
                        t(lang, 'folderPreviewUntitled')}
                    </div>
                    <div className="folder-live-preview-path">
                      {previewLocationPath}
                    </div>
                  </div>
                </div>

                {/* Mục 1: 1. Tên gì? */}
                <div className="folder-modal-step">
                  <label
                    htmlFor="folder-name-input"
                    className="folder-modal-step-title"
                  >
                    {t(lang, 'folderStepWhatName')}
                  </label>
                  <input
                    id="folder-name-input"
                    data-testid="folder-name-input"
                    type="text"
                    className="pixel-input"
                    autoFocus
                    maxLength={MAX_FOLDER_NAME_LENGTH}
                    placeholder={t(lang, 'folderNamePlaceholder')}
                    value={folderDraftName}
                    onChange={(e) => {
                      setFolderDraftName(e.target.value);
                      if (folderFormError) setFolderFormError(null);
                    }}
                    style={{ width: '100%' }}
                  />
                  {folderFormError && (
                    <div
                      style={{
                        marginTop: 6,
                        fontSize: 12.5,
                        fontWeight: 700,
                        color: 'var(--danger-red)',
                      }}
                    >
                      {folderFormError}
                    </div>
                  )}
                </div>

                {/* Mục 2: 2. Ở đâu? */}
                <div className="folder-modal-step">
                  <label
                    htmlFor="folder-parent-select"
                    className="folder-modal-step-title"
                  >
                    {t(lang, 'folderStepWhere')}
                  </label>
                  <select
                    id="folder-parent-select"
                    data-testid="folder-parent-select"
                    className="pixel-input"
                    value={folderDraftParentId ?? ''}
                    onChange={(e) =>
                      setFolderDraftParentId(e.target.value || null)
                    }
                    style={{ width: '100%' }}
                  >
                    <option value="">{t(lang, 'folderLocationRoot')}</option>
                    {availableParentFolders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {getFolderPathLabel(folders, f.id)}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Mục 3: 3. Như thế nào? */}
                <div className="folder-modal-step">
                  <div className="folder-modal-step-title">
                    {t(lang, 'folderStepHow')}
                  </div>

                  {/* Màu thư mục Apple Finder */}
                  <div>
                    <div className="folder-modal-sublabel">
                      {t(lang, 'folderColorLabel')}
                    </div>
                    <div className="folder-color-picker">
                      {APPLE_FOLDER_COLOR_OPTIONS.map((hex) => {
                        const isSelected =
                          folderDraftColor.toUpperCase() === hex.toUpperCase();
                        return (
                          <button
                            key={hex}
                            type="button"
                            data-color={hex}
                            aria-label={hex}
                            className={`folder-color-swatch${isSelected ? ' active' : ''}`}
                            style={{ background: hex }}
                            onClick={() => setFolderDraftColor(hex)}
                          />
                        );
                      })}
                    </div>
                  </div>

                  {/* Biểu tượng in chìm trên nắp thư mục */}
                  <div>
                    <div className="folder-modal-sublabel">
                      {t(lang, 'folderIconLabel')}
                    </div>
                    <div className="folder-icon-picker">
                      {FOLDER_ICON_OPTIONS.map((opt) => {
                        const isSelected = folderDraftIcon === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            data-folder-icon-opt={opt}
                            aria-pressed={isSelected}
                            className={`folder-icon-pill${isSelected ? ' active' : ''}`}
                            onClick={() => setFolderDraftIcon(opt)}
                          >
                            {renderIconOptionGlyph(opt)}
                            <span>{t(lang, ICON_LABEL_KEYS[opt])}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Cách sắp xếp mặc định bên trong thư mục */}
                  <div>
                    <div className="folder-modal-sublabel">
                      {t(lang, 'folderDefaultSortLabel')}
                    </div>
                    <div className="folder-sort-picker">
                      {FOLDER_SORT_OPTIONS.map((opt) => {
                        const isSelected = folderDraftSortOrder === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            data-folder-sort-opt={opt}
                            aria-pressed={isSelected}
                            className={`folder-sort-pill${isSelected ? ' active' : ''}`}
                            onClick={() => setFolderDraftSortOrder(opt)}
                          >
                            {t(lang, SORT_PREF_LABEL_KEYS[opt])}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="pixel-btn pixel-btn-sm"
                  onClick={() => setFolderModalState(null)}
                >
                  {t(lang, 'cancelBtn')}
                </button>
                <button
                  type="submit"
                  data-testid="folder-submit-btn"
                  className="pixel-btn pixel-btn-sm pixel-btn-coral"
                >
                  {folderModalState.mode === 'create'
                    ? t(lang, 'folderCreateConfirm')
                    : t(lang, 'folderSaveConfirm')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
