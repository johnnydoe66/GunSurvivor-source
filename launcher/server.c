/* Gun Survivor app: the local server the game page runs on, and its window.
 *
 * Replaces re-tyrant/viewer/serve.py for players (no Python on their machines). 127.0.0.1 and ::1 only.
 *   GET /<path>            web\<path>, else data\<path> (code ships in web\, the import writes data\)
 *                          no-store headers (serve.py), byte ranges for <video>/<audio> seeking
 *   GET /recomp/disc?lba=&n=   raw 2352-byte sectors of the imported image (gvmcd.js), n <= 256
 *   GET /recomp/bios       web\bios\openbios.bin
 *   GET /recomp/save/<n>  data\boot\slot<nn>.pst (made by the import from the player's disc); /recomp/list = []
 *   GET /recomp/rooms      data\rooms.json (written by the import; serve.py built it from models\*.events.json)
 *   PUT /saves/<name>      data\saves\<name> (letters, digits, _ - .), written whole: .tmp + replace
 *   PUT /memcards/<name>   data\memcards\<name>; PUT /memcards/export/<name> data\memcards\export\<name> (same rules)
 *   PUT /mods/roomao/<ROOM>.rao   data\mods\roomao\<ROOM>.rao, the baked room AO (aobake.js; same rules); GET finds it
 *                          through the data\ fallback (web\mods\roomao\ first, if a build ever ships bakes)
 *   PUT /mods/roomedit/<ROOM>.json|.bin   data\mods\roomedit\, a room brought back with "import FBX" (cat_fbximport.js;
 *                          same rules), then data\mods\roomedit\index.json = {"<ROOM>":1,...} for every room with both files
 *   GET /app/saves         the savestate list: [{"n":"st_<stamp>","m":<st_<stamp>.json>}, ...] (savemenu.js)
 *   DELETE /saves/st_<x>   moves data\saves\st_<x>.* into data\saves\deleted\ (nothing is erased)
 *   GET /app/memcards      [{"n":"<name>.mcd","size":131072,"t":<mtime ms>}, ...] of data\memcards (appsave.js)
 *   GET /app/wait          long poll (20 s): {"exit":1} once the launcher wants the game to save and quit (Windows
 *                          shutting down / logging off: WM_QUERYENDSESSION), else {"exit":0}
 *   POST /app/quit[?now=1] the page is done (exit save written): the launcher closes Edge (now=1: at once, the page may be
 *                          held by the browser's leave-page dialog; else after 3 s if the window has not closed itself)
 *   POST /app/pickdisc     start screen "SELECT YOUR GAME COPY": close the window now; the launcher then restarts itself
 *                          with /pick-disc (choose the disc image again, import what is missing, start the game)
 *   GET/POST /app/screen  screen mode of the window (screen.c: windowed / borderless / fullscreen)
 *   GET/POST /app/vsync   F10 > Picture "VSync (restart)": datasync.txt, read when Edge starts (vsync_flags below)
 * The window is Microsoft Edge (installed with Windows 10/11) in --app mode with its own profile under data\,
 * so it is a bare game window with no browser UI; the server stops when that window closes.
 */
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shlobj.h>
#include <tlhelp32.h>
#include <winternl.h>
#include <wctype.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#include "server.h"

#ifndef GS_PORT_BASE
#define GS_PORT_BASE 47615   /* fixed: the page origin (IndexedDB, settings) depends on it; tests build with another */
#endif
static wchar_t s_web[MAX_PATH], s_data[MAX_PATH], s_disc[MAX_PATH];
static int s_port;
static HANDLE s_quit;   /* set by POST /app/quit */
static HANDLE s_exitreq;   /* set by the launcher (session end): GET /app/wait answers {"exit":1} */
static volatile LONG s_quit_now;   /* POST /app/quit?now=1 */
static volatile LONG s_relaunch;   /* POST /app/xrmode asked for the other OpenXR runtime: the launcher starts Edge again */
int server_relaunch(void) { if (!InterlockedExchange(&s_relaunch, 0)) return 0; InterlockedExchange(&s_quit_now, 0); if (s_quit) ResetEvent(s_quit); return 1; }
static volatile LONG s_pickdisc;   /* POST /app/pickdisc: the launcher restarts itself with /pick-disc after the window closes */
static int vsync_http(int post, const char *q, char *js, int cap);   /* GET/POST /app/vsync (above window_run) */

static const struct { const char *ext, *type; } MIME[] = {
    {".html", "text/html; charset=utf-8"}, {".js", "text/javascript"}, {".mjs", "text/javascript"},
    {".json", "application/json"}, {".css", "text/css"}, {".png", "image/png"}, {".jpg", "image/jpeg"},
    {".webp", "image/webp"}, {".ktx2", "image/ktx2"}, {".wasm", "application/wasm"}, {".mp4", "video/mp4"},
    {".webm", "video/webm"}, {".ogg", "audio/ogg"}, {".wav", "audio/wav"}, {".ttf", "font/ttf"},
    {".woff2", "font/woff2"}, {".svg", "image/svg+xml"}, {".glb", "model/gltf-binary"}, {".bin", "application/octet-stream"},
};

static const char *mime_of(const char *p)
{
    char path[1024];   /* "gte.js?v=1" is a .js: workers refuse importScripts of anything else */
    snprintf(path, sizeof path, "%s", p);
    path[strcspn(path, "?#")] = 0;
    const char *dot = strrchr(path, '.');
    if (dot)
        for (size_t i = 0; i < sizeof MIME / sizeof MIME[0]; i++)
            if (!_stricmp(dot, MIME[i].ext)) return MIME[i].type;
    return "application/octet-stream";
}

static int send_all(SOCKET s, const char *b, int n)
{
    while (n > 0) {
        int k = send(s, b, n, 0);
        if (k <= 0) return 0;
        b += k; n -= k;
    }
    return 1;
}

static void head(SOCKET s, int code, const char *msg, const char *type, long long len, const char *extra)
{
    char h[1024];
    int n = snprintf(h, sizeof h,
                     "HTTP/1.1 %d %s\r\nContent-Type: %s\r\nContent-Length: %lld\r\n"
                     "Cache-Control: no-store, must-revalidate\r\nPragma: no-cache\r\nExpires: 0\r\n"
                     "Connection: keep-alive\r\n%s\r\n",
                     code, msg, type, len, extra ? extra : "");
    send_all(s, h, n);
}

