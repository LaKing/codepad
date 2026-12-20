// @DOC Socket handler for FileDialog - exposes file operations (newFile, newDir, copy, rename, remove, paste, download)
export default async function ({ _id, sid, lang }) {
    return {
        on: () => ({
            newFile: this.run.newFile,
            newDir: this.run.newDir,
            copy: this.run.copy,
            rename: this.run.rename,
            remove: this.run.remove,
            paste: this.run.paste,
            download: this.run.download,
        }),
    };
}
