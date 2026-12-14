import HealthKit
import SwiftUI

enum HunterTheme {
    static let cyan = Color(red: 0.31, green: 0.93, blue: 1)
    static let blue = Color(red: 0.35, green: 0.61, blue: 1)
    static let violet = Color(red: 0.63, green: 0.54, blue: 1)
    static let ice = Color(red: 0.75, green: 0.89, blue: 1)
    static let panel = LinearGradient(colors: [Color(red: 0.04, green: 0.13, blue: 0.24),
        Color(red: 0.016, green: 0.024, blue: 0.051)], startPoint: .topLeading, endPoint: .bottomTrailing)
}

enum Metric: String, CaseIterable {
    static let macros: [Metric] = [.protein, .carbs, .fat]
    case steps = "Steps", move = "Active", exercise = "Exercise", sleep = "Sleep"
    case water = "Water", protein = "Protein", carbs = "Carbs", fat = "Fat"

    var quantity: (HKQuantityTypeIdentifier, HKUnit)? {
        switch self {
        case .steps: return (.stepCount, .count())
        case .move: return (.activeEnergyBurned, .kilocalorie())
        case .exercise: return (.appleExerciseTime, .minute())
        case .sleep: return nil
        case .water: return (.dietaryWater, .literUnit(with: .milli))
        case .protein: return (.dietaryProtein, .gram())
        case .carbs: return (.dietaryCarbohydrates, .gram())
        case .fat: return (.dietaryFatTotal, .gram())
        }
    }

    var style: (icon: String, tint: Color, unit: String) {
        switch self {
        case .steps: return ("figure.walk", HunterTheme.cyan, "")
        case .move: return ("flame.fill", HunterTheme.blue, "kcal")
        case .exercise: return ("figure.run", HunterTheme.violet, "min")
        case .sleep: return ("moon.stars.fill", HunterTheme.violet, "h")
        case .water: return ("drop.fill", HunterTheme.cyan, "mL")
        case .protein: return ("p.circle.fill", HunterTheme.cyan, "g")
        case .carbs: return ("c.circle.fill", HunterTheme.blue, "g")
        case .fat: return ("f.circle.fill", HunterTheme.violet, "g")
        }
    }
}

struct QuestSummary: Decodable {
    let dailyDone, dailyAvailable, weeklyDone, weeklyAvailable: Int
    let ready, xp: Int
    let next: String?
}

struct Today {
    var date = Date()
    var values: [Metric: Double] = [:]
    var percentages: [String: Int] = [:]
    var bands: [String: String] = [:]
    var waterTarget: Int?
    var quests: QuestSummary?
    static let navy = Color(red: 0.025, green: 0.067, blue: 0.14)

    // Missing samples are not zero grams. Only estimate a split from a complete set.
    var macroShares: [Double] {
        guard Metric.macros.allSatisfy({ values[$0] != nil }) else { return [] }
        let energy = Metric.macros.map { max(0, values[$0] ?? 0) * ($0 == .fat ? 9 : 4) }
        let total = energy.reduce(0, +)
        return total > 0 ? energy.map { $0 / total } : []
    }

    func text(_ metric: Metric) -> String {
        guard let value = values[metric] else { return "—" }
        if metric == .sleep {
            let minutes = Int((value * 60).rounded())
            return "\(minutes / 60)h \(minutes % 60)m"
        }
        return value.rounded().formatted(.number.precision(.fractionLength(0))) +
            (metric.style.unit.isEmpty ? "" : " " + metric.style.unit)
    }

    static let readTypes: Set<HKObjectType> = {
        var types: Set<HKObjectType> = [HKCategoryType(.sleepAnalysis)]
        for metric in Metric.allCases {
            if let (id, _) = metric.quantity { types.insert(HKQuantityType(id)) }
        }
        return types
    }()

    static func read(_ metrics: [Metric], store: HKHealthStore) async -> Today {
        var day = Today()
        guard HKHealthStore.isHealthDataAvailable() else { return day }
        let start = Calendar.current.startOfDay(for: day.date)
        let range = HKQuery.predicateForSamples(withStart: start, end: day.date, options: .strictStartDate)
        for metric in metrics {
            if let (id, unit) = metric.quantity {
                let query = HKStatisticsQueryDescriptor(predicate: .quantitySample(type: HKQuantityType(id), predicate: range),
                                                        options: .cumulativeSum)
                let stats = try? await query.result(for: store)
                day.values[metric] = stats?.sumQuantity()?.doubleValue(for: unit)
            } else {
                // Include the evening before midnight. Merge overlapping samples from multiple devices.
                let yesterday = Calendar.current.date(byAdding: .day, value: -1, to: start)!
                let noon = Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: yesterday)!
                let window = HKQuery.predicateForSamples(withStart: noon, end: day.date)
                let query = HKSampleQueryDescriptor(predicates: [.categorySample(type: HKCategoryType(.sleepAnalysis), predicate: window)],
                                                    sortDescriptors: [SortDescriptor(\.startDate)])
                guard let samples = try? await query.result(for: store) else { continue }
                let tonight = Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: start)!
                var end = noon
                var seconds = 0.0
                for sample in samples where HKCategoryValueSleepAnalysis.allAsleepValues.contains(where: { $0.rawValue == sample.value }) {
                    let until = min(tonight, day.date, sample.endDate)
                    seconds += max(0, until.timeIntervalSince(max(end, sample.startDate)))
                    end = max(until, end)
                }
                if seconds > 0 { day.values[metric] = seconds / 3600 }
            }
        }
        return day
    }
}
