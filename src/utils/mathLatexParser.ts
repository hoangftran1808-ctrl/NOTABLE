import katex from 'katex';
import type { OcrLineBox } from '../types/notebook';
import { normalizeVietnameseText } from './id';

const VIETNAMESE_DIACRITIC_CHAR_RE =
  /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;

const HARD_MATH_SYMBOL_RE =
  /[=≠≤≥≈±∫∑∏√∞Δπαβγδθλμσφω→⇒⇔^×÷]|!=|<=|>=|~=|=>|<=>|->|\+-/;

const LATEX_COMMAND_RE =
  /\\(?:frac|int|sum|prod|sqrt|lim|sin|cos|tan|cot|ln|log|alpha|beta|gamma|delta|Delta|theta|lambda|mu|pi|sigma|phi|omega|infty|le|ge|ne|approx|pm|times|div|to|Rightarrow|Leftrightarrow)(?![a-zA-Z])/;

/**
 * Cân bằng ngoặc nhọn {} cho chuỗi LaTeX để KaTeX không bao giờ vỡ render.
 * Bỏ qua các dấu ngoặc đã escape (\{ và \}).
 */
export function balanceLatexBraces(latex: string): string {
  if (!latex) return '';

  let openCount = 0;
  let out = '';

  for (let i = 0; i < latex.length; i++) {
    const ch = latex[i];
    const isEscaped = i > 0 && latex[i - 1] === '\\' && !(i > 1 && latex[i - 2] === '\\');

    if (!isEscaped && ch === '{') {
      openCount++;
      out += ch;
    } else if (!isEscaped && ch === '}') {
      if (openCount > 0) {
        openCount--;
        out += ch;
      }
      // Bỏ qua dấu '}' dư thừa không có '{' tương ứng
    } else {
      out += ch;
    }
  }

  if (openCount > 0) {
    out += '}'.repeat(openCount);
  }

  return out;
}

function isHorizontalFractionBarText(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && /^[-—–_─═]+$/.test(t);
}

function looksLikeFractionTerm(text: string): boolean {
  const t = normalizeVietnameseText(text).trim();
  if (!t || t.length > 28) return false;
  // Không coi câu văn dài nhiều từ tiếng Việt có dấu là tử/mẫu phân số
  const words = t.split(/\s+/).filter(Boolean);
  const vietWords = words.filter((w) => VIETNAMESE_DIACRITIC_CHAR_RE.test(w));
  if (vietWords.length >= 2 || words.length > 5) return false;
  return /[0-9a-zA-Zα-ωΑ-Ωπ√+\-^()]/.test(t);
}

/**
 * Phát hiện cấu trúc phân số không gian 2 tầng (hoặc 3 tầng kèm dấu gạch ngang) từ ocrLines.
 * Trả về "(tử)/(mẫu)" nếu phát hiện, ngược lại trả về null.
 */
