import WidgetKit
import SwiftUI
import HealthKit

extension Today: TimelineEntry {}

enum Glance: String {
    case overview = "Daily Overview", hydration = "Hydration", nutrition = "Nutrition", activity = "Activity", macros = "Macros"
    var metrics: [Metric] {
        switch self {
        case .overview: return [.steps, .sleep, .exercise, .move, .water, .calories]
        case .hydration: return [.water]
        case .nutrition: return [.calories, .protein, .carbs, .fat]
        case .activity: return [.move, .steps, .exercise]
        case .macros: return [.protein, .carbs, .fat]
        }
    }
    var detail: String {
        switch self {
        case .overview: return "Sleep, steps and exercise. Add the medium size for water and energy."
        case .hydration: return "Water logged today in Apple Health."
        case .nutrition: return "Calories eaten, protein, carbs and fat."
        case .activity: return "Active energy, steps and exercise minutes."
        case .macros: return "Grams and estimated calorie split from protein, carbs and fat."
        }
    }
}

struct DailyProvider: TimelineProvider {
    let glance: Glance
    func placeholder(in context: Context) -> Today {
        Today(values: [.steps: 6482, .sleep: 7.5, .exercise: 32, .move: 430, .water: 1450,
                       .calories: 1350, .protein: 82, .carbs: 138, .fat: 52])
    }
    func getSnapshot(in context: Context, completion: @escaping (Today) -> Void) {
        if context.isPreview { completion(placeholder(in: context)); return }
        Task { completion(await Today.read(glance.metrics, store: HKHealthStore())) }
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Today>) -> Void) {
        Task {
            let day = await Today.read(glance.metrics, store: HKHealthStore())
            let midnight = Calendar.current.dateInterval(of: .day, for: day.date)!.end
            let refresh = min(midnight, day.date.addingTimeInterval(900))
            let entries = refresh == midnight ? [day, Today(date: midnight)] : [day]
            completion(Timeline(entries: entries, policy: .after(refresh)))
        }
    }
}

struct GlanceView: View {
    @Environment(\.widgetFamily) var family
    let glance: Glance
    let day: Today

    var content: some View {
        let first = glance.metrics[0]
        let medium = family == .systemMedium
        return VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(glance == .overview ? "ARISE  /  TODAY" : glance.rawValue.uppercased())
                    .font(.caption2.bold()).tracking(1).foregroundStyle(.cyan)
                Spacer(minLength: 0)
                if medium { Text(day.date, style: .time).font(.caption2).foregroundStyle(.secondary) }
            }
            Spacer(minLength: 0)
            if day.values.isEmpty {
                Image(systemName: first.style.icon).foregroundStyle(first.style.tint)
                Text("No readable data").font(.caption.bold())
                Text("Check Apple Health and sync ARISE.").font(.caption2).foregroundStyle(.secondary)
            } else if glance == .macros {
                MacroSplit(day: day)
                column(glance.metrics)
            } else if medium && glance == .overview {
                HStack(spacing: 12) {
                    column(Array(glance.metrics.prefix(3)))
                    Divider()
                    column(Array(glance.metrics.suffix(3)))
                }
            } else {
                HStack(spacing: 5) {
                    Image(systemName: first.style.icon).foregroundStyle(first.style.tint)
                    Text(day.text(first)).font(.system(size: 26, weight: .bold, design: .rounded))
                        .privacySensitive()
                }.lineLimit(1).minimumScaleFactor(0.58)
                if glance == .hydration {
                    Text("Water logged today").font(.caption2).foregroundStyle(.secondary)
                    Spacer(minLength: 0)
                    HStack(spacing: 3) {
                        ForEach(0..<10, id: \.self) { i in
                            Capsule().fill(Color.cyan.opacity(Double(i) + 1 <= (day.values[.water] ?? 0) / 250 ? 1 : 0.17))
                        }
                    }.frame(height: 9).privacySensitive()
                    Text("250 mL per bar").font(.caption2).foregroundStyle(.secondary)
                } else {
                    column(Array(glance.metrics.dropFirst().prefix(glance == .overview ? 2 : 3)))
                }
            }
            Spacer(minLength: 0)
        }.environment(\.colorScheme, .dark)
    }

    private func column(_ metrics: [Metric]) -> some View {
        VStack(spacing: family == .systemMedium ? 9 : 3) {
            ForEach(metrics, id: \.self) { MetricLine(metric: $0, day: day) }
        }
    }

    @ViewBuilder var body: some View {
        let background = LinearGradient(colors: [Color(red: 0.04, green: 0.16, blue: 0.3), Today.navy],
                                        startPoint: .topLeading, endPoint: .bottomTrailing)
        if #available(iOS 17, *) {
            content.containerBackground(for: .widget) { background }
        } else {
            content.padding(12).background(background)
        }
    }
}

protocol AriseWidget: Widget {
    var glance: Glance { get }
}

extension AriseWidget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "ARISE." + glance.rawValue.replacingOccurrences(of: " ", with: ""), provider: DailyProvider(glance: glance)) {
            GlanceView(glance: glance, day: $0)
        }
        .configurationDisplayName("ARISE · " + glance.rawValue)
        .description(glance.detail)
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct OverviewWidget: AriseWidget { let glance = Glance.overview }
struct HydrationWidget: AriseWidget { let glance = Glance.hydration }
struct NutritionWidget: AriseWidget { let glance = Glance.nutrition }
struct MacrosWidget: AriseWidget { let glance = Glance.macros }
struct ActivityWidget: AriseWidget { let glance = Glance.activity }

@main
struct AriseWidgets: WidgetBundle {
    var body: some Widget {
        OverviewWidget()
        HydrationWidget()
        NutritionWidget()
        MacrosWidget()
        ActivityWidget()
    }
}
