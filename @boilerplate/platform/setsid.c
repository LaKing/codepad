// Keep the launcher's child pid equal to the master pid and process group.
#include <stdio.h>
#include <unistd.h>

int main(int argc, char **argv) {
    if (argc < 2) return 2;
    if (setsid() == -1) {
        perror("setsid");
        return 2;
    }
    execvp(argv[1], argv + 1);
    perror("setsid exec");
    return 2;
}
