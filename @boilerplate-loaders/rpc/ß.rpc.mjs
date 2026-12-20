// @DOC The closed `ß.rpc` root: it holds no per-module entries (only the non-enumerable `_metrics` snapshot). A module's own calls are `this.rpc.<name>`, another module's `this.ingress(ß.module.<module>).rpc.<name>`.
export default function rpc() {
  return;
}