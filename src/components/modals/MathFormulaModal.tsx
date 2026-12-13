import React, { useMemo, useState } from 'react';
import { Check, Sigma, Wand2, X } from 'lucide-react';
import { t } from '../../i18n/translations';
import type { LanguageCode } from '../../types/notebook';
import { convertToLatex, renderLatexToHtml } from '../../utils/mathLatexParser';

interface MathFormulaModalProps {
  lang: LanguageCode;
  initialLatex?: string;
  isEditing?: boolean;
  onConfirm: (latex: string) => void;
  onClose: () => void;
}

const QUICK_MATH_SNIPPETS: Array<{ label: string; snippet: string }> = [
  { label: 'a⁄b', snippet: '\\frac{a}{b}' },
  { label: '√x', snippet: '\\sqrt{x}' },
  { label: 'x²', snippet: 'x^{2}' },
  { label: 'xₙ', snippet: 'x_{n}' },
  { label: '∫₀¹', snippet: '\\int_{0}^{1} f(x) \\, dx' },
  { label: '∑', snippet: '\\sum_{i=1}^{n} a_{i}' },
  { label: 'lim', snippet: '\\lim_{x \\to 0} ' },
  { label: 'dy/dx', snippet: '\\frac{dy}{dx}' },
  { label: '±', snippet: ' \\pm ' },
  { label: '≤', snippet: ' \\le ' },
  { label: '≥', snippet: ' \\ge ' },
  { label: '≠', snippet: ' \\ne ' },
  { label: '⇒', snippet: ' \\Rightarrow ' },
  { label: '⇔', snippet: ' \\Leftrightarrow ' },
  { label: 'π', snippet: '\\pi' },
  { label: 'λ', snippet: '\\lambda' },
  { label: 'Δ', snippet: '\\Delta' },
  { label: '∞', snippet: '\\infty' },
];

export const MathFormulaModal: React.FC<MathFormulaModalProps> = ({
  lang,
  initialLatex = '',
  isEditing = false,
  onConfirm,
  onClose,
}) => {
  const [input, setInput] = useState(
    initialLatex || '\\int_{0}^{1} (x^{2} + 2x) \\, dx = \\frac{4}{3}'
  );

  const normalizedLatex = useMemo(() => {
    const trimmed = input.trim();
    if (!trimmed) return '';
    return convertToLatex(trimmed);
  }, [input]);

  const preview = useMemo(
    () => renderLatexToHtml(normalizedLatex, true),
    [normalizedLatex]
  );

  const handleInsertSnippet = (snippet: string) => {
    setInput((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${snippet}`);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalLatex = convertToLatex(input.trim());
    if (!finalLatex) return;
    onConfirm(finalLatex);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sigma size={22} color="var(--accent-sage)" />
            <h3 className="font-pixel" style={{ margin: 0, fontSize: 24 }}>
              {t(lang, 'mathModalTitle')}
            </h3>
          </div>
          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 8 }}>
                {t(lang, 'mathInputLabel')}
              </div>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 6,
                  marginBottom: 10,
                }}
              >
                {QUICK_MATH_SNIPPETS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="pixel-btn pixel-btn-sm"
                    onClick={() => handleInsertSnippet(item.snippet)}
                    style={{ padding: '3px 8px', fontSize: 13 }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <textarea
                className="pixel-input"
                rows={3}
                value={input}
                autoFocus
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ví dụ: int_0^1 (3x^2 + 1) dx = 2  hoặc  (x+1)/(x-1) <= 0"
                style={{
                  width: '100%',
                  fontFamily: "'Courier New', monospace",
                  fontSize: 15,
                  resize: 'vertical',
                }}
              />

              <div style={{ marginTop: 8, display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="pixel-btn pixel-btn-sm"
                  onClick={() => setInput(convertToLatex(input))}
                >
                  <Wand2 size={14} />
                  {t(lang, 'mathQuickConvertBtn')}
                </button>
              </div>
            </div>

            <div>
              <div
                className="font-pixel"
                style={{
                  fontSize: 19,
                  color: 'var(--accent-sage)',
                  marginBottom: 6,
                }}
              >
                {t(lang, 'mathPreviewLabel')}
              </div>
              <div
                className="dot-grid-paper paper-theme-warm-cream"
                style={{
                  minHeight: 96,
                  border: '2px solid var(--ink-border)',
                  borderRadius: 10,
                  padding: '16px 18px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflowX: 'auto',
                }}
              >
                {preview.html ? (
                  <div
                    style={{ fontSize: 20, color: '#1E1B4B' }}
                    dangerouslySetInnerHTML={{ __html: preview.html }}
                  />
                ) : (
                  <span style={{ color: 'var(--ink-muted)', fontSize: 14 }}>
                    ...
                  </span>
                )}
              </div>
              {normalizedLatex && (
                <div
                  style={{
                    marginTop: 6,
                    fontSize: 12,
                    fontFamily: 'monospace',
                    color: 'var(--ink-muted)',
                  }}
                >
                  LaTeX: <code>{normalizedLatex}</code>
                </div>
              )}
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="pixel-btn" onClick={onClose}>
              {t(lang, 'cancelBtn')}
            </button>
            <button
              type="submit"
              className="pixel-btn pixel-btn-sage"
              disabled={!normalizedLatex}
            >
              <Check size={16} />
              {isEditing
                ? t(lang, 'mathUpdateConfirm')
                : t(lang, 'mathInsertConfirm')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