static void reply(SOCKET s, int code, const char *msg, const char *type, const void *body, long long len)
{
    head(s, code, msg, type, len, NULL);
    if (len) send_all(s, (const char *)body, (int)len);
}

static void not_found(SOCKET s) { reply(s, 404, "Not Found", "text/plain", "not found", 9); }

/* URL path -> file under root; refuses .. and anything odd */
static int map_path(const wchar_t *root, const char *url, wchar_t *out)
{
    char dec[1024]; int n = 0;
    for (const char *p = url; *p && *p != '?' && *p != '#' && n < (int)sizeof dec - 1; p++) {
        if (*p == '%' && p[1] && p[2]) { char hx[3] = {p[1], p[2], 0}; dec[n++] = (char)strtol(hx, NULL, 16); p += 2; }
        else dec[n++] = *p;
    }
    dec[n] = 0;
    if (strstr(dec, "..") || strchr(dec, ':') || strchr(dec, '\\')) return 0;
    wchar_t w[1024];
    if (!MultiByteToWideChar(CP_UTF8, 0, dec, -1, w, 1024)) return 0;
    for (wchar_t *c = w; *c; c++) if (*c == L'/') *c = L'\\';
    swprintf(out, MAX_PATH, L"%ls%ls", root, w);
    return 1;
}

static void send_file(SOCKET s, const wchar_t *fp, const char *url, const char *range)
{
    HANDLE f = CreateFileW(fp, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN, NULL);
    if (f == INVALID_HANDLE_VALUE) { not_found(s); return; }
    LARGE_INTEGER sz; GetFileSizeEx(f, &sz);
    long long a = 0, b = sz.QuadPart - 1;
    int partial = 0;
    if (range) {
        long long x = -1, y = -1;
        const char *r = strstr(range, "bytes=");
        if (r) {
            r += 6;
            if (*r == '-') { y = _atoi64(r + 1); a = sz.QuadPart - y; if (a < 0) a = 0; partial = 1; }
            else { x = _atoi64(r); const char *d = strchr(r, '-'); if (d && d[1] >= '0' && d[1] <= '9') y = _atoi64(d + 1);
                   a = x; if (y >= 0 && y < b) b = y; partial = 1; }
        }
        if (partial && a > b) {
            char e[96]; snprintf(e, sizeof e, "Content-Range: bytes */%lld\r\n", sz.QuadPart);
            head(s, 416, "Range Not Satisfiable", "text/plain", 0, e);
            CloseHandle(f); return;
        }
    }
    char extra[160] = "Accept-Ranges: bytes\r\n";
    if (partial) snprintf(extra, sizeof extra, "Accept-Ranges: bytes\r\nContent-Range: bytes %lld-%lld/%lld\r\n", a, b, sz.QuadPart);
    head(s, partial ? 206 : 200, partial ? "Partial Content" : "OK", mime_of(url), b - a + 1, extra);
    LARGE_INTEGER pos; pos.QuadPart = a; SetFilePointerEx(f, pos, NULL, FILE_BEGIN);
    static __thread char *buf;
    if (!buf) buf = malloc(1 << 20);
    long long left = b - a + 1;
    while (left > 0) {
        DWORD got = 0, want = (DWORD)(left > (1 << 20) ? (1 << 20) : left);
        if (!ReadFile(f, buf, want, &got, NULL) || !got) break;
        if (!send_all(s, buf, (int)got)) break;
        left -= got;
    }
    CloseHandle(f);
}

