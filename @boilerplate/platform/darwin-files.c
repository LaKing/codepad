// Node has no F_GETPATH, fdopendir or openat API. Operate on a borrowed descriptor and never reopen its path.
#include <node_api.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <string.h>
#include <unistd.h>

static napi_value failed(napi_env env, int error) {
    const char *code = error == ENOENT ? "ENOENT" : error == ELOOP ? "ELOOP" : error == EMLINK ? "EMLINK" : "EIO";
    napi_throw_error(env, code, strerror(error));
    return NULL;
}

static int descriptor(napi_env env, napi_callback_info info, napi_value *name) {
    size_t count = name ? 2 : 1;
    napi_value args[2];
    int32_t fd;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != (name ? 2u : 1u) ||
        napi_get_value_int32(env, args[0], &fd) != napi_ok || fd < 0) return -1;
    if (name) *name = args[1];
    return fd;
}

static napi_value opened_path(napi_env env, napi_callback_info info) {
    int fd = descriptor(env, info, NULL);
    if (fd < 0) return failed(env, EBADF);
    char path[PATH_MAX];
    if (fcntl(fd, F_GETPATH, path) < 0) return failed(env, errno);
    napi_value result;
    if (napi_create_string_utf8(env, path, NAPI_AUTO_LENGTH, &result) != napi_ok) return failed(env, EIO);
    return result;
}

static napi_value names(napi_env env, napi_callback_info info) {
    int fd = descriptor(env, info, NULL);
    if (fd < 0) return failed(env, EBADF);
    // A dup would share the directory offset with the caller. Open "." relative to this handle instead.
    int cursor = openat(fd, ".", O_DIRECTORY | O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (cursor < 0) return failed(env, errno);
    DIR *dir = fdopendir(cursor);
    if (!dir) {
        int error = errno;
        close(cursor);
        return failed(env, error);
    }
    napi_value result;
    int error = napi_create_array(env, &result) == napi_ok ? 0 : EIO;
    uint32_t index = 0;
    while (!error) {
        errno = 0;
        struct dirent *entry = readdir(dir);
        if (!entry) {
            error = errno;
            break;
        }
        if (!strcmp(entry->d_name, ".") || !strcmp(entry->d_name, "..")) continue;
        napi_value name;
        if (napi_create_string_utf8(env, entry->d_name, entry->d_namlen, &name) != napi_ok ||
            napi_set_element(env, result, index++, name) != napi_ok) error = EIO;
    }
    if (closedir(dir) && !error) error = errno;
    return error ? failed(env, error) : result;
}

static napi_value open_child(napi_env env, napi_callback_info info) {
    napi_value name, result;
    int fd = descriptor(env, info, &name);
    char component[PATH_MAX];
    size_t length, copied;
    if (fd < 0 || napi_get_value_string_utf8(env, name, NULL, 0, &length) != napi_ok ||
        !length || length >= sizeof(component) ||
        napi_get_value_string_utf8(env, name, component, sizeof(component), &copied) != napi_ok ||
        length != copied || strlen(component) != length || strchr(component, '/') ||
        !strcmp(component, ".") || !strcmp(component, "..")) return failed(env, EINVAL);
    int child = openat(fd, component, O_RDONLY | O_NONBLOCK | O_CLOEXEC | O_NOFOLLOW);
    if (child < 0) return failed(env, errno);
    if (napi_create_int32(env, child, &result) != napi_ok) {
        close(child);
        return failed(env, EIO);
    }
    return result;
}

NAPI_MODULE_INIT() {
    napi_property_descriptor methods[] = {
        { .utf8name = "openedPath", .method = opened_path },
        { .utf8name = "names", .method = names },
        { .utf8name = "openChild", .method = open_child }
    };
    if (napi_define_properties(env, exports, 3, methods) != napi_ok) return failed(env, EIO);
    return exports;
}
