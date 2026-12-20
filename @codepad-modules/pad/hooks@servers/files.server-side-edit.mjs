// @DOC Hook to detect server-side file edits and notify Pads store for collaborative sync
import path from "node:path";

export default async function (a) {
    const event = Object.keys(a)[0];
    if (event !== "serverSideEdit") return;
  
    const { directory, filename } = a[event];
  
    const file = path.join(directory, filename);
  
    await this.store.Pads.serverSideEdit(file);
}
