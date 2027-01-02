import { Text, View } from '@ps5-react/core';
import { SYSTEM_NOTICES, type SystemNotices } from '../domain/settings.ts';
import { LANGUAGES, LANGUAGE_NAMES, msg, t, tr } from '../i18n/index.ts';
import { systemLanguage, useServices, useSettings } from '../services.ts';
import { Choices, Toggle, WIDTH } from './DownloadSettings.tsx';
import { type } from './theme.ts';
import { Button, Pill } from './controls.tsx';
import { Dialog } from './dialogs.tsx';

const SYSTEM_LABEL: Record<SystemNotices, string> = {
  all: msg`Todos`,
  failures: msg`Solo los fallos`,
  none: msg`Ninguno`,
};

/** Idioma, sonidos, vibración y avisos. Los cambios se aplican al momento. */
export function StoreSettings({ onClose }: { onClose: () => void }) {
  const { settings } = useServices();
  const { language, sounds, vibration, systemNotices } = useSettings();
  return (
    <Dialog width={WIDTH} onClose={onClose}>
      <Text style={type.title}>{t`Ajustes de la tienda`}</Text>
      <Choices
        title={t`Idioma`}
        note={t`Las descripciones de los juegos se ven en el idioma en que las guardó el servidor.`}
      >
        <Pill
          label={t`El de la consola: ${LANGUAGE_NAMES[systemLanguage()]}`}
          selected={language === null}
          autoFocus={language === null}
          onPress={() => settings.change({ language: null })}
        />
        {LANGUAGES.map((item) => (
          <Pill
            key={item}
            label={LANGUAGE_NAMES[item]}
            selected={language === item}
            autoFocus={language === item}
            onPress={() => settings.change({ language: item })}
          />
        ))}
      </Choices>
      <Toggle
        title={t`Sonidos`}
        note={t`Al moverse, elegir y volver, y con cada aviso.`}
        checked={sounds}
        onChange={(checked) => settings.change({ sounds: checked })}
      />
      <Toggle
        title={t`Vibración`}
        note={t`Un toque suave del mando, más marcado al llegar a un tope.`}
        checked={vibration}
        onChange={(checked) => settings.change({ vibration: checked })}
      />
      <Choices
        title={t`Avisos de la consola`}
        note={t`Además de los de la tienda, que solo se ven dentro de ella. La consola les pone delante «Debug».`}
      >
        {SYSTEM_NOTICES.map((item) => (
          <Pill
            key={item}
            label={tr(SYSTEM_LABEL[item])}
            selected={systemNotices === item}
            onPress={() => settings.change({ systemNotices: item })}
          />
        ))}
      </Choices>
      <View style={{ marginTop: 20 }}>
        <Button primary label={t`Listo`} onPress={onClose} />
      </View>
    </Dialog>
  );
}
