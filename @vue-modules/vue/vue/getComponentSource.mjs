// @DOC Gets Vue component source file path and module info
/*
import { getComponentSource } from '@/vue/getComponentSource.mjs';
const { module, name } = getComponentSource();
*/

import { getCurrentInstance } from "vue";

function getComponentSource() {
    const instance = getCurrentInstance();
    if (!instance) return {};

    const type = instance.type;
    const source = type.__file || "";
    const parts = source.split("/");
    const name = parts[parts.length - 1].replace(".vue", "");
    const path = parts.slice(0, -1).join("/");
    const module = path.split("/").pop();

    return {
        path,
        module,
        name,
        source,
    };
}

export default getComponentSource;
export { getComponentSource };
