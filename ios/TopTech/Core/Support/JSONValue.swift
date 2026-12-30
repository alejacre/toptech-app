import Foundation

/// Any JSON value, for Convex fields typed `v.any()` (settings, AI job results)
/// that the app does not model yet.
enum JSONValue: Codable, Hashable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else {
            self = .object(try container.decode([String: JSONValue].self))
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .string(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        }
    }

    var stringValue: String? {
        if case .string(let value) = self { return value }
        return nil
    }

    var numberValue: Double? {
        if case .number(let value) = self { return value }
        return nil
    }

    subscript(key: String) -> JSONValue? {
        if case .object(let object) = self { return object[key] }
        return nil
    }

    /// Decodes this value into a model, e.g. an AI job `result` once its shape is known.
    func decode<T: Decodable>(as type: T.Type) throws -> T {
        try JSONDecoder().decode(T.self, from: JSONEncoder().encode(self))
    }
}

/// A Convex `v.number()` that may be non-finite. Convex sends finite numbers as
/// plain JSON (`5.0`) and NaN/Infinity as `{"$float": "<base64 little-endian f64>"}`;
/// plan limits use Infinity for "unlimited".
struct ConvexNumber: Codable, Hashable, Sendable, ExpressibleByFloatLiteral, ExpressibleByIntegerLiteral {
    let value: Double

    init(_ value: Double) { self.value = value }
    init(floatLiteral value: Double) { self.value = value }
    init(integerLiteral value: Int) { self.value = Double(value) }

    var isFinite: Bool { value.isFinite }
    /// The value as a whole count, nil when it is not finite (unlimited).
    var count: Int? { value.isFinite ? Int(value.rounded(.down)) : nil }

    private enum Keys: String, CodingKey {
        case float = "$float"
        case integer = "$integer"
    }

    init(from decoder: Decoder) throws {
        if let single = try? decoder.singleValueContainer(), let number = try? single.decode(Double.self) {
            value = number
            return
        }
        let container = try decoder.container(keyedBy: Keys.self)
        if let base64 = try container.decodeIfPresent(String.self, forKey: .float) {
            value = try Self.bytes(base64, decoder).withUnsafeBytes { $0.loadUnaligned(as: Double.self) }
        } else {
            let base64 = try container.decode(String.self, forKey: .integer)
            value = Double(try Self.bytes(base64, decoder).withUnsafeBytes { $0.loadUnaligned(as: Int64.self) })
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(value)
    }

    private static func bytes(_ base64: String, _ decoder: Decoder) throws -> Data {
        guard let data = Data(base64Encoded: base64), data.count == 8 else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Bad Convex number encoding"))
        }
        return data
    }
}
