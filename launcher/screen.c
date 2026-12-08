/* Gun Survivor app: screen modes of the Edge game window (F10 > Picture > screen mode; Alt+Enter in app.js).
 *
 * The host is Microsoft Edge in --app mode, and a Chromium window has no exclusive full screen. The three modes are:
 *   windowed    a normal framed window; its picture area is the F10 resolution (made smaller to fit the monitor's
 *               work area when it is larger, same shape), centred on the monitor the window is on
 *   borderless  the browser's own frameless window covering the whole monitor (Chromium's F11 state). Toggled here
 *               with WM_COMMAND IDC_FULLSCREEN (34030, Chromium's command id, executed by BrowserView for any window
 *               command): measured 2026-11-02 on Edge, style 16CF0000 -> 160B0000, rect = the monitor, page 1920x1080.
 *               A window with its frame styles removed is NOT usable: Chromium still draws its 30 px title bar inside
 *               the client area, and an oversized window clipped by a region is capped at the max track height.
 *   fullscreen  the page's Fullscreen API (document.documentElement.requestFullscreen + keyboard lock on Esc), owned by
 *               app.js; the window state under it is the last of the other two, so leaving full screen returns there.
 *               Nothing to do here except remember it.
 * State file data\screen.txt: "mode last w h iw ih" (iw/ih = window size minus page size in a framed window, device px,
 * from the page size it reports; 0 = estimate from the frame). Read at start: borderless starts Edge with
 * --start-fullscreen, and so does fullscreen whose last mode is borderless.
 *   GET  /app/screen                       state + the window's measured style / rect / page size (JSON)
 *   POST /app/screen?mode=&last=&w=&h=&pw=&ph=   apply and save (pw/ph = the page size in device px, framed window only);
 *                                          replies like GET after applying
 */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#include "server.h"

#define IDC_FULLSCREEN 34030
static wchar_t s_file[MAX_PATH];
static char s_mode[16] = "windowed", s_last[16] = "borderless";   /* windowed by default (user 2026-12-08: "make the launcher windowed by default"); data/screen.txt keeps a player's own choice */
static int s_w, s_h, s_iw, s_ih;
static DWORD s_pid;
static CRITICAL_SECTION s_cs;

static int mode_ok(const char *m) { return !strcmp(m, "windowed") || !strcmp(m, "borderless") || !strcmp(m, "fullscreen"); }

void screen_init(const wchar_t *data_dir)
{
    InitializeCriticalSection(&s_cs);
    swprintf(s_file, MAX_PATH, L"%ls\\screen.txt", data_dir);
    FILE *f = _wfopen(s_file, L"rb");
    if (!f) return;
    char m[16] = "", l[16] = ""; int w = 0, h = 0, iw = 0, ih = 0;
    if (fscanf(f, "%15s %15s %d %d %d %d", m, l, &w, &h, &iw, &ih) >= 2 && mode_ok(m) && mode_ok(l) && strcmp(l, "fullscreen")) {
        strcpy(s_mode, m); strcpy(s_last, l);
        if (w >= 320 && h >= 200 && w <= 16384 && h <= 16384) { s_w = w; s_h = h; }
        if (iw > 0 && ih > 0 && iw < 400 && ih < 400) { s_iw = iw; s_ih = ih; }
    }
    fclose(f);
}

int screen_start_fs(void)
{
    return !strcmp(s_mode, "borderless") || (!strcmp(s_mode, "fullscreen") && !strcmp(s_last, "borderless"));
}

void screen_set_pid(unsigned long pid) { s_pid = pid; }

static void save(void)
{
    wchar_t tmp[MAX_PATH]; swprintf(tmp, MAX_PATH, L"%ls.tmp", s_file);
    FILE *f = _wfopen(tmp, L"wb"); if (!f) return;
    fprintf(f, "%s %s %d %d %d %d\n", s_mode, s_last, s_w, s_h, s_iw, s_ih);
    int ok = !fclose(f);
    if (ok) MoveFileExW(tmp, s_file, MOVEFILE_REPLACE_EXISTING);
}

