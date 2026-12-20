// @DOC RPC handler to generate usage summary - aggregates per-user activity by day/hour from log files
// Counts "full hours" (hours with 3+ minutes of activity); outputs to userlog/<date>.txt
import path from "node:path";
import { promises as fs } from "node:fs";

export default async function summarizeUsage({ date = new Date() } = {}) {
    const summary = new Map();
    const stamp = new Date(new Date().getTime() - 1000);
    const month = stamp.toISOString().split("-").slice(0, 2).join("-");
    let resultString = "";

    try {
        const projects = await fs.readdir(path.join(ß.CWD, "userlog", "projects"));
        for (const project of projects) {
            const usersPath = path.join(ß.CWD, "userlog", "projects", project);
            const users = await fs.readdir(usersPath);
            for (const user of users) {
                const userLogFile = path.join(usersPath, user, month);

                try {
                    const data = await fs.readFile(userLogFile, "utf8");
                    const lines = data.trim().split("\n");

                    // Group log entries by day and hour
                    const daysMap = new Map();
                    lines.forEach((line) => {
                        const [timestamp, ops] = line.split(" ");
                        const [datePart, timePart] = timestamp.split("T");
                        const hour = timePart.split(":")[0]; // Extract the hour from the timestamp
                        if (!daysMap.has(datePart)) daysMap.set(datePart, { hours: new Map(), totalOps: 0 });
                        const dayData = daysMap.get(datePart);
                        if (!dayData.hours.has(hour)) dayData.hours.set(hour, 0);
                        dayData.hours.set(hour, dayData.hours.get(hour) + 1);
                        dayData.totalOps += parseInt(ops, 10);
                    });

                    // Count full hours (at least n entries - which represent minutes) for each day
                    const n = 3;
                    for (const [day, dayData] of daysMap.entries()) {
                        let fullHours = 0;
                        for (const [, count] of dayData.hours) {
                            if (count >= n) fullHours++;
                        }

                        // Store the summary in a Map
                        if (!summary.has(project)) summary.set(project, new Map());
                        if (!summary.get(project).has(user)) summary.get(project).set(user, new Map());
                        summary.get(project).get(user).set(day, { fullHours, totalOps: dayData.totalOps });
                    }
                } catch (err) {
                    // Ignore missing files for users who have no log for the given month
                    if (err.code !== "ENOENT") {
                        đ(err, { stage: "read-user-log" });
                    }
                }
            }
        }
    } catch (err) {
        đ(err, { stage: "summarize-usage" });
    }

    // Collect the summary in a string
    for (const [project, users] of summary.entries()) {
        resultString += `${project}\n`;
        for (const [user, days] of users.entries()) {
            resultString += `  ${user}\n`;
            for (const [day, dayData] of days.entries()) {
                resultString += `    ${day} - ${dayData.fullHours}h, Ops: ${dayData.totalOps}\n`;
            }
        }
    }

    // Write the resultString to the userlog folder, with the date as name
    const outputFilePath = path.join(ß.CWD, "userlog", `${date.toISOString().split("T")[0]}.txt`);
    try {
        await fs.mkdir(path.join(ß.CWD, "userlog"), { recursive: true });
        await fs.writeFile(outputFilePath, resultString, "utf8");
    } catch (err) {
        đ(err, { stage: "write-summary-file" });
    }

    return resultString;
}

// Example usage:
//summarizeUsage(new Date()).then(console.log);
