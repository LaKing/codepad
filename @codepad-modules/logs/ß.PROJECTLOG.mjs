// @DOC Global constant defining the relative path to project log files within each project root
// Configured via config/logfile.json, fallback to /project.log
export default function () {
    return () => ß.config?.logs?.logfile?.projectlog || "/project.log";
}