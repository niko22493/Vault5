// Copyright (C) 2026 half144 and PS5 React contributors
// Copyright (C) 2026 Vault5 contributors
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Deriva de pkg_installer.c de ps5-react, cuya licencia pide conservar esto:
//   PS5 React — created by half144 and PS5 React contributors.
//   https://github.com/half144/ps5-react
//
// El servicio de instalación de la consola, que comparten los payloads de la tienda.
#pragma once
#include <stdint.h>
#include <sys/types.h>
#include <unistd.h>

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
// Un payload que solo consulta no la usa.
__attribute__((unused)) static int (*install)(MetaInfo*, PkgInfo*, PlayGoInfo*);
static int (*install_status)(const char*, InstallStatus*);

#ifndef VAULT5_HOST_TEST
#include <ps5/kernel.h>

int sceUserServiceInitialize(void*);
int sceKernelLoadStartModule(const char*, size_t, const void*, unsigned, void*, int*);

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
#endif
