// Node cannot read another process's kernel start time. Keep this probe usable by both Node and Bash.
#include <errno.h>
#include <limits.h>
#include <libproc.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/proc_info.h>
#include <signal.h>
#include <string.h>
#include <sys/proc.h>
#include <sys/sysctl.h>
#include <unistd.h>

// Read one process group without spawning ps. A full buffer can mean truncation.
static int group_members(pid_t group) {
    for (int capacity = 64; capacity <= 131072; capacity *= 2) {
        int bytes = capacity * (int)sizeof(pid_t);
        pid_t *members = malloc(bytes);
        if (!members) return 2;
        errno = 0;
        int n = proc_listpids(PROC_PGRP_ONLY, (uint32_t)group, members, bytes);
        if (n < 0 || (!n && errno && errno != ESRCH) || n % (int)sizeof(pid_t)) {
            free(members);
            return 2;
        }
        if (n < bytes) {
            for (int i = 0; i < n / (int)sizeof(pid_t); i++) {
                if (members[i] > 0) printf("%d\n", members[i]);
            }
            free(members);
            return 0;
        }
        free(members);
    }
    return 2;
}

// proc_pidinfo can lose a child before its parent reaps it. kill(pid, 0) still succeeds on a zombie.
// Only the exact kernel record or ESRCH proves that it can no longer write.
static int confirmed_exit(pid_t pid) {
    int mib[] = { CTL_KERN, KERN_PROC, KERN_PROC_PID, pid };
    for (int attempt = 0; attempt <= 50; attempt++) {
        if (kill(pid, 0) == -1) return errno == ESRCH;
        struct kinfo_proc entry = {0};
        size_t length = sizeof(entry);
        if (sysctl(mib, 4, &entry, &length, NULL, 0) != 0) return 0;
        if (length != 0) {
            if (length != sizeof(entry) || entry.kp_proc.p_pid != pid) return 0;
            if (entry.kp_proc.p_stat == SZOMB) return 1;
            if (!(entry.kp_proc.p_flag & P_WEXIT)) return 0;
        }
        // A large worker can spend tens of milliseconds in P_WEXIT while the kernel releases pages.
        // Never treat that intermediate state, an empty table or the deadline as proof of exit.
        if (attempt < 50) usleep(10000);
    }
    return 0;
}

int main(int argc, char **argv) {
    if (argc != 2 && argc != 3) return 2;
    char *end;
    errno = 0;
    long pid = strtol(argv[1], &end, 10);
    if (errno || *end || pid <= 0 || pid > INT_MAX) return 2;

    if (argc == 3 && !strcmp(argv[2], "group")) return group_members((pid_t)pid);
    if (argc == 3 && strcmp(argv[2], "running")) return 2;

    struct proc_bsdinfo info;
    int size = proc_pidinfo((int)pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info));
    if (size != (int)sizeof(info)) return confirmed_exit((pid_t)pid) ? 3 : 2;
    if (info.pbi_pid != (unsigned int)pid || !info.pbi_start_tvsec || info.pbi_start_tvusec >= 1000000) return 2;
    if (info.pbi_status == SZOMB) return 3;
    printf("%llu%06llu\n", (unsigned long long)info.pbi_start_tvsec, (unsigned long long)info.pbi_start_tvusec);
    return 0;
}