static void serve_disc(SOCKET s, const char *q)
{
    long lba = 0, n = 1;
    const char *p;
    if (q && (p = strstr(q, "lba="))) lba = atol(p + 4);
    if (q && (p = strstr(q, "n="))) n = atol(p + 2);
    if (n < 1) n = 1;
    if (n > 256) n = 256;
    HANDLE f = CreateFileW(s_disc, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
    if (f == INVALID_HANDLE_VALUE) { not_found(s); return; }
    static __thread char *buf;
    if (!buf) buf = malloc(256 * 2352);
    LARGE_INTEGER pos; pos.QuadPart = (long long)lba * 2352; SetFilePointerEx(f, pos, NULL, FILE_BEGIN);
    DWORD got = 0; ReadFile(f, buf, (DWORD)(n * 2352), &got, NULL);
    CloseHandle(f);
    reply(s, 200, "OK", "application/octet-stream", buf, got);
}

static int name_ok(const char *n)
{
    if (!*n || strlen(n) > 80 || n[0] == '.') return 0;
    for (const char *c = n; *c; c++)
        if (!((*c >= 'a' && *c <= 'z') || (*c >= 'A' && *c <= 'Z') || (*c >= '0' && *c <= '9') || *c == '_' || *c == '-' || *c == '.')) return 0;
    return 1;
}

static void put_save_ex(SOCKET s, const wchar_t *sub, const char *name, const char *body, long long have, long long len, void (*after)(void));
static void put_save(SOCKET s, const wchar_t *sub, const char *name, const char *body, long long have, long long len)
{ put_save_ex(s, sub, name, body, have, len, NULL); }

/* data\mods\roomedit\index.json: {"<ROOM>":1,...} for every <ROOM>.json that has a <ROOM>.bin (cat_fbximport.js, roomopt.js roBase) */
static void roomedit_index(void)
{
    wchar_t pat[MAX_PATH], fp[MAX_PATH], tmp[MAX_PATH]; WIN32_FIND_DATAW fd;
    char *o = malloc(1 << 20); size_t n = 0; o[n++] = '{';
    swprintf(pat, MAX_PATH, L"%lsmods\\roomedit\\*.json", s_data);
    HANDLE h = FindFirstFileW(pat, &fd);
    if (h != INVALID_HANDLE_VALUE) {
        do {
            size_t L = wcslen(fd.cFileName); if (L < 6 || L > 70 || !_wcsicmp(fd.cFileName, L"index.json")) continue;
            wchar_t id[80]; wcsncpy(id, fd.cFileName, L - 5); id[L - 5] = 0;
            swprintf(fp, MAX_PATH, L"%lsmods\\roomedit\\%ls.bin", s_data, id);
            if (GetFileAttributesW(fp) == INVALID_FILE_ATTRIBUTES) continue;
            char a[96]; WideCharToMultiByte(CP_UTF8, 0, id, -1, a, sizeof a, NULL, NULL);
            if (!name_ok(a) || n + strlen(a) + 8 > (1 << 20)) continue;
            n += (size_t)sprintf(o + n, "%s\"%s\":1", n > 1 ? "," : "", a);
        } while (FindNextFileW(h, &fd));
        FindClose(h);
    }
    o[n++] = '}';
    swprintf(fp, MAX_PATH, L"%lsmods\\roomedit\\index.json", s_data); swprintf(tmp, MAX_PATH, L"%ls.tmp", fp);
    HANDLE f = CreateFileW(tmp, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, 0, NULL); DWORD wr = 0;
    int ok = f != INVALID_HANDLE_VALUE && WriteFile(f, o, (DWORD)n, &wr, NULL) && wr == (DWORD)n;
    if (f != INVALID_HANDLE_VALUE) { FlushFileBuffers(f); CloseHandle(f); }
    if (ok) MoveFileExW(tmp, fp, MOVEFILE_REPLACE_EXISTING);
    free(o);
}

static void put_save_ex(SOCKET s, const wchar_t *sub, const char *name, const char *body, long long have, long long len, void (*after)(void))
{
    if (!name_ok(name) || len < 0 || len > (64 << 20)) { reply(s, 403, "Forbidden", "text/plain", "no", 2); return; }
    char *data = malloc((size_t)len + 1);
    memcpy(data, body, (size_t)have);
    while (have < len) { int k = recv(s, data + have, (int)(len - have), 0); if (k <= 0) { free(data); return; } have += k; }
    wchar_t dir[MAX_PATH], fp[MAX_PATH], tmp[MAX_PATH], wn[128];
    MultiByteToWideChar(CP_UTF8, 0, name, -1, wn, 128);
    swprintf(dir, MAX_PATH, L"%ls%ls", s_data, sub);
    CreateDirectoryW(dir, NULL);
    swprintf(fp, MAX_PATH, L"%ls\\%ls", dir, wn);
    swprintf(tmp, MAX_PATH, L"%ls.tmp", fp);
    HANDLE f = CreateFileW(tmp, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, 0, NULL);
    DWORD wr = 0; int ok = f != INVALID_HANDLE_VALUE && WriteFile(f, data, (DWORD)len, &wr, NULL) && wr == (DWORD)len;
    if (f != INVALID_HANDLE_VALUE) { FlushFileBuffers(f); CloseHandle(f); }
    free(data);
    if (ok && MoveFileExW(tmp, fp, MOVEFILE_REPLACE_EXISTING)) { if (after) after(); reply(s, 200, "OK", "application/json", "{\"ok\":true}", 11); }
    else reply(s, 500, "Error", "text/plain", "write failed", 12);
}

/* growing reply buffer */
typedef struct { char *b; size_t n, cap; } sbuf;
static void sb_add(sbuf *o, const char *p, size_t n)
{
    if (o->n + n + 1 > o->cap) { o->cap = (o->n + n + 1) * 2 + 4096; o->b = realloc(o->b, o->cap); }
    memcpy(o->b + o->n, p, n); o->n += n; o->b[o->n] = 0;
}
static void sb_str(sbuf *o, const char *p) { sb_add(o, p, strlen(p)); }
static long long ft_ms(FILETIME f) { ULARGE_INTEGER u; u.LowPart = f.dwLowDateTime; u.HighPart = f.dwHighDateTime; return (long long)(u.QuadPart / 10000ULL) - 11644473600000LL; }

/* GET /app/saves: every data\saves\st_*.json (savemenu.js's meta of one savestate), inlined */
static void list_saves(SOCKET s)
{
    sbuf o = {0}; sb_str(&o, "[");
    wchar_t pat[MAX_PATH]; swprintf(pat, MAX_PATH, L"%lssaves\\st_*.json", s_data);
    WIN32_FIND_DATAW fd; HANDLE h = FindFirstFileW(pat, &fd); int first = 1;
    if (h != INVALID_HANDLE_VALUE) {
        do {
            if (fd.nFileSizeLow == 0 || fd.nFileSizeLow > (1 << 20)) continue;
            wchar_t fp[MAX_PATH]; swprintf(fp, MAX_PATH, L"%lssaves\\%ls", s_data, fd.cFileName);
            HANDLE f = CreateFileW(fp, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
            if (f == INVALID_HANDLE_VALUE) continue;
            char *b = malloc(fd.nFileSizeLow + 1); DWORD got = 0;
            ReadFile(f, b, fd.nFileSizeLow, &got, NULL); CloseHandle(f); b[got] = 0;
            if (got && b[0] == '{') {
                char nm[128]; WideCharToMultiByte(CP_UTF8, 0, fd.cFileName, -1, nm, sizeof nm, NULL, NULL);
                char *dot = strrchr(nm, '.'); if (dot) *dot = 0;
                char hd[200]; snprintf(hd, sizeof hd, "%s{\"n\":\"%s\",\"m\":", first ? "" : ",", nm);
                sb_str(&o, hd); sb_add(&o, b, got); sb_str(&o, "}"); first = 0;
            }
            free(b);
        } while (FindNextFileW(h, &fd));
        FindClose(h);
    }
    sb_str(&o, "]");
    reply(s, 200, "OK", "application/json", o.b, (long long)o.n);
    free(o.b);
}

/* GET /app/memcards: the card images in data\memcards (*.mcd) */
static void list_cards(SOCKET s)
{
    sbuf o = {0}; sb_str(&o, "[");
    wchar_t pat[MAX_PATH]; swprintf(pat, MAX_PATH, L"%lsmemcards\\*.mcd", s_data);
    WIN32_FIND_DATAW fd; HANDLE h = FindFirstFileW(pat, &fd); int first = 1;
    if (h != INVALID_HANDLE_VALUE) {
        do {
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
            char nm[160]; WideCharToMultiByte(CP_UTF8, 0, fd.cFileName, -1, nm, sizeof nm, NULL, NULL);
            if (!name_ok(nm)) continue;
            char e[320]; snprintf(e, sizeof e, "%s{\"n\":\"%s\",\"size\":%lu,\"t\":%lld}", first ? "" : ",", nm, fd.nFileSizeLow, ft_ms(fd.ftLastWriteTime));
            sb_str(&o, e); first = 0;
        } while (FindNextFileW(h, &fd));
        FindClose(h);
    }
    sb_str(&o, "]");
    reply(s, 200, "OK", "application/json", o.b, (long long)o.n);
    free(o.b);
}

/* DELETE /saves/st_<x>: st_<x>.json/.gst/.jpg -> data\saves\deleted\ (kept; the player can put them back by hand) */
static void delete_save(SOCKET s, const char *name)
{
    if (!name_ok(name) || strncmp(name, "st_", 3) || strchr(name, '.')) { reply(s, 403, "Forbidden", "text/plain", "no", 2); return; }
    wchar_t wn[128], dir[MAX_PATH]; MultiByteToWideChar(CP_UTF8, 0, name, -1, wn, 128);
    swprintf(dir, MAX_PATH, L"%lssaves\\deleted", s_data); CreateDirectoryW(dir, NULL);
    const wchar_t *ext[] = {L".json", L".gst", L".jpg"};   /* meta first: a half-moved save is not listed */
    int moved = 0;
    for (int i = 0; i < 3; i++) {
        wchar_t a[MAX_PATH], b[MAX_PATH];
        swprintf(a, MAX_PATH, L"%lssaves\\%ls%ls", s_data, wn, ext[i]); swprintf(b, MAX_PATH, L"%ls\\%ls%ls", dir, wn, ext[i]);
        if (MoveFileExW(a, b, MOVEFILE_REPLACE_EXISTING)) moved++;
    }
    if (moved) reply(s, 200, "OK", "application/json", "{\"ok\":true}", 11); else not_found(s);
}

void server_exit_request(void) { if (s_exitreq) SetEvent(s_exitreq); }
int server_quit_now(void) { return s_quit_now != 0; }
int server_pickdisc(void) { return s_pickdisc != 0; }
void *server_quit_event(void) { return s_quit; }

static DWORD WINAPI client(LPVOID arg)
{
    SOCKET s = (SOCKET)(uintptr_t)arg;
    char *req = malloc(65536);
    int have = 0;
    for (;;) {
        char *end;
        while (!(req[have] = 0, end = strstr(req, "\r\n\r\n"))) {
            if (have >= 65535) goto done;
            int k = recv(s, req + have, 65535 - have, 0);
            if (k <= 0) goto done;
            have += k;
        }
        *end = 0;
        char meth[8] = "", url[2048] = "";
        sscanf(req, "%7s %2047s", meth, url);
        const char *range = NULL; char rbuf[128]; long long clen = 0;
        for (char *l = strstr(req, "\r\n"); l; l = strstr(l + 2, "\r\n")) {
            if (!_strnicmp(l + 2, "Range:", 6)) { snprintf(rbuf, sizeof rbuf, "%s", l + 8); char *e = strstr(rbuf, "\r\n"); if (e) *e = 0; range = rbuf; }
            if (!_strnicmp(l + 2, "Content-Length:", 15)) clen = _atoi64(l + 17);
        }
        char *body = end + 4;
        long long body_have = have - (body - req);
        char *q = strchr(url, '?');
        if (!strncmp(url, "/dbg/", 5) || !strncmp(url, "/app/dbg/", 9)) {   /* debug logging sessions (debuglog.c) */
            long long bh = body_have < clen ? body_have : clen;
            dbg_http(s, meth, url, body, bh, clen);
            if (body_have > clen) { memmove(req, body + clen, (size_t)(body_have - clen)); have = (int)(body_have - clen); }
            else have = 0;
            continue;
        }
        if (!strcmp(meth, "PUT") && (!strncmp(url, "/saves/", 7) || !strncmp(url, "/memcards/", 10) || !strncmp(url, "/mods/roomao/", 13) || !strncmp(url, "/mods/roomedit/", 15))) {
            if (q) *q = 0;
            long long bh = body_have < clen ? body_have : clen;
            if (!strncmp(url, "/saves/", 7)) put_save(s, L"saves", url + 7, body, bh, clen);
            else if (!strncmp(url, "/mods/roomao/", 13)) { wchar_t d[MAX_PATH]; swprintf(d, MAX_PATH, L"%lsmods", s_data); CreateDirectoryW(d, NULL);   /* baked room AO (aobake.js) */
                                                         put_save(s, L"mods\\roomao", url + 13, body, bh, clen); }
            else if (!strncmp(url, "/mods/roomedit/", 15)) {   /* edited rooms (cat_fbximport.js): <ROOM>.json / .bin only */
                const char *nm = url + 15, *dot = strrchr(nm, '.');
                if (!dot || (strcmp(dot, ".json") && strcmp(dot, ".bin")) || !_stricmp(nm, "index.json")) reply(s, 403, "Forbidden", "text/plain", "no", 2);
                else { wchar_t d[MAX_PATH]; swprintf(d, MAX_PATH, L"%lsmods", s_data); CreateDirectoryW(d, NULL);
                       put_save_ex(s, L"mods\\roomedit", nm, body, bh, clen, roomedit_index); } }
            else if (!strncmp(url, "/memcards/export/", 17)) { wchar_t d[MAX_PATH]; swprintf(d, MAX_PATH, L"%lsmemcards", s_data); CreateDirectoryW(d, NULL);
                                                            put_save(s, L"memcards\\export", url + 17, body, bh, clen); }
            else put_save(s, L"memcards", url + 10, body, bh, clen);
            if (body_have > clen) { memmove(req, body + clen, (size_t)(body_have - clen)); have = (int)(body_have - clen); }
            else have = 0;
            continue;
        }
        if (!strcmp(meth, "DELETE") && !strncmp(url, "/saves/", 7)) {
            if (q) *q = 0;
            delete_save(s, url + 7);
            have = 0; continue;
        }
        if (!strcmp(meth, "GET") && !strcmp(url, "/app/saves")) { list_saves(s); have = 0; continue; }
        if (!strcmp(meth, "GET") && !strcmp(url, "/app/memcards")) { list_cards(s); have = 0; continue; }
        if (!strcmp(meth, "GET") && !strcmp(url, "/app/wait")) {
            int ex = s_exitreq && WaitForSingleObject(s_exitreq, 20000) == WAIT_OBJECT_0;
            reply(s, 200, "OK", "application/json", ex ? "{\"exit\":1}" : "{\"exit\":0}", 10);
            have = 0; continue;
        }
        if (!strcmp(meth, "POST") && !strncmp(url, "/app/quit", 9) && (!url[9] || url[9] == '?')) {   /* F10 > quit: the page closes itself; this is the fallback */
            if (q && strstr(q, "now=1")) InterlockedExchange(&s_quit_now, 1);
            reply(s, 200, "OK", "text/plain", "", 0);
            if (s_quit) SetEvent(s_quit);
            goto done;
        }
        if (!strcmp(meth, "POST") && !strncmp(url, "/app/xrmode", 11) && (!url[11] || url[11] == '?')) {   /* start menu WEBXR / STEAMVR MODE START (startvid.js) */
            char js[256]; int rs = 0, n = xrrt_mode_http(q ? q + 1 : "", &rs, js, sizeof js);
            reply(s, 200, "OK", "application/json", js, n);
            if (rs) { InterlockedExchange(&s_relaunch, 1); InterlockedExchange(&s_quit_now, 1); if (s_quit) SetEvent(s_quit); }   /* Edge again on the other runtime */
            goto done;
        }
        if (!strcmp(meth, "POST") && !strcmp(url, "/app/xrkick")) {   /* the page after a mode restart: a real key press for WebXR's gesture */
            int ok = screen_kick();
            reply(s, 200, "OK", "application/json", ok ? "{\"ok\":1}" : "{\"ok\":0}", 8);
            goto done;
        }
        if (!strcmp(meth, "POST") && !strcmp(url, "/app/pickdisc")) {   /* start screen "SELECT YOUR GAME COPY" (startvid.js) */
            InterlockedExchange(&s_pickdisc, 1); InterlockedExchange(&s_quit_now, 1);
            reply(s, 200, "OK", "text/plain", "", 0);
            if (s_quit) SetEvent(s_quit);
            goto done;
        }
        if ((!strcmp(meth, "POST") || !strcmp(meth, "GET")) && !strncmp(url, "/app/screen", 11) && (!url[11] || url[11] == '?')) {
            char js[512]; int n = screen_http(!strcmp(meth, "POST"), q ? q + 1 : "", js, sizeof js);   /* screen.c */
            reply(s, 200, "OK", "application/json", js, n);
            if (body_have > clen) { memmove(req, body + clen, (size_t)(body_have - clen)); have = (int)(body_have - clen); }
            else have = 0;
            continue;
        }
        if ((!strcmp(meth, "POST") || !strcmp(meth, "GET")) && !strncmp(url, "/app/vsync", 10) && (!url[10] || url[10] == '?')) {
            char js[64]; int n = vsync_http(!strcmp(meth, "POST"), q ? q + 1 : "", js, sizeof js);   /* VSync option (above window_run) */
            reply(s, 200, "OK", "application/json", js, n);
            if (body_have > clen) { memmove(req, body + clen, (size_t)(body_have - clen)); have = (int)(body_have - clen); }
            else have = 0;
            continue;
        }
        if (!strcmp(meth, "GET") && !strcmp(url, "/app/audiodev")) {
            char js[1024]; int n = audiodev_http(js, sizeof js);   /* sound device: bigger Web Audio buffer for headset audio (xrrt.c) */
            reply(s, 200, "OK", "application/json", js, n);
            if (body_have > clen) { memmove(req, body + clen, (size_t)(body_have - clen)); have = (int)(body_have - clen); }
            else have = 0;
            continue;
        }
        if ((!strcmp(meth, "POST") || !strcmp(meth, "GET")) && !strncmp(url, "/app/xrrt", 9) && (!url[9] || url[9] == '?')) {
            char js[8192]; int n = xrrt_http(!strcmp(meth, "POST"), q ? q + 1 : "", js, sizeof js);   /* VR runtime (xrrt.c) */
            reply(s, 200, "OK", "application/json", js, n);
            if (body_have > clen) { memmove(req, body + clen, (size_t)(body_have - clen)); have = (int)(body_have - clen); }
            else have = 0;
            continue;
        }
        if (strcmp(meth, "GET") && strcmp(meth, "HEAD")) { reply(s, 405, "Method Not Allowed", "text/plain", "", 0); goto done; }
        if (!strncmp(url, "/recomp/disc", 12)) serve_disc(s, q);
        else if (!strncmp(url, "/recomp/bios", 12)) { wchar_t fp[MAX_PATH]; swprintf(fp, MAX_PATH, L"%lsbios\\openbios.bin", s_web);
                                                   if (GetFileAttributesW(fp) == INVALID_FILE_ATTRIBUTES) swprintf(fp, MAX_PATH, L"%lsbios\\openbios.bin", s_data);
                                                   send_file(s, fp, "x.bin", NULL); }
        else if (!strncmp(url, "/recomp/save/", 13)) { wchar_t fp[MAX_PATH]; swprintf(fp, MAX_PATH, L"%lsboot\\slot%02d.pst", s_data, atoi(url + 13)); send_file(s, fp, "x.bin", NULL); }
        else if (!strncmp(url, "/recomp/list", 12)) reply(s, 200, "OK", "application/json", "[]", 2);
        else if (!strncmp(url, "/recomp/rooms", 13)) { wchar_t fp[MAX_PATH]; swprintf(fp, MAX_PATH, L"%lsrooms.json", s_data); send_file(s, fp, "x.json", NULL); }
        else {
            if (!strcmp(url, "/") || !strncmp(url, "/?", 2)) strcpy(url, "/play.html");
            wchar_t fp[MAX_PATH];
            if (map_path(s_web, url + 1, fp) && GetFileAttributesW(fp) != INVALID_FILE_ATTRIBUTES && !(GetFileAttributesW(fp) & FILE_ATTRIBUTE_DIRECTORY))
                send_file(s, fp, url, range);
            else if (map_path(s_data, url + 1, fp)) send_file(s, fp, url, range);
            else not_found(s);
        }
        have = 0;   /* GET carries no body */
    }
done:
    free(req);
    closesocket(s);
    return 0;
}

static DWORD WINAPI listener(LPVOID arg)
{
    SOCKET ls = (SOCKET)(uintptr_t)arg;
    for (;;) {
        SOCKET c = accept(ls, NULL, NULL);
        if (c == INVALID_SOCKET) return 0;
        int one = 1; setsockopt(c, IPPROTO_TCP, TCP_NODELAY, (const char *)&one, sizeof one);
        HANDLE t = CreateThread(NULL, 256 << 10, client, (LPVOID)(uintptr_t)c, 0, NULL);
        if (t) CloseHandle(t); else closesocket(c);
    }
}

/* Listens on 127.0.0.1 (a free port) and the same port on ::1 (a browser tries "localhost" as ::1 first). */
int server_start(const wchar_t *web, const wchar_t *data, const wchar_t *disc_bin)
{
    s_quit = CreateEventW(NULL, TRUE, FALSE, NULL);
    s_exitreq = CreateEventW(NULL, TRUE, FALSE, NULL);
    screen_init(data);
    dbg_init(data);
    WSADATA w; WSAStartup(MAKEWORD(2, 2), &w);
    swprintf(s_web, MAX_PATH, L"%ls\\", web);
    swprintf(s_data, MAX_PATH, L"%ls\\", data);
    xrrt_apply(s_data);   /* reads data\xrruntime.txt; window_run applies it again right before Edge starts */
    wcsncpy(s_disc, disc_bin, MAX_PATH - 1);
    SOCKET l4 = socket(AF_INET, SOCK_STREAM, 0);
    struct sockaddr_in a4 = {0};
    a4.sin_family = AF_INET; a4.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    /* the fixed port first, for up to 3 s (another program closing it): another port is another page origin, whose
     * browser storage starts empty */
    for (int k = 0; k < 15 && !s_port; k++) {
        a4.sin_port = htons((u_short)GS_PORT_BASE);
        if (!bind(l4, (struct sockaddr *)&a4, sizeof a4)) s_port = GS_PORT_BASE; else Sleep(200);
    }
    for (int port = GS_PORT_BASE + 1; port < GS_PORT_BASE + 100 && !s_port; port++) {
        a4.sin_port = htons((u_short)port);
        if (!bind(l4, (struct sockaddr *)&a4, sizeof a4)) { s_port = port; break; }
    }
    if (s_port != GS_PORT_BASE) app_log("port %d was busy; using %d", GS_PORT_BASE, s_port);
    if (!s_port || listen(l4, 64)) return 0;
    CloseHandle(CreateThread(NULL, 0, listener, (LPVOID)(uintptr_t)l4, 0, NULL));
    SOCKET l6 = socket(AF_INET6, SOCK_STREAM, 0);
    struct sockaddr_in6 a6 = {0};
    a6.sin6_family = AF_INET6; a6.sin6_addr = in6addr_loopback; a6.sin6_port = htons((u_short)s_port);
    if (l6 != INVALID_SOCKET && !bind(l6, (struct sockaddr *)&a6, sizeof a6) && !listen(l6, 64))
        CloseHandle(CreateThread(NULL, 0, listener, (LPVOID)(uintptr_t)l6, 0, NULL));
    return s_port;
}

int server_port(void) { return s_port; }

/* msedge.exe: App Paths, then the usual install folders */
static int find_edge(wchar_t *out)
{
    DWORD n = MAX_PATH * sizeof(wchar_t);
    if (RegGetValueW(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe", NULL,
                     RRF_RT_REG_SZ, NULL, out, &n) == ERROR_SUCCESS && GetFileAttributesW(out) != INVALID_FILE_ATTRIBUTES) return 1;
    const wchar_t *c[] = {L"%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe",
                          L"%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe",
                          L"%LocalAppData%\\Microsoft\\Edge\\Application\\msedge.exe"};
    for (int i = 0; i < 3; i++) {
        ExpandEnvironmentStringsW(c[i], out, MAX_PATH);
        if (GetFileAttributesW(out) != INVALID_FILE_ATTRIBUTES) return 1;
    }
    return 0;
}

/* data\launcher.log: one line per start / Edge event (kept under 256 KB) */
void app_log(const char *fmt, ...)
{
    if (!s_data[0]) return;
    wchar_t fp[MAX_PATH]; swprintf(fp, MAX_PATH, L"%lslauncher.log", s_data);
    WIN32_FILE_ATTRIBUTE_DATA fa;
    if (GetFileAttributesExW(fp, GetFileExInfoStandard, &fa) && fa.nFileSizeLow > (256 << 10)) DeleteFileW(fp);
    FILE *f = _wfopen(fp, L"ab"); if (!f) return;
    SYSTEMTIME t; GetLocalTime(&t);
    fprintf(f, "%04d-%02d-%02d %02d:%02d:%02d.%03d ", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, t.wMilliseconds);
    va_list a; va_start(a, fmt); vfprintf(f, fmt, a); va_end(a);
    fputc('\n', f); fclose(f);
}

/* ---- the Edge processes of our profile (start-up reliability, 2026-11-02)
 * msedge.exe runs one browser per --user-data-dir. A second msedge.exe started on a profile that still has a browser -
 * or, measured, one whose last browser is still going away (child processes alive for ~2 s after it exits or is
 * terminated) - hands its command line over and exits at once with code 21; when the old browser is already gone
 * nothing opens a window at all. The launcher used to wait on the msedge.exe it started, so it took that exit for
 * "window closed" and shut the server down: no game, start it again. Now: wait for the last session's processes to go
 * (terminate a leftover browser: no launcher owns it), follow the browser that really holds the profile (hand-over,
 * Edge's own relaunch after an update), and start Edge again if it went away without ever holding the profile. */
typedef LONG (NTAPI *nqip_fn)(HANDLE, ULONG, PVOID, ULONG, PULONG);
/* 1 = this process is msedge.exe on our profile (any type); *browser = no --type= (the browser process itself) */
static int on_profile(DWORD pid, const wchar_t *prof, int *browser)
{
    static nqip_fn nqip;
    if (!nqip) nqip = (nqip_fn)(void (*)(void))GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtQueryInformationProcess");
    HANDLE p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!p) return 0;
    DWORD ec = 0; int hit = 0;
    if (nqip && GetExitCodeProcess(p, &ec) && ec == STILL_ACTIVE) {
        ULONG need = 0;
        nqip(p, 60 /* ProcessCommandLineInformation */, NULL, 0, &need);
        if (need > 0 && need < (1 << 20)) {
            UNICODE_STRING *u = malloc(need + 2);
            if (u && nqip(p, 60, u, need, &need) >= 0 && u->Buffer) {
                size_t n = u->Length / 2; wchar_t *c = malloc((n + 1) * sizeof(wchar_t));
                if (c) {
                    for (size_t i = 0; i < n; i++) c[i] = towlower(u->Buffer[i]);
                    c[n] = 0;
                    wchar_t want[MAX_PATH + 32]; swprintf(want, MAX_PATH + 32, L"--user-data-dir=\"%ls\"", prof);
                    for (wchar_t *w = want; *w; w++) *w = towlower(*w);
                    hit = wcsstr(c, want) != NULL;
                    if (hit && browser) *browser = wcsstr(c, L"--type=") == NULL;
                    free(c);
                }
            }
            free(u);
        }
    }
    CloseHandle(p);
    return hit;
}
/* the live msedge.exe processes on our profile: count of all; their browser pids into b[] */
static int profile_procs(const wchar_t *prof, DWORD *b, int *nb, int maxb)
{
    int all = 0; *nb = 0;
    HANDLE sn = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (sn == INVALID_HANDLE_VALUE) return 0;
    PROCESSENTRY32W e = {sizeof e};
    for (BOOL ok = Process32FirstW(sn, &e); ok; ok = Process32NextW(sn, &e)) {
        if (_wcsicmp(e.szExeFile, L"msedge.exe")) continue;
        int br = 0;
        if (!on_profile(e.th32ProcessID, prof, &br)) continue;
        all++;
        if (br && *nb < maxb) b[(*nb)++] = e.th32ProcessID;
    }
    CloseHandle(sn);
    return all;
}
static void kill_pid(DWORD pid)
{
    HANDLE p = OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, FALSE, pid);
    if (p) { TerminateProcess(p, 0); WaitForSingleObject(p, 2000); CloseHandle(p); }
}
/* before Edge starts: the last session's processes on our profile gone (at most ~10 s). Only one launcher of this copy
 * runs (launcher.c mutex), so a browser still on the profile has no server behind its pages: given 2 s to close by
 * itself, then terminated, and its children 1.5 s later. */
