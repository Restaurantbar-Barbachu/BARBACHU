import Foundation

/// Contract aligned with `src/lib/widgetBridge.ts` (`BarbachuWidgetSnapshot`).
/// Only non-sensitive operational metrics are persisted inside the App Group container.
struct WidgetSnapshot: Codable, Equatable {
    enum SyncStatus: String, Codable {
        case synced
        case syncing
        case offline
        case error

        var label: String {
            switch self {
            case .synced: return "Sincronizado"
            case .syncing: return "Sincronizando"
            case .offline: return "Sin conexión"
            case .error: return "Error"
            }
        }
    }

    let openOrdersCount: Int
    let readyKitchenCount: Int
    let dailySalesCents: Int
    let syncStatus: SyncStatus
    let updatedAt: String

    static let appGroupId = "group.com.barbachu.pos"
    static let storageKey = "barbachu_widget_snapshot"

    static let placeholder = WidgetSnapshot(
        openOrdersCount: 4,
        readyKitchenCount: 2,
        dailySalesCents: 1_245_000,
        syncStatus: .synced,
        updatedAt: ISO8601DateFormatter().string(from: Date())
    )

    static let empty = WidgetSnapshot(
        openOrdersCount: 0,
        readyKitchenCount: 0,
        dailySalesCents: 0,
        syncStatus: .offline,
        updatedAt: ""
    )

    static func loadFromSharedContainer() -> WidgetSnapshot {
        guard
            let defaults = UserDefaults(suiteName: appGroupId),
            let raw = defaults.string(forKey: storageKey),
            let data = raw.data(using: .utf8),
            let decoded = try? JSONDecoder().decode(WidgetSnapshot.self, from: data)
        else {
            return .empty
        }
        return WidgetSnapshot(
            openOrdersCount: max(0, decoded.openOrdersCount),
            readyKitchenCount: max(0, decoded.readyKitchenCount),
            dailySalesCents: max(0, decoded.dailySalesCents),
            syncStatus: decoded.syncStatus,
            updatedAt: decoded.updatedAt
        )
    }

    var formattedSales: String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.locale = Locale(identifier: "es_MX")
        return formatter.string(from: NSNumber(value: Double(dailySalesCents) / 100.0)) ?? "$0.00"
    }

    var updatedDate: Date? {
        guard !updatedAt.isEmpty else { return nil }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = iso.date(from: updatedAt) {
            return date
        }
        iso.formatOptions = [.withInternetDateTime]
        return iso.date(from: updatedAt)
    }
}
