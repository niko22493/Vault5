import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  ANCHOR_ATTRIBUTE,
  SCROLL_ATTRIBUTE,
  listenToActions,
  registerNode,
  registerScope,
  requestAutoFocus,
  setFocus,
  watchNavigation,
  type Action,
  type FocusNode,
  type FocusScopeNode,
  type NavigationEvent,
  type ScopeAction,
} from './focus.ts';
import { toCss, type StyleProp } from './style.ts';

export interface FocusState {
  focused: boolean;
  pressed: boolean;
}

export interface ViewProps {
  style?: StyleProp | ((state: FocusState) => StyleProp);
  focusable?: boolean;
  autoFocus?: boolean;
  focusKey?: string;
  nextFocusUp?: string;
  nextFocusDown?: string;
  nextFocusLeft?: string;
  nextFocusRight?: string;
  /** El ScrollView vertical alinea arriba este bloque cuando algo de dentro recibe el foco. */
  scrollAnchor?: boolean;
  onPress?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  children?: ReactNode;
}

const BOX: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  position: 'relative',
  boxSizing: 'border-box',
  flexShrink: 0,
  minWidth: 0,
};

export function View({ style, children, ...props }: ViewProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<FocusState>({ focused: false, pressed: false });
  const focusable = props.focusable ?? props.onPress !== undefined;

  // El nodo registrado es estable; sus manejadores se renuevan en cada render.
  const [node] = useState<FocusNode>(() => ({
    focusKey: undefined,
    next: {},
    onPress: undefined,
    onFocus: undefined,
    onBlur: undefined,
    setFocused: (focused) => setState((previous) => ({ ...previous, focused })),
    setPressed: (pressed) => setState((previous) => ({ ...previous, pressed })),
  }));
  useLayoutEffect(() => {
    Object.assign(node, {
      focusKey: props.focusKey,
      onPress: props.onPress,
      onFocus: props.onFocus,
      onBlur: props.onBlur,
      next: {
        up: props.nextFocusUp,
        down: props.nextFocusDown,
        left: props.nextFocusLeft,
        right: props.nextFocusRight,
      },
    });
  });
  useLayoutEffect(() => {
    if (focusable && ref.current) return registerNode(ref.current, node);
  }, [focusable, node]);

  // Pasivo: así se ejecuta después de que los FocusScope del mismo render guarden el foco previo.
  const { autoFocus } = props;
  useEffect(() => {
    if (focusable && autoFocus && ref.current) requestAutoFocus(ref.current);
  }, [focusable, autoFocus]);

  const css = toCss(typeof style === 'function' ? style(state) : style);
  return (
    <div
      ref={ref}
      style={{ ...BOX, ...css }}
      data-focused={state.focused || undefined}
      {...(props.scrollAnchor ? { [ANCHOR_ATTRIBUTE]: '' } : {})}
      onClick={
        focusable
          ? (event) => {
              event.stopPropagation();
              setFocus(ref.current);
              props.onPress?.();
            }
          : undefined
      }
    >
      {children}
    </div>
  );
}

export const Pressable = (props: ViewProps): ReactElement => <View focusable {...props} />;

export interface TextProps {
  style?: StyleProp;
  numberOfLines?: number;
  children?: ReactNode;
}

export function Text({ style, numberOfLines, children }: TextProps): ReactElement {
  const clamp: CSSProperties =
    numberOfLines === undefined
      ? {}
      : {
          display: '-webkit-box',
          WebkitBoxOrient: 'vertical',
          WebkitLineClamp: numberOfLines,
          overflow: 'hidden',
          wordBreak: numberOfLines === 1 ? 'break-all' : 'normal',
        };
  return (
    <div
      style={{
        minWidth: 0,
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        ...clamp,
        ...toCss(style),
      }}
    >
      {children}
    </div>
  );
}

export interface ImageProps {
  /** Una dirección, o una imagen importada, que va dentro de la aplicación. */
  source: string | { uri: string };
  style?: StyleProp;
  resizeMode?: 'cover' | 'contain' | 'stretch';
  /** En la consola la dibuja la GPU por debajo de lo demás, y así fundirla cuesta muy poco. */
  layer?: boolean;
  onLoad?: () => void;
  onError?: (event: { nativeEvent: { error: string } }) => void;
}

