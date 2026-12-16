import WidgetKit
import SwiftUI
import HealthKit
import JavaScriptCore
import AppIntents

extension Today: TimelineEntry {}

enum Glance: String {
    case overview = "Daily Overview", hydration = "Hydration", activity = "Activity", quests = "Quests"
    var metrics: [Metric] {
        switch self {
        case .overview, .quests: return []
        case .hydration: return [.water]
        case .activity: return [.move, .steps, .exercise]
        }
    }
    var destination: String {
        switch self {
        case .overview: return "status"
        case .activity: return "strain"
        case .hydration: return "hydration"
        case .quests: return "quests"
        }
    }
    var detail: String {
        switch self {
        case .overview: return "Today’s personalized strain, recovery and sleep estimates."
        case .hydration: return "Log water directly to Apple Health and track your daily target."
        case .activity: return "Active energy, steps and exercise minutes."
        case .quests: return "Track daily and weekly scenarios. Tap to claim available XP in ALTAR."
        }
    }
}

struct DailyProvider: TimelineProvider {
    let glance: Glance
    private func read() async -> Today {
        // HealthKit alone cannot tell us whether a reward has already been collected.
        if glance == .quests { return ScoreSnapshot.latest() ?? Today() }
        guard glance == .overview else {
            var day = await Today.read(glance.metrics, store: HKHealthStore())
            if glance == .hydration { day.waterTarget = Water.sharedTarget() }
            return day
        }
        let shared = ScoreSnapshot.latest()
        guard HKHealthStore.isHealthDataAvailable() else { return shared ?? Today() }
        // The phone also knows about manually rated workouts, custom goals and reference labels.
        if let shared, let date = shared.recordedOn, Calendar.current.isDateInToday(date),
           let saved = shared.sharedAt, saved.timeIntervalSinceNow > -900,
           !shared.percentages.isEmpty { return shared }
        let snapshot: [String: Any] = await withCheckedContinuation { continuation in
            HealthKitManager.shared.snapshot { data, _ in continuation.resume(returning: data) }
        }
        // Use the same local scoring engine as the phone. Only show today's results.
        guard let context = JSContext() else { return shared ?? Today() }
        context.evaluateScript("var window = {};")
        for name in ["scoring", "health-model", "data"] {
            guard let url = Bundle.main.url(forResource: name, withExtension: "js"),
                  let source = try? String(contentsOf: url, encoding: .utf8) else { return shared ?? Today() }
            context.evaluateScript(source)
        }
        let calculate = context.evaluateScript("""
            (function(snapshot) {
              const d = window.SystemData, key = d.todayKey();
              // A first launch or a denied read may have no supported samples.
              let state;
              try { state = d.buildLiveResult(snapshot); }
              catch { return {}; }
              if (!state.days[key]) return {};
              const result = {};
              for (const name of ["Strain", "Recovery", "Sleep"]) {
                const id = name.toLowerCase(), value = d[id + "ForDay"](state, key);
                result[name] = { value: value == null ? null : Math.round(value), band: d.scoreBand(id, value) };
              }
              return result;
            })
            """)
        let result = calculate?.call(withArguments: [snapshot])
        var day = Today()
        for score in Score.allCases {
            if let record = result?.forProperty(score.rawValue),
               let value = record.forProperty("value"), value.isNumber {
                day.percentages[score.rawValue] = Int(value.toInt32())
                day.bands[score.rawValue] = record.forProperty("band")?.toString()
            }
        }
        if let shared, let date = shared.recordedOn, Calendar.current.isDateInToday(date) {
            // HealthKit alone may lack a calibrated recovery or a manually scored workout.
            day.percentages.merge(shared.percentages) { live, _ in live }
            day.bands.merge(shared.bands) { live, _ in live }
        } else if day.percentages.isEmpty, let shared { return shared }
        return day
    }

