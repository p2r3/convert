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

static void build_file_uri(const wchar_t *path, char *uri, size_t uri_cap) {
  char utf8[MAX_PATH * 4];
  if (WideCharToMultiByte(CP_UTF8, 0, path, -1, utf8, sizeof(utf8), NULL, NULL) == 0) {
    uri[0] = '\0';
    return;
  }

  size_t j = (size_t)snprintf(uri, uri_cap, "file:///");
  for (const unsigned char *c = (const unsigned char *)utf8; *c && j + 4 < uri_cap; c++) {
    if (*c == '\\') {
      uri[j++] = '/';
    } else if ((*c >= 'A' && *c <= 'Z') || (*c >= 'a' && *c <= 'z') || (*c >= '0' && *c <= '9') ||
               strchr("-._~/:", *c)) {
      uri[j++] = (char)*c;
    } else {
      j += (size_t)snprintf(uri + j, uri_cap - j, "%%%02X", *c);
    }
  }
  uri[j] = '\0';
}

int WINAPI WinMain(HINSTANCE hInst, HINSTANCE hPrev, LPSTR lpCmdLine, int nCmdShow) {
  (void)hInst;
  (void)hPrev;
  (void)lpCmdLine;
  (void)nCmdShow;

  wchar_t exe[MAX_PATH];
  if (GetModuleFileNameW(NULL, exe, MAX_PATH) == 0) {
    return 1;
  }

  FILE *f = _wfopen(exe, L"rb");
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

  wchar_t temp_dir[MAX_PATH];
  wchar_t html_path[MAX_PATH];
  if (GetTempPathW(MAX_PATH, temp_dir) == 0) {
    free(html);
    return 1;
  }
  _snwprintf(html_path, MAX_PATH, L"%lshtmltoexe-%lu.html", temp_dir, GetCurrentProcessId());
  html_path[MAX_PATH - 1] = L'\0';

  FILE *out = _wfopen(html_path, L"wb");
  if (!out) {
    free(html);
    return 1;
  }
  fwrite(html, 1, size, out);
  fclose(out);
  free(html);

  char uri[MAX_PATH * 12 + 16];
  build_file_uri(html_path, uri, sizeof(uri));

  webview_t w = webview_create(1, NULL); // first param enable devtools
  if (!w) {
    DeleteFileW(html_path);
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

  DeleteFileW(html_path);
  return 0;
}