export function detectSpatialFraction(ocrLines: OcrLineBox[]): string | null {
  if (!ocrLines || ocrLines.length < 2 || ocrLines.length > 3) {
    return null;
  }

  const validLines = ocrLines
    .map((line) => ({
      ...line,
      text: normalizeVietnameseText(line.text || '').trim(),
    }))
    .filter((line) => line.text.length > 0);

  if (validLines.length < 2 || validLines.length > 3) {
    return null;
  }

  // Sắp xếp theo tung độ tâm từ trên xuống dưới (hệ tọa độ Top-Left 0..1)
  const sorted = [...validLines].sort((a, b) => {
    const cyA = a.bbox[1] + a.bbox[3] / 2;
    const cyB = b.bbox[1] + b.bbox[3] / 2;
    return cyA - cyB;
  });

  if (sorted.length === 3) {
    const [top, mid, bot] = sorted;
    if (!isHorizontalFractionBarText(mid.text)) {
      return null;
    }
    if (!looksLikeFractionTerm(top.text) || !looksLikeFractionTerm(bot.text)) {
      return null;
    }

    const topCx = top.bbox[0] + top.bbox[2] / 2;
    const botCx = bot.bbox[0] + bot.bbox[2] / 2;
    const maxWidth = Math.max(top.bbox[2], mid.bbox[2], bot.bbox[2], 0.12);
    const verticalGap = bot.bbox[1] - (top.bbox[1] + top.bbox[3]);
    const refHeight = Math.max(top.bbox[3], bot.bbox[3], 0.06);

    if (Math.abs(topCx - botCx) <= maxWidth * 0.65 && verticalGap <= refHeight * 4.0) {
      return `(${top.text})/(${bot.text})`;
    }
    return null;
  }

  // Trường hợp 2 dòng: tử số nằm ngay trên mẫu số
  const [top, bot] = sorted;
  if (isHorizontalFractionBarText(top.text) || isHorizontalFractionBarText(bot.text)) {
    return null;
  }
  if (!looksLikeFractionTerm(top.text) || !looksLikeFractionTerm(bot.text)) {
    return null;
  }

  const topCx = top.bbox[0] + top.bbox[2] / 2;
  const botCx = bot.bbox[0] + bot.bbox[2] / 2;
  const maxWidth = Math.max(top.bbox[2], bot.bbox[2], 0.12);

  const topCy = top.bbox[1] + top.bbox[3] / 2;
  const botCy = bot.bbox[1] + bot.bbox[3] / 2;
  if (botCy <= topCy + 0.01) {
    return null;
  }

  const verticalGap = bot.bbox[1] - (top.bbox[1] + top.bbox[3]);
  const refHeight = Math.max(top.bbox[3], bot.bbox[3], 0.06);

  // Kiểm tra tâm ngang thẳng hàng và khoảng cách dọc hợp lý
  const horizontallyAligned = Math.abs(topCx - botCx) <= maxWidth * 0.55;
  const verticallyClose = verticalGap >= -refHeight * 0.6 && verticalGap <= refHeight * 3.0;

  if (horizontallyAligned && verticallyClose) {
    return `(${top.text})/(${bot.text})`;
  }

  return null;
}

/**
 * Phân loại chuỗi OCR / văn bản viết tay là công thức Toán (true) hay ghi chú chữ thường (false).
 */