/* the Edge window: the largest visible Chromium top-level window of the browser process window_run started */
struct fw { DWORD pid; HWND h; long long area; };
static BOOL CALLBACK enum_cb(HWND h, LPARAM lp)
{
    struct fw *f = (struct fw *)lp; DWORD p = 0; wchar_t c[64];
    GetWindowThreadProcessId(h, &p);
    if (p != f->pid || !IsWindowVisible(h) || !GetClassNameW(h, c, 64) || wcscmp(c, L"Chrome_WidgetWin_1")) return TRUE;
    RECT r; GetWindowRect(h, &r);
    long long a = (long long)(r.right - r.left) * (r.bottom - r.top);
    if (a > f->area) { f->area = a; f->h = h; }
    return TRUE;
}
static HWND find_win(void)
{
    struct fw f = {s_pid, NULL, 0};
    if (s_pid) EnumWindows(enum_cb, (LPARAM)&f);
    return f.h;
}
/* Refresh rate of the monitor the game window is on (the primary one before the window exists), for the VSync-off
 * frame cap (server.c vsync_http, app.js: off = at most 2x this). EnumDisplaySettings per monitor; 1 or 0 = "hardware
 * default" in Windows, reported as 60. */
int screen_hz(void)
{
    HWND h = find_win();
    HMONITOR m = h ? MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST) : MonitorFromPoint((POINT){0, 0}, MONITOR_DEFAULTTOPRIMARY);
    MONITORINFOEXW mi; mi.cbSize = sizeof mi;
    DEVMODEW dm; memset(&dm, 0, sizeof dm); dm.dmSize = sizeof dm;
    if (!GetMonitorInfoW(m, (MONITORINFO *)&mi) || !EnumDisplaySettingsW(mi.szDevice, ENUM_CURRENT_SETTINGS, &dm)) return 60;
    return dm.dmDisplayFrequency > 1 ? (int)dm.dmDisplayFrequency : 60;
}
/* Edge's exclusive-access bubble (user 2026-11-24: "Don't show localhost address message when running the game, makes
 * you know you're in a browser"). On pointer lock Edge 158 shows "127.0.0.1:<port> - To show your cursor, press Esc"
 * (en-US.pak "$1 - To show your cursor, press |$2|"; the same bubble carries the full screen and download notices), and
 * no switch or policy turns it off. Measured with a test Edge --app window (scratchpad plt/probe.ps1): a visible
 * Chrome_WidgetWin_1 popup of the browser process, owned by the game window, style 96000000, ex-style 080000A8
 * (NOACTIVATE | TOOLWINDOW | TRANSPARENT | TOPMOST), 450x57 at the top centre. ShowWindow(SW_HIDE) on it
 * leaves the window bare; Edge shows it again during its fade (12 hides in 2.5 s when polled), so it is hidden on every
 * EVENT_OBJECT_SHOW of the browser process (no frame of it reaches the screen), with a 100 ms sweep behind that.
 * Pointer lock and Esc are unchanged: only the notice is gone. /bubbles on the command line keeps it (A/B). */
#define BUB_EX (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_TOPMOST)
static int s_bub_hidden;
static int bubble_is(HWND h, int shown)
{
    DWORD p = 0; wchar_t c[64]; RECT r;
    GetWindowThreadProcessId(h, &p);
    if (!s_pid || p != s_pid || (shown && !IsWindowVisible(h)) || !GetClassNameW(h, c, 64) || wcscmp(c, L"Chrome_WidgetWin_1")) return 0;
    if ((GetWindowLongPtrW(h, GWL_EXSTYLE) & BUB_EX) != BUB_EX || !(GetWindowLongPtrW(h, GWL_STYLE) & WS_POPUP)) return 0;
    HWND o = GetWindow(h, GW_OWNER); DWORD op = 0;
    if (!o) return 0;
    GetWindowThreadProcessId(o, &op);
    if (op != s_pid || !GetWindowRect(h, &r) || r.bottom - r.top > 160) return 0;
    return 1;
}
/* 2026-11-24 (user: "the cursor message still appears briefly on left mouse click"): SW_HIDE alone flashed. Chromium
   re-shows the bubble on every animation step (~20 ms), so hide and show fought (16 shows per click) and a screen frame
   still caught it. The bubble window is created once (already with its ex style) and reused, so it is made layered with
   alpha 0 at EVENT_OBJECT_CREATE, ~30 ms before its first show: measured 0 frames on screen, 1 show. Layered +
   WS_EX_TRANSPARENT = invisible and click-through. SW_HIDE stays only for when the alpha call fails. */
