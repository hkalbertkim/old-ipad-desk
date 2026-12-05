import AppKit
import Foundation
import EventKit
import CryptoKit
import Darwin

// This helper is intentionally separate from the working Music helper.
// Return only the header event and bounded future occurrences for local reminders.
// No event creation, save, removal, or full calendar export exists.
private let null = NSNull()
private let horizonDays = 7
private let upcomingLimit = 32
private let meetingURLByteLimit = 2048
private let meetingLinkExpression = try! NSRegularExpression(pattern: #"https://[^\s<>"']+"#, options: [.caseInsensitive])

private func displayLocation(_ raw: String?) -> String? {
    guard let raw = raw else { return nil }
    let bounded = String(raw.unicodeScalars.prefix(4096))
    let clean = bounded.components(separatedBy: .whitespacesAndNewlines)
        .filter { !$0.isEmpty }.joined(separator: " ")
    let visible = String(clean.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) }.prefix(240))
        .trimmingCharacters(in: .whitespacesAndNewlines)
    return visible.isEmpty ? nil : visible
}

private func validatedMeetingURL(_ raw: String?) -> String? {
    guard let raw = raw else { return nil }
    let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    let forbidden = CharacterSet.whitespacesAndNewlines.union(.controlCharacters)
    guard !text.isEmpty, text.utf8.count <= meetingURLByteLimit,
          !text.unicodeScalars.contains(where: { forbidden.contains($0) }),
          let components = URLComponents(string: text), components.scheme?.lowercased() == "https",
          components.user == nil, components.password == nil,
          components.port == nil || components.port == 443,
          let host = components.host?.lowercased() else { return nil }
    let exactHosts = ["meet.google.com", "teams.microsoft.com", "teams.live.com", "teams.cloud.microsoft"]
    let domainHosts = ["zoom.us", "zoom.com", "webex.com"]
    guard exactHosts.contains(host) || domainHosts.contains(where: { host == $0 || host.hasSuffix("." + $0) }),
          let url = components.url, url.absoluteString.utf8.count <= meetingURLByteLimit else { return nil }
    return url.absoluteString
}

private func firstMeetingURL(in raw: String?) -> String? {
    guard let raw = raw else { return nil }
    // Read a bounded prefix and retain only one verified conference URL, never notes.
    let scan = String(raw.unicodeScalars.prefix(32768))
    let range = NSRange(scan.startIndex..<scan.endIndex, in: scan)
    let trailing = CharacterSet(charactersIn: ".,;:!?)]}")
    for match in meetingLinkExpression.matches(in: scan, range: range) {
        guard let matchRange = Range(match.range, in: scan) else { continue }
        var value = String(scan[matchRange]).replacingOccurrences(of: "&amp;", with: "&")
        while let last = value.unicodeScalars.last, trailing.contains(last) { value.removeLast() }
        if let url = validatedMeetingURL(value) { return url }
    }
    return nil
}

private struct MeetingDetails {
    let location: String?
    let meetingURL: String?

    init(eventURL: String?, location: String?, notes: @autoclosure () -> String?) {
        self.location = displayLocation(location)
        // Prefer the structured event URL, then location, then a link in notes.
        self.meetingURL = validatedMeetingURL(eventURL) ?? firstMeetingURL(in: location) ?? firstMeetingURL(in: notes())
    }
}

private func occurrenceID(_ nativeID: String, start: Date) -> String {
    let seconds = start.timeIntervalSince1970
    let instant = seconds.isFinite && abs(seconds) < 9_000_000_000_000_000
        ? String(Int64(seconds.rounded(.down))) : "invalid"
    let material = Data(("mp-calendar-occurrence-v1\u{0}" + nativeID + "\u{0}" + instant).utf8)
    return SHA256.hash(data: material).map { String(format: "%02x", $0) }.joined()
}

private struct Candidate {
    let id: String
    let title: String
    let start: Date
    let end: Date
    let allDay: Bool
    let cancelled: Bool
    let declined: Bool
    let location: String?
    let meetingURL: String?

