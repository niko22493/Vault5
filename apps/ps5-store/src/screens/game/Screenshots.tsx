import {
  FocusScope,
  Image,
  Pressable,
  ScrollView,
  Text,
  useController,
  View,
} from '@ps5-react/core';
import { memo, useState } from 'react';
import { t } from '../../i18n/index.ts';
import { Artwork } from '../../ui/artwork.tsx';
import { Ring, useFocused } from '../../ui/controls.tsx';
import { Overlay } from '../../ui/dialogs.tsx';
import { Hints } from '../../ui/pad.tsx';
import { useRemoteMedia } from '../../ui/remote-media.ts';
import { BLEED, color, radius, screen, type } from '../../ui/theme.ts';

const SHOT = { width: 480, height: 270 };

const SHOT_GAP = 26;

function Shot(props: { url: string; onPress: () => void }) {
  const [focused, focusProps] = useFocused();
  return (
    <Pressable {...focusProps} onPress={props.onPress} style={SHOT}>
      <Artwork url={props.url} title={t`Captura no disponible`} {...SHOT} />
      {focused ? <Ring corner={radius.cover} /> : null}
    </Pressable>
  );
}

export const Screenshots = memo(function Screenshots(props: {
  urls: string[];
  onOpen: (index: number) => void;
}) {
  const { urls, onOpen } = props;
  return (
    <View scrollAnchor style={{ paddingTop: 30 }}>
      <Text
        style={[type.section, { marginLeft: screen.margin, marginBottom: 4 }]}
      >{t`Capturas`}</Text>
      <FocusScope row>
        <ScrollView
          horizontal
          style={{
            width: screen.width - screen.margin + BLEED,
            marginLeft: screen.margin - BLEED,
            height: SHOT.height + BLEED * 2,
          }}
        >
          <View
            style={{
              // Sin un ancho explícito, la consola no sabe que hay más que desplazar.
              width: urls.length * (SHOT.width + SHOT_GAP) - SHOT_GAP + BLEED + screen.margin,
              flexDirection: 'row',
              gap: SHOT_GAP,
              padding: BLEED,
            }}
          >
            {urls.map((url, index) => (
              <Shot key={url} url={url} onPress={() => onOpen(index)} />
            ))}
          </View>
        </ScrollView>
      </FocusScope>
    </View>
  );
});

/** Capturas a pantalla completa. Izquierda y derecha pasan de una a otra. */
export function Viewer(props: { urls: string[]; first: number; onClose: () => void }) {
  const { urls, first, onClose } = props;
  const [index, setIndex] = useState(first);
  useController((action) => {
    if (action !== 'left' && action !== 'right') return;
    const next = index + (action === 'right' ? 1 : -1);
    setIndex(Math.min(urls.length - 1, Math.max(0, next)));
  });
  const { uri, onLoad, onError } = useRemoteMedia(urls[index] ?? null);
  return (
    <Overlay solid onClose={onClose}>
      <View focusable autoFocus style={{ width: screen.width, height: screen.height }}>
        {uri === null ? null : (
          <Image
            key={uri}
            source={{ uri }}
            resizeMode="contain"
            style={{ width: screen.width, height: screen.height }}
            onLoad={onLoad}
            onError={onError}
          />
        )}
      </View>
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: screen.height - 160,
          width: screen.width,
          height: 160,
          backgroundGradient: {
            type: 'linear',
            angle: 180,
            stops: [
              { color: '#00000000', offset: 0 },
              { color: '#000000e6', offset: 1 },
            ],
          },
        }}
      />
      <Text
        style={[
          type.small,
          { position: 'absolute', left: screen.margin, top: screen.height - 51, color: color.text },
        ]}
      >
        {t`${index + 1} de ${urls.length}`}
      </Text>
      <Hints
        hints={[
          ['leftRight', t`Cambiar`],
          ['circle', t`Cerrar`],
        ]}
      />
    </Overlay>
  );
}
