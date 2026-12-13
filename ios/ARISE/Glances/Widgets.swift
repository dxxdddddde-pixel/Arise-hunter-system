import WidgetKit
import SwiftUI
import HealthKit
import JavaScriptCore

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
        case .overview: return "Today's strain, recovery and sleep scores. Strain is expressed as a percentage of 21."
        case .hydration: return "Water logged today in Apple Health."
        case .nutrition: return "Calories eaten, protein, carbs and fat."
        case .activity: return "Active energy, steps and exercise minutes."
        case .macros: return "Grams and estimated calorie split from protein, carbs and fat."
        }
    }
}

struct DailyProvider: TimelineProvider {
    let glance: Glance
    private func read() async -> Today {
        guard glance == .overview else { return await Today.read(glance.metrics, store: HKHealthStore()) }
        guard HKHealthStore.isHealthDataAvailable() else { return Today() }
        let snapshot: [String: Any] = await withCheckedContinuation { continuation in
            HealthKitManager.shared.snapshot { data, _ in continuation.resume(returning: data) }
        }
        // Use the same local scoring engine as the phone. Only show today's results.
        guard let url = Bundle.main.url(forResource: "data", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8),
              let context = JSContext() else { return Today() }
        context.evaluateScript("var window = {};")
        context.evaluateScript(source)
        let calculate = context.evaluateScript("""
            (function(snapshot) {
              const d = window.SystemData, key = d.todayKey();
              const state = d.buildLiveResult(snapshot);
              if (!state.days[key]) return {};
              const strain = d.strainForDay(state, key);
              return { Strain: strain == null ? null : Math.round(strain * 100 / 21),
                       Recovery: d.recoveryForDay(state, key), Sleep: d.sleepForDay(state, key) };
            })
            """)
        let result = calculate?.call(withArguments: [snapshot])
        var day = Today()
        for score in Score.allCases {
            if let value = result?.forProperty(score.rawValue), value.isNumber {
                day.percentages[score.rawValue] = Int(value.toInt32())
            }
        }
        return day
    }

    func placeholder(in context: Context) -> Today {
        Today(values: [.steps: 6482, .sleep: 7.5, .exercise: 32, .move: 430, .water: 1450,
                       .calories: 1350, .protein: 82, .carbs: 138, .fat: 52],
              percentages: ["Strain": 64, "Recovery": 86, "Sleep": 78])
    }
    func getSnapshot(in context: Context, completion: @escaping (Today) -> Void) {
        if context.isPreview { completion(placeholder(in: context)); return }
        Task { completion(await read()) }
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Today>) -> Void) {
        Task {
            let day = await read()
            let midnight = Calendar.current.dateInterval(of: .day, for: day.date)!.end
            let refresh = min(midnight, day.date.addingTimeInterval(900))
            let entries = refresh == midnight ? [day, Today(date: midnight)] : [day]
            completion(Timeline(entries: entries, policy: .after(refresh)))
        }
    }
}

enum Score: String, CaseIterable {
    case strain = "Strain", recovery = "Recovery", sleep = "Sleep"
    var tint: Color {
        switch self {
        case .strain: return HunterTheme.blue
        case .recovery: return HunterTheme.cyan
        case .sleep: return HunterTheme.violet
        }
    }
}

struct ScoreDisplay: View {
    let score: Score
    let value: Int?
    let compact: Bool

    var body: some View {
        let label = Text(score.rawValue.uppercased()).font(.system(size: 10, weight: .bold, design: .monospaced))
            .tracking(0.5).foregroundStyle(HunterTheme.ice).lineLimit(1).minimumScaleFactor(0.7)
        let percent = Text(value.map { "\($0)%" } ?? "—")
            .font(.system(size: compact ? 14 : 22, weight: .bold, design: .rounded))
            .monospacedDigit().lineLimit(1).minimumScaleFactor(0.55)
        let ring = ZStack {
            Circle().stroke(score.tint.opacity(0.17), lineWidth: compact ? 3 : 6)
            Circle().trim(from: 0, to: CGFloat(value ?? 0) / 100)
                .stroke(AngularGradient(colors: [score.tint.opacity(0.62), score.tint, HunterTheme.ice],
                                        center: .center), style: StrokeStyle(lineWidth: compact ? 3 : 6, lineCap: .round))
                .rotationEffect(.degrees(-90)).shadow(color: score.tint.opacity(0.6), radius: 3)
            if !compact { percent.padding(.horizontal, 7) }
        }.aspectRatio(1, contentMode: .fit).padding(compact ? 2 : 4)
        Group {
            if compact {
                HStack(spacing: 5) {
                    ring.frame(width: 25, height: 25)
                    label
                    Spacer(minLength: 1)
                    percent
                }
            } else {
                VStack(spacing: 5) { ring; label }.frame(maxWidth: .infinity)
            }
        }.privacySensitive().accessibilityElement(children: .ignore)
            .accessibilityLabel(score.rawValue).accessibilityValue(value.map { "\($0) percent" } ?? "Unavailable")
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
                Image(systemName: "diamond.fill").font(.system(size: 7)).foregroundStyle(HunterTheme.cyan)
                Text("ARISE / " + (glance == .overview ? "TODAY" : glance.rawValue.uppercased()))
                    .font(.system(size: 11, weight: .bold, design: .monospaced)).tracking(0.7)
                    .lineLimit(1).minimumScaleFactor(0.65).foregroundStyle(HunterTheme.cyan)
                Spacer(minLength: 0)
                if medium { Text(day.date, style: .time).font(.caption2).foregroundStyle(.secondary) }
            }
            Rectangle().fill(LinearGradient(colors: [HunterTheme.cyan.opacity(0.8), HunterTheme.blue.opacity(0.1)],
                                           startPoint: .leading, endPoint: .trailing)).frame(height: 1)
            Spacer(minLength: 0)
            if glance == .overview {
                let layout = medium ? AnyLayout(HStackLayout(spacing: 12)) : AnyLayout(VStackLayout(spacing: 5))
                layout {
                    ForEach(Score.allCases, id: \.self) { score in
                        ScoreDisplay(score: score, value: day.percentages[score.rawValue], compact: !medium)
                    }
                }
                if day.percentages.isEmpty {
                    Text("Sync Apple Health").font(.caption2).foregroundStyle(HunterTheme.ice)
                }
            } else if day.values.isEmpty {
                Image(systemName: first.style.icon).foregroundStyle(first.style.tint)
                Text("No readable data").font(.caption.bold())
                Text("Check Apple Health and sync ARISE.").font(.caption2).foregroundStyle(.secondary)
            } else if glance == .macros {
                MacroSplit(day: day)
                column(glance.metrics)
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
                            Capsule().fill(HunterTheme.cyan.opacity(Double(i) + 1 <= (day.values[.water] ?? 0) / 250 ? 1 : 0.17))
                        }
                    }.frame(height: 9).privacySensitive()
                    Text("250 mL per bar").font(.caption2).foregroundStyle(.secondary)
                } else {
                    column(Array(glance.metrics.dropFirst()))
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
        let background = HunterTheme.panel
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
