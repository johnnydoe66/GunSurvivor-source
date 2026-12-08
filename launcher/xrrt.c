/* VR runtime choice (user 2026-12-07: "People were complaining about SteamVR not working with this build ... make both
 * current version and Steam VR work"). Edge's WebXR talks to ONE OpenXR runtime: the system's active one
 * (HKLM\SOFTWARE\Khronos\OpenXR\1 ActiveRuntime). A player with SteamVR running while Meta Quest Link (or WMR) is the
 * active runtime gets the wrong one, and the other way round. The OpenXR loader takes XR_RUNTIME_JSON from the
 * environment before the registry, so the launcher sets it for the Edge it starts:
 *   data\xrruntime.txt  "system" (default): the system's runtime;  "auto": SteamVR when SteamVR is running at game start
 *                       (was the default until the 2026-12-07 headset test: Quest 2 over Link + SteamVR showed "Waiting"
 *                       forever even for a bare WebXR page, so Quest players with SteamVR open were sent into a dead end)
 *                       "system": always the system's runtime;  or the full path of a runtime .json
 *   GET  /app/xrrt              {"pick":"auto","active":"<json>","used":"<json or empty>","list":[{"name":..,"path":..}]}
 *   POST /app/xrrt?pick=auto|system|<n>   n = index in list; applies at the next start of the game (Edge keeps its env)
 * SANDBOX (2026-12-07 headset tests, Quest 2 over Link + SteamVR 2.19.6, Edge 158): Edge runs its XR device service as an
 * LPAC AppContainer at low integrity (--service-sandbox-type=xr_compositing; --disable-features=XRSandbox changes nothing).
 * Under SteamVR the session starts (3.7 s), poses and input run at 72 fps, but SteamVR shows "Microsoft Edge Waiting..."
 * forever: the frames never reach vrcompositor (no vrclient_msedge.txt is ever written). Granting the AppContainer groups
 * read+execute on the Steam folder did NOT help (tested, reverted): the IPC to the compositor is blocked, not the files.
 * --no-sandbox: the picture shows (user: "works"). The game window only ever loads the launcher's own 127.0.0.1 page, so
 * Edge starts with --no-sandbox (+ --test-type, no warning bar) whenever this PC has a VR runtime; PCs without VR keep it.
 * "auto" is the default again: SteamVR running at game start = SteamVR, else the system's runtime. */
#include <windows.h>
#include <tlhelp32.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include "server.h"

#define XRRT_MAX 16
static wchar_t s_dir[MAX_PATH];
static wchar_t s_list[XRRT_MAX][MAX_PATH]; static int s_n;
static wchar_t s_used[MAX_PATH];        /* what this Edge was started with ("" = the system's) */
static int s_vr;                        /* this Edge talks to SteamVR (STEAMVR MODE) */
static int s_nosb;                      /* a VR runtime exists: Edge without sandbox */

static int fexists(const wchar_t *p) { DWORD a = GetFileAttributesW(p); return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY); }
static void add(const wchar_t *p)
{
    if (!p[0] || s_n >= XRRT_MAX || !fexists(p)) return;
    wchar_t full[MAX_PATH]; if (!GetFullPathNameW(p, MAX_PATH, full, NULL)) return;
    for (int i = 0; i < s_n; i++) if (!_wcsicmp(s_list[i], full)) return;
    wcscpy(s_list[s_n++], full);
}
static void active(wchar_t *out)
{
    DWORD n = MAX_PATH * sizeof(wchar_t); out[0] = 0;
    if (RegGetValueW(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Khronos\\OpenXR\\1", L"ActiveRuntime", RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ,
                     NULL, out, &n) != ERROR_SUCCESS) out[0] = 0;
}
/* SteamVR: <steam>\steamapps\libraryfolders.vdf lists every library ("path" lines); SteamVR registers itself as an
 * available runtime only once it was made the active one, so it is looked for here */
