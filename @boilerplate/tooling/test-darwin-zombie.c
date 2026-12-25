// Keep a child unreaped until both host probes have examined the kernel's zombie record.
#include <stdio.h>
#include <sys/proc.h>
#include <sys/sysctl.h>
#include <sys/wait.h>
#include <unistd.h>

static int inspect(const char *tool, pid_t pid, const char *mode) {
    char value[24];
    snprintf(value, sizeof(value), "%d", pid);
    pid_t probe = fork();
    if (probe == 0) {
        execl(tool, tool, value, mode, (char *)NULL);
        _exit(127);
    }
    int status;
    if (probe < 0 || waitpid(probe, &status, 0) != probe || !WIFEXITED(status)) return 127;
    return WEXITSTATUS(status);
}

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    pid_t child = fork();
    if (child == 0) _exit(0);
    if (child < 0) return 1;
    int seen = 0;
    for (int i = 0; i < 500; i++) {
        struct kinfo_proc entry = {0};
        size_t length = sizeof(entry);
        int mib[] = { CTL_KERN, KERN_PROC, KERN_PROC_PID, child };
        if (sysctl(mib, 4, &entry, &length, NULL, 0) == 0 && length == sizeof(entry) &&
            entry.kp_proc.p_pid == child && entry.kp_proc.p_stat == SZOMB) {
            seen = 1;
            break;
        }
        usleep(1000);
    }
    int identity = inspect(argv[1], child, NULL);
    int running = inspect(argv[1], child, "running");
    int status;
    if (waitpid(child, &status, 0) != child || !WIFEXITED(status)) return 1;
    if (!seen || identity != 3 || running != 3) {
        fprintf(stderr, "Darwin zombie seen=%d identity=%d running=%d (expected 1,3,3)\n", seen, identity, running);
        return 1;
    }
    return 0;
}