    init(nativeID: String, title: String, start: Date, end: Date, allDay: Bool, cancelled: Bool, declined: Bool,
         location: String? = nil, meetingURL: String? = nil) {
        self.id = occurrenceID(nativeID, start: start)
        self.title = title
        self.start = start
        self.end = end
        self.allDay = allDay
        self.cancelled = cancelled
        self.declined = declined
        self.location = location
        self.meetingURL = meetingURL
    }

    func eligible(now: Date, horizon: Date) -> Bool {
        !cancelled && !declined && end > now && start < horizon && end >= start &&
        start.timeIntervalSince1970.isFinite && end.timeIntervalSince1970.isFinite
    }

    func rank(now: Date) -> Int { allDay ? 2 : (start <= now ? 0 : 1) }

    func precedes(_ other: Candidate, now: Date) -> Bool {
        if rank(now: now) != other.rank(now: now) { return rank(now: now) < other.rank(now: now) }
        if rank(now: now) == 0 && end != other.end { return end < other.end }
        if start != other.start { return start < other.start }
        if end != other.end { return end < other.end }
        return title < other.title
    }

    var payload: [String: Any] {
        ["id": id, "title": title.isEmpty ? "Untitled event" : String(title.unicodeScalars.prefix(240)),
         "start": Int(start.timeIntervalSince1970), "end": Int(end.timeIntervalSince1970),
         "allDay": allDay]
    }

    var headerPayload: [String: Any] {
        var result = payload
        result["location"] = location as Any? ?? null
        result["meetingURL"] = meetingURL as Any? ?? null
        return result
    }
}

private struct CalendarSnapshot {
    let now: Date
    private(set) var nextEvent: Candidate?
    private(set) var upcomingEvents: [Candidate] = []
    private var allDayFallback: Candidate?

    init(now: Date) { self.now = now }

    var nextUpcomingEvent: Candidate? { upcomingEvents.first ?? allDayFallback }

    mutating func consider(_ candidate: Candidate) {
        let horizon = now.addingTimeInterval(Double(horizonDays) * 86400)
        guard candidate.eligible(now: now, horizon: horizon) else { return }
        if nextEvent == nil || candidate.precedes(nextEvent!, now: now) { nextEvent = candidate }
        if candidate.allDay {
            if allDayFallback == nil || candidate.precedes(allDayFallback!, now: now) { allDayFallback = candidate }
            return
        }
        guard candidate.start > now, !upcomingEvents.contains(where: { $0.id == candidate.id }) else { return }
        upcomingEvents.append(candidate)
        upcomingEvents.sort {
            if $0.start != $1.start { return $0.start < $1.start }
            if $0.end != $1.end { return $0.end < $1.end }
            return $0.id < $1.id
        }
        if upcomingEvents.count > upcomingLimit { upcomingEvents.removeLast() }
    }
}

private func snapshot(_ candidates: [Candidate], now: Date) -> CalendarSnapshot {
    var result = CalendarSnapshot(now: now)
    for candidate in candidates { result.consider(candidate) }
    return result
}

private func select(_ candidates: [Candidate], now: Date) -> Candidate? {
    snapshot(candidates, now: now).nextEvent
}

private func permissionName(requesting: Bool = false) -> String {
    let status = EKEventStore.authorizationStatus(for: .event)
    if requesting && status == .notDetermined { return "requesting" }
    if #available(macOS 14.0, *) {
        switch status {
        case .fullAccess: return "granted"
        case .writeOnly: return requesting ? "requesting" : "required"
        case .notDetermined: return "required"
        case .denied: return "denied"
        case .restricted: return "restricted"
        @unknown default: return "unavailable"
        }
    } else {
        switch status {
        case .authorized: return "granted"
        case .notDetermined: return "required"
        case .denied: return "denied"
        case .restricted: return "restricted"
        default: return "unavailable"
        }
    }
}

