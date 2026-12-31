// Copyright (C) 2026 half144 and PS5 React contributors
// Copyright (C) 2026 Vault5 contributors
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Deriva de pkg_installer.c y relauncher.c de ps5-react, cuya licencia pide conservar esto:
//   PS5 React — created by half144 and PS5 React contributors.
//   https://github.com/half144/ps5-react
//
// Instala la versión nueva de la tienda y la vuelve a abrir. La tienda no puede hacerlo: una
// aplicación no tiene acceso al instalador ni sigue viva después de cerrarse. Por eso envía este
// programa al cargador de payloads (127.0.0.1:9021) justo antes de cerrarse.
//
// Petición: «VUP1» y el ID de la tienda, cada uno en su línea. Respuesta: «ready»; «busy» si ya hay
// otro en marcha, o «invalid» si el paquete no es el de la tienda. La ruta es fija porque este
// programa tiene todos los permisos: así no se puede usar para instalar otra cosa.
//
// Si algo falla, deja «<paso> <código>» en RESULT y abre la versión que haya instalada.
#include <arpa/inet.h>
#include <fcntl.h>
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
#define FOLDER "/data/vault5/update"
#define PACKAGE FOLDER "/vault5.pkg"
#define RESULT FOLDER "/result.txt"
#ifndef LOCK_PORT
#define LOCK_PORT 34205
#endif

#ifndef POLL_MS
#define POLL_MS 500
#endif
// Todas las esperas se cuentan en consultas de POLL_MS.
#define CLOSE_POLLS 120
#define SETTLE_POLLS 2
#define INSTALL_POLLS 1200
#define LAUNCH_POLLS 60
// Consultas seguidas sin poder leer el estado, o «playable» sin que conste ningún byte.
#define DOUBTFUL_POLLS 20

// La ABI tal como la lee la consola. El sistema lee más allá de icon_url: si ahí hay algo distinto de
// cero, trata el paquete como un parche y lo rechaza (0x80B2116F).
typedef struct {
  const char *uri, *ex_uri, *playgo_scenario_id, *content_id, *content_name, *icon_url;
  uint64_t tail[8];
} MetaInfo;
typedef struct { char content_id[48]; int type; int platform; } PkgInfo;
typedef struct { char languages[30][8]; char scenario_ids[64][3]; char content_ids[64][48]; char unknown[6480]; } PlayGoInfo;
typedef struct { int32_t code, version; char description[512]; char type[9]; } ErrorInfo;
typedef struct {
  char status[16]; char src_type[8]; uint32_t remain_time;
  uint64_t downloaded, initial_chunk, total; uint32_t promote_progress;
  ErrorInfo error; int32_t local_copy_percent; _Bool copy_only;
  char reserved[256];
} InstallStatus;

static int (*initialize)(void);
static int (*install)(MetaInfo*, PkgInfo*, PlayGoInfo*);
static int (*install_status)(const char*, InstallStatus*);

#ifndef VAULT5_HOST_TEST
#include <ps5/kernel.h>

typedef struct {
  uint32_t size, user_id, app_opt;
  uint64_t crash_report;
  uint32_t check_flag;
} LncAppParam;

int sceUserServiceInitialize(void*);
int sceUserServiceGetForegroundUser(int*);
int sceLncUtilGetAppId(const char* title_id);
int sceLncUtilLaunchApp(const char* title_id, const char** argv, LncAppParam* param);
int sceKernelLoadStartModule(const char*, size_t, const void*, unsigned, void*, int*);

static int title_running(const char* title) { return sceLncUtilGetAppId(title) >= 0; }

static int launch_title(const char* title) {
  LncAppParam param = {sizeof param, 0, 0, 0, 0};
  sceUserServiceGetForegroundUser((int*)&param.user_id);
  return sceLncUtilLaunchApp(title, NULL, &param);
}

// Un payload enlazado con esta biblioteca no arranca desde el firmware 12.70: se carga por su ruta.
static int load(void) {
  sceUserServiceInitialize(NULL);
  const int handle = sceKernelLoadStartModule("/system/common/lib/libSceAppInstUtil.sprx", 0, NULL, 0, NULL, NULL);
  if (handle < 0) return handle;
  initialize = (int (*)(void))kernel_dynlib_dlsym(getpid(), (uint32_t)handle, "sceAppInstUtilInitialize");
  install = (int (*)(MetaInfo*, PkgInfo*, PlayGoInfo*))kernel_dynlib_dlsym(getpid(), (uint32_t)handle, "sceAppInstUtilInstallByPackage");
  install_status = (int (*)(const char*, InstallStatus*))kernel_dynlib_dlsym(getpid(), (uint32_t)handle, "sceAppInstUtilGetInstallStatus");
  return initialize && install && install_status ? 0 : -1;
}
#else
// test/store-updater.test.ts lo ejecuta en el ordenador. La tienda está abierta mientras exista «running», cada
// llamada se anota en «calls» y las variables de entorno deciden qué responde la consola.
static void note(const char* text) {
  FILE* file = fopen(ROOT "/calls", "a");
  if (file) { fprintf(file, "%s\n", text); fclose(file); }
}
static int env_code(const char* name) {
  const char* value = getenv(name);
  return value ? (int)strtoul(value, NULL, 16) : 0;
}
static int title_running(const char* title) { (void)title; return access(ROOT "/running", F_OK) == 0; }
static int launch_title(const char* title) {
  static int refusals = 3; // Recién instalada, la consola puede tardar en dejar abrirla.
  if (refusals-- > 0) return -1;
  char line[32];
  snprintf(line, sizeof line, "launch %s", title);
  note(line);
  return 0;
}
static int test_initialize(void) { return 0; }
static int test_install(MetaInfo* meta, PkgInfo* info, PlayGoInfo* unused) {
  (void)info; (void)unused;
  char line[256];
  snprintf(line, sizeof line, "install %s [%s]", meta->uri, meta->content_id);
  note(line);
  return env_code("TEST_INSTALL");
}
static int test_status(const char* content_id, InstallStatus* status) {
  (void)content_id;
  static int polls = 0;
  ++polls;
  if (env_code("TEST_UNREADABLE")) return -1;
  status->total = 100;
  status->downloaded = polls > 3 ? 100 : 0;
  // La versión instalada antes puede figurar como «playable» antes de empezar a copiar la nueva.
  strcpy(status->status, polls == 1 || polls > 5 ? "playable" : "transferring");
  if (polls == 3) status->error.code = env_code("TEST_ERROR");
  if (polls == 6) note("installed");
  return 0;
}
static int load(void) {
  initialize = test_initialize; install = test_install; install_status = test_status;
  return env_code("TEST_LOAD");
}
#endif