    func placeholder(in context: Context) -> Today {
        var day = Today(values: [.steps: 6482, .sleep: 7.5, .exercise: 32, .move: 430, .water: 1450],
                        waterTarget: 2500,
                        quests: QuestSummary(dailyDone: 3, dailyAvailable: 5, weeklyDone: 1, weeklyAvailable: 4,
                                             ready: 2, xp: 120, next: "Walk 10,000 steps"))
        // The gallery preview never has a live snapshot, so supply sample scores.
        if glance == .overview {
            day.percentages = ["Strain": 72, "Recovery": 84, "Sleep": 91]
            day.bands = ["Strain": "High", "Recovery": "Prime", "Sleep": "Excellent"]
        }
        return day
    }
    func getSnapshot(in context: Context, completion: @escaping (Today) -> Void) {
        if context.isPreview { completion(placeholder(in: context)); return }
        Task { completion(await read()) }
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Today>) -> Void) {
        Task {
            let day = await read()
            let now = Date()
            let midnight = Calendar.current.dateInterval(of: .day, for: now)!.end
            let refresh = min(midnight, now.addingTimeInterval(900))
            assert(refresh > now)
            var entries = [day]
            if glance == .overview || glance == .quests {
                // Keep the last reading dated while WidgetKit defers the next refresh.
                var previous = day
                previous.recordedOn = day.recordedOn ?? day.date
                previous.date = midnight
                entries.append(previous)
            } else if refresh == midnight {
                entries.append(Today(date: midnight))
            }
            completion(Timeline(entries: entries, policy: .after(refresh)))
        }
    }
}

enum Score: String, CaseIterable {
    case strain = "Strain", recovery = "Recovery", sleep = "Sleep"
    var icon: String {
        switch self {
        case .strain: return "bolt"
        case .recovery: return "waveform.path.ecg"
        case .sleep: return "moon"
        }
    }
    var tint: Color {
        switch self {
        case .strain: return HunterTheme.blue
        case .recovery: return HunterTheme.cyan
        case .sleep: return HunterTheme.violet
        }
    }
}

private extension View {
    @ViewBuilder func changingNumber() -> some View {
        if #available(iOS 17, *) { self.contentTransition(.numericText()) }
        else { self }
    }
}

struct GateBackground: View {
    let medium: Bool
    var body: some View {
        HunterTheme.panel.overlay(alignment: .topTrailing) {
            Image("night-gate").resizable().aspectRatio(contentMode: .fit)
                .frame(width: medium ? 212 : 135)
                .opacity(medium ? 0.9 : 0.65)
                .mask(LinearGradient(colors: [.clear, .white], startPoint: .leading, endPoint: .trailing))
        }.overlay(LinearGradient(colors: [.clear, Today.navy.opacity(0.8), .black.opacity(0.2)],
                                 startPoint: .top, endPoint: .bottom))
    }
}

struct ScoreDisplay: View {
    let score: Score
    let value: Int?
    let band: String?
    let compact: Bool

    var body: some View {
        let label = Text(score.rawValue.uppercased()).font(.system(size: 10, weight: .bold, design: .monospaced))
            .tracking(0.5).foregroundStyle(HunterTheme.ice).lineLimit(1).minimumScaleFactor(0.7)
        let percent = Text(value.map { "\($0)%" } ?? "—")
            .font(.system(size: compact ? 15 : 17, weight: .bold, design: .rounded))
            .monospacedDigit().lineLimit(1).minimumScaleFactor(0.55).changingNumber()
        let ring = ZStack {
            Circle().fill(Today.navy.opacity(0.8))
            Circle().stroke(score.tint.opacity(0.17), lineWidth: compact ? 3 : 5)
            Circle().trim(from: 0, to: min(1, CGFloat(value ?? 0) / 100))
                .stroke(score.tint, style: StrokeStyle(lineWidth: compact ? 3 : 5, lineCap: .round))
                .rotationEffect(.degrees(-90)).shadow(color: score.tint.opacity(0.6), radius: 3)
            VStack(spacing: 1) {
                Image(systemName: score.icon).foregroundStyle(score.tint).font(.system(size: compact ? 10 : 12, weight: .semibold))
                if !compact { percent.padding(.horizontal, 6) }
            }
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
                VStack(spacing: 3) {
                    label
                    ring
                    Text((band ?? "No data").uppercased())
                        .font(.system(size: 9, weight: .semibold, design: .monospaced))
                        .lineLimit(1).minimumScaleFactor(0.7).foregroundStyle(score.tint)
                }.frame(maxWidth: .infinity)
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
            let fill = min(1, max(0, ml / Double(target)))
            let y = h * (1 - fill)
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
                }.fill(LinearGradient(colors: [HunterTheme.cyan.opacity(0.7), .blue.opacity(0.6)], startPoint: .top, endPoint: .bottom))
                .opacity(fill > 0 ? 1 : 0)
                Image(systemName: "drop.fill").font(.system(size: w * 0.35)).foregroundStyle(.white)
                    .shadow(color: .blue, radius: 3)
            }.clipShape(Circle()).overlay(Circle().stroke(HunterTheme.blue.opacity(0.22), lineWidth: 3))
                .overlay(Circle().trim(from: 0, to: fill)
                    .stroke(HunterTheme.cyan, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                    .rotationEffect(.degrees(-90)).shadow(color: HunterTheme.cyan, radius: 2))
        }.privacySensitive()
    }
}

