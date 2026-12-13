import HealthKit
import WidgetKit
import AppIntents
import Security

enum Water {
    static let store = HKHealthStore()
    static let type = HKQuantityType(.dietaryWater)
    static let unit = HKUnit.literUnit(with: .milli)
    // Share just the display target, never the health archive or Drive credentials.
    private static var targetQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "ARISE.Hydration",
         kSecAttrAccount as String: "dailyTargetML"]
    }
    static func sharedTarget() -> Int? {
        var query = targetQuery
        query[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data, let ml = Int(String(decoding: data, as: UTF8.self)),
              (100...10000).contains(ml) else { return nil }
        return ml
    }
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
    static func shareTarget(_ ml: Int, prefix: String) {
        guard (100...10000).contains(ml), ml != sharedTarget() else { return }
        var query = targetQuery
        query[kSecAttrAccessGroup as String] = prefix + ".com.arise.hunter.water"
        let changes: [String: Any] = [kSecValueData as String: Data(String(ml).utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var status = SecItemUpdate(query as CFDictionary, changes as CFDictionary)
        if status == errSecItemNotFound {
            query.merge(changes) { _, value in value }
            status = SecItemAdd(query as CFDictionary, nil)
        }
        if status == errSecSuccess { WidgetCenter.shared.reloadTimelines(ofKind: "ARISE.Hydration") }
    }

    private static func canRemove(_ sample: HKQuantitySample) -> Bool {
        guard allowed, let app = Bundle.main.bundleIdentifier else { return false }
        let source = sample.sourceRevision.source.bundleIdentifier
        return source == app || source == app + ".widgets"
    }

    private static func entries() async throws -> [HKQuantitySample] {
        let now = Date()
        let range = HKQuery.predicateForSamples(withStart: Calendar.current.startOfDay(for: now),
                                                end: now, options: .strictStartDate)
        let query = HKSampleQueryDescriptor(predicates: [.quantitySample(type: type, predicate: range)],
                                             sortDescriptors: [SortDescriptor(\.startDate, order: .reverse)])
        return try await query.result(for: store)
    }

    static func history() async throws -> [[String: Any]] {
        try await entries().map {
            ["at": $0.startDate.timeIntervalSince1970 * 1000, "ml": $0.quantity.doubleValue(for: unit),
             "id": $0.uuid.uuidString, "canDelete": canRemove($0)]
        }
    }

    static func remove(_ id: UUID) async throws {
        guard let sample = try await entries().first(where: { $0.uuid == id }), canRemove(sample) else {
            throw NSError(domain: "ARISE", code: 2, userInfo: [NSLocalizedDescriptionKey:
                "This entry is unavailable or belongs to another app. Refresh the water log."])
        }
        try await store.delete(sample)
        WidgetCenter.shared.reloadTimelines(ofKind: "ARISE.Hydration")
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
