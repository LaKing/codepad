// @DOC Navigation link to manual by language, shown only while a stored manual exists for that language
// @hook-optional(navigation) only applications with a navigation module invoke this hook
import { hasManual } from "../include/manualStore.mjs";

export const index = 9000;

export default async function ({ lang }) {
    // Only a full production release stores a manual (include/manualStore.mjs); elsewhere the link would lead to a 404.
    if (!hasManual(this.manualDirectory, lang)) return {};
    const manual = {
        //flag: "group",
        link: "https://" + ß.HOSTNAME + ß.PUBLIC_PORT_SUFFIX + "/manual-" + lang + ".html",
        title: "¤¤&en Manual ¤¤&hu Kézikönyv ¤¤",
        icon: "mdi-lifebuoy",
        target: "_blank",
    };

    return { manual };
}
