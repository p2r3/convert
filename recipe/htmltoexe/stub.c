#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>
#include "webview/webview.h"

#define MAGIC "CONVERT"

#define SHOW_TIMEOUT_MS 10000

static HWND window;

static void show_window(void) {
  if (IsWindowVisible(window)) return;
  ShowWindow(window, SW_SHOW);
  SetForegroundWindow(window);
}

static void CALLBACK on_show_timeout(HWND hwnd, UINT msg, UINT_PTR id, DWORD time) {
  (void)hwnd;
  (void)msg;
  (void)time;
  KillTimer(NULL, id);
  show_window();
}

static void on_ready(const char *id, const char *req, void *arg) {
  webview_t w = (webview_t)arg;
  char title[1024];
  size_t j = 0;
  const char *s = strchr(req, '"');
  if (s) {
    for (s++; *s && *s != '"' && j + 1 < sizeof(title); s++) {
      if (*s == '\\' && s[1]) s++;
      title[j++] = *s;
    }
  }
  title[j] = '\0';
  if (j) webview_set_title(w, title);
  show_window();
  webview_return(w, id, 0, "");
}

static void build_file_uri(const char *path, char *uri, size_t uri_cap) {
  char escaped[MAX_PATH * 3];
  size_t j = 0;

  for (size_t i = 0; path[i] != '\0' && j + 4 < sizeof(escaped); i++) {
    char c = path[i];
    if (c == '\\') {
      escaped[j++] = '/';
    } else if (c == ' ') {
      escaped[j++] = '%';
      escaped[j++] = '2';
      escaped[j++] = '0';
    } else if (c == '#') {
      escaped[j++] = '%';
      escaped[j++] = '2';
      escaped[j++] = '3';
    } else if (c == '?') {
      escaped[j++] = '%';
      escaped[j++] = '3';
      escaped[j++] = 'F';
    } else {
      escaped[j++] = c;
    }
  }
  escaped[j] = '\0';

  if (escaped[0] == '/') {
    snprintf(uri, uri_cap, "file://%s", escaped);
  } else {
    snprintf(uri, uri_cap, "file:///%s", escaped);
  }
}

int WINAPI WinMain(HINSTANCE hInst, HINSTANCE hPrev, LPSTR lpCmdLine, int nCmdShow) {
  (void)hInst;
  (void)hPrev;
  (void)lpCmdLine;
  (void)nCmdShow;

  char exe[MAX_PATH];
  if (GetModuleFileNameA(NULL, exe, MAX_PATH) == 0) {
    return 1;
  }

  FILE *f = fopen(exe, "rb");
  if (!f) {
    fprintf(stderr, "htmltoexe: failed to open executable\n");
    return 1;
  }

  if (fseek(f, 0, SEEK_END) != 0) {
    fclose(f);
    return 1;
  }
  long file_len = ftell(f);
  if (file_len < 12) {
    fprintf(stderr, "htmltoexe: no html attached\n");
    fclose(f);
    return 1;
  }

  unsigned int size = 0;
  char magic[8];
  if (fseek(f, -12, SEEK_END) != 0 ||
      fread(&size, 4, 1, f) != 1 ||
      fread(magic, 1, 8, f) != 8) {
    fclose(f);
    return 1;
  }

  if (memcmp(magic, MAGIC, 8) != 0 || (long)size > file_len - 12) {
    fprintf(stderr, "htmltoexe: no html attached\n");
    fclose(f);
    return 1;
  }

  char *html = (char *)malloc((size_t)size + 1);
  if (!html) {
    fclose(f);
    return 1;
  }

  if (fseek(f, -12 - (long)size, SEEK_END) != 0 ||
      fread(html, 1, size, f) != size) {
    free(html);
    fclose(f);
    return 1;
  }
  html[size] = '\0';
  fclose(f);

  char temp_dir[MAX_PATH];
  char html_path[MAX_PATH];
  if (GetTempPathA(MAX_PATH, temp_dir) == 0) {
    free(html);
    return 1;
  }
  snprintf(html_path, sizeof(html_path), "%shtmltoexe-%lu.html",
           temp_dir, GetCurrentProcessId());

  FILE *out = fopen(html_path, "wb");
  if (!out) {
    free(html);
    return 1;
  }
  fwrite(html, 1, size, out);
  fclose(out);
  free(html);

  char uri[MAX_PATH * 3 + 16];
  build_file_uri(html_path, uri, sizeof(uri));

  webview_t w = webview_create(1, NULL); // first param enable devtools
  if (!w) {
    DeleteFileA(html_path);
    return 1;
  }

  window = (HWND)webview_get_window(w);
  webview_set_title(w, "HTML app");
  webview_set_size(w, 1024, 768, WEBVIEW_HINT_NONE);
  webview_bind(w, "__htmltoexeReady", on_ready, w);
  webview_init(w, "document.addEventListener('DOMContentLoaded', function () {"
                  "  window.__htmltoexeReady(document.title);"
                  "});");
  SetTimer(NULL, 0, SHOW_TIMEOUT_MS, on_show_timeout);
  webview_navigate(w, uri);
  webview_run(w);
  webview_destroy(w);

  DeleteFileA(html_path);
  return 0;
}