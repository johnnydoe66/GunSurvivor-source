/* Gun Survivor app - the front door ("Gun Survivor.exe").
 *
 * The game is the web game mode of the RE Survivor viewer (re-tyrant/viewer: the MIPS VM worker + the three.js
 * re-render with every enhancement), served by this exe (server.c) to an Edge --app window with its own profile.
 *
 * First run: asks for the player's own Biohazard Gun Survivor (Japan, SLPS-02553) disc image (.cue or .bin), checks it
 * is the known Redump dump (size + SHA-1), copies it into <app>\data\disc\, then runs the import steps
 * (import\steps.txt: everything the game reads that is made from the disc - the boot state, rooms, models, sound),
 * puts a "Gun Survivor" shortcut on the desktop and starts the game. A step that finished is not run again
 * (data\steps\<n>.ok), so an interrupted import resumes.
 * Every later run: server + window straight away.
 *   /import-test <image> [/eu <image>] [/re2 <image>] [/demo <image>]   the whole import with no windows and no game (outcome in
 *                          import_test.txt); on a copy that is already imported only the steps not done yet run
 *   /add-re2               offer the optional RE2 disc again (it is also offered once on the first start after an update)
 *   /add-demo              the same for the optional Gun Survivor demo disc (beta crash site 7/4, theatre slideshow, beta documents, trailer)
 *                          (asked again by itself when an import lacks any file of pipeline\re-tyrant\demo74_outputs.json)
 *   /demo-check            no windows: write to import_test.txt whether the demo disc would be offered now
 *   /fullscreen            start the window full screen
 *   /pick-disc             choose the disc image again (the start screen's "SELECT YOUR GAME COPY" restarts the
 *                          launcher with it); cancelled with a good disc in place, the game starts as before
 * No game data ships with the app; the disc image is the player's.
 */
#define WIN32_LEAN_AND_MEAN
#define COBJMACROS
#include <windows.h>
#include <commdlg.h>
#include <commctrl.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <bcrypt.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>
#include <wctype.h>
#include "server.h"

#define APP_NAME   L"Gun Survivor"
#define DISC_DIR   L"data\\disc"
#define DISC_BIN   L"Biohazard - Gun Survivor (Japan).bin"
#define DISC_CUE   L"Biohazard - Gun Survivor (Japan).cue"
#define OK_MARK    L"data\\disc\\verified.txt"
#define DONE_MARK  L"data\\import_done.txt"
/* Redump: Biohazard - Gun Survivor (Japan), one MODE2/2352 data track (re-recomp game.toml [prepare_disc]) */
static const unsigned long long DISC_SIZE = 419455680ULL;
static const char *DISC_SHA1 = "2e43b4a7094e4df0e909695b235ccab4ba4a400e";
/* optional: Resident Evil Survivor (Europe, SLES-02732), the source of the original English text and fonts. Not copied:
 * its path goes into data\eu\source.txt and the [EU] steps read it from there. */
static const unsigned long long EU_SIZE = 425693184ULL;
static const char *EU_SHA1 = "833d8a18b6f7963755ac4e4eb12fe70a106af0cf";
/* or the Russian fan translation built on that disc ("Resident Evil - Survivor (Europe_RUS).bin"): measured 2026-12-03,
 * 94 of its 120 files are the EU disc's own and the 26 others keep their sizes and places (text, font, textures, menu
 * pictures, subtitled movies), so the same [EU] steps read Russian from it. data\eu\lang.txt says which one it is. */
static const unsigned long long RU_SIZE = 425434464ULL;
static const char *RU_SHA1 = "aff724ffb41fe6ae191a14d8bfac918281ca465c";
#define EU_LANG    L"data\\eu\\lang.txt"
/* One disc is enough (user 2026-12-03): the player may pick the EU disc or the Russian one INSTEAD of the Japanese one.
 * The game runs the Japanese executable, so the Japanese disc's layout is rebuilt from theirs (pipeline\re-tyrant\
 * gs_rebuild.py with import\jp_from_eu.rcp / jp_from_ru.rcp, 217 / 291 KB: every sector is copied from their disc
 * except about 1000-1300 sectors of code and data, rebuilt from a zstd delta against their own file of the same name).
 * The result equals the JP disc everywhere except inside the 7 movies (their own pictures; the game VM never reads a
 * movie), so it has its own known SHA-1 per source disc. Their disc then is also the language disc (%EU%), and
 * data\disc\base.txt names it (%SRC%: the movies are converted from it, not from the rebuilt image). */
static const char *EU_JP_SHA1 = "46d67e111852c21e65426192824449ab7c8fb277";
static const char *RU_JP_SHA1 = "9d4d8eb4dcd712fb0ab0004b1e972b886f53a81e";
#define BASE_FILE  L"data\\disc\\base.txt"
static wchar_t g_base[MAX_PATH];                  /* the EU/RU .bin the JP layout was built from, or empty */
#define EU_SOURCE  L"data\\eu\\source.txt"
#define EU_ASKED   L"data\\eu\\asked.txt"
static wchar_t g_eu[MAX_PATH];                    /* the EU .bin, or empty */
/* optional: Resident Evil 2 Dual Shock Ver. (USA) disc 1 (Leon, SLUS-00748), the source of the over-the-shoulder gore
 * mod's blood sprites, sounds and torn-arm pieces. Not copied: its path goes into data\re2\source.txt. No whole-image
 * hash (patched copies of it give the same files): the boot line is checked here, and the "[RE2] " step
 * (pipeline\re-tyrant\gs_re2gore.py) checks every file it makes against the set tested in the game and writes nothing
 * otherwise (exit 3, reason in data\re2\result.txt). A failed [RE2] step only warns: the game runs without the gore. */
#define RE2_BOOT   "SLUS_007.48"
#define RE2_SOURCE L"data\\re2\\source.txt"
#define RE2_ASKED  L"data\\re2\\asked.txt"
#define RE2_RESULT L"data\\re2\\result.txt"
static wchar_t g_re2[MAX_PATH];                   /* the RE2 .bin, or empty */
/* optional: the Gun Survivor demo disc (Rescue Shot Bubibo & Biohazard Gun Survivor GunCon Taiou Shooting Taikenban,
 * Japan, SLPM-80522), the source of the beta content "beta crash site (7/4)" (its own 7/4 room with the beta helicopter)
 * and "theatre slideshow" (the Movie Theater screen pictures of its STGBG9 room 10).
 * Same pattern as RE2: not copied, path in data\demo\source.txt, boot line checked here, the "[DEMO] " step
 * (pipeline\re-tyrant\gs_demo74.py) checks every file it makes (exit 3 + data\demo\result.txt otherwise), and a
 * failure only warns: 7/4 and the theatre screen stay retail. */
#define DEMO_BOOT   "SLPM_805.22"
#define DEMO_SOURCE L"data\\demo\\source.txt"
#define DEMO_ASKED  L"data\\demo\\asked.txt"
#define DEMO_RESULT L"data\\demo\\result.txt"
static wchar_t g_demo[MAX_PATH];                  /* the demo disc .bin, or empty */
static int g_demo_probe, g_demo_asks;             /* /demo-check */

static wchar_t g_root[MAX_PATH];                  /* the folder this exe is in */
static HWND g_win, g_text, g_bar;

static void path(wchar_t *out, const wchar_t *rel) { swprintf(out, MAX_PATH, L"%ls\\%ls", g_root, rel); }
static int exists(const wchar_t *p) { return GetFileAttributesW(p) != INVALID_FILE_ATTRIBUTES; }
static int g_quiet;
static void qlog(const wchar_t *msg) {
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\import_test.txt", g_root);
    FILE *f = _wfopen(p, L"ab"); if (f) { fprintf(f, "%ls\r\n", msg); fclose(f); }
}
static void fail(const wchar_t *msg) { if (g_quiet) qlog(msg); else MessageBoxW(g_win, msg, APP_NAME, MB_ICONERROR); }

/* a small window with a line of text and a progress bar */
static void progress_open(void) {
    if (g_quiet || g_win) return;
    INITCOMMONCONTROLSEX ic = {sizeof ic, ICC_PROGRESS_CLASS}; InitCommonControlsEx(&ic);
    g_win = CreateWindowExW(WS_EX_TOOLWINDOW, L"STATIC", APP_NAME, WS_POPUP | WS_CAPTION | WS_VISIBLE | SS_LEFT,
        (GetSystemMetrics(SM_CXSCREEN) - 520) / 2, (GetSystemMetrics(SM_CYSCREEN) - 120) / 2, 520, 120, NULL, NULL, NULL, NULL);
    g_text = CreateWindowExW(0, L"STATIC", L"", WS_CHILD | WS_VISIBLE, 16, 12, 480, 20, g_win, NULL, NULL, NULL);
    g_bar = CreateWindowExW(0, PROGRESS_CLASSW, NULL, WS_CHILD | WS_VISIBLE, 16, 44, 480, 22, g_win, NULL, NULL, NULL);
    SendMessageW(g_bar, PBM_SETRANGE32, 0, 1000);
    HFONT f = (HFONT)GetStockObject(DEFAULT_GUI_FONT); SendMessageW(g_text, WM_SETFONT, (WPARAM)f, TRUE);
}
static void pump(void) { MSG m; while (PeekMessageW(&m, NULL, 0, 0, PM_REMOVE)) { TranslateMessage(&m); DispatchMessageW(&m); } }
static void progress_set(const wchar_t *msg, double frac) {
    if (g_quiet) { if (msg) qlog(msg); return; }
    if (!g_win) return;
    if (msg) SetWindowTextW(g_text, msg);
    if (frac >= 0) SendMessageW(g_bar, PBM_SETPOS, (WPARAM)(frac * 1000), 0);
    pump();
}
static void progress_close(void) { if (g_win) DestroyWindow(g_win); g_win = NULL; }

/* .cue -> the first FILE "..." it names, relative to the cue's folder */
static int bin_from_cue(const wchar_t *cue, wchar_t *bin) {
    FILE *f = _wfopen(cue, L"rb"); if (!f) return 0;
    char line[1024]; int ok = 0;
    while (fgets(line, sizeof line, f)) {
        char *p = line; while (*p == ' ' || *p == '\t') p++;
        if (_strnicmp(p, "FILE", 4)) continue;
        char *a = strchr(p, '"'), *b = a ? strchr(a + 1, '"') : NULL; if (!a || !b) break;
        *b = 0; wchar_t name[MAX_PATH]; MultiByteToWideChar(CP_UTF8, 0, a + 1, -1, name, MAX_PATH);
        wcscpy(bin, cue); wchar_t *s = wcsrchr(bin, L'\\'); if (s) s[1] = 0; else bin[0] = 0;
        wcscat(bin, name); ok = 1; break;
    }
    fclose(f); return ok;
}

