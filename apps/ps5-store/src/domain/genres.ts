import { msg, tr } from '../i18n/index.ts';

/**
 * El servidor guarda los géneros con el nombre que les da PlayStation Store en español o en inglés.
 * Estos se traducen; los demás, o los que haya escrito alguien, se ven tal cual.
 */
export const GENRES = [
  msg`Acción`,
  msg`Aventura`,
  msg`Arcade`,
  msg`Carreras`,
  msg`Casual`,
  msg`Conducción/Carreras`,
  msg`Deporte`,
  msg`Deportes`,
  msg`Disparos`,
  msg`Educativos`,
  msg`Estrategia`,
  msg`Familiares`,
  msg`Fiesta`,
  msg`Lucha`,
  msg`Música/Ritmo`,
  msg`Plataformas`,
  msg`Puzle`,
  msg`Puzles`,
  msg`Rol`,
  msg`Juegos de rol`,
  msg`Simulación`,
  msg`Simulador`,
  msg`Terror`,
  msg`Únicos`,
];

export const genreName = (name: string): string => tr(name);