static void bubble_hide(HWND h, int shown)
{
    if (!bubble_is(h, shown)) return;
    LONG_PTR ex = GetWindowLongPtrW(h, GWL_EXSTYLE);
    int ok = 1;
    if (!(ex & WS_EX_LAYERED)) {
        SetWindowLongPtrW(h, GWL_EXSTYLE, ex | WS_EX_LAYERED);
        ok = SetLayeredWindowAttributes(h, 0, 0, LWA_ALPHA);
        if (!s_bub_hidden++) app_log("Edge notice bubble made invisible (pointer lock / full screen)%s", ok ? "" : ", alpha failed: hiding");
    }
    if (!ok && IsWindowVisible(h)) ShowWindow(h, SW_HIDE);
}
static void CALLBACK bubble_ev(HWINEVENTHOOK k, DWORD ev, HWND h, LONG obj, LONG ch, DWORD th, DWORD t)
{
    (void)k; (void)ch; (void)th; (void)t;
    if (h && obj == OBJID_WINDOW) bubble_hide(h, ev == EVENT_OBJECT_SHOW);
}
static BOOL CALLBACK bubble_sweep(HWND h, LPARAM lp) { (void)lp; bubble_hide(h, 0); return TRUE; }
static DWORD WINAPI bubble_thread(LPVOID a)
{
    (void)a;
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL);   /* the event is async: answer it before Edge shows */
    SetWinEventHook(EVENT_OBJECT_CREATE, EVENT_OBJECT_SHOW, NULL, bubble_ev, 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
    SetTimer(NULL, 0, 100, NULL);
    MSG m;
    while (GetMessageW(&m, NULL, 0, 0) > 0) {
        if (m.message == WM_TIMER && s_pid) EnumWindows(bubble_sweep, 0);
        DispatchMessageW(&m);
    }
    return 0;
}
void screen_bubbles_off(void) { CloseHandle(CreateThread(NULL, 0, bubble_thread, NULL, 0, NULL)); }
static int is_fs(HWND h) { return !(GetWindowLongPtrW(h, GWL_STYLE) & WS_CAPTION); }
static void toggle_fs(HWND h, int want)
{
    if (is_fs(h) == want) return;
    if (!want && IsIconic(h)) ShowWindow(h, SW_RESTORE);
    PostMessageW(h, WM_COMMAND, IDC_FULLSCREEN, 0);
    for (int i = 0; i < 80 && is_fs(h) != want; i++) Sleep(25);
    Sleep(60);   /* Chromium sets the style first, then the bounds */
}
static UINT win_dpi(HWND h)
{
    typedef UINT (WINAPI *F)(HWND);
    static F f; static int tried;
    if (!tried) { tried = 1; f = (F)(void *)GetProcAddress(GetModuleHandleW(L"user32.dll"), "GetDpiForWindow"); }
    UINT d = f ? f(h) : 96; return d ? d : 96;
}
/* windowed: size the window so its page area is the resolution, fitted into the work area */
static void size_window(HWND h, int *cw, int *ch)
{
    if (IsZoomed(h) || IsIconic(h)) ShowWindow(h, SW_RESTORE);
    MONITORINFO mi = {sizeof mi};
    GetMonitorInfoW(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST), &mi);
    RECT wr, cr; GetWindowRect(h, &wr); GetClientRect(h, &cr);
    int iw = s_iw, ih = s_ih;
    if (iw <= 0 || ih <= 0) {   /* no page measurement yet: the frame from Windows + Chromium's caption (31 px at 96 dpi) */
        iw = (wr.right - wr.left) - cr.right;
        ih = (wr.bottom - wr.top) - cr.bottom + MulDiv(31, win_dpi(h), 96);
    }
    int ww = mi.rcWork.right - mi.rcWork.left, wh = mi.rcWork.bottom - mi.rcWork.top;
    double w = s_w > 0 ? s_w : 1600, hh = s_h > 0 ? s_h : 900, mw = ww - iw, mh = wh - ih;
    if (w > mw || hh > mh) { double k = mw / w < mh / hh ? mw / w : mh / hh; w *= k; hh *= k; }
    *cw = (int)(w + 0.5); *ch = (int)(hh + 0.5);
    int W = *cw + iw, H = *ch + ih;
    SetWindowPos(h, NULL, mi.rcWork.left + (ww - W) / 2, mi.rcWork.top + (wh - H) / 2, W, H, SWP_NOZORDER | SWP_NOACTIVATE);
}

static int qint(const char *q, const char *k)
{
    char key[16]; snprintf(key, sizeof key, "%s=", k);
    for (const char *p = q; (p = strstr(p, key)); p++) if (p == q || p[-1] == '&') return atoi(p + strlen(key));
    return -1;
}
static void qstr(const char *q, const char *k, char *out, int cap)
{
    char key[16]; snprintf(key, sizeof key, "%s=", k);
    for (const char *p = q; (p = strstr(p, key)); p++) if (p == q || p[-1] == '&') {
        p += strlen(key); int n = 0; while (p[n] && p[n] != '&' && n < cap - 1) { out[n] = p[n]; n++; } out[n] = 0; return;
    }
}