static void profile_settle(const wchar_t *prof)
{
    DWORD b[16]; int nb = 0, all = profile_procs(prof, b, &nb, 16);
    if (!all) return;
    app_log("profile busy: %d edge processes (%d browser) left from before; waiting", all, nb);
    DWORD t0 = GetTickCount(), killed = 0;
    while ((all = profile_procs(prof, b, &nb, 16)) > 0 && GetTickCount() - t0 < 10000) {
        if (nb && GetTickCount() - t0 > 2000) {
            for (int i = 0; i < nb; i++) { app_log("terminating leftover browser %lu", b[i]); kill_pid(b[i]); }
            killed = GetTickCount();
        }
        if (killed && GetTickCount() - killed > 1500) break;   /* its children: measured to linger up to 7 s */
        Sleep(200);
    }
    if (all) {   /* children that outlived their browser */
        HANDLE sn = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0); PROCESSENTRY32W e = {sizeof e};
        if (sn != INVALID_HANDLE_VALUE) {
            for (BOOL ok = Process32FirstW(sn, &e); ok; ok = Process32NextW(sn, &e))
                if (!_wcsicmp(e.szExeFile, L"msedge.exe") && on_profile(e.th32ProcessID, prof, NULL)) kill_pid(e.th32ProcessID);
            CloseHandle(sn);
        }
        Sleep(300);
    }
    app_log("profile free after %lu ms", GetTickCount() - t0);
}
/* a visible game window of the browser on our profile: brought to the front (a second start of the launcher). 1 = found */
struct fg { DWORD pid; HWND h; };
static BOOL CALLBACK fg_cb(HWND h, LPARAM lp)
{
    struct fg *f = (struct fg *)lp; DWORD p = 0; wchar_t c[64];
    GetWindowThreadProcessId(h, &p);
    if (p == f->pid && IsWindowVisible(h) && GetClassNameW(h, c, 64) && !wcscmp(c, L"Chrome_WidgetWin_1")) { f->h = h; return FALSE; }
    return TRUE;
}
int window_focus(const wchar_t *profile)
{
    DWORD b[16]; int nb = 0;
    profile_procs(profile, b, &nb, 16);
    for (int i = 0; i < nb; i++) {
        struct fg f = {b[i], NULL};
        EnumWindows(fg_cb, (LPARAM)&f);
        if (f.h) { if (IsIconic(f.h)) ShowWindow(f.h, SW_RESTORE); SetForegroundWindow(f.h); return 1; }
    }
    return 0;
}