static int steamvr(wchar_t *out)
{
    wchar_t sp[MAX_PATH]; DWORD n = sizeof sp; out[0] = 0;
    if (RegGetValueW(HKEY_CURRENT_USER, L"Software\\Valve\\Steam", L"SteamPath", RRF_RT_REG_SZ, NULL, sp, &n) != ERROR_SUCCESS) return 0;
    for (wchar_t *c = sp; *c; c++) if (*c == L'/') *c = L'\\';
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\steamapps\\common\\SteamVR\\steamxr_win64.json", sp);
    if (fexists(p)) { wcscpy(out, p); return 1; }
    swprintf(p, MAX_PATH, L"%ls\\steamapps\\libraryfolders.vdf", sp);
    FILE *f = _wfopen(p, L"rb"); if (!f) return 0;
    char line[1024];
    while (fgets(line, sizeof line, f)) {
        char *k = strstr(line, "\"path\""); if (!k) continue;
        char *a = strchr(k + 6, '"'); if (!a) continue;
        char *b = strchr(a + 1, '"'); if (!b) continue;
        *b = 0;
        char lib[MAX_PATH * 2]; int j = 0;   /* VDF escapes backslashes */
        for (char *c = a + 1; *c && j < (int)sizeof lib - 1; c++) { if (c[0] == '\\' && c[1] == '\\') c++; lib[j++] = *c; }
        lib[j] = 0;
        wchar_t wl[MAX_PATH]; MultiByteToWideChar(CP_UTF8, 0, lib, -1, wl, MAX_PATH);
        swprintf(p, MAX_PATH, L"%ls\\steamapps\\common\\SteamVR\\steamxr_win64.json", wl);
        if (fexists(p)) { wcscpy(out, p); fclose(f); return 1; }
    }
    fclose(f); return 0;
}
static void scan(void)
{
    s_n = 0;
    wchar_t a[MAX_PATH]; active(a); add(a);
    HKEY k;
    if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Khronos\\OpenXR\\1\\AvailableRuntimes", 0, KEY_READ, &k) == ERROR_SUCCESS) {
        for (DWORD i = 0;; i++) {
            wchar_t name[MAX_PATH]; DWORD nn = MAX_PATH, ty, v = 0, vn = sizeof v;
            if (RegEnumValueW(k, i, name, &nn, NULL, &ty, (BYTE *)&v, &vn) != ERROR_SUCCESS) break;
            if (ty == REG_DWORD && v == 0) add(name);   /* 0 = enabled */
        }
        RegCloseKey(k);
    }
    wchar_t s[MAX_PATH]; if (steamvr(s)) add(s);
    wchar_t p[MAX_PATH];
    ExpandEnvironmentStringsW(L"%ProgramFiles%\\Oculus\\Support\\oculus-runtime\\oculus_openxr_64.json", p, MAX_PATH); add(p);
    ExpandEnvironmentStringsW(L"%SystemRoot%\\System32\\MixedRealityRuntime.json", p, MAX_PATH); add(p);
}
static const char *rt_name(const wchar_t *p)
{
    wchar_t l[MAX_PATH]; wcsncpy(l, p, MAX_PATH - 1); l[MAX_PATH - 1] = 0; _wcslwr(l);
    if (wcsstr(l, L"steamxr")) return "SteamVR";
    if (wcsstr(l, L"oculus")) return "Meta Quest Link (Oculus)";
    if (wcsstr(l, L"mixedreality")) return "Windows Mixed Reality";
    if (wcsstr(l, L"virtualdesktop") || wcsstr(l, L"virtual desktop")) return "Virtual Desktop (VDXR)";
    if (wcsstr(l, L"pico")) return "PICO Connect";
    if (wcsstr(l, L"varjo")) return "Varjo";
    if (wcsstr(l, L"vive")) return "VIVE";
    return "";
}
static int running(const wchar_t *const *exe, int n)
{
    HANDLE sn = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0); if (sn == INVALID_HANDLE_VALUE) return 0;
    PROCESSENTRY32W e = {sizeof e}; int hit = 0;
    for (BOOL ok = Process32FirstW(sn, &e); ok && !hit; ok = Process32NextW(sn, &e))
        for (int i = 0; i < n; i++) if (!_wcsicmp(e.szExeFile, exe[i])) hit = 1;
    CloseHandle(sn); return hit;
}
static void pick_get(wchar_t *out)
{
    wchar_t fp[MAX_PATH]; swprintf(fp, MAX_PATH, L"%lsxrruntime.txt", s_dir); wcscpy(out, L"webxr");   /* start menu buttons write webxr / steamvr (user 2026-12-07: auto broke the Quest Link path) */
    FILE *f = _wfopen(fp, L"rb"); if (!f) return;
    char b[MAX_PATH * 3] = ""; size_t n = fread(b, 1, sizeof b - 1, f); fclose(f); b[n] = 0;
    while (n && (b[n - 1] == '\r' || b[n - 1] == '\n' || b[n - 1] == ' ')) b[--n] = 0;
    if (n) MultiByteToWideChar(CP_UTF8, 0, b, -1, out, MAX_PATH);
}
static void pick_put(const wchar_t *v)
{
    wchar_t fp[MAX_PATH], tmp[MAX_PATH]; swprintf(fp, MAX_PATH, L"%lsxrruntime.txt", s_dir); swprintf(tmp, MAX_PATH, L"%lsxrruntime.txt.tmp", s_dir);
    char u[MAX_PATH * 3]; WideCharToMultiByte(CP_UTF8, 0, v, -1, u, sizeof u, NULL, NULL);
    FILE *f = _wfopen(tmp, L"wb"); if (!f) return;
    fprintf(f, "%s\r\n", u); fflush(f); fclose(f);
    MoveFileExW(tmp, fp, MOVEFILE_REPLACE_EXISTING);
}

