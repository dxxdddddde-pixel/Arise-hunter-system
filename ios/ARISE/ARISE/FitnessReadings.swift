import Foundation
import HealthKit

/// Reduce beat and pulse samples on device. No beat timestamps leave this reader.
struct FitnessReadings {
    let store: HKHealthStore
    let format: DateFormatter
    let start: Date
    let now: Date
    private let calendar = Calendar.current
    private let bpmUnit = HKUnit.count().unitDivided(by: .minute())
    private struct Pulse {
        let at: Date
        let bpm: Double
        let stationary: Bool
        let source: String
    }
    private struct Beat {
        let start: Date
        let end: Date
        let rmssd: Double
        let source: String
    }
    private func median(_ values: [Double]) -> Double? {
        guard !values.isEmpty else { return nil }
        let sorted = values.sorted(), mid = sorted.count / 2
        return sorted.count % 2 == 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
    }
    private func mean(_ values: [Double]) -> Double? {
        values.isEmpty ? nil : values.reduce(0, +) / Double(values.count)
    }

    private func samples(_ type: HKSampleType, from: Date, until: Date) async -> [HKSample] {
        await withCheckedContinuation { continuation in
            let range = HKQuery.predicateForSamples(withStart: from, end: until, options: .strictStartDate)
            let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)
            let query = HKSampleQuery(sampleType: type, predicate: range, limit: HKObjectQueryNoLimit,
                                      sortDescriptors: [sort]) { _, result, _ in
                continuation.resume(returning: result ?? [])
            }
            store.execute(query)
        }
    }

    // HKHeartbeatSeriesQuery delivers one ordered callback at a time. Break the RR chain
    // on every reported gap or implausible interval, including at series boundaries.
    private final class Differences: @unchecked Sendable {
        private var previousBeat: Double?
        private var previousRR: Double?
        private var sum = 0.0
        private var count = 0
        func append(_ offset: Double, gap: Bool) {
            defer { previousBeat = offset }
            guard let last = previousBeat, !gap else { previousRR = nil; return }
            let rr = (offset - last) * 1000
            guard (300...2000).contains(rr) else { previousRR = nil; return }
            if let prior = previousRR {
                sum += (prior - rr) * (prior - rr)
                count += 1
            }
            previousRR = rr
        }
        var rmssd: Double? { count > 0 ? sqrt(sum / Double(count)) : nil }
    }
    private func beat(_ series: HKHeartbeatSeriesSample) async -> Beat? {
        await withCheckedContinuation { continuation in
            let differences = Differences()
            let q = HKHeartbeatSeriesQuery(heartbeatSeries: series) { _, offset, gap, done, error in
                if error != nil { continuation.resume(returning: nil); return }
                differences.append(offset, gap: gap)
                guard done else { return }
                guard let ms = differences.rmssd, (1...1000).contains(ms) else {
                    continuation.resume(returning: nil); return
                }
                continuation.resume(returning: Beat(start: series.startDate, end: series.endDate,
                    rmssd: ms, source: series.sourceRevision.source.bundleIdentifier))
            }
            store.execute(q)
        }
    }
    private func beats(from: Date) async -> [Beat] {
        let series = await samples(HKSeriesType.heartbeat(), from: from, until: now)
            .compactMap { $0 as? HKHeartbeatSeriesSample }
        return await withTaskGroup(of: Beat?.self) { group in
            var out = [Beat]()
            for (i, item) in series.enumerated() {
                if i >= 6, let result = await group.next(), let value = result { out.append(value) }
                group.addTask { await beat(item) }
            }
            for await result in group { if let value = result { out.append(value) } }
            return out.sorted { $0.start < $1.start }
        }
    }
    private func pulses(from: Date) async -> [Pulse] {
        var result = [Pulse]()
        var cursor = from
        while cursor < now {
            let end = min(now, calendar.date(byAdding: .day, value: 7, to: cursor)!)
            let batch = await samples(HKQuantityType(.heartRate), from: cursor, until: end)
            for case let sample as HKQuantitySample in batch where sample.startDate < end {
                let bpm = sample.quantity.doubleValue(for: bpmUnit)
                guard (20...240).contains(bpm) else { continue }
                let context = sample.metadata?[HKMetadataKeyHeartRateMotionContext] as? NSNumber
                result.append(Pulse(at: sample.startDate, bpm: bpm,
                    stationary: context?.intValue == HKHeartRateMotionContext.sedentary.rawValue,
                    source: sample.sourceRevision.source.bundleIdentifier))
            }
            cursor = end
        }
        return result
    }

    @available(iOS 18.0, *)
    private func efforts() async -> [String: Double] {
        await withCheckedContinuation { continuation in
            let range = HKQuery.predicateForSamples(withStart: start, end: now, options: .strictStartDate)
            let query = HKWorkoutEffortRelationshipQuery(predicate: range, anchor: nil, options: .mostRelevant) {
                _, relationships, _, _ in
                var result = [String: Double]()
                for link in relationships ?? [] where link.activity == nil {
                    for case let sample as HKQuantitySample in link.samples ?? [] {
                        guard sample.quantityType == HKQuantityType(.workoutEffortScore) else { continue }
                        let rpe = sample.quantity.doubleValue(for: .appleEffortScore())
                        if (0...10).contains(rpe) { result[link.workout.uuid.uuidString] = rpe }
                    }
                }
                continuation.resume(returning: result)
            }
            store.execute(query)
        }
    }

    func enrich(days: inout [String: [String: Any]], workouts: inout [[String: Any]],
                sleep: [(Date, Date, String)], exclusions: [DateInterval]) async {
        let from = calendar.date(byAdding: .day, value: -1, to: start)!
        async let pulseRead = pulses(from: from)
        async let beatRead = beats(from: from)
        var ratings = [String: Double]()
        if #available(iOS 18.0, *) { ratings = await efforts() }
        let pulse = await pulseRead
        let series = await beatRead
        let iso = ISO8601DateFormatter()
        var exercise = exclusions
        var cursor = 0
        for index in workouts.indices.reversed() {
            let w = workouts[index]
            guard let a = iso.date(from: w["start"] as? String ?? ""),
                  let b = iso.date(from: w["end"] as? String ?? ""), b > a else { continue }
            exercise.append(DateInterval(start: a, end: b))
            workouts[index]["rpe"] = ratings[w["id"] as? String ?? ""]
            while cursor < pulse.count && pulse[cursor].at < a { cursor += 1 }
            var i = cursor
            var peak: Double?
            var seconds = [String: Double]()
            while i < pulse.count && pulse[i].at <= b {
                let point = pulse[i]
                peak = max(peak ?? point.bpm, point.bpm)
                if i + 1 < pulse.count {
                    let gap = pulse[i + 1].at.timeIntervalSince(point.at)
                    if gap > 0 && gap <= 60 {
                        seconds[String(Int(point.bpm.rounded())), default: 0] += min(gap, b.timeIntervalSince(point.at))
                    }
                }
                i += 1
            }
            workouts[index]["peak"] = peak
            if !seconds.isEmpty { workouts[index]["pulseSeconds"] = seconds }
            // Use the last available sample within two minutes; never use the next workout.
            var until = b.addingTimeInterval(120)
            if index > 0, let next = iso.date(from: workouts[index - 1]["start"] as? String ?? "") {
                until = min(until, next.addingTimeInterval(-0.001))
            }
            while i < pulse.count && pulse[i].at <= until {
                workouts[index]["after"] = pulse[i].bpm
                workouts[index]["secondsAfter"] = pulse[i].at.timeIntervalSince(b)
                i += 1
            }
        }

        exercise.sort { $0.start < $1.start }
        let birthday = (try? store.dateOfBirthComponents()).flatMap { calendar.date(from: $0) }
        let sex = try? store.biologicalSex().biologicalSex
        let today = format.string(from: now)
        var wake = [String: Date]()
        for (_, end, key) in sleep where !key.isEmpty { wake[key] = end }
        var nights = [String: [Double]](), awake = [String: [Double]]()
        var quiet = [String: [Pulse]](), lastAwake = [String: Date]()
        var si = 0, wi = 0
        // Use a stable source across full and incremental reads, including when two
        // devices write beats for the same night.
        let sourceKey = "ARISE.RMSSDSource"
        let source = UserDefaults.standard.string(forKey: sourceKey) ?? series.first?.source
        if let source { UserDefaults.standard.set(source, forKey: sourceKey) }
        for p in pulse {
            while si < sleep.count && sleep[si].1 <= p.at { si += 1 }
            if si < sleep.count && sleep[si].0 <= p.at {
                if !sleep[si].2.isEmpty { nights[sleep[si].2, default: []].append(p.bpm) }
                continue
            }
            while wi < exercise.count && exercise[wi].end < p.at { wi += 1 }
            if wi < exercise.count && exercise[wi].contains(p.at) { continue }
            let key = format.string(from: p.at)
            guard let morning = wake[key], p.at >= morning else { continue }
            awake[key, default: []].append(p.bpm)
            lastAwake[key] = p.at
            if p.stationary && (source == nil || p.source == source) { quiet[key, default: []].append(p) }
        }
        var nightlyRR = [String: [Double]](), quietRR = [String: [Double]]()
        si = 0
        wi = 0
        var previousEnd: Date?
        for beat in series where beat.source == source {
            if let previousEnd, beat.start < previousEnd { continue }
            previousEnd = beat.end
            while si < sleep.count && sleep[si].1 <= beat.start { si += 1 }
            if si < sleep.count && sleep[si].0 <= beat.start {
                if !sleep[si].2.isEmpty && beat.end <= sleep[si].1 {
                    nightlyRR[sleep[si].2, default: []].append(beat.rmssd)
                }
                continue
            }
            if si < sleep.count && sleep[si].0 < beat.end { continue }
            while wi < exercise.count && exercise[wi].end < beat.start { wi += 1 }
            if wi < exercise.count && exercise[wi].start <= beat.end { continue }
            let key = format.string(from: beat.start)
            if let morning = wake[key], beat.start >= morning,
               quiet[key]?.contains(where: { $0.source == beat.source && abs($0.at.timeIntervalSince(beat.start)) <= 120 }) == true {
                quietRR[key, default: []].append(beat.rmssd)
            }
        }
        for key in Array(days.keys) {
            if let birth = birthday, let date = format.date(from: key) {
                days[key]?["ageYears"] = calendar.dateComponents([.year], from: birth, to: date).year
            }
            if sex == .male { days[key]?["biologicalSex"] = "male" }
            if sex == .female { days[key]?["biologicalSex"] = "female" }
            days[key]?["sleepBPM"] = mean(nights[key] ?? [])
            days[key]?["awakeBPM"] = mean(awake[key] ?? [])
            days[key]?["rmssd"] = median(nightlyRR[key] ?? [])
            days[key]?["quietRMSSD"] = median(quietRR[key] ?? [])
            days[key]?["quietHR"] = mean((quiet[key] ?? []).map(\.bpm))
            if let morning = wake[key], let snapshot = key == today ? now : lastAwake[key] {
                days[key]?["elapsedAwake"] = snapshot.timeIntervalSince(morning) / 3600
            }
        }
    }
}