export function Image({ source, style, resizeMode = 'cover', onLoad, onError }: ImageProps) {
  return (
    <img
      alt=""
      src={typeof source === 'string' ? source : source.uri}
      draggable={false}
      style={{ ...toCss(style), objectFit: resizeMode === 'stretch' ? 'fill' : resizeMode }}
      onLoad={onLoad}
      onError={() => onError?.({ nativeEvent: { error: 'No se pudo cargar la imagen' } })}
    />
  );
}

/** Deja la imagen en la caché para cuando haga falta. */
Image.prefetch = (uri: string, _box: { width: number; height: number }): Promise<void> =>
  new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve();
    image.onerror = () => reject(new Error(`Image.prefetch ${uri}`));
    image.src = uri;
  });

export interface VideoHandle {
  seek(seconds: number): void;
}
export interface VideoProps {
  source: { uri: string };
  style?: StyleProp;
  paused?: boolean;
  /** Segundos en los que empieza. */
  startTime?: number;
  /** Milisegundos entre un `onProgress` y otro. */
  progressUpdateInterval?: number;
  onLoad?: (event: { duration: number; currentTime: number }) => void;
  onProgress?: (event: { currentTime: number }) => void;
  onBuffer?: (event: { isBuffering: boolean }) => void;
  onSeek?: (event: { currentTime: number }) => void;
  onEnd?: () => void;
  onError?: (event: { error: string }) => void;
}

/** Con el reproductor del navegador. En la consola necesita `"video": true` en app.json. */
export const Video = forwardRef<VideoHandle, VideoProps>(function Video(props, ref) {
  const { source, style, paused = false, startTime = 0, progressUpdateInterval = 250 } = props;
  const element = useRef<HTMLVideoElement>(null);
  const reported = useRef(0);
  useImperativeHandle(ref, () => ({
    seek: (seconds) => {
      if (element.current) element.current.currentTime = seconds;
    },
  }));
  useEffect(() => {
    if (paused) element.current?.pause();
    // El navegador no deja empezar con sonido si nadie ha tocado la página.
    else element.current?.play().catch(() => undefined);
  }, [paused]);
  const now = () => element.current?.currentTime ?? 0;
  return (
    <video
      ref={element}
      src={source.uri}
      autoPlay={!paused}
      style={{ ...toCss(style), objectFit: 'contain', backgroundColor: '#000' }}
      onLoadedMetadata={() => {
        if (element.current && startTime > 0) element.current.currentTime = startTime;
      }}
      onLoadedData={() =>
        props.onLoad?.({ duration: element.current?.duration ?? 0, currentTime: now() })
      }
      onTimeUpdate={() => {
        if (Math.abs(now() - reported.current) * 1000 < progressUpdateInterval) return;
        reported.current = now();
        props.onProgress?.({ currentTime: now() });
      }}
      onWaiting={() => props.onBuffer?.({ isBuffering: true })}
      onPlaying={() => props.onBuffer?.({ isBuffering: false })}
      onSeeked={() => props.onSeek?.({ currentTime: now() })}
      onEnded={() => props.onEnd?.()}
      onError={() => props.onError?.({ error: 'No se pudo abrir el vídeo' })}
    />
  );
});

/** Botones tal como llegan del mando, para lo que no es navegación. */
export function useController(handler: (action: Action) => void): void {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  });
  useEffect(() => listenToActions((action) => latest.current(action)), []);
}

/** Avisa de lo que ha pasado con cada botón, sin volver a dibujar nada. */
export function useNavigationEvents(listener: (event: NavigationEvent) => void): void {
  const latest = useRef(listener);
  useLayoutEffect(() => {
    latest.current = listener;
  });
  useEffect(() => watchNavigation((event) => latest.current(event)), []);
}

export interface FocusScopeProps {
  trap?: boolean;
  /** Fila horizontal: izquierda y derecha se detienen en sus extremos. */
  row?: boolean;
  onBack?: () => boolean;
  onAction?: (action: ScopeAction) => boolean;
  children?: ReactNode;
}

