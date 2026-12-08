/* Gun Survivor app: debug logging sessions for playtesters (user 2026-12-07; page side web\dbglog.js).
 *
 * F10 "debug logging" / the = key in the game starts a session: everything goes into <game folder>\debug_info\<session>\
 * (the game folder = the one that holds data\ and "Gun Survivor.exe"). = again stops it and the folder is packed into
 * debug_info\<session>.zip. A session still open when the game window closes (a crash, Alt+F4, the PC shutting down)
 * is packed then; one left unpacked by a launcher that died is packed at the next start.
 *   POST /app/dbg/start?s=<session>   makes the folder, writes system.txt (hardware, Windows, VR runtime); {"ok":1,"dir":"..."}
 *   PUT  /dbg/<session>/<name>[?append=1]   writes (or appends to) a file in the folder: letters, digits, _ - . only
 *   GET  /dbg/<session>/<name>        reads one back (tests)
 *   POST /app/dbg/stop?s=<session>    copies data\launcher.log in, packs the zip in the background; {"ok":1}
 *   GET  /app/dbg/status              {"active":"<session>","zipping":0|1,"zip":"<last zip path>","err":"..."}
 * The zip: Windows' own tar.exe (bsdtar, deflate, zip64), else a stored zip written here (zip64 when a file passes 4 GB).
 */
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#include "server.h"

static wchar_t s_root[MAX_PATH];        /* <game folder>\debug_info */
static wchar_t s_datadir[MAX_PATH];     /* data\ (launcher.log) */
static char s_active[96];               /* the open session, "" = none */
static char s_lastzip[MAX_PATH * 3], s_err[256];
static volatile LONG s_zipping;
static CRITICAL_SECTION s_cs;

static int dname_ok(const char *n)
{
    if (!*n || strlen(n) > 90 || n[0] == '.') return 0;
    for (const char *c = n; *c; c++)
        if (!((*c >= 'a' && *c <= 'z') || (*c >= 'A' && *c <= 'Z') || (*c >= '0' && *c <= '9') || *c == '_' || *c == '-' || *c == '.')) return 0;
    return 1;
}

static void dreply(SOCKET s, int code, const char *type, const char *body, int n)
{
    char h[256];
    int k = snprintf(h, sizeof h, "HTTP/1.1 %d %s\r\nContent-Type: %s\r\nContent-Length: %d\r\nCache-Control: no-store\r\n\r\n",
                     code, code == 200 ? "OK" : code == 404 ? "Not Found" : code == 403 ? "Forbidden" : "Error", type, n);
    send(s, h, k, 0);
    for (int o = 0; o < n;) { int w = send(s, body + o, n - o, 0); if (w <= 0) break; o += w; }
}

static void sess_dir(const char *sess, wchar_t *out)
{
    wchar_t w[96]; MultiByteToWideChar(CP_UTF8, 0, sess, -1, w, 96);
    swprintf(out, MAX_PATH, L"%ls\\%ls", s_root, w);
}

/* ---- system.txt ---- */
static void reg_str(HKEY root, const wchar_t *key, const wchar_t *val, char *out, int cap)
{
    wchar_t b[512]; DWORD n = sizeof b; out[0] = 0;
    if (RegGetValueW(root, key, val, RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ, NULL, b, &n) == ERROR_SUCCESS)
        WideCharToMultiByte(CP_UTF8, 0, b, -1, out, cap, NULL, NULL);
}
static unsigned long long reg_q(HKEY root, const wchar_t *key, const wchar_t *val)
{
    unsigned long long q = 0; DWORD n = sizeof q;
    if (RegGetValueW(root, key, val, RRF_RT_REG_QWORD | RRF_RT_REG_DWORD | RRF_RT_REG_BINARY, NULL, &q, &n) == ERROR_SUCCESS)
        return n == 4 ? (q & 0xFFFFFFFFULL) : q;
    return 0;
}
typedef LONG (WINAPI *rgv_fn)(PRTL_OSVERSIONINFOW);

