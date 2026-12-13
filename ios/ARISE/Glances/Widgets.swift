import WidgetKit
import SwiftUI
import HealthKit
import JavaScriptCore
import AppIntents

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
        case .overview: return "Today's strain, recovery and sleep scores. High loads can exceed 100% strain."
        case .hydration: return "Log water directly to Apple Health and track your daily target."
        case .nutrition: return "Calories eaten, protein, carbs and fat."
        case .activity: return "Active energy, steps and exercise minutes."
        case .macros: return "Grams and estimated calorie split from protein, carbs and fat."
        }
    }
}

struct DailyProvider: TimelineProvider {
    let glance: Glance
    private func read() async -> Today {
        guard glance == .overview else {
            var day = await Today.read(glance.metrics, store: HKHealthStore())
            if glance == .hydration { day.waterTarget = Water.sharedTarget() }
            return day
        }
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
              return { Strain: strain,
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
              percentages: ["Strain": 64, "Recovery": 86, "Sleep": 78], waterTarget: 2500)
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
            Circle().trim(from: 0, to: min(1, CGFloat(value ?? 0) / 100))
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

struct WaterReservoir: View {
    let ml: Double
    let target: Int
    var body: some View {
        GeometryReader { proxy in
            let w = proxy.size.width, h = proxy.size.height
            let y = h * (1 - min(1, max(0, ml / Double(target))))
            ZStack {
                HunterTheme.blue.opacity(0.14)
                Path { p in
                    p.move(to: CGPoint(x: 0, y: y))
                    p.addCurve(to: CGPoint(x: w, y: y),
                               control1: CGPoint(x: w * 0.36, y: y - 9),
                               control2: CGPoint(x: w * 0.64, y: y + 9))
                    p.addLine(to: CGPoint(x: w, y: h))
                    p.addLine(to: CGPoint(x: 0, y: h))
                    p.closeSubpath()
                }.fill(LinearGradient(colors: [HunterTheme.cyan, HunterTheme.blue], startPoint: .top, endPoint: .bottom))
                Image(systemName: "drop.fill").font(.system(size: w * 0.38)).foregroundStyle(.white)
                    .shadow(color: .blue, radius: 3)
            }.clipShape(Capsule()).overlay(Capsule().stroke(HunterTheme.cyan.opacity(0.6)))
        }.privacySensitive()
    }
}

struct WaterControls: View {
    let day: Today
    let medium: Bool
    let url = URL(string: "arise-hunter://hydration")!
    var body: some View {
        VStack(spacing: 7) {
            HStack(spacing: 9) {
                if let target = day.waterTarget {
                    WaterReservoir(ml: day.values[.water] ?? 0, target: target)
                        .frame(width: medium ? 38 : 26, height: medium ? 46 : 36)
                } else {
                    Image(systemName: "drop.fill").foregroundStyle(HunterTheme.cyan)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(day.text(.water)).font(.system(size: medium ? 26 : 21, weight: .bold, design: .rounded))
                        .lineLimit(1).minimumScaleFactor(0.55).privacySensitive()
                    Text(day.waterTarget.map { "GOAL · \($0) mL" } ?? "TODAY").font(.system(size: 9, weight: .semibold, design: .monospaced))
                        .foregroundStyle(HunterTheme.ice)
                }
                Spacer(minLength: 0)
            }
            if #available(iOS 17, *), Water.allowed {
                HStack(spacing: 6) {
                    ForEach(medium ? [150, 250, 500] : [250], id: \.self) { amount in
                        Button(intent: LogWaterIntent(amount)) {
                            HStack(spacing: 4) {
                                Image(systemName: amount == 500 ? "waterbottle.fill" : "cup.and.saucer.fill")
                                Text(medium ? "\(amount) mL" : "Log 250 mL")
                            }
                            .font(.system(size: 13, weight: .bold, design: .rounded)).lineLimit(1).minimumScaleFactor(0.75)
                            .frame(maxWidth: .infinity, minHeight: 38)
                            .foregroundStyle(amount == 250 ? Today.navy : HunterTheme.ice)
                            .background(amount == 250 ? HunterTheme.cyan : HunterTheme.blue.opacity(0.22), in: Capsule())
                            .overlay(Capsule().stroke(HunterTheme.cyan.opacity(0.55)))
                        }.buttonStyle(.plain).accessibilityLabel("Log \(amount) milliliters of water")
                    }
                }
            } else {
                Text(Water.allowed ? "Open water log" : "Enable water log")
                    .font(.caption.bold()).frame(maxWidth: .infinity, minHeight: 35)
                    .foregroundStyle(Today.navy).background(HunterTheme.cyan, in: Capsule())
            }
        }.widgetURL(url)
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
            } else if glance == .hydration {
                WaterControls(day: day, medium: medium)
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
                column(Array(glance.metrics.dropFirst()))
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
