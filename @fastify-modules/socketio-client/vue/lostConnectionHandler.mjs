// @DOC Handles connection lost/reconnected UI states
/* global document */

// What a disconnect means for the user. Only the server's explicit signal means signed out: the transport's own reason
// ("io server disconnect") is the same for a logout, a restart and an administrator's kick.
// No `true` among the authentication answers: the server dropped the socket for lack of a session.
export function disconnectKind({ sessionEnded, authentication }) {
    if (sessionEnded) return "session-ended";
    if (!Object.values(authentication).includes(true)) return "not-authenticated";
    return "connection-lost";
}

const PANELS = ["connection-lost", "session-ended"];

// Actionable states: the page has no valid session, and the network is fine. The reload leads a gated page to the login.
function signInPanel({ id, logo, title, text, hungarian }) {
    return `
<div id="${id}" style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#0b1020;font-family:Arial,Helvetica,sans-serif;">
    <div style="max-width:460px;margin:0 24px;padding:28px 32px;border-radius:14px;background:#151b31;color:#fff;text-align:center;box-shadow:0 10px 40px #0008;">
        <p align="center" style="margin:0 0 12px;">${logo || ""}</p>
        <h2 style="margin:0 0 10px;font-weight:600;">${title}</h2>
        <p style="margin:0 0 20px;color:#c9d2ee;line-height:1.5;">
            ${text}<br>
            <span style="color:#8b95b8;">${hungarian}</span>
        </p>
        <button onclick="location.reload()" style="padding:11px 26px;border:0;border-radius:9px;background:#4f7cff;color:#fff;font-size:16px;cursor:pointer;">Log in / Reload</button>
    </div>
</div>`;
}

export function lostConnectionHandler(reason, kind) {
    document.getElementById("loading-animation")?.remove();

    // Don't stack panels on socket.io's automatic reconnect attempts.
    if (PANELS.some((id) => document.getElementById(id))) return;

    if (kind === "session-ended") {
        document.body.innerHTML += signInPanel({
            id: "session-ended",
            logo: this.logo,
            title: "You are signed out",
            text: "Your session has ended.<br>\n            Please log in to continue.",
            hungarian: "Kijelentkeztél — jelentkezz be a folytatáshoz.",
        });
        return;
    }

    if (kind === "not-authenticated") {
        document.body.innerHTML += signInPanel({
            id: "connection-lost",
            logo: this.logo,
            title: "Not signed in",
            text: "You are not authenticated, so the session could not start.<br>\n            Please log in to continue.",
            hungarian: "Nem vagy bejelentkezve — jelentkezz be a folytatáshoz.",
        });
        return;
    }

    document.body.innerHTML += `
<div id="connection-lost">
        <p align="center" style="background-color:#B00020;">
                <font style="margin-left: auto; margin-right: auto; color: #FFF; background-color:#F00;" size="6px" face="Arial">
            		Disconnected. Socket ${reason}
                </font>
                <br>
        </p>
        <div id="header">
            <p align="center">
            	${this.logo || ""}
            </p>
        </div>
        <p align="center" style="background-color:#0003;">
        		<font style="margin-left: auto; margin-right: auto; color: #FFF;" size="6px" face="Arial">
            		 ${reason} Connection lost.
                </font>
                <br>
                <font style="margin-left: auto; margin-right: auto; color: #555" size="5px" face="Arial">
                With the server, we are no longer seeing each other.<br />A szerver szakított velem!<br />Der Server hat mit mir schluss gemacht.<br />Connecticut.<br />网络跑路了<br />
                </font>
        </p>
</div>
`;
}

export function reconnectionHandler() {
    const panels = PANELS.map((id) => document.getElementById(id)).filter(Boolean);
    if (panels.length === 0) return;

    for (const panel of panels) panel.remove();
    console.log("reconnected");
}
