import SwiftUI
import WidgetKit

struct BarbachuWidgetEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot
}

struct BarbachuWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> BarbachuWidgetEntry {
        BarbachuWidgetEntry(date: Date(), snapshot: .placeholder)
    }

    func getSnapshot(in context: Context, completion: @escaping (BarbachuWidgetEntry) -> Void) {
        let snapshot = context.isPreview ? .placeholder : WidgetSnapshot.loadFromSharedContainer()
        completion(BarbachuWidgetEntry(date: Date(), snapshot: snapshot))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<BarbachuWidgetEntry>) -> Void) {
        let now = Date()
        let entry = BarbachuWidgetEntry(date: now, snapshot: WidgetSnapshot.loadFromSharedContainer())
        let nextRefresh = Calendar.current.date(byAdding: .minute, value: 15, to: now) ?? now.addingTimeInterval(900)
        completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
    }
}

private enum BarbachuPalette {
    static let background = Color(red: 10 / 255, green: 10 / 255, blue: 11 / 255)
    static let surface = Color(red: 22 / 255, green: 22 / 255, blue: 24 / 255)
    static let gold = Color(red: 200 / 255, green: 168 / 255, blue: 75 / 255)
    static let goldBright = Color(red: 232 / 255, green: 208 / 255, blue: 144 / 255)
    static let cream = Color(red: 240 / 255, green: 230 / 255, blue: 211 / 255)
    static let success = Color(red: 37 / 255, green: 211 / 255, blue: 102 / 255)
    static let warning = Color(red: 229 / 255, green: 164 / 255, blue: 59 / 255)
    static let danger = Color(red: 224 / 255, green: 82 / 255, blue: 82 / 255)

    static func color(for status: WidgetSnapshot.SyncStatus) -> Color {
        switch status {
        case .synced: return success
        case .syncing: return warning
        case .error: return danger
        case .offline: return cream.opacity(0.6)
        }
    }
}

struct BarbachuWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    var entry: BarbachuWidgetEntry

    var body: some View {
        Group {
            switch family {
            case .systemMedium:
                mediumLayout
            default:
                smallLayout
            }
        }
        .containerBackground(for: .widget) {
            LinearGradient(
                colors: [BarbachuPalette.background, Color(red: 18 / 255, green: 18 / 255, blue: 20 / 255)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
        }
    }

    private var smallLayout: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Circle()
                    .fill(BarbachuPalette.color(for: entry.snapshot.syncStatus))
                    .frame(width: 7, height: 7)
                    .accessibilityHidden(true)
                Text("Barbachu POS")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(BarbachuPalette.cream)
                    .lineLimit(1)
            }

            Spacer(minLength: 0)

            Text("Ventas de Hoy")
                .font(.caption2)
                .foregroundStyle(BarbachuPalette.cream.opacity(0.72))
            Text(entry.snapshot.formattedSales)
                .font(.title3.weight(.bold))
                .monospacedDigit()
                .foregroundStyle(BarbachuPalette.goldBright)
                .minimumScaleFactor(0.75)
                .lineLimit(1)

            HStack(spacing: 10) {
                Label("\(entry.snapshot.openOrdersCount)", systemImage: "tray.full")
                    .font(.caption.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(BarbachuPalette.cream)
                    .accessibilityLabel("\(entry.snapshot.openOrdersCount) pedidos abiertos")

                Label("\(entry.snapshot.readyKitchenCount)", systemImage: "checkmark.circle")
                    .font(.caption.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(BarbachuPalette.success)
                    .accessibilityLabel("\(entry.snapshot.readyKitchenCount) pedidos listos en cocina")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .widgetURL(URL(string: "barbachupos://pos"))
    }

    private var mediumLayout: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Barbachu POS")
                        .font(.headline)
                        .foregroundStyle(BarbachuPalette.cream)
                        .lineLimit(1)
                    HStack(spacing: 5) {
                        Circle()
                            .fill(BarbachuPalette.color(for: entry.snapshot.syncStatus))
                            .frame(width: 6, height: 6)
                            .accessibilityHidden(true)
                        Text(entry.snapshot.syncStatus.label)
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(BarbachuPalette.color(for: entry.snapshot.syncStatus))
                    }
                }
                Spacer()
                if let date = entry.snapshot.updatedDate {
                    Text(date, style: .time)
                        .font(.caption2)
                        .monospacedDigit()
                        .foregroundStyle(BarbachuPalette.cream.opacity(0.6))
                }
            }

            HStack(spacing: 8) {
                metricTile(
                    title: "Pedidos Abiertos",
                    value: "\(entry.snapshot.openOrdersCount)",
                    accent: BarbachuPalette.cream
                )
                metricTile(
                    title: "Listos Cocina",
                    value: "\(entry.snapshot.readyKitchenCount)",
                    accent: BarbachuPalette.success
                )
                metricTile(
                    title: "Ventas Hoy",
                    value: entry.snapshot.formattedSales,
                    accent: BarbachuPalette.goldBright
                )
            }

            HStack(spacing: 8) {
                if let posUrl = URL(string: "barbachupos://pos") {
                    Link(destination: posUrl) {
                        Text("Abrir POS")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(BarbachuPalette.background)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                            .background(BarbachuPalette.gold, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }
                if let kitchenUrl = URL(string: "barbachupos://kitchen") {
                    Link(destination: kitchenUrl) {
                        Text("Cocina KDS")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(BarbachuPalette.cream)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                            .background(BarbachuPalette.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .stroke(BarbachuPalette.gold.opacity(0.45), lineWidth: 1)
                            )
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func metricTile(title: String, value: String, accent: Color) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title)
                .font(.caption2)
                .foregroundStyle(BarbachuPalette.cream.opacity(0.7))
                .lineLimit(1)
            Text(value)
                .font(.subheadline.weight(.bold))
                .monospacedDigit()
                .foregroundStyle(accent)
                .minimumScaleFactor(0.75)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 9)
        .padding(.vertical, 7)
        .background(BarbachuPalette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(BarbachuPalette.cream.opacity(0.1), lineWidth: 1)
        )
    }
}

struct BarbachuWidget: Widget {
    let kind: String = "BarbachuWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: BarbachuWidgetProvider()) { entry in
            BarbachuWidgetEntryView(entry: entry)
        }
        .configurationDisplayName("Barbachu POS")
        .description("Consulta pedidos abiertos, cocina lista y ventas del día.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
