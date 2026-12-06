import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum MCPTransportError: Error {
    case invalidConfiguration, invalidResponse, httpStatus(Int)
}
private final class NoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
public actor HTTPSClient {
    private let endpoint: URL
    private let token: String
    private let session: URLSession
    public init(endpoint: URL, token: String) throws {
        guard endpoint.scheme == "https", endpoint.host != nil,
              endpoint.user == nil, endpoint.password == nil,
              endpoint.query == nil, endpoint.fragment == nil,
              !token.isEmpty,
              token.unicodeScalars.allSatisfy({ $0.value > 32 && $0.value < 127 })
        else { throw MCPTransportError.invalidConfiguration }
        self.endpoint = endpoint
        self.token = token
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 30
        self.session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }
    // Transport primitive only; trusted host must authorize before sending.
    public func post(_ body: Data, sessionID: String? = nil, protocolVersion: String? = nil) async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
        if let sessionID { request.setValue(sessionID, forHTTPHeaderField: "Mcp-Session-Id") }
        if let protocolVersion { request.setValue(protocolVersion, forHTTPHeaderField: "MCP-Protocol-Version") }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw MCPTransportError.invalidResponse }
        guard (200..<300).contains(http.statusCode) else { throw MCPTransportError.httpStatus(http.statusCode) }
        return (data, http)
    }
    public func close() { session.invalidateAndCancel() }
}
