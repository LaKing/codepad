// @DOC `ß.CFG` is the configs dir
/* boilerplate */
import path from "node:path";
import fs from "node:fs";

export default () => {
    let CFG = path.resolve(process.env.CFG || process.env.CONFIG_DIR || "./config");
    try {
        if (!fs.existsSync(CFG)) fs.mkdirSync(CFG, { recursive: true, mode: 0o700 });
        if (process.platform !== "win32") {
            const mode = fs.statSync(CFG).mode & 0o777;
            if ((mode & 0o077) !== 0) fs.chmodSync(CFG, 0o700);
        }
    } catch (e) {
        Đ(e);
    }
    return CFG;
};
