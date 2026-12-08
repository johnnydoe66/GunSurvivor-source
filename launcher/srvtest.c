#include <windows.h>
#include <stdio.h>
#include "server.h"
int wmain(int argc, wchar_t **argv) {
    int p = server_start(argv[1], argv[2], argv[3]);
    printf("port %d\n", p); fflush(stdout);
    Sleep(_wtoi(argv[4]) * 1000);
    return 0;
}