struct WaterControls: View {
    let day: Today
    let medium: Bool
    var body: some View {
        VStack(spacing: 7) {
            HStack(spacing: 9) {
                if let target = day.waterTarget {
                    WaterReservoir(ml: day.values[.water] ?? 0, target: target)
                        .frame(width: medium ? 50 : 36, height: medium ? 50 : 36)
                } else {
                    Image(systemName: "drop.fill").foregroundStyle(HunterTheme.cyan)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(day.text(.water)).font(.system(size: medium ? 26 : 21, weight: .bold, design: .rounded))
                        .lineLimit(1).minimumScaleFactor(0.55).changingNumber().privacySensitive()
                    Text(day.waterTarget.map { "GOAL · \($0) mL" } ?? "TODAY").font(.system(size: 9, weight: .semibold, design: .monospaced))
                        .foregroundStyle(HunterTheme.ice).lineLimit(1).minimumScaleFactor(0.7).privacySensitive()
                }
                Spacer(minLength: 0)
            }
            if #available(iOS 17, *), Water.allowed {
                HStack(spacing: 6) {
                    ForEach(medium ? [150, 250, 500] : [250], id: \.self) { amount in
                        Button(intent: LogWaterIntent(amount)) {
                            HStack(spacing: 4) {
                                Image(systemName: "plus")
                                Text(medium ? "\(amount) mL" : "Log 250 mL")
                            }
                            .font(.system(size: 13, weight: .bold, design: .rounded)).lineLimit(1).minimumScaleFactor(0.75)
                            .frame(maxWidth: .infinity, minHeight: 38)
                            .foregroundStyle(.white)
                            .background(amount == 250 ? Color.blue.opacity(0.58) : HunterTheme.blue.opacity(0.18),
                                        in: RoundedRectangle(cornerRadius: 11))
                            .overlay(RoundedRectangle(cornerRadius: 11).stroke(HunterTheme.cyan.opacity(amount == 250 ? 1 : 0.35)))
                        }.buttonStyle(.plain).accessibilityLabel("Log \(amount) milliliters of water")
                    }
                }
            } else {
                Text(Water.allowed ? "Open water log" : "Enable water log")
                    .font(.caption.bold()).frame(maxWidth: .infinity, minHeight: 35)
                    .foregroundStyle(Today.navy).background(HunterTheme.cyan, in: Capsule())
            }
        }
    }
}

struct MetricReadings: View {
    let day: Today
    let glance: Glance
    let medium: Bool

    @ViewBuilder private func number(_ metric: Metric, size: CGFloat) -> some View {
        Text(day.text(metric)).monospacedDigit()
            .font(.system(size: size, weight: .bold, design: .rounded))
            .lineLimit(1).minimumScaleFactor(0.58).changingNumber()
    }

    private func row(_ metric: Metric) -> some View {
        HStack(spacing: 5) {
            Image(systemName: metric.style.icon).foregroundStyle(metric.style.tint).frame(width: 14)
            Text(metric.rawValue).foregroundStyle(HunterTheme.ice).lineLimit(1).minimumScaleFactor(0.75)
            Spacer(minLength: 1)
            number(metric, size: 13)
        }.font(.system(size: 12, weight: .medium, design: .rounded))
    }

