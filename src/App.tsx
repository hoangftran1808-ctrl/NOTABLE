import React, { useCallback, useEffect, useState } from 'react';
import { NotebookStudio } from './components/editor/NotebookStudio';
import { WaitingLounge } from './components/lounge/WaitingLounge';
import { SettingsModal } from './components/modals/SettingsModal';
import { createSampleNotebook } from './data/sampleNotebook';
import { t } from './i18n/translations';
import {
  exportNotebookToDocxBlob,
  shareOrDownloadFile,
} from './services/exportService';
import { checkNativeHealth } from './services/nativeBridge';
import {
  deleteNotebook,
  duplicateNotebook,
  getNotebook,
  initRepository,
  listFolders,
  listNotebooks,
  moveNotebookToFolder,
  saveFolders,
  saveNotebook,
} from './services/notebookRepository';
import {
  createBlankDotPage,
  importSlideFiles,
} from './services/slideImporter';
import type {
  LanguageCode,
  Notebook,
  NotebookFolder,
  NotebookSummary,
  PenToolConfig,
} from './types/notebook';
import { DEFAULT_EXPORT_LAYOUT_MODE } from './utils/exportStructure';
import {
  MAX_FOLDER_NAME_LENGTH,
  createFolderObject,
  getChildFolders,
  isDescendantFolder,
  isValidFolderColor,
  isValidFolderIcon,
  isValidFolderSortPreference,
  reparentChildrenOnDelete,
  type FolderMutationOptions,
} from './utils/folderStore';
import {
  generateId,
  normalizeVietnameseText,
  sanitizeFileName,
} from './utils/id';
import {
  applyAccentThemeToDocument,
  loadUserSettings,
  saveUserSettings,
  type AppUserSettings,
} from './utils/userSettings';

const LANG_STORAGE_KEY = 'kemnote_lang_v1';
const PEN_CONFIG_STORAGE_KEY = 'kemnote_pen_cfg_v2';

const DEFAULT_PEN_CONFIG: PenToolConfig = {
  activeTool: 'gel',
  color: '#2C241B',
  size: 5,
  fontFamily: 'Mali',
  fontSize: 23,
  autoMagicEnabled: true,
  autoMagicDelayMs: 950,
  autoMagicMode: 'text-only',
};

function loadInitialLang(): LanguageCode {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    return saved === 'en' ? 'en' : 'vi';
  } catch {
    return 'vi';
  }
}

function loadInitialPenConfig(): PenToolConfig {
  try {
    const raw = localStorage.getItem(PEN_CONFIG_STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_PEN_CONFIG, ...JSON.parse(raw) };
    }
  } catch {
    // Use default
  }
  return DEFAULT_PEN_CONFIG;
}

