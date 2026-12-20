// @DOC Extracts the bare npm package name from an install declaration ("@scope/name@^1.2 --flag" → "@scope/name")
export default function packageName(declaration) {
    const target = String(declaration)
        .trim()
        .split(/\s+/)
        .find((part) => part && !part.startsWith("-"));

    if (!target) return "";

    if (target.startsWith("@")) {
        const [scope, name] = target.split("/");
        if (!name) return target;

        const versionIndex = name.indexOf("@");
        return `${scope}/${versionIndex === -1 ? name : name.slice(0, versionIndex)}`;
    }

    const versionIndex = target.indexOf("@");
    return versionIndex === -1 ? target : target.slice(0, versionIndex);
}
