import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// MARK: - Transport protocol (for test injection)

public protocol MCPSending: Sendable {
    func post(_ body: Data, sessionID: String?, protocolVersion: String?) async throws -> (Data, Int, [String: String])
}

extension HTTPSClient: MCPSending {}

// MARK: - MCP Client Errors

public enum MCPClientError: Error {
    case notInitialized
    case transportError(Error)
    case protocolError(String)
    case cancelled
}

// MARK: - JSON helpers (avoid Codable existential issues in Swift 5.9)

func makeRequestBody(method: String, id: Int? = nil, params: [String: Any]? = nil) throws -> Data {
    var body: [String: Any] = ["jsonrpc": "2.0", "method": method]
    if let id { body["id"] = id }
    if let params { body["params"] = params }
    return try JSONSerialization.data(withJSONObject: body)
}

func parseResponse(_ data: Data) throws -> (result: [String: Any]?, error: (code: Int, message: String)?) {
    guard let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
        throw MCPClientError.protocolError("Invalid JSON response")
    }
    if let err = obj["error"] as? [String: Any] {
        let code = err["code"] as? Int ?? -1
        let message = err["message"] as? String ?? "Unknown error"
        return (nil, (code, message))
    }
    return (obj["result"] as? [String: Any], nil)
}

// MARK: - MCP Client

public actor MCPClient {
    private let transport: any MCPSending
    private var nextId: Int = 1
    private var sessionID: String?
    private var protocolVersion: String?
    private var initialized: Bool = false

    public init(transport: any MCPSending) {
        self.transport = transport
    }

    private func nextRequestId() -> Int {
        let id = nextId
        nextId += 1
        return id
    }

    private func send(_ data: Data) async throws -> (result: [String: Any]?, error: (code: Int, message: String)?) {
        try Task.checkCancellation()
        do {
            let (body, status, headers) = try await transport.post(data, sessionID: sessionID, protocolVersion: protocolVersion)
            if status == 401 || status == 403 { throw MCPClientError.transportError(MCPTransportError.authRequired) }
            if status == 404 && sessionID != nil {
                sessionID = nil
                protocolVersion = nil
                initialized = false
                throw MCPClientError.protocolError("Session expired (404)")
            }
            guard (200..<300).contains(status) else {
                throw MCPClientError.transportError(MCPTransportError.httpStatus(status))
            }
            if let sid = headers["mcp-session-id"] { sessionID = sid }
            return try parseResponse(body)
        } catch let e as MCPClientError {
            throw e
        } catch is CancellationError {
            throw MCPClientError.cancelled
        } catch {
            throw MCPClientError.transportError(error)
        }
    }

    private func sendNotification(_ method: String) async throws {
        try Task.checkCancellation()
        let body = try makeRequestBody(method: method)
        _ = try await transport.post(body, sessionID: sessionID, protocolVersion: protocolVersion)
    }

    // MARK: Public API

    public func initialize(clientName: String = "omh-mcp-ios", clientVersion: String = "0.1.0") async throws {
        let id = nextRequestId()
        let params: [String: Any] = [
            "protocolVersion": "2025-06-18",
            "capabilities": [String: Any](),
            "clientInfo": ["name": clientName, "version": clientVersion]
        ]
        let data = try makeRequestBody(method: "initialize", id: id, params: params)
        let (result, error) = try await send(data)
        if let error { throw MCPClientError.protocolError("RPC error \(error.code): \(error.message)") }
        if let result, let pv = result["protocolVersion"] as? String { protocolVersion = pv }
        try await sendNotification("notifications/initialized")
        initialized = true
    }

    public func listTools() async throws -> [[String: Any]] {
        guard initialized else { throw MCPClientError.notInitialized }
        var allTools: [[String: Any]] = []
        var cursor: String? = nil
        repeat {
            let id = nextRequestId()
            var params: [String: Any] = [:]
            if let cursor { params["cursor"] = cursor }
            let data = try makeRequestBody(method: "tools/list", id: id, params: params.isEmpty ? nil : params)
            let (result, error) = try await send(data)
            if let error { throw MCPClientError.protocolError("RPC error \(error.code): \(error.message)") }
            if let result {
                if let tools = result["tools"] as? [[String: Any]] {
                    allTools.append(contentsOf: tools)
                }
                cursor = result["nextCursor"] as? String
            } else {
                cursor = nil
            }
        } while cursor != nil
        return allTools
    }

    public func callTool(name: String, arguments: [String: Any] = [:]) async throws -> [String: Any] {
        guard initialized else { throw MCPClientError.notInitialized }
        let id = nextRequestId()
        let data = try makeRequestBody(method: "tools/call", id: id, params: ["name": name, "arguments": arguments])
        let (result, error) = try await send(data)
        if let error { throw MCPClientError.protocolError("RPC error \(error.code): \(error.message)") }
        guard let result else { throw MCPClientError.protocolError("No result in response") }
        return result
    }

    public func close() {
        initialized = false
        sessionID = nil
    }
}