export function isLikelyMathExpression(rawText: string, ocrLines?: OcrLineBox[]): boolean {
  if (ocrLines && ocrLines.length >= 2 && detectSpatialFraction(ocrLines) !== null) {
    return true;
  }

  const text = normalizeVietnameseText(rawText || '').trim();
  if (!text) {
    return false;
  }

  if (LATEX_COMMAND_RE.test(text)) {
    return true;
  }

  // Loại trừ ngay chuỗi ngày tháng dạng DD/MM/YYYY, DD-MM-YYYY, YYYY/MM/DD, YYYY-MM-DD
  if (/^\s*(?:ngày\s+|date[:\s]+)?\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\s*$/i.test(text)) {
    return false;
  }

  const words = text.split(/\s+/).filter(Boolean);
  const vietDiacriticWords = words.filter((w) => VIETNAMESE_DIACRITIC_CHAR_RE.test(w));

  // Câu ghi chú tiếng Việt dài thuần chữ (> 3 từ có dấu và không có toán tử cứng) -> false
  if (vietDiacriticWords.length >= 3 && !HARD_MATH_SYMBOL_RE.test(text)) {
    return false;
  }

  // 1. Ký hiệu toán học đặc trưng
  if (HARD_MATH_SYMBOL_RE.test(text)) {
    // Tránh nhầm câu văn dài chỉ có một dấu gạch mũi tên ghi chú
    if (vietDiacriticWords.length >= 5 && !/[=≠≤≥≈±∫∑∏√∞^]/.test(text)) {
      return false;
    }
    return true;
  }

  // Chỉ số dưới dạng biến x_1, a_n, u_{n+1}
  if (/(?<![a-zA-Z0-9])[a-zA-Z][0-9]*_(?:\{[^{}]+\}|\([^()]+\)|[a-zA-Z0-9]+)(?![a-zA-Z0-9])/.test(text)) {
    return true;
  }

  // 2. Từ khóa hàm toán học đứng trước biến/ngoặc/cận (dùng (?![a-zA-Z]) thay vì \b vì '_' thuộc \w!)
  if (/(?<![a-zA-Z])(?:lim|sin|cos|tan|cot|log|ln|sqrt|int|sum)(?![a-zA-Z])(?:\s*[_^({a-zA-Z0-9])/.test(text)) {
    return true;
  }

  // 3. Mẫu biểu thức đại số / giải tích
  // Đạo hàm dy/dx, df/dt
  if (/\bd[a-zA-Z]\s*\/\s*d[a-zA-Z]\b/.test(text)) {
    return true;
  }
  // Phân số có ngoặc (x+1)/(x-1), 1/(x+1), (a+b)/2
  if (/\([^()]+\)\s*\/\s*(?:\([^()]+\)|[a-zA-Z0-9]+)|[a-zA-Z0-9]+\s*\/\s*\([^()]+\)/.test(text)) {
    return true;
  }
  // Phân số số học hoặc đơn thức ngắn: 3/4, a/b, 2x/3 (không phải ngày tháng 12/08/2026)
  if (/^\s*-?\d*[a-zA-Z0-9]+\s*\/\s*\d*[a-zA-Z0-9]+\s*$/.test(text) && !/\d+[/-]\d+[/-]\d+/.test(text)) {
    return true;
  }
  // Ký hiệu hàm số f(x), g(x, y), P(x)
  if (/\b[fghpFGHP]\s*\(\s*[a-zA-Z0-9,+\-\s]+\s*\)/.test(text) && vietDiacriticWords.length <= 1) {
    return true;
  }
  // Biểu thức đại số dạng 2x + 3y, a - b, x * y, 12 + 5 (loại bỏ cụm ngày tháng trước khi kiểm tra)
  const textWithoutDates = text.replace(/\b\d{1,4}[/-]\d{1,2}[/-]\d{2,4}\b/g, ' ').trim();
  if (
    vietDiacriticWords.length === 0 &&
    textWithoutDates.length > 0 &&
    /(?:\b\d+[a-zA-Z]\b|\b[a-zA-Z]\b|\b\d+(?:\.\d+)?\b)\s*[+\-*/]\s*(?:\b\d+[a-zA-Z]\b|\b[a-zA-Z]\b|\b\d+(?:\.\d+)?\b)/.test(
      textWithoutDates
    )
  ) {
    // Đảm bảo không phải từ ghép tiếng Anh thông thường như "auto-magic" hoặc "dot-grid"
    const looksLikeHyphenatedWord = /^[a-zA-Z]{2,}-[a-zA-Z]{2,}$/.test(textWithoutDates);
    if (!looksLikeHyphenatedWord) {
      return true;
    }
  }

  return false;
}

/**
 * Tìm vị trí dấu đóng ngoặc ')' khớp với dấu '(' tại openIdx.
 */
function findMatchingParen(str: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    if (str[i] === '(') depth++;
    else if (str[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Tìm vị trí dấu mở ngoặc '(' khớp với dấu ')' tại closeIdx.
 */
function findMatchingOpenParenBackward(str: string, closeIdx: number): number {
  let depth = 0;
  for (let i = closeIdx; i >= 0; i--) {
    if (str[i] === ')') depth++;
    else if (str[i] === '(') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Chuyển đổi √(...) và sqrt(...) có ngoặc lồng nhau thành \sqrt{...}.
 */
function replaceSqrtExpressions(input: string): string {
  let s = input;
  // Xử lý sqrt(...) và √(...)
  const pattern = /(?:√|(?<![\\a-zA-Z])sqrt)\s*\(/;
  let safety = 0;
  while (safety++ < 30) {
    const match = pattern.exec(s);
    if (!match) break;
    const startIdx = match.index;
    const openParenIdx = startIdx + match[0].length - 1;
    const closeParenIdx = findMatchingParen(s, openParenIdx);
    if (closeParenIdx === -1) {
      // Ngoặc chưa đóng hết -> lấy phần còn lại
      const inner = s.slice(openParenIdx + 1);
      s = `${s.slice(0, startIdx)}\\sqrt{${inner}}`;
      break;
    }
    const inner = s.slice(openParenIdx + 1, closeParenIdx);
    s = `${s.slice(0, startIdx)}\\sqrt{${inner}}${s.slice(closeParenIdx + 1)}`;
  }

  // √x, √2, √{x+1}
  s = s.replace(/√\s*\{([^{}]+)\}/g, '\\sqrt{$1}');
  s = s.replace(/√\s*([a-zA-Z0-9]+)/g, '\\sqrt{$1}');
  return s;
}

/**
 * Chuyển đổi các phân số có ngoặc (...)/(...), (...)/x, x/(...) thành \frac{...}{...}.
 */
function replaceParenthesizedFractions(input: string): string {
  let s = input;
  let safety = 0;

  while (safety++ < 25) {
    let changed = false;

    for (let i = 0; i < s.length; i++) {
      if (s[i] !== '/') continue;

      // Xác định vế trái của dấu '/'
      let leftEnd = i - 1;
      while (leftEnd >= 0 && s[leftEnd] === ' ') leftEnd--;
      if (leftEnd < 0) continue;

      let leftStart = -1;
      let numerator = '';
      let leftWasParen = false;

      if (s[leftEnd] === ')') {
        const openIdx = findMatchingOpenParenBackward(s, leftEnd);
        if (openIdx !== -1) {
          // Kiểm tra xem trước dấu '(' có phải tên hàm như \sin(x)/2 hay f(x)/2 không
          const beforeParen = s.slice(0, openIdx).match(/(\\[a-zA-Z]+|[a-zA-Z]+)\s*$/);
          if (beforeParen) {
            const fnToken = beforeParen[0];
            leftStart = openIdx - fnToken.length;
            numerator = s.slice(leftStart, leftEnd + 1).trim();
            leftWasParen = true;
          } else {
            leftStart = openIdx;
            numerator = s.slice(openIdx + 1, leftEnd).trim();
            leftWasParen = true;
          }
        }
      } else if (/[a-zA-Z0-9}]/.test(s[leftEnd])) {
        // Lấy đơn thức bên trái (hỗ trợ cả x^{2} hoặc \pi)
        const leftSlice = s.slice(0, leftEnd + 1);
        const tokenMatch = leftSlice.match(/(\\[a-zA-Z]+(?:\{[^{}]*\})?|[a-zA-Z0-9]+(?:\^[a-zA-Z0-9]+|\^\{[^{}]+\}|_[a-zA-Z0-9]+|_\{[^{}]+\})?)$/);
        if (tokenMatch && tokenMatch.index !== undefined) {
          leftStart = tokenMatch.index;
          numerator = tokenMatch[1];
        }
      }

      if (leftStart === -1 || !numerator) continue;

      // Xác định vế phải của dấu '/'
      let rightStart = i + 1;
      while (rightStart < s.length && s[rightStart] === ' ') rightStart++;
      if (rightStart >= s.length) continue;

      let rightEnd = -1;
      let denominator = '';
      let rightWasParen = false;

      if (s[rightStart] === '(') {
        const closeIdx = findMatchingParen(s, rightStart);
        if (closeIdx !== -1) {
          rightEnd = closeIdx;
          denominator = s.slice(rightStart + 1, closeIdx).trim();
          rightWasParen = true;
        }
      } else {
        const rightSlice = s.slice(rightStart);
        const fnCallMatch = rightSlice.match(/^(\\[a-zA-Z]+|[a-zA-Z]+)\(/);
        if (fnCallMatch) {
          const openParenOffset = fnCallMatch[1].length;
          const closeIdx = findMatchingParen(s, rightStart + openParenOffset);
          if (closeIdx !== -1) {
            rightEnd = closeIdx;
            denominator = s.slice(rightStart, closeIdx + 1).trim();
            rightWasParen = true;
          }
        }
        if (rightEnd === -1) {
          const tokenMatch = rightSlice.match(/^(\\[a-zA-Z]+(?:\{[^{}]*\})?|[a-zA-Z0-9]+(?:\^[a-zA-Z0-9]+|\^\{[^{}]+\}|_[a-zA-Z0-9]+|_\{[^{}]+\})?)/);
          if (tokenMatch) {
            rightEnd = rightStart + tokenMatch[1].length - 1;
            denominator = tokenMatch[1];
          }
        }
      }

      if (rightEnd === -1 || !denominator) continue;

      // Hàm này ưu tiên xử lý khi ít nhất một vế có ngoặc (phân số đơn thức xử lý ở bước sau)
      if (!leftWasParen && !rightWasParen) continue;

      s = `${s.slice(0, leftStart)}\\frac{${numerator}}{${denominator}}${s.slice(rightEnd + 1)}`;
      changed = true;
      break;
    }

    if (!changed) break;
  }

  return s;
}

/**
 * Chuyển đổi lũy thừa x^(n+1), x^2 và chỉ số dưới x_(i+1), x_1 sang cú pháp chuẩn x^{...}, x_{...}.
 */
function replaceScriptsWithBraces(input: string, operator: '^' | '_'): string {
  let s = input;
  let idx = 0;

  while (idx < s.length) {
    const pos = s.indexOf(operator, idx);
    if (pos === -1) break;

    // Bỏ qua nếu đã escape
    if (pos > 0 && s[pos - 1] === '\\') {
      idx = pos + 1;
      continue;
    }

    let after = pos + 1;
    while (after < s.length && s[after] === ' ') after++;

    if (after >= s.length) break;

    if (s[after] === '{') {
      idx = after + 1;
      continue;
    }

    if (s[after] === '(') {
      const closeIdx = findMatchingParen(s, after);
      if (closeIdx !== -1) {
        const inner = s.slice(after + 1, closeIdx).trim();
        const replacement = `${operator}{${inner}}`;
        s = s.slice(0, pos) + replacement + s.slice(closeIdx + 1);
        idx = pos + replacement.length;
        continue;
      }
    }

    const rest = s.slice(after);
    const simpleMatch = rest.match(/^(\\[a-zA-Z]+|[+-]?[a-zA-Z0-9]+)/);
    if (simpleMatch) {
      const token = simpleMatch[1];
      const replacement = `${operator}{${token}}`;
      s = s.slice(0, pos) + replacement + s.slice(after + token.length);
      idx = pos + replacement.length;
      continue;
    }

    idx = pos + 1;
  }

  return s;
}

const UNICODE_GREEK_MAP: Record<string, string> = {
  'α': '\\alpha',
  'β': '\\beta',
  'γ': '\\gamma',
  'δ': '\\delta',
  'Δ': '\\Delta',
  'θ': '\\theta',
  'λ': '\\lambda',
  'μ': '\\mu',
  'π': '\\pi',
  'σ': '\\sigma',
  'φ': '\\phi',
  'ω': '\\omega',
  '∞': '\\infty',
};

/**
 * Chuyển đổi văn bản Toán viết tay / OCR sang mã LaTeX chuẩn KaTeX.
 */
export function convertToLatex(rawInput: string, ocrLines?: OcrLineBox[]): string {
  let s = normalizeVietnameseText(rawInput || '').trim();

  // Gỡ bọc $$...$$ hoặc $...$ nếu người dùng lỡ gõ kèm
  if (s.startsWith('$$') && s.endsWith('$$') && s.length >= 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('$') && s.endsWith('$') && s.length >= 2) {
    s = s.slice(1, -1).trim();
  }

  // Bước 2: Ưu tiên phát hiện phân số không gian 2 tầng từ ocrLines nếu chưa phải LaTeX
  if (ocrLines && ocrLines.length >= 2 && !s.includes('\\frac')) {
    const spatial = detectSpatialFraction(ocrLines);
    if (spatial) {
      s = spatial;
    }
  }

  if (!s) {
    return '';
  }

  // Bước 1: Nếu đầu vào đã là LaTeX hợp lệ, chỉ chuẩn hóa nhẹ ký tự Unicode & cân bằng ngoặc
  if (/\\(?:frac|int|sqrt|sum|lim)(?![a-zA-Z])/.test(s)) {
    s = s
      .replace(/[−–]/g, '-')
      .replace(/×/g, ' \\times ')
      .replace(/÷/g, ' \\div ')
      .replace(/±/g, ' \\pm ')
      .replace(/≤/g, ' \\le ')
      .replace(/≥/g, ' \\ge ')
      .replace(/≠/g, ' \\ne ')
      .replace(/≈/g, ' \\approx ')
      .replace(/\s+/g, ' ')
      .trim();
    return balanceLatexBraces(s);
  }

  // Bước 3: Chuẩn hóa ký tự OCR dễ nhầm trong ngữ cảnh Toán
  s = s
    .replace(/[−–]/g, '-')
    .replace(/×/g, ' \\times ')
    .replace(/÷/g, ' \\div ')
    .replace(/±|\+-/g, ' \\pm ');

  // Bước 4: Chuyển đổi quan hệ & mũi tên (ưu tiên chuỗi dài trước)
  s = s
    .replace(/<=>|⇔/g, ' \\Leftrightarrow ')
    .replace(/=>|⇒/g, ' \\Rightarrow ')
    .replace(/->|→/g, ' \\to ')
    .replace(/<=|≤/g, ' \\le ')
    .replace(/>=|≥/g, ' \\ge ')
    .replace(/!=|≠/g, ' \\ne ')
    .replace(/~=|≈/g, ' \\approx ');

  // Bước 5a: Căn thức √(...) và sqrt(...)
  s = replaceSqrtExpressions(s);

  // Bước 5b: Giới hạn lim (dùng (?![a-zA-Z]) thay vì \b vì '_' thuộc \w)
  s = s.replace(/(?<![\\a-zA-Z])lim\s*_\s*\(([^)]+)\)/g, '\\lim_{$1}');
  s = s.replace(/(?<![\\a-zA-Z])lim\s*_\s*\{([^}]+)\}/g, '\\lim_{$1}');
  s = s.replace(
    /(?<![\\a-zA-Z])lim\s+([a-zA-Z]\s*\\to\s*[+-]?[a-zA-Z0-9\\∞]+)/g,
    '\\lim_{$1}'
  );
  s = s.replace(/(?<![\\a-zA-Z])lim(?![a-zA-Z])/g, '\\lim');

  // Bước 5c: Tổng ∑ / sum
  s = s.replace(
    /(?:∑|(?<![\\a-zA-Z])sum(?![a-zA-Z]))\s*_\s*(?:\(([^)]+)\)|\{([^}]+)\}|([a-zA-Z0-9=+-]+))\s*\^\s*(?:\(([^)]+)\)|\{([^}]+)\}|([a-zA-Z0-9+-]+))/g,
    (_m, l1, l2, l3, u1, u2, u3) => `\\sum_{${l1 || l2 || l3}}^{${u1 || u2 || u3}}`
  );
  s = s.replace(/∑|(?<![\\a-zA-Z])sum(?![a-zA-Z])/g, '\\sum');

  // Bước 5d: Tích phân ∫ / int
  s = s.replace(
    /(?:∫|(?<![\\a-zA-Z])int(?![a-zA-Z]))\s*_\s*(?:\(([^)]+)\)|\{([^}]+)\}|([a-zA-Z0-9+-]+))\s*\^\s*(?:\(([^)]+)\)|\{([^}]+)\}|([a-zA-Z0-9+-]+))/g,
    (_m, l1, l2, l3, u1, u2, u3) => `\\int_{${l1 || l2 || l3}}^{${u1 || u2 || u3}}`
  );
  s = s.replace(/∫|(?<![\\a-zA-Z])int(?![a-zA-Z])/g, '\\int');

  // Bước 6: Phân số thông minh
  // 6a. Đạo hàm dy/dx, d y / d x
  s = s.replace(/(?<![a-zA-Z])d\s*([a-zA-Z])\s*\/\s*d\s*([a-zA-Z])(?![a-zA-Z])/g, '\\frac{d$1}{d$2}');
  // 6b. Phân số có ngoặc (biểu_thức_1)/(biểu_thức_2) hoặc sin(x)/x
  s = replaceParenthesizedFractions(s);
  // 6c. Phân số đơn thức a/b, 1/2, x/2
  s = s.replace(/(?<![\\a-zA-Z0-9}])([a-zA-Z0-9]+)\s*\/\s*([a-zA-Z0-9]+)(?![a-zA-Z0-9{])/g, '\\frac{$1}{$2}');

  // Bước 5e: Thêm \, dx đẹp mắt cho biểu thức tích phân kết thúc bằng dx, dy, dt, du
  if (s.includes('\\int')) {
    s = s.replace(/(?<!\\,\s*)(?<!\\frac\{)\s+(?<![a-zA-Z])d([xyztuv])(?![a-zA-Z])/g, ' \\, d$1');
  }

  // Bước 7: Lũy thừa & chỉ số dưới
  s = replaceScriptsWithBraces(s, '^');
  s = replaceScriptsWithBraces(s, '_');

  // Bước 8: Chữ cái Hy Lạp & hằng số ∞
  s = s.replace(/[αβγδΔθλμπσφω∞]/g, (ch, offset, full) => {
    const cmd = UNICODE_GREEK_MAP[ch] || ch;
    const nextCh = full[offset + 1];
    return nextCh && /[a-zA-Z]/.test(nextCh) ? `${cmd} ` : cmd;
  });
  s = s.replace(
    /(?<![\\a-zA-Z])(alpha|beta|gamma|delta|Delta|theta|lambda|mu|pi|sigma|phi|omega|infty)(?![a-zA-Z])/g,
    '\\$1'
  );

  // Bước 9: Chuẩn hóa tên hàm chuẩn LaTeX
  s = s.replace(/(?<![\\a-zA-Z])(arcsin|arccos|arctan|sin|cos|tan|cot|ln|log)(?![a-zA-Z])/g, '\\$1');

  // Dọn khoảng trắng dư thừa
  s = s.replace(/\s+/g, ' ').trim();

  // Bước 10: Cân bằng ngoặc {}
  return balanceLatexBraces(s);
}