/* SHA-1 of a file as 40 hex chars, with the progress bar; 0 on a read error */
static int sha1_file(const wchar_t *p, unsigned long long size, char hex[41]) {
    HANDLE h = CreateFileW(p, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN, NULL);
    if (h == INVALID_HANDLE_VALUE) return 0;
    BCRYPT_ALG_HANDLE alg; BCRYPT_HASH_HANDLE hh; unsigned char d[20];
    BCryptOpenAlgorithmProvider(&alg, BCRYPT_SHA1_ALGORITHM, NULL, 0); BCryptCreateHash(alg, &hh, NULL, 0, NULL, 0, 0);
    static unsigned char buf[1 << 20]; DWORD n; unsigned long long done = 0; int ok = 1;
    for (;;) {
        if (!ReadFile(h, buf, sizeof buf, &n, NULL)) { ok = 0; break; }
        if (!n) break;
        BCryptHashData(hh, buf, n, 0); done += n;
        progress_set(NULL, size ? (double)done / size : 0);
    }
    BCryptFinishHash(hh, d, 20, 0); BCryptDestroyHash(hh); BCryptCloseAlgorithmProvider(alg, 0); CloseHandle(h);
    for (int i = 0; i < 20; i++) sprintf(hex + 2 * i, "%02x", d[i]);
    return ok;
}

static DWORD CALLBACK copy_cb(LARGE_INTEGER total, LARGE_INTEGER done, LARGE_INTEGER a, LARGE_INTEGER b, DWORD c, DWORD r,
                              HANDLE s, HANDLE t, LPVOID u) {
    (void)a; (void)b; (void)c; (void)r; (void)s; (void)t; (void)u;
    progress_set(NULL, total.QuadPart ? (double)done.QuadPart / total.QuadPart : 0);
    return PROGRESS_CONTINUE;
}

/* desktop shortcut to this exe, with its icon */
static int make_shortcut(void) {
    wchar_t self[MAX_PATH], desk[MAX_PATH], lnk[MAX_PATH];
    GetModuleFileNameW(NULL, self, MAX_PATH);
    if (FAILED(SHGetFolderPathW(NULL, CSIDL_DESKTOPDIRECTORY, NULL, 0, desk))) return 0;
    swprintf(lnk, MAX_PATH, L"%ls\\" APP_NAME L".lnk", desk);
    CoInitialize(NULL);
    IShellLinkW *sl; IPersistFile *pf; int ok = 0;
    if (SUCCEEDED(CoCreateInstance(&CLSID_ShellLink, NULL, CLSCTX_INPROC_SERVER, &IID_IShellLinkW, (void **)&sl))) {
        /* a shortcut already on the desktop that starts ANOTHER copy that still exists is left alone: a second copy
         * (a test folder) took the user's shortcut twice (2026-10, 2026-12-03 "why the usual shortcut doesn't work") */
        if (GetFileAttributesW(lnk) != INVALID_FILE_ATTRIBUTES &&
            SUCCEEDED(IShellLinkW_QueryInterface(sl, &IID_IPersistFile, (void **)&pf))) {
            wchar_t cur[MAX_PATH] = L"";
            if (SUCCEEDED(IPersistFile_Load(pf, lnk, STGM_READ)) &&
                SUCCEEDED(IShellLinkW_GetPath(sl, cur, MAX_PATH, NULL, SLGP_RAWPATH)) && cur[0] &&
                _wcsicmp(cur, self) != 0 && GetFileAttributesW(cur) != INVALID_FILE_ATTRIBUTES) ok = 1;
            IPersistFile_Release(pf);
            if (ok) { IShellLinkW_Release(sl); CoUninitialize(); return 1; }
        }
        IShellLinkW_SetPath(sl, self); IShellLinkW_SetWorkingDirectory(sl, g_root);
        IShellLinkW_SetIconLocation(sl, self, 0);
        IShellLinkW_SetDescription(sl, L"Biohazard Gun Survivor (your own disc)");
        if (SUCCEEDED(IShellLinkW_QueryInterface(sl, &IID_IPersistFile, (void **)&pf))) {
            ok = SUCCEEDED(IPersistFile_Save(pf, lnk, TRUE)); IPersistFile_Release(pf);
        }
        IShellLinkW_Release(sl);
    }
    CoUninitialize(); return ok;
}

/* ---------------------------------------------------------------- import steps
 * import\steps.txt, one step per line (UTF-8; # starts a comment):
 *   <label> | <weight> | <env K=V;K=V or -> | <working dir> | <command line>
 * %SRC% (the disc the player picked: the EU/RU .bin a JP layout was rebuilt from, else the imported .bin),
 * %ROOT% (this folder), %DATA% (data), %DISC% (the .bin), %CUE% (the .cue), %EU% (the EU .bin or empty), %RE2% (the RE2
 * .bin or empty), %DEMO% (the demo disc .bin or empty) are replaced in the last three fields. A label starting "[EU] " runs only when the EU disc was added,
 * "[no EU] " only when not, "[RE2] " / "[DEMO] " only when the RE2 / demo disc was added (a failure there is a
 * warning, not the end).
 * A command line starting with @copy <src> <dst> copies a file (quoted paths allowed). Every other command runs
 * hidden, at below-normal priority, with its output appended to data\import.log; exit code 0 = done. */
static void subst(const wchar_t *in, wchar_t *out, size_t n) {
    wchar_t data[MAX_PATH], disc[MAX_PATH], cue[MAX_PATH];
    path(data, L"data"); swprintf(disc, MAX_PATH, L"%ls\\" DISC_DIR L"\\" DISC_BIN, g_root);
    swprintf(cue, MAX_PATH, L"%ls\\" DISC_DIR L"\\" DISC_CUE, g_root);
    const struct { const wchar_t *k, *v; } T[] = {{L"%ROOT%", g_root}, {L"%DATA%", data}, {L"%DISC%", disc}, {L"%CUE%", cue},
                                                  {L"%EU%", g_eu}, {L"%RE2%", g_re2}, {L"%DEMO%", g_demo},
                                                  {L"%SRC%", g_base[0] ? g_base : disc}};
    size_t o = 0;
    while (*in && o + 1 < n) {
        int hit = 0;
        for (int i = 0; i < 8; i++) {
            size_t kl = wcslen(T[i].k);
            if (!wcsncmp(in, T[i].k, kl)) { size_t vl = wcslen(T[i].v); if (o + vl + 1 >= n) break; wcscpy(out + o, T[i].v); o += vl; in += kl; hit = 1; break; }
        }
        if (!hit) out[o++] = *in++;
    }
    out[o] = 0;
}
static wchar_t *trim(wchar_t *s) {
    while (*s == L' ' || *s == L'\t') s++;
    size_t n = wcslen(s); while (n && (s[n - 1] == L' ' || s[n - 1] == L'\t' || s[n - 1] == L'\r' || s[n - 1] == L'\n')) s[--n] = 0;
    return s;
}
/* next (optionally quoted) argument of an @copy line */
static wchar_t *arg(wchar_t **p) {
    wchar_t *s = *p; while (*s == L' ') s++;
    wchar_t *a = s;
    if (*s == L'"') { a = ++s; while (*s && *s != L'"') s++; } else while (*s && *s != L' ') s++;
    if (*s) *s++ = 0;
    *p = s; return a;
}
static int mkdirs(const wchar_t *dir) {
    wchar_t t[MAX_PATH]; wcsncpy(t, dir, MAX_PATH - 1); t[MAX_PATH - 1] = 0;
    for (wchar_t *s = t + 3; *s; s++) if (*s == L'\\') { *s = 0; CreateDirectoryW(t, NULL); *s = L'\\'; }
    CreateDirectoryW(t, NULL); return exists(t);
}

typedef struct { wchar_t label[256], env[1024], cwd[MAX_PATH], cmd[4096]; double w; int opt; } Step;   /* opt: 0, 1 = [RE2], 2 = [DEMO] */

static int run_step(const Step *st) {
    if (!wcsncmp(st->cmd, L"@copy ", 6)) {
        wchar_t buf[4096]; wcscpy(buf, st->cmd + 6); wchar_t *p = buf;
        wchar_t *src = arg(&p), *dst = arg(&p);
        wchar_t dd[MAX_PATH]; wcscpy(dd, dst); wchar_t *s = wcsrchr(dd, L'\\'); if (s) { *s = 0; mkdirs(dd); }
        return CopyFileW(src, dst, FALSE);
    }
    /* environment: ours plus the step's K=V pairs */
    wchar_t *base = GetEnvironmentStringsW(), *env = NULL; size_t bl = 0;
    for (wchar_t *e = base; *e; e += wcslen(e) + 1) bl += wcslen(e) + 1;
    size_t el = wcslen(st->env);
    env = (wchar_t *)calloc(bl + el + 4, sizeof(wchar_t));
    memcpy(env, base, bl * sizeof(wchar_t)); FreeEnvironmentStringsW(base);
    size_t o = bl;
    if (wcscmp(st->env, L"-")) {
        wchar_t tmp[1024]; wcscpy(tmp, st->env);
        for (wchar_t *ctx, *kv = wcstok(tmp, L";", &ctx); kv; kv = wcstok(NULL, L";", &ctx)) { kv = trim(kv); if (!*kv) continue; wcscpy(env + o, kv); o += wcslen(kv) + 1; }
    }
    env[o] = 0;
    wchar_t logp[MAX_PATH]; path(logp, L"data\\import.log");
    SECURITY_ATTRIBUTES sa = {sizeof sa, NULL, TRUE};
    HANDLE lg = CreateFileW(logp, FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_ALWAYS, 0, NULL);
    if (lg != INVALID_HANDLE_VALUE) { char hd[600]; int n = snprintf(hd, sizeof hd, "\r\n== %ls\r\n", st->label); DWORD w; WriteFile(lg, hd, n, &w, NULL); }
    mkdirs(st->cwd);
    STARTUPINFOW si = {sizeof si}; PROCESS_INFORMATION pi;
    si.dwFlags = STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES; si.wShowWindow = SW_HIDE;
    si.hStdOutput = si.hStdError = lg; si.hStdInput = NULL;
    wchar_t cmd[4096]; wcscpy(cmd, st->cmd);
    int ok = 0;
    if (CreateProcessW(NULL, cmd, NULL, NULL, TRUE, CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS,
                       env, st->cwd, &si, &pi)) {
        while (WaitForSingleObject(pi.hProcess, 100) == WAIT_TIMEOUT) pump();
        DWORD code = 1; GetExitCodeProcess(pi.hProcess, &code); ok = code == 0;
        CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
    }
    if (lg != INVALID_HANDLE_VALUE) CloseHandle(lg);
    free(env);
    return ok;
}

