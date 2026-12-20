// @DOC The closed `ß.aid` root: it holds no per-module entries. A module's own tools are `this.aid.<name>`, another module's `this.ingress(ß.module.<module>).aid.<name>`.
export default function aid() {
    return {};
}