/* "Gun Survivor WebXR.exe" / "Gun Survivor SteamVR.exe" (launcher.c start_mode): the mode is stored before Edge starts,
 * exactly as the start menu button would store it */
void xrrt_set_pick(const wchar_t *data_dir, const wchar_t *v)
{
    wcsncpy(s_dir, data_dir, MAX_PATH - 2); s_dir[MAX_PATH - 2] = 0;
    size_t L = wcslen(s_dir); if (L && s_dir[L - 1] != L'\\' && s_dir[L - 1] != L'/') wcscat(s_dir, L"\\");
    pick_put(v);
}

/* data dir with a trailing backslash; call before window_run starts Edge */
void xrrt_apply(const wchar_t *data_dir)
{
    wcsncpy(s_dir, data_dir, MAX_PATH - 2); s_dir[MAX_PATH - 2] = 0;
    size_t L = wcslen(s_dir); if (L && s_dir[L - 1] != L'\\' && s_dir[L - 1] != L'/') wcscat(s_dir, L"\\");
    wchar_t pick[MAX_PATH], act[MAX_PATH], svr[MAX_PATH]; pick_get(pick); active(act); s_used[0] = 0;
    if (!_wcsicmp(pick, L"steamvr")) { if (steamvr(svr) && _wcsicmp(svr, act)) wcscpy(s_used, svr); }
    else if (!_wcsicmp(pick, L"auto")) {
        static const wchar_t *const vr[] = {L"vrserver.exe", L"vrmonitor.exe", L"vrcompositor.exe"};
        if (running(vr, 3) && steamvr(svr) && _wcsicmp(svr, act)) wcscpy(s_used, svr);
    } else if (_wcsicmp(pick, L"system") && _wcsicmp(pick, L"webxr") && fexists(pick) && _wcsicmp(pick, act)) wcscpy(s_used, pick);
    SetEnvironmentVariableW(L"XR_RUNTIME_JSON", s_used[0] ? s_used : NULL);
    char a[MAX_PATH * 3], u[MAX_PATH * 3], p[MAX_PATH * 3];
    WideCharToMultiByte(CP_UTF8, 0, act, -1, a, sizeof a, NULL, NULL); WideCharToMultiByte(CP_UTF8, 0, s_used, -1, u, sizeof u, NULL, NULL);
    WideCharToMultiByte(CP_UTF8, 0, pick, -1, p, sizeof p, NULL, NULL);
    /* the sandbox goes off only for SteamVR (its compositor never gets the frames otherwise); WebXR mode starts Edge
     * exactly as before 2026-12-07, the path that worked with Quest Link */
    s_vr = xrrt_steam(); s_nosb = act[0] || s_used[0] || steamvr(svr);
    app_log("vr runtime: pick %s, system %s, edge gets %s, mode %s, sandbox %s", p, a[0] ? a : "(none)", u[0] ? u : "the system's",
            s_vr ? "steamvr" : "webxr", s_nosb ? "off" : "on");
}
/* no sandbox on any PC with a VR runtime (user 2026-12-07 "I want the handoff to be instant"): Meta measured a sandboxed
 * Chromium WebXR start at ~55 s against ~1 s without (the XR service process); SteamVR needs it off anyway (see top) */
int xrrt_nosandbox(void) { return s_nosb; }
/* 1: the Edge being started talks to SteamVR (picked, or SteamVR is the system's runtime) */
int xrrt_steam(void)
{
    wchar_t act[MAX_PATH]; active(act);
    const wchar_t *r = s_used[0] ? s_used : act;
    wchar_t l[MAX_PATH]; wcsncpy(l, r, MAX_PATH - 1); l[MAX_PATH - 1] = 0; _wcslwr(l);
    return wcsstr(l, L"steamxr") != NULL;
}
/* POST /app/xrmode?m=webxr|steamvr (start menu buttons): stores the mode; {"restart":1} when the running Edge talks to
 * the other runtime (Edge takes its OpenXR runtime when it starts, so the launcher starts it again, see server.c) */
int xrrt_mode_http(const char *q, int *restart, char *js, int cap)
{
    int want = strstr(q, "m=steamvr") != NULL, have = s_vr;
    pick_put(want ? L"steamvr" : L"webxr");
    *restart = want != have;
    if (want) { wchar_t svr[MAX_PATH]; if (!steamvr(svr)) { *restart = 0; return snprintf(js, cap, "{\"restart\":0,\"mode\":\"%s\",\"err\":\"SteamVR is not installed\"}", have ? "steamvr" : "webxr"); } }
    app_log("vr mode: %s asked, edge runs %s%s", want ? "steamvr" : "webxr", have ? "steamvr" : "webxr", *restart ? ", restarting edge" : "");
    return snprintf(js, cap, "{\"restart\":%d,\"mode\":\"%s\"}", *restart, have ? "steamvr" : "webxr");
}

