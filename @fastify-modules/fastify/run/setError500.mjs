// @DOC Sets Fastify's error handler — classifies the status BEFORE it logs: a 4xx is silent, a non-4xx is one boxed đ report with safe context
import fs from "node:fs";

const ERROR500 = `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>500</title>
    <style type="text/css"> html, body {overflow: hidden;} </style>
  </head>
<body style="background-color:#500;">
    <div id="header" style="background-color:#400;">
        <p align="center">
        	${fs.readFileSync("@boilerplate/logo.svg")}
        </p>
    </div>
        <p align="center">
                <font style="margin-left: auto; margin-right: auto; color: #FFF" size="6px" face="Arial">
                500 - Internal server error.
                <br><br>
                ${ß.HOSTNAME}
                <br><br></font>
                <font style="margin-left: auto; margin-right: auto; color: #555" size="5px" face="Arial">
                Internal Server Error!<br />Az oldalon történt egy belső hiba!<br />Fehler im system.<br />Non comprende.<br />Nyista!<br />
                </font>
        </p>
</body>
</html>
`;

export default async function () {
    this.fastify.setErrorHandler((error, request, reply) => {
        // CLASSIFY FIRST, LOG SECOND. This used to log before it classified, so a
        // client's malformed URL earned the same boxed đ report as a genuine server
        // fault: on the prod host every boxed report in the log was one
        // @fastify/static canonical-path 403 — 32 out of 32 — and the framework's
        // highest-signal diagnostic channel was 100% noise. #028's intent stands for
        // a real 500 (a boxed đ, not a gray devlog); it is only scoped correctly.
        const statusCode = error.statusCode || 500;
        const clientError = statusCode >= 400 && statusCode < 500;

        // A 4xx produces NO line, of any colour: a line whose volume is
        // proportional to traffic is wrong at every colour, and request
        // visibility is an access-log feature with its own goal.
        //
        // The non-4xx context is ENUMERATED, never the raw URL — a query string
        // routinely carries a secret, so everything from "?" on is dropped, and
        // no header, body or param is read. `request.ip` is fastify's own
        // resolution (trustProxy / trustedProxies in config/fastifyOptions.mjs);
        // hand-rolled X-Forwarded-For parsing would be a second, weaker answer to
        // a question the server already answered. Logged BEFORE the reply.sent
        // guard, so a 5xx whose headers already went out is still diagnosed.
        if (!clientError) đ(error, { method: request.method, id: request.id, statusCode, ip: request.ip, path: String(request.url ?? "").split("?")[0] });

        if (reply.sent || reply.raw.headersSent) return;

        // Client errors (4xx) — safe to return the message
        if (clientError) {
            reply.status(statusCode).send({
                error: error.message || "Bad Request",
                statusCode,
            });
            return;
        }

        // Server errors (5xx) — never expose internals to clients
        const accept = request.headers.accept || "";
        if (accept.includes("application/json")) {
            reply.status(statusCode).send({ error: "Internal Server Error", statusCode });
        } else {
            reply.header("Content-Type", "text/html");
            reply.status(statusCode).send(ß.ERROR500 || ERROR500);
        }
    });
}
