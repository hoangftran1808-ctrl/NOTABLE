import { describe, expect, it } from 'vitest';
import type { OcrLineBox } from '../src/types/notebook';
import {
  balanceLatexBraces,
  convertToLatex,
  detectSpatialFraction,
  isLikelyMathExpression,
  latexToReadableUnicode,
  renderLatexToHtml,
} from '../src/utils/mathLatexParser';

describe('mathLatexParser — Phân loại Tiếng Việt vs Toán, LaTeX Parser & KaTeX an toàn', () => {
  describe('1. Happy Path (Luồng chuẩn)', () => {
    it('isLikelyMathExpression phân biệt chính xác câu ghi chú Tiếng Việt có dấu dài vs biểu thức Toán', () => {
      // Câu ghi chú Tiếng Việt thuần chữ (kể cả dạng tổ hợp NFD) -> false
      expect(
        isLikelyMathExpression(
          'Ghi chú: Định lý này rất quan trọng trong kỳ thi cuối kỳ'
        )
      ).toBe(false);
      expect(
        isLikelyMathExpression(
          'Phương pháp đổi biến số giúp tính nguyên hàm nhanh hơn'.normalize(
            'NFD'
          )
        )
      ).toBe(false);
      expect(isLikelyMathExpression('Cần ôn kỹ chương Đại số tuyến tính')).toBe(
        false
      );

      // Các biểu thức Toán điển hình -> true
      expect(isLikelyMathExpression('2x + 3y = 10')).toBe(true);
      expect(isLikelyMathExpression('int_0^1 (3x^2 + 1) dx')).toBe(true);
      expect(isLikelyMathExpression('lim_(x->0) sin(x)/x')).toBe(true);
      expect(isLikelyMathExpression('dy/dx')).toBe(true);
      expect(isLikelyMathExpression('(x + 1)/(x - 1)')).toBe(true);
      expect(isLikelyMathExpression('λ^2 - 7λ + 10 = 0')).toBe(true);
      expect(isLikelyMathExpression('a_n + u_{n+1}')).toBe(true);
      expect(isLikelyMathExpression('3/4')).toBe(true);
    });

    it('detectSpatialFraction nhận diện chính xác phân số không gian 2 dòng và 3 dòng (có gạch ngang ở giữa)', () => {
      const twoLineFraction: OcrLineBox[] = [
        { text: 'x + 1', confidence: 0.95, bbox: [0.3, 0.15, 0.36, 0.16] },
        { text: 'x - 1', confidence: 0.93, bbox: [0.32, 0.42, 0.35, 0.16] },
      ];
      expect(detectSpatialFraction(twoLineFraction)).toBe('(x + 1)/(x - 1)');
      expect(isLikelyMathExpression('x + 1 x - 1', twoLineFraction)).toBe(true);
      expect(convertToLatex('x + 1 x - 1', twoLineFraction)).toBe(
        '\\frac{x + 1}{x - 1}'
      );

      // Phân số 3 dòng có dấu gạch phân số '—' ở giữa (kể cả khi thứ tự mảng OCR chưa sort)
      const threeLineFraction: OcrLineBox[] = [
        { text: '2n + 1', confidence: 0.91, bbox: [0.28, 0.58, 0.4, 0.15] },
        { text: '———', confidence: 0.89, bbox: [0.25, 0.41, 0.46, 0.05] },
        { text: 'n^2', confidence: 0.94, bbox: [0.35, 0.16, 0.24, 0.16] },
      ];
      expect(detectSpatialFraction(threeLineFraction)).toBe('(n^2)/(2n + 1)');
      expect(convertToLatex('', threeLineFraction)).toBe(
        '\\frac{n^{2}}{2n + 1}'
      );
    });

    it('convertToLatex chuyển đổi chuẩn tích phân có cận (int_0^1 x^2 dx & ∫_(a)^(b)) theo đặc tả Mục 4.2', () => {
      expect(convertToLatex('∫_(a)^(b) cos(x) dx')).toBe(
        '\\int_{a}^{b} \\cos(x) \\, dx'
      );
      expect(convertToLatex('int_0^1 x^2 dx')).toBe('\\int_{0}^{1} x^{2} \\, dx');
    });

    it('convertToLatex chuyển đổi chuẩn tổng Sigma có cận (sum_(i=1)^n i^2 & ∑_{i=1}^{n}) theo đặc tả Mục 4.2', () => {
      expect(convertToLatex('∑_(i=1)^n i^2')).toBe('\\sum_{i=1}^{n} i^{2}');
      expect(convertToLatex('sum_(i=1)^n i^2')).toBe('\\sum_{i=1}^{n} i^{2}');
    });

    it('convertToLatex chuyển đổi chuẩn giới hạn và phân số chứa lời gọi hàm (lim_(x->0) sin(x)/x = 1)', () => {
      expect(convertToLatex('lim_(x->0) (1 - cos(x))/x^2')).toBe(
        '\\lim_{x \\to 0} \\frac{1 - \\cos(x)}{x^{2}}'
      );
      expect(convertToLatex('lim_(x->0) sin(x)/x = 1')).toBe(
        '\\lim_{x \\to 0} \\frac{\\sin(x)}{x} = 1'
      );
    });

    it('convertToLatex chuyển đổi chuẩn căn thức, đạo hàm, phân số đa thức/đơn thức, số mũ và chữ Hy Lạp', () => {
      // Căn thức lồng ngoặc & ký hiệu √
      expect(convertToLatex('sqrt(x^2 + y^2)')).toBe('\\sqrt{x^{2} + y^{2}}');
      expect(convertToLatex('√2 + √(a + 1)')).toBe(
        '\\sqrt{2} + \\sqrt{a + 1}'
      );

      // Đạo hàm và phân số đa thức / đơn thức
      expect(convertToLatex('dy/dx = (2x + 1)/(x^2 + x)')).toBe(
        '\\frac{dy}{dx} = \\frac{2x + 1}{x^{2} + x}'
      );
      expect(convertToLatex('1/2 + a/b')).toBe('\\frac{1}{2} + \\frac{a}{b}');

      // Lũy thừa, chỉ số dưới, chữ Hy Lạp & quan hệ tương đương
      expect(
        convertToLatex('lambda^2 - 7*lambda + 10 = 0 <=> x_(i+1) >= alpha + π + ∞')
      ).toContain('\\lambda^{2}');
      const greekAndRel = convertToLatex(
        'alpha + beta <= pi <=> theta != infty => Delta >= 0'
      );
      expect(greekAndRel).toContain('\\alpha');
      expect(greekAndRel).toContain('\\beta');
      expect(greekAndRel).toContain('\\pi');
      expect(greekAndRel).toContain('\\Leftrightarrow');
      expect(greekAndRel).toContain('\\Rightarrow');
      expect(greekAndRel).toContain('\\le');
      expect(greekAndRel).toContain('\\ge');
      expect(greekAndRel).toContain('\\ne');
      expect(greekAndRel).toContain('\\infty');
      expect(greekAndRel).toContain('\\Delta');
    });

    it('renderLatexToHtml kết xuất HTML KaTeX chuẩn xác và latexToReadableUnicode tạo chuỗi toán Unicode đẹp', () => {
      const rendered = renderLatexToHtml('\\int_{0}^{1} x^{2} \\, dx = \\frac{1}{3}');
      expect(rendered.isError).toBe(false);
      expect(rendered.html).toContain('katex');

      const unicodeStr = latexToReadableUnicode(
        '\\int_{0}^{1} x^{2} \\, dx = \\frac{1}{3}'
      );
      expect(unicodeStr).toContain('∫[0→1]');
      expect(unicodeStr).toContain('x²');
      expect(unicodeStr).toContain('1⁄3');
    });
  });

  describe('2. Edge Cases (Trường hợp biên)', () => {
    it('isLikelyMathExpression không nhận nhầm từ nối tiếng Anh (dot-grid, auto-magic) hoặc câu văn Tiếng Việt dài chỉ có 1 mũi tên ghi chú', () => {
      expect(isLikelyMathExpression('dot-grid')).toBe(false);
      expect(isLikelyMathExpression('auto-magic')).toBe(false);
      expect(
        isLikelyMathExpression(
          'Ôn tập chương hai tuần sau -> nhớ mang theo máy tính bỏ túi'
        )
      ).toBe(false);
    });

    it('isLikelyMathExpression không nhận nhầm chuỗi ngày tháng (12/08/2026) là biểu thức phân số Toán học', () => {
      expect(isLikelyMathExpression('12/08/2026')).toBe(false);
    });

    it('convertToLatex tự động gỡ cặp dấu $...$ hoặc $$...$$ và giữ nguyên LaTeX đã hợp lệ', () => {
      expect(convertToLatex('$$\\frac{a}{b} + \\sqrt{x}$$')).toBe(
        '\\frac{a}{b} + \\sqrt{x}'
      );
      expect(convertToLatex('$x^2 + 1$')).toBe('x^{2} + 1');
    });

    it('balanceLatexBraces tự động đóng ngoặc { bị thiếu, loại bỏ } thừa nhưng tôn trọng \\{ và \\} đã escape', () => {
      expect(balanceLatexBraces('\\frac{x+1}{x-1')).toBe('\\frac{x+1}{x-1}');
      expect(balanceLatexBraces('x^{2}} + y^{3}}}')).toBe('x^{2} + y^{3}');
      expect(balanceLatexBraces('\\{ a, b, c \\} + \\sqrt{2')).toBe(
        '\\{ a, b, c \\} + \\sqrt{2}'
      );
    });

    it('detectSpatialFraction trả về null khi 2 dòng lệch xa theo phương ngang hoặc là 2 dòng văn bản Tiếng Việt', () => {
      const misalignedLines: OcrLineBox[] = [
        { text: 'x + 1', confidence: 0.9, bbox: [0.05, 0.1, 0.2, 0.12] },
        { text: 'x - 1', confidence: 0.9, bbox: [0.75, 0.35, 0.2, 0.12] },
      ];
      expect(detectSpatialFraction(misalignedLines)).toBeNull();

      const vietnameseTwoLines: OcrLineBox[] = [
        { text: 'Định lý cơ bản', confidence: 0.9, bbox: [0.2, 0.15, 0.5, 0.12] },
        { text: 'Giải tích một', confidence: 0.9, bbox: [0.2, 0.35, 0.5, 0.12] },
      ];
      expect(detectSpatialFraction(vietnameseTwoLines)).toBeNull();
    });
  });

  describe('3. Failure & Security Cases (Đầu vào lỗi / Cú pháp vỡ / Chống XSS)', () => {
    it('xử lý chuỗi rỗng, chỉ khoảng trắng, hoặc mảng ocrLines không hợp lệ mà không ném lỗi', () => {
      expect(isLikelyMathExpression('')).toBe(false);
      expect(isLikelyMathExpression('    ')).toBe(false);
      expect(detectSpatialFraction([])).toBeNull();
      expect(
        detectSpatialFraction([
          { text: 'x', confidence: 0.9, bbox: [0.1, 0.1, 0.2, 0.2] },
        ])
      ).toBeNull();
      expect(convertToLatex('')).toBe('');
      expect(balanceLatexBraces('')).toBe('');
      expect(renderLatexToHtml('   ')).toEqual({ html: '', isError: false });
    });

    it('convertToLatex & renderLatexToHtml không bao giờ crash khi người dùng gõ thiếu dấu đóng ngoặc tròn/nhọn', () => {
      const brokenSqrt = convertToLatex('sqrt(x^2 + 3x');
      expect(brokenSqrt).toBe('\\sqrt{x^{2} + 3x}');

      const brokenLatex = renderLatexToHtml('\\frac{1}{\\sqrt{x + }');
      expect(typeof brokenLatex.html).toBe('string');
      expect(brokenLatex.html.length).toBeGreaterThan(0);
    });

    it('renderLatexToHtml chống tấn công XSS tuyệt đối khi chèn mã độc <script> hoặc <img onerror>', () => {
      const xssPayload =
        '<script>window.__xssExecuted = true;</script><img src=x onerror="alert(1)">';
      const result = renderLatexToHtml(xssPayload);

      expect(result.html.toLowerCase()).not.toContain('<script>');
      expect(result.html.toLowerCase()).not.toContain('onerror="alert(1)"');
      expect(result.html.toLowerCase()).not.toContain('<img src=x');
    });
  });
});
