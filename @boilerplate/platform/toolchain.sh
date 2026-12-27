#!/bin/bash
# Bootstrap on Apple's Bash. Only write under this framework's runtime/platform.
set -euo pipefail
umask 077
fail() { echo "Mac tools: $*" >&2; exit 1; }
[[ $(uname -s) == Darwin && $EUID != 0 ]] || fail "requires an ordinary macOS account"
[[ -O . && -f @boilerplate/version && ! -L @boilerplate ]] || fail "run from the physical framework checkout"
[[ ${1:-} == --check || ${1:-} == --install ]] || fail "expected --check or --install"
[[ $(/usr/sbin/sysctl -in sysctl.proc_translated 2>/dev/null || true) != 1 ]] || fail "open a native terminal outside Rosetta"
xcrun --find clang >/dev/null || fail "install Xcode Command Line Tools first (xcode-select --install)"
source @boilerplate/platform/paths.sh
for dir in runtime runtime/platform runtime/platform/bin runtime/platform/toolchain runtime/platform/toolchain/bin
do
    [[ ! -L $dir && ( ! -e $dir || ( -O $dir && -d $dir ) ) ]] || fail "unsafe directory $dir"
done
bp_darwin_paths
base="$BP_DARWIN_TOOLS/toolchain"
node_version=26.15.1
shell_version=2.14.4
server_version=$(sed -n 's/^MONGODB_DECIDED_SERVER_VERSION="\([^"]*\)"/\1/p' @installation-modules/mongodb/version-policy.sh)
[[ ${node_version%%.*} == "$(cat @boilerplate/node-version)" && $server_version == 8.3.18 ]] || fail "refresh the reviewed native download checksums"
case $(uname -m) in
    arm64)
        node_arch=arm64 mongo_arch=arm64 jq_arch=arm64
        node_hash=61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515
        server_hash=8df346787eb0264157608764a95190aa8b60ca78384ffd0d1460afb827e9ae60
        shell_hash=6da40b1799e4879eecfe32f430ec6e8076c1397860ccb6c7c636d0cf4da4b59e
        jq_hash=a9fe3ea2f86dfc72f6728417521ec9067b343277152b114f4e98d8cb0e263603
        ;;
    x86_64)
        node_arch=x64 mongo_arch=x86_64 jq_arch=amd64
        node_hash=e03baed9ebdf74d98987bff133984d3546458ace517fe6669c6e995ff0c61a32
        server_hash=42b0951df0ca51b5e297b7c4b4512553f76be02bd411189fd3719fafc151ce35
        shell_hash=d39425ba9c6cd2d4dadbfe375c03359234cbc17d00fe3ede8190cbabddf634fb
        jq_hash=e80dbe0d2a2597e3c11c404f03337b981d74b4a8504b70586c354b7697a7c27f
        ;;
    *) fail "unsupported architecture" ;;
esac

# Check the actual executables. An unrelated Node on PATH may be a broken Homebrew link.
missing_tools()
{
    local util
    bash -c '(( BASH_VERSINFO[0]*100 + BASH_VERSINFO[1] >= 501 ))' 2>/dev/null || echo bash
    [[ $(node -p 'process.versions.node.split(".")[0]+":"+process.arch' 2>/dev/null) == "${node_version%%.*}:$node_arch" ]] &&
        npm --version >/dev/null 2>&1 &&
        [[ -f $(node -p 'require("node:path").resolve(process.execPath, "../../include/node/node_api.h")') ]] || echo node
    for util in realpath stat readlink cp mv mktemp timeout date
    do
        if ! "$util" --version 2>/dev/null | grep -q 'GNU coreutils'
        then
            echo coreutils
            break
        fi
    done
    jq --version >/dev/null 2>&1 || echo jq
    [[ $(mongod --version 2>/dev/null | sed -n '1p') == "db version v$server_version" ]] || echo mongod
    mongosh --version >/dev/null 2>&1 || echo mongosh
}

