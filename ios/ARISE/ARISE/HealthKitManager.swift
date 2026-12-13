import Foundation
import HealthKit
#if !ARISE_WIDGET
import WebKit
import WidgetKit
#endif

/* Reads the last 40 days from HealthKit, shapes them into the same snapshot the
   web dashboard already understands, and pushes it through the WKWebView bridge. */
final class HealthKitManager {
    static let shared = HealthKitManager()

    private let store = HKHealthStore()
#if !ARISE_WIDGET
    private weak var webView: WKWebView?
    private var isSyncing = false
#endif

    private let dayFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    private let isoFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()

#if !ARISE_WIDGET
    func attach(webView: WKWebView) {
        self.webView = webView
    }

    // MARK: - bridge

    func postStatus(message: String? = nil, failed: Bool = false) {
        evaluate(event: "arise:status", detail: [
            "available": HKHealthStore.isHealthDataAvailable(),
            "failed": failed,
            "syncing": isSyncing,
            "message": message ?? ""
        ])
    }

    private func evaluate(event: String, detail: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: detail, options: []),
              let json = String(data: data, encoding: .utf8) else { return }
        let script = "window.dispatchEvent(new CustomEvent('\(event)',{detail:\(json)}));"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(script) { _, error in
                if let error = error {
                    NSLog("ARISE bridge error: \(error.localizedDescription)")
                }
            }
        }
    }

    // MARK: - authorization

    private var readTypes: Set<HKObjectType> {
        var types = Set<HKObjectType>()
        let quantities: [HKQuantityTypeIdentifier] = [
            .stepCount,
            .dietaryWater, .dietaryEnergyConsumed, .dietaryProtein, .dietaryCarbohydrates, .dietaryFatTotal,
            .basalEnergyBurned,
            .activeEnergyBurned,
            .appleExerciseTime,
            .heartRateVariabilitySDNN,
            .restingHeartRate,
            .respiratoryRate,
            .vo2Max,
            .heartRate
        ]
        for identifier in quantities {
            if let type = HKQuantityType.quantityType(forIdentifier: identifier) {
                types.insert(type)
            }
        }
        if #available(iOS 16.0, *) {
            if let type = HKQuantityType.quantityType(forIdentifier: .appleSleepingWristTemperature) {
                types.insert(type)
            }
        }
        if let sleep = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) {
            types.insert(sleep)
        }
        types.insert(HKObjectType.workoutType())
        return types
    }

    func requestAuthorizationAndSync() {
        guard !isSyncing else { return }
        guard HKHealthStore.isHealthDataAvailable() else {
            postStatus(message: "HealthKit is not available on this device.", failed: true)
            return
        }
        isSyncing = true
        postStatus(message: "Checking Apple Health access…")
        // HealthKit deliberately does not disclose individual read permissions.
        store.requestAuthorization(toShare: [], read: readTypes) { [weak self] success, error in
            DispatchQueue.main.async {
                guard let self = self else { return }
                guard success, error == nil else {
                    self.isSyncing = false
                    self.postStatus(message: error?.localizedDescription ?? "Could not request Apple Health access.", failed: true)
                    return
                }
                WidgetCenter.shared.reloadAllTimelines()
                self.sync()
            }
        }
    }

    // MARK: - snapshot

    private func sync() {
        postStatus(message: "Reading Apple Health and Apple Watch data…")
        snapshot { [weak self] data, failed in
            guard let self else { return }
            self.isSyncing = false
            guard !failed else {
                self.postStatus(message: "Apple Health could not finish reading. Unlock your iPhone and try again. Your previous archive was kept.", failed: true)
                return
            }
            self.postStatus()
            self.evaluate(event: "arise:snapshot", detail: data)
        }
    }
