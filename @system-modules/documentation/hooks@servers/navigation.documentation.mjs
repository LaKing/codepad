// @DOC Navigation link to dev documentation
// @hook-optional(navigation) only applications with a navigation module invoke this hook
export const index = 9200;

export default async function ({ user_id, lang }) {
  	if (ß.MODE !== "development") return {}
    const documentation = {
        //flag: "group",
        link: "https://" + ß.HOSTNAME + ß.PUBLIC_PORT_SUFFIX + "/documentation.html",
        title: "¤¤&en DEV Documentation ¤¤&hu DEV Dokumentáció ¤¤",
        icon: "mdi-lifebuoy",
        target: "_blank",
    };

    return { documentation };
}
