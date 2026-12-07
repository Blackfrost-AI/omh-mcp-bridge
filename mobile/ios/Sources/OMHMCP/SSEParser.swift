import Foundation

/// Parse Server-Sent Events (SSE) frames from raw Data.
/// Handles: data: lines (multi-line joined with \n), : comments, event types, id fields.
/// Returns array of data payloads (each is a JSON string to decode).
public enum SSEParser {
    /// Parse SSE text into an array of data payloads.
    /// Each payload is the concatenated `data:` lines of one event block.
    public static func parse(_ data: Data) -> [String] {
        guard let text = String(data: data, encoding: .utf8) else { return [] }
        return parse(text)
    }

    public static func parse(_ text: String) -> [String] {
        var results: [String] = []
        var currentDataLines: [String] = []

        for line in text.components(separatedBy: "\n") {
            // Empty line = end of event block
            if line.isEmpty {
                if !currentDataLines.isEmpty {
                    results.append(currentDataLines.joined(separator: "\n"))
                    currentDataLines = []
                }
                continue
            }
            // Comment line (starts with :)
            if line.hasPrefix(":") { continue }
            // Data line
            if line.hasPrefix("data:") {
                let value = String(line.dropFirst(5)) // drop "data:"
                // Strip single leading space if present (per SSE spec)
                let trimmed = value.hasPrefix(" ") ? String(value.dropFirst()) : value
                currentDataLines.append(trimmed)
                continue
            }
            // event:, id:, retry: — ignore for our purposes
        }
        // Flush any trailing data
        if !currentDataLines.isEmpty {
            results.append(currentDataLines.joined(separator: "\n"))
        }
        return results
    }

    /// Parse SSE response and return the last complete JSON-RPC response payload.
    /// SSE streams may contain multiple events; we want the final result.
    public static func lastJSONPayload(_ data: Data) -> Data? {
        let payloads = parse(data)
        // Return the last non-empty payload that looks like JSON
        for payload in payloads.reversed() {
            if payload.hasPrefix("{") || payload.hasPrefix("[") {
                return Data(payload.utf8)
            }
        }
        return nil
    }
}
