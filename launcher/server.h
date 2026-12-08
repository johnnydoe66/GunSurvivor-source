#pragma once
#include <wchar.h>

/* web = shipped code folder, data = import output folder, disc_bin = the imported .bin. Returns the port or 0. */
int server_start(const wchar_t *web, const wchar_t *data, const wchar_t *disc_bin);
int server_port(void);
/* Edge --app window on http://127.0.0.1:<port>/<page>, own profile folder; blocks until closed. 0 = no Edge. */
int window_run(const wchar_t *profile, const wchar_t *page, int fullscreen);   /* 1 = closed, 0 = no Edge, 2 = Edge would not start (3 attempts) */
/* bring the game window of the browser on this profile to the front (a second start of the launcher); 1 = found */
int window_focus(const wchar_t *profile);
/* data\launcher.log (after server_start) */
void app_log(const char *fmt, ...);
/* screen modes (screen.c): state file data\screen.txt, Edge window pid, GET/POST /app/screen */
void screen_init(const wchar_t *data_dir);
int screen_start_fs(void);
void screen_set_pid(unsigned long pid);
void screen_bubbles_off(void);   /* hide Edge's pointer-lock / full screen notice (screen.c) */
int screen_http(int post, const char *q, char *out, int cap);
int screen_hz(void);   /* refresh rate of the game window's monitor (VSync-off cap) */
int screen_kick(void);  /* F24 into the game window: user activation for WebXR after a VR mode restart */
/* exit save (server.c): ask the page to save and quit (GET /app/wait answers exit); POST /app/quit sets the quit event */
void server_exit_request(void);
int server_quit_now(void);
int server_pickdisc(void);   /* POST /app/pickdisc came: restart the launcher with /pick-disc */
void *server_quit_event(void);
/* debug logging sessions (debuglog.c): <game folder>\debug_info\<session>\, packed to .zip */
void dbg_init(const wchar_t *data_dir);
void dbg_finish(void);   /* the game window closed: pack a session still open */
#ifdef _WINSOCKAPI_
int dbg_http(SOCKET s, const char *meth, char *url, const char *body, long long have, long long clen);
#endif
/* VR runtime for Edge's WebXR (xrrt.c): data\xrruntime.txt, XR_RUNTIME_JSON set before Edge starts; GET/POST /app/xrrt */
void xrrt_apply(const wchar_t *data_dir);
int xrrt_steam(void);       /* 1: this Edge talks to SteamVR */
void xrrt_set_pick(const wchar_t *data_dir, const wchar_t *v);   /* store webxr / steamvr (the mode exes, launcher.c) */
int xrrt_mode_http(const char *q, int *restart, char *js, int cap);   /* POST /app/xrmode?m=webxr|steamvr */
int server_relaunch(void);  /* 1 once: the window closed for a VR mode switch, start Edge again (launcher.c) */
int xrrt_nosandbox(void);   /* 1: this PC has a VR runtime, Edge must start with --no-sandbox (see xrrt.c) */
int audiodev_http(char *js, int cap);   /* GET /app/audiodev: Windows default playback device, link 1 = headset audio over a link (xrrt.c) */
int xrrt_http(int post, const char *q, char *js, int cap);
