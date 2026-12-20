#!/bin/bash

# Codepad installs as a STANDALONE application: its own codepad.service unit,
# production mode, serving on the framework defaults (codepad 9001, mcp 7901).
project=codepad
user=codepad
home=/var/codepad
workingDirectory=/var/codepad/codepad4
service=codepad
node_env=production

source @boilerplate/install.sh

# Migration: earlier installs wrote a generic project.service for this app.
# Remove it only when it points at THIS working directory — a framework app's
# own project.service coexisting on the host is left alone.
if [ -f /etc/systemd/system/project.service ] && grep -q "^WorkingDirectory=$workingDirectory$" /etc/systemd/system/project.service; then
    echo "INSTALL Removing stale project.service (superseded by $service.service)"
    systemctl disable --now project.service 2>/dev/null || true
    rm -f /etc/systemd/system/project.service
    systemctl daemon-reload
fi


# firewall-cmd --permanent --add-port=9001/tcp
# firewall-cmd --reload

# srvctl hosts only: `sc` opens the port there. On any other host, use the firewall-cmd lines above.
if command -v sc >/dev/null 2>&1; then
    sc exec-function firewalld_add_service https9001 tcp 9001
fi