export function FocusScope(props: FocusScopeProps) {
  const { trap = false, row = false, onBack, onAction, children } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [node] = useState<FocusScopeNode>(() => ({
    trap,
    row,
    remembered: null,
    onBack: undefined,
    onAction: undefined,
  }));
  useLayoutEffect(() => {
    Object.assign(node, { onBack, onAction });
  });
  useLayoutEffect(() => {
    if (ref.current) return registerScope(ref.current, node);
  }, [node]);
  return (
    <div ref={ref} style={{ display: 'contents' }}>
      {children}
    </div>
  );
}

export interface ScrollViewProps {
  horizontal?: boolean;
  style?: StyleProp;
  children?: ReactNode;
}

export function ScrollView({ horizontal = false, style, children }: ScrollViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  // La consola solo cuenta el ancho de los hijos directos: lo que sobresale de ellos no se alcanza.
  useEffect(() => {
    if (!horizontal) return;
    for (const child of ref.current?.children ?? []) {
      if (child.scrollWidth > child.clientWidth + 1 && child.clientWidth > 0) {
        console.error('ps5-react no desplazaría esta fila: da un ancho a su contenido', child);
      }
    }
  });
  return (
    <div
      ref={ref}
      {...{ [SCROLL_ATTRIBUTE]: horizontal ? 'x' : 'y' }}
      style={{
        ...BOX,
        minHeight: 0,
        ...toCss(style),
        overflowX: horizontal ? 'auto' : 'hidden',
        overflowY: horizontal ? 'hidden' : 'auto',
        scrollbarWidth: 'none',
      }}
    >
      {children}
    </div>
  );
}

/** Las medidas de la lista van en una pantalla lógica de 1280 px de ancho, no en píxeles. */
const LIST_SCALE = 1920 / 1280;

export interface VirtualListProps<T> {
  data: T[];
  renderItem: (info: { item: T; index: number }) => ReactElement;
  keyExtractor: (item: T, index: number) => string;
  itemHeight: number;
  numColumns?: number;
  rowGap?: number;
  columnGap?: number;
  onEndReached?: () => void;
}

/** Misma interfaz que en la consola; aquí se dibujan todos los elementos porque no hace falta más. */
export function VirtualList<T>(props: VirtualListProps<T>) {
  const { data, renderItem, keyExtractor, itemHeight, numColumns = 1, onEndReached } = props;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scroller = ref.current?.closest<HTMLElement>(`[${SCROLL_ATTRIBUTE}]`);
    if (!scroller || !onEndReached) return;
    const check = () => {
      const remaining = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      if (remaining < scroller.clientHeight) onEndReached();
    };
    check();
    scroller.addEventListener('scroll', check);
    return () => scroller.removeEventListener('scroll', check);
  }, [data, onEndReached]);

  const rows = Array.from({ length: Math.ceil(data.length / numColumns) }, (_, row) =>
    data.slice(row * numColumns, (row + 1) * numColumns),
  );
  return (
    <div ref={ref} style={{ ...BOX, rowGap: (props.rowGap ?? 0) * LIST_SCALE }}>
      {rows.map((items, row) => (
        <div
          key={row}
          style={{
            ...BOX,
            flexDirection: 'row',
            columnGap: (props.columnGap ?? 0) * LIST_SCALE,
          }}
        >
          {items.map((item, column) => {
            const index = row * numColumns + column;
            return (
              <div
                key={keyExtractor(item, index)}
                style={{
                  ...BOX,
                  height: itemHeight * LIST_SCALE,
                  flex: numColumns === 1 ? 1 : undefined,
                }}
              >
                {renderItem({ item, index })}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export interface SvgProps {
  width: number;
  height: number;
  viewBox: string;
  children?: ReactNode;
}
export const Svg = (props: SvgProps) => <svg {...props} style={{ flexShrink: 0 }} />;

interface ShapeProps {
  stroke?: string;
  strokeWidth?: number;
  strokeLinecap?: 'butt' | 'round';
  strokeLinejoin?: 'miter' | 'round';
  fill?: string;
}
export const Path = (props: ShapeProps & { d: string }) => <path {...props} />;
export const Circle = (props: ShapeProps & { cx: number; cy: number; r: number }) => (
  <circle {...props} />
);
export const Rect = (
  props: ShapeProps & { x: number; y: number; width: number; height: number },
) => <rect {...props} />;
