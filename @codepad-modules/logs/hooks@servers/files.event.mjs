// @DOC Hook subscribing to file events - triggers Logs store update when log files are modified
export default async function (a) {
  
    const event = Object.keys(a)[0];
    if (event !== "modifyFile" && event !== "updateFile") return;
  
    await this.store.Logs.fired(a);
}