static void re2_drop(void);
static void demo_drop(void);
static const wchar_t *opt_disc(int opt) { return opt == 1 ? g_re2 : opt == 2 ? g_demo : L"x"; }
/* only: 1 / 2 = just the "[RE2] " / "[DEMO] " steps, from scratch (that disc added to a copy that is already imported) */
static int run_steps(int only) {
    wchar_t sp[MAX_PATH]; path(sp, L"import\\steps.txt");
    FILE *f = _wfopen(sp, L"rb");
    if (!f) { fail(L"import\\steps.txt is missing: unpack the whole download, not only this file."); return 0; }
    static Step steps[256]; int n = 0; double tot = 0;
    char line[8192];
    while (n < 256 && fgets(line, sizeof line, f)) {
        wchar_t w[8192]; MultiByteToWideChar(CP_UTF8, 0, line, -1, w, 8192);
        wchar_t *s = trim(w); if (!*s || *s == L'#') continue;
        wchar_t *fld[5]; int k = 0; wchar_t *ctx;
        for (wchar_t *t = wcstok(s, L"|", &ctx); t && k < 5; t = k == 4 ? wcstok(NULL, L"", &ctx) : wcstok(NULL, L"|", &ctx)) fld[k++] = trim(t);
        if (k != 5) continue;
        if (!wcsncmp(fld[0], L"[EU] ", 5)) { if (!g_eu[0]) continue; fld[0] += 5; }
        else if (!wcsncmp(fld[0], L"[no EU] ", 8)) { if (g_eu[0]) continue; fld[0] += 8; }
        int opt = !wcsncmp(fld[0], L"[RE2] ", 6) ? 1 : !wcsncmp(fld[0], L"[DEMO] ", 7) ? 2 : 0;
        if (opt) { if (!opt_disc(opt)[0]) continue; fld[0] += opt == 1 ? 6 : 7; }
        if (only && opt != only) continue;
        Step *st = &steps[n++]; st->opt = opt;
        wcsncpy(st->label, fld[0], 255); st->w = _wtof(fld[1]); if (st->w <= 0) st->w = 1;
        subst(fld[2], st->env, 1024); subst(fld[3], st->cwd, MAX_PATH); subst(fld[4], st->cmd, 4096);
        tot += st->w;
    }
    fclose(f);
    wchar_t okd[MAX_PATH]; path(okd, L"data\\steps"); mkdirs(okd);
    double done = 0;
    for (int i = 0; i < n; i++) {
        // marked by label, not index: an update that adds a step, or the EU filter, must not shift the marks
        wchar_t lab[256]; int j = 0;
        for (const wchar_t *c = steps[i].label; *c && j < 255; c++) lab[j++] = iswalnum(*c) ? *c : L'_';
        lab[j] = 0;
        wchar_t mark[MAX_PATH]; swprintf(mark, MAX_PATH, L"%ls\\%ls.ok", okd, lab);
        if (only) DeleteFileW(mark);
        if (steps[i].opt && !opt_disc(steps[i].opt)[0]) { done += steps[i].w; continue; }   /* an earlier step of that disc failed */
        if (!exists(mark)) {
            wchar_t m[400]; swprintf(m, 400, L"Preparing the game from your disc (%d/%d): %ls...", i + 1, n, steps[i].label);
            progress_set(m, done / tot);
            int ok = run_step(&steps[i]);
            if (!ok && steps[i].opt) {
                /* the optional disc: say why (gs_re2gore.py / gs_demo74.py's result line), forget the disc, go on */
                wchar_t rp[MAX_PATH], why[600] = L"details in data\\import.log"; path(rp, steps[i].opt == 1 ? RE2_RESULT : DEMO_RESULT);
                FILE *r = _wfopen(rp, L"rb");
                if (r) {
                    char b[1200] = ""; size_t k = fread(b, 1, sizeof b - 1, r); fclose(r); b[k] = 0;
                    while (k && (b[k - 1] == '\r' || b[k - 1] == '\n')) b[--k] = 0;
                    if (k) MultiByteToWideChar(CP_UTF8, 0, b, -1, why, 600);
                }
                wchar_t e[1100];
                if (steps[i].opt == 1) swprintf(e, 1100, L"The Resident Evil 2 disc was not used (step: %ls):\n%ls\n\nThe game runs "
                    L"without the RE2 gore files. Starting \"Gun Survivor.exe\" /add-re2 offers the disc again.", steps[i].label, why);
                else swprintf(e, 1100, L"The Gun Survivor demo disc was not used (step: %ls):\n%ls\n\nThe game runs without "
                    L"the beta crash site, the theatre slideshow, the beta documents and the beta trailer (all stay as released). Starting \"Gun Survivor.exe\" /add-demo offers the disc again.", steps[i].label, why);
                fail(e); if (steps[i].opt == 1) re2_drop(); else demo_drop(); done += steps[i].w; continue;
            }
            if (!ok) {
                wchar_t e[800]; swprintf(e, 800, L"Preparing the game failed at step %d/%d: %ls.\n\nDetails are in data\\import.log. "
                    L"Starting Gun Survivor again continues from this step.", i + 1, n, steps[i].label);
                progress_close(); fail(e); return 0;
            }
            FILE *m2 = _wfopen(mark, L"wb"); if (m2) fclose(m2);
        }
        done += steps[i].w;
    }
    progress_set(NULL, 1);
    return 1;
}

/* SYSTEM.CNF's first sector through the ISO9660 root directory of a raw MODE2/2352 image (2048 user bytes at +24);
 * 1 = found. RE2 keeps SYSTEM.CNF at sector 283789 (636 MB in), past the 4 MB scan below. */
static int iso_sector(FILE *f, unsigned lba, unsigned char *b) {
    return !_fseeki64(f, (long long)lba * 2352 + 24, SEEK_SET) && fread(b, 1, 2048, f) == 2048;
}
static int system_cnf(FILE *f, char *out, size_t cap) {
    unsigned char b[2048];
    if (!iso_sector(f, 16, b) || memcmp(b + 1, "CD001", 5)) return 0;
    unsigned lba = b[156 + 2] | b[156 + 3] << 8 | b[156 + 4] << 16 | (unsigned)b[156 + 5] << 24;
    unsigned size = b[156 + 10] | b[156 + 11] << 8 | b[156 + 12] << 16 | (unsigned)b[156 + 13] << 24;
    for (unsigned s = 0; s < (size + 2047) / 2048 && s < 64; s++) {
        if (!iso_sector(f, lba + s, b)) return 0;
        for (unsigned o = 0; o < 2048 && b[o];) {
            unsigned ln = b[o], nl = b[o + 32];
            if (ln < 34 || o + ln > 2048) break;
            if (nl >= 10 && !_strnicmp((char *)b + o + 33, "SYSTEM.CNF", 10)) {
                unsigned fl = b[o + 2] | b[o + 3] << 8 | b[o + 4] << 16 | (unsigned)b[o + 5] << 24;
                unsigned char c[2048];
                if (!iso_sector(f, fl, c)) return 0;
                size_t n = cap - 1 < 2048 ? cap - 1 : 2048; memcpy(out, c, n); out[n] = 0;
                return 1;
            }
            o += ln;
        }
    }
    return 0;
}
static int boot_name(const char *buf, size_t n, char out[16]) {
    for (size_t i = 0; i + 6 < n; i++) {
        if (_strnicmp(buf + i, "cdrom:", 6)) continue;
        size_t j = i + 6; while (j < n && (buf[j] == '\\' || buf[j] == '/')) j++;
        size_t k = 0; while (j < n && k < 15 && buf[j] != ';' && buf[j] > ' ') out[k++] = buf[j++];
        out[k] = 0;
        if (k >= 9 && (out[0] == 'S' || out[0] == 's')) return 1;
        out[0] = 0;
    }
    return 0;
}
/* the boot file named in the image's SYSTEM.CNF ("BOOT = cdrom:\SLPS_025.53;1"), read through the root directory, else
 * searched in the first 4 MB, so a wrong disc gets named in the message; "" when not found */
static void disc_serial(const wchar_t *bin, char out[16]) {
    out[0] = 0;
    FILE *f = _wfopen(bin, L"rb"); if (!f) return;
    char cnf[2049];
    if (system_cnf(f, cnf, sizeof cnf) && boot_name(cnf, strlen(cnf), out)) { fclose(f); return; }
    rewind(f);
    static char buf[4 << 20]; size_t n = fread(buf, 1, sizeof buf, f); fclose(f);
    for (size_t i = 0; i + 20 < n; i++) {
        if (memcmp(buf + i, "cdrom:", 6)) continue;
        size_t j = i + 6; while (j < n && (buf[j] == '\\' || buf[j] == '/')) j++;
        size_t k = 0; while (j < n && k < 15 && buf[j] != ';' && buf[j] > ' ') out[k++] = buf[j++];
        out[k] = 0;
        if (k >= 9 && (out[0] == 'S' || out[0] == 's')) return;
        out[0] = 0;
    }
}
static void wrong_disc(const wchar_t *bin, const wchar_t *why) {
    char ser[16]; disc_serial(bin, ser);
    const wchar_t *name = !_strnicmp(ser, "SLES_027", 8) ? L" (Resident Evil Survivor, Europe)"
                        : !_strnicmp(ser, "SLUS_010", 8) ? L" (Resident Evil Survivor, USA)"
                        : !_strnicmp(ser, "SLPS_025.53", 11) ? L" (Biohazard Gun Survivor, Japan)" : L"";
    wchar_t m[768];
    if (ser[0]) swprintf(m, 768, L"%ls\n\nThis image boots %hs%ls. Gun Survivor takes the Japanese disc (Biohazard Gun Survivor, "
        L"SLPS-02553), the European disc (Resident Evil Survivor, SLES-02732) or its Russian translation, as a Redump .bin/.cue. "
        L"The American disc is not supported yet.", why, ser, name);
    else swprintf(m, 768, L"%ls\n\nThis does not look like a PlayStation disc image (no SYSTEM.CNF boot line found). Gun Survivor "
        L"takes the Japanese disc (SLPS-02553), the European disc (SLES-02732) or its Russian translation, as a Redump .bin/.cue.", why);
    fail(m);
}

