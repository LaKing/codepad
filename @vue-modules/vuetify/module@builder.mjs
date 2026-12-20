// @DOC Vuetify module builder exposes collect function
//import fs from "node:fs";
//import path from "node:path";

export default async function () {
    const collect = this.impose(this.ingress(ß.module.vite).run.collect);

    return {
        collect,
    };
}