private func permissionMessage(_ permission: String) -> String? {
    switch permission {
    case "granted": return nil
    case "required": return "Allow Calendar to show your next event from MP."
    case "requesting": return "Allow Calendar access on MP to show your next event."
    case "denied": return "On MP, allow MP Calendar Bridge in System Settings > Privacy & Security > Calendars."
    case "restricted": return "Calendar access is restricted on MP."
    default: return "Calendar information is currently unavailable on MP."
    }
}

private func calendarEnvelope(permission: String, event: Candidate?, now: Date,
                              nextUpcomingEvent: Candidate? = nil, upcomingEvents: [Candidate] = [],
                              message: String? = nil, readFailed: Bool = false) -> [String: Any] {
    let effective = readFailed ? "unavailable" : permission
    var calendar: [String: Any] = [
        "permission": effective,
        "nextEvent": effective == "granted" ? (event?.headerPayload as Any? ?? null) : null,
        "nextUpcomingEvent": effective == "granted" ? (nextUpcomingEvent?.headerPayload as Any? ?? null) : null,
        "upcomingEvents": effective == "granted" ? Array(upcomingEvents.prefix(upcomingLimit)).map { $0.payload } : [],
        "message": message as Any? ?? permissionMessage(effective) as Any? ?? null,
        "checkedAt": Int(now.timeIntervalSince1970), "horizonDays": horizonDays
    ]
    if effective == "granted" && event == nil {
        calendar["message"] = "No upcoming events in the next 7 days."
    }
    return ["ok": true, "now": Int(now.timeIntervalSince1970), "calendar": calendar]
}

private enum QueryFailure: Error { case timedOut, authorizationChanged }

private final class CalendarReader {
    private lazy var store = EKEventStore()
    private var observer: NSObjectProtocol?
    private var requesting = false
    private var requestFailed = false
    private var cached: [String: Any]?
    private var cachedAt = Date.distantPast
    private var cachedEventEnd: Date?
    private var cachedUpcomingStart: Date?

    private func observeChanges() {
        if observer != nil { return }
        observer = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { [weak self] _ in
            self?.cached = nil
        }
    }

    deinit { if let observer = observer { NotificationCenter.default.removeObserver(observer) } }

    func context() -> [String: Any] {
        let now = Date()
        let permission = permissionName(requesting: requesting)
        guard permission == "granted" else {
            cached = nil
            let message = requestFailed && permission == "required"
                ? "Calendar access could not be requested. Try Allow Calendar again on MP." : nil
            return calendarEnvelope(permission: permission, event: nil, now: now, message: message)
        }
        if let cached = cached, now.timeIntervalSince(cachedAt) < 60,
           cachedEventEnd == nil || cachedEventEnd! > now,
           cachedUpcomingStart == nil || cachedUpcomingStart! > now {
            var response = cached
            response["now"] = Int(now.timeIntervalSince1970)
            return response
        }
        observeChanges()
        do {
            let next = try readNext(now: now)
            let result = calendarEnvelope(permission: "granted", event: next.nextEvent, now: Date(),
                                          nextUpcomingEvent: next.nextUpcomingEvent, upcomingEvents: next.upcomingEvents)
            cached = result
            cachedAt = Date()
            cachedEventEnd = next.nextEvent?.end
            cachedUpcomingStart = next.upcomingEvents.first?.start
            return result
        } catch QueryFailure.authorizationChanged {
            cached = nil
            return calendarEnvelope(permission: permissionName(), event: nil, now: Date())
        } catch {
            cached = nil
            return calendarEnvelope(permission: "granted", event: nil, now: Date(),
                                    message: "Could not read the next Calendar event. Please try again.", readFailed: true)
        }
    }