/* remember the EU / RU disc as the language disc (data\eu\source.txt + lang.txt) */
static void eu_remember(const wchar_t *bin, const char *lang) {
    wchar_t d[MAX_PATH], p[MAX_PATH]; path(d, L"data\\eu"); mkdirs(d); path(p, EU_SOURCE);
    char u[MAX_PATH * 3]; WideCharToMultiByte(CP_UTF8, 0, bin, -1, u, sizeof u, NULL, NULL);
    FILE *f = _wfopen(p, L"wb"); if (f) { fprintf(f, "%s\r\n", u); fclose(f); }
    path(p, EU_LANG); if ((f = _wfopen(p, L"wb"))) { fprintf(f, "%s\r\n", lang); fclose(f); }
    wcscpy(g_eu, bin);
}

/* the EU/RU disc the JP layout was rebuilt from (data\disc\base.txt), if any */
static void base_load(void) {
    wchar_t p[MAX_PATH]; path(p, BASE_FILE); g_base[0] = 0;
    FILE *f = _wfopen(p, L"rb"); if (!f) return;
    char b[MAX_PATH * 3] = ""; size_t n = fread(b, 1, sizeof b - 1, f); fclose(f); b[n] = 0;
    while (n && (b[n - 1] == '\r' || b[n - 1] == '\n')) b[--n] = 0;
    MultiByteToWideChar(CP_UTF8, 0, b, -1, g_base, MAX_PATH);
    if (!exists(g_base)) g_base[0] = 0;
}

/* the EU or Russian disc picked instead of the JP one: rebuild the JP layout from it (see EU_JP_SHA1) */
static int import_from_eu(const wchar_t *bin, unsigned long long size) {
    progress_open(); progress_set(L"Checking your disc image...", 0);
    char hex[41];
    if (!sha1_file(bin, size, hex)) { progress_close(); fail(L"Could not read the disc image."); return 0; }
    const char *lang = !strcmp(hex, EU_SHA1) ? "en" : !strcmp(hex, RU_SHA1) ? "ru" : NULL;
    if (!lang) {
        progress_close();
        wchar_t m[512]; swprintf(m, 512, L"This image does not match the known good European dump or its Russian translation "
                L"(SHA-1 %hs).\n\nPlease re-dump the disc or use a Redump-verified image.", hex);
        fail(m); return 0;
    }
    wchar_t dir[MAX_PATH], dbin[MAX_PATH], dcue[MAX_PATH], py[MAX_PATH], rcp[MAX_PATH], cwd[MAX_PATH];
    path(dir, DISC_DIR); mkdirs(dir);
    swprintf(dbin, MAX_PATH, L"%ls\\" DISC_BIN, dir); swprintf(dcue, MAX_PATH, L"%ls\\" DISC_CUE, dir);
    path(py, L"python\\python.exe"); path(cwd, L"pipeline\\re-tyrant");
    path(rcp, lang[0] == 'e' ? L"import\\jp_from_eu.rcp" : L"import\\jp_from_ru.rcp");
    if (!exists(rcp)) { progress_close(); fail(L"import\\jp_from_eu.rcp / jp_from_ru.rcp is missing: unpack the whole download."); return 0; }
    progress_set(lang[0] == 'e' ? L"Building the game disc from your European disc (about a minute)..."
                                : L"Building the game disc from your Russian disc (about a minute)...", 0);
    Step st = {0};
    wcscpy(st.label, L"game disc from the European/Russian disc"); wcscpy(st.env, L"-"); wcscpy(st.cwd, cwd);
    swprintf(st.cmd, 4096, L"\"%ls\" -E -s gs_rebuild.py apply \"%ls\" \"%ls\" \"%ls\"", py, rcp, bin, dbin);
    if (!run_step(&st)) { progress_close(); fail(L"Building the game disc failed (details in data\\import.log)."); return 0; }
    progress_set(L"Checking the built game disc...", 0);
    char h2[41];
    if (!sha1_file(dbin, DISC_SIZE, h2) || strcmp(h2, lang[0] == 'e' ? EU_JP_SHA1 : RU_JP_SHA1)) {
        progress_close(); DeleteFileW(dbin);
        wchar_t m[256]; swprintf(m, 256, L"The built game disc is not the expected one (SHA-1 %hs).", h2);
        fail(m); return 0;
    }
    FILE *f = _wfopen(dcue, L"wb");
    if (!f) { progress_close(); fail(L"Could not write the .cue file."); return 0; }
    fprintf(f, "FILE \"Biohazard - Gun Survivor (Japan).bin\" BINARY\r\n  TRACK 01 MODE2/2352\r\n    INDEX 01 00:00:00\r\n");
    fclose(f);
    wchar_t p[MAX_PATH]; path(p, BASE_FILE);
    char u[MAX_PATH * 3]; WideCharToMultiByte(CP_UTF8, 0, bin, -1, u, sizeof u, NULL, NULL);
    if ((f = _wfopen(p, L"wb"))) { fprintf(f, "%s\r\n", u); fclose(f); }
    wcscpy(g_base, bin);
    eu_remember(bin, lang);
    wchar_t mark[MAX_PATH]; path(mark, OK_MARK);
    if ((f = _wfopen(mark, L"wb"))) { fprintf(f, "sha1 %s\r\nbuilt from %s (%s)\r\n", h2, u, lang); fclose(f); }
    return 1;
}

static int import_disc(const wchar_t *given) {
    wchar_t pick[MAX_PATH] = L"", bin[MAX_PATH];
    wchar_t donep[MAX_PATH]; path(donep, DONE_MARK);
    if (given) wcsncpy(pick, given, MAX_PATH - 1); else {
    if (exists(donep)) {
    /* complete build: the game's data ships ready, only the disc is needed */
    MessageBoxW(NULL, L"Gun Survivor needs your own copy of the game.\n\n"
        L"Put the disc image into the game folder (next to \"Gun Survivor.exe\") and start again, or pick it now: "
        L"Biohazard Gun Survivor (Japan, SLPS-02553), Resident Evil Survivor (Europe, SLES-02732) or its Russian "
        L"translation, as a raw .bin/.cue dump (a .iso has lost the game's audio).\n"
        L"It is checked against the known good dump and copied into this folder (about 420 MB), once. "
        L"Everything else is already in this download.",
        APP_NAME, MB_ICONINFORMATION);
    } else {
    MessageBoxW(NULL, L"Gun Survivor needs your own copy of the game.\n\n"
        L"Pick ONE disc image: Biohazard Gun Survivor (Japan, SLPS-02553), Resident Evil Survivor (Europe, SLES-02732) "
        L"or its Russian translation: the .cue file, or its .bin.\n"
        L"With the European disc the game's text is English, with the Russian one Russian.\n"
        L"It is checked against the known good dump and the game disc is made in this folder (about 420 MB), once; "
        L"then the game's data is prepared from it, which takes about an hour, once.",
        APP_NAME, MB_ICONINFORMATION);
    }
    OPENFILENAMEW of = {sizeof of};
    of.lpstrFilter = L"Disc image (*.cue;*.bin)\0*.cue;*.bin\0All files\0*.*\0";
    of.lpstrFile = pick; of.nMaxFile = MAX_PATH; of.lpstrTitle = L"Your Gun Survivor / Resident Evil Survivor disc image";
    of.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST;
    if (!GetOpenFileNameW(&of)) return 0;
    }
    const wchar_t *ext = wcsrchr(pick, L'.');
    if (ext && !_wcsicmp(ext, L".iso")) { fail(L"A .iso keeps only 2048 bytes per sector and loses the game's XA audio.\nPlease use a raw .bin/.cue dump (Redump)."); return 0; }
    if (ext && !_wcsicmp(ext, L".cue")) { if (!bin_from_cue(pick, bin)) { fail(L"That .cue file names no data track."); return 0; } }
    else wcscpy(bin, pick);

    WIN32_FILE_ATTRIBUTE_DATA fa;
    if (!GetFileAttributesExW(bin, GetFileExInfoStandard, &fa) && ext && !_wcsicmp(ext, L".cue")) {
        /* a renamed image whose .cue still names the old .bin (the Russian release ships so): the .bin beside the .cue */
        wcscpy(bin, pick); wcscpy(bin + (ext - pick), L".bin");
    }
    if (!GetFileAttributesExW(bin, GetFileExInfoStandard, &fa)) { fail(L"The .bin file the .cue points to was not found."); return 0; }
    unsigned long long size = ((unsigned long long)fa.nFileSizeHigh << 32) | fa.nFileSizeLow;
    if (size == EU_SIZE || size == RU_SIZE) return import_from_eu(bin, size);
    if (size != DISC_SIZE) {
        wchar_t m[256]; swprintf(m, 256, L"This image is %llu bytes; the Japanese Gun Survivor disc (Redump) is %llu.", size, DISC_SIZE);
        wrong_disc(bin, m); return 0;
    }
    progress_open(); progress_set(L"Checking your disc image...", 0);
    char hex[41];
    if (!sha1_file(bin, size, hex)) { progress_close(); fail(L"Could not read the disc image."); return 0; }
    if (strcmp(hex, DISC_SHA1)) {
        progress_close();
        char ser[16]; disc_serial(bin, ser);
        wchar_t m[512]; swprintf(m, 512, L"This image does not match the known good dump (SHA-1 %hs).", hex);
        if (_strnicmp(ser, "SLPS_025.53", 11)) { wrong_disc(bin, m); return 0; }
        wcscat(m, L"\n\nIt is the right game but a bad or modified dump. Please re-dump the disc or use a Redump-verified image.");
        fail(m); return 0;
    }
    wchar_t dir[MAX_PATH], dbin[MAX_PATH], dcue[MAX_PATH];
    path(dir, DISC_DIR); mkdirs(dir);
    swprintf(dbin, MAX_PATH, L"%ls\\" DISC_BIN, dir); swprintf(dcue, MAX_PATH, L"%ls\\" DISC_CUE, dir);
    if (_wcsicmp(bin, dbin)) {
        progress_set(L"Copying the disc image into the game folder...", 0);
        BOOL cancel = FALSE;
        if (!CopyFileExW(bin, dbin, copy_cb, NULL, &cancel, 0)) { progress_close(); fail(L"Copying the disc image failed (disk full?)."); return 0; }
    }
    FILE *f = _wfopen(dcue, L"wb");
    if (!f) { progress_close(); fail(L"Could not write the .cue file."); return 0; }
    fprintf(f, "FILE \"Biohazard - Gun Survivor (Japan).bin\" BINARY\r\n  TRACK 01 MODE2/2352\r\n    INDEX 01 00:00:00\r\n");
    fclose(f);
    wchar_t mark[MAX_PATH]; path(mark, OK_MARK);
    if ((f = _wfopen(mark, L"wb"))) { fprintf(f, "sha1 %s\r\n", hex); fclose(f); }
    wchar_t bp[MAX_PATH]; path(bp, BASE_FILE); DeleteFileW(bp); g_base[0] = 0;   /* the JP disc itself: nothing rebuilt */
    return 1;
}