    private func tile(_ metric: Metric) -> some View {
        VStack(spacing: 4) {
            Image(systemName: metric.style.icon).font(.system(size: 15))
                .foregroundStyle(metric.style.tint).shadow(color: metric.style.tint.opacity(0.6), radius: 4)
            number(metric, size: glance == .activity ? 20 : 17)
            Text(metric.rawValue.uppercased()).font(.system(size: 10, weight: .bold, design: .monospaced))
                .foregroundStyle(HunterTheme.ice).lineLimit(1).minimumScaleFactor(0.75)
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(metric.style.tint.opacity(0.09), in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(metric.style.tint.opacity(0.25)))
    }

    var body: some View {
        let metrics = glance.metrics
        VStack(alignment: .leading, spacing: 5) {
            if glance == .activity && !medium {
                HStack(spacing: 6) {
                    Image(systemName: Metric.move.style.icon).foregroundStyle(HunterTheme.cyan)
                    number(.move, size: 19)
                }
            }
            if medium {
                HStack(spacing: 7) {
                    ForEach(metrics, id: \.self) { metric in tile(metric) }
                }
            } else {
                ForEach(metrics.filter { $0 != .move }, id: \.self) { metric in row(metric) }
            }
        }.privacySensitive()
    }
}

struct QuestProgress: View {
    let summary: QuestSummary
    let medium: Bool

    private func track(_ title: String, done: Int, total: Int, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 4) {
                Text(title).foregroundStyle(HunterTheme.ice)
                Spacer(minLength: 2)
                Text(total > 0 ? "\(done) / \(total)" : "—")
                    .monospacedDigit().changingNumber()
            }.font(.system(size: medium ? 14 : 12, weight: .semibold, design: .rounded))
            HStack(spacing: 3) {
                ForEach(0..<max(1, total), id: \.self) { index in
                    Capsule().fill(index < done ? tint : HunterTheme.ice.opacity(0.2))
                        .frame(maxWidth: .infinity, maxHeight: 6)
                }
            }.frame(height: 6)
        }.accessibilityElement(children: .ignore)
            .accessibilityLabel("\(title) scenarios")
            .accessibilityValue(total > 0 ? "\(done) of \(total) complete" : "Awaiting sync")
    }

    private var tracks: some View {
        VStack(spacing: medium ? 12 : 8) {
            track("Daily", done: summary.dailyDone, total: summary.dailyAvailable, tint: HunterTheme.cyan)
            track("Weekly", done: summary.weeklyDone, total: summary.weeklyAvailable, tint: HunterTheme.violet)
        }
    }

    private var status: String {
        if summary.ready > 0 { return "+\(summary.xp) XP ready" }
        if summary.dailyAvailable == 0 { return "Sync today" }
        if summary.dailyDone == summary.dailyAvailable { return "Daily clear" }
        return "View scenarios"
    }

    private var reward: some View {
        HStack(spacing: 4) {
            Image(systemName: summary.ready > 0 ? "sparkles" : "checklist")
            Text(status).monospacedDigit().changingNumber()
        }.font(.system(size: medium ? 15 : 12, weight: .bold, design: .rounded))
            .lineLimit(1).minimumScaleFactor(0.7)
            .foregroundStyle(summary.ready > 0 ? Today.navy : HunterTheme.cyan)
            .frame(maxWidth: .infinity, minHeight: medium ? 30 : 23)
            .background(summary.ready > 0 ? HunterTheme.cyan : HunterTheme.cyan.opacity(0.14), in: Capsule())
    }

    var body: some View {
        Group {
            if medium {
                HStack(spacing: 16) {
                    tracks
                    VStack(spacing: 7) {
                        reward
                        if let next = summary.next {
                            Text("Next · \(next)")
                        } else {
                            Text(summary.dailyAvailable == 0 ? "Open ALTAR to sync" : "Daily scenarios complete")
                        }
                    }.font(.system(size: 12, weight: .semibold, design: .rounded))
                        .multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.75)
                        .frame(maxWidth: .infinity).padding(9)
                        .background(Today.navy.opacity(0.78), in: RoundedRectangle(cornerRadius: 14))
                }
            } else {
                VStack(spacing: 9) { tracks; reward }
            }
        }.privacySensitive()
    }
}

