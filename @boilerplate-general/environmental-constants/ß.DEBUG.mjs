// @DOC `ß.DEBUG` is a boolean constant set at initialization.

export default () => {
	if (process.argv.includes("debug")) return true;
    return false;
};
