import { FocusScope, Pressable, ScrollView, Text, View } from '@ps5-react/core';
import type { GameSort, GenreCount, Platform } from '@vault5/contracts';
import { useEffect, useState } from 'react';
import type { ApiClient } from '../../domain/api-client.ts';
import { type Catalog, SORTS } from '../../domain/catalog.ts';
import { genreName } from '../../domain/genres.ts';
import type { InstalledState, InstalledStatus } from '../../domain/installed.ts';
import { msg, t, tr } from '../../i18n/index.ts';
import { useInstalled } from '../../services.ts';
import { PLATFORM_LABEL } from '../../ui/artwork.tsx';
import { Pill, Ring, useFocused } from '../../ui/controls.tsx';
import { Overlay } from '../../ui/dialogs.tsx';
import { Icon } from '../../ui/icons.tsx';
import { BLEED, glass, radius, screen, solid, type } from '../../ui/theme.ts';

export const HEADING_HEIGHT = 84;

const MENU_WIDTH = 480;

const MENU_ROW = 60;

const MENU_GAP = 8;

const MENU_ROWS = 10;

const SORT_LABEL: Record<GameSort, string> = {
  title: msg`Título`,
  recent: msg`Más recientes`,
  score: msg`Mejor valorados`,
  size: msg`Más grandes`,
};

interface Choice<T> {
  value: T;
  label: string;
  detail?: string;
}

