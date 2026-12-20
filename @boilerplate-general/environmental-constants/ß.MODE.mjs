// @DOC `ß.MODE` is a string representation, eg: "development" or "production" ...

import * as path from "path";

export default () => {
    if (path.basename(process.argv[1]) === "cli.mjs") return "cli";
    if (process.env.NODE_ENV === "production") return "production";
    return "development";
};