/* post: 1 = POST (apply); q = the query string without '?'. Writes JSON into out, returns its length. */
int screen_http(int post, const char *q, char *out, int cap)
{
    typedef HANDLE (WINAPI *SD)(HANDLE);   /* this thread per-monitor aware: Edge's window rects in device pixels */
    SD sd = (SD)(void *)GetProcAddress(GetModuleHandleW(L"user32.dll"), "SetThreadDpiAwarenessContext");
    if (sd) sd((HANDLE)(intptr_t)-4);
    EnterCriticalSection(&s_cs);
    HWND h = find_win();
    int cw = 0, ch = 0;
    if (post) {
        char m[16] = "", l[16] = ""; qstr(q, "mode", m, 16); qstr(q, "last", l, 16);
        int w = qint(q, "w"), hh = qint(q, "h"), pw = qint(q, "pw"), ph = qint(q, "ph");
        if (w >= 320 && hh >= 200 && w <= 16384 && hh <= 16384) { s_w = w; s_h = hh; }
        if (h && !is_fs(h) && !IsIconic(h) && pw > 0 && ph > 0) {   /* frame + caption = window size - the page's size, in a framed window */
            RECT r; GetWindowRect(h, &r);
            int iw = (r.right - r.left) - pw, ih = (r.bottom - r.top) - ph;
            if (iw >= 0 && ih > 0 && iw < 400 && ih < 400) { s_iw = iw; s_ih = ih; }
        }
        if (mode_ok(l) && strcmp(l, "fullscreen")) strcpy(s_last, l);
        if (mode_ok(m)) {
            strcpy(s_mode, m);
            if (strcmp(m, "fullscreen")) strcpy(s_last, m);
            if (h && !strcmp(m, "borderless")) toggle_fs(h, 1);
            else if (h && !strcmp(m, "windowed")) { toggle_fs(h, 0); size_window(h, &cw, &ch); }
        }
        save();
    }
    RECT r = {0}, c = {0}; LONG_PTR st = 0;
    if (h) { GetWindowRect(h, &r); GetClientRect(h, &c); st = GetWindowLongPtrW(h, GWL_STYLE); }
    int n = snprintf(out, cap, "{\"mode\":\"%s\",\"last\":\"%s\",\"w\":%d,\"h\":%d,\"iw\":%d,\"ih\":%d,\"win\":%d,\"fs\":%d,"
                     "\"style\":\"%08lX\",\"x\":%ld,\"y\":%ld,\"ww\":%ld,\"wh\":%ld,\"cw\":%d,\"ch\":%d}",
                     s_mode, s_last, s_w, s_h, s_iw, s_ih, h != NULL, h ? is_fs(h) : 0, (unsigned long)st,
                     r.left, r.top, r.right - r.left, r.bottom - r.top, cw, ch);
    LeaveCriticalSection(&s_cs);
    return n;
}

/* VR mode switch (user 2026-12-07, start menu WEBXR / STEAMVR MODE START): after the launcher starts Edge again on the
 * other OpenXR runtime, WebXR still wants a user gesture for requestSession. The page asks (POST /app/xrkick) and this
 * puts the game window in front and presses F24 there, a real key press (SendInput), which Edge counts as user
 * activation; the page enters VR on that key (vrapp.js). Returns 1 when the key went to the game window. */
int screen_kick(void)
{
    HWND h = find_win(); if (!h) return 0;
    if (GetForegroundWindow() != h) {
        INPUT a[2] = {0}; a[0].type = a[1].type = INPUT_KEYBOARD; a[0].ki.wVk = a[1].ki.wVk = VK_MENU; a[1].ki.dwFlags = KEYEVENTF_KEYUP;
        SendInput(2, a, sizeof(INPUT));            /* an Alt tap lets SetForegroundWindow work from a background process */
        SetForegroundWindow(h); Sleep(60);
    }
    if (GetForegroundWindow() != h) return 0;
    INPUT k[2] = {0}; k[0].type = k[1].type = INPUT_KEYBOARD; k[0].ki.wVk = k[1].ki.wVk = VK_F24; k[1].ki.dwFlags = KEYEVENTF_KEYUP;
    return SendInput(2, k, sizeof(INPUT)) == 2;
}
