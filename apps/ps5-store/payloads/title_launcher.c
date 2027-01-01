// Copyright (C) 2026 half144 and PS5 React contributors
// Copyright (C) 2026 Vault5 contributors
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Deriva de relauncher.c de ps5-react, cuya licencia pide conservar esto:
//   PS5 React — created by half144 and PS5 React contributors.
//   https://github.com/half144/ps5-react
//
// Abre un juego instalado. La consola solo tiene una aplicación grande abierta a la vez, así que la
// tienda envía este programa al cargador de payloads (127.0.0.1:9021) y se cierra; él espera a que
// termine de cerrarse y abre el juego.
//
// Petición: «VTL1», el ID de la tienda y el del juego, cada uno en su línea. Respuesta: «ready», o
// «busy» si ya hay otro en marcha. Con «VTL1» y «ping» solo contesta «pong»: así el diagnóstico sabe que
// el cargador funciona sin tocar nada.
//
// Si el juego no se abre, deja «<juego> <código>» en RESULT y vuelve a abrir la tienda, que lo explica.
#include <arpa/inet.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>

#ifndef ROOT
#define ROOT ""
#endif
#define FOLDER "/data/vault5"
#define RESULT FOLDER "/launch.txt"
#ifndef LOCK_PORT
#define LOCK_PORT 34207
#endif

#ifndef POLL_MS
#define POLL_MS 250
#endif
// Todas las esperas se cuentan en consultas de POLL_MS.
#define CLOSE_POLLS 120
#define SETTLE_POLLS 4
#define LAUNCH_TRIES 8

#ifndef VAULT5_HOST_TEST
typedef struct {
  uint32_t size, user_id, app_opt;
  uint64_t crash_report;
  uint32_t check_flag;
} LncAppParam;

int sceUserServiceInitialize(void*);
int sceUserServiceGetForegroundUser(int*);
int sceLncUtilGetAppId(const char* title_id);
int sceLncUtilLaunchApp(const char* title_id, const char** argv, LncAppParam* param);

static int title_running(const char* title) { return sceLncUtilGetAppId(title) >= 0; }

static int launch_title(const char* title) {
  LncAppParam param = {sizeof param, 0, 0, 0, 0};
  sceUserServiceInitialize(NULL);
  sceUserServiceGetForegroundUser((int*)&param.user_id);
  return sceLncUtilLaunchApp(title, NULL, &param);
}
#else
// test/title-launcher.test.ts lo ejecuta en el ordenador. La tienda está abierta mientras exista «running», cada
// intento se anota en «calls» y TEST_REFUSALS dice cuántos rechaza la consola.
static int title_running(const char* title) { (void)title; return access(ROOT "/running", F_OK) == 0; }
static int launch_title(const char* title) {
  static int tries = 0;
  const char* refusals = getenv("TEST_REFUSALS");
  if (tries++ < (refusals ? atoi(refusals) : 0)) return (int)0x80940005;
  FILE* file = fopen(ROOT "/calls", "a");
  if (file) { fprintf(file, "launch %s\n", title); fclose(file); }
  return 0;
}
#endif

static void pause_polls(int polls) { usleep((useconds_t)polls * POLL_MS * 1000); }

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

// Solo juegos y aplicaciones instaladas, no las partes del sistema (NPXS).
static int valid_title(const char* id) {
  if (strlen(id) != 9 || (strncmp(id, "CUSA", 4) && strncmp(id, "PPSA", 4))) return 0;
  for (int i = 4; i < 9; ++i) if (id[i] < '0' || id[i] > '9') return 0;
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

static int launch(const char* title) {
  int code = -1;
  for (int attempt = 0; attempt < LAUNCH_TRIES; ++attempt) {
    if ((code = launch_title(title)) >= 0) return code;
    pause_polls(SETTLE_POLLS);
  }
  return code;
}

static void report(const char* title, int code) {
  mkdir(ROOT FOLDER, 0777);
  FILE* file = fopen(ROOT RESULT, "w");
  if (!file) return;
  fprintf(file, "%s %08x\n", title, (unsigned)code);
  fclose(file);
  chmod(ROOT RESULT, 0666);
}

int main(void) {
  // La tienda cierra su lado de la conexión al salir.
  signal(SIGPIPE, SIG_IGN);
  char magic[8], store[16], game[16];
  if (!read_line(magic, sizeof magic) || strcmp(magic, "VTL1") || !read_line(store, sizeof store)) return 1;
  if (!strcmp(store, "ping")) return !answer("pong\n");
  if (!read_line(game, sizeof game) || !valid_title(store) || !valid_title(game)) return 1;
  if (!lock()) { answer("busy\n"); return 1; }
  unlink(ROOT RESULT);
  if (!answer("ready\n")) return 1;

  // Si no se cierra no hay nada que volver a abrir: sigue en pantalla.
  for (int poll = 0; title_running(store); ++poll) {
    if (poll >= CLOSE_POLLS) return 1;
    pause_polls(1);
  }
  pause_polls(SETTLE_POLLS);

  const int code = launch(game);
  if (code >= 0) return 0;
  report(game, code);
  launch(store);
  return 1;
}