fetch()
{
    local url="$1" digest="$2" file="$work/${1##*/}"
    echo "Fetching ${url##*/}"
    local options=(--proto '=https' --proto-redir '=https' --fail --silent --show-error --location --connect-timeout 12 --max-time 300 --output "$file")
    if [[ $url == https://ftp.gnu.org/gnu/* ]]
    then
        local name=${url#https://ftp.gnu.org/gnu/}
        /usr/bin/curl -q "${options[@]}" "$url" ||
            /usr/bin/curl -q "${options[@]}" "https://mirrors.kernel.org/gnu/$name" ||
            /usr/bin/curl -q "${options[@]}" --retry 1 "https://ftpmirror.gnu.org/$name" || fail "all GNU mirrors failed for $name"
    else
        /usr/bin/curl -q "${options[@]}" --retry 2 "$url"
    fi
    printf '%s  %s\n' "$digest" "$file" | /usr/bin/shasum -a 256 -c - || fail "checksum mismatch"
}

compile_tool()
{
    local package=$1
    (
        set -e
        cd "$work/$package"
        export PATH=/usr/bin:/bin:/usr/sbin:/sbin
        if [[ $package == bash-* ]]
        then
            ./configure --disable-nls --without-bash-malloc --prefix="$base"
            make -j6 bash
            cp bash "$stage/bin/"
        else
            ./configure --disable-nls --without-libgmp --without-openssl --prefix="$base"
            make -j6
            for util in realpath stat readlink cp mv mktemp timeout date sha256sum
            do
                cp "src/$util" "$stage/bin/"
            done
        fi
    ) > "$work/build.log" 2>&1
}

install_tool()
{
    case "$1" in
        bash)
            fetch https://ftp.gnu.org/gnu/bash/bash-5.3.tar.gz 0d5cd86965f869a26cf64f4b71be7b96f90a3ba8b3d74e27e8e9d9d5550f31ba
            /usr/bin/tar -xf "$work/bash-5.3.tar.gz" -C "$work"
            compile_tool bash-5.3
            ;;
        coreutils)
            fetch https://ftp.gnu.org/gnu/coreutils/coreutils-9.12.tar.xz a480198559733e9b3da999e90543ac6f888a2caa544d8d664c5a1f17e528e210
            /usr/bin/tar -xf "$work/coreutils-9.12.tar.xz" -C "$work"
            compile_tool coreutils-9.12
            ;;
        node)
            fetch "https://nodejs.org/dist/v$node_version/node-v$node_version-darwin-$node_arch.tar.gz" "$node_hash"
            /usr/bin/tar -xf "$work/node-v$node_version-darwin-$node_arch.tar.gz" --strip-components=1 -C "$stage"
            ;;
        jq)
            fetch "https://github.com/jqlang/jq/releases/download/jq-1.8.1/jq-macos-$jq_arch" "$jq_hash"
            /usr/bin/install -m 700 "$work/jq-macos-$jq_arch" "$stage/bin/jq"
            ;;
        mongod)
            fetch "https://fastdl.mongodb.org/osx/mongodb-macos-$mongo_arch-$server_version.tgz" "$server_hash"
            /usr/bin/tar -xf "$work/mongodb-macos-$mongo_arch-$server_version.tgz" --strip-components=2 -C "$stage/bin" '*/bin/mongod'
            /usr/bin/codesign --verify --strict "$stage/bin/mongod"
            ;;
        mongosh)
            local dist="mongosh-$shell_version-darwin-$node_arch"
            fetch "https://downloads.mongodb.com/compass/$dist.zip" "$shell_hash"
            /usr/bin/unzip -q "$work/$dist.zip" -d "$work"
            /usr/bin/codesign --verify --strict "$work/$dist/bin/mongosh"
            cp "$work/$dist/bin/"* "$stage/bin/"
            ;;
    esac
}

export MONGOSH_DISABLE_TELEMETRY=1
command -v openssl >/dev/null || fail "OpenSSL is required"
needed=$(missing_tools)
[[ -n "$needed" ]] || { echo "Mac toolchain ready ($node_arch)"; exit 0; }
echo "Missing or incompatible: $(echo "$needed" | tr '\n' ' ')"
[[ $1 == --install ]] || exit 1
mkdir -p "$BP_DARWIN_TOOLS"
work=$(mktemp -d "$BP_DARWIN_TOOLS/install.XXXXXXXX")
cleanup()
{
    local result=$?
    if [[ $result != 0 && -f "$work/build.log" ]]; then tail -20 "$work/build.log" >&2; fi
    rm -rf "$work"
}
trap cleanup EXIT
xcrun clang -O2 @boilerplate/platform/flock.c -o "$work/flock"
exec 8> "$BP_DARWIN_TOOLS/install.lock"
"$work/flock" -n 8 || fail "another installation is active"
stage="$work/toolchain"
mkdir -p "$stage/bin"
for tool in $needed
do
    install_tool "$tool"
done
export PATH="$stage/bin:$PATH"
missing=$(missing_tools)
[[ -z $missing ]] || fail "failed tool checks: $missing"
if [[ ! -e $base ]]
then
    mv "$stage" "$base"
else
    # A previous installation can acquire more tools. Never replace a live runtime or a conflicting file.
    for item in "$stage"/bin/* "$stage"/include "$stage"/lib "$stage"/share
    do
        [[ -e "$item" ]] || continue
        target="$base/${item#"$stage/"}"
        [[ ! -e $target && ! -L $target ]] || fail "existing $target needs operator attention"
    done
    cp -R "$stage/." "$base/"
fi
echo "Private tools ready in $base"