// Diez KiB, fuera de la pila del payload.
static PlayGoInfo playgo;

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

static int valid_title(const char* id) {
  if (strlen(id) != 9) return 0;
  for (int i = 0; i < 4; ++i) if (id[i] < 'A' || id[i] > 'Z') return 0;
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

// Un paquete de PS5 empieza por \x7FFIH y guarda en 0x58 dónde está su cabecera CNT, que lleva el
// ID de contenido en 0x40. El ID de la tienda ocupa ahí del séptimo carácter en adelante.
static int read_content_id(const char* title, char content_id[37]) {
  const int file = open(ROOT PACKAGE, O_RDONLY);
  if (file < 0) return 0;
  unsigned char head[0x60], header[0x40 + 36];
  int valid = pread(file, head, sizeof head, 0) == (ssize_t)sizeof head && !memcmp(head, "\x7F" "FIH", 4);
  if (valid) {
    uint64_t offset = 0;
    for (int i = 7; i >= 0; --i) offset = offset << 8 | head[0x58 + i];
    valid = offset < (uint64_t)1 << 32 && pread(file, header, sizeof header, (off_t)offset) == (ssize_t)sizeof header &&
      !memcmp(header, "\x7F" "CNT", 4) && !memcmp(header + 0x40 + 7, title, 9);
  }
  close(file);
  if (!valid) return 0;
  memcpy(content_id, header + 0x40, 36);
  content_id[36] = 0;
  return 1;
}

static void report(const char* step, int code) {
  FILE* file = fopen(ROOT RESULT, "w");
  if (!file) return;
  fprintf(file, "%s %08x\n", step, (unsigned)code);
  fclose(file);
  chmod(ROOT RESULT, 0666);
}

// Devuelve el paso que ha fallado, o NULL si la versión nueva ya se puede abrir.
static const char* install_package(const char* content_id, int* code) {
  if ((*code = load())) return "service";
  if ((*code = initialize())) return "service";

  MetaInfo meta;
  memset(&meta, 0, sizeof meta);
  // El instalador ve /data como /user/data. Un paquete de PS5 se entrega sin ID de contenido.
  meta.uri = "/user" PACKAGE;
  meta.ex_uri = meta.playgo_scenario_id = meta.content_id = meta.icon_url = "";
  meta.content_name = "Vault5";
  PkgInfo info;
  memset(&info, 0, sizeof info);
  if ((*code = install(&meta, &info, &playgo))) return "refused";
  info.content_id[sizeof info.content_id - 1] = 0;
  const char* installing = info.content_id[0] ? info.content_id : content_id;

  int doubtful = 0, complete = 0;
  for (int poll = 0; poll < INSTALL_POLLS; ++poll) {
    pause_polls(1);
    InstallStatus status;
    memset(&status, 0, sizeof status);
    if ((*code = install_status(installing, &status))) {
      // Al terminar, la instalación puede desaparecer de la lista.
      if (++doubtful < DOUBTFUL_POLLS) continue;
      return complete ? NULL : "status";
    }
    if (status.error.code) { *code = status.error.code; return "failed"; }
    status.status[sizeof status.status - 1] = 0;
    if (!strcmp(status.status, "error")) return "failed";
    complete = status.total > 0 && status.downloaded >= status.total;
    if (strcmp(status.status, "playable") && strcmp(status.status, "completed")) { doubtful = 0; continue; }
    // Podría referirse a la versión anterior: sin todos los bytes, se espera un poco más.
    if (complete || ++doubtful >= DOUBTFUL_POLLS) return NULL;
  }
  return "timeout";
}

int main(void) {
  // La tienda cierra su lado de la conexión al salir.
  signal(SIGPIPE, SIG_IGN);
  char magic[8], title[16], content_id[37];
  if (!read_line(magic, sizeof magic) || strcmp(magic, "VUP1") || !read_line(title, sizeof title) || !valid_title(title)) return 1;
  if (!lock()) { answer("busy\n"); return 1; }
  if (!read_content_id(title, content_id)) { answer("invalid\n"); return 1; }
  unlink(ROOT RESULT);
  if (!answer("ready\n")) return 1;

  for (int poll = 0; title_running(title); ++poll) {
    if (poll >= CLOSE_POLLS) { report("close", 0); return 1; }
    pause_polls(1);
  }
  pause_polls(SETTLE_POLLS);

  int code = 0;
  const char* failure = install_package(content_id, &code);
  if (failure) report(failure, code);
  for (int poll = 0; poll < LAUNCH_POLLS && !title_running(title); ++poll) {
    pause_polls(1);
    if (launch_title(title) >= 0) break;
  }
  return failure != NULL;
}
