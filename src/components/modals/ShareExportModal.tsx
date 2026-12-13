import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileImage,
  FileText,
  FolderOpen,
  LayoutTemplate,
  Loader2,
  Share2,
  X,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import {
  exportCurrentPageToPngBlob,
  exportNotebookToDocxBlob,
  exportNotebookToPdfBlob,
  shareOrDownloadFile,
  type ExportOptions,
} from '../../services/exportService';
import type { LanguageCode, Notebook, SlidePage } from '../../types/notebook';
import {
  countSolvedExercises,
  DEFAULT_EXPORT_LAYOUT_MODE,
  type ExportLayoutMode,
} from '../../utils/exportStructure';
import { sanitizeFileName } from '../../utils/id';
import type { AppUserSettings } from '../../utils/userSettings';

interface ShareExportModalProps {
  lang: LanguageCode;
  notebook: Notebook;
  currentPage: SlidePage;
  isMacNative: boolean;
  userSettings?: AppUserSettings;
  onClose: () => void;
}

export const ShareExportModal: React.FC<ShareExportModalProps> = ({
  lang,
  notebook,
  currentPage,
  isMacNative,
  userSettings,
  onClose,
}) => {
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [exportProgress, setExportProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [exportMode, setExportMode] = useState<ExportLayoutMode>(
    DEFAULT_EXPORT_LAYOUT_MODE
  );
  const [includeToc, setIncludeToc] = useState<boolean>(true);
  const [onlyWithSolution, setOnlyWithSolution] = useState<boolean>(false);

  const { solved: solvedCount, total: totalExercises } = useMemo(
    () => countSolvedExercises(notebook),
    [notebook]
  );

  const baseName = sanitizeFileName(notebook.title || 'KemNote-Pixel');

  const exportOptions: ExportOptions = {
    ...(userSettings
      ? {
          exportQuality: userSettings.exportQuality,
          paperPattern: userSettings.paperPattern,
          gridSpacing: userSettings.gridSpacing,
          gridOpacity: userSettings.gridOpacity,
          customPaperBg: userSettings.customPaperBg,
          customPaperDot: userSettings.customPaperDot,
        }
      : {}),
    exportMode,
    includeTableOfContents: includeToc,
    onlyWithSolution,
    lang,
  };

  const runExportAction = async (
    format: 'docx' | 'pdf' | 'png',
    action: 'download' | 'macos-share' | 'reveal-finder'
  ) => {
    try {
      setStatusMessage(null);
      setBusyLabel(t(lang, 'exportGenerating'));

      let blob: Blob;
      let fileName: string;
      let mimeType: string;

      const estimatedTotalPages =
        exportMode === 'problem-solution' && onlyWithSolution
          ? Math.max(1, solvedCount)
          : Math.max(1, notebook.pages.length);

      if (format === 'docx') {
        setExportProgress({ completed: 0, total: estimatedTotalPages });
        blob = await exportNotebookToDocxBlob(
          notebook,
          (completed, total) => {
            setExportProgress({ completed, total });
          },
          exportOptions
        );
        fileName = `${baseName}.docx`;
        mimeType =
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      } else if (format === 'pdf') {
        setExportProgress({ completed: 0, total: estimatedTotalPages });
        blob = await exportNotebookToPdfBlob(
          notebook,
          (completed, total) => {
            setExportProgress({ completed, total });
          },
          exportOptions
        );
        fileName = `${baseName}.pdf`;
        mimeType = 'application/pdf';
      } else {
        setExportProgress(null);
        blob = await exportCurrentPageToPngBlob(
          currentPage,
          notebook.paperTheme || 'warm-cream',
          exportOptions
        );
        fileName = `${baseName}-Trang-${currentPage.index + 1}.png`;
        mimeType = 'image/png';
      }

      await shareOrDownloadFile(blob, fileName, mimeType, action);
      setStatusMessage(t(lang, 'exportSuccessMsg', { name: fileName }));
    } catch (err) {
      setStatusMessage(`Error: ${(err as Error)?.message || 'Export failed'}`);
    } finally {
      setExportProgress(null);
      setBusyLabel(null);
    }
  };

  const handleCopyPngClipboard = async () => {
    try {
      setBusyLabel(t(lang, 'exportGenerating'));
      const blob = await exportCurrentPageToPngBlob(
        currentPage,
        notebook.paperTheme || 'warm-cream',
        exportOptions
      );
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof ClipboardItem !== 'undefined'
      ) {
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': blob }),
        ]);
        setStatusMessage(t(lang, 'copiedClipboardMsg'));
      } else {
        await shareOrDownloadFile(
          blob,
          `${baseName}-Trang-${currentPage.index + 1}.png`,
          'image/png',
          'download'
        );
        setStatusMessage(
          t(lang, 'exportSuccessMsg', {
            name: `${baseName}-Trang-${currentPage.index + 1}.png`,
          })
        );
      }
    } catch (err) {
      setStatusMessage(`Error: ${(err as Error)?.message || 'Copy failed'}`);
    } finally {
      setBusyLabel(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-panel"
        style={{ maxWidth: 680 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h3 className="font-pixel" style={{ margin: 0, fontSize: 25 }}>
              {t(lang, 'exportModalTitle')}
            </h3>
            <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', fontWeight: 600 }}>
              {t(lang, 'exportModalSubtitle')}
            </div>
          </div>
          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          {busyLabel && (() => {
            const percent =
              exportProgress && exportProgress.total > 0
                ? Math.min(
                    100,
                    Math.round((exportProgress.completed / exportProgress.total) * 100)
                  )
                : null;
            const progressText =
              percent !== null && exportProgress
                ? t(lang, 'exportProgress', {
                    completed: exportProgress.completed,
                    total: exportProgress.total,
                    percent,
                  })
                : busyLabel;

            return (
              <div
                className="pixel-card"
                style={{
                  padding: '11px 14px',
                  background: '#FEF3C7',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  fontWeight: 700,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Loader2 size={18} />
                  <span>{progressText}</span>
                </div>
                {percent !== null && (
                  <div
                    role="progressbar"
                    aria-valuenow={percent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    style={{
                      width: '100%',
                      height: 12,
                      background: '#FFFDF8',
                      border: '2px solid #2C241B',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${percent}%`,
                        height: '100%',
                        background: '#EA580C',
                        transition: 'width 120ms ease-out',
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })()}

          {statusMessage && !busyLabel && (
            <div
              className="pixel-card"
              style={{
                padding: '11px 14px',
                background: 'var(--accent-sage-soft)',
                color: 'var(--accent-sage)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                fontWeight: 700,
              }}
            >
              <CheckCircle2 size={18} />
              <span>{statusMessage}</span>
            </div>
          )}

          {/* Document Export Layout Selector (Word & PDF) */}
          <div
            className="pixel-card"
            style={{
              padding: '14px 16px',
              background: '#FAF5EA',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 12,
                fontWeight: 800,
                letterSpacing: '0.03em',
                color: 'var(--ink-primary)',
                marginBottom: 10,
              }}
            >
              <LayoutTemplate size={15} />
              <span>{t(lang, 'exportLayoutSectionTitle')}</span>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 10,
              }}
            >
              <button
                type="button"
                data-testid="export-mode-problem-solution"
                aria-pressed={exportMode === 'problem-solution'}
                onClick={() => setExportMode('problem-solution')}
                style={{
                  textAlign: 'left',
                  padding: '10px 12px',
                  border: `2px solid ${
                    exportMode === 'problem-solution'
                      ? 'var(--accent-coral)'
                      : 'var(--ink-primary)'
                  }`,
                  background:
                    exportMode === 'problem-solution' ? '#FFF9EE' : '#FFFDF8',
                  boxShadow:
                    exportMode === 'problem-solution'
                      ? '2px 2px 0 var(--accent-coral)'
                      : '2px 2px 0 rgba(44,36,27,0.18)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  color: 'var(--ink-primary)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontWeight: 800,
                    fontSize: 13.5,
                  }}
                >
                  <BookOpen size={14} />
                  <span>📑 {t(lang, 'exportModeProblemSolutionTitle')}</span>
                </div>
                <div
                  style={{
                    fontSize: 11.5,
                    lineHeight: 1.4,
                    color: 'var(--ink-muted)',
                    fontWeight: 600,
                  }}
                >
                  {t(lang, 'exportModeProblemSolutionDesc')}
                </div>
              </button>

              <button
                type="button"
                data-testid="export-mode-combined-page"
                aria-pressed={exportMode === 'combined-page'}
                onClick={() => setExportMode('combined-page')}
                style={{
                  textAlign: 'left',
                  padding: '10px 12px',
                  border: `2px solid ${
                    exportMode === 'combined-page'
                      ? 'var(--accent-coral)'
                      : 'var(--ink-primary)'
                  }`,
                  background:
                    exportMode === 'combined-page' ? '#FFF9EE' : '#FFFDF8',
                  boxShadow:
                    exportMode === 'combined-page'
                      ? '2px 2px 0 var(--accent-coral)'
                      : '2px 2px 0 rgba(44,36,27,0.18)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  color: 'var(--ink-primary)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontWeight: 800,
                    fontSize: 13.5,
                  }}
                >
                  <LayoutTemplate size={14} />
                  <span>🖼 {t(lang, 'exportModeCombinedTitle')}</span>
                </div>
                <div
                  style={{
                    fontSize: 11.5,
                    lineHeight: 1.4,
                    color: 'var(--ink-muted)',
                    fontWeight: 600,
                  }}
                >
                  {t(lang, 'exportModeCombinedDesc')}
                </div>
              </button>
            </div>

            {exportMode === 'problem-solution' && (
              <div
                style={{
                  marginTop: 12,
                  paddingTop: 10,
                  borderTop: '1px dashed rgba(44, 36, 27, 0.22)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    color: 'var(--ink-primary)',
                  }}
                >
                  <input
                    type="checkbox"
                    data-testid="export-opt-toc"
                    checked={includeToc}
                    onChange={(e) => setIncludeToc(e.target.checked)}
                    style={{ accentColor: 'var(--accent-coral)', width: 15, height: 15 }}
                  />
                  <span>{t(lang, 'exportOptIncludeToc')}</span>
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    color: 'var(--ink-primary)',
                  }}
                >
                  <input
                    type="checkbox"
                    data-testid="export-opt-only-solved"
                    checked={onlyWithSolution}
                    onChange={(e) => setOnlyWithSolution(e.target.checked)}
                    style={{ accentColor: 'var(--accent-coral)', width: 15, height: 15 }}
                  />
                  <span>{t(lang, 'exportOptOnlyWithSolution')}</span>
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 800,
                      padding: '1px 7px',
                      background: '#DCFCE7',
                      color: '#15803D',
                      border: '1.5px solid #15803D',
                    }}
                  >
                    {t(lang, 'exportSolvedCountBadge', {
                      solved: solvedCount,
                      total: totalExercises,
                    })}
                  </span>
                </label>
              </div>
            )}
          </div>

          {/* Option 1: Microsoft Word (.docx) - Highlighted Primary Feature */}
          <div
            className="pixel-card"
            style={{
              padding: '16px',
              background: '#FFF9EE',
              borderColor: 'var(--accent-coral)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
              <div
                className="template-icon-frame"
                style={{ background: '#FFEDD5', color: 'var(--accent-coral)' }}
              >
                <FileText size={24} />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 16 }}>
                  {t(lang, 'exportWordTitle')}
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: 'var(--ink-muted)',
                    marginTop: 3,
                    marginBottom: 12,
                  }}
                >
                  {t(lang, 'exportWordDesc')}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="pixel-btn pixel-btn-coral"
                    disabled={Boolean(busyLabel)}
                    onClick={() => runExportAction('docx', 'download')}
                  >
                    <Download size={15} />
                    {t(lang, 'actionDownloadSave')} (.docx)
                  </button>

                  <button
                    type="button"
                    className="pixel-btn"
                    disabled={Boolean(busyLabel)}
                    onClick={() => runExportAction('docx', 'macos-share')}
                  >
                    <Share2 size={15} />
                    {t(lang, 'actionMacShare')}
                  </button>

                  {isMacNative && (
                    <button
                      type="button"
                      className="pixel-btn"
                      disabled={Boolean(busyLabel)}
                      onClick={() => runExportAction('docx', 'reveal-finder')}
                    >
                      <FolderOpen size={15} />
                      {t(lang, 'actionRevealFinder')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Option 2: PDF (.pdf) */}
          <div className="pixel-card" style={{ padding: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
              <div
                className="template-icon-frame"
                style={{ background: '#E0E7FF', color: 'var(--accent-indigo)' }}
              >
                <FileText size={24} />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 15.5 }}>
                  {t(lang, 'exportPdfTitle')}
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: 'var(--ink-muted)',
                    marginTop: 3,
                    marginBottom: 12,
                  }}
                >
                  {t(lang, 'exportPdfDesc')}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="pixel-btn pixel-btn-indigo"
                    disabled={Boolean(busyLabel)}
                    onClick={() => runExportAction('pdf', 'download')}
                  >
                    <Download size={15} />
                    {t(lang, 'actionDownloadSave')} (.pdf)
                  </button>

                  <button
                    type="button"
                    className="pixel-btn"
                    disabled={Boolean(busyLabel)}
                    onClick={() => runExportAction('pdf', 'macos-share')}
                  >
                    <Share2 size={15} />
                    {t(lang, 'actionMacShare')}
                  </button>

                  {isMacNative && (
                    <button
                      type="button"
                      className="pixel-btn"
                      disabled={Boolean(busyLabel)}
                      onClick={() => runExportAction('pdf', 'reveal-finder')}
                    >
                      <FolderOpen size={15} />
                      {t(lang, 'actionRevealFinder')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Option 3: Current Page PNG + Clipboard */}
          <div className="pixel-card" style={{ padding: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
              <div
                className="template-icon-frame"
                style={{ background: '#DCFCE7', color: 'var(--accent-sage)' }}
              >
                <FileImage size={24} />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 15.5 }}>
                  {t(lang, 'exportPngTitle')}
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: 'var(--ink-muted)',
                    marginTop: 3,
                    marginBottom: 12,
                  }}
                >
                  {t(lang, 'exportPngDesc')}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="pixel-btn pixel-btn-sage"
                    disabled={Boolean(busyLabel)}
                    onClick={() => runExportAction('png', 'download')}
                  >
                    <Download size={15} />
                    {t(lang, 'actionDownloadSave')} (.png)
                  </button>

                  <button
                    type="button"
                    className="pixel-btn"
                    disabled={Boolean(busyLabel)}
                    onClick={handleCopyPngClipboard}
                  >
                    <ClipboardCopy size={15} />
                    {t(lang, 'actionCopyImage')}
                  </button>

                  <button
                    type="button"
                    className="pixel-btn"
                    disabled={Boolean(busyLabel)}
                    onClick={() => runExportAction('png', 'macos-share')}
                  >
                    <Share2 size={15} />
                    {t(lang, 'actionMacShare')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="pixel-btn" onClick={onClose}>
            {t(lang, 'cancelBtn')}
          </button>
        </div>
      </div>
    </div>
  );
};
