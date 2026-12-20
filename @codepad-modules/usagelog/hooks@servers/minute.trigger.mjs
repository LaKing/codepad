// @DOC Minute timer hook to flush accumulated usage counts to disk
export default async function(date) {
  this.store.Usagelog.trigger(date);
}