#endif

    func snapshot(completion: @escaping ([String: Any], Bool) -> Void) {

        let calendar = Calendar.current
        let now = Date()
        let start = calendar.date(byAdding: .day, value: -39, to: calendar.startOfDay(for: now))!
        let predicate = HKQuery.predicateForSamples(
            withStart: start,
            end: now,
            options: .strictStartDate
        )
        let dayInterval = DateComponents(day: 1)

        let lock = DispatchQueue(label: "com.arise.snapshot")
        let group = DispatchGroup()
        var days: [String: [String: Any]] = [:]
        var workouts: [[String: Any]] = []
        var records = 0
        var readFailed = false

        func check(_ error: Error?) {
            guard let error = error else { return }
            if let healthError = error as? HKError, healthError.code == .errorNoData { return }
            lock.sync { readFailed = true }
        }

        func put(_ key: String, _ metric: String, _ value: Double) {
            lock.sync {
                var day = days[key] ?? [:]
                day[metric] = value
                days[key] = day
                records += 1
            }
        }

        func accumulate(_ key: String, _ metric: String, _ hours: Double) {
            lock.sync {
                var day = days[key] ?? [:]
                day[metric] = (day[metric] as? Double ?? 0) + hours
                days[key] = day
                records += 1
            }
        }

        func cumulative(_ id: HKQuantityTypeIdentifier, unit: HKUnit, metric: String) {
            guard let type = HKQuantityType.quantityType(forIdentifier: id) else { return }
            group.enter()
            let query = HKStatisticsCollectionQuery(
                quantityType: type,
                quantitySamplePredicate: predicate,
                options: [.cumulativeSum],
                anchorDate: start,
                intervalComponents: dayInterval
            )
            query.initialResultsHandler = { [weak self] _, collection, error in
                check(error)
                guard let self = self else { group.leave(); return }
                collection?.enumerateStatistics(from: start, to: now) { stats, _ in
                    if let value = stats.sumQuantity()?.doubleValue(for: unit) {
                        put(self.dayFormatter.string(from: stats.startDate), metric, value)
                    }
                }
                group.leave()
            }
            store.execute(query)
        }

        func average(_ id: HKQuantityTypeIdentifier, unit: HKUnit, metric: String) {
            guard let type = HKQuantityType.quantityType(forIdentifier: id) else { return }
            group.enter()
            let query = HKStatisticsCollectionQuery(
                quantityType: type,
                quantitySamplePredicate: predicate,
                options: [.discreteAverage],
                anchorDate: start,
                intervalComponents: dayInterval
            )
            query.initialResultsHandler = { [weak self] _, collection, error in
                check(error)
                guard let self = self else { group.leave(); return }
                collection?.enumerateStatistics(from: start, to: now) { stats, _ in
                    if let value = stats.averageQuantity()?.doubleValue(for: unit) {
                        put(self.dayFormatter.string(from: stats.startDate), metric, value)
                    }
                }
                group.leave()
            }
            store.execute(query)
        }

        cumulative(.stepCount, unit: .count(), metric: "steps")
#if !ARISE_WIDGET
        cumulative(.basalEnergyBurned, unit: .kilocalorie(), metric: "basalEnergy")
#endif
        cumulative(.activeEnergyBurned, unit: .kilocalorie(), metric: "activeEnergy")
        cumulative(.appleExerciseTime, unit: .minute(), metric: "exerciseMinutes")

        average(.heartRateVariabilitySDNN, unit: .secondUnit(with: .milli), metric: "hrv")
        average(.restingHeartRate, unit: .count().unitDivided(by: .minute()), metric: "rhr")
        average(.respiratoryRate, unit: .count().unitDivided(by: .minute()), metric: "respiratory")
        #if !ARISE_WIDGET
        let oxygenUnit = HKUnit.literUnit(with: .milli).unitDivided(by: .gramUnit(with: .kilo)).unitDivided(by: .minute())
        average(.vo2Max, unit: oxygenUnit, metric: "vo2max")
        #endif
        if #available(iOS 16.0, *) {
            average(.appleSleepingWristTemperature, unit: .degreeCelsius(), metric: "wristTemp")
        }

        #if !ARISE_WIDGET
        if let heartRate = HKQuantityType.quantityType(forIdentifier: .heartRate) {
            group.enter()
            let query = HKStatisticsCollectionQuery(
                quantityType: heartRate,
                quantitySamplePredicate: predicate,
                options: [.discreteAverage, .discreteMin, .discreteMax],
                anchorDate: start,
                intervalComponents: dayInterval
            )
            query.initialResultsHandler = { [weak self] _, collection, error in
                check(error)
                guard let self = self else { group.leave(); return }
                collection?.enumerateStatistics(from: start, to: now) { stats, _ in
                    let key = self.dayFormatter.string(from: stats.startDate)
                    let unit = HKUnit.count().unitDivided(by: .minute())
                    if let value = stats.averageQuantity()?.doubleValue(for: unit) { put(key, "hrAvg", value) }
                    if let value = stats.minimumQuantity()?.doubleValue(for: unit) { put(key, "hrMin", value) }
                    if let value = stats.maximumQuantity()?.doubleValue(for: unit) { put(key, "hrMax", value) }
                }
                group.leave()
            }
            store.execute(query)
        }

        #endif
        if let sleepType = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) {
            group.enter()
            let query = HKSampleQuery(
                sampleType: sleepType,
                predicate: predicate,
                limit: HKObjectQueryNoLimit,
                sortDescriptors: [
                    NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)
                ]
            ) { [weak self] _, samples, error in
                check(error)
                guard let self = self else { group.leave(); return }
                self.collectSleep(samples as? [HKCategorySample] ?? [], calendar: calendar, add: accumulate)
                group.leave()
            }
            store.execute(query)
        }

        group.enter()
        let workoutQuery = HKSampleQuery(
            sampleType: HKObjectType.workoutType(),
            predicate: predicate,
            limit: HKObjectQueryNoLimit,
            sortDescriptors: [
                NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: false)
            ]
        ) { [weak self] _, samples, error in
            check(error)
            guard let self = self else { group.leave(); return }
            for case let workout as HKWorkout in samples ?? [] {
                let entry: [String: Any] = [
                    "rawName": Self.workoutName(workout.workoutActivityType),
                    "start": self.isoFormatter.string(from: workout.startDate),
                    "end": self.isoFormatter.string(from: workout.endDate),
                    "duration": workout.duration / 60.0,
                    "energy": workout.totalEnergyBurned?.doubleValue(for: .kilocalorie()) ?? 0,
                    "source": workout.sourceRevision.source.name
                ]
                lock.sync {
                    workouts.append(entry)
                    records += 1
                }
            }
            group.leave()
        }
        store.execute(workoutQuery)

        group.notify(queue: .main) {
            var dayMap: [String: [String: Any]] = [:]
            var gates: [[String: Any]] = []
            var count = 0
            lock.sync {
                dayMap = days
                gates = workouts
                count = records
            }

            completion([
                "source": "Apple Health",
                "filename": "healthkit-live",
                "records": count,
                "days": dayMap,
                "workouts": gates
            ], readFailed)
        }
    }

    // MARK: - helpers

    // Prefer staged sleep over overlapping generic records from another source.
    // Count each interval once and group overnight stages by the wake-up date.
    private func collectSleep(_ samples: [HKCategorySample], calendar: Calendar,
                              add: (String, String, Double) -> Void) {
        let stages: [(HKCategoryValueSleepAnalysis, String)] = [
            (.awake, "awakeHours"), (.asleepDeep, "deepHours"), (.asleepREM, "remHours"),
            (.asleepCore, "coreHours"), (.asleepUnspecified, "sleepHours")
        ]
        var events: [(Date, Int, Int)] = []
        for sample in samples where sample.endDate > sample.startDate {
            guard let index = stages.firstIndex(where: { $0.0.rawValue == sample.value }) else { continue }
            events.append((sample.startDate, index, 1))
            events.append((sample.endDate, index, -1))
        }
        events.sort { $0.0 < $1.0 }
        var active = Array(repeating: 0, count: stages.count)
        var previous = events.first?.0 ?? Date()
        for (date, index, delta) in events {
            if date > previous, let stage = active.firstIndex(where: { $0 > 0 }) {
                let day = calendar.component(.hour, from: date) >= 18
                    ? calendar.date(byAdding: .day, value: 1, to: date) ?? date : date
                let key = dayFormatter.string(from: min(day, Date()))
                let hours = date.timeIntervalSince(previous) / 3600
                add(key, stages[stage].1, hours)
                let metric = stages[stage].1
                if metric != "awakeHours" && metric != "sleepHours" { add(key, "sleepHours", hours) }
            }
            active[index] += delta
            previous = date
        }
    }

    private static func workoutName(_ type: HKWorkoutActivityType) -> String {
        switch type {
        case .running: return "Running"
        case .walking: return "Walking"
        case .hiking: return "Hiking"
        case .cycling: return "Cycling"
        case .swimming: return "Swimming"
        case .traditionalStrengthTraining, .functionalStrengthTraining, .coreTraining: return "Strength Training"
        case .highIntensityIntervalTraining, .crossTraining: return "HIIT"
        case .yoga, .pilates, .flexibility: return "Yoga"
        case .rowing: return "Rowing"
        case .elliptical, .stairClimbing, .climbing: return "Climbing"
        case .boxing, .kickboxing, .martialArts: return "Boxing"
        case .tennis, .squash, .badminton: return "Tennis"
        case .basketball, .soccer, .americanFootball, .volleyball: return "Sport"
        case .dance, .cardioDance: return "Dance"
        default: return "Workout"
        }
    }
}