/* VSync (F10 > Picture "VSync (restart)", app.js; user 2026-11-02). The page draws on requestAnimationFrame, which Edge
 * ties to the monitor; off = Edge started with --disable-gpu-vsync --disable-frame-rate-limit (rAF then runs as fast as
 * the page draws: measured 60 -> ~600 frames/s in the viewer, headless). datasync.txt: "0" = off, anything else or
 * missing = on. Read here when Edge starts, so a change applies at the next start.
 *   GET  /app/vsync          {"on":1,"start":1,"hz":60}  (start = what this window was started with; hz = its monitor's
 *                            refresh, screen_hz: with start 0 app.js caps drawing at 2*hz, user 2026-11-02)
 *   POST /app/vsync?on=0|1   save (temp file + replace); replies like GET */
static int s_vsync_start = 1;
static int vsync_get(void)
{
    wchar_t fp[MAX_PATH]; swprintf(fp, MAX_PATH, L"%lsvsync.txt", s_data);
    FILE *f = _wfopen(fp, L"rb"); if (!f) return 1;
    int c = fgetc(f); fclose(f); return c != '0';
}
static void vsync_put(int on)
{
    wchar_t fp[MAX_PATH], tmp[MAX_PATH]; swprintf(fp, MAX_PATH, L"%lsvsync.txt", s_data); swprintf(tmp, MAX_PATH, L"%lsvsync.txt.tmp", s_data);
    FILE *f = _wfopen(tmp, L"wb"); if (!f) return;
    fputc(on ? '1' : '0', f); fclose(f);
    MoveFileExW(tmp, fp, MOVEFILE_REPLACE_EXISTING);
}
static const wchar_t *vsync_flags(void)
{
    s_vsync_start = vsync_get();
    return s_vsync_start ? L"" : L" --disable-gpu-vsync --disable-frame-rate-limit";
}
static int vsync_http(int post, const char *q, char *js, int cap)
{
    if (post) { const char *o = strstr(q, "on="); if (o) vsync_put(o[3] != '0'); }
    return snprintf(js, cap, "{\"on\":%d,\"start\":%d,\"hz\":%d}", vsync_get(), s_vsync_start, screen_hz());
}

