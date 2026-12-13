import React, { useId } from 'react';
import type { FolderIconType } from '../../types/notebook';

export interface AppleFolderIconProps {
  color?: string;
  icon?: FolderIconType;
  size?: number;
  isOpen?: boolean;
  className?: string;
}

const DEFAULT_APPLE_BLUE = '#38BDF8';

function normalizeHex(hex: string | undefined): string {
  if (typeof hex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(hex)) {
    return hex.toUpperCase();
  }
  return DEFAULT_APPLE_BLUE;
}

/**
 * Điều chỉnh độ sáng của mã màu hex (#RRGGBB) theo tỷ lệ phần trăm (-1 .. +1).
 * Dương (+) làm sáng hướng về trắng; Âm (-) làm tối hướng về đen.
 */
function adjustHexBrightness(hex: string, amount: number): string {
  const clean = normalizeHex(hex).slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);

  const adjustChannel = (c: number): number => {
    if (amount >= 0) {
      return Math.min(255, Math.round(c + (255 - c) * amount));
    }
    return Math.max(0, Math.round(c * (1 + amount)));
  };

  const toHex = (c: number) => c.toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(adjustChannel(r))}${toHex(adjustChannel(g))}${toHex(adjustChannel(b))}`;
}

function renderEmbossedGlyph(icon: FolderIconType): React.ReactNode {
  if (icon === 'default') {
    return null;
  }

  const shadowStroke = 'rgba(0, 0, 0, 0.16)';
  const mainStroke = 'rgba(255, 255, 255, 0.48)';
  const mainFill = 'rgba(255, 255, 255, 0.36)';

  switch (icon) {
    case 'book':
      return (
        <g transform="translate(0, 2)">
          {/* Bóng chìm nhẹ phía trên giống macOS Finder */}
          <path
            d="M23 24.5 C26.5 23.2 29.8 23.8 32 25.5 C34.2 23.8 37.5 23.2 41 24.5 L41 36.2 C37.5 34.9 34.2 35.5 32 37.2 C29.8 35.5 26.5 34.9 23 36.2 Z M32 25.5 L32 37.2"
            fill="none"
            stroke={shadowStroke}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            transform="translate(0, -0.8)"
          />
          <path
            d="M23 24.5 C26.5 23.2 29.8 23.8 32 25.5 C34.2 23.8 37.5 23.2 41 24.5 L41 36.2 C37.5 34.9 34.2 35.5 32 37.2 C29.8 35.5 26.5 34.9 23 36.2 Z M32 25.5 L32 37.2"
            fill="none"
            stroke={mainStroke}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    case 'math':
      return (
        <g transform="translate(0, 2)">
          <path
            d="M39 24 H25.5 L33.5 31 L25.5 38 H39"
            fill="none"
            stroke={shadowStroke}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            transform="translate(0, -0.8)"
          />
          <path
            d="M39 24 H25.5 L33.5 31 L25.5 38 H39"
            fill="none"
            stroke={mainStroke}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    case 'star':
      return (
        <g transform="translate(0, 2)">
          <path
            d="M32 22.8 L34.6 28.1 L40.4 28.9 L36.2 33 L37.2 38.8 L32 36 L26.8 38.8 L27.8 33 L23.6 28.9 L29.4 28.1 Z"
            fill="rgba(0, 0, 0, 0.14)"
            transform="translate(0, -0.8)"
          />
          <path
            d="M32 22.8 L34.6 28.1 L40.4 28.9 L36.2 33 L37.2 38.8 L32 36 L26.8 38.8 L27.8 33 L23.6 28.9 L29.4 28.1 Z"
            fill={mainFill}
            stroke={mainStroke}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </g>
      );
    case 'code':
      return (
        <g transform="translate(0, 2)">
          <path
            d="M27 26.5 L22.5 31 L27 35.5 M37 26.5 L41.5 31 L37 35.5 M33.5 24.8 L30.5 37.2"
            fill="none"
            stroke={shadowStroke}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            transform="translate(0, -0.8)"
          />
          <path
            d="M27 26.5 L22.5 31 L27 35.5 M37 26.5 L41.5 31 L37 35.5 M33.5 24.8 L30.5 37.2"
            fill="none"
            stroke={mainStroke}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    case 'lab':
      return (
        <g transform="translate(0, 2)">
          <path
            d="M29 23.5 H35 M30.2 23.5 V28.8 L25.2 36.8 C24.6 37.8 25.3 39 26.4 39 H37.6 C38.7 39 39.4 37.8 38.8 36.8 L33.8 28.8 V23.5"
            fill="none"
            stroke={shadowStroke}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            transform="translate(0, -0.8)"
          />
          <path
            d="M29 23.5 H35 M30.2 23.5 V28.8 L25.2 36.8 C24.6 37.8 25.3 39 26.4 39 H37.6 C38.7 39 39.4 37.8 38.8 36.8 L33.8 28.8 V23.5"
            fill="none"
            stroke={mainStroke}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M27.4 34.4 H36.6 L38.2 37.2 C38.4 37.6 38.1 38.1 37.6 38.1 H26.4 C25.9 38.1 25.6 37.6 25.8 37.2 Z"
            fill={mainFill}
          />
        </g>
      );
    default:
      return null;
  }
}

export const AppleFolderIcon: React.FC<AppleFolderIconProps> = ({
  color,
  icon = 'default',
  size = 56,
  isOpen = false,
  className,
}) => {
  const uniqueId = useId().replace(/:/g, '');
  const resolvedColor = normalizeHex(color);

  const backTop = adjustHexBrightness(resolvedColor, -0.16);
  const backBottom = adjustHexBrightness(resolvedColor, -0.24);
  const frontTop = adjustHexBrightness(resolvedColor, 0.18);
  const frontMid = resolvedColor;
  const frontBottom = adjustHexBrightness(resolvedColor, -0.1);
  const borderStroke = adjustHexBrightness(resolvedColor, -0.28);

  const backGradId = `af-back-${uniqueId}`;
  const frontGradId = `af-front-${uniqueId}`;
  const shadowFilterId = `af-shadow-${uniqueId}`;

  const height = Math.round((size * 54) / 64);

  return (
    <svg
      width={size}
      height={height}
      viewBox="0 0 64 54"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      data-folder-icon={icon}
      data-folder-color={resolvedColor}
      className={className}
      style={{ display: 'block', flexShrink: 0 }}
    >
      <defs>
        <linearGradient id={backGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={backTop} />
          <stop offset="100%" stopColor={backBottom} />
        </linearGradient>
        <linearGradient id={frontGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={frontTop} />
          <stop offset="48%" stopColor={frontMid} />
          <stop offset="100%" stopColor={frontBottom} />
        </linearGradient>
        <filter id={shadowFilterId} x="-12%" y="-10%" width="124%" height="130%">
          <feDropShadow
            dx="0"
            dy="2.2"
            stdDeviation="2.1"
            floodColor="#0F172A"
            floodOpacity="0.18"
          />
        </filter>
      </defs>

      <g filter={`url(#${shadowFilterId})`}>
        {/* Tai sau của thư mục macOS */}
        <path
          d="M5 10.5 C5 7.46 7.46 5 10.5 5 H22.8 C24.35 5 25.82 5.68 26.82 6.86 L28.9 9.3 C29.52 10.03 30.43 10.45 31.38 10.45 H53.5 C56.54 10.45 59 12.91 59 15.95 V42.5 C59 45.54 56.54 48 53.5 48 H10.5 C7.46 48 5 45.54 5 42.5 V10.5 Z"
          fill={`url(#${backGradId})`}
        />

        {/* Mép giấy trắng nhô lên tinh tế khi thư mục đang mở hoặc được kéo thả */}
        {isOpen && (
          <rect
            x="9.5"
            y="12.5"
            width="45"
            height="10"
            rx="3"
            fill="#FFFDF8"
            stroke="rgba(15, 23, 42, 0.1)"
            strokeWidth="0.8"
          />
        )}

        {/* Nắp trước 3D của thư mục */}
        <g transform={isOpen ? 'translate(0, 2)' : undefined}>
          <path
            d="M4.5 19.2 C4.5 16.44 6.74 14.2 9.5 14.2 H54.5 C57.26 14.2 59.5 16.44 59.5 19.2 L58.9 43.2 C58.83 45.92 56.62 48.1 53.9 48.1 H10.1 C7.38 48.1 5.17 45.92 5.1 43.2 L4.5 19.2 Z"
            fill={`url(#${frontGradId})`}
            stroke={borderStroke}
            strokeOpacity="0.28"
            strokeWidth="0.9"
          />

          {/* Viền highlight kính/nhôm Apple ở mép trên nắp trước */}
          <line
            x1="8.5"
            y1="15.3"
            x2="55.5"
            y2="15.3"
            stroke="rgba(255, 255, 255, 0.52)"
            strokeWidth="1.2"
            strokeLinecap="round"
          />

          {/* Rãnh nhẹ phía dưới tạo chiều sâu Apple Sonoma */}
          <line
            x1="8.5"
            y1="45.2"
            x2="55.5"
            y2="45.2"
            stroke="rgba(0, 0, 0, 0.1)"
            strokeWidth="1"
            strokeLinecap="round"
          />

          {/* Biểu tượng in chìm giữa nắp thư mục */}
          {renderEmbossedGlyph(icon)}
        </g>
      </g>
    </svg>
  );
};
