// The subset used by the launcher, dependency writer, certificate and configuration leases.
// Inherited descriptors share the lock with the parent even after this utility exits.
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <time.h>
#include <unistd.h>

static double now(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t)) exit(2);
    return (double)t.tv_sec + t.tv_nsec / 1e9;
}

int main(int argc, char **argv) {
    int mode = LOCK_EX, i = 1;
    double timeout = -1;
    char *end;
    while (i < argc && argv[i][0] == '-') {
        const char *opt = argv[i++];
        if (!strcmp(opt, "-n") || !strcmp(opt, "--nonblock")) timeout = 0;
        else if (!strcmp(opt, "-s") || !strcmp(opt, "--shared")) mode = LOCK_SH;
        else if (!strcmp(opt, "-u") || !strcmp(opt, "--unlock")) mode = LOCK_UN;
        else if (!strcmp(opt, "-x") || !strcmp(opt, "--exclusive")) mode = LOCK_EX;
        else if (!strcmp(opt, "--no-fork")) continue;
        else if (!strcmp(opt, "-w") || !strcmp(opt, "--timeout")) {
            if (i == argc) return 2;
            timeout = strtod(argv[i], &end);
            if (end == argv[i++] || *end || !isfinite(timeout) || timeout < 0) return 2;
        } else return 2;
    }
    if (i == argc) return 2;
    const char *target = argv[i++];
    int fd;
    if (i == argc) {
        long n = strtol(target, &end, 10);
        if (end == target || *end || n < 0 || n > INT_MAX) return 2;
        fd = (int)n;
    } else if (!strcmp(target, "/proc/self/fd/3")) {
        // Node passed the no-follow, already opened lock file as descriptor 3.
        fd = 3;
    } else {
        fd = open(target, O_RDWR | O_CREAT | O_NOFOLLOW, 0600);
        if (fd < 0) return 2;
    }
    double deadline = now() + timeout;
    while (flock(fd, mode | (timeout >= 0 ? LOCK_NB : 0))) {
        if (errno == EINTR) continue;
        if (errno != EWOULDBLOCK) return 2;
        if (now() >= deadline) return 1;
        usleep(10000);
    }
    if (i == argc) return 0;
    execvp(argv[i], argv + i);
    perror("flock exec");
    return 2;
}
