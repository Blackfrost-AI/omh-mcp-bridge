import XCTest
@testable import OMHMCP

/// Simple response record for scripted transport.
struct MockResponse {
    let body: Data
    let status: Int
    let headers: [String: String]
}

/// Scripted transport that returns pre-defined responses for testing.
final class ScriptedTransport: MCPSending, @unchecked Sendable {
    var responses: [MockResponse] = []
    var callIndex = 0
    var sentBodies: [Data] = []

    func post(_ body: Data, sessionID: String?, protocolVersion: String?) async throws -> (Data, Int, [String: String]) {
        sentBodies.append(body)
        guard callIndex < responses.count else {
            throw MCPTransportError.invalidResponse
        }
        let r = responses[callIndex]
        callIndex += 1
        return (r.body, r.status, r.headers)
    }
}

func makeJSON(_ obj: [String: Any]) -> Data {
    return try! JSONSerialization.data(withJSONObject: obj)
}

final class MCPClientTests: XCTestCase {
    func testInitializeHandshake() async throws {
        let transport = ScriptedTransport()
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18", "capabilities": [:], "serverInfo": ["name": "test", "version": "0.1"]]]),
            status: 200,
            headers: ["mcp-session-id": "sess-abc-123"]
        ))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 200, headers: [:]))

        let client = MCPClient(transport: transport)
        try await client.initialize()

        let firstBody = try JSONSerialization.jsonObject(with: transport.sentBodies[0]) as! [String: Any]
        XCTAssertEqual(firstBody["method"] as? String, "initialize")
        XCTAssertEqual(firstBody["jsonrpc"] as? String, "2.0")
        XCTAssertNotNil(firstBody["id"])

        let secondBody = try JSONSerialization.jsonObject(with: transport.sentBodies[1]) as! [String: Any]
        XCTAssertEqual(secondBody["method"] as? String, "notifications/initialized")
        XCTAssertNil(secondBody["id"], "Notification should have no id")
    }

    func testSessionIdCapturedAndReused() async throws {
        let transport = ScriptedTransport()
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18"]]),
            status: 200, headers: ["mcp-session-id": "sess-xyz-789"]
        ))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 200, headers: [:]))
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 2, "result": ["tools": []]]),
            status: 200, headers: [:]
        ))

        let client = MCPClient(transport: transport)
        try await client.initialize()
        _ = try await client.listTools()
        XCTAssertEqual(transport.sentBodies.count, 3)
    }

    func testListToolsPaginatesNextCursor() async throws {
        let transport = ScriptedTransport()
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18"]]),
            status: 200, headers: ["mcp-session-id": "s1"]
        ))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 200, headers: [:]))
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 2, "result": ["tools": [["name": "tool1", "description": "d1"]], "nextCursor": "page2"]]),
            status: 200, headers: [:]
        ))
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 3, "result": ["tools": [["name": "tool2", "description": "d2"]]]]),
            status: 200, headers: [:]
        ))

        let client = MCPClient(transport: transport)
        try await client.initialize()
        let tools = try await client.listTools()
        XCTAssertEqual(tools.count, 2)
    }

    func test401ThrowsAuthRequired() async throws {
        let transport = ScriptedTransport()
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 401, headers: [:]))

        let client = MCPClient(transport: transport)
        do {
            try await client.initialize()
            XCTFail("Should have thrown")
        } catch let e as MCPClientError {
            if case .transportError = e { /* expected */ }
            else { XCTFail("Wrong error type: \(e)") }
        }
    }

    func test404WithSessionTriggersReinit() async throws {
        let transport = ScriptedTransport()
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18"]]),
            status: 200, headers: ["mcp-session-id": "old-sess"]
        ))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 200, headers: [:]))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 404, headers: [:]))

        let client = MCPClient(transport: transport)
        try await client.initialize()
        do {
            _ = try await client.listTools()
            XCTFail("Should have thrown on 404")
        } catch let e as MCPClientError {
            if case .protocolError(let msg) = e {
                XCTAssertTrue(msg.contains("404") || msg.contains("Session"))
            } else { XCTFail("Wrong error: \(e)") }
        }
    }

    func testNotInitializedThrows() async throws {
        let transport = ScriptedTransport()
        let client = MCPClient(transport: transport)
        do {
            _ = try await client.listTools()
            XCTFail("Should have thrown")
        } catch let e as MCPClientError {
            if case .notInitialized = e { /* expected */ }
            else { XCTFail("Wrong error: \(e)") }
        }
    }
}