function ChoiceRow(props: { choice: Choice<unknown>; selected: boolean; onPress: () => void }) {
  const { choice, selected } = props;
  const [focused, focusProps] = useFocused();
  return (
    <Pressable
      {...focusProps}
      autoFocus={selected}
      onPress={props.onPress}
      style={{
        width: MENU_WIDTH - 40,
        height: MENU_ROW,
        paddingHorizontal: 22,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        borderRadius: radius.card,
        ...(selected ? glass.control : solid('#00000000')),
      }}
    >
      <Text numberOfLines={1} style={[type.label, { flex: 1 }]}>
        {choice.label}
      </Text>
      {choice.detail === undefined ? null : <Text style={type.small}>{choice.detail}</Text>}
      {selected ? <Icon name="check" size={26} /> : null}
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

/** Lista de opciones bajo la barra de la biblioteca. Al elegir una, se aplica y se cierra. */
function ChoiceMenu<T extends string | null>(props: {
  title: string;
  choices: Choice<T>[];
  current: T;
  onChoose: (value: T) => void;
  onClose: () => void;
}) {
  const { title, choices, current, onChoose, onClose } = props;
  const rows = Math.min(choices.length, MENU_ROWS);
  return (
    <Overlay onClose={onClose}>
      <View
        style={{
          position: 'absolute',
          left: screen.width - screen.margin - MENU_WIDTH,
          top: screen.header + HEADING_HEIGHT,
          width: MENU_WIDTH,
          paddingVertical: 20,
          gap: 8,
          borderRadius: radius.card,
          ...glass.float,
        }}
      >
        <Text style={[type.small, { marginLeft: 42 }]}>{title}</Text>
        <ScrollView
          style={{
            width: MENU_WIDTH - 2,
            height: rows * (MENU_ROW + MENU_GAP) - MENU_GAP + BLEED * 2,
          }}
        >
          <View style={{ paddingHorizontal: 19, paddingVertical: BLEED, gap: MENU_GAP }}>
            {choices.map((choice) => (
              <ChoiceRow
                key={String(choice.value)}
                choice={choice}
                selected={choice.value === current}
                onPress={() => {
                  onClose();
                  onChoose(choice.value);
                }}
              />
            ))}
          </View>
        </ScrollView>
      </View>
    </Overlay>
  );
}

export const INSTALLED_LABEL: Record<InstalledStatus, string> = {
  installed: msg`Instalados`,
  update: msg`Con actualización`,
};

/** El servidor admite 5000 caracteres: unos 450 juegos. */
const MAX_TITLE_IDS = 450;

function installedFilter(installed: InstalledStatus | null, state: InstalledState) {
  if (installed === null) return { installed, titleIds: null };
  const titleIds = installed === 'update' ? state.updates.keys() : state.titles.keys();
  return { installed, titleIds: [...titleIds].slice(0, MAX_TITLE_IDS) };
}

/** Sin géneros se puede filtrar igual por lo demás. */
export function useGenres(client: ApiClient): GenreCount[] {
  const [genres, setGenres] = useState<GenreCount[]>([]);
  useEffect(() => {
    let mounted = true;
    client.genres().then(
      (found) => mounted && setGenres(found),
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, [client]);
  return genres;
}

export type Menu = 'platform' | 'genre' | 'installed' | 'sort';

/** Buscar, filtrar y ordenar. Lo que está puesto se ve en blanco. */
export function Toolbar(props: {
  catalog: Catalog;
  hasGenres: boolean;
  hasInstalled: boolean;
  onSearch: () => void;
  onOpen: (menu: Menu) => void;
}) {
  const { catalog, onOpen } = props;
  const { search, platform, genre, installed, sort } = catalog.state.filters;
  return (
    <FocusScope row>
      <Pill
        icon="search"
        label={search === '' ? t`Buscar` : search.length > 18 ? `${search.slice(0, 17)}…` : search}
        selected={search !== ''}
        button="triangle"
        onPress={props.onSearch}
      />
      <Pill
        label={platform === null ? t`PS5 y PS4` : PLATFORM_LABEL[platform]}
        selected={platform !== null}
        onPress={() => onOpen('platform')}
      />
      {props.hasGenres ? (
        <Pill
          icon="sliders"
          label={genre === null ? t`Género` : genreName(genre)}
          selected={genre !== null}
          onPress={() => onOpen('genre')}
        />
      ) : null}
      {props.hasInstalled || installed !== null ? (
        <Pill
          label={installed === null ? t`En la consola` : tr(INSTALLED_LABEL[installed])}
          selected={installed !== null}
          onPress={() => onOpen('installed')}
        />
      ) : null}
      <Pill icon="sort" label={tr(SORT_LABEL[sort])} onPress={() => onOpen('sort')} />
      {catalog.filtered ? (
        <Pill icon="close" label={t`Quitar`} onPress={() => void catalog.clearFilters()} />
      ) : null}
    </FocusScope>
  );
}

export function FilterMenu(props: {
  menu: Menu;
  catalog: Catalog;
  genres: GenreCount[];
  onClose: () => void;
}) {
  const { menu, catalog, genres, onClose: close } = props;
  const { platform, genre, installed, sort } = catalog.state.filters;
  const state = useInstalled((current) => current);
  return (
    <>
      {menu === 'platform' ? (
        <ChoiceMenu<Platform | null>
          title={t`Plataforma`}
          current={platform}
          choices={[
            { value: null, label: t`PS5 y PS4` },
            { value: 'ps5', label: 'PS5' },
            { value: 'ps4', label: 'PS4' },
          ]}
          onChoose={(value) => void catalog.filter({ platform: value })}
          onClose={close}
        />
      ) : menu === 'genre' ? (
        <ChoiceMenu
          title={t`Género`}
          current={genre}
          choices={[
            { value: null, label: t`Todos` },
            ...genres.map(({ name, count }) => ({
              value: name,
              label: genreName(name),
              detail: String(count),
            })),
          ]}
          onChoose={(value) => void catalog.filter({ genre: value })}
          onClose={close}
        />
      ) : menu === 'installed' ? (
        <ChoiceMenu<InstalledStatus | null>
          title={t`En la consola`}
          current={installed}
          choices={[
            { value: null, label: t`Todos` },
            { value: 'installed', label: tr(INSTALLED_LABEL.installed) },
            {
              value: 'update',
              label: tr(INSTALLED_LABEL.update),
              detail: String(state.updates.size),
            },
          ]}
          onChoose={(value) => void catalog.filter(installedFilter(value, state))}
          onClose={close}
        />
      ) : (
        <ChoiceMenu
          title={t`Ordenar por`}
          current={sort}
          choices={SORTS.map((value) => ({ value, label: tr(SORT_LABEL[value]) }))}
          onChoose={(value) => void catalog.filter({ sort: value })}
          onClose={close}
        />
      )}
    </>
  );
}
