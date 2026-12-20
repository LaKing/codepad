// @DOC Collection hash namespace; entry overrides allow isolated copies to retain IDs.
import hostname from "./ß.HOSTNAME.mjs";

// HEXHASH sorts before HOSTNAME in the core loader. Resolve the same default
// without relying on that constant having loaded yet.
export default async () => ß.HOSTNAME ?? await hostname();
