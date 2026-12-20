// @DOC CLI info help for selftest command
export default async function ({ args }) {
    if (args.length > 0) return;
    return {
        selftest:
            "selftest [FILTER...] [--list] [--skip-heavy] [--tree-wide] [--first=KEY] [--progress=FILE] [--observe=FILE] [--phase=lead|middle|tail --run-id=ID] [--cancel=FILE] [--destructive] [--benchmarks] [--everywhere] [--concurrency=N] - run this thread's registered selftests (several filters: their union; =module/name: that test only; --list: what would run, nothing runs; --skip-heavy: heavy tests reported skipped; --tree-wide: also the non-heavy tree-wide guards, whatever the filters; --first: the modules holding KEY start first; --progress: append each result line to FILE under runtime/ as it finishes; --observe: write what each test called and read to FILE, the absolute path of an empty file under runtime/ that --progress does not use, not on a production thread; --phase: one part of a whole-suite run, whose three parts share ID; --cancel: the request that writes FILE starts no further test; N modules side by side, 1 = sequential; --benchmarks includes measurements, --everywhere the once-tests of other threads)",
    };
}
