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
    private var ready = false
    private var pendingRoute: String?
    private var savingWater = false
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
        ready = false
        self.webView = webView
    }

    func dashboardReady() {
        ready = true
        if let pendingRoute { openWidget(pendingRoute) }
    }

    func openWidget(_ route: String) {
        pendingRoute = ready ? nil : route
        if ready { evaluate(event: "arise:widget", detail: ["route": route]) }
    }

    func readNutrition() {
        Task { @MainActor in
            let day = await Today.read([.calories] + Metric.macros, store: store)
            var result: [String: Any] = ["shares": day.macroShares]
            for (key, value) in day.values { result[key.rawValue] = value }
            evaluate(event: "arise:nutrition", detail: result)
        }
    }

    func water(action: String, ml: Int?, id: String?) {
        guard !savingWater else { return }
        savingWater = true
        Task { @MainActor in
            defer { savingWater = false }
            var result: [String: Any] = [:]
            do {
                if action == "enable" {
                    try await Water.store.requestAuthorization(toShare: [Water.type], read: [Water.type])
                    WidgetCenter.shared.reloadTimelines(ofKind: "ARISE.Hydration")
                } else if action == "log", let ml {
                    try await Water.log(ml)
                    result["saved"] = ml
                } else if action == "delete", let id, let uuid = UUID(uuidString: id) {
                    try await Water.remove(uuid)
                    result["deleted"] = true
                }
                result["entries"] = try await Water.history()
            } catch {
                result["error"] = error.localizedDescription
            }
            result["enabled"] = Water.allowed
            evaluate(event: "arise:water", detail: result)
        }
    }

    // MARK: - bridge

    var autoEnabled: Bool {
        get { UserDefaults.standard.object(forKey: "healthAutoSync") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "healthAutoSync") }
    }

    func didBecomeActive() {
        if ready { evaluate(event: "arise:active", detail: [:]) }
    }

    func autoSync() {
        guard autoEnabled, HKHealthStore.isHealthDataAvailable(), !isSyncing else {
            postStatus()
            return
        }
        isSyncing = true
        sync()
    }

    func postStatus(message: String? = nil, failed: Bool = false, initial: Bool = false) {
        evaluate(event: "arise:status", detail: [
            "initial": initial,
            "autoEnabled": autoEnabled,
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
            .oxygenSaturation,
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
        postStatus(message: "Reading Apple Health…")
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
        var sleepWindows: [(Date, Date, String)] = []
        var pulse: [(Date, Double)] = []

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
        average(.oxygenSaturation, unit: .percent(), metric: "oxygenFraction")
        average(.restingHeartRate, unit: .count().unitDivided(by: .minute()), metric: "rhr")
        average(.respiratoryRate, unit: .count().unitDivided(by: .minute()), metric: "respiratory")
        #if !ARISE_WIDGET
        let oxygenUnit = HKUnit.literUnit(with: .milli).unitDivided(by: .gramUnit(with: .kilo)).unitDivided(by: .minute())
        average(.vo2Max, unit: oxygenUnit, metric: "vo2max")
        #endif
        if #available(iOS 16.0, *) {
            average(.appleSleepingWristTemperature, unit: .degreeCelsius(), metric: "wristTemp")
        }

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

            // Short buckets avoid counting every workout sample as a full minute.
            // The widget needs only today's load and the preceding sleep session.
            #if ARISE_WIDGET
            let from = calendar.date(byAdding: .day, value: -1, to: calendar.startOfDay(for: now))!
            #else
            let from = start
            #endif
            group.enter()
            let buckets = HKStatisticsCollectionQuery(quantityType: heartRate,
                quantitySamplePredicate: HKQuery.predicateForSamples(withStart: from, end: now),
                options: .discreteAverage, anchorDate: from, intervalComponents: DateComponents(minute: 5))
            buckets.initialResultsHandler = { _, collection, _ in
                var samples: [(Date, Double)] = []
                collection?.enumerateStatistics(from: from, to: now) { stat, _ in
                    if let bpm = stat.averageQuantity()?.doubleValue(for: .count().unitDivided(by: .minute())) {
                        samples.append((stat.startDate, bpm))
                    }
                }
                lock.sync { pulse = samples }
                group.leave()
            }
            store.execute(buckets)
        }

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
                let intervals = self.collectSleep(samples as? [HKCategorySample] ?? [], calendar: calendar, add: accumulate)
                lock.sync { sleepWindows = intervals }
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

        group.notify(queue: .global(qos: .userInitiated)) {
            var dayMap: [String: [String: Any]] = [:]
            var gates: [[String: Any]] = []
            var count = 0
            lock.sync {
                dayMap = days
                gates = workouts
                count = records
            }

            self.addContributors(&dayMap, pulse: pulse, sleep: sleepWindows, now: now)
            let result: [String: Any] = [
                "source": "Apple Health",
                "filename": "healthkit-live",
                "records": count,
                "days": dayMap,
                "workouts": gates
            ]
            let failed = readFailed
            DispatchQueue.main.async { completion(result, failed) }
        }
    }

    // MARK: - helpers

    private func addContributors(_ days: inout [String: [String: Any]], pulse: [(Date, Double)],
                                 sleep: [(Date, Date, String)], now: Date) {
        let keys = days.keys.sorted()
        var reserve: [String: (Double, Double)] = [:]
        for (index, key) in keys.enumerated() {
            if let oxygen = days[key]?["oxygenFraction"] as? Double { days[key]?["spo2"] = oxygen * 100 }
            let recent = keys[max(0, index - 27)...index]
            let resting = recent.compactMap { days[$0]?["rhr"] as? Double }
            let low = resting.isEmpty ? 65 : resting.reduce(0, +) / Double(resting.count)
            let peak = recent.compactMap { days[$0]?["hrMax"] as? Double }.filter { $0 <= 230 }.max() ?? 0
            reserve[key] = (low, max(peak >= 145 ? peak : 185, low + 60) - low)
        }
        var awake: [String: [Double]] = [:], asleep: [String: [Double]] = [:]
        var load: [String: Double] = [:]
        var i = 0
        for (start, bpm) in pulse {
            let mid = min(now, start.addingTimeInterval(150))
            while i < sleep.count && sleep[i].1 <= mid { i += 1 }
            if i < sleep.count && sleep[i].0 <= mid {
                asleep[sleep[i].2, default: []].append(bpm)
                continue
            }
            let key = dayFormatter.string(from: start)
            guard let (rest, span) = reserve[key] else { continue }
            awake[key, default: []].append(bpm)
            let intensity = (bpm - rest) / span
            let zone = [0.30, 0.45, 0.60, 0.75, 0.88].filter { intensity >= $0 }.count
            let minutes = max(0, min(5, now.timeIntervalSince(start) / 60))
            load[key, default: 0] += [0, 0.08, 0.3, 0.7, 1.3, 2.1][zone] * minutes
        }
        for key in keys {
            days[key]?["zoneLoad"] = load[key]
            if let night = asleep[key], let waking = awake[key], night.count >= 3, waking.count >= 3 {
                let ratio = (night.reduce(0, +) / Double(night.count)) / (waking.reduce(0, +) / Double(waking.count))
                if ratio.isFinite { days[key]?["hrDip"] = 100 * (1 - ratio) }
            }
        }
    }

    // Prefer staged sleep over overlapping generic records from another source.
    // Count each interval once and group overnight stages by the wake-up date.
    private func collectSleep(_ samples: [HKCategorySample], calendar: Calendar,
                              add: (String, String, Double) -> Void) -> [(Date, Date, String)] {
        var windows: [(Date, Date, String)] = []
        var lastAwakeEnd: Date?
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
                if metric == "awakeHours" {
                    if lastAwakeEnd != previous { add(key, "interruptions", 1) }
                    lastAwakeEnd = date
                } else {
                    windows.append((previous, date, key))
                    if metric != "sleepHours" { add(key, "interruptions", 0) }
                }
                if metric != "awakeHours" && metric != "sleepHours" { add(key, "sleepHours", hours) }
            }
            active[index] += delta
            previous = date
        }
        return windows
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