    private func readNext(now: Date) throws -> CalendarSnapshot {
        let horizon = now.addingTimeInterval(Double(horizonDays) * 86400)
        let predicate = store.predicateForEvents(withStart: now, end: horizon, calendars: nil)
        var result = CalendarSnapshot(now: now)
        var timedOut = false
        let started = Date()
        // Keep only the header event and at most32 future timed occurrences.
        store.enumerateEvents(matching: predicate) { event, stop in
            if Date().timeIntervalSince(started) > 5 {
                timedOut = true
                stop.pointee = true
                return
            }
            guard let start = event.startDate, let end = event.endDate else { return }
            let declined = event.attendees?.contains { $0.isCurrentUser && $0.participantStatus == .declined } ?? false
            let nativeID = event.eventIdentifier ?? event.calendarItemIdentifier
            let details = MeetingDetails(eventURL: event.url?.absoluteString, location: event.location, notes: event.notes)
            let candidate = Candidate(nativeID: nativeID, title: event.title ?? "", start: start, end: end,
                                      allDay: event.isAllDay, cancelled: event.status == .canceled, declined: declined,
                                      location: details.location, meetingURL: details.meetingURL)
            result.consider(candidate)
        }
        if timedOut || Date().timeIntervalSince(started) > 5 { throw QueryFailure.timedOut }
        guard permissionName() == "granted" else { throw QueryFailure.authorizationChanged }
        return result
    }

    func authorize() -> [String: Any] {
        let permission = permissionName(requesting: requesting)
        guard !requesting && permission == "required" else { return context() }
        requesting = true
        requestFailed = false
        cached = nil
        let completion: (Bool, Error?) -> Void = { [weak self] _, error in
            DispatchQueue.main.async {
                self?.requesting = false
                self?.requestFailed = error != nil
                self?.cached = nil
            }
        }
        if #available(macOS 14.0, *) {
            store.requestFullAccessToEvents(completion: completion)
        } else {
            store.requestAccess(to: .event, completion: completion)
        }
        return calendarEnvelope(permission: "requesting", event: nil, now: Date())
    }
}

private final class CalendarBridge: NSObject, NSApplicationDelegate {
    private let requests: URL
    private let responses: URL
    private let reader = CalendarReader()
    private var timer: Timer?
    private var processing = false

    init(ipc: URL) {
        requests = ipc.appendingPathComponent("requests", isDirectory: true)
        responses = ipc.appendingPathComponent("responses", isDirectory: true)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        timer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in self?.processOne() }
        fputs("MP Calendar Bridge ready.\n", stderr)
    }

    private func write(_ payload: [String: Any], id: String) {
        do {
            let data = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
            let temporary = responses.appendingPathComponent("." + UUID().uuidString + ".tmp")
            guard FileManager.default.createFile(atPath: temporary.path, contents: data,
                                                 attributes: [.posixPermissions: 0o600]) else { return }
            if rename(temporary.path, responses.appendingPathComponent(id + ".json").path) != 0 {
                try? FileManager.default.removeItem(at: temporary)
            }
        } catch { fputs("MP Calendar Bridge could not write its response.\n", stderr) }
    }

    private func processOne() {
        if processing { return }
        guard let files = try? FileManager.default.contentsOfDirectory(at: requests,
            includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey], options: [.skipsHiddenFiles]) else { return }
        for file in files.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
            let id = file.deletingPathExtension().lastPathComponent
            guard file.pathExtension == "json", let uuid = UUID(uuidString: id),
                  uuid.uuidString.lowercased() == id.lowercased(),
                  let resource = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
                  resource.isRegularFile == true, resource.isSymbolicLink != true else { continue }
            processing = true
            defer { processing = false }
            let claimed = requests.appendingPathComponent("." + id + ".processing")
            do { try FileManager.default.moveItem(at: file, to: claimed) }
            catch { processing = false; continue }
            defer { try? FileManager.default.removeItem(at: claimed) }
            do {
                let handle = try FileHandle(forReadingFrom: claimed)
                let data = handle.readData(ofLength: 4097)
                handle.closeFile()
                guard data.count <= 4096,
                      let request = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      request["id"] as? String == id,
                      let expires = request["expiresAt"] as? NSNumber,
                      CFGetTypeID(expires) != CFBooleanGetTypeID(), expires.doubleValue.isFinite,
                      Date().timeIntervalSince1970 < expires.doubleValue,
                      let action = request["action"] as? String else { throw QueryFailure.timedOut }
                if action == "calendar.context" { write(reader.context(), id: id) }
                else if action == "calendar.authorize" { write(reader.authorize(), id: id) }
                else { write(["ok": false, "error": "unsupported_action", "message": "This Calendar action is not supported."], id: id) }
            } catch {
                write(["ok": false, "error": "invalid_request", "message": "The Calendar request is invalid or has expired."], id: id)
            }
            return
        }
    }
}