/* Edge mouse gestures (user 2026-11-17: "the final build reacts to mouse browser gestures"): Edge 114+ turns a right-button
 * drag into back / forward / reload / close tab, on by default, also in --app windows, and the game uses the right button.
 * msEdgeMouseGestureSupported + msEdgeMouseGestureDefaultEnabled (feature names in msedge.dll 158) are switched off below. */
/* Opens the game window and waits until it is closed. Returns 0 when Edge is missing. */
int window_run(const wchar_t *profile, const wchar_t *page, int fullscreen)
{
    wchar_t edge[MAX_PATH], cmd[4096];
    if (!find_edge(edge)) return 0;
    /* CalculateNativeWinOcclusion off + --disable-backgrounding-occluded-windows: a covered or unfocused game window stays
     * "visible" to the page, so a VR session keeps drawing while the PC side uses other windows (user 2026-12-08: "the game
     * should stay in vr when switching windows or loses focus") */
    xrrt_apply(s_data);   /* XR_RUNTIME_JSON for Edge's WebXR (SteamVR / Quest Link / WMR), inherited by CreateProcess; sandbox choice */
    swprintf(cmd, 4096,
             L"\"%ls\"%ls%ls --app=\"http://127.0.0.1:%d/%ls\" --user-data-dir=\"%ls\" --no-first-run --no-default-browser-check "
             L"--disable-features=Translate,msEdgeSidebarV2,msHubApps,msEdgeMouseGestureSupported,msEdgeMouseGestureDefaultEnabled,CalculateNativeWinOcclusion --autoplay-policy=no-user-gesture-required "
             L"--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --hide-crash-restore-bubble --auto-accept-this-tab-capture --use-fake-ui-for-media-stream --window-size=1600,900%ls%ls",   /* fake-ui: the media permission without a prompt, so the page sees the sound outputs by name (audiodev.js, F10 > Sound output) */
             edge,
#ifdef GS_TEST_HEADLESS
             L" --headless=new",   /* start-up tests only (app\NOTES.md "Start-up reliability") */
#else
             L"",
#endif
             xrrt_nosandbox() ? L" --no-sandbox --test-type" : L" --test-type",   /* --test-type: no warning bar for the command-line flags; SteamVR shows "Waiting" with the XR sandbox on (xrrt.c) */
             s_port, page, profile, fullscreen || screen_start_fs() ? L" --start-fullscreen" : L"", vsync_flags());   /* borderless (screen.c) */
    app_log("start: port %d", s_port);
    profile_settle(profile);
    for (int attempt = 1; attempt <= 3; attempt++) {
        STARTUPINFOW si = {sizeof si}; PROCESS_INFORMATION pi;
        if (!CreateProcessW(NULL, cmd, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) { app_log("edge start failed %lu", GetLastError()); return 0; }
        CloseHandle(pi.hThread);
        DWORD t0 = GetTickCount(), cur_pid = pi.dwProcessId;
        HANDLE cur = pi.hProcess;
        int held = 0;   /* a browser held the profile for this start */
        app_log("edge %lu started (attempt %d)", cur_pid, attempt);
        for (;;) {
            screen_set_pid(cur_pid);
            HANDLE h[2] = {cur, s_quit};
            /* quit: the page has written its exit save. now=1 (sent by the worker while the browser's leave-page dialog
             * holds the page) closes Edge at once; else the page closes its own window and Edge gets 3 s */
            if (WaitForMultipleObjects(2, h, FALSE, INFINITE) == WAIT_OBJECT_0 + 1) {
                if (WaitForSingleObject(cur, s_quit_now ? 200 : 3000) == WAIT_TIMEOUT) TerminateProcess(cur, 0);
                app_log("quit: edge %lu closed", cur_pid);
                CloseHandle(cur);
                return 1;
            }
            DWORD ec = 0; GetExitCodeProcess(cur, &ec); CloseHandle(cur);
            DWORD up = GetTickCount() - t0;
            app_log("edge %lu exited, code %lu, after %lu ms", cur_pid, ec, up);
            if (ec != 21) held = 1;   /* 21: handed its command line to another browser on the profile */
            /* the browser that holds the profile now: the one it handed over to, or Edge's own relaunch */
            DWORD b[16]; int nb = 0;
            for (int k = 0; k < 8 && !nb; k++) { profile_procs(profile, b, &nb, 16); if (!nb) Sleep(150); }
            if (!nb) { cur = NULL; break; }
            cur = OpenProcess(SYNCHRONIZE | PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, b[0]);
            if (!cur) break;
            cur_pid = b[0]; held = 1;
            app_log("following browser %lu", cur_pid);
        }
        /* gone with no browser left: closed by the player, unless this start never got the profile (code 21 with
         * nothing to hand over to, or out within 4 s) */
        if (held && GetTickCount() - t0 > 4000) return 1;
        if (attempt < 3) { app_log("edge went away without a window; starting it again"); profile_settle(profile); }
    }
    app_log("edge would not start after 3 attempts");
    return 2;
}
