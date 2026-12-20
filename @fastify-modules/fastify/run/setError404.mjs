// @DOC Sets custom 404 Not Found error handler for Fastify
import fs from "node:fs";

const ERROR404 = `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>404</title>
    <style type="text/css"> html, body {overflow: hidden;} </style>
  </head>
<body style="background-color:#004;">
    <div id="header" style="background-color:#006;">
        <p align="center">
			${fs.readFileSync("@boilerplate/logo.svg")}
        </p>
    </div>
        <p align="center">
                <font style="margin-left: auto; margin-right: auto; color: #FFF" size="6px" face="Arial">
                404 - Not found. 
                <br><br>
                ${ß.HOSTNAME}
                <br><br></font>
                <font style="margin-left: auto; margin-right: auto; color: #555" size="5px" face="Arial">
                A lap nem található.!<br />Nicht zu finden.<br />Non comprende.<br />Nyista!<br />
                </font>
        </p>
</body>
</html>
`;

export default async function () {
    this.fastify.setNotFoundHandler((request, reply) => {
        if (reply.sent || reply.raw.headersSent) return;

        reply
            .code(404)
            .header("Content-Type", "text/html")
            .send(ß.ERROR404 || ERROR404);
    });
}
