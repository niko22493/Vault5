// Copyright (C) 2026 Vault5 contributors
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Sigue una instalación y anota cómo va en STATUS. ps5-react deja de informar en cuanto el juego se
// puede abrir, aunque la consola siga copiando; y una aplicación no tiene acceso al instalador, así
// que la tienda envía este programa al cargador de payloads.
//
// Peticiones, con cada dato en su línea:
//   «VIM1» y el ID de contenido: solo sigue una instalación que ya está en marcha.
//   «VLI1», la dirección http(s) de un .pkg, el nombre y el ID de contenido («-» si no se sabe): pide a
//   la consola que descargue e instale a la vez, y la sigue.
// Respuesta: «ready»; «busy» si ya hay otro en marcha, o «unavailable» si no se puede usar el instalador.
//
// STATUS tiene una línea: «<consulta> <copiados> <total> <estado> <detalle>». El detalle es el ID de
// contenido, o el código de la consola si el estado es «refused». Estados: «starting», «copying»,
// «playable» (ya se puede jugar) y los finales: «done», «failed», «refused» y «lost» (la consola ha
// dejado de informar sin haber terminado).
#include <arpa/inet.h>
#include <inttypes.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>

#include "app_installer.h"

#ifndef ROOT
#define ROOT ""
#endif
#define STATUS "/data/vault5/install/status.txt"
#ifndef LOCK_PORT
#define LOCK_PORT 34206
#endif
#ifndef POLL_MS
#define POLL_MS 1000
#endif
// Un día. Un paquete grande desde un disco lento o por Internet puede tardar mucho.
#define MAX_POLLS 86400
// Recién pedida, la consola puede tardar unos segundos en informar.
#define UNREADABLE_POLLS 20
// Si ya consta todo copiado nada más pedirla, quizá habla de una instalación anterior del mismo juego.
#define SETTLE_POLLS 15

#ifdef VAULT5_HOST_TEST
// test/install-monitor.test.ts lo ejecuta en el ordenador. TEST_POLLS dice cuántas consultas responde la
// consola antes de olvidar la instalación; TEST_ERROR, si falla a la tercera; TEST_INSTALL, el código con
// el que rechaza una dirección, y TEST_STALE, cuántas consultas informa de una instalación anterior.
static int test_initialize(void) { return 0; }
static int test_install(MetaInfo* meta, PkgInfo* info, PlayGoInfo* unused) {
  (void)unused;
  FILE* file = fopen(ROOT "/install.txt", "w");
  if (file) { fprintf(file, "%s|%s|%s", meta->uri, meta->content_name, meta->content_id); fclose(file); }
  const char* code = getenv("TEST_INSTALL");
  if (code) return (int)strtoul(code, NULL, 16);
  strcpy(info->content_id, "EP0001-CUSA00002_00-VAULT5TESTGAME02");
  return 0;
}
static int test_status(const char* content_id, InstallStatus* status) {
  static int polls = 0;
  const char* limit = getenv("TEST_POLLS");
  if (strlen(content_id) != 36 || ++polls > (limit ? atoi(limit) : 1000)) return -1;
  status->total = 100;
  status->downloaded = polls * 10 > 100 ? 100 : (uint64_t)polls * 10;
  strcpy(status->status, polls < 6 ? "transferring" : "playable");
  const char* stale = getenv("TEST_STALE");
  if (stale && polls <= atoi(stale)) { status->downloaded = 100; strcpy(status->status, "playable"); }
  if (polls == 3 && getenv("TEST_ERROR")) status->error.code = 1;
  return 0;
}
static int load(void) {
  initialize = test_initialize;
  install = test_install;
  install_status = test_status;
  return 0;
}
#endif

// Diez KiB, fuera de la pila del payload.
static PlayGoInfo playgo;

static int read_line(char* line, size_t capacity) {
  size_t length = 0;
  for (;;) {
    char byte;
    if (read(STDIN_FILENO, &byte, 1) != 1) return 0;
    if (byte == '\n') { line[length] = 0; return 1; }
    if (length + 1 >= capacity) return 0;
    line[length++] = byte;
  }
}

static int answer(const char* line) {
  const ssize_t size = (ssize_t)strlen(line);
  return write(STDOUT_FILENO, line, (size_t)size) == size;
}

static int valid_content_id(const char* id) {
  if (strlen(id) != 36) return 0;
  for (; *id; ++id) {
    if (!((*id >= 'A' && *id <= 'Z') || (*id >= '0' && *id <= '9') || *id == '-' || *id == '_')) return 0;
  }
  return 1;
}

// Este programa tiene todos los permisos: solo acepta la dirección de un paquete, nunca un fichero.
static int valid_url(const char* url) {
  const size_t length = strlen(url);
  if (strncmp(url, "http://", 7) && strncmp(url, "https://", 8)) return 0;
  if (length < 12 || strcmp(url + length - 4, ".pkg")) return 0;
  for (; *url; ++url) if (*url <= ' ' || *url > '~') return 0;
  return 1;
}

