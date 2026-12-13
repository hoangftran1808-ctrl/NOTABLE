import React, { useMemo, useRef, useState } from 'react';
import {
  Edit3,
  GripHorizontal,
  Minus,
  Plus,
  Sigma,
  Trash2,
  Type,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import type {
  LanguageCode,
  NoteTextBlock,
  SnipImageBlock,
} from '../../types/notebook';
import { normalizeVietnameseText } from '../../utils/id';
import {
  convertToLatex,
  latexToReadableUnicode,
  renderLatexToHtml,
} from '../../utils/mathLatexParser';

interface NoteTextBlockItemProps {
  lang: LanguageCode;
  block: NoteTextBlock;
  renderScale: number;
  dragScale?: number;
  allowNegativeCoords?: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
  onUpdate: (id: string, patch: Partial<NoteTextBlock>) => void;
  onOpenLatexModal: (block: NoteTextBlock) => void;
  onDelete: (id: string) => void;
}

export const NoteTextBlockItem: React.FC<NoteTextBlockItemProps> = ({
  lang,
  block,
  renderScale,
  dragScale,
  allowNegativeCoords = false,
  selected,
  onSelect,
  onUpdate,
  onOpenLatexModal,
  onDelete,
}) => {
  const effectiveDragScale = dragScale ?? renderScale;
  const [isEditingInline, setIsEditingInline] = useState(false);
  const [draftContent, setDraftContent] = useState(block.content);

  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const resizeStartRef = useRef<{
    pointerX: number;
    origWidth: number;
  } | null>(null);

  const latexPreview = useMemo(() => {
    if (block.kind !== 'latex') return null;
    return renderLatexToHtml(block.content, true);
  }, [block.kind, block.content]);

  const handleStartDrag = (e: React.PointerEvent) => {
    if (isEditingInline) return;
    e.stopPropagation();
    onSelect(block.id);

    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      origX: block.x,
      origY: block.y,
    };

    const handleMove = (ev: PointerEvent) => {
      if (!dragStartRef.current) return;
      const dx = (ev.clientX - dragStartRef.current.pointerX) / Math.max(0.05, effectiveDragScale);
      const dy = (ev.clientY - dragStartRef.current.pointerY) / Math.max(0.05, effectiveDragScale);
      const nextX = Math.round(dragStartRef.current.origX + dx);
      const nextY = Math.round(dragStartRef.current.origY + dy);
      onUpdate(block.id, {
        x: allowNegativeCoords ? nextX : Math.max(4, nextX),
        y: allowNegativeCoords ? nextY : Math.max(4, nextY),
      });
    };

    const handleUp = () => {
      dragStartRef.current = null;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const handleStartResize = (e: React.PointerEvent) => {
    e.stopPropagation();
    resizeStartRef.current = {
      pointerX: e.clientX,
      origWidth: block.width,
    };

    const handleMove = (ev: PointerEvent) => {
      if (!resizeStartRef.current) return;
      const dw = (ev.clientX - resizeStartRef.current.pointerX) / Math.max(0.05, effectiveDragScale);
      onUpdate(block.id, {
        width: Math.max(140, Math.round(resizeStartRef.current.origWidth + dw)),
      });
    };

    const handleUp = () => {
      resizeStartRef.current = null;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const commitInlineEdit = () => {
    const cleaned = normalizeVietnameseText(draftContent).trim();
    if (cleaned) {
      onUpdate(block.id, {
        content: block.kind === 'latex' ? convertToLatex(cleaned) : cleaned,
      });
    } else {
      setDraftContent(block.content);
    }
    setIsEditingInline(false);
  };

  const toggleKind = () => {
    if (block.kind === 'text') {
      onUpdate(block.id, {
        kind: 'latex',
        content: convertToLatex(block.content),
      });
    } else {
      onUpdate(block.id, {
        kind: 'text',
        content:
          block.rawRecognizedText || latexToReadableUnicode(block.content),
      });
    }
  };

  return (
    <div
      className={`note-block-wrapper ${selected ? 'selected' : ''}`}
      style={{
        left: block.x * renderScale,
        top: block.y * renderScale,
        width: block.width * renderScale,
        cursor: isEditingInline ? 'text' : 'grab',
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelect(block.id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (block.kind === 'latex') {
          onOpenLatexModal(block);
        } else {
          setDraftContent(block.content);
          setIsEditingInline(true);
        }
      }}
      title={t(lang, 'doubleClickToEdit')}
    >
      {selected && !isEditingInline && (
        <div
          className="note-block-toolbar"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onPointerDown={handleStartDrag}
            style={{ cursor: 'grab' }}
            title="Move"
          >
            <GripHorizontal size={13} />
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdate(block.id, {
                fontSize: Math.max(14, (block.fontSize || 22) - 2),
              })
            }
            title="A-"
          >
            <Minus size={12} />
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdate(block.id, {
                fontSize: Math.min(54, (block.fontSize || 22) + 2),
              })
            }
            title="A+"
          >
            <Plus size={12} />
          </button>

          <button type="button" onClick={toggleKind}>
            {block.kind === 'text' ? (
              <>
                <Sigma size={12} /> {t(lang, 'switchToLatex')}
              </>
            ) : (
              <>
                <Type size={12} /> {t(lang, 'switchToText')}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (block.kind === 'latex') {
                onOpenLatexModal(block);
              } else {
                setDraftContent(block.content);
                setIsEditingInline(true);
              }
            }}
          >
            <Edit3 size={12} />
          </button>

          <button
            type="button"
            onClick={() => onDelete(block.id)}
            style={{ color: '#FCA5A5' }}
            title={t(lang, 'deleteBlock')}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}

      {isEditingInline ? (
        <textarea
          autoFocus
          value={draftContent}
          onChange={(e) => setDraftContent(e.target.value)}
          onBlur={commitInlineEdit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              commitInlineEdit();
            }
            if (e.key === 'Escape') {
              setDraftContent(block.content);
              setIsEditingInline(false);
            }
          }}
          style={{
            width: '100%',
            minHeight: 54,
            padding: '6px 8px',
            border: '2px solid var(--accent-coral)',
            borderRadius: 8,
            background: '#FFFDF8',
            fontFamily: `"${block.fontFamily}", "Quicksand", sans-serif`,
            fontSize: Math.max(13, block.fontSize * renderScale),
            color: block.color,
            outline: 'none',
          }}
        />
      ) : block.kind === 'latex' ? (
        <div
          className="note-block-latex-card"
          onPointerDown={handleStartDrag}
          style={{
            color: block.color || '#1E1B4B',
            fontSize: Math.max(13, (block.fontSize || 24) * renderScale * 0.85),
          }}
        >
          {latexPreview && (
            <div dangerouslySetInnerHTML={{ __html: latexPreview.html }} />
          )}
        </div>
      ) : (
        <div
          onPointerDown={handleStartDrag}
          style={{
            padding: '4px 8px',
            fontFamily: `"${block.fontFamily}", "Quicksand", sans-serif`,
            fontSize: Math.max(12, (block.fontSize || 22) * renderScale),
            fontWeight: 600,
            lineHeight: 1.38,
            color: block.color || '#2C241B',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {block.content}
        </div>
      )}

      {selected && !isEditingInline && (
        <div
          onPointerDown={handleStartResize}
          style={{
            position: 'absolute',
            top: '50%',
            right: -6,
            transform: 'translateY(-50%)',
            width: 12,
            height: 24,
            borderRadius: 4,
            background: 'var(--accent-indigo)',
            border: '1.5px solid #FFFDF8',
            cursor: 'ew-resize',
          }}
        />
      )}
    </div>
  );
};

interface SnipImageBlockItemProps {
  lang: LanguageCode;
  snip: SnipImageBlock;
  renderScale: number;
  dragScale?: number;
  allowNegativeCoords?: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
  onUpdate: (id: string, patch: Partial<SnipImageBlock>) => void;
  onDelete: (id: string) => void;
}

export const SnipImageBlockItem: React.FC<SnipImageBlockItemProps> = ({
  lang,
  snip,
  renderScale,
  dragScale,
  allowNegativeCoords = false,
  selected,
  onSelect,
  onUpdate,
  onDelete,
}) => {
  const effectiveDragScale = dragScale ?? renderScale;

  const handleStartDrag = (e: React.PointerEvent) => {
    e.stopPropagation();
    onSelect(snip.id);
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = snip.x;
    const origY = snip.y;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / Math.max(0.05, effectiveDragScale);
      const dy = (ev.clientY - startY) / Math.max(0.05, effectiveDragScale);
      const nextX = Math.round(origX + dx);
      const nextY = Math.round(origY + dy);
      onUpdate(snip.id, {
        x: allowNegativeCoords ? nextX : Math.max(4, nextX),
        y: allowNegativeCoords ? nextY : Math.max(4, nextY),
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleStartCornerResize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onSelect(snip.id);
    const startX = e.clientX;
    const startY = e.clientY;
    const origW = Math.max(48, snip.width);
    const origH = Math.max(48, snip.height);
    const aspect = origH / origW;
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'nwse-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: PointerEvent) => {
      const scale = Math.max(0.05, effectiveDragScale);
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
      const effectiveDw =
        Math.abs(dx) >= Math.abs(dy) ? dx : dy / Math.max(0.15, aspect);
      const minEdge = 96;
      const minW = aspect < 1 ? minEdge : Math.max(48, Math.round(minEdge / aspect));
      const nextW = Math.min(2400, Math.max(minW, Math.round(origW + effectiveDw)));
      const nextH = Math.max(48, Math.round(nextW * aspect));
      onUpdate(snip.id, {
        width: nextW,
        height: nextH,
      });
    };

    const onUp = () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      className={`note-block-wrapper ${selected ? 'selected' : ''}`}
      style={{
        left: snip.x * renderScale,
        top: snip.y * renderScale,
        width: snip.width * renderScale,
        height: snip.height * renderScale,
        cursor: 'grab',
      }}
      onPointerDown={handleStartDrag}
    >
      {selected && (
        <div
          className="note-block-toolbar"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span style={{ fontSize: 11, padding: '0 4px' }}>
            ✂ {snip.caption || t(lang, 'snipDefaultCaption')}
          </span>
          <button
            type="button"
            onClick={() => onDelete(snip.id)}
            style={{ color: '#FCA5A5' }}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}

      <div
        style={{
          width: '100%',
          height: '100%',
          background: '#FFFFFF',
          border: '2px dashed #2C241B',
          borderRadius: 8,
          padding: 4,
          boxShadow: '3px 3px 0px rgba(44, 36, 27, 0.25)',
          overflow: 'hidden',
        }}
      >
        <img
          src={snip.imageDataUrl}
          alt={snip.caption || 'Snipped slide'}
          draggable={false}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            display: 'block',
          }}
        />
      </div>

      {selected && (
        <div
          className="snip-resize-handle"
          data-testid="snip-resize-handle"
          role="slider"
          aria-label={t(lang, 'resizeImageHandleHint')}
          aria-valuenow={Math.round(snip.width)}
          title={t(lang, 'resizeImageHandleHint')}
          onPointerDown={handleStartCornerResize}
        >
          ↘
        </div>
      )}
    </div>
  );
};