/* complete build (2026-12-07, user: "people would only put their iso in the folder"): a disc image the player put in the
 * game folder (or its data\disc) is found without a file dialog. .cue first (it names the .bin), then .bin; only an
 * image of a known size (JP, EU, RU) counts, so other .bin files there are ignored. 1 = found, path in out. */
static int find_local_disc(wchar_t *out) {
    static const wchar_t *dirs[] = { L"", L"\\data\\disc" }, *pats[] = { L"*.cue", L"*.bin", L"*.iso" };
    for (int d = 0; d < 2; d++) for (int p = 0; p < 3; p++) {
        wchar_t q[MAX_PATH]; swprintf(q, MAX_PATH, L"%ls%ls\\%ls", g_root, dirs[d], pats[p]);
        WIN32_FIND_DATAW fd; HANDLE h = FindFirstFileW(q, &fd);
        if (h == INVALID_HANDLE_VALUE) continue;
        do {
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
            wchar_t f[MAX_PATH], bin[MAX_PATH]; swprintf(f, MAX_PATH, L"%ls%ls\\%ls", g_root, dirs[d], fd.cFileName);
            if (p == 2) { wcscpy(out, f); FindClose(h); return 1; }   /* import_disc explains why a .iso is refused */
            if (p == 0) {
                if (!bin_from_cue(f, bin)) continue;
                if (!exists(bin)) { wcscpy(bin, f); wcscpy(wcsrchr(bin, L'.'), L".bin"); }
            } else wcscpy(bin, f);
            WIN32_FILE_ATTRIBUTE_DATA fa;
            if (!GetFileAttributesExW(bin, GetFileExInfoStandard, &fa)) continue;
            unsigned long long size = ((unsigned long long)fa.nFileSizeHigh << 32) | fa.nFileSizeLow;
            if (size == DISC_SIZE || size == EU_SIZE || size == RU_SIZE) { wcscpy(out, f); FindClose(h); return 1; }
        } while (FindNextFileW(h, &fd));
        FindClose(h);
    }
    return 0;
}

/* the EU disc chosen earlier (data\eu\source.txt), if it is still there */
static void eu_load(void) {
    wchar_t p[MAX_PATH]; path(p, EU_SOURCE); g_eu[0] = 0;
    FILE *f = _wfopen(p, L"rb"); if (!f) return;
    char b[MAX_PATH * 3] = ""; size_t n = fread(b, 1, sizeof b - 1, f); fclose(f); b[n] = 0;
    while (n && (b[n - 1] == '\r' || b[n - 1] == '\n')) b[--n] = 0;
    MultiByteToWideChar(CP_UTF8, 0, b, -1, g_eu, MAX_PATH);
    if (!exists(g_eu)) g_eu[0] = 0;
}

/* check one EU image (.cue or .bin) and remember it; 1 = taken */
static int eu_take(const wchar_t *pick) {
    wchar_t bin[MAX_PATH];
    const wchar_t *ext = wcsrchr(pick, L'.');
    if (ext && !_wcsicmp(ext, L".cue")) { if (!bin_from_cue(pick, bin)) { fail(L"That .cue file names no data track."); return 0; } }
    else wcscpy(bin, pick);
    WIN32_FILE_ATTRIBUTE_DATA fa;
    if (!GetFileAttributesExW(bin, GetFileExInfoStandard, &fa) && ext && !_wcsicmp(ext, L".cue")) {
        /* a renamed image whose .cue still names the old .bin (the Russian release ships so): the .bin beside the .cue */
        wcscpy(bin, pick); wcscpy(bin + (ext - pick), L".bin");
    }
    if (!GetFileAttributesExW(bin, GetFileExInfoStandard, &fa)) { fail(L"The .bin file the .cue points to was not found."); return 0; }
    unsigned long long size = ((unsigned long long)fa.nFileSizeHigh << 32) | fa.nFileSizeLow;
    if (size != EU_SIZE && size != RU_SIZE) {
        wchar_t m[512]; swprintf(m, 512, L"This image is %llu bytes; Resident Evil Survivor (Europe, Redump) is %llu, "
                L"the Russian translation of it %llu.", size, EU_SIZE, RU_SIZE);
        fail(m); return 0;
    }
    progress_open(); progress_set(L"Checking the European disc image...", 0);
    char hex[41]; int ok = sha1_file(bin, size, hex);
    const char *lang = !ok ? NULL : !strcmp(hex, EU_SHA1) ? "en" : !strcmp(hex, RU_SHA1) ? "ru" : NULL;
    if (!lang) {
        progress_close();
        wchar_t m[512]; swprintf(m, 512, L"This image does not match the known good European dump or its Russian translation (SHA-1 %hs).", ok ? hex : "unreadable");
        fail(m); return 0;
    }
    eu_remember(bin, lang);
    return 1;
}

/* does import\steps.txt have a step labelled with this prefix? "[EU] ": offer the EU disc at all (the full build's only
 * one is the textless movies); "[no EU] ": this build also takes the EU disc's English text and fonts */
static int steps_have(const char *pre) {
    wchar_t p[MAX_PATH]; path(p, L"import\\steps.txt");
    FILE *f = _wfopen(p, L"rb"); if (!f) return 0;
    char line[8192]; int hit = 0; size_t n = strlen(pre);
    while (!hit && fgets(line, sizeof line, f)) if (!strncmp(line, pre, n)) hit = 1;
    fclose(f); return hit;
}
static int steps_use_eu(void) { return steps_have("[EU] "); }
/* first run: offer the optional European disc once */
__attribute__((unused)) static void eu_offer(void) {
    if (!steps_use_eu()) return;
    wchar_t asked[MAX_PATH], d[MAX_PATH]; path(asked, EU_ASKED); path(d, L"data\\eu"); mkdirs(d);
    if (exists(asked)) return;
    FILE *f = _wfopen(asked, L"wb"); if (f) fclose(f);
    const wchar_t *what = steps_have("[no EU] ")
        ? L"With it the game gets the original English message font and text, the English documents, the menu fonts and "
          L"the story movies without the Japanese text burned into the picture. "
          L"Without it the English text is our translation from the Japanese, in a stand-in font.\n\n"
        : L"With it the story movies play without the Japanese text burned into the picture, under the English subtitles. "
          L"Without it they keep the Japanese text.\n\n";
    wchar_t q[1024]; swprintf(q, 1024, L"Optional: do you also have Resident Evil Survivor (Europe, SLES-02732), "
            L"or its Russian translation?\n\n%ls"
            L"The Russian one gives the game its Russian text, fonts, documents and menu words instead.\n\n"
            L"It is only read, not copied. Add the European (or Russian) disc image now?", what);
    if (MessageBoxW(NULL, q, APP_NAME, MB_YESNO | MB_ICONQUESTION) != IDYES) return;
    for (;;) {
        wchar_t pick[MAX_PATH] = L"";
        OPENFILENAMEW of = {sizeof of};
        of.lpstrFilter = L"Disc image (*.cue;*.bin)\0*.cue;*.bin\0All files\0*.*\0";
        of.lpstrFile = pick; of.nMaxFile = MAX_PATH; of.lpstrTitle = L"Your Resident Evil Survivor (Europe) disc image";
        of.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST;
        if (!GetOpenFileNameW(&of)) return;
        if (eu_take(pick)) return;
    }
}

/* the RE2 disc chosen earlier (data\re2\source.txt), if it is still there */
static void re2_load(void) {
    wchar_t p[MAX_PATH]; path(p, RE2_SOURCE); g_re2[0] = 0;
    FILE *f = _wfopen(p, L"rb"); if (!f) return;
    char b[MAX_PATH * 3] = ""; size_t n = fread(b, 1, sizeof b - 1, f); fclose(f); b[n] = 0;
    while (n && (b[n - 1] == '\r' || b[n - 1] == '\n')) b[--n] = 0;
    MultiByteToWideChar(CP_UTF8, 0, b, -1, g_re2, MAX_PATH);
    if (!exists(g_re2)) g_re2[0] = 0;
}
static void re2_drop(void) { wchar_t p[MAX_PATH]; path(p, RE2_SOURCE); DeleteFileW(p); g_re2[0] = 0; }

/* check one RE2 image (.cue or .bin: its boot line) and remember it; 1 = taken */
static int re2_take(const wchar_t *pick) {
    wchar_t bin[MAX_PATH];
    const wchar_t *ext = wcsrchr(pick, L'.');
    if (ext && !_wcsicmp(ext, L".iso")) { fail(L"A .iso is not read here: please use the raw .bin/.cue dump of the RE2 disc."); return 0; }
    if (ext && !_wcsicmp(ext, L".cue")) { if (!bin_from_cue(pick, bin)) { fail(L"That .cue file names no data track."); return 0; } }
    else wcscpy(bin, pick);
    if (!exists(bin)) { fail(L"The .bin file the .cue points to was not found."); return 0; }
    char ser[16]; disc_serial(bin, ser);
    if (_stricmp(ser, RE2_BOOT)) {
        wchar_t m[600];
        swprintf(m, 600, L"This image boots %hs. The gore files come from Resident Evil 2 Dual Shock Ver. (USA), disc 1 "
            L"(Leon, SLUS-00748); the 1998 release (SLUS-00421), the Claire disc and other regions have other files.",
            ser[0] ? ser : "nothing (no SYSTEM.CNF boot line found)");
        fail(m); return 0;
    }
    wchar_t d[MAX_PATH], p[MAX_PATH]; path(d, L"data\\re2"); mkdirs(d); path(p, RE2_SOURCE);
    char u[MAX_PATH * 3]; WideCharToMultiByte(CP_UTF8, 0, bin, -1, u, sizeof u, NULL, NULL);
    FILE *f = _wfopen(p, L"wb"); if (f) { fprintf(f, "%s\r\n", u); fclose(f); }
    wcscpy(g_re2, bin);
    return 1;
}

