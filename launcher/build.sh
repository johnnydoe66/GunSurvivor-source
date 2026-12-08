#!/bin/bash
# "Gun Survivor.exe": launcher (disc import + steps) + local server + Edge app window. MSYS2 UCRT64.
set -e
cd "$(dirname "$0")"
windres launcher.rc -O coff -o launcher_res.o
gcc -O2 -Wall -municode -mwindows -static -o "Gun Survivor.exe" launcher.c server.c screen.c debuglog.c xrrt.c launcher_res.o \
  -lws2_32 -ladvapi32 -lcomdlg32 -lcomctl32 -lole32 -luuid -lbcrypt -lshell32 -lgdi32
echo built
