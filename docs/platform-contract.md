# Cross-platform MCP contract

Desktop supports local stdio and planned Streamable HTTP. iOS/iPadOS must use a native Swift HTTPS MCP client, without Node, Python, subprocesses or desktop filesystem assumptions. Android uses a native Java/Kotlin HTTPS client. Remote transport is not yet implemented.

All clients must negotiate MCP initialization, discover tools, validate arguments, enforce host-side authorization before execution, record redacted audit events, support cancellation and bounded reconnection without automatic replay, and handle session expiry. Remote endpoints require authenticated TLS and server-side authorization; never trust a client permission bit. Credentials belong in platform secure storage. No unrestricted execution endpoint.

Acceptance: real authenticated MCP server, five evidence tool results compared across desktop and mobile, denied calls, malformed arguments, disconnect/reconnect, cancellation, credential redaction, unchanged SQLite evidence. iPhone and iPad simulator tests plus physical-device acceptance before release. No mock servers. Existing Harness and mobile repositories remain unchanged until independent review.