private func runSelfTests() {
    let now = Date(timeIntervalSince1970: 1800000000)
    func event(_ title: String, _ start: Double, _ end: Double, nativeID: String? = nil, allDay: Bool = false,
               cancelled: Bool = false, declined: Bool = false) -> Candidate {
        Candidate(nativeID: nativeID ?? title, title: title, start: now.addingTimeInterval(start), end: now.addingTimeInterval(end),
                  allDay: allDay, cancelled: cancelled, declined: declined)
    }
    let next = event("next", 100, 200)
    precondition(select([event("later", 300, 400), next], now: now)?.title == "next")
    precondition(select([next, event("current", -100, 50)], now: now)?.title == "current")
    precondition(select([next, event("cancelled", 1, 20, cancelled: true)], now: now)?.title == "next")
    precondition(select([next, event("declined", 1, 20, declined: true)], now: now)?.title == "next")
    precondition(select([next, event("all day", -100, 10000, allDay: true)], now: now)?.title == "next")
    precondition(select([event("all day", -100, 10000, allDay: true)], now: now)?.allDay == true)
    precondition(select([event("expired", -100, -1), event("outside", 8 * 86400, 9 * 86400)], now: now) == nil)
    precondition(select([], now: now) == nil)
    let failed = calendarEnvelope(permission: "granted", event: next, now: now, readFailed: true)
    let calendar = failed["calendar"] as! [String: Any]
    precondition(calendar["permission"] as? String == "unavailable" && calendar["nextEvent"] is NSNull)
    precondition(Set(next.payload.keys) == Set(["id", "title", "start", "end", "allDay"]))
    let ongoing = event("current", -200, 800)
    let overlapping = event("overlap", 150, 900)
    let future = snapshot([ongoing, overlapping, next], now: now)
    precondition(future.nextEvent?.title == "current" && future.nextUpcomingEvent?.title == "next")
    precondition(future.upcomingEvents.map { $0.title } == ["next", "overlap"])
    let same = event("renamed", 100, 250, nativeID: "next")
    precondition(next.id == same.id && next.id.count == 64)
    let repeated = event("next", 86400 + 100, 86400 + 200, nativeID: "next")
    precondition(next.id != repeated.id)
    let moved = event("next", 200, 300, nativeID: "next")
    precondition(next.id != moved.id)
    precondition(snapshot([next, same, repeated], now: now).upcomingEvents.count == 2)
    let excluded = snapshot([next, event("cancelled", 1, 20, cancelled: true),
                            event("declined", 2, 30, declined: true), event("all day", 1, 4000, allDay: true)], now: now)
    precondition(excluded.upcomingEvents.map { $0.title } == ["next"])
    let dayOnly = snapshot([event("all day", -100, 10000, allDay: true)], now: now)
    precondition(dayOnly.nextUpcomingEvent?.allDay == true && dayOnly.upcomingEvents.isEmpty)
    let many = (1...80).reversed().map { event("event-\($0)", Double($0 * 60), Double($0 * 60 + 30)) }
    let bounded = snapshot(many, now: now).upcomingEvents
    precondition(bounded.count == 32 && bounded.first?.start == now.addingTimeInterval(60) && bounded.last?.start == now.addingTimeInterval(32 * 60))
    let unavailable = calendarEnvelope(permission: "granted", event: next, now: now,
                                        nextUpcomingEvent: next, upcomingEvents: [next], readFailed: true)["calendar"] as! [String: Any]
    precondition(unavailable["nextUpcomingEvent"] is NSNull && (unavailable["upcomingEvents"] as? [[String: Any]])?.isEmpty == true)
    print("{\"ok\":true,\"tests\":[\"next\",\"current\",\"cancelled\",\"declined\",\"timed-over-all-day\",\"all-day-fallback\",\"expired-and-horizon\",\"empty\",\"read-error\",\"minimal-fields\",\"ongoing-does-not-block-upcoming\",\"overlapping-future-events\",\"stable-occurrence-id\",\"recurring-distinct-id\",\"rescheduled-distinct-id\",\"deduplicated-occurrences\",\"cancelled-declined-all-day-no-alert\",\"all-day-header-only\",\"bounded-nearest-32\",\"unavailable-clears-reminders\"],\"realCalendarRead\":false,\"permissionRequested\":false}")
}