/**
 * Render mã LaTeX sang chuỗi HTML an toàn tuyệt đối qua KaTeX (chống XSS).
 */
export function renderLatexToHtml(
  latex: string,
  displayMode = true
): { html: string; isError: boolean } {
  const cleaned = balanceLatexBraces((latex || '').trim());
  if (!cleaned) {
    return { html: '', isError: false };
  }

  try {
    const html = katex.renderToString(cleaned, {
      throwOnError: false,
      displayMode,
      strict: 'ignore',
      trust: false,
    });
    const isError = html.includes('katex-error');
    return { html, isError };
  } catch {
    const escaped = cleaned
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return {
      html: `<span class="katex-fallback">${escaped}</span>`,
      isError: true,
    };
  }
}

/**
 * Chuyển mã LaTeX sang chuỗi Toán học Unicode đẹp mắt để vẽ trực tiếp lên HTML5 Canvas 2D
 * trong pageCompositor (tránh hoàn toàn lỗi bảo mật SVG foreignObject tainted canvas trên Safari/WKWebView).
 */
export function latexToReadableUnicode(latex: string): string {
  if (!latex) return '';

  const SUPERSCRIPTS: Record<string, string> = {
    '0': '⁰',
    '1': '¹',
    '2': '²',
    '3': '³',
    '4': '⁴',
    '5': '⁵',
    '6': '⁶',
    '7': '⁷',
    '8': '⁸',
    '9': '⁹',
    '+': '⁺',
    '-': '⁻',
    '=': '⁼',
    '(': '⁽',
    ')': '⁾',
    'n': 'ⁿ',
    'i': 'ⁱ',
    'x': 'ˣ',
  };

  const SUBSCRIPTS: Record<string, string> = {
    '0': '₀',
    '1': '₁',
    '2': '₂',
    '3': '₃',
    '4': '₄',
    '5': '₅',
    '6': '₆',
    '7': '₇',
    '8': '₈',
    '9': '₉',
    '+': '₊',
    '-': '₋',
    '=': '₌',
    '(': '₍',
    ')': '₎',
    'i': 'ᵢ',
    'n': 'ₙ',
    'x': 'ₓ',
    'a': 'ₐ',
    'e': 'ₑ',
    'o': 'ₒ',
  };

  let out = latex
    .replace(/\\,/g, ' ')
    .replace(/\\;/g, ' ')
    .replace(/\\quad/g, '  ')
    .replace(/\\left/g, '')
    .replace(/\\right/g, '')
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, (_m, a, b) => {
      const num = a.trim().length > 1 && /[+\-\s]/.test(a) ? `(${a.trim()})` : a.trim();
      const den = b.trim().length > 1 && /[+\-\s]/.test(b) ? `(${b.trim()})` : b.trim();
      return `${num}⁄${den}`;
    })
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
    .replace(/\\int_\{([^{}]+)\}\^\{([^{}]+)\}/g, '∫[$1→$2]')
    .replace(/\\sum_\{([^{}]+)\}\^\{([^{}]+)\}/g, '∑[$1..$2]')
    .replace(/\\lim_\{([^{}]+)\}/g, 'lim[$1]')
    .replace(/\\int(?![a-zA-Z])/g, '∫')
    .replace(/\\sum(?![a-zA-Z])/g, '∑')
    .replace(/\\prod(?![a-zA-Z])/g, '∏')
    .replace(/\\lim(?![a-zA-Z])/g, 'lim')
    .replace(/\\Leftrightarrow(?![a-zA-Z])/g, '⇔')
    .replace(/\\Rightarrow(?![a-zA-Z])/g, '⇒')
    .replace(/\\to(?![a-zA-Z])/g, '→')
    .replace(/\\(?:le|leq)(?![a-zA-Z])/g, '≤')
    .replace(/\\(?:ge|geq)(?![a-zA-Z])/g, '≥')
    .replace(/\\(?:ne|neq)(?![a-zA-Z])/g, '≠')
    .replace(/\\approx(?![a-zA-Z])/g, '≈')
    .replace(/\\pm(?![a-zA-Z])/g, '±')
    .replace(/\\times(?![a-zA-Z])/g, '×')
    .replace(/\\div(?![a-zA-Z])/g, '÷')
    .replace(/\\infty(?![a-zA-Z])/g, '∞')
    .replace(/\\alpha(?![a-zA-Z])/g, 'α')
    .replace(/\\beta(?![a-zA-Z])/g, 'β')
    .replace(/\\gamma(?![a-zA-Z])/g, 'γ')
    .replace(/\\delta(?![a-zA-Z])/g, 'δ')
    .replace(/\\Delta(?![a-zA-Z])/g, 'Δ')
    .replace(/\\theta(?![a-zA-Z])/g, 'θ')
    .replace(/\\lambda(?![a-zA-Z])/g, 'λ')
    .replace(/\\mu(?![a-zA-Z])/g, 'μ')
    .replace(/\\pi(?![a-zA-Z])/g, 'π')
    .replace(/\\sigma(?![a-zA-Z])/g, 'σ')
    .replace(/\\phi(?![a-zA-Z])/g, 'φ')
    .replace(/\\omega(?![a-zA-Z])/g, 'ω')
    .replace(/\\(arcsin|arccos|arctan|sin|cos|tan|cot|ln|log)(?![a-zA-Z])/g, '$1');

  // Chuyển ^{...} sang ký tự mũ Unicode nếu toàn bộ ký tự hỗ trợ
  out = out.replace(/\^\{([^{}]+)\}/g, (_m, exp: string) => {
    const chars = [...exp.trim()];
    if (chars.every((c) => SUPERSCRIPTS[c])) {
      return chars.map((c) => SUPERSCRIPTS[c]).join('');
    }
    return `^(${exp.trim()})`;
  });

  // Chuyển _{...} sang chỉ số dưới Unicode nếu hỗ trợ
  out = out.replace(/_\{([^{}]+)\}/g, (_m, sub: string) => {
    const chars = [...sub.trim()];
    if (chars.every((c) => SUBSCRIPTS[c])) {
      return chars.map((c) => SUBSCRIPTS[c]).join('');
    }
    return `_(${sub.trim()})`;
  });

  return out.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}