struct GlanceView: View {
    private var header: String {
        if let date = day.recordedOn, !Calendar.current.isDate(date, inSameDayAs: day.date) {
            return date.formatted(.dateTime.month(.abbreviated).day())
        }
        return glance == .overview ? "TODAY" : glance == .quests ? "SCENARIOS" : glance.rawValue.uppercased()
    }

    @Environment(\.widgetFamily) var family
    let glance: Glance
    let day: Today

    var content: some View {
        let medium = family == .systemMedium
        return VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 5) {
                Image(systemName: "diamond.inset.filled").foregroundStyle(HunterTheme.cyan)
                Text("ALTAR").tracking(1).foregroundStyle(.white)
                Text(header)
                    .foregroundStyle(HunterTheme.cyan)
                Spacer(minLength: 0)
            }.font(.system(size: medium ? 12 : 10, weight: .bold, design: .monospaced))
                .lineLimit(1).minimumScaleFactor(0.68).shadow(color: .black, radius: 3)
            Spacer(minLength: 0)
            if glance == .quests {
                if let summary = day.quests {
                    QuestProgress(summary: summary, medium: medium)
                } else {
                    Image(systemName: "checklist").foregroundStyle(HunterTheme.cyan)
                    Text("Awaiting sync").font(.caption.bold())
                    Text("Open ALTAR to refresh scenarios.").font(.caption2).foregroundStyle(HunterTheme.ice)
                }
            } else if glance == .hydration {
                WaterControls(day: day, medium: medium)
            } else if glance == .overview {
                if day.percentages.isEmpty {
                    Image(systemName: "heart.text.square").foregroundStyle(HunterTheme.cyan)
                    Text("Scores unavailable").font(.caption.bold())
                    Text("Open ALTAR and sync Apple Health.").font(.caption2).foregroundStyle(HunterTheme.ice)
                } else {
                    if medium {
                        HStack(spacing: 10) {
                            ForEach(Score.allCases, id: \.self) { score in
                                Link(destination: URL(string: "arise-hunter://" + score.rawValue.lowercased())!) {
                                    scoreView(score, compact: false)
                                }
                            }
                        }
                    } else {
                        VStack(spacing: 5) {
                            ForEach(Score.allCases, id: \.self) { score in scoreView(score, compact: true) }
                        }
                    }
                }
            } else if day.values.isEmpty {
                Image(systemName: "heart.text.square").foregroundStyle(HunterTheme.cyan)
                Text("No readings yet").font(.caption.bold())
                Text("Check Apple Health access in ALTAR.").font(.caption2).foregroundStyle(HunterTheme.ice)
            } else {
                MetricReadings(day: day, glance: glance, medium: medium)
            }
            Spacer(minLength: 0)
        }.foregroundStyle(.white).environment(\.colorScheme, .dark)
            .widgetURL(URL(string: "arise-hunter://" + glance.destination))
    }

    private func scoreView(_ score: Score, compact: Bool) -> some View {
        ScoreDisplay(score: score, value: day.percentages[score.rawValue], band: day.bands[score.rawValue], compact: compact)
    }

    @ViewBuilder var body: some View {
        let background = GateBackground(medium: family == .systemMedium)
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
        .configurationDisplayName("ALTAR · " + (glance == .quests ? "Scenarios" : glance.rawValue))
        .description(glance.detail)
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct OverviewWidget: AriseWidget { let glance = Glance.overview }
struct HydrationWidget: AriseWidget { let glance = Glance.hydration }
struct ActivityWidget: AriseWidget { let glance = Glance.activity }
struct QuestsWidget: AriseWidget { let glance = Glance.quests }

@main
struct AriseWidgets: WidgetBundle {
    var body: some Widget {
        OverviewWidget()
        HydrationWidget()
        ActivityWidget()
        QuestsWidget()
    }
}
