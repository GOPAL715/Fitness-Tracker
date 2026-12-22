import Foundation

/// Minimal client for the FitTrack backend endpoints the HealthKit companion needs.
/// The ingest contract is the same one the Android companion uses:
/// `POST /api/v1/health/devices/{id}/records` with snake_case JSON
/// `{records:[{record_id, record_type, start_time, end_time, value, unit}],
///   deleted_record_ids, permission_status, timezone}`.
/// Ownership comes only from the Bearer token; the body never carries a user id.
final class FitTrackAPI: Sendable {
    let baseURL: URL
    private let session = URLSession.shared

    init(baseURL: URL) { self.baseURL = baseURL }

    struct APIError: Error, CustomStringConvertible {
        let status: Int
        let message: String
        var description: String { "HTTP \(status): \(message)" }
    }

    /// A rotated token pair. The backend rotates the refresh token on every refresh and
    /// revokes the whole family when a used token is presented again, so callers must persist
    /// `refreshToken` together with `accessToken`.
    struct RefreshedTokens: Sendable {
        let accessToken: String
        let refreshToken: String
    }

    func refreshAccessToken(refreshToken: String) async throws -> RefreshedTokens {
        let body = try JSONSerialization.data(withJSONObject: ["refreshToken": refreshToken])
        let json = try await post(path: "/auth/refresh", body: body, token: nil)
        let object = try JSONSerialization.jsonObject(with: json) as? [String: Any]
        guard let access = (object?["access_token"] as? String) ?? (object?["accessToken"] as? String),
              !access.isEmpty else {
            throw APIError(status: -1, message: "refresh response carried no access token")
        }
        guard let refresh = (object?["refresh_token"] as? String) ?? (object?["refreshToken"] as? String),
              !refresh.isEmpty else {
            throw APIError(status: -1, message: "refresh response carried no refresh token")
        }
        return RefreshedTokens(accessToken: access, refreshToken: refresh)
    }

    func setTimezone(token: String, timezone: String) async throws {
        let body = try JSONSerialization.data(withJSONObject: ["timezone": timezone])
        _ = try await post(path: "/health/timezone", body: body, token: token)
    }

    /// Registers (or re-attaches to) this phone. The server's ingest pipeline is keyed
    /// by the `health-connect` provider, so both phone bridges register under it; the
    /// device_name records which phone OS the data came from.
    @discardableResult
    func registerDevice(token: String) async throws -> String {
        let body = try JSONSerialization.data(withJSONObject: [
            "device_name": "iPhone HealthKit",
            "provider": "health-connect",
            "device_type": "phone",
            "external_device_id": "ios-healthkit",
        ])
        let json = try await post(path: "/health/devices", body: body, token: token)
        let object = try JSONSerialization.jsonObject(with: json) as? [String: Any]
        guard let id = object?["id"] as? String else {
            throw APIError(status: -1, message: "register response carried no device id")
        }
        return id
    }

    func postBatch(token: String, deviceID: String, records: [[String: Any]], timezone: String,
                   deletedRecordIDs: [String] = []) async throws {
        let payload: [String: Any] = [
            "records": records,
            "deleted_record_ids": deletedRecordIDs,
            "permission_status": "granted",
            "timezone": timezone,
        ]
        let body = try JSONSerialization.data(withJSONObject: payload)
        _ = try await post(path: "/health/devices/\(deviceID)/records", body: body, token: token)
    }

    private func post(path: String, body: Data, token: String?) async throws -> Data {
        // baseURL is the API root including /api/v1 (e.g. https://host/api/v1);
        // `path` is the route below it (e.g. /auth/refresh).
        guard let url = URL(string: baseURL.absoluteString + path) else {
            throw APIError(status: -1, message: "invalid backend URL")
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw APIError(status: -1, message: "no HTTP response")
        }
        guard (200..<300).contains(http.statusCode) else {
            throw APIError(status: http.statusCode,
                           message: String(data: data, encoding: .utf8) ?? "")
        }
        return data
    }
}
