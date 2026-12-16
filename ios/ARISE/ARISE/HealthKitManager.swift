import Foundation
import HealthKit
#if !ARISE_WIDGET
import UIKit
import WebKit
import WidgetKit
#endif

/* Full imports include a 180-day display window plus calibration and temperature lookback. */
final class HealthKitManager {
    static let shared = HealthKitManager()

    private let store = HKHealthStore()
#if !ARISE_WIDGET
    private weak var webView: WKWebView?
    private var ready = false
    private var pendingRoute: String?
    private var pendingCoach: [String: String]?
    private var readingProfile = false
    private var waitingForAdmin: (id: String, reply: CheckedContinuation<String, Never>)?
    private var savingWater = false
    private var isSyncing = false
    private var lastWidgetReload = Date.distantPast
    private var observers = [HKObserverQuery]()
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
        refreshProfile()
        if let pendingRoute { openWidget(pendingRoute) }
        deliverCoachRequest()
    }

    @MainActor func askAdmin(_ question: String) async -> String {
        guard waitingForAdmin == nil else { return "Please finish your previous question first." }
        let id = UUID().uuidString
        return await withCheckedContinuation { reply in
            waitingForAdmin = (id, reply)
            pendingCoach = ["id": id, "question": String(question.prefix(600))]
            if ready { refreshProfile() }
            deliverCoachRequest()
            DispatchQueue.main.asyncAfter(deadline: .now() + 25) {
                self.completeAdmin(id: id, answer: "Check ALTAR for your answer.")
            }
        }
    }

    func completeAdmin(id: String, answer: String) {
        guard let waiting = waitingForAdmin, waiting.id == id else { return }
        waitingForAdmin = nil
        if pendingCoach?["id"] == id { pendingCoach = nil }
        waiting.reply.resume(returning: String(answer.prefix(1800)))
    }

    func requestCoach(question: String?) {
        pendingCoach = question.map { ["question": String($0.prefix(600))] } ?? ["action": "start"]
        deliverCoachRequest()
    }

    private func deliverCoachRequest() {
        // Siri can launch the app before the dashboard has mounted its listeners.
        guard ready, !readingProfile, UIApplication.shared.isProtectedDataAvailable,
              let webView, let request = pendingCoach else { return }
        pendingCoach = nil
        webView.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('arise:siri', {detail: request}))",
                                    arguments: ["request": request], in: nil, in: .page, completionHandler: nil)
    }

    func openWidget(_ route: String) {
        pendingRoute = ready ? nil : route
        if ready { evaluate(event: "arise:widget", detail: ["route": route]) }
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
        set {
            UserDefaults.standard.set(newValue, forKey: "healthAutoSync")
            configureDelivery()
        }
    }

    func didBecomeActive() {
        if ready { refreshProfile() }
        if ready { evaluate(event: "arise:active", detail: [:]) }
        deliverCoachRequest()
    }

    func refreshProfile() {
        guard !readingProfile, HKHealthStore.isHealthDataAvailable() else { return }
        readingProfile = true
        Task { @MainActor in
            var details: [String: Any] = [:]
            if let birth = try? store.dateOfBirthComponents(), let date = Calendar.current.date(from: birth),
               let age = Calendar.current.dateComponents([.year], from: date, to: Date()).year,
               (1...120).contains(age) { details["ageYears"] = age }
            if let sex = try? store.biologicalSex().biologicalSex {
                switch sex {
                case .male: details["sex"] = "male"
                case .female: details["sex"] = "female"
                case .other: details["sex"] = "other"
                default: break
                }
            }
            let fields: [(HKQuantityTypeIdentifier, HKUnit, String)] = [
                (.height, .meterUnit(with: .centi), "heightCM"),
                (.bodyMass, .gramUnit(with: .kilo), "weightKG")
            ]
            for (type, unit, field) in fields {
                let query = HKSampleQueryDescriptor(predicates: [.quantitySample(type: HKQuantityType(type), predicate: nil)],
                    sortDescriptors: [SortDescriptor(\HKQuantitySample.endDate, order: .reverse)], limit: 1)
                if let sample = try? await query.result(for: store).first {
                    let number = sample.quantity.doubleValue(for: unit)
                    if number.isFinite && number > 0 { details[field] = (number * 10).rounded() / 10 }
                }
            }
            evaluate(event: "altar:profile", detail: details)
            DispatchQueue.main.async {
                self.readingProfile = false
                self.deliverCoachRequest()
            }
        }
    }

    private func configureDelivery() {
        guard HKHealthStore.isHealthDataAvailable() else { return }
        if !autoEnabled {
            store.disableAllBackgroundDelivery { _, error in
                if error != nil { NSLog("ALTAR could not disable HealthKit delivery") }
            }
            return
        }
        let types: [HKSampleType] = [HKQuantityType(.stepCount), HKQuantityType(.activeEnergyBurned),
            HKCategoryType(.sleepAnalysis), HKObjectType.workoutType(), HKQuantityType(.dietaryWater)]
        for type in types {
            store.enableBackgroundDelivery(for: type, frequency: .hourly) { success, _ in
                if !success { NSLog("ALTAR could not enable delivery for %@", type.identifier) }
            }
        }
    }

    func observeChanges() {
        guard observers.isEmpty, HKHealthStore.isHealthDataAvailable() else { return }
        for case let type as HKSampleType in readTypes {
            let query = HKObserverQuery(sampleType: type, predicate: nil) { [weak self] _, done, error in
                DispatchQueue.main.async {
                    defer { done() }
                    guard let self, error == nil, self.autoEnabled else { return }
                    if !self.ready || UIApplication.shared.applicationState != .active {
                        guard self.lastWidgetReload.timeIntervalSinceNow < -60 else { return }
                        self.lastWidgetReload = Date()
                        WidgetCenter.shared.reloadAllTimelines()
                        return
                    }
                    self.evaluate(event: "arise:measurementsChanged", detail: [:])
                }
            }
            observers.append(query)
            store.execute(query)
        }
        configureDelivery()
    }

    func autoSync(full: Bool, exclusions: [DateInterval]) {
        guard autoEnabled, HKHealthStore.isHealthDataAvailable(), !isSyncing else {
            postStatus()
            return
        }
        isSyncing = true
        sync(days: full ? 268 : 7, exclusions: exclusions)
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
                    NSLog("ALTAR bridge error: \(error.localizedDescription)")
                }
            }
        }
    }

    // MARK: - authorization

    private var readTypes: Set<HKObjectType> {
        var types = Set<HKObjectType>()
        let quantities: [HKQuantityTypeIdentifier] = [
            .height, .bodyMass,
            .stepCount,
            .dietaryWater,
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
        types.insert(HKSeriesType.heartbeat())
        types.insert(HKCharacteristicType(.dateOfBirth))
        types.insert(HKCharacteristicType(.biologicalSex))
        if #available(iOS 18.0, *) {
            types.insert(HKQuantityType(.workoutEffortScore))
        }
        return types
    }

    func requestAuthorizationAndSync(exclusions: [DateInterval]) {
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
                self.configureDelivery()
                self.refreshProfile()
                WidgetCenter.shared.reloadAllTimelines()
                self.sync(exclusions: exclusions)
            }
        }
    }

    // MARK: - snapshot

    private func sync(days: Int = 268, exclusions: [DateInterval]) {
        postStatus(message: "Reading Apple Health…")
        snapshot(days: days, exclusions: exclusions) { [weak self] data, failed in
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

    func snapshot(days window: Int = 60, exclusions: [DateInterval] = [],
                  completion: @escaping ([String: Any], Bool) -> Void) {

        let calendar = Calendar.current
        let now = Date()
        let start = calendar.date(byAdding: .day, value: 1 - window, to: calendar.startOfDay(for: now))!
        let previous = calendar.date(byAdding: .day, value: -1, to: start)!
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

        }

        if let sleepType = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) {
            group.enter()
            let query = HKSampleQuery(
                sampleType: sleepType,
                predicate: HKQuery.predicateForSamples(withStart: previous, end: now),
                limit: HKObjectQueryNoLimit,
                sortDescriptors: [
                    NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)
                ]
            ) { [weak self] _, samples, error in
                check(error)
                guard let self = self else { group.leave(); return }
                let intervals = self.collectSleep(samples as? [HKCategorySample] ?? [], from: start, now: now, add: accumulate)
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
                    "id": workout.uuid.uuidString,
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

            for key in Array(dayMap.keys) {
                if let oxygen = dayMap[key]?["oxygenFraction"] as? Double { dayMap[key]?["spo2"] = oxygen * 100 }
            }
            Task {
                #if !ARISE_WIDGET
                let readings = FitnessReadings(store: self.store, format: self.dayFormatter, start: start, now: now)
                await readings.enrich(days: &dayMap, workouts: &gates, sleep: sleepWindows, exclusions: exclusions)
                #endif
                let result: [String: Any] = [
                    "source": "Apple Health", "filename": "healthkit-live", "records": count,
                    "windowStart": self.dayFormatter.string(from: start), "windowDays": window,
                    "days": dayMap, "workouts": gates
                ]
                DispatchQueue.main.async { completion(result, readFailed) }
            }
        }
    }

    // MARK: - helpers

    // Prefer staged sleep over overlapping generic records from another source.
    // Count each interval once and group overnight stages by the wake-up date.
    private func collectSleep(_ samples: [HKCategorySample], from: Date, now: Date,
                              add: (String, String, Double) -> Void) -> [(Date, Date, String)] {
        var windows: [(Date, Date, String)] = []
        let stages: [(HKCategoryValueSleepAnalysis, String)] = [
            (.awake, "awakeHours"), (.asleepDeep, "deepHours"), (.asleepREM, "remHours"),
            (.asleepCore, "coreHours"), (.asleepUnspecified, "sleepHours"), (.inBed, "bedHours")
        ]
        var events: [(Date, Int, Int)] = []
        for sample in samples where sample.endDate > sample.startDate {
            guard let index = stages.firstIndex(where: { $0.0.rawValue == sample.value }) else { continue }
            events.append((sample.startDate, index, 1))
            events.append((sample.endDate, index, -1))
        }
        events.sort { $0.0 < $1.0 }
        var active = Array(repeating: 0, count: stages.count)
        var previous = events.first?.0 ?? now
        typealias Segment = (start: Date, end: Date, stage: Int, bed: Bool)
        var episodes: [[Segment]] = []
        for (date, index, delta) in events {
            if date > previous, previous < now, let stage = active.firstIndex(where: { $0 > 0 }) {
                if episodes.isEmpty || previous.timeIntervalSince(episodes.last!.last!.end) > 90 * 60 { episodes.append([]) }
                episodes[episodes.count - 1].append((previous, min(now, date), stage, active[5] > 0))
            }
            active[index] += delta
            previous = date
        }
        var main: [String: (Double, [Segment])] = [:]
        for episode in episodes {
            let asleep = episode.filter { (1...4).contains($0.stage) }
            guard let wake = asleep.last?.end, wake >= from else { continue }
            let key = dayFormatter.string(from: wake)
            let duration = asleep.reduce(0.0) { $0 + $1.end.timeIntervalSince($1.start) }
            if duration > (main[key]?.0 ?? 0) { main[key] = (duration, episode) }
        }
        // Keep naps out of the sleep score and out of stationary awake samples.
        for episode in episodes {
            let asleep = episode.filter { (1...4).contains($0.stage) }
            guard let wake = asleep.last?.end else { continue }
            let date = dayFormatter.string(from: wake)
            let key = main[date]?.1.first?.start == episode.first?.start ? date : ""
            for s in asleep {
                if let last = windows.last, last.1 == s.start, last.2 == key {
                    windows[windows.count - 1].1 = s.end
                } else {
                    windows.append((s.start, s.end, key))
                }
            }
        }
        for key in main.keys.sorted() {
            guard let (duration, episode) = main[key] else { continue }
            add(key, "sleepHours", duration / 3600)
            var lastAwakeEnd: Date?
            for s in episode {
                let hours = s.end.timeIntervalSince(s.start) / 3600
                if s.bed { add(key, "bedHours", hours) }
                if s.stage == 5 { continue }
                if s.stage != 4 { add(key, stages[s.stage].1, hours) }
                if s.stage == 0 {
                    if lastAwakeEnd != s.start { add(key, "interruptions", 1) }
                    lastAwakeEnd = s.end
                } else {
                    if s.stage != 4 { add(key, "interruptions", 0) }
                }
            }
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