private func runDetailsTests() {
    let zoom = "https://us02web.zoom.us/j/123456789?pwd=example"
    let meet = "https://meet.google.com/abc-defg-hij"
    let teams = "https://teams.cloud.microsoft/meet/123?p=example"
    let webex = "https://example.webex.com/meet/example"
    let accepted = [zoom, meet, teams, webex, "https://zoom.com/j/123", "https://teams.microsoft.com/l/meetup-join/example",
                    "https://teams.live.com/meet/123", "HTTPS://MEET.GOOGLE.COM/abc-defg-hij", "https://zoom.us:443/j/123"]
    precondition(accepted.allSatisfy { validatedMeetingURL($0) != nil })
    let rejected = ["http://zoom.us/j/123", "javascript:https://zoom.us/j/123", "https://zoom.us.example.com/j/123",
                    "https://evilzoom.us/j/123", "https://sub.meet.google.com/abc", "https://zoom.us@evil.example/j/123",
                    "https://user:password@zoom.us/j/123", "https://zoom.us:8443/j/123", "https://zoom.us/j/a b",
                    "https://zoom.us/j/a\nsecret", "https://example.org/meeting", "https://zoom.us/j/" + String(repeating: "a", count: 2048)]
    precondition(rejected.allSatisfy { validatedMeetingURL($0) == nil })
    var notesReads = 0
    func notes() -> String? { notesReads += 1; return "Private notes. " + webex }
    let explicit = MeetingDetails(eventURL: zoom, location: meet, notes: notes())
    precondition(explicit.meetingURL == zoom && notesReads == 0)
    let inLocation = MeetingDetails(eventURL: "https://example.org/", location: "Meeting: <\(meet)>.", notes: notes())
    precondition(inLocation.meetingURL == meet && notesReads == 0)
    let inNotes = MeetingDetails(eventURL: nil, location: "  Office  4F\n Meeting Room A  ", notes: notes())
    precondition(inNotes.meetingURL == webex && notesReads == 1 && inNotes.location == "Office 4F Meeting Room A")
    precondition(firstMeetingURL(in: "Join (\(zoom)).") == zoom)
    precondition(firstMeetingURL(in: "<a href=\"https://teams.microsoft.com/l/meetup-join/example?x=1&amp;y=2\">Join</a>") ==
                 "https://teams.microsoft.com/l/meetup-join/example?x=1&y=2")
    precondition(firstMeetingURL(in: "https://example.org/other then \(meet)") == meet)
    precondition(firstMeetingURL(in: String(repeating: "x", count: 32768) + " " + meet) == nil)
    precondition(displayLocation(" \n\t ") == nil && displayLocation(String(repeating: "가", count: 400))?.unicodeScalars.count == 240)
    let now = Date(timeIntervalSince1970: 1800000000)
    let a = Candidate(nativeID: "stable", title: "A", start: now.addingTimeInterval(600), end: now.addingTimeInterval(1200),
                      allDay: false, cancelled: false, declined: false, location: inNotes.location, meetingURL: inNotes.meetingURL)
    let b = Candidate(nativeID: "stable", title: "A", start: a.start, end: a.end, allDay: false, cancelled: false,
                      declined: false, location: "Different room", meetingURL: meet)
    precondition(a.id == b.id)
    precondition(Set(a.headerPayload.keys) == Set(["id", "title", "start", "end", "allDay", "location", "meetingURL"]))
    precondition(Set(a.payload.keys) == Set(["id", "title", "start", "end", "allDay"]))
    let output = String(data: try! JSONSerialization.data(withJSONObject: a.headerPayload), encoding: .utf8)!
    precondition(!output.contains("Private notes"))
    let longTitle = String(repeating: "\u{0000}", count: 240)
    let longLocation = String(repeating: "🚀", count: 240)
    let longLink = "https://zoom.us/" + String(repeating: "/", count: 2000)
    let large = (1...32).map { Candidate(nativeID: "large-\($0)", title: longTitle,
        start: now.addingTimeInterval(Double($0 * 600)), end: now.addingTimeInterval(Double($0 * 600 + 300)),
        allDay: false, cancelled: false, declined: false, location: longLocation, meetingURL: longLink) }
    let envelope = calendarEnvelope(permission: "granted", event: large[0], now: now,
        nextUpcomingEvent: large[0], upcomingEvents: large)
    let data = try! JSONSerialization.data(withJSONObject: envelope, options: [.sortedKeys])
    precondition(data.count < 65536)
    let result: [String: Any] = ["ok": true, "tests": ["allowed-provider-hosts", "rejected-unsafe-or-unknown-url",
        "structured-url-precedence", "location-fallback", "notes-link-only-fallback", "trailing-punctuation",
        "html-link-ampersands", "skip-unrecognized-link", "bounded-notes-scan", "bounded-normalized-location",
        "metadata-preserves-occurrence-id", "header-only-metadata", "notes-never-returned", "ipc-budget"],
        "maximumFixtureBytes": data.count, "realCalendarRead": false, "permissionRequested": false]
    print(String(data: try! JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]), encoding: .utf8)!)
}

