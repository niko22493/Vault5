import { Image, Text, View } from '@ps5-react/core';
import type { GameFormat, Platform } from '@vault5/contracts';
import { memo } from 'react';
import { PLATFORM_LOGOS } from '../assets.ts';
import { msg } from '../i18n/index.ts';
import { Crossfade } from './motion.tsx';
import { useRemoteMedia } from './remote-media.ts';
import { color, radius, type } from './theme.ts';

export const PLATFORM_LABEL = { ps4: 'PS4', ps5: 'PS5' } as const;

export const FORMAT_LABEL: Record<GameFormat, string> = {
  pkg: msg`Paquete`,
  image: msg`Imagen de disco`,
  folder: msg`Carpeta`,
};

/** Nota de la crítica. */
export function Score({ value }: { value: number }) {
  return (
    <View style={{ borderRadius: radius.badge, paddingHorizontal: 9, backgroundColor: color.text }}>
      <Text style={[type.small, { color: color.canvas, fontWeight: 700 }]}>{value}</Text>
    </View>
  );
}

/**
 * Imagen con esquinas redondeadas, salvo con `corner` 0. Llena el hueco aunque se recorte, salvo con
 * `whole`. Si falta o falla, muestra el título sobre gris.
 */
export function Artwork(props: {
  url: string | null;
  title: string;
  width: number;
  height: number;
  corner?: number;
  whole?: boolean;
}) {
  const { title, width, height, corner = radius.cover, whole = false } = props;
  const { uri, onLoad, onError } = useRemoteMedia(props.url);
  return (
    <View
      style={{
        width,
        height,
        borderRadius: corner,
        overflow: 'hidden',
        backgroundColor: color.raised,
        justifyContent: 'center',
      }}
    >
      {uri === null ? (
        // En una miniatura el título no cabe y ya aparece al lado.
        width < 140 ? null : (
          <View style={{ padding: 20 }}>
            <Text
              numberOfLines={4}
              style={[type.label, { color: color.muted, textAlign: 'center' }]}
            >
              {title}
            </Text>
          </View>
        )
      ) : (
        <Image
          source={{ uri }}
          resizeMode={whole ? 'contain' : 'cover'}
          style={{ width, height, borderRadius: corner }}
          onLoad={onLoad}
          onError={onError}
        />
      )}
    </View>
  );
}

const BAND = { ps4: '#0b57b0', ps5: '#f5f5f6' } as const;

const bandHeight = (width: number) => Math.round(width * 0.17);

/** Como la portada de la caja: 4:5 con la franja incluida. */
export const coverHeight = (width: number) => Math.round(width * 1.25);

/** Lo más que se recorta una carátula para llenar el hueco. Si haría falta más, se ve entera. */
const MAX_CROP = 0.1;

/** Alto de la carátula sin la franja. */
export const artHeight = (width: number) => coverHeight(width) - bandHeight(width);

/** Cabe entera o casi, así que puede llenar el hueco. */
function fills(ratio: number | null, width: number): boolean {
  const slot = width / artHeight(width);
  return ratio !== null && Math.min(ratio / slot, slot / ratio) >= 1 - MAX_CROP;
}

/** Solo la carátula, con el mismo encuadre que en la caja. Para tamaños en los que la franja estorba. */
export function PlainArt(props: {
  url: string | null;
  ratio: number | null;
  title: string;
  width: number;
}) {
  const { url, ratio, title, width } = props;
  return (
    <Artwork
      url={url}
      title={title}
      width={width}
      height={artHeight(width)}
      corner={8}
      whole={!fills(ratio, width)}
    />
  );
}

/** La franja de la consola y la carátula debajo. Esquinas rectas, como la caja del juego. */
export const BoxArt = memo(function BoxArt(props: {
  url: string | null;
  /** Ancho entre alto de la imagen; null si no se sabe. */
  ratio: number | null;
  title: string;
  platform: Platform;
  width: number;
}) {
  const { url, ratio, title, platform, width } = props;
  const height = coverHeight(width);
  const band = bandHeight(width);
  // En una miniatura no cabe ninguno: basta el color.
  const logo = PLATFORM_LOGOS[platform].find((item) => item.height <= width * 0.1);
  return (
    <View style={{ width, height }}>
      <View
        style={{
          width,
          height: band,
          paddingLeft: Math.round(width * 0.06),
          justifyContent: 'center',
          backgroundColor: BAND[platform],
        }}
      >
        {logo === undefined ? null : (
          <Image source={logo.source} style={{ width: logo.width, height: logo.height }} />
        )}
      </View>
      <Artwork
        url={url}
        title={title}
        width={width}
        height={height - band}
        corner={0}
        whole={!fills(ratio, width)}
      />
    </View>
  );
});

/**
 * Imagen de fondo que se funde en negro por la izquierda y por abajo, donde va el texto. Con
 * `fadeRight` también por la derecha, si la imagen no llega al borde de la pantalla; con `fadeTop`,
 * por arriba, y con `floor` no llega a negro por abajo.
 */
export const Backdrop = memo(function Backdrop(props: {
  url: string | null;
  width: number;
  height: number;
  fadeRight?: boolean;
  fadeTop?: boolean;
  /** Más oscura y por igual, para cuando el contenido ocupa toda la pantalla. */
  dim?: boolean;
  /** Se mueve despacio. */
  drift?: boolean;
  floor?: string;
}) {
  const { url, width, height, fadeRight = false, fadeTop = false, dim = false, drift } = props;
  const { floor = '#000000' } = props;
  // Los degradados sobresalen un poco para que no asome el borde de la imagen.
  const fill = {
    position: 'absolute',
    left: -2,
    top: -2,
    width: width + 4,
    height: height + 4,
  } as const;
  return (
    <View style={{ position: 'absolute', left: 0, top: 0, width, height }}>
      <Crossfade url={url} width={width} height={height} drift={drift}>
        <View
          style={{
            ...fill,
            backgroundGradient: {
              type: 'linear',
              angle: 90,
              stops: [
                { color: dim ? '#000000c8' : '#000000', offset: 0 },
                { color: dim ? '#000000a0' : '#000000b8', offset: 0.42 },
                { color: dim ? '#00000080' : '#00000026', offset: fadeRight ? 0.68 : 1 },
              ],
            },
          }}
        />
        {fadeRight ? (
          // Aparte del anterior: el motor admite cuatro colores por degradado y descarta los demás.
          <View
            style={{
              ...fill,
              backgroundGradient: {
                type: 'linear',
                angle: 90,
                stops: [
                  { color: '#00000000', offset: 0.62 },
                  { color: '#00000080', offset: 0.85 },
                  { color: '#000000', offset: 0.99 },
                ],
              },
            }}
          />
        ) : null}
        <View
          style={{
            ...fill,
            backgroundGradient: {
              type: 'linear',
              angle: 180,
              stops: [
                { color: fadeTop ? '#000000' : '#00000000', offset: 0 },
                { color: '#00000000', offset: 0.2 },
                { color: '#00000000', offset: 0.35 },
                { color: floor, offset: 1 },
              ],
            },
          }}
        />
      </Crossfade>
    </View>
  );
});
