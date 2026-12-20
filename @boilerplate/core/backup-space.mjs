// @DOC Conservative full-copy capacity check: never rely on reflink support to make a backup fit.
export function assertBackupSpace(inventories, statfs) {
    const bytes = inventories.reduce((sum, item) => sum + BigInt(item.bytes), 0n);
    const reserve = bytes / 10n > 1073741824n ? bytes / 10n : 1073741824n;
    const available = BigInt(statfs.bavail) * BigInt(statfs.bsize);
    if (available < bytes + reserve) throw new Error("Insufficient backup space: need " + (bytes + reserve) + " bytes including reserve, available " + available + "; sources untouched");
}
