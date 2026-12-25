// Identify the process answering this exact Unix socket, without ps, a process scan or credentials.
// Print peer pid and file identity. Only ECONNREFUSED means no listener. Every other failure is unknown.
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

static int inspect(const char *path, struct stat *info) {
    return lstat(path, info) == 0 && S_ISSOCK(info->st_mode) && info->st_uid == geteuid();
}

int main(int argc, char **argv) {
    struct sockaddr_un address = {0};
    struct stat before, after;
    if (argc != 2 || !inspect(argv[1], &before)) return 2;
    if (strlcpy(address.sun_path, argv[1], sizeof(address.sun_path)) >= sizeof(address.sun_path)) return 2;
    address.sun_family = AF_UNIX;
    address.sun_len = sizeof(address);
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (fd < 0 || fcntl(fd, F_SETFL, O_NONBLOCK)) return 2;

    pid_t pid = 0;
    socklen_t len = sizeof(pid);
    if (connect(fd, (struct sockaddr *)&address, sizeof(address))) {
        if (errno != ECONNREFUSED) return 2;
    } else {
        if (getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &pid, &len) || len != sizeof(pid) || pid <= 0) return 2;
    }
    close(fd);
    if (!inspect(argv[1], &after) || after.st_dev != before.st_dev || after.st_ino != before.st_ino ||
        after.st_ctimespec.tv_sec != before.st_ctimespec.tv_sec || after.st_ctimespec.tv_nsec != before.st_ctimespec.tv_nsec) return 2;
    printf("%d %u:%llu:%lld:%ld\n", pid, (unsigned int)after.st_dev, (unsigned long long)after.st_ino,
           (long long)after.st_ctimespec.tv_sec, after.st_ctimespec.tv_nsec);
    return 0;
}
