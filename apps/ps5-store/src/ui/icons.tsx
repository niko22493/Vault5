import { Circle, Path, Rect, Svg } from '@ps5-react/core';
import type { ReactNode } from 'react';
import { color } from './theme.ts';

/** Iconos de línea propios, en una cuadrícula de 24. La fuente no los incluye. */
export type IconName =
  | 'compass'
  | 'library'
  | 'heart'
  | 'heartFull'
  | 'download'
  | 'play'
  | 'pause'
  | 'film'
  | 'server'
  | 'search'
  | 'sliders'
  | 'sort'
  | 'check'
  | 'alert'
  | 'bell'
  | 'trash'
  | 'close';

function shapes(name: IconName, tone: string): ReactNode {
  const line = {
    stroke: tone,
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    fill: 'none',
  } as const;
  const heart =
    'M12 20 C5 15.5 3 12 3 8.7 C3 6 5 4 7.5 4 C9.4 4 11 5 12 6.6 C13 5 14.6 4 16.5 4 C19 4 21 6 21 8.7 C21 12 19 15.5 12 20 Z';
  switch (name) {
    case 'compass':
      return (
        <>
          <Circle cx={12} cy={12} r={9} {...line} />
          <Path d="M15.8 8.2 L13.6 13.6 L8.2 15.8 L10.4 10.4 Z" {...line} />
        </>
      );
    case 'library':
      return (
        <>
          <Rect x={4} y={4} width={6.5} height={6.5} {...line} />
          <Rect x={13.5} y={4} width={6.5} height={6.5} {...line} />
          <Rect x={4} y={13.5} width={6.5} height={6.5} {...line} />
          <Rect x={13.5} y={13.5} width={6.5} height={6.5} {...line} />
        </>
      );
    case 'heart':
      return <Path d={heart} {...line} />;
    case 'heartFull':
      return <Path d={heart} {...line} fill={tone} />;
    case 'download':
      return <Path d="M12 4 L12 15 M7 10.5 L12 15.5 L17 10.5 M4.5 20 L19.5 20" {...line} />;
    case 'play':
      return <Path d="M8 5 L19 12 L8 19 Z" {...line} fill={tone} />;
    case 'pause':
      return <Path d="M8 5 L8 19 M16 5 L16 19" {...line} strokeWidth={3.4} />;
    case 'film':
      return (
        <>
          <Rect x={3} y={5} width={18} height={14} {...line} />
          <Path d="M10 9 L15 12 L10 15 Z" {...line} fill={tone} />
        </>
      );
    case 'server':
      return (
        <>
          <Rect x={3.5} y={4} width={17} height={7} {...line} />
          <Rect x={3.5} y={13} width={17} height={7} {...line} />
          <Path d="M7 7.5 L7.1 7.5 M7 16.5 L7.1 16.5 M11 7.5 L17 7.5 M11 16.5 L17 16.5" {...line} />
        </>
      );
    case 'search':
      return (
        <>
          <Circle cx={10.5} cy={10.5} r={6.5} {...line} />
          <Path d="M15.5 15.5 L20.5 20.5" {...line} />
        </>
      );
    case 'sliders':
      return (
        <>
          <Path d="M3.5 8 L11 8 M17 8 L20.5 8 M3.5 16 L7 16 M13 16 L20.5 16" {...line} />
          <Circle cx={14} cy={8} r={2.6} {...line} />
          <Circle cx={10} cy={16} r={2.6} {...line} />
        </>
      );
    case 'check':
      return <Path d="M5 12.5 L10 17.5 L19 7" {...line} />;
    case 'alert':
      return <Path d="M12 4 L21 19.5 L3 19.5 Z M12 10 L12 14 M12 16.8 L12.1 16.8" {...line} />;
    case 'bell':
      return (
        <Path
          d="M6 16.5 C7.4 15 7.4 13 7.4 10.5 C7.4 7 9.4 5 12 5 C14.6 5 16.6 7 16.6 10.5 C16.6 13 16.6 15 18 16.5 Z M10.2 19.6 C11 20.6 13 20.6 13.8 19.6 M12 3 L12 5"
          {...line}
        />
      );
    case 'trash':
      return (
        <Path
          d="M4.5 7 L19.5 7 M9 7 L9 4.5 L15 4.5 L15 7 M6.5 7 L7.5 20 L16.5 20 L17.5 7 M10.3 11 L10.3 16 M13.7 11 L13.7 16"
          {...line}
        />
      );
    case 'close':
      return <Path d="M6 6 L18 18 M18 6 L6 18" {...line} />;
    case 'sort':
      return <Path d="M4 6.5 L20 6.5 M4 12 L15 12 M4 17.5 L10 17.5" {...line} />;
  }
}

export function Icon({
  name,
  size = 28,
  tone = color.text,
}: {
  name: IconName;
  size?: number;
  tone?: string;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {shapes(name, tone)}
    </Svg>
  );
}

/** Marca de Vault5: la rueda de una cámara acorazada con cinco radios. */
export function Mark({ size }: { size: number }) {
  const line = {
    stroke: color.text,
    strokeWidth: 2.2,
    strokeLinecap: 'round',
    fill: 'none',
  } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <Circle cx={16} cy={16} r={13.5} {...line} />
      <Circle cx={16} cy={16} r={3.4} {...line} />
      <Path
        d="M16 12.6 L16 6 M19.2 14.9 L25.5 12.9 M18 18.8 L21.9 24.1 M14 18.8 L10.1 24.1 M12.8 14.9 L6.5 12.9"
        {...line}
      />
    </Svg>
  );
}