// Solo puede haber uno: el puerto queda ocupado hasta que este programa termina.
static int lock(void) {
  const int handle = socket(AF_INET, SOCK_STREAM, 0);
  if (handle < 0) return 0;
  struct sockaddr_in address;
  memset(&address, 0, sizeof address);
  address.sin_family = AF_INET;
  address.sin_port = htons(LOCK_PORT);
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  return bind(handle, (struct sockaddr*)&address, sizeof address) == 0 && listen(handle, 1) == 0;
}

// Se sustituye de una vez, para que la tienda nunca lea una línea a medias.
static void report(int poll, uint64_t copied, uint64_t total, const char* state, const char* detail) {
  FILE* file = fopen(ROOT STATUS ".new", "w");
  if (!file) return;
  fprintf(file, "%d %" PRIu64 " %" PRIu64 " %s %s\n", poll, copied, total, state, detail);
  fclose(file);
  chmod(ROOT STATUS ".new", 0666);
  rename(ROOT STATUS ".new", ROOT STATUS);
}

// Devuelve cero si la consola acepta la dirección, y deja en `content_id` con qué ID la sigue.
static int install_from(const char* url, const char* name, char content_id[48]) {
  MetaInfo meta;
  memset(&meta, 0, sizeof meta);
  // Con una dirección, el instalador lee el ID de contenido del propio paquete.
  meta.uri = url;
  meta.ex_uri = meta.playgo_scenario_id = meta.content_id = meta.icon_url = "";
  meta.content_name = name;
  PkgInfo info;
  memset(&info, 0, sizeof info);
  const int code = install(&meta, &info, &playgo);
  info.content_id[sizeof info.content_id - 1] = 0;
  if (!code && valid_content_id(info.content_id)) strcpy(content_id, info.content_id);
  return code;
}

int main(void) {
  // La tienda cierra la conexión en cuanto recibe la respuesta.
  signal(SIGPIPE, SIG_IGN);
  char magic[8], url[1024], name[512], content_id[48];
  if (!read_line(magic, sizeof magic)) return 1;
  const int live = !strcmp(magic, "VLI1");
  if (!live && strcmp(magic, "VIM1")) return 1;
  if (live && (!read_line(url, sizeof url) || !valid_url(url) || !read_line(name, sizeof name))) return 1;
  if (!read_line(content_id, sizeof content_id)) return 1;
  if (!valid_content_id(content_id) && !(live && !strcmp(content_id, "-"))) return 1;
  if (!lock()) { answer("busy\n"); return 1; }
  if (load() || initialize()) { answer("unavailable\n"); return 1; }
  if (!answer("ready\n")) return 1;

  if (live) {
    // La consola lee la cabecera del paquete antes de responder, y eso puede tardar.
    report(0, 0, 0, "starting", "-");
    const int code = install_from(url, name, content_id);
    if (code) {
      char hex[16];
      snprintf(hex, sizeof hex, "%08x", (unsigned)code);
      report(0, 0, 0, "refused", hex);
      return 1;
    }
    if (!valid_content_id(content_id)) { report(0, 0, 0, "lost", "-"); return 1; }
    report(0, 0, 0, "copying", content_id);
  }

  uint64_t copied = 0, total = 0;
  int unreadable = 0, partial = !live;
  for (int poll = 1; poll <= MAX_POLLS; ++poll) {
    usleep(POLL_MS * 1000);
    InstallStatus status;
    memset(&status, 0, sizeof status);
    if (install_status(content_id, &status)) {
      // Al terminar, la instalación puede desaparecer de la lista.
      if (++unreadable < UNREADABLE_POLLS) continue;
      report(poll, copied, total, total && copied >= total ? "done" : "lost", content_id);
      return 0;
    }
    unreadable = 0;
    copied = status.downloaded;
    total = status.total;
    status.status[sizeof status.status - 1] = 0;
    if (status.error.code || !strcmp(status.status, "error")) {
      report(poll, copied, total, "failed", content_id);
      return 0;
    }
    const int complete = total && copied >= total;
    if (total && !complete) partial = 1;
    if (complete && !partial && poll < SETTLE_POLLS) {
      report(poll, 0, total, "copying", content_id);
      continue;
    }
    const int playable = !strcmp(status.status, "playable") || !strcmp(status.status, "completed");
    // Con todos los bytes aún puede faltar que la consola prepare el juego.
    const int done = complete && playable;
    report(poll, copied, total, done ? "done" : playable ? "playable" : "copying", content_id);
    if (done) return 0;
  }
  report(MAX_POLLS + 1, copied, total, "lost", content_id);
  return 0;
}
