import HealthKit
import WidgetKit
import AppIntents

enum Water {
    static let store = HKHealthStore()
    static let type = HKQuantityType(.dietaryWater)
    static let unit = HKUnit.literUnit(with: .milli)
    static var allowed: Bool {
        HKHealthStore.isHealthDataAvailable() && store.authorizationStatus(for: type) == .sharingAuthorized
    }

    static func log(_ ml: Int) async throws {
        guard allowed, (1...2000).contains(ml) else {
            throw NSError(domain: "ARISE", code: 1, userInfo: [NSLocalizedDescriptionKey:
                "Enable water logging in ARISE → Hydration."])
        }
        let now = Date()
        let sample = HKQuantitySample(type: type, quantity: HKQuantity(unit: unit, doubleValue: Double(ml)),
                                      start: now, end: now)
        try await store.save(sample)
        WidgetCenter.shared.reloadTimelines(ofKind: "ARISE.Hydration")
    }

    #if !ARISE_WIDGET
    static func history() async throws -> [[String: Any]] {
        let now = Date()
        let range = HKQuery.predicateForSamples(withStart: Calendar.current.startOfDay(for: now),
                                                end: now, options: .strictStartDate)
        let query = HKSampleQueryDescriptor(predicates: [.quantitySample(type: type, predicate: range)],
                                             sortDescriptors: [SortDescriptor(\.startDate, order: .reverse)])
        return try await query.result(for: store).map {
            ["at": $0.startDate.timeIntervalSince1970 * 1000, "ml": $0.quantity.doubleValue(for: unit)]
        }
    }
    #endif
}

@available(iOS 17.0, *)
struct LogWaterIntent: AppIntent {
    static var title: LocalizedStringResource = "Log water in Apple Health"
    static var isDiscoverable: Bool = false
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
    @Parameter(title: "Milliliters") var amount: Int
    init() {}
    init(_ ml: Int) { amount = ml }

    func perform() async throws -> some IntentResult {
        try await Water.log(amount)
        return .result()
    }
}
