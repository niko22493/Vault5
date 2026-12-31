// Copyright (C) 2026 Vault5 contributors
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Sigue una instalación que ya está en marcha y anota cómo va en STATUS. ps5-react deja de informar
// en cuanto el juego se puede abrir, aunque la consola siga copiando; y una aplicación no tiene
// acceso al instalador, así que la tienda envía este programa al cargador de payloads.
//
// Petición: «VIM1» y el ID de contenido, cada uno en su línea. Respuesta: «ready», o «busy» si ya hay
// otro en marcha. Solo consulta: no instala ni borra nada.
//
// STATUS tiene una línea: «<consulta> <copiados> <total> <estado>». El estado es «copying» hasta que
// acaba en «done», «failed» o «lost» (la consola ha dejado de informar sin haber terminado).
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
// Doce horas. Un paquete grande desde un disco USB lento puede tardar mucho.
#define MAX_POLLS 43200
#define UNREADABLE_POLLS 10

#ifdef VAULT5_HOST_TEST
// test/install-monitor.test.ts lo ejecuta en el ordenador. TEST_POLLS dice cuántas consultas responde la
// consola antes de olvidar la instalación; TEST_ERROR, si falla a la tercera.
static int test_initialize(void) { return 0; }
static int test_status(const char* content_id, InstallStatus* status) {
  static int polls = 0;
  const char* limit = getenv("TEST_POLLS");
  if (strlen(content_id) != 36 || ++polls > (limit ? atoi(limit) : 1000)) return -1;
  status->total = 100;
  status->downloaded = polls * 10 > 100 ? 100 : (uint64_t)polls * 10;
  strcpy(status->status, "playable");
  if (polls == 3 && getenv("TEST_ERROR")) status->error.code = 1;
  return 0;
}
static int load(void) {
  initialize = test_initialize;
  install_status = test_status;
  return 0;
}
#endif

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
static void report(int poll, uint64_t copied, uint64_t total, const char* state) {
  FILE* file = fopen(ROOT STATUS ".new", "w");
  if (!file) return;
  fprintf(file, "%d %" PRIu64 " %" PRIu64 " %s\n", poll, copied, total, state);
  fclose(file);
  chmod(ROOT STATUS ".new", 0666);
  rename(ROOT STATUS ".new", ROOT STATUS);
}

int main(void) {
  // La tienda cierra la conexión en cuanto recibe la respuesta.
  signal(SIGPIPE, SIG_IGN);
  char magic[8], content_id[48];
  if (!read_line(magic, sizeof magic) || strcmp(magic, "VIM1") || !read_line(content_id, sizeof content_id) || !valid_content_id(content_id)) return 1;
  if (!lock()) { answer("busy\n"); return 1; }
  if (load() || initialize()) { answer("unavailable\n"); return 1; }
  if (!answer("ready\n")) return 1;

  uint64_t copied = 0, total = 0;
  int unreadable = 0;
  for (int poll = 1; poll <= MAX_POLLS; ++poll) {
    usleep(POLL_MS * 1000);
    InstallStatus status;
    memset(&status, 0, sizeof status);
    if (install_status(content_id, &status)) {
      // Al terminar, la instalación puede desaparecer de la lista.
      if (++unreadable < UNREADABLE_POLLS) continue;
      report(poll, copied, total, total && copied >= total ? "done" : "lost");
      return 0;
    }
    unreadable = 0;
    copied = status.downloaded;
    total = status.total;
    status.status[sizeof status.status - 1] = 0;
    if (status.error.code || !strcmp(status.status, "error")) {
      report(poll, copied, total, "failed");
      return 0;
    }
    const int done = total && copied >= total;
    report(poll, copied, total, done ? "done" : "copying");
    if (done) return 0;
  }
  report(MAX_POLLS + 1, copied, total, "lost");
  return 0;
}
