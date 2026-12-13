import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Edit3,
  FileDown,
  FileText,
  Folder,
  FolderInput,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import type {
  LanguageCode,
  NotebookFolder,
  NotebookSummary,
} from '../../types/notebook';
import { getFolderPathLabel } from '../../utils/folderStore';
import { normalizeVietnameseText } from '../../utils/id';
import {
  resolvePaperPalette,
  type AppUserSettings,
} from '../../utils/userSettings';

interface NotebookCardProps {
  notebook: NotebookSummary;
  lang: LanguageCode;
  userSettings?: AppUserSettings;
  folders?: NotebookFolder[];
  currentFolder?: NotebookFolder | null;
  onOpen: (id: string) => void;
  onToggleStar: (id: string) => void;
  onRename: (id: string, newTitle: string) => void;
  onDuplicate: (id: string) => void;
  onQuickExportWord: (id: string) => void;
  onDelete: (id: string) => void;
  onMoveToFolder?: (notebookId: string, folderId: string | null) => void;
  onDragStartNotebook?: (notebookId: string) => void;
  onDragEndNotebook?: () => void;
}

export const NotebookCard: React.FC<NotebookCardProps> = ({
  notebook,
  lang,
  userSettings,
  folders = [],
  currentFolder = null,
  onOpen,
  onToggleStar,
  onRename,
  onDuplicate,
  onQuickExportWord,
  onDelete,
  onMoveToFolder,
  onDragStartNotebook,
  onDragEndNotebook,
}) => {
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(notebook.title);
  const [isDragging, setIsDragging] = useState(false);
  const [showMoveMenu, setShowMoveMenu] = useState(false);
  const moveMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showMoveMenu) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (
        moveMenuRef.current &&
        !moveMenuRef.current.contains(ev.target as Node)
      ) {
        setShowMoveMenu(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setShowMoveMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showMoveMenu]);

  const paperPalette = resolvePaperPalette(
    notebook.paperTheme || 'warm-cream',
    userSettings
  );

  const commitRename = () => {
    const cleaned = normalizeVietnameseText(draftTitle).trim();
    if (cleaned && cleaned !== notebook.title) {
      onRename(notebook.id, cleaned);
    } else {
      setDraftTitle(notebook.title);
    }
    setIsEditingTitle(false);
  };

  const formattedDate = new Date(notebook.updatedAt).toLocaleString(
    lang === 'vi' ? 'vi-VN' : 'en-US',
    {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }
  );

  const sourceLabel =
    notebook.sourceType === 'pdf'
      ? 'PDF SLIDE'
      : notebook.sourceType === 'pptx'
        ? 'PPTX'
        : notebook.sourceType === 'images'
          ? 'IMAGES'
          : notebook.sourceType === 'sample'
            ? 'SAMPLE'
            : 'DOT-GRID';

  return (
    <div
      className={`notebook-card${isDragging ? ' notebook-card-dragging' : ''}`}
      draggable={!isEditingTitle}
      data-notebook-id={notebook.id}
      onDragStart={(e) => {
        if (isEditingTitle) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.setData('application/x-kemnote-notebook-id', notebook.id);
        e.dataTransfer.setData('text/plain', notebook.id);
        e.dataTransfer.effectAllowed = 'move';
        setIsDragging(true);
        onDragStartNotebook?.(notebook.id);
      }}
      onDragEnd={() => {
        setIsDragging(false);
        onDragEndNotebook?.();
      }}
    >
      <div
        className={`notebook-thumb dot-grid-paper paper-theme-${notebook.paperTheme || 'warm-cream'}`}
        style={{
          backgroundColor: paperPalette.bg,
          backgroundImage: `radial-gradient(${paperPalette.dot} 1.35px, transparent 1.35px)`,
        }}
        onClick={() => onOpen(notebook.id)}
      >
        {notebook.coverThumbnailDataUrl ? (
          <img
            src={notebook.coverThumbnailDataUrl}
            alt={notebook.title}
            loading="lazy"
          />
        ) : (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 6,
              color: paperPalette.isDark ? '#E2E8F0' : '#57493A',
            }}
          >
            <BookOpen size={34} strokeWidth={2.2} />
            <span className="font-pixel" style={{ fontSize: 20 }}>
              CREAM DOT-GRID
            </span>
          </div>
        )}

        <div
          style={{
            position: 'absolute',
            top: 8,
            left: 8,
            display: 'flex',
            gap: 6,
          }}
        >
          <span
            className="font-pixel"
            style={{
              padding: '2px 8px',
              fontSize: 17,
              background: '#2C241B',
              color: '#FAF3E0',
              borderRadius: 5,
            }}
          >
            {sourceLabel}
          </span>
          <span
            className="font-pixel"
            style={{
              padding: '2px 8px',
              fontSize: 17,
              background: '#FFFDF8',
              color: '#2C241B',
              border: '1.5px solid #2C241B',
              borderRadius: 5,
            }}
          >
            {t(lang, 'pagesCount', { count: notebook.pageCount })}
          </span>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleStar(notebook.id);
          }}
          title={t(lang, 'filterStarred')}
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            width: 32,
            height: 32,
            borderRadius: 8,
            border: '2px solid #2C241B',
            background: notebook.starred ? '#FACC15' : '#FFFDF8',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            boxShadow: '2px 2px 0px #2C241B',
          }}
        >
          <Star
            size={16}
            fill={notebook.starred ? '#2C241B' : 'none'}
            color="#2C241B"
          />
        </button>
      </div>

      <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
        {isEditingTitle ? (
          <input
            className="pixel-input"
            value={draftTitle}
            autoFocus
            onChange={(e) => setDraftTitle(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
              if (e.key === 'Escape') {
                setDraftTitle(notebook.title);
                setIsEditingTitle(false);
              }
            }}
            style={{ padding: '5px 8px', fontSize: 14 }}
          />
        ) : (
          <div
            onClick={() => onOpen(notebook.id)}
            style={{
              fontWeight: 700,
              fontSize: 15.5,
              lineHeight: 1.35,
              cursor: 'pointer',
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              minHeight: 42,
            }}
            title={notebook.title}
          >
            {notebook.title}
          </div>
        )}

        <div
          style={{
            fontSize: 12,
            color: 'var(--ink-muted)',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <FileText size={13} />
            <span>{formattedDate}</span>
          </div>

          {currentFolder && (
            <span
              className="folder-badge-pill"
              style={{
                borderColor: currentFolder.color,
                color: currentFolder.color,
                backgroundColor: `${currentFolder.color}18`,
              }}
              title={currentFolder.name}
            >
              <Folder size={11} style={{ flexShrink: 0 }} />
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {currentFolder.name}
              </span>
            </span>
          )}
        </div>

        <div
          style={{
            marginTop: 'auto',
            paddingTop: 8,
            borderTop: '1.5px dashed #E2D6C3',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
          }}
        >
          <button
            type="button"
            className="pixel-btn pixel-btn-sm pixel-btn-coral"
            onClick={() => onOpen(notebook.id)}
          >
            <Sparkles size={13} />
            {t(lang, 'cardOpen')}
          </button>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              position: 'relative',
            }}
          >
            {onMoveToFolder && (
              <div ref={moveMenuRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  className={`pixel-btn pixel-btn-sm${showMoveMenu ? ' pixel-btn-active' : ''}`}
                  aria-label={t(lang, 'cardMoveToFolder')}
                  title={t(lang, 'cardMoveToFolder')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowMoveMenu((prev) => !prev);
                  }}
                  style={{ padding: '5px 7px' }}
                >
                  <FolderInput size={13} />
                </button>

                {showMoveMenu && (
                  <div
                    className="folder-move-popover"
                    role="menu"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="folder-move-popover-title">
                      {t(lang, 'folderMoveMenuTitle')}
                    </div>

                    <button
                      type="button"
                      role="menuitem"
                      className={`folder-move-item${!currentFolder ? ' active' : ''}`}
                      onClick={() => {
                        onMoveToFolder(notebook.id, null);
                        setShowMoveMenu(false);
                      }}
                    >
                      <span className="folder-move-item-label">
                        <span
                          className="folder-color-dot"
                          style={{ background: '#9A8C7A' }}
                        />
                        <span>{t(lang, 'folderUnfiled')}</span>
                      </span>
                      {!currentFolder && <Check size={13} />}
                    </button>

                    {folders.map((folder) => {
                      const isCurrent = currentFolder?.id === folder.id;
                      const pathLabel = getFolderPathLabel(folders, folder.id);
                      return (
                        <button
                          key={folder.id}
                          type="button"
                          role="menuitem"
                          className={`folder-move-item${isCurrent ? ' active' : ''}`}
                          title={pathLabel}
                          onClick={() => {
                            onMoveToFolder(notebook.id, folder.id);
                            setShowMoveMenu(false);
                          }}
                        >
                          <span className="folder-move-item-label">
                            <span
                              className="folder-color-dot"
                              style={{ background: folder.color }}
                            />
                            <span
                              style={{
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {pathLabel}
                            </span>
                          </span>
                          {isCurrent && <Check size={13} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              className="pixel-btn pixel-btn-sm"
              title={t(lang, 'cardRename')}
              onClick={() => {
                setDraftTitle(notebook.title);
                setIsEditingTitle(true);
              }}
              style={{ padding: '5px 7px' }}
            >
              <Edit3 size={13} />
            </button>

            <button
              type="button"
              className="pixel-btn pixel-btn-sm"
              title={t(lang, 'cardDuplicate')}
              onClick={() => onDuplicate(notebook.id)}
              style={{ padding: '5px 7px' }}
            >
              <Copy size={13} />
            </button>

            <button
              type="button"
              className="pixel-btn pixel-btn-sm"
              title={t(lang, 'cardExportWord')}
              onClick={() => onQuickExportWord(notebook.id)}
              style={{ padding: '5px 7px' }}
            >
              <FileDown size={13} />
            </button>

            <button
              type="button"
              className="pixel-btn pixel-btn-sm"
              title={t(lang, 'cardDelete')}
              onClick={() => onDelete(notebook.id)}
              style={{ padding: '5px 7px', color: 'var(--danger-red)' }}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