static void write_system(FILE *f)
{
    SYSTEMTIME t; GetLocalTime(&t);
    char a[512], b[512];
    fprintf(f, "Gun Survivor debug session\r\nstarted %04d-%02d-%02d %02d:%02d:%02d (local time)\r\n", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond);
    TIME_ZONE_INFORMATION tz; GetTimeZoneInformation(&tz); fprintf(f, "UTC offset %+ld min\r\n", -tz.Bias);
    wchar_t exe[MAX_PATH]; GetModuleFileNameW(NULL, exe, MAX_PATH); WideCharToMultiByte(CP_UTF8, 0, exe, -1, a, sizeof a, NULL, NULL);
    fprintf(f, "launcher %s\r\n", a);
    WIN32_FILE_ATTRIBUTE_DATA fa;
    if (GetFileAttributesExW(exe, GetFileExInfoStandard, &fa)) { SYSTEMTIME u; FileTimeToSystemTime(&fa.ftLastWriteTime, &u);
        fprintf(f, "launcher built %04d-%02d-%02d %02d:%02d UTC, %lu bytes\r\n", u.wYear, u.wMonth, u.wDay, u.wHour, u.wMinute, fa.nFileSizeLow); }

    fprintf(f, "\r\n[Windows]\r\n");
    RTL_OSVERSIONINFOW v = {sizeof v};
    rgv_fn rgv = (rgv_fn)(void *)GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion");
    if (rgv) rgv(&v);
    const wchar_t *CV = L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion";
    reg_str(HKEY_LOCAL_MACHINE, CV, L"ProductName", a, sizeof a); reg_str(HKEY_LOCAL_MACHINE, CV, L"DisplayVersion", b, sizeof b);
    fprintf(f, "%s %s (NT %lu.%lu build %lu.%llu)%s\r\n", a, b, v.dwMajorVersion, v.dwMinorVersion, v.dwBuildNumber,
            reg_q(HKEY_LOCAL_MACHINE, CV, L"UBR"), v.dwBuildNumber >= 22000 ? " = Windows 11" : "");
    reg_str(HKEY_LOCAL_MACHINE, CV, L"EditionID", a, sizeof a); fprintf(f, "edition %s\r\n", a);
    BOOL wow = FALSE; IsWow64Process(GetCurrentProcess(), &wow);
    SYSTEM_INFO si; GetNativeSystemInfo(&si);
    fprintf(f, "architecture %s\r\n", si.wProcessorArchitecture == PROCESSOR_ARCHITECTURE_AMD64 ? "x64" : si.wProcessorArchitecture == 12 ? "ARM64" : "other");
    GetUserDefaultLocaleName((LPWSTR)b, 85); WideCharToMultiByte(CP_UTF8, 0, (LPWSTR)b, -1, a, sizeof a, NULL, NULL); fprintf(f, "locale %s\r\n", a);
    fprintf(f, "uptime %llu min\r\n", GetTickCount64() / 60000ULL);

    fprintf(f, "\r\n[CPU]\r\n");
    reg_str(HKEY_LOCAL_MACHINE, L"HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0", L"ProcessorNameString", a, sizeof a);
    fprintf(f, "%s\r\n", a);
    fprintf(f, "logical processors %lu, ~%llu MHz\r\n", GetActiveProcessorCount(0xFFFF),
            reg_q(HKEY_LOCAL_MACHINE, L"HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0", L"~MHz"));

    fprintf(f, "\r\n[Memory]\r\n");
    MEMORYSTATUSEX m = {sizeof m}; GlobalMemoryStatusEx(&m);
    fprintf(f, "RAM %.1f GB, free %.1f GB (%lu%% in use); page file free %.1f GB\r\n", m.ullTotalPhys / 1073741824.0, m.ullAvailPhys / 1073741824.0,
            m.dwMemoryLoad, m.ullAvailPageFile / 1073741824.0);

    fprintf(f, "\r\n[GPU drivers]\r\n");
    const wchar_t *CLS = L"SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}";
    for (int i = 0; i < 16; i++) {
        wchar_t k[300]; swprintf(k, 300, L"%ls\\%04d", CLS, i);
        reg_str(HKEY_LOCAL_MACHINE, k, L"DriverDesc", a, sizeof a); if (!a[0]) continue;
        char dv[96], dd[96]; reg_str(HKEY_LOCAL_MACHINE, k, L"DriverVersion", dv, sizeof dv); reg_str(HKEY_LOCAL_MACHINE, k, L"DriverDate", dd, sizeof dd);
        unsigned long long mem = reg_q(HKEY_LOCAL_MACHINE, k, L"HardwareInformation.qwMemorySize");
        if (!mem) mem = reg_q(HKEY_LOCAL_MACHINE, k, L"HardwareInformation.MemorySize");
        fprintf(f, "%s, driver %s (%s), video memory %.1f GB\r\n", a, dv, dd, mem / 1073741824.0);
    }

    fprintf(f, "\r\n[Displays]\r\n");
    DISPLAY_DEVICEW dd = {sizeof dd};
    for (DWORD i = 0; EnumDisplayDevicesW(NULL, i, &dd, 0); i++, dd.cb = sizeof dd) {
        if (!(dd.StateFlags & DISPLAY_DEVICE_ATTACHED_TO_DESKTOP)) continue;
        DEVMODEW dm = {0}; dm.dmSize = sizeof dm;
        EnumDisplaySettingsW(dd.DeviceName, ENUM_CURRENT_SETTINGS, &dm);
        WideCharToMultiByte(CP_UTF8, 0, dd.DeviceString, -1, a, sizeof a, NULL, NULL);
        DISPLAY_DEVICEW mon = {sizeof mon}; char mn[200] = "";
        if (EnumDisplayDevicesW(dd.DeviceName, 0, &mon, 0)) WideCharToMultiByte(CP_UTF8, 0, mon.DeviceString, -1, mn, sizeof mn, NULL, NULL);
        fprintf(f, "%lux%lu @ %lu Hz, %lu bpp, at %ld,%ld%s - %s (%s)\r\n", dm.dmPelsWidth, dm.dmPelsHeight, dm.dmDisplayFrequency, dm.dmBitsPerPel,
                dm.dmPosition.x, dm.dmPosition.y, (dd.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE) ? ", primary" : "", a, mn);
    }
    HDC dc = GetDC(NULL); fprintf(f, "system DPI %d\r\n", GetDeviceCaps(dc, LOGPIXELSX)); ReleaseDC(NULL, dc);

    fprintf(f, "\r\n[VR]\r\n");
    reg_str(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Khronos\\OpenXR\\1", L"ActiveRuntime", a, sizeof a);
    fprintf(f, "OpenXR active runtime: %s\r\n", a[0] ? a : "(none)");

    fprintf(f, "\r\n[Disk]\r\n");
    ULARGE_INTEGER fr, tot; if (GetDiskFreeSpaceExW(s_root, &fr, &tot, NULL)) fprintf(f, "game drive free %.1f GB of %.1f GB\r\n", fr.QuadPart / 1073741824.0, tot.QuadPart / 1073741824.0);
    SYSTEM_POWER_STATUS ps; if (GetSystemPowerStatus(&ps)) fprintf(f, "power: %s, battery %d%%\r\n", ps.ACLineStatus == 1 ? "mains" : ps.ACLineStatus == 0 ? "battery" : "unknown", ps.BatteryLifePercent == 255 ? -1 : ps.BatteryLifePercent);
    fprintf(f, "\r\n(the page adds browser.json: Edge version, WebGL renderer, screen, gamepads, options)\r\n");
}

/* ---- files ---- */
static int write_file(const wchar_t *fp, const char *data, long long len, int append)
{
    HANDLE f = CreateFileW(fp, append ? FILE_APPEND_DATA : GENERIC_WRITE, FILE_SHARE_READ, NULL, append ? OPEN_ALWAYS : CREATE_ALWAYS, 0, NULL);
    if (f == INVALID_HANDLE_VALUE) return 0;
    DWORD wr = 0; int ok = 1;
    for (long long o = 0; o < len && ok; o += wr) ok = WriteFile(f, data + o, (DWORD)(len - o > (1 << 30) ? (1 << 30) : len - o), &wr, NULL) && wr;
    FlushFileBuffers(f); CloseHandle(f);
    return ok;
}

/* ---- the zip ---- */
static unsigned crc_tab[256];
static void crc_init(void) { for (unsigned i = 0; i < 256; i++) { unsigned c = i; for (int k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320u ^ (c >> 1) : c >> 1; crc_tab[i] = c; } }
static unsigned crc_up(unsigned c, const unsigned char *p, size_t n) { c = ~c; while (n--) c = crc_tab[(c ^ *p++) & 0xFF] ^ (c >> 8); return ~c; }
static void put16(unsigned char *p, unsigned v) { p[0] = v; p[1] = v >> 8; }
static void put32(unsigned char *p, unsigned v) { p[0] = v; p[1] = v >> 8; p[2] = v >> 16; p[3] = v >> 24; }
static void put64(unsigned char *p, unsigned long long v) { put32(p, (unsigned)v); put32(p + 4, (unsigned)(v >> 32)); }

typedef struct { char name[200]; unsigned crc; unsigned long long size, off; unsigned short time, date; } zent;

/* stored (no compression) zip of every file in dir; zip64 records only where a size or offset passes 4 GB */
static int zip_store(const wchar_t *dir, const wchar_t *out)
{
    crc_init();
    wchar_t pat[MAX_PATH], fp[MAX_PATH]; WIN32_FIND_DATAW fd;
    swprintf(pat, MAX_PATH, L"%ls\\*", dir);
    HANDLE h = FindFirstFileW(pat, &fd); if (h == INVALID_HANDLE_VALUE) return 0;
    FILE *z = _wfopen(out, L"wb"); if (!z) { FindClose(h); return 0; }
    zent *E = calloc(4096, sizeof *E); int n = 0, ok = 1;
    unsigned char *buf = malloc(1 << 20);
    do {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        if (n >= 4096) break;
        zent *e = &E[n];
        WideCharToMultiByte(CP_UTF8, 0, fd.cFileName, -1, e->name, sizeof e->name, NULL, NULL);
        e->size = ((unsigned long long)fd.nFileSizeHigh << 32) | fd.nFileSizeLow;
        FILETIME lt; FileTimeToLocalFileTime(&fd.ftLastWriteTime, &lt); FileTimeToDosDateTime(&lt, &e->date, &e->time);
        e->off = (unsigned long long)_ftelli64(z);
        int big = e->size >= 0xFFFFFFFFULL, nl = (int)strlen(e->name);
        unsigned char lh[30 + 20]; memset(lh, 0, sizeof lh);
        put32(lh, 0x04034b50); put16(lh + 4, big ? 45 : 20); put16(lh + 6, 0x0800); put16(lh + 8, 0);
        put16(lh + 10, e->time); put16(lh + 12, e->date);
        put32(lh + 18, big ? 0xFFFFFFFFu : (unsigned)e->size); put32(lh + 22, big ? 0xFFFFFFFFu : (unsigned)e->size);
        put16(lh + 26, nl); put16(lh + 28, big ? 20 : 0);
        fwrite(lh, 1, 30, z); fwrite(e->name, 1, nl, z);
        if (big) { unsigned char x[20]; put16(x, 1); put16(x + 2, 16); put64(x + 4, e->size); put64(x + 12, e->size); fwrite(x, 1, 20, z); }
        swprintf(fp, MAX_PATH, L"%ls\\%ls", dir, fd.cFileName);
        FILE *in = _wfopen(fp, L"rb"); unsigned crc = 0; unsigned long long got = 0;
        if (in) { size_t k; while ((k = fread(buf, 1, 1 << 20, in)) > 0) { crc = crc_up(crc, buf, k); fwrite(buf, 1, k, z); got += k; } fclose(in); }
        if (got != e->size) { ok = 0; break; }   /* a file still being written: try again later */
        e->crc = crc;
        long long end = _ftelli64(z); _fseeki64(z, (long long)e->off + 14, SEEK_SET);
        unsigned char c4[4]; put32(c4, crc); fwrite(c4, 1, 4, z); _fseeki64(z, end, SEEK_SET);
        n++;
    } while (FindNextFileW(h, &fd));
    FindClose(h); free(buf);
    if (ok) {
        unsigned long long cd = (unsigned long long)_ftelli64(z);
        for (int i = 0; i < n; i++) {
            zent *e = &E[i]; int nl = (int)strlen(e->name);
            int bs = e->size >= 0xFFFFFFFFULL, bo = e->off >= 0xFFFFFFFFULL, xl = (bs ? 16 : 0) + (bo ? 8 : 0);
            unsigned char c[46]; memset(c, 0, sizeof c);
            put32(c, 0x02014b50); put16(c + 4, 0x0300 | 45); put16(c + 6, xl ? 45 : 20); put16(c + 8, 0x0800);
            put16(c + 12, e->time); put16(c + 14, e->date); put32(c + 16, e->crc);
            put32(c + 20, bs ? 0xFFFFFFFFu : (unsigned)e->size); put32(c + 24, bs ? 0xFFFFFFFFu : (unsigned)e->size);
            put16(c + 28, nl); put16(c + 30, xl ? xl + 4 : 0); put32(c + 42, bo ? 0xFFFFFFFFu : (unsigned)e->off);
            fwrite(c, 1, 46, z); fwrite(e->name, 1, nl, z);
            if (xl) { unsigned char x[28]; int k = 4; put16(x, 1); put16(x + 2, xl); if (bs) { put64(x + k, e->size); put64(x + k + 8, e->size); k += 16; } if (bo) { put64(x + k, e->off); k += 8; } fwrite(x, 1, k, z); }
        }
        unsigned long long ce = (unsigned long long)_ftelli64(z), cl = ce - cd;
        int z64 = cd >= 0xFFFFFFFFULL || ce >= 0xFFFFFFFFULL;
        if (z64) {
            unsigned char r[56], l[20]; memset(r, 0, sizeof r); memset(l, 0, sizeof l);
            put32(r, 0x06064b50); put64(r + 4, 44); put16(r + 12, 45); put16(r + 14, 45); put64(r + 24, n); put64(r + 32, n); put64(r + 40, cl); put64(r + 48, cd);
            put32(l, 0x07064b50); put64(l + 8, ce); put32(l + 16, 1);
            fwrite(r, 1, 56, z); fwrite(l, 1, 20, z);
        }
        unsigned char e[22]; memset(e, 0, sizeof e);
        put32(e, 0x06054b50); put16(e + 8, n); put16(e + 10, n); put32(e + 12, z64 ? 0xFFFFFFFFu : (unsigned)cl); put32(e + 16, z64 ? 0xFFFFFFFFu : (unsigned)cd);
        fwrite(e, 1, 22, z);
    }
    ok = ok && !ferror(z);
    fclose(z); free(E);
    if (!ok) DeleteFileW(out);
    return ok;
}

/* tar.exe (Windows 10 1803+): --format zip (deflate, zip64); NOT -a: it picks the format from the name, and the
 * name is .zip.tmp (tested 2026-12-07: -a wrote a tar) */
static int zip_tar(const wchar_t *dir, const wchar_t *name, const wchar_t *out)
{
    wchar_t tar[MAX_PATH], cl[3 * MAX_PATH + 64];
    GetSystemDirectoryW(tar, MAX_PATH); wcscat(tar, L"\\tar.exe");
    if (GetFileAttributesW(tar) == INVALID_FILE_ATTRIBUTES) return 0;
    swprintf(cl, 3 * MAX_PATH + 64, L"\"%ls\" --format zip -c -f \"%ls\" -C \"%ls\" \"%ls\"", tar, out, s_root, name);
    STARTUPINFOW si = {sizeof si}; PROCESS_INFORMATION pi;
    if (!CreateProcessW(tar, cl, NULL, NULL, FALSE, CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS, NULL, s_root, &si, &pi)) return 0;
    CloseHandle(pi.hThread);
    DWORD ec = 1;
    if (WaitForSingleObject(pi.hProcess, 30 * 60 * 1000) == WAIT_OBJECT_0) GetExitCodeProcess(pi.hProcess, &ec); else TerminateProcess(pi.hProcess, 1);
    CloseHandle(pi.hProcess);
    (void)dir;
    if (ec) DeleteFileW(out);
    return ec == 0;
}

static int pack(const char *sess)
{
    wchar_t dir[MAX_PATH], out[MAX_PATH], tmp[MAX_PATH], wn[96], lg[MAX_PATH], lgd[MAX_PATH];
    sess_dir(sess, dir); MultiByteToWideChar(CP_UTF8, 0, sess, -1, wn, 96);
    if (GetFileAttributesW(dir) == INVALID_FILE_ATTRIBUTES) return 0;
    swprintf(lg, MAX_PATH, L"%lslauncher.log", s_datadir); swprintf(lgd, MAX_PATH, L"%ls\\launcher.log", dir);
    CopyFileW(lg, lgd, FALSE);
    swprintf(out, MAX_PATH, L"%ls\\%ls.zip", s_root, wn); swprintf(tmp, MAX_PATH, L"%ls\\%ls.zip.tmp", s_root, wn);
    DeleteFileW(tmp);
    int ok = !GetEnvironmentVariableW(L"GS_DBG_STORE", NULL, 0) && zip_tar(dir, wn, tmp);   /* GS_DBG_STORE set: test the fallback */
    if (!ok) ok = zip_store(dir, tmp);
    if (ok) ok = MoveFileExW(tmp, out, MOVEFILE_REPLACE_EXISTING);
    EnterCriticalSection(&s_cs);
    if (ok) { WideCharToMultiByte(CP_UTF8, 0, out, -1, s_lastzip, sizeof s_lastzip, NULL, NULL); s_err[0] = 0; }
    else snprintf(s_err, sizeof s_err, "packing %s failed", sess);
    LeaveCriticalSection(&s_cs);
    app_log("debug session %s packed: %s", sess, ok ? "ok" : "FAILED");
    return ok;
}

static DWORD WINAPI pack_thread(LPVOID arg)
{
    char *sess = arg; pack(sess); free(sess);
    InterlockedExchange(&s_zipping, 0);
    return 0;
}

/* folders left without their zip (a launcher that died with a session open) */
static DWORD WINAPI orphan_thread(LPVOID arg)
{
    (void)arg;
    wchar_t pat[MAX_PATH], z[MAX_PATH]; WIN32_FIND_DATAW fd;
    swprintf(pat, MAX_PATH, L"%ls\\dbg_*", s_root);
    HANDLE h = FindFirstFileW(pat, &fd); if (h == INVALID_HANDLE_VALUE) { InterlockedExchange(&s_zipping, 0); return 0; }
    char list[64][96]; int n = 0;
    do {
        if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) continue;
        swprintf(z, MAX_PATH, L"%ls\\%ls.zip", s_root, fd.cFileName);
        if (GetFileAttributesW(z) != INVALID_FILE_ATTRIBUTES || n >= 64) continue;
        WideCharToMultiByte(CP_UTF8, 0, fd.cFileName, -1, list[n], 96, NULL, NULL);
        if (dname_ok(list[n])) n++;
    } while (FindNextFileW(h, &fd));
    FindClose(h);
    for (int i = 0; i < n; i++) {
        wchar_t note[MAX_PATH], wn[96]; MultiByteToWideChar(CP_UTF8, 0, list[i], -1, wn, 96);
        swprintf(note, MAX_PATH, L"%ls\\%ls\\session_end.txt", s_root, wn);
        const char *t = "The session was not stopped with = : the game or the launcher ended while it was recording.\r\nPacked at the next start of Gun Survivor.\r\n";
        if (GetFileAttributesW(note) == INVALID_FILE_ATTRIBUTES) write_file(note, t, (long long)strlen(t), 0);
        pack(list[i]);
    }
    InterlockedExchange(&s_zipping, 0);
    return 0;
}

void dbg_init(const wchar_t *data_dir)
{
    InitializeCriticalSection(&s_cs);
    swprintf(s_datadir, MAX_PATH, L"%ls\\", data_dir);
    wchar_t p[MAX_PATH]; wcsncpy(p, data_dir, MAX_PATH - 1); p[MAX_PATH - 1] = 0;
    size_t n = wcslen(p); while (n && (p[n - 1] == L'\\' || p[n - 1] == L'/')) p[--n] = 0;
    for (wchar_t *c = p; *c; c++) if (*c == L'/') *c = L'\\';
    wchar_t *s = wcsrchr(p, L'\\'); if (s) *s = 0;
    swprintf(s_root, MAX_PATH, L"%ls\\debug_info", p);
    if (GetFileAttributesW(s_root) != INVALID_FILE_ATTRIBUTES) {
        InterlockedExchange(&s_zipping, 1);
        CloseHandle(CreateThread(NULL, 0, orphan_thread, NULL, 0, NULL));
    }
}

/* the game window closed: a session still open is packed now (the launcher waits for it) */
void dbg_finish(void)
{
    if (!s_root[0]) return;
    char sess[96];
    EnterCriticalSection(&s_cs); strcpy(sess, s_active); s_active[0] = 0; LeaveCriticalSection(&s_cs);
    for (int k = 0; k < 600 && s_zipping; k++) Sleep(100);
    if (!sess[0]) return;
    wchar_t dir[MAX_PATH], note[MAX_PATH]; sess_dir(sess, dir); swprintf(note, MAX_PATH, L"%ls\\session_end.txt", dir);
    const char *t = "The session was not stopped with = : the game window closed while it was recording (quit, crash, or Windows shutting down).\r\n";
    write_file(note, t, (long long)strlen(t), 0);
    pack(sess);
}

/* 1 = handled (the reply is sent; the body, if any, read whole) */
int dbg_http(SOCKET s, const char *meth, char *url, const char *body, long long have, long long clen)
{
    char *q = strchr(url, '?');
    if (!strncmp(url, "/app/dbg/", 9)) {
        const char *v = url + 9; char js[MAX_PATH * 3 + 400]; int n;
        char sess[96] = "";
        if (q) { const char *p = strstr(q, "s="); if (p) { int i = 0; p += 2; while (*p && *p != '&' && i < 95) sess[i++] = *p++; sess[i] = 0; } }
        if (!strcmp(meth, "POST") && !strncmp(v, "start", 5)) {
            if (!dname_ok(sess) || strncmp(sess, "dbg_", 4)) { dreply(s, 403, "text/plain", "no", 2); return 1; }
            CreateDirectoryW(s_root, NULL);
            wchar_t dir[MAX_PATH], fp[MAX_PATH]; sess_dir(sess, dir); CreateDirectoryW(dir, NULL);
            swprintf(fp, MAX_PATH, L"%ls\\system.txt", dir);
            FILE *f = _wfopen(fp, L"wb"); if (f) { write_system(f); fclose(f); }
            EnterCriticalSection(&s_cs); strcpy(s_active, sess); LeaveCriticalSection(&s_cs);
            app_log("debug session %s started", sess);
            char d8[MAX_PATH * 3]; WideCharToMultiByte(CP_UTF8, 0, dir, -1, d8, sizeof d8, NULL, NULL);
            for (char *c = d8; *c; c++) if (*c == '\\') *c = '/';
            n = snprintf(js, sizeof js, "{\"ok\":%d,\"dir\":\"%s\"}", f != NULL, d8);
            dreply(s, 200, "application/json", js, n); return 1;
        }
        if (!strcmp(meth, "POST") && !strncmp(v, "stop", 4)) {
            if (!dname_ok(sess)) { dreply(s, 403, "text/plain", "no", 2); return 1; }
            EnterCriticalSection(&s_cs); if (!strcmp(s_active, sess)) s_active[0] = 0; LeaveCriticalSection(&s_cs);
            for (int k = 0; k < 600 && s_zipping; k++) Sleep(100);
            InterlockedExchange(&s_zipping, 1);
            char *a = _strdup(sess);
            CloseHandle(CreateThread(NULL, 0, pack_thread, a, 0, NULL));
            dreply(s, 200, "application/json", "{\"ok\":1}", 8); return 1;
        }
        if (!strcmp(meth, "GET") && !strncmp(v, "status", 6)) {
            char lz[MAX_PATH * 3]; EnterCriticalSection(&s_cs); strcpy(lz, s_lastzip);
            for (char *c = lz; *c; c++) if (*c == '\\') *c = '/';
            n = snprintf(js, sizeof js, "{\"active\":\"%s\",\"zipping\":%ld,\"zip\":\"%s\",\"err\":\"%s\"}", s_active, s_zipping, lz, s_err);
            LeaveCriticalSection(&s_cs);
            dreply(s, 200, "application/json", js, n); return 1;
        }
        dreply(s, 404, "text/plain", "not found", 9); return 1;
    }
    if (!strncmp(url, "/dbg/", 5)) {
        if (q) *q = 0;
        char sess[96], *sl = strchr(url + 5, '/');
        if (!sl || sl - (url + 5) >= 96) { dreply(s, 403, "text/plain", "no", 2); return 1; }
        memcpy(sess, url + 5, sl - (url + 5)); sess[sl - (url + 5)] = 0;
        const char *name = sl + 1;
        if (!dname_ok(sess) || strncmp(sess, "dbg_", 4) || !dname_ok(name)) { dreply(s, 403, "text/plain", "no", 2); return 1; }
        wchar_t dir[MAX_PATH], fp[MAX_PATH], wn[128]; sess_dir(sess, dir);
        MultiByteToWideChar(CP_UTF8, 0, name, -1, wn, 128); swprintf(fp, MAX_PATH, L"%ls\\%ls", dir, wn);
        if (!strcmp(meth, "PUT")) {
            if (clen < 0 || clen > (256LL << 20)) { dreply(s, 403, "text/plain", "too big", 7); return 1; }
            char *data = malloc((size_t)clen + 1);
            if (!data) { dreply(s, 500, "text/plain", "memory", 6); return 1; }
            memcpy(data, body, (size_t)have);
            while (have < clen) { int k = recv(s, data + have, (int)(clen - have > (1 << 20) ? (1 << 20) : clen - have), 0); if (k <= 0) { free(data); return 1; } have += k; }
            CreateDirectoryW(s_root, NULL); CreateDirectoryW(dir, NULL);
            int ok = write_file(fp, data, clen, q && strstr(q + 1, "append=1") != NULL);
            free(data);
            if (ok) dreply(s, 200, "application/json", "{\"ok\":true}", 11); else dreply(s, 500, "text/plain", "write failed", 12);
            return 1;
        }
        if (!strcmp(meth, "GET")) {
            HANDLE f = CreateFileW(fp, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
            if (f == INVALID_HANDLE_VALUE) { dreply(s, 404, "text/plain", "not found", 9); return 1; }
            LARGE_INTEGER sz; GetFileSizeEx(f, &sz);
            int n = sz.QuadPart > (64 << 20) ? (64 << 20) : (int)sz.QuadPart;
            char *b = malloc(n + 1); DWORD rd = 0; ReadFile(f, b, n, &rd, NULL); CloseHandle(f);
            dreply(s, 200, "application/octet-stream", b, (int)rd); free(b);
            return 1;
        }
        dreply(s, 403, "text/plain", "no", 2); return 1;
    }
    return 0;
}