/* does import\steps.txt have an "[RE2] " step that this copy needs? (the personal build ships the gore files in web\) */
static int steps_use_re2(void) {
    wchar_t shipped[MAX_PATH]; path(shipped, L"web\\mods\\ots\\gore\\gore_fx.json");
    if (exists(shipped)) return 0;
    wchar_t p[MAX_PATH]; path(p, L"import\\steps.txt");
    FILE *f = _wfopen(p, L"rb"); if (!f) return 0;
    char line[8192]; int hit = 0;
    while (!hit && fgets(line, sizeof line, f)) if (!strncmp(line, "[RE2] ", 6)) hit = 1;
    fclose(f); return hit;
}
/* offer the optional RE2 disc: once (first run, or the first start of a copy imported before the RE2 step), or again
 * on /add-re2. 1 = a disc was taken */
static int re2_offer(int again) {
    if (!steps_use_re2()) return 0;
    wchar_t asked[MAX_PATH], d[MAX_PATH]; path(asked, RE2_ASKED); path(d, L"data\\re2"); mkdirs(d);
    wchar_t made[MAX_PATH]; path(made, L"data\\mods\\ots\\gore\\gore_fx.json");   /* made already (e.g. by /import-test) */
    if ((exists(asked) || exists(made)) && !again) return 0;
    FILE *f = _wfopen(asked, L"wb"); if (f) fclose(f);
    if (MessageBoxW(NULL, L"Optional: do you also have Resident Evil 2 Dual Shock Ver. (USA), disc 1 (Leon, SLUS-00748)?\n\n"
            L"The over-the-shoulder view's Gore option (F10, off by default) uses its blood sprites, enemy sounds and the "
            L"zombies' torn-arm pieces. Without it the Gore option has no RE2 blood.\n\n"
            L"It is only read, not copied. Add the Resident Evil 2 disc image now?", APP_NAME, MB_YESNO | MB_ICONQUESTION) != IDYES) return 0;
    for (;;) {
        wchar_t pick[MAX_PATH] = L"";
        OPENFILENAMEW of = {sizeof of};
        of.lpstrFilter = L"Disc image (*.cue;*.bin)\0*.cue;*.bin\0All files\0*.*\0";
        of.lpstrFile = pick; of.nMaxFile = MAX_PATH; of.lpstrTitle = L"Your Resident Evil 2 Dual Shock Ver. (USA) disc 1 image";
        of.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST;
        if (!GetOpenFileNameW(&of)) return 0;
        if (re2_take(pick)) return 1;
    }
}

/* ---- the optional demo disc (same pattern as RE2 above) */
static void demo_load(void) {
    wchar_t p[MAX_PATH]; path(p, DEMO_SOURCE); g_demo[0] = 0;
    FILE *f = _wfopen(p, L"rb"); if (!f) return;
    char b[MAX_PATH * 3] = ""; size_t n = fread(b, 1, sizeof b - 1, f); fclose(f); b[n] = 0;
    while (n && (b[n - 1] == '\r' || b[n - 1] == '\n')) b[--n] = 0;
    MultiByteToWideChar(CP_UTF8, 0, b, -1, g_demo, MAX_PATH);
    if (!exists(g_demo)) g_demo[0] = 0;
}
static void demo_drop(void) { wchar_t p[MAX_PATH]; path(p, DEMO_SOURCE); DeleteFileW(p); g_demo[0] = 0; }
static int demo_take(const wchar_t *pick) {
    wchar_t bin[MAX_PATH];
    const wchar_t *ext = wcsrchr(pick, L'.');
    if (ext && !_wcsicmp(ext, L".iso")) { fail(L"A .iso is not read here: please use the raw .bin/.cue dump of the demo disc."); return 0; }
    if (ext && !_wcsicmp(ext, L".cue")) { if (!bin_from_cue(pick, bin)) { fail(L"That .cue file names no data track."); return 0; } }
    else wcscpy(bin, pick);
    if (!exists(bin)) { fail(L"The .bin file the .cue points to was not found."); return 0; }
    char ser[16]; disc_serial(bin, ser);
    if (_stricmp(ser, DEMO_BOOT)) {
        wchar_t m[600];
        swprintf(m, 600, L"This image boots %hs. The beta crash site, theatre slideshow, beta documents and trailer come from the Gun Survivor demo disc: Rescue Shot "
            L"Bubibo & Biohazard Gun Survivor GunCon Taiou Shooting Taikenban (Japan, SLPM-80522).",
            ser[0] ? ser : "nothing (no SYSTEM.CNF boot line found)");
        fail(m); return 0;
    }
    wchar_t d[MAX_PATH], p[MAX_PATH]; path(d, L"data\\demo"); mkdirs(d); path(p, DEMO_SOURCE);
    char u[MAX_PATH * 3]; WideCharToMultiByte(CP_UTF8, 0, bin, -1, u, sizeof u, NULL, NULL);
    FILE *f = _wfopen(p, L"wb"); if (f) { fprintf(f, "%s\r\n", u); fclose(f); }
    wcscpy(g_demo, bin);
    return 1;
}
/* the demo import's file list = pipeline\re-tyrant\demo74_outputs.json ("files": {"<path under models>": "<sha1>"}).
 * Returns how many of those files are missing under <models> (e.g. L"data\\models"), or -1 when there is no manifest
 * (personal build); *sig = FNV-1a of the file names, so a later batch that adds outputs changes it (2026-11-02). */
static int demo_missing(const wchar_t *models, unsigned *sig) {
    wchar_t mp[MAX_PATH]; path(mp, L"pipeline\\re-tyrant\\demo74_outputs.json");
    *sig = 2166136261u;
    FILE *f = _wfopen(mp, L"rb"); if (!f) return -1;
    static char b[1 << 16]; size_t n = fread(b, 1, sizeof b - 1, f); fclose(f); b[n] = 0;
    char *p = strstr(b, "\"files\""); if (!p) return -1;
    int miss = 0, files = 0;
    for (p += 7;;) {
        char *k = strchr(p, '"'); if (!k) break;
        char *ke = strchr(k + 1, '"'); if (!ke) break;
        char *v = ke + 1; while (*v == ' ' || *v == '\t' || *v == ':') v++;
        if (*v != '"') { p = ke + 1; continue; }
        char *ve = strchr(v + 1, '"'); if (!ve) break;
        if (ve - v - 1 == 40) {
            files++;
            for (char *c = k + 1; c < ke; c++) { *sig ^= (unsigned char)*c; *sig *= 16777619u; }
            *sig ^= '\n'; *sig *= 16777619u;
            char rel[MAX_PATH]; size_t L = ke - k - 1; if (L >= MAX_PATH) L = MAX_PATH - 1;
            memcpy(rel, k + 1, L); rel[L] = 0;
            wchar_t wr[MAX_PATH], full[MAX_PATH], fp[MAX_PATH * 2];
            MultiByteToWideChar(CP_UTF8, 0, rel, -1, wr, MAX_PATH);
            for (wchar_t *c = wr; *c; c++) if (*c == L'/') *c = L'\\';
            swprintf(fp, MAX_PATH * 2, L"%ls\\%ls", models, wr); path(full, fp);
            if (!exists(full)) miss++;
        }
        p = ve + 1;
    }
    return files ? miss : -1;
}
/* does import\steps.txt have a "[DEMO] " step that this copy needs? (the personal build ships the room in web\) */
static int steps_use_demo(void) {
    wchar_t shipped[MAX_PATH], shipped9[MAX_PATH]; path(shipped, L"web\\models\\demo\\STGBG7_4.bin");
    path(shipped9, L"web\\models\\demo\\BIO_trailer.mp4");   /* no manifest: the newest product known to this exe */
    unsigned sig; int wm = demo_missing(L"web\\models", &sig);
    if (wm == 0 || (wm < 0 && exists(shipped) && exists(shipped9))) return 0;
    wchar_t p[MAX_PATH]; path(p, L"import\\steps.txt");
    FILE *f = _wfopen(p, L"rb"); if (!f) return 0;
    char line[8192]; int hit = 0;
    while (!hit && fgets(line, sizeof line, f)) if (!strncmp(line, "[DEMO] ", 7)) hit = 1;
    fclose(f); return hit;
}
static int demo_offer(int again) {
    if (!steps_use_demo()) return 0;
    wchar_t asked[MAX_PATH], d[MAX_PATH]; path(asked, DEMO_ASKED); path(d, L"data\\demo"); mkdirs(d);
    wchar_t made[MAX_PATH], made9[MAX_PATH]; path(made, L"data\\models\\demo\\STGBG7_4.bin");   /* made already (e.g. by /import-test) */
    path(made9, L"data\\models\\demo\\BIO_trailer.mp4");
    /* asked before and declined (nothing made), or the newest product made: do not ask. An import from before the beta
     * documents + trailer (made, no BIO_trailer.mp4) is asked once more (marker data\demo\asked10.txt; asked9.txt did
     * the same for the theatre slideshow). */
    wchar_t asked9[MAX_PATH]; path(asked9, L"data\\demo\\asked10.txt");
    int have = exists(made), have9 = exists(made9);
    /* With the demo manifest (full build, 2026-11-02): an import that lacks any file of the current set is asked once
     * per set; data\demo\asked_set.txt keeps the set's name hash, so each later batch (sounds, title, ...) asks again. */
    unsigned sig; int dm = demo_missing(L"data\\models", &sig);
    wchar_t askset[MAX_PATH]; path(askset, L"data\\demo\\asked_set.txt");
    if (dm >= 0) {
        unsigned old = 0; int had = 0; FILE *g = _wfopen(askset, L"rb");
        if (g) { had = fscanf(g, "%x", &old) == 1; fclose(g); }
        if (((exists(asked) && !have) || (have && dm == 0) || (have && had && old == sig)) && !again) return 0;
    } else if (((exists(asked) && !have) || (have && have9) || (have && exists(asked9))) && !again) return 0;
    if (g_demo_probe) { g_demo_asks = 1; return 0; }   /* /demo-check: report only */
    FILE *f = _wfopen(asked, L"wb"); if (f) fclose(f);
    f = _wfopen(asked9, L"wb"); if (f) fclose(f);
    if (dm >= 0) { f = _wfopen(askset, L"wb"); if (f) { fprintf(f, "%08x\r\n", sig); fclose(f); } }
    wchar_t dq[1600];
    swprintf(dq, 1600, L"%ls" L"Optional: do you also have the Gun Survivor demo disc, Rescue Shot Bubibo & Biohazard Gun Survivor "
            L"GunCon Taiou Shooting Taikenban (Japan, SLPM-80522)?\n\n"
            L"The beta content option \"beta crash site (7/4)\" (F10, off by default) loads its own crash site with the beta "
            L"helicopter in place of the released one, \"theatre slideshow\" shows the demo's pictures on the Movie "
            L"Theater screen, \"beta documents\" shows the demo's own document pages, \"Extras: beta trailer\" plays "
            L"the trailer from the demo disc's menu, and the other beta content options use the demo's own pause map, item "
            L"pictures and room backgrounds.\n\n"
            L"It is only read, not copied. Add the demo disc image now?",
        have ? L"This game update has new content from the demo disc that your earlier import does not have yet. "
               L"Add the demo disc again to get it.\n\n" : L"");
    if (MessageBoxW(NULL, dq, APP_NAME, MB_YESNO | MB_ICONQUESTION) != IDYES) return 0;
    for (;;) {
        wchar_t pick[MAX_PATH] = L"";
        OPENFILENAMEW of = {sizeof of};
        of.lpstrFilter = L"Disc image (*.cue;*.bin)\0*.cue;*.bin\0All files\0*.*\0";
        of.lpstrFile = pick; of.nMaxFile = MAX_PATH; of.lpstrTitle = L"Your Gun Survivor demo disc image (SLPM-80522)";
        of.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST;
        if (!GetOpenFileNameW(&of)) return 0;
        if (demo_take(pick)) return 1;
    }
}

