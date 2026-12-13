import HealthKit
import SwiftUI

@main
struct AriseWatch: App {
    var body: some Scene {
        WindowGroup { WatchOverview() }
    }
}

struct WatchOverview: View {
    @Environment(\.scenePhase) private var phase
    @State private var day = Today()
    @State private var loading = false
    @State private var error = ""
    private let store = HKHealthStore()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("ARISE").tracking(2).bold().foregroundStyle(.cyan)
                    Spacer()
                    Text(day.date, format: .dateTime.month().day()).font(.caption2)
                }
                if loading { ProgressView() }
                if !error.isEmpty { Text(error).font(.caption2) }
                if day.values.isEmpty && !loading {
                    Text("Allow Apple Health access and check for records.").font(.caption)
                }
                card("TODAY", [.steps, .move, .exercise, .sleep])
                card("HYDRATION", [.water])
                card("NUTRITION", [.calories])
                VStack(alignment: .leading, spacing: 6) {
                    Text("MACROS").font(.caption2.bold()).foregroundStyle(.cyan)
                    MacroSplit(day: day)
                    ForEach([Metric.protein, .carbs, .fat], id: \.self) { MetricLine(metric: $0, day: day) }
                }.padding(8).background(Today.navy, in: RoundedRectangle(cornerRadius: 14))
                Button("Refresh") { Task { await refresh() } }.disabled(loading)
                Text("— No readable record").font(.caption2).foregroundStyle(.secondary)
            }
        }
        .task(id: phase) {
            guard phase == .active else { return }
            await refresh()
            while !Task.isCancelled {
                do { try await Task.sleep(nanoseconds: 300_000_000_000) } catch { return }
                await refresh()
            }
        }
    }

    private func card(_ label: String, _ metrics: [Metric]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.caption2.bold()).foregroundStyle(.cyan)
            ForEach(metrics, id: \.self) { MetricLine(metric: $0, day: day) }
        }.padding(8).background(Today.navy, in: RoundedRectangle(cornerRadius: 14))
    }

    @MainActor private func refresh() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        do {
            try await store.requestAuthorization(toShare: [], read: Today.readTypes)
            day = await Today.read(Metric.allCases, store: store)
            error = ""
        } catch {
            self.error = "Check Apple Health access and refresh."
        }
    }
}
