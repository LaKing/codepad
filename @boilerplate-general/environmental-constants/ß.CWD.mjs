// @DOC `ß.CWD` stands for the Current Work Directory and refers to the project root.
export default async () => {
    return process.env.PWD || process.cwd();
};