export const App: React.FC = () => {
  const [lang, setLang] = useState<LanguageCode>(loadInitialLang);
  const [penConfig, setPenConfig] = useState<PenToolConfig>(loadInitialPenConfig);
  const [userSettings, setUserSettings] =
    useState<AppUserSettings>(loadUserSettings);

  useEffect(() => {
    applyAccentThemeToDocument(userSettings.accentTheme);
  }, [userSettings.accentTheme]);

  const [notebooks, setNotebooks] = useState<NotebookSummary[]>([]);
  const [folders, setFolders] = useState<NotebookFolder[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<
    string | 'all' | 'unfiled'
  >('unfiled');
  const [activeNotebook, setActiveNotebook] = useState<Notebook | null>(null);

  const [storageMode, setStorageMode] = useState<'macos-disk' | 'indexeddb'>(
    'indexeddb'
  );
  const [storagePath, setStoragePath] = useState<string | undefined>(undefined);
  const [visionReady, setVisionReady] = useState(false);

  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  const refreshNotebookList = useCallback(async () => {
    const items = await listNotebooks();
    setNotebooks(items);
  }, []);

  useEffect(() => {
    void (async () => {
      const repoInfo = await initRepository();
      setStorageMode(repoInfo.mode);
      setStoragePath(repoInfo.storagePath);

      const health = await checkNativeHealth();
      setVisionReady(Boolean(health.ok && health.visionAvailable));

      const [, loadedFolders] = await Promise.all([
        refreshNotebookList(),
        listFolders(),
      ]);
      setFolders(loadedFolders);
    })();
  }, [refreshNotebookList]);

  const getActiveTargetFolderId = (): string | null => {
    if (selectedFolderId === 'all' || selectedFolderId === 'unfiled') {
      return null;
    }
    return folders.some((f) => f.id === selectedFolderId)
      ? selectedFolderId
      : null;
  };

  const handleChangeLang = (next: LanguageCode) => {
    setLang(next);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // Ignore
    }
  };

  const handleUpdatePenConfig = (patch: Partial<PenToolConfig>) => {
    setPenConfig((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PEN_CONFIG_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const handleCreateBlankNotebook = async () => {
    const now = Date.now();
    const title =
      lang === 'vi'
        ? `Sổ Giấy Chấm Bi #${notebooks.length + 1}`
        : `Cream Dot-Grid Pad #${notebooks.length + 1}`;
    const page1 = createBlankDotPage(0);
    const nb: Notebook = {
      id: generateId('nb'),
      title,
      starred: false,
      pageCount: 1,
      coverThumbnailDataUrl: null,
      paperTheme: userSettings.paperTheme,
      createdAt: now,
      updatedAt: now,
      sourceType: 'blank',
      folderId: getActiveTargetFolderId(),
      pages: [page1],
    };
    await saveNotebook(nb);
    await refreshNotebookList();
    setActiveNotebook(nb);
  };

  const handleCreateSampleNotebook = async () => {
    const sample = createSampleNotebook();
    sample.paperTheme = userSettings.paperTheme;
    sample.folderId = getActiveTargetFolderId();
    await saveNotebook(sample);
    await refreshNotebookList();
    setActiveNotebook(sample);
  };

  const handleImportFiles = async (files: File[]) => {
    if (!files || files.length === 0) return;

    try {
      const rawPages = await importSlideFiles(files, (curr, total, label) => {
        setImportProgress(
          t(lang, 'importingSlides', { current: curr, total, label })
        );
      });
      setImportProgress(null);

      if (rawPages.length === 0) return;

      const pages =
        userSettings.defaultPageLayout !== 'split'
          ? rawPages.map((p) => ({ ...p, layout: userSettings.defaultPageLayout }))
          : rawPages;

      const firstFile = files[0];
      const extMatch = firstFile.name.toLowerCase();
      const sourceType: Notebook['sourceType'] = extMatch.endsWith('.pdf')
        ? 'pdf'
        : extMatch.endsWith('.pptx')
          ? 'pptx'
          : 'images';

      const cleanTitle = normalizeVietnameseText(
        firstFile.name.replace(/\.(pdf|pptx|png|jpe?g|webp|gif)$/i, '')
      );
      const now = Date.now();

      const nb: Notebook = {
        id: generateId('nb'),
        title: cleanTitle || 'Sổ bài tập Slide',
        starred: false,
        pageCount: pages.length,
        coverThumbnailDataUrl: pages[0]?.slideImageDataUrl ?? null,
        paperTheme: userSettings.paperTheme,
        createdAt: now,
        updatedAt: now,
        sourceType,
        folderId: getActiveTargetFolderId(),
        pages,
      };

      await saveNotebook(nb);
      await refreshNotebookList();
      setActiveNotebook(nb);
    } catch (err) {
      setImportProgress(null);
      window.alert((err as Error)?.message || t(lang, 'pptxEmptyError'));
    }
  };

  const handleOpenNotebook = async (id: string) => {
    const full = await getNotebook(id);
    if (full) {
      setActiveNotebook(full);
    }
  };

  const handleToggleStar = async (id: string) => {
    const full = await getNotebook(id);
    if (!full) return;
    full.starred = !full.starred;
    await saveNotebook(full);
    await refreshNotebookList();
  };

  const handleRenameNotebook = async (id: string, title: string) => {
    const full = await getNotebook(id);
    if (!full) return;
    full.title = normalizeVietnameseText(title);
    await saveNotebook(full);
    await refreshNotebookList();
  };

  const handleDuplicateNotebook = async (id: string) => {
    await duplicateNotebook(id, t(lang, 'copySuffix'));
    await refreshNotebookList();
  };

  const handleQuickExportWord = async (id: string) => {
    const full = await getNotebook(id);
    if (!full) return;
    setImportProgress(t(lang, 'exportGenerating'));
    try {
      const blob = await exportNotebookToDocxBlob(
        full,
        (completed, total) => {
          setImportProgress(
            t(lang, 'exportProgress', {
              completed,
              total,
              percent: Math.round((completed / Math.max(1, total)) * 100),
            })
          );
        },
        {
          exportQuality: userSettings.exportQuality,
          paperPattern: userSettings.paperPattern,
          gridSpacing: userSettings.gridSpacing,
          gridOpacity: userSettings.gridOpacity,
          customPaperBg: userSettings.customPaperBg,
          customPaperDot: userSettings.customPaperDot,
          exportMode: DEFAULT_EXPORT_LAYOUT_MODE,
          includeTableOfContents: true,
          lang,
        }
      );
      const fileName = `${sanitizeFileName(full.title)}.docx`;
      await shareOrDownloadFile(
        blob,
        fileName,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'download'
      );
    } finally {
      setImportProgress(null);
    }
  };

  const handleDeleteNotebook = async (id: string) => {
    const target = notebooks.find((n) => n.id === id);
    if (
      target &&
      !window.confirm(
        t(lang, 'confirmDeleteNotebook', { title: target.title })
      )
    ) {
      return;
    }
    await deleteNotebook(id);
    await refreshNotebookList();
  };

  const handleSaveFromStudio = async (updated: Notebook) => {
    await saveNotebook(updated);
  };

  const handleCreateFolder = async (
    name: string,
    color: string,
    options?: FolderMutationOptions
  ) => {
    try {
      const safeParentId =
        options?.parentId && folders.some((f) => f.id === options.parentId)
          ? options.parentId
          : null;
      const created = createFolderObject(
        name,
        color,
        options
          ? {
              ...options,
              parentId: safeParentId,
            }
          : undefined
      );
      const next = await saveFolders([...folders, created]);
      setFolders(next);
    } catch {
      // Tên rỗng đã được kiểm tra ở UI
    }
  };

  const handleUpdateFolder = async (
    folderId: string,
    name: string,
    color: string,
    options?: FolderMutationOptions
  ) => {
    const cleanedName = normalizeVietnameseText(name)
      .trim()
      .slice(0, MAX_FOLDER_NAME_LENGTH);
    if (!cleanedName) return;
    const now = Date.now();
    const updatedList = folders.map((f) => {
      if (f.id !== folderId) return f;
      const nextFolder: NotebookFolder = {
        ...f,
        name: cleanedName,
        color: isValidFolderColor(color) ? color.toUpperCase() : f.color,
        updatedAt: now,
      };
      if (options) {
        if ('parentId' in options) {
          const cand = options.parentId ?? null;
          if (cand === null) {
            delete nextFolder.parentId;
          } else if (
            folders.some((item) => item.id === cand) &&
            !isDescendantFolder(folders, cand, folderId)
          ) {
            nextFolder.parentId = cand;
          }
        }
        if (options.icon && isValidFolderIcon(options.icon)) {
          nextFolder.icon = options.icon;
        }
        if (options.sortOrder && isValidFolderSortPreference(options.sortOrder)) {
          nextFolder.sortOrder = options.sortOrder;
        }
      }
      return nextFolder;
    });
    const next = await saveFolders(updatedList);
    setFolders(next);
  };

  const handleDeleteFolder = async (folderId: string) => {
    const target = folders.find((f) => f.id === folderId);
    if (!target) return;

    const childCount = getChildFolders(folders, folderId).length;
    const confirmMessage =
      childCount > 0
        ? t(lang, 'confirmDeleteFolderWithChildren', {
            name: target.name,
            count: childCount,
          })
        : t(lang, 'confirmDeleteFolder', { name: target.name });

    if (!window.confirm(confirmMessage)) {
      return;
    }

    // 1) Chuyển toàn bộ sổ bên trong về Chưa phân loại — TUYỆT ĐỐI KHÔNG xóa sổ
    const affectedNotebooks = notebooks.filter(
      (nb) => nb.folderId === folderId
    );
    for (const nb of affectedNotebooks) {
      await moveNotebookToFolder(nb.id, null);
    }

    // 2) Đưa các thư mục con lên cấp cha của thư mục bị xóa — KHÔNG mất thư mục con
    const remaining = reparentChildrenOnDelete(folders, folderId);
    const next = await saveFolders(remaining);
    setFolders(next);
    if (selectedFolderId === folderId) {
      setSelectedFolderId(target.parentId ?? 'unfiled');
    }
    await refreshNotebookList();
  };

  const handleMoveNotebookToFolder = async (
    notebookId: string,
    folderId: string | null
  ) => {
    await moveNotebookToFolder(notebookId, folderId);
    await refreshNotebookList();
  };

  return (
    <>
      {activeNotebook ? (
        <NotebookStudio
          lang={lang}
          initialNotebook={activeNotebook}
          penConfig={penConfig}
          isMacNative={storageMode === 'macos-disk'}
          userSettings={userSettings}
          onUpdatePenConfig={handleUpdatePenConfig}
          onSaveNotebook={handleSaveFromStudio}
          onBackToLounge={async () => {
            setActiveNotebook(null);
            await refreshNotebookList();
          }}
          onChangeLang={handleChangeLang}
          onOpenSettings={() => setShowSettingsModal(true)}
        />
      ) : (
        <WaitingLounge
          notebooks={notebooks}
          folders={folders}
          selectedFolderId={selectedFolderId}
          lang={lang}
          storageMode={storageMode}
          visionReady={visionReady}
          importProgress={importProgress}
          userSettings={userSettings}
          onChangeLang={handleChangeLang}
          onCreateBlankNotebook={() => void handleCreateBlankNotebook()}
          onCreateSampleNotebook={() => void handleCreateSampleNotebook()}
          onImportFiles={(files) => void handleImportFiles(files)}
          onOpenNotebook={(id) => void handleOpenNotebook(id)}
          onToggleStar={(id) => void handleToggleStar(id)}
          onRenameNotebook={(id, title) => void handleRenameNotebook(id, title)}
          onDuplicateNotebook={(id) => void handleDuplicateNotebook(id)}
          onQuickExportWord={(id) => void handleQuickExportWord(id)}
          onDeleteNotebook={(id) => void handleDeleteNotebook(id)}
          onOpenSettings={() => setShowSettingsModal(true)}
          onSelectFolder={setSelectedFolderId}
          onCreateFolder={(name, color, options) =>
            void handleCreateFolder(name, color, options)
          }
          onUpdateFolder={(id, name, color, options) =>
            void handleUpdateFolder(id, name, color, options)
          }
          onDeleteFolder={(id) => void handleDeleteFolder(id)}
          onMoveNotebookToFolder={(nbId, folderId) =>
            void handleMoveNotebookToFolder(nbId, folderId)
          }
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          lang={lang}
          visionReady={visionReady}
          storageMode={storageMode}
          storagePath={storagePath}
          userSettings={userSettings}
          penConfig={penConfig}
          activePaperTheme={activeNotebook?.paperTheme || userSettings.paperTheme}
          onSave={({ userSettings: nextSettings, penConfigPatch, lang: nextLang }) => {
            const saved = saveUserSettings(nextSettings);
            setUserSettings(saved);
            handleUpdatePenConfig(penConfigPatch);
            if (nextLang !== lang) {
              handleChangeLang(nextLang);
            }
            if (activeNotebook && activeNotebook.paperTheme !== saved.paperTheme) {
              const updated = { ...activeNotebook, paperTheme: saved.paperTheme };
              setActiveNotebook(updated);
              void saveNotebook(updated);
            }
          }}
          onClose={() => setShowSettingsModal(false)}
        />
      )}
    </>
  );
};

export default App;
