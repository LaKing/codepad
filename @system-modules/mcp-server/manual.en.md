### MCP Server

The MCP server exposes application tools to external AI clients. Local access and remote access can be configured differently depending on the deployment.

A client sees and uses only the tools your account permits. Every user can use the general tools, such as the date and time, your own account and the data your collection permissions allow. The system and developer tools need the developer permission or database administration. Schema editing needs the developer permission. When an administrator removes a permission, the tool goes away on the next request.

When a client connects, it receives short instructions about the application. A client can also list and open prompts and resources, such as prepared work steps and documents. It sees and opens only the ones your account permits.

A remote client that you connected with your account (OAuth) can create, change, copy, archive and restore documents with your own permissions. It does not ask you to confirm each change. It cannot delete a document: it archives the document instead, and you can restore it. It also cannot overwrite a document in a collection that keeps no versions, remove a field or a collection, change formulas or collection permissions, or delete or sync a network. Make these changes in the application. Schema changes need the developer permission. The server records every change of a remote client in the audit log, with your account and the client.