/* Windows shutting down / logging off with the game open (the exit save, 2026-11-02): a hidden top-level window gets
 * WM_QUERYENDSESSION, tells the page through GET /app/wait (server.c) to write its exit save and quit, and holds the
 * session end (ShutdownBlockReasonCreate) until POST /app/quit arrives or 8 s pass. Best effort: Windows may close Edge
 * at the same time. */
static LRESULT CALLBACK endsession_proc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    if (m == WM_QUERYENDSESSION) {
        ShutdownBlockReasonCreate(h, L"Gun Survivor is saving your game");
        server_exit_request();
        WaitForSingleObject((HANDLE)server_quit_event(), 8000);
        ShutdownBlockReasonDestroy(h);
        return TRUE;
    }
    return DefWindowProcW(h, m, w, l);
}
static DWORD WINAPI endsession_thread(LPVOID arg)
{
    (void)arg;
    WNDCLASSW wc = {0}; wc.lpfnWndProc = endsession_proc; wc.hInstance = GetModuleHandleW(NULL); wc.lpszClassName = L"GunSurvivorEndSession";
    RegisterClassW(&wc);
    HWND h = CreateWindowExW(WS_EX_TOOLWINDOW, wc.lpszClassName, L"Gun Survivor", WS_POPUP, 0, 0, 0, 0, NULL, NULL, wc.hInstance, NULL);
    if (!h) return 0;
    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) { TranslateMessage(&msg); DispatchMessageW(&msg); }
    return 0;
}
/* The window is closed by TerminateProcess when the page sits in the leave-page dialog (exit save from the close button):
 * Chromium then marks the profile "Crashed" and would offer to restore pages on the next start. Mark it closed cleanly. */
static void profile_clean(const wchar_t *prof)
{
    wchar_t fp[MAX_PATH]; swprintf(fp, MAX_PATH, L"%ls\\Default\\Preferences", prof);
    FILE *f = _wfopen(fp, L"rb"); if (!f) return;
    fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
    if (n <= 0 || n > (32 << 20)) { fclose(f); return; }
    char *b = malloc(n + 64), *o = malloc(n + 64); size_t got = fread(b, 1, n, f); fclose(f); b[got] = 0;
    const char *A[] = {"\"exit_type\":\"Crashed\"", "\"exited_cleanly\":false"}, *B[] = {"\"exit_type\":\"Normal\"", "\"exited_cleanly\":true"};
    size_t on = 0; int ch = 0;
    for (size_t i = 0; i < got;) {
        int hit = -1;
        for (int k = 0; k < 2; k++) if (!strncmp(b + i, A[k], strlen(A[k]))) hit = k;
        if (hit >= 0) { size_t L = strlen(B[hit]); if (on + L < (size_t)n + 64) { memcpy(o + on, B[hit], L); on += L; } i += strlen(A[hit]); ch = 1; }
        else if (on < (size_t)n + 63) o[on++] = b[i++]; else i++;
    }
    if (ch) {
        wchar_t tmp[MAX_PATH]; swprintf(tmp, MAX_PATH, L"%ls.tmp", fp);
        FILE *g = _wfopen(tmp, L"wb");
        if (g) { int ok = fwrite(o, 1, on, g) == on; fclose(g); if (ok) MoveFileExW(tmp, fp, MOVEFILE_REPLACE_EXISTING); else DeleteFileW(tmp); }
    }
    free(b); free(o);
}

/* Edge mouse gestures off in the game profile (user 2026-11-17: "the final build reacts to mouse browser gestures"; the
 * game uses the right button). Besides the --disable-features switch (server.c) this sets Edge's own user toggle
 * edge_mouse_gesture.enabled = false in Default\Preferences: inserted when the key is missing, flipped when true, a
 * minimal file written when there is none yet (first start). Temp file + replace like profile_clean. */
static void profile_nogesture(const wchar_t *prof)
{
    wchar_t dir[MAX_PATH], fp[MAX_PATH], tmp[MAX_PATH];
    swprintf(dir, MAX_PATH, L"%ls\\Default", prof); swprintf(fp, MAX_PATH, L"%ls\\Preferences", dir); swprintf(tmp, MAX_PATH, L"%ls.tmp", fp);
    CreateDirectoryW(prof, NULL); CreateDirectoryW(dir, NULL);
    const char *K = "\"edge_mouse_gesture\":{", *ON = "\"enabled\":true", *OFF = "\"enabled\":false";
    char *b = NULL, *o = NULL; size_t got = 0, on = 0;
    FILE *f = _wfopen(fp, L"rb");
    if (f) {
        fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
        if (n <= 0 || n > (32 << 20)) { fclose(f); return; }
        b = malloc(n + 1); got = fread(b, 1, n, f); fclose(f); b[got] = 0;
    }
    o = malloc(got + 128);
    if (!b || got < 2 || b[0] != '{') {
        if (b) { free(b); free(o); return; }   /* an unreadable file: leave it to Edge */
        on = (size_t)sprintf(o, "{\"edge_mouse_gesture\":{\"enabled\":false}}");
    } else {
        char *k = strstr(b, K);
        if (!k) { o[0] = '{'; on = 1 + (size_t)sprintf(o + 1, "%s%s},", K, OFF); memcpy(o + on, b + 1, got - 1); on += got - 1; }
        else {
            char *e = strchr(k, '}'), *t = strstr(k, ON);
            if (t && e && t < e) {   /* flip true -> false inside the gesture object */
                size_t a = (size_t)(t - b); memcpy(o, b, a); on = a; memcpy(o + on, OFF, strlen(OFF)); on += strlen(OFF);
                memcpy(o + on, t + strlen(ON), got - a - strlen(ON)); on += got - a - strlen(ON);
            } else if (e && !strstr(k, OFF)) {   /* object without "enabled": add it first */
                size_t a = (size_t)(k - b) + strlen(K); memcpy(o, b, a); on = a; on += (size_t)sprintf(o + on, "%s%s", OFF, k[strlen(K)] == '}' ? "" : ",");
                memcpy(o + on, b + a, got - a); on += got - a;
            } else { free(b); free(o); return; }   /* already off */
        }
    }
    FILE *g = _wfopen(tmp, L"wb");
    if (g) { int ok = fwrite(o, 1, on, g) == on; fclose(g); if (ok) MoveFileExW(tmp, fp, MOVEFILE_REPLACE_EXISTING); else DeleteFileW(tmp); }
    free(b); free(o);
}

