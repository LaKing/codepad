# Bash 3.2 compatible. Runtime paths must work with no Homebrew API or network access.
bp_darwin_paths()
{
    local framework prefix candidate
    framework=$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P) || return 1
    BP_DARWIN_TOOLS="$framework/runtime/platform"
    for prefix in /opt/homebrew /usr/local
    do
        [[ -x "$prefix/bin/brew" ]] || continue
        for candidate in "$prefix/opt/coreutils/libexec/gnubin" "$prefix/opt/openssl@3/bin" "$prefix/opt/node@22/bin" "$prefix/opt/bash/bin"
        do
            if [[ -d $candidate && :$PATH: != *:"$candidate":* ]]; then PATH="$candidate:$PATH"; fi
        done
        break
    done
    export PATH="$BP_DARWIN_TOOLS/bin:$BP_DARWIN_TOOLS/toolchain/bin:$PATH"
}