let arguments = CommandLine.arguments
if arguments.contains("--self-test") { runSelfTests(); exit(0) }
if arguments.contains("--self-test-details") { runDetailsTests(); exit(0) }
if arguments.contains("--permission-status") {
    print("{\"permission\":\"\(permissionName())\",\"prompted\":false,\"realCalendarRead\":false}")
    exit(0)
}
guard let index = arguments.firstIndex(of: "--ipc-dir"), index + 1 < arguments.count,
      arguments[index + 1].hasPrefix("/") else {
    fputs("Usage: MPCalendarBridge --ipc-dir /absolute/private/calendar-ipc\n", stderr)
    exit(64)
}
let ipc = URL(fileURLWithPath: arguments[index + 1], isDirectory: true).standardizedFileURL
for directory in [ipc, ipc.appendingPathComponent("requests"), ipc.appendingPathComponent("responses")] {
    var isDirectory: ObjCBool = false
    guard FileManager.default.fileExists(atPath: directory.path, isDirectory: &isDirectory), isDirectory.boolValue,
          let attributes = try? FileManager.default.attributesOfItem(atPath: directory.path),
          (attributes[.ownerAccountID] as? NSNumber)?.uint32Value == geteuid(),
          ((attributes[.posixPermissions] as? NSNumber)?.intValue ?? 0) & 0o077 == 0 else {
        fputs("Calendar IPC directories must belong to this user and have mode0700.\n", stderr)
        exit(78)
    }
}
let application = NSApplication.shared
application.setActivationPolicy(.accessory)
private let bridge = CalendarBridge(ipc: ipc)
application.delegate = bridge
application.run()