static void jstr(char **o, char *end, const wchar_t *w)
{
    char u[MAX_PATH * 3]; WideCharToMultiByte(CP_UTF8, 0, w, -1, u, sizeof u, NULL, NULL);
    if (*o < end) *(*o)++ = '"';
    for (char *c = u; *c && *o < end - 2; c++) { if (*c == '"' || *c == '\\') *(*o)++ = '\\'; *(*o)++ = *c; }
    if (*o < end) *(*o)++ = '"';
}
int xrrt_http(int post, const char *q, char *js, int cap)
{
    scan();
    if (post) {
        const char *v = strstr(q, "pick=");
        if (v) {
            v += 5;
            if (!strncmp(v, "auto", 4)) pick_put(L"auto");
            else if (!strncmp(v, "system", 6)) pick_put(L"system");
            else { int i = atoi(v); if (i >= 0 && i < s_n) pick_put(s_list[i]); }
        }
    }
    wchar_t pick[MAX_PATH], act[MAX_PATH]; pick_get(pick); active(act);
    char *o = js, *end = js + cap - 4;
    o += snprintf(o, end - o, "{\"pick\":"); jstr(&o, end, pick);
    o += snprintf(o, end - o, ",\"active\":"); jstr(&o, end, act);
    o += snprintf(o, end - o, ",\"mode\":\"%s\",\"used\":", s_vr ? "steamvr" : "webxr"); jstr(&o, end, s_used);
    o += snprintf(o, end - o, ",\"list\":[");
    for (int i = 0; i < s_n && o < end - 200; i++) {
        o += snprintf(o, end - o, "%s{\"name\":\"%s\",\"path\":", i ? "," : "", rt_name(s_list[i])); jstr(&o, end, s_list[i]);
        o += snprintf(o, end - o, "}");
    }
    o += snprintf(o, end - o, "]}");
    return (int)(o - js);
}

/* Sound device (user 2026-12-07: "My sound is buffering in VR. It works perfectly when I switch to my PC sound card").
 * Headset audio over a link (Oculus Virtual Audio Device for Quest Link / Air Link, Steam Streaming Speakers, Virtual
 * Desktop, PICO streaming) takes the sound in uneven chunks, so the game's 'interactive' (~10 ms) Web Audio buffer runs
 * dry there. GET /app/audiodev {"name":"<Windows default playback device>","link":0|1}; the page (gamevm.js gvmAudio)
 * opens its AudioContext with latencyHint 'playback' when link is 1. A real sound card keeps the low latency. */
#define COBJMACROS
#include <initguid.h>
#include <mmdeviceapi.h>
#include <functiondiscoverykeys_devpkey.h>
static int audio_name(wchar_t *out, int cap)
{
    out[0] = 0;
    HRESULT ci = CoInitializeEx(NULL, COINIT_MULTITHREADED);
    IMMDeviceEnumerator *en = NULL; IMMDevice *dv = NULL; IPropertyStore *ps = NULL;
    if (SUCCEEDED(CoCreateInstance(&CLSID_MMDeviceEnumerator, NULL, CLSCTX_ALL, &IID_IMMDeviceEnumerator, (void **)&en))) {
        if (SUCCEEDED(IMMDeviceEnumerator_GetDefaultAudioEndpoint(en, eRender, eConsole, &dv))) {
            if (SUCCEEDED(IMMDevice_OpenPropertyStore(dv, STGM_READ, &ps))) {
                PROPVARIANT v; PropVariantInit(&v);
                if (SUCCEEDED(IPropertyStore_GetValue(ps, &PKEY_Device_FriendlyName, &v)) && v.vt == VT_LPWSTR) { wcsncpy(out, v.pwszVal, cap - 1); out[cap - 1] = 0; }
                PropVariantClear(&v); IPropertyStore_Release(ps);
            }
            IMMDevice_Release(dv);
        }
        IMMDeviceEnumerator_Release(en);
    }
    if (SUCCEEDED(ci)) CoUninitialize();
    return out[0] != 0;
}
int audiodev_http(char *js, int cap)
{
    wchar_t n[256], l[256]; audio_name(n, 256);
    wcscpy(l, n); _wcslwr(l);
    static const wchar_t *const link[] = {L"oculus", L"rift", L"quest", L"virtual desktop", L"steam streaming", L"pico", L"vive", L"meta "};
    int hit = 0; for (int i = 0; i < 8; i++) if (wcsstr(l, link[i])) hit = 1;
    char *o = js, *end = js + cap - 4;
    o += snprintf(o, end - o, "{\"name\":"); jstr(&o, end, n);
    o += snprintf(o, end - o, ",\"link\":%d}", hit);
    return (int)(o - js);
}