int WINAPI wWinMain(HINSTANCE hi, HINSTANCE hp, PWSTR cmd, int show) {
    (void)hi; (void)hp; (void)show;
    GetModuleFileNameW(NULL, g_root, MAX_PATH);
    wchar_t *s = wcsrchr(g_root, L'\\'); if (s) *s = 0;
    wchar_t web[MAX_PATH], data[MAX_PATH], dbin[MAX_PATH], mark[MAX_PATH], done[MAX_PATH], prof[MAX_PATH];
    path(web, L"web"); path(data, L"data"); path(mark, OK_MARK); path(done, DONE_MARK); path(prof, L"data\\profile");
    swprintf(dbin, MAX_PATH, L"%ls\\" DISC_DIR L"\\" DISC_BIN, g_root);
    if (!exists(web)) { fail(L"The web folder is missing: unpack the whole download, not only this file."); return 1; }
    eu_load(); base_load(); re2_load(); demo_load();
    if (cmd && wcsstr(cmd, L"/demo-check")) {
        /* no windows: would the demo disc be offered now? (import_test.txt; touches no marker) */
        unsigned sig; int dm = demo_missing(L"data\\models", &sig), wm = demo_missing(L"web\\models", &sig);
        wchar_t m[300], asked[MAX_PATH]; path(asked, DEMO_ASKED);
        g_quiet = 1;
        swprintf(m, 300, L"demo-check: steps_use_demo=%d data_missing=%d web_missing=%d set=%08x asked=%d",
            steps_use_demo(), dm, wm, sig, exists(asked));
        qlog(m); g_demo_probe = 1; qlog(demo_offer(0) ? L"demo-check: would take a disc" : g_demo_asks ? L"demo-check: would ask" : L"demo-check: would not ask");
        return 0;
    }
    if (cmd && wcsstr(cmd, L"/disc-check")) {
        /* no windows: which disc image in the game folder would a start take, and would it pass? (import_test.txt) */
        wchar_t local[MAX_PATH], m[MAX_PATH + 64]; g_quiet = 1;
        if (!find_local_disc(local)) { qlog(L"disc-check: none found"); return 0; }
        swprintf(m, MAX_PATH + 64, L"disc-check: found %ls", local); qlog(m);
        if (wcsstr(cmd, L"/take")) qlog(import_disc(local) ? L"disc-check: imported" : L"disc-check: refused");
        return 0;
    }
    const wchar_t *t = cmd ? wcsstr(cmd, L"/import-test ") : NULL;
    if (t) {
        /* /import-test <jp image> [/eu <eu image>] [/re2 <re2 image>] [/demo <demo image>] (in this order) */
        wchar_t img[4 * MAX_PATH], eu[MAX_PATH] = L"", re2[MAX_PATH] = L"", demo[MAX_PATH] = L""; t += 13; while (*t == L' ' || *t == L'"') t++;
        wcsncpy(img, t, 4 * MAX_PATH - 1); img[4 * MAX_PATH - 1] = 0;   /* the whole tail: all four paths */
        wchar_t *e = wcsstr(img, L" /demo ");
        if (e) {
            *e = 0; e += 7; while (*e == L' ' || *e == L'"') e++;
            wcsncpy(demo, e, MAX_PATH - 1); demo[MAX_PATH - 1] = 0;
            size_t m = wcslen(demo); while (m && (demo[m - 1] == L'"' || demo[m - 1] == L' ')) demo[--m] = 0;
        }
        e = wcsstr(img, L" /re2 ");
        if (e) {
            *e = 0; e += 6; while (*e == L' ' || *e == L'"') e++;
            wcsncpy(re2, e, MAX_PATH - 1); re2[MAX_PATH - 1] = 0;
            size_t m = wcslen(re2); while (m && (re2[m - 1] == L'"' || re2[m - 1] == L' ')) re2[--m] = 0;
        }
        e = wcsstr(img, L" /eu ");
        if (e) {
            *e = 0; e += 5; while (*e == L' ' || *e == L'"') e++;
            wcsncpy(eu, e, MAX_PATH - 1); eu[MAX_PATH - 1] = 0;
            size_t m = wcslen(eu); while (m && (eu[m - 1] == L'"' || eu[m - 1] == L' ')) eu[--m] = 0;
        }
        size_t n = wcslen(img); while (n && (img[n - 1] == L'"' || img[n - 1] == L' ')) img[--n] = 0;
        g_quiet = 1;
        if (!exists(mark) && !import_disc(img)) return 1;
        if (eu[0] && !g_eu[0] && !eu_take(eu)) return 1;
        if (re2[0] && !re2_take(re2)) return 1;
        if (demo[0] && !demo_take(demo)) return 1;
        if (!run_steps(0)) return 1;
        FILE *f = _wfopen(done, L"wb"); if (f) fclose(f);
        qlog(L"ok"); return 0;
    }
    /* one launcher per copy (2026-11-02): a second start (a double click, or a click while the last session is still
     * closing) used to start a second server on the next port and a second msedge.exe that handed over to the first
     * browser and exited, taking its server with it. Now it waits up to 10 s for the other to finish closing, or
     * brings the running game window to the front and exits. */
    {
        wchar_t mx[64], lo[MAX_PATH]; unsigned hsh = 2166136261u;
        wcsncpy(lo, g_root, MAX_PATH - 1); lo[MAX_PATH - 1] = 0;
        for (wchar_t *c = lo; *c; c++) hsh = (hsh ^ (unsigned)towlower(*c)) * 16777619u;
        swprintf(mx, 64, L"Local\\GunSurvivor-%08x", hsh);
        HANDLE one = CreateMutexW(NULL, FALSE, mx);
        DWORD r = one ? WaitForSingleObject(one, 0) : WAIT_OBJECT_0;
        for (int k = 0; k < 40 && r == WAIT_TIMEOUT; k++) {
            if (window_focus(prof)) return 0;
            r = WaitForSingleObject(one, 250);
        }
        if (r == WAIT_TIMEOUT) { fail(L"Gun Survivor is already running (or still preparing the game)."); return 0; }
    }
    int first = !exists(done) || !exists(mark);   /* complete build: import_done ships, the disc does not */
    /* /pick-disc (start screen "SELECT YOUR GAME COPY", POST /app/pickdisc): choose the disc image again even when one is
     * in place; cancelled or refused with a good disc already imported, the game simply starts as before */
    int pickdisc = cmd && wcsstr(cmd, L"/pick-disc") != NULL;
    if (pickdisc && exists(mark) && exists(dbin)) import_disc(NULL);
    else if (!exists(mark) || !exists(dbin)) {
        wchar_t local[MAX_PATH];
        /* a refused image in the folder (bad dump, .iso) has said why; then the file dialog, as without one */
        if (!(find_local_disc(local) && import_disc(local)) && !import_disc(NULL)) return 1;
    }
    if (!exists(done)) {
        /* no second-disc question for the language any more (user 2026-12-03 "just one is enough"): the EU or Russian disc
         * picked as THE disc is the language disc too (import_from_eu); eu_offer is kept, unused */
        re2_offer(0); demo_offer(0);
        progress_open();
        if (!run_steps(0)) return 1;
        FILE *f = _wfopen(done, L"wb"); if (f) fclose(f);
        progress_close();
    } else {
        /* a copy imported before: only the steps of an optional disc added now (a failure there warns and the game
         * starts anyway) */
        int r = re2_offer(cmd && wcsstr(cmd, L"/add-re2") != NULL), d = demo_offer(cmd && wcsstr(cmd, L"/add-demo") != NULL);
        if (r || d) { progress_open(); if (r) run_steps(1); if (d) run_steps(2); progress_close(); }
    }
    if (first) {
        if (!make_shortcut()) fail(L"The game is ready, but the desktop shortcut could not be made.\nStart \"Gun Survivor.exe\" in the game folder.");
        MessageBoxW(NULL, L"Your disc checks out and the game is ready. A \"Gun Survivor\" shortcut is on your desktop.\n\n"
            L"F10 opens the options. The game starts now.", APP_NAME, MB_ICONINFORMATION);
    }
    if (!server_start(web, data, dbin)) { fail(L"Could not open the game's local server (no free port between 47615 and 47714)."); return 1; }
    int full = cmd && wcsstr(cmd, L"/fullscreen");
    profile_clean(prof);
    profile_nogesture(prof);
    CloseHandle(CreateThread(NULL, 0, endsession_thread, NULL, 0, NULL));
    if (!(cmd && wcsstr(cmd, L"/bubbles"))) screen_bubbles_off();
    /* one exe per mode (user 2026-12-08: "Create additional separate exe for PC, WebXR and SteamVR modes in the folder,
     * some people want separate shortcuts that run straight into the mode they want"): copies of this exe named
     * "Gun Survivor PC.exe" / "Gun Survivor WebXR.exe" / "Gun Survivor SteamVR.exe" (or the switches /pc /webxr
     * /steamvr) skip the start menu: PC = the page starts the game (?go=pc, startvid.js); WebXR / SteamVR = the mode is
     * stored first (Edge takes its OpenXR runtime when it starts), then the page enters VR as after a mode restart
     * (?xrgo=1 + the F24 key from POST /app/xrkick) */
    const wchar_t *page = L"play.html";
    {
        wchar_t me[MAX_PATH]; GetModuleFileNameW(NULL, me, MAX_PATH);
        wchar_t *b = wcsrchr(me, L'\\'); b = b ? b + 1 : me; _wcslwr(b);
        int st = wcsstr(b, L"steamvr") || (cmd && wcsstr(cmd, L"/steamvr"));
        int wx = !st && (wcsstr(b, L"webxr") || (cmd && wcsstr(cmd, L"/webxr")));
        int pc = !st && !wx && (wcsstr(b, L" pc.") || wcsstr(b, L"-pc.") || wcsstr(b, L"_pc.") || (cmd && wcsstr(cmd, L"/pc")));
        if (st || wx) { xrrt_set_pick(data, st ? L"steamvr" : L"webxr"); page = L"play.html?xrgo=1"; }
        else if (pc) page = L"play.html?go=pc";
        app_log("start mode: %s", st ? "steamvr exe" : wx ? "webxr exe" : pc ? "pc exe" : "menu");
    }
    int wr = window_run(prof, page, full);
    /* WEBXR / STEAMVR MODE START asked for the other OpenXR runtime (POST /app/xrmode): Edge again, on it, and the page
     * enters VR at once (?xrgo=1, its gesture from POST /app/xrkick) */
    while (wr == 1 && server_relaunch()) { profile_clean(prof); wr = window_run(prof, L"play.html?xrgo=1", full); }
    dbg_finish();
    if (wr == 1 && server_pickdisc()) {
        /* the start screen asked for the disc picker: a fresh launcher with /pick-disc (it waits on the one-per-copy mutex
         * until this process has gone) */
        wchar_t exe[MAX_PATH], cl[2 * MAX_PATH + 40];
        GetModuleFileNameW(NULL, exe, MAX_PATH);
        swprintf(cl, 2 * MAX_PATH + 40, L"\"%ls\" /pick-disc%ls", exe, full ? L" /fullscreen" : L"");
        STARTUPINFOW si = {sizeof si}; PROCESS_INFORMATION pi;
        if (CreateProcessW(exe, cl, NULL, NULL, FALSE, 0, NULL, g_root, &si, &pi)) { CloseHandle(pi.hThread); CloseHandle(pi.hProcess); }
        else fail(L"Could not restart Gun Survivor to choose the disc image.\nStart \"Gun Survivor.exe\" /pick-disc in the game folder.");
        return 0;
    }
    if (!wr)
        fail(L"Gun Survivor runs in a Microsoft Edge window, and Edge was not found.\nInstall Microsoft Edge and start the game again.");
    else if (wr == 2)
        fail(L"The game window (Microsoft Edge) did not open after three tries.\nDetails are in data\\launcher.log.");
    return 0;
}
