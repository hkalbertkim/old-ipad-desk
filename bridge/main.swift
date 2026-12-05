import AppKit
import Foundation
import Carbon
import Darwin

// All commands are fixed here. No caller-supplied AppleScript, shell, or path is executed.
struct RemoteFailure: Error {
    let code: String
    let message: String
    let diagnostic: [String: Any]?
    init(code: String, message: String, diagnostic: [String: Any]? = nil) {
        self.code = code
        self.message = message
        self.diagnostic = diagnostic
    }
}

struct AllowedApp {
    let id: String
    let name: String
    let bundle: String
    let website: String?

    init(id: String, name: String, bundle: String, website: String? = nil) {
        self.id = id
        self.name = name
        self.bundle = bundle
        self.website = website
    }
}

// This order is the three-by-three launcher layout. Websites always use Chrome.
// The caller supplies only an ID; it can never supply a URL or launch argument.
let allowedApps: [AllowedApp] = [
    AllowedApp(id: "music", name: "Music", bundle: "com.apple.Music"),
    AllowedApp(id: "chrome", name: "Chrome", bundle: "com.google.Chrome"),
    AllowedApp(id: "finder", name: "Finder", bundle: "com.apple.finder"),
    AllowedApp(id: "keynote", name: "Keynote", bundle: "com.apple.iWork.Keynote"),
    AllowedApp(id: "chatgpt", name: "ChatGPT", bundle: "com.google.Chrome", website: "https://chatgpt.com/"),
    AllowedApp(id: "claude", name: "Claude", bundle: "com.google.Chrome", website: "https://claude.ai/"),
    AllowedApp(id: "youtube", name: "YouTube", bundle: "com.google.Chrome", website: "https://www.youtube.com/"),
    AllowedApp(id: "linkedin", name: "LinkedIn", bundle: "com.google.Chrome", website: "https://www.linkedin.com/"),
    AllowedApp(id: "gongmo", name: "GongMo", bundle: "com.google.Chrome", website: "https://gongmo.io/")
]

let null = NSNull()

func running(_ bundle: String) -> Bool {
    NSRunningApplication.runningApplications(withBundleIdentifier: bundle).contains { !$0.isTerminated }
}

func musicPermission(ask: Bool = false) -> (name: String, status: OSStatus) {
    guard running("com.apple.Music") else { return ("unknown", -600) }
    let address = NSAppleEventDescriptor(bundleIdentifier: "com.apple.Music")
    guard let descriptor = address.aeDesc else { return ("unknown", -1) }
    let status = AEDeterminePermissionToAutomateTarget(
        descriptor, typeWildCard, typeWildCard, ask
    )
    switch status {
    case noErr: return ("granted", status)
    case -1744: return ("required", status)
    case -1743: return ("denied", status)
    default: return ("unknown", status)
    }
}

func permissionMessage(_ permission: String) -> String {
    if permission == "denied" {
        return "On MP, open System Settings > Privacy & Security > Automation, then allow MP Remote Bridge to control Music."
    }
    return "Tap Allow Music Control, then allow the permission request shown on MP."
}

func requireMusicPermission() throws {
    guard running("com.apple.Music") else {
        throw RemoteFailure(code: "music_closed", message: "Open Music on MP first.")
    }
    let permission = musicPermission()
    guard permission.name == "granted" else {
        throw RemoteFailure(code: "permission_" + permission.name, message: permissionMessage(permission.name))
    }
}

func script(_ source: String, timeout: Int = 5, context: [String: Any] = [:]) throws -> NSAppleEventDescriptor {
    precondition(Thread.isMainThread, "Music automation must run on the main thread.")
    guard let program = NSAppleScript(source: "with timeout of \(timeout) seconds\n" + source + "\nend timeout") else {
        throw RemoteFailure(code: "script_unavailable", message: "Could not prepare the MP control command.")
    }
    var error: NSDictionary?
    let result = program.executeAndReturnError(&error)
    if let error = error {
        let code = (error[NSAppleScript.errorNumber] as? NSNumber)?.intValue ?? 0
        var diagnostic = context
        let rawMessage = (error[NSAppleScript.errorMessage] as? String) ?? "AppleScript returned an unspecified error."
        diagnostic["appleScriptCode"] = code
        diagnostic["appleScriptMessage"] = String(rawMessage.prefix(8192))
        diagnostic["updatedAt"] = Int(Date().timeIntervalSince1970)
        if let start = rawMessage.range(of: "MPRemoteField["),
           let end = rawMessage.range(of: "]", range: start.upperBound..<rawMessage.endIndex) {
            diagnostic["field"] = String(rawMessage[start.upperBound..<end.lowerBound])
        }
        if code == -1743 || code == -1744 {
            throw RemoteFailure(code: "permission_required", message: permissionMessage("required"), diagnostic: diagnostic)
        }
        if code == -1712 {
            throw RemoteFailure(code: "app_timeout", message: "The app on MP is taking too long to respond. Please try again shortly.", diagnostic: diagnostic)
        }
        if code == -600 {
            throw RemoteFailure(code: "music_closed", message: "Music has closed.", diagnostic: diagnostic)
        }
        fputs("MP Remote Bridge: AppleScript failed (\(code)).\n", stderr)
        throw RemoteFailure(code: "command_failed", message: "Could not run the command on MP.", diagnostic: diagnostic)
    }
    return result
}

func number(_ item: NSAppleEventDescriptor?) -> Any {
    guard let item = item,
          !(item.descriptorType == typeType && item.typeCodeValue == 0x6d736e67),
          let numeric = item.coerce(toDescriptorType: typeIEEE64BitFloatingPoint) else { return null }
    let value = numeric.doubleValue
    return value.isFinite ? value : null
}

func musicState() -> [String: Any] {
    var result: [String: Any] = [
        "running": running("com.apple.Music"), "permission": "unknown",
        "state": "closed", "track": null, "position": null,
        "volume": null, "shuffle": null, "repeat": null, "message": "Open Music on MP."
    ]
    guard running("com.apple.Music") else { return result }
    let permission = musicPermission()
    result["permission"] = permission.name
    result["state"] = "unavailable"
    guard permission.name == "granted" else {
        result["message"] = permissionMessage(permission.name)
        return result
    }
    do {
        // This is compiled only after a no-prompt permission check on the running app.
        let descriptor = try script("""
        tell application id "com.apple.Music"
            set playbackState to player state as text
            set playbackVolume to sound volume
            set itemName to ""
            set itemArtist to ""
            set itemAlbum to ""
            set itemDuration to missing value
            set itemPosition to missing value
            set hasItem to false
            set playbackShuffle to missing value
            set playbackRepeat to missing value
            try
                set playbackShuffle to shuffle enabled
                set playbackRepeat to song repeat as text
            end try
            try
                set currentItem to current track
                set itemName to name of currentItem
                set itemArtist to artist of currentItem
                set itemAlbum to album of currentItem
                set itemDuration to duration of currentItem
                set hasItem to true
            end try
            try
                set itemPosition to player position
            end try
            return {playbackState, itemName, itemArtist, itemAlbum, itemDuration, itemPosition, playbackVolume, hasItem, playbackShuffle, playbackRepeat}
        end tell
        """)
        guard descriptor.numberOfItems == 10 else {
            throw RemoteFailure(code: "invalid_state", message: "Could not read the Music status.")
        }
        let state = descriptor.atIndex(1)?.stringValue ?? "unavailable"
        result["state"] = ["playing", "paused", "stopped"].contains(state) ? state : "unavailable"
        result["volume"] = number(descriptor.atIndex(7))
        result["position"] = number(descriptor.atIndex(6))
        if let shuffle = descriptor.atIndex(9), shuffle.descriptorType != typeType,
           let boolean = shuffle.coerce(toDescriptorType: typeBoolean) {
            result["shuffle"] = boolean.booleanValue
        }
        if let repeatMode = descriptor.atIndex(10)?.stringValue, ["off", "all", "one"].contains(repeatMode) {
            result["repeat"] = repeatMode
        }
        result["message"] = null
        if descriptor.atIndex(8)?.booleanValue == true {
            result["track"] = [
                "name": descriptor.atIndex(2)?.stringValue ?? "",
                "artist": descriptor.atIndex(3)?.stringValue ?? "",
                "album": descriptor.atIndex(4)?.stringValue ?? "",
                "duration": number(descriptor.atIndex(5))
            ] as [String: Any]
        }
    } catch let failure as RemoteFailure {
        result["message"] = failure.message
        if failure.code == "permission_required" { result["permission"] = "required" }
    } catch {
        result["message"] = "Could not read the Music status."
    }
    return result
}

func audioState() -> [String: Any] {
    do {
        let result = try script("set settings to get volume settings\nreturn {output volume of settings, output muted of settings}", timeout: 2)
        guard result.numberOfItems == 2 else { return ["volume": null, "muted": null] }
        return ["volume": number(result.atIndex(1)), "muted": result.atIndex(2)?.booleanValue as Any? ?? null]
    } catch { return ["volume": null, "muted": null] }
}

func musicLibrary() throws -> [String: Any] {
    try requireMusicPermission()
    // Query bounded ranges in bulk; do not send an Apple event for every track.
    let result = try script("""
    tell application id "com.apple.Music"
        set totalTracks to count tracks of library playlist 1
        if totalTracks is 0 then return {0, {}, {}, {}, {}, {}}
        set itemLimit to totalTracks
        if itemLimit > 50 then set itemLimit to 50
        set trackIDs to persistent ID of tracks 1 thru itemLimit of library playlist 1
        set trackNames to name of tracks 1 thru itemLimit of library playlist 1
        set trackArtists to artist of tracks 1 thru itemLimit of library playlist 1
        set trackAlbums to album of tracks 1 thru itemLimit of library playlist 1
        set trackDurations to duration of tracks 1 thru itemLimit of library playlist 1
        return {totalTracks, trackIDs, trackNames, trackArtists, trackAlbums, trackDurations}
    end tell
    """)
    guard result.numberOfItems == 6 else {
        throw RemoteFailure(code: "library_shape", message: "Music returned an unreadable library response. Please try again.")
    }
    guard let totalValue = number(result.atIndex(1)) as? Double,
          totalValue >= 0, totalValue.rounded(.down) == totalValue,
          totalValue <= Double(Int32.max) else {
        let item = result.atIndex(1)
        let detail = "type=\(String(item?.descriptorType ?? 0, radix: 16)), integer=\(item?.int32Value ?? -1), floating=\(item?.doubleValue ?? -1)"
        fputs("MP Remote library count: \(detail)\n", stderr)
        throw RemoteFailure(code: "library_count", message: "Music could not report its library size. Please try again.")
    }
    let total = Int(totalValue)
    let requestedCount = min(total, 50)
    let firstColumn = result.atIndex(2)
    let returnedItems = firstColumn?.numberOfItems ?? 0
    let count = requestedCount == 1 && returnedItems == 0 ? 1 : returnedItems
    guard count >= 0, count <= requestedCount,
          requestedCount == 0 || count > 0 else {
        throw RemoteFailure(code: "library_unavailable", message: "Music did not return a readable track list. Please try again.")
    }
    var tracks: [[String: Any]] = []
    func columnItem(_ field: Int, _ index: Int) -> NSAppleEventDescriptor? {
        guard let column = result.atIndex(field) else { return nil }
        if count == 1 && column.descriptorType != typeAEList { return column }
        return column.atIndex(index)
    }
    if count > 0 {
        for field in 2...6 {
            let column = result.atIndex(field)
            let scalar = count == 1 && column != nil && column?.descriptorType != typeAEList
            guard column?.numberOfItems == count || scalar else {
                let detail = (2...6).map { columnIndex -> String in
                    let value = result.atIndex(columnIndex)
                    return "\(columnIndex):items=\(value?.numberOfItems ?? -1),type=\(String(value?.descriptorType ?? 0, radix: 16))"
                }.joined(separator: "; ")
                fputs("MP Remote library columns: expected=\(count); \(detail)\n", stderr)
                throw RemoteFailure(code: "library_columns", message: "Some Music track details could not be read. Please try again.")
            }
        }
        for index in 1...count {
            guard let identifier = columnItem(2, index)?.stringValue,
                  validTrackID(identifier) else {
                throw RemoteFailure(code: "library_track_id", message: "Could not read the identifier for library row \(index).")
            }
            tracks.append([
                "id": identifier,
                "name": columnItem(3, index)?.stringValue ?? "",
                "artist": columnItem(4, index)?.stringValue ?? "",
                "album": columnItem(5, index)?.stringValue ?? "",
                "duration": number(columnItem(6, index))
            ])
        }
    }
    return ["ok": true, "total": total, "tracks": tracks,
            "message": total == 0
                ? "Your Music library is empty. Add a song to your library or select a song in Music on MP."
                : (total > count ? "Showing the first \(count) songs in your Music library." : "Choose a song to play on MP.")]
}

func validTrackID(_ identifier: String) -> Bool {
    identifier.count == 16 && identifier.range(of: "^[0-9A-Fa-f]{16}$", options: .regularExpression) != nil
}

func applicationState() -> [[String: Any]] {
    allowedApps.map { app in
        let available = NSWorkspace.shared.urlForApplication(withBundleIdentifier: app.bundle) != nil
        var state: [String: Any] = [
            "id": app.id, "name": app.name,
            "kind": app.website == nil ? "app" : "website",
            "available": available,
            // Chrome running does not establish that any particular website is open.
            "running": app.website == nil && available && running(app.bundle)
        ]
        if let website = app.website {
            state["url"] = website
            state["browser"] = "Chrome"
        }
        return state
    }
}

@discardableResult
func openApp(_ id: String) throws -> [String: Any] {
    guard let app = allowedApps.first(where: { $0.id == id }) else {
        throw RemoteFailure(code: "invalid_app", message: "Choose one of the registered MP launchers.")
    }
    guard let applicationURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: app.bundle) else {
        throw RemoteFailure(code: "app_unavailable", message: app.website == nil
            ? "This app is not installed on MP."
            : "Install Google Chrome on MP to open this website.")
    }
    do {
        if let website = app.website {
            guard let destination = URL(string: website), destination.scheme == "https", destination.host != nil else {
                throw RemoteFailure(code: "site_unavailable", message: "This website launcher is not configured correctly.")
            }
            // LaunchServices opens the fixed URL in Chrome, without Chrome automation
            // permissions and without using the Mac's default browser.
            _ = try NSWorkspace.shared.open([destination], withApplicationAt: applicationURL,
                                            options: [], configuration: [:])
            return ["ok": true, "app": app.id, "browser": "Chrome", "url": website,
                    "message": "Opened \(app.name) in Chrome on MP."]
        }
        _ = try NSWorkspace.shared.launchApplication(at: applicationURL, options: [], configuration: [:])
        return ["ok": true, "app": app.id, "message": "Opened \(app.name) on MP."]
    } catch let failure as RemoteFailure {
        throw failure
    } catch {
        throw RemoteFailure(code: "launch_failed", message: app.website == nil
            ? "Could not open the app on MP."
            : "Could not open this website in Chrome on MP.")
    }
}

func integerValue(_ request: [String: Any], range: ClosedRange<Int>) throws -> Int {
    guard let value = request["value"] as? NSNumber,
          CFGetTypeID(value) != CFBooleanGetTypeID(),
          value.doubleValue.isFinite,
          value.doubleValue == Double(value.intValue), range.contains(value.intValue) else {
        throw RemoteFailure(code: "invalid_value", message: "The control value is outside the allowed range.")
    }
    return value.intValue
}

func handle(_ request: [String: Any]) throws -> [String: Any] {
    guard let action = request["action"] as? String else {
        throw RemoteFailure(code: "invalid_request", message: "The control command is missing.")
    }
    switch action {
    case "state":
        return ["ok": true, "now": Int(Date().timeIntervalSince1970), "host": "MP",
                "music": musicState(), "audio": audioState(),
                "apps": applicationState(), "shortcuts": []] as [String: Any]
    case "music.open":
        try openApp("music")
    case "music.library":
        return try musicLibrary()
    case "music.playTrack":
        try requireMusicPermission()
        guard let identifier = request["track"] as? String, validTrackID(identifier) else {
            throw RemoteFailure(code: "invalid_track", message: "Choose a valid song from the Music library.")
        }
        let selection: String
        let unavailableMessage: String
        if let suppliedPlaylist = request["playlist"] {
            guard let playlistID = suppliedPlaylist as? String, validTrackID(playlistID) else {
                throw RemoteFailure(code: "invalid_playlist", message: "Choose a valid playlist from Music.")
            }
            selection = """
            set chosenPlaylist to first playlist whose persistent ID is "\(playlistID.uppercased())"
            set chosenTrack to first track of chosenPlaylist whose persistent ID is "\(identifier.uppercased())"
            """
            unavailableMessage = "This song is no longer available in this playlist."
        } else {
            selection = "set chosenTrack to first track of library playlist 1 whose persistent ID is \"\(identifier.uppercased())\""
            unavailableMessage = "This song is no longer available in the Music library."
        }
        let played = try script("""
        tell application id "com.apple.Music"
            set chosenTrack to missing value
            try
                \(selection)
            end try
            if chosenTrack is missing value then return false
            play chosenTrack
            return true
        end tell
        """)
        guard played.booleanValue else {
            throw RemoteFailure(code: "track_unavailable", message: unavailableMessage)
        }
    case "music.playPlaylist":
        try requireMusicPermission()
        guard let identifier = request["playlist"] as? String, validTrackID(identifier) else {
            throw RemoteFailure(code: "invalid_playlist", message: "Choose a valid playlist from Music.")
        }
        let played = try script("""
        tell application id "com.apple.Music"
            set chosenPlaylist to missing value
            try
                set chosenPlaylist to first playlist whose persistent ID is "\(identifier.uppercased())"
            end try
            if chosenPlaylist is missing value then return false
            if (count tracks of chosenPlaylist) is 0 then return false
            play chosenPlaylist
            return true
        end tell
        """)
        guard played.booleanValue else {
            throw RemoteFailure(code: "playlist_unavailable", message: "This playlist is empty or no longer available in Music.")
        }
    case "music.artwork":
        try requireMusicPermission()
        // Read only the current Music artwork, never modify tracks or playlists.
        // Missing artwork is expected for some streaming/URL tracks.
        let result = try script("""
        tell application id "com.apple.Music"
            set currentItem to current track
            if (count of artworks of currentItem) is 0 then return missing value
            return raw data of artwork 1 of currentItem
        end tell
        """, timeout: 5, context: ["operation": "music.artwork"])
        let bytes = result.data
        guard bytes.count > 128, bytes.count <= 8_000_000,
              let picture = NSImage(data: bytes) else {
            return ["ok": true, "available": false, "message": "This track has no readable artwork."]
        }
        let square = NSImage(size: NSSize(width: 220, height: 220))
        square.lockFocus()
        NSColor.clear.setFill()
        NSRect(x: 0, y: 0, width: 220, height: 220).fill()
        let original = picture.size
        guard original.width > 0, original.height > 0 else { return ["ok": true, "available": false] }
        let ratio = max(220/original.width, 220/original.height)
        let newSize = NSSize(width: original.width * ratio, height: original.height * ratio)
        picture.draw(in: NSRect(x: (220-newSize.width)/2, y: (220-newSize.height)/2,
                                width: newSize.width, height: newSize.height),
                     from: NSRect(origin: .zero, size: original), operation: .copy, fraction: 1)
        square.unlockFocus()
        guard let rep = NSBitmapImageRep(data: square.tiffRepresentation ?? Data()),
              let jpeg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.72]),
              jpeg.count <= 800_000 else {
            return ["ok": true, "available": false, "message": "Could not process the album artwork."]
        }
        let outfile = URL(fileURLWithPath: CommandLine.arguments[CommandLine.arguments.firstIndex(of: "--ipc-dir")! + 1])
            .appendingPathComponent("artwork-current.jpg")
        let temporary = outfile.deletingLastPathComponent().appendingPathComponent("." + UUID().uuidString + ".jpg.tmp")
        guard FileManager.default.createFile(atPath: temporary.path, contents: jpeg, attributes: [.posixPermissions: 0o600]) else {
            throw RemoteFailure(code: "artwork_write", message: "Cannot cache album artwork.")
        }
        defer { try? FileManager.default.removeItem(at: temporary) }
        guard rename(temporary.path, outfile.path) == 0 else {
            throw RemoteFailure(code: "artwork_write", message: "Cannot cache album artwork.")
        }
        return ["ok": true, "available": true, "bytes": jpeg.count]
    case "music.shuffle":
        try requireMusicPermission()
        let value = try integerValue(request, range: 0...1)
        _ = try script("tell application id \"com.apple.Music\" to set shuffle enabled to " + (value == 1 ? "true" : "false"))
    case "music.repeat":
        try requireMusicPermission()
        guard let mode = request["mode"] as? String, ["off", "all", "one"].contains(mode) else {
            throw RemoteFailure(code: "invalid_repeat", message: "Choose Off, All, or One for Repeat.")
        }
        _ = try script("tell application id \"com.apple.Music\" to set song repeat to " + mode)
    case "music.authorize":
        try openApp("music")
        let limit = Date().addingTimeInterval(2)
        while !running("com.apple.Music") && Date() < limit { Thread.sleep(forTimeInterval: 0.1) }
        guard running("com.apple.Music") else {
            throw RemoteFailure(code: "music_starting", message: "Music is starting. Please try again shortly.")
        }
        let permission = musicPermission(ask: true) // Only this explicit action can prompt.
        guard permission.name == "granted" else {
            throw RemoteFailure(code: "permission_" + permission.name, message: permissionMessage(permission.name))
        }
    case "music.toggle":
        try requireMusicPermission()
        let toggled = try script("""
        tell application id "com.apple.Music"
            set chosenTrack to missing value
            try
                set chosenTrack to current track
            end try
            if chosenTrack is missing value then return false
            playpause
            return true
        end tell
        """)
        guard toggled.booleanValue else {
            throw RemoteFailure(code: "no_track", message: "Choose a song first. Open Choose Music or select a song in Music on MP.")
        }
    case "music.previous", "music.next":
        try requireMusicPermission()
        let statement = action == "music.previous" ? "previous track" : "next track"
        _ = try script("tell application id \"com.apple.Music\" to " + statement)
    case "music.volume":
        try requireMusicPermission()
        let value = try integerValue(request, range: 0...100)
        let reported = try script("""
        tell application id "com.apple.Music"
            set sound volume to \(value)
            return sound volume
        end tell
        """, timeout: 2)
        guard let actual = number(reported) as? Double, abs(actual - Double(value)) <= 0.5 else {
            throw RemoteFailure(code: "music_volume_unavailable", message: "Music did not confirm the volume change. Please try again.")
        }
        return ["ok": true, "value": actual, "music": ["volume": actual],
                "message": "Music volume updated."]
    case "audio.volume":
        let value = try integerValue(request, range: 0...100)
        let reported = try script("""
        set volume output volume \(value)
        set settings to get volume settings
        return {output volume of settings, output muted of settings}
        """, timeout: 2)
        guard reported.numberOfItems == 2,
              let actual = number(reported.atIndex(1)) as? Double, abs(actual - Double(value)) <= 0.5 else {
            throw RemoteFailure(code: "audio_unsupported", message: "This audio output did not accept the volume change. Use its own volume control.")
        }
        return ["ok": true, "value": actual,
                "audio": ["volume": actual, "muted": reported.atIndex(2)?.booleanValue as Any? ?? null],
                "message": "MP output volume updated."]
    case "audio.mute":
        let value = try integerValue(request, range: 0...1)
        _ = try script(value == 1 ? "set volume with output muted" : "set volume without output muted", timeout: 2)
        let reported = try script("return output muted of (get volume settings)", timeout: 2)
        guard let actual = reported.coerce(toDescriptorType: typeBoolean), actual.booleanValue == (value == 1) else {
            throw RemoteFailure(code: "audio_unsupported", message: "This audio output did not accept the mute change. Use its own mute control.")
        }
    case "app.open":
        guard let id = request["app"] as? String else {
            throw RemoteFailure(code: "invalid_app", message: "Select an app to open.")
        }
        return try openApp(id)
    default:
        throw RemoteFailure(code: "unsupported_action", message: "This control command is not supported.")
    }
    return ["ok": true, "message": "Applied on MP."]
}

// Large library data stays in the private IPC directory, never in an IPC reply.
// Every automation slice is run by the main-thread timer after control requests.
func writePrivateJSON(_ value: [String: Any], to url: URL) throws {
    let data = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    let temporary = url.deletingLastPathComponent().appendingPathComponent("." + UUID().uuidString + ".tmp")
    guard FileManager.default.createFile(atPath: temporary.path, contents: data, attributes: [.posixPermissions: 0o600]) else {
        throw RemoteFailure(code: "cache_unavailable", message: "Could not save the Music library cache on MP.")
    }
    defer { try? FileManager.default.removeItem(at: temporary) }
    guard rename(temporary.path, url.path) == 0 else {
        throw RemoteFailure(code: "cache_unavailable", message: "Could not save the Music library cache on MP.")
    }
}

func privateFileExists(_ url: URL) -> Bool {
    guard let resource = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
          resource.isRegularFile == true, resource.isSymbolicLink != true,
          let attributes = try? FileManager.default.attributesOfItem(atPath: url.path),
          (attributes[.ownerAccountID] as? NSNumber)?.uint32Value == geteuid(),
          ((attributes[.posixPermissions] as? NSNumber)?.intValue ?? 0) & 0o077 == 0 else { return false }
    return true
}

func readPrivateSmallJSON(_ url: URL) -> [String: Any]? {
    guard privateFileExists(url), let handle = try? FileHandle(forReadingFrom: url) else { return nil }
    defer { handle.closeFile() }
    let data = handle.readData(ofLength: 16385)
    guard data.count <= 16384 else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
}

func boundedCount(_ item: NSAppleEventDescriptor?, maximum: Int = 100000) throws -> Int {
    guard let value = number(item) as? Double, value >= 0,
          value.rounded(.down) == value, value <= Double(maximum) else {
        throw RemoteFailure(code: "library_count", message: "Music returned an unsupported library size.")
    }
    return Int(value)
}

func descriptorColumn(_ descriptor: NSAppleEventDescriptor, field: Int, row: Int) -> NSAppleEventDescriptor? {
    guard let column = descriptor.atIndex(field) else { return nil }
    return column.descriptorType == typeAEList ? column.atIndex(row) : (row == 1 ? column : nil)
}

func descriptorColumnCount(_ descriptor: NSAppleEventDescriptor?) -> Int {
    guard let descriptor = descriptor else { return 0 }
    return descriptor.descriptorType == typeAEList ? descriptor.numberOfItems : 1
}

final class LibraryBuild {
    var phase = 0
    var total = 0
    var next = 1
    var seeded = false
    var batchSize = 150
    var retries = 0
    var tracks: [[String: Any]] = []
    var seen = Set<String>()
    var playlists: [[String: Any]] = []
    var playlistOffset = 0
    var wholeIDs: [String] = []
    var wholeColumn = 1
}

final class PlaylistBuild {
    let id: String
    var phase = 0
    var total = 0
    var column = 1
    var trackIDs: [String] = []
    var tracks: [[String: Any]] = []
    init(id: String) { self.id = id }
}

final class AlbumBuild {
    let trackIDs: [String]
    var playlistID: String?
    var done = 0
    init(trackIDs: [String]) { self.trackIDs = trackIDs }
}

final class MusicJobs {
    let ipc: URL
    var library: LibraryBuild?
    var playlist: PlaylistBuild?
    var album: AlbumBuild?
    var ownedQueueID: String?
    var queueStatus: [String: Any] = ["status": "idle", "done": 0, "total": 0]

    init(ipc: URL) {
        self.ipc = ipc
        if let saved = readPrivateSmallJSON(ipc.appendingPathComponent("queue.json")),
           let identifier = saved["id"] as? String, validTrackID(identifier) {
            ownedQueueID = identifier.uppercased()
        }
        if let saved = readPrivateSmallJSON(ipc.appendingPathComponent("queue-status.json")) {
            queueStatus = saved
            if saved["status"] as? String == "building" {
                queueStatus["status"] = "error"
                queueStatus["message"] = "Album preparation was interrupted. Choose the album again."
                queueStatus["updatedAt"] = Int(Date().timeIntervalSince1970)
                try? writePrivateJSON(queueStatus, to: file("queue-status.json"))
            }
        }
    }

    func file(_ name: String) -> URL { ipc.appendingPathComponent(name) }

    func invalidatePlaylistCache() {
        playlist = nil
        for name in ["playlist-tracks.json", "playlist-status.json"] {
            try? FileManager.default.removeItem(at: file(name))
        }
    }

    func status(_ state: String, done: Int, total: Int, message: String? = nil, playlistID: String? = nil) -> [String: Any] {
        var result: [String: Any] = ["status": state, "done": done, "total": total, "updatedAt": Int(Date().timeIntervalSince1970)]
        if let message = message { result["message"] = message }
        if let playlistID = playlistID { result["playlist"] = playlistID }
        return result
    }

    func startIndex(refresh: Bool) throws -> [String: Any] {
        try requireMusicPermission()
        if let job = library {
            return ["ok": true, "state": "building", "done": job.tracks.count, "total": job.total]
        }
        if !refresh, privateFileExists(file("library-index.json")),
           let saved = readPrivateSmallJSON(file("library-status.json")), saved["status"] as? String == "ready" {
            return ["ok": true, "state": "ready", "done": saved["done"] ?? 0, "total": saved["total"] ?? 0]
        }
        let job = LibraryBuild()
        try writePrivateJSON(status("building", done: 0, total: 0, message: "Reading the Music library on MP."), to: file("library-status.json"))
        if refresh { invalidatePlaylistCache() }
        library = job
        return ["ok": true, "state": "building", "done": 0, "total": 0]
    }

    // Refresh only playlist metadata using a verified, existing track snapshot.
    // Never delete or mutate any Music library content.
    func refreshPlaylists() throws -> [String: Any] {
        try requireMusicPermission()
        if let job = library { return ["ok": true, "state": "building", "done": job.tracks.count, "total": job.total] }
        let url = file("library-index.json")
        guard privateFileExists(url), let attributes = try? FileManager.default.attributesOfItem(atPath: url.path),
              let length = attributes[.size] as? NSNumber, length.intValue > 0, length.intValue <= 100_000_000,
              let data = try? Data(contentsOf: url),
              let saved = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let tracks = saved["tracks"] as? [[String: Any]], let count = saved["total"] as? Int,
              count == tracks.count, count <= 150000 else {
            return try startIndex(refresh: true)
        }
        let job = LibraryBuild()
        job.tracks = tracks
        job.total = count
        job.phase = 2
        try writePrivateJSON(status("building", done: count, total: count, message: "Reading all Music playlists on MP."), to: file("library-status.json"))
        library = job
        return ["ok": true, "state": "building", "done": count, "total": count]
    }

    func startPlaylist(_ id: String, refresh: Bool) throws -> [String: Any] {
        try requireMusicPermission()
        guard validTrackID(id) else {
            throw RemoteFailure(code: "invalid_playlist", message: "Choose a valid playlist from Music.")
        }
        let identifier = id.uppercased()
        if let job = playlist, job.id == identifier {
            return ["ok": true, "state": "building", "playlist": identifier, "done": job.trackIDs.count, "total": job.total]
        }
        if !refresh, privateFileExists(file("playlist-tracks.json")),
           let saved = readPrivateSmallJSON(file("playlist-status.json")),
           saved["playlist"] as? String == identifier, saved["status"] as? String == "ready",
           saved["metadataVersion"] as? Int == 1 {
            return ["ok": true, "state": "ready", "playlist": identifier, "done": saved["done"] ?? 0, "total": saved["total"] ?? 0]
        }
        let job = PlaylistBuild(id: identifier)
        try writePrivateJSON(status("building", done: 0, total: 0, playlistID: identifier), to: file("playlist-status.json"))
        playlist = job
        return ["ok": true, "state": "building", "playlist": identifier, "done": 0, "total": 0]
    }

    func startAlbum(_ request: [String: Any]) throws -> [String: Any] {
        try requireMusicPermission()
        guard let ids = request["trackIds"] as? [String], !ids.isEmpty, ids.count <= 5000,
              ids.allSatisfy({ validTrackID($0) }) else {
            throw RemoteFailure(code: "invalid_album", message: "Choose a valid album with no more than 5,000 songs.")
        }
        let job = AlbumBuild(trackIDs: ids.map { $0.uppercased() })
        queueStatus = status("building", done: 0, total: job.trackIDs.count, message: "Preparing the album on MP.")
        try writePrivateJSON(queueStatus, to: file("queue-status.json"))
        album = job
        return ["ok": true, "accepted": true, "state": "building", "done": 0, "total": job.trackIDs.count,
                "message": "Preparing the album on MP."]
    }

    func cancelAlbumForPlayback() {
        guard let job = album else { return }
        album = nil
        queueStatus = status("error", done: job.done, total: job.trackIDs.count, message: "Album preparation was cancelled by another playback command.")
        try? writePrivateJSON(queueStatus, to: file("queue-status.json"))
    }

    func step() {
        precondition(Thread.isMainThread)
        if let job = album {
            do { try stepAlbum(job) }
            catch { failAlbum(job, error: error) }
            return
        }
        if let job = playlist {
            do { try stepPlaylist(job) }
            catch {
                let message = (error as? RemoteFailure)?.message ?? "Could not read this playlist on MP."
                var diagnostic = (error as? RemoteFailure)?.diagnostic ?? [:]
                diagnostic["playlist"] = job.id
                diagnostic["phase"] = job.phase
                diagnostic["message"] = message
                diagnostic["updatedAt"] = Int(Date().timeIntervalSince1970)
                try? writePrivateJSON(diagnostic, to: file("playlist-diagnostic.json"))
                try? writePrivateJSON(status("error", done: job.trackIDs.count, total: job.total, message: message, playlistID: job.id), to: file("playlist-status.json"))
                playlist = nil
            }
            return
        }
        if let job = library {
            do { try stepLibrary(job) }
            catch {
                var diagnostic: [String: Any] = ["version": 1, "operation": "library.index", "phase": job.phase,
                    "start": job.next, "batchSize": job.batchSize, "done": job.tracks.count, "total": job.total,
                    "updatedAt": Int(Date().timeIntervalSince1970)]
                if let failure = error as? RemoteFailure {
                    diagnostic["error"] = failure.code
                    diagnostic["message"] = failure.message
                    if let details = failure.diagnostic { diagnostic.merge(details) { _, new in new } }
                } else {
                    diagnostic["error"] = "native_error"
                    diagnostic["message"] = String(String(describing: error).prefix(8192))
                }
                try? writePrivateJSON(diagnostic, to: file("library-diagnostic.json"))
                if let failure = error as? RemoteFailure, job.phase == 1,
                   (failure.diagnostic?["appleScriptCode"] as? Int == -1728 || failure.code == "library_columns" || failure.code == "library_shape") {
                    // Some Music versions reject otherwise valid range specifiers.
                    // Read one whole property per idle slice, never a row-by-row
                    // AppleScript serialization of the entire library.
                    job.phase = 10
                    job.retries = 0
                    try? writePrivateJSON(status("building", done: job.tracks.count, total: job.total,
                                                message: "Reading the full Music library on MP."), to: file("library-status.json"))
                    return
                }
                if let failure = error as? RemoteFailure, failure.code == "app_timeout", job.retries < 2 {
                    job.retries += 1
                    job.batchSize = 100
                    return
                }
                let message = (error as? RemoteFailure)?.message ?? "Could not read the Music library on MP."
                try? writePrivateJSON(status("error", done: job.tracks.count, total: job.total, message: message), to: file("library-status.json"))
                library = nil
            }
        }
    }

    func readLibraryRows(start: Int, end: Int) throws -> [[String: Any]] {
        let fields = ["persistent ID", "name", "artist", "album", "album artist", "compilation", "duration", "disc number", "track number"]
        let reads = fields.enumerated().map { offset, field -> String in
            let query = start == end
                ? "{\(field) of track \(start) of library playlist 1}"
                : "get \(field) of tracks \(start) thru \(end) of library playlist 1"
            return """
            try
                set column\(offset + 1) to \(query)
            on error errorText number errorCode
                error ("MPRemoteField[\(field)] " & errorText) number errorCode
            end try
            if ((current date) - startedAt) is greater than 1 then error "MPRemoteField[\(field)] Library batch exceeded its time budget." number -1712
            """
        }.joined(separator: "\n")
        let columns = (1...fields.count).map { "column\($0)" }.joined(separator: ", ")
        let descriptor = try script("""
        tell application id "com.apple.Music"
            set startedAt to current date
            \(reads)
            return {\(columns)}
        end tell
        """, timeout: 2, context: ["operation": "library.rows", "start": start, "end": end])
        guard descriptor.numberOfItems == fields.count else {
            throw RemoteFailure(code: "library_shape", message: "Music returned unreadable library data.")
        }
        let count = descriptorColumnCount(descriptor.atIndex(1))
        guard count <= end - start + 1,
              (1...fields.count).allSatisfy({ descriptorColumnCount(descriptor.atIndex($0)) == count }) else {
            throw RemoteFailure(code: "library_columns", message: "Music returned mismatched library details. Refresh the library to try again.")
        }
        if count == 0 { return [] }
        var rows: [[String: Any]] = []
        rows.reserveCapacity(count)
        for row in 1...count {
            guard let identifier = descriptorColumn(descriptor, field: 1, row: row)?.stringValue, validTrackID(identifier) else {
                throw RemoteFailure(code: "library_track_id", message: "A Music library song has no valid identifier.")
            }
            rows.append([
                "id": identifier.uppercased(),
                "name": descriptorColumn(descriptor, field: 2, row: row)?.stringValue ?? "",
                "artist": descriptorColumn(descriptor, field: 3, row: row)?.stringValue ?? "",
                "album": descriptorColumn(descriptor, field: 4, row: row)?.stringValue ?? "",
                "albumArtist": descriptorColumn(descriptor, field: 5, row: row)?.stringValue ?? "",
                "compilation": descriptorColumn(descriptor, field: 6, row: row)?.booleanValue ?? false,
                "duration": number(descriptorColumn(descriptor, field: 7, row: row)),
                "discNumber": number(descriptorColumn(descriptor, field: 8, row: row)),
                "trackNumber": number(descriptorColumn(descriptor, field: 9, row: row))
            ])
        }
        return rows
    }

    func appendLibrary(_ rows: [[String: Any]], to job: LibraryBuild) throws {
        for row in rows {
            guard let identifier = row["id"] as? String else { continue }
            if job.seen.insert(identifier).inserted { job.tracks.append(row) }
        }
        guard job.tracks.count <= job.total, job.tracks.count <= 100000 else {
            throw RemoteFailure(code: "library_changed", message: "The Music library changed during indexing. Refresh the library to try again.")
        }
    }

    func readWholeLibraryColumn(_ field: String, total: Int) throws -> NSAppleEventDescriptor {
        let began = Date()
        let result: NSAppleEventDescriptor
        do {
            result = try script("""
            tell application id "com.apple.Music"
                set resultColumn to get \(field) of every track of library playlist 1
                return resultColumn
            end tell
            """, timeout: 2, context: ["operation": "library.whole-column", "field": field])
        } catch let failure as RemoteFailure {
            var diagnostic = failure.diagnostic ?? [:]
            diagnostic["durationSeconds"] = Date().timeIntervalSince(began)
            throw RemoteFailure(code: failure.code, message: failure.message, diagnostic: diagnostic)
        }
        let count = descriptorColumnCount(result)
        let duration = Date().timeIntervalSince(began)
        if field == "persistent ID" {
            var diagnostic = readPrivateSmallJSON(file("library-diagnostic.json")) ?? [:]
            diagnostic["fallback"] = "whole-column"
            diagnostic["wholeLibraryIDProbe"] = ["count": count, "expected": total, "durationSeconds": duration,
                                                 "updatedAt": Int(Date().timeIntervalSince1970)]
            try? writePrivateJSON(diagnostic, to: file("library-diagnostic.json"))
        }
        guard count == total, count <= 100000 else {
            throw RemoteFailure(code: "library_incomplete", message: "Music returned \(count) of \(total) values for \(field). The previous complete library was kept.",
                                diagnostic: ["operation": "library.whole-column", "field": field, "returnedCount": count,
                                             "expectedCount": total, "durationSeconds": duration])
        }
        return result
    }

    func wholeColumnItem(_ column: NSAppleEventDescriptor, row: Int) -> NSAppleEventDescriptor? {
        column.descriptorType == typeAEList ? column.atIndex(row + 1) : (row == 0 ? column : nil)
    }

    func wholeColumnIDs(_ column: NSAppleEventDescriptor, total: Int) throws -> [String] {
        var ids: [String] = []
        ids.reserveCapacity(total)
        var seen = Set<String>()
        seen.reserveCapacity(total)
        for row in 0..<total {
            guard let id = wholeColumnItem(column, row: row)?.stringValue, validTrackID(id), seen.insert(id.uppercased()).inserted else {
                throw RemoteFailure(code: "library_track_id", message: "Music returned duplicate or invalid song identifiers. The previous complete library was kept.",
                                    diagnostic: ["operation": "library.whole-column", "field": "persistent ID", "row": row + 1])
            }
            ids.append(id.uppercased())
        }
        return ids
    }

    func stepLibrary(_ job: LibraryBuild) throws {
        try requireMusicPermission()
        switch job.phase {
        case 10:
            let column = try readWholeLibraryColumn("persistent ID", total: job.total)
            let ids = try wholeColumnIDs(column, total: job.total)
            job.wholeIDs = ids
            job.tracks = ids.map { ["id": $0] }
            job.seen = Set(ids)
            job.wholeColumn = 1
            job.phase = 11
        case 11:
            let fields = ["persistent ID", "name", "artist", "album", "album artist", "compilation", "duration", "disc number", "track number"]
            let keys = ["id", "name", "artist", "album", "albumArtist", "compilation", "duration", "discNumber", "trackNumber"]
            let position = job.wholeColumn
            let column = try readWholeLibraryColumn(fields[position], total: job.total)
            for row in 0..<job.total {
                let item = wholeColumnItem(column, row: row)
                if position == 5 {
                    job.tracks[row][keys[position]] = item?.booleanValue ?? false
                } else if position >= 6 {
                    job.tracks[row][keys[position]] = number(item)
                } else {
                    job.tracks[row][keys[position]] = item?.stringValue ?? ""
                }
            }
            job.wholeColumn += 1
            if job.wholeColumn >= fields.count { job.phase = 12 }
        case 12:
            let finalIDs = try wholeColumnIDs(readWholeLibraryColumn("persistent ID", total: job.total), total: job.total)
            guard finalIDs == job.wholeIDs else {
                throw RemoteFailure(code: "library_changed", message: "The Music library order changed while reading its details. Refresh the library to try again.",
                                    diagnostic: ["operation": "library.verify-ids", "expectedCount": job.total, "returnedCount": finalIDs.count])
            }
            job.phase = 2
        case 0:
            job.total = try boundedCount(script("tell application id \"com.apple.Music\" to return count tracks of library playlist 1", timeout: 3))
            job.tracks.reserveCapacity(job.total)
            job.seen.reserveCapacity(job.total)
            job.phase = 1
        case 1:
            if job.total == 0 {
                job.phase = 2
            } else if !job.seeded {
                try appendLibrary(readLibraryRows(start: 1, end: 1), to: job)
                job.seeded = true
                if job.total == 1 { job.phase = 2 }
            } else if job.next < job.total {
                let end = min(job.total, job.next + job.batchSize - 1)
                let began = Date()
                let rows = try readLibraryRows(start: job.next, end: end)
                if rows.isEmpty {
                    try appendLibrary(readLibraryRows(start: job.next, end: job.next), to: job)
                    job.next += 1
                } else {
                    try appendLibrary(rows, to: job)
                    // Music sometimes excludes one endpoint. Overlap and advance by
                    // the actual response size, then read the final position directly.
                    job.next += max(1, rows.count - 1)
                }
                job.batchSize = Date().timeIntervalSince(began) > 0.8 ? 100 : 200
            } else {
                try appendLibrary(readLibraryRows(start: job.total, end: job.total), to: job)
                job.phase = 2
            }
        case 2:
            guard job.tracks.count == job.total else {
                throw RemoteFailure(code: "library_incomplete", message: "Music returned \(job.tracks.count) of \(job.total) songs. The previous complete library was kept. Refresh the library to try again.")
            }
            let result = try script("""
            tell application id "com.apple.Music"
                set totalTracks to count tracks of library playlist 1
                set playlistIDs to get persistent ID of every playlist
                set playlistNames to get name of every playlist
                return {totalTracks, playlistIDs, playlistNames}
            end tell
            """, timeout: 3, context: ["operation": "library.playlists"])
            guard result.numberOfItems == 3, try boundedCount(result.atIndex(1)) == job.total else {
                throw RemoteFailure(code: "library_changed", message: "The Music library changed during indexing. Refresh the library to try again.")
            }
            let count = descriptorColumnCount(result.atIndex(2))
            guard count <= 10000, descriptorColumnCount(result.atIndex(3)) == count else {
                throw RemoteFailure(code: "playlist_shape", message: "Music returned unreadable playlist details.")
            }
            if count > 0 {
                var seen = Set<String>()
                for row in 1...count {
                    guard let identifier = descriptorColumn(result, field: 2, row: row)?.stringValue,
                          validTrackID(identifier) else { continue }
                    let id = identifier.uppercased()
                    if id == ownedQueueID || !seen.insert(id).inserted { continue }
                    job.playlists.append(["id": id, "name": descriptorColumn(result, field: 3, row: row)?.stringValue ?? "", "trackCount": 0])
                }
            }
            job.phase = 3
        case 3:
            if job.playlistOffset >= job.playlists.count {
                job.phase = 4
            } else {
                let end = min(job.playlists.count, job.playlistOffset + 10)
                let ids = job.playlists[job.playlistOffset..<end].compactMap { $0["id"] as? String }
                let quotedIDs = ids.map { "\"" + $0 + "\"" }.joined(separator: ",")
                let result = try script("""
                tell application id "com.apple.Music"
                    set resultCounts to {}
                    set startedAt to current date
                    repeat with playlistID in {\(quotedIDs)}
                        set playlistCount to 0
                        try
                            set chosenPlaylist to first playlist whose persistent ID is (contents of playlistID)
                            set playlistCount to count tracks of chosenPlaylist
                        end try
                        set end of resultCounts to playlistCount
                        if ((current date) - startedAt) is greater than or equal to 1 then exit repeat
                    end repeat
                    return resultCounts
                end tell
                """, timeout: 3)
                let count = result.numberOfItems
                guard count > 0, count <= ids.count else {
                    throw RemoteFailure(code: "playlist_shape", message: "Music returned incomplete playlist details.")
                }
                for offset in 0..<count {
                    job.playlists[job.playlistOffset + offset]["trackCount"] = try boundedCount(result.atIndex(offset + 1), maximum: Int(Int32.max))
                }
                job.playlistOffset += count
            }
        default:
            let finalCount = try boundedCount(script("tell application id \"com.apple.Music\" to return count tracks of library playlist 1", timeout: 3))
            guard finalCount == job.total, job.tracks.count == job.total else {
                throw RemoteFailure(code: "library_changed", message: "The Music library changed during indexing. Refresh the library to try again.")
            }
            let snapshot: [String: Any] = ["version": 1, "updatedAt": Int(Date().timeIntervalSince1970), "total": job.total, "tracks": job.tracks, "playlists": job.playlists]
            try writePrivateJSON(snapshot, to: file("library-index.json"))
            try writePrivateJSON(status("ready", done: job.total, total: job.total), to: file("library-status.json"))
            invalidatePlaylistCache()
            library = nil
            return
        }
        let message: String
        if job.phase == 11 {
            message = "Reading Music library details (\(job.wholeColumn) of 9)."
        } else if job.phase == 12 {
            message = "Checking the complete Music library on MP."
        } else if job.phase == 10 {
            message = "Reading the full Music library on MP."
        } else {
            message = job.phase >= 2 ? "Reading Music playlists on MP." : "Reading the Music library on MP."
        }
        try writePrivateJSON(status("building", done: job.tracks.count, total: job.total, message: message), to: file("library-status.json"))
    }

    func readPlaylistColumn(_ field: String, job: PlaylistBuild) throws -> NSAppleEventDescriptor {
        let result = try script("""
        tell application id "com.apple.Music"
            set chosenPlaylist to first playlist whose persistent ID is "\(job.id)"
            set resultColumn to get \(field) of every track of chosenPlaylist
            return resultColumn
        end tell
        """, timeout: 2, context: ["operation": "playlist.column", "playlist": job.id, "field": field])
        let count = descriptorColumnCount(result)
        guard count == job.total, count <= 100000 else {
            throw RemoteFailure(code: "playlist_changed", message: "This playlist changed while loading. Open it again to refresh.",
                                diagnostic: ["operation": "playlist.column", "field": field, "expectedCount": job.total, "returnedCount": count])
        }
        return result
    }

    func playlistColumnIDs(_ column: NSAppleEventDescriptor, total: Int) throws -> [String] {
        var ids: [String] = []
        ids.reserveCapacity(total)
        // Duplicate entries are valid in playlists and must keep their order.
        for row in 0..<total {
            guard let id = wholeColumnItem(column, row: row)?.stringValue, validTrackID(id) else {
                throw RemoteFailure(code: "playlist_track_id", message: "A playlist song has no valid identifier.",
                                    diagnostic: ["operation": "playlist.column", "field": "persistent ID", "row": row + 1])
            }
            ids.append(id.uppercased())
        }
        return ids
    }

    func stepPlaylist(_ job: PlaylistBuild) throws {
        try requireMusicPermission()
        switch job.phase {
        case 0:
            let result = try script("""
            tell application id "com.apple.Music"
                set chosenPlaylist to first playlist whose persistent ID is "\(job.id)"
                return count tracks of chosenPlaylist
            end tell
            """, timeout: 2, context: ["operation": "playlist.count", "playlist": job.id])
            job.total = try boundedCount(result)
            job.phase = 1
        case 1:
            let ids = try playlistColumnIDs(readPlaylistColumn("persistent ID", job: job), total: job.total)
            job.trackIDs = ids
            job.tracks = ids.map { ["id": $0] }
            job.phase = 2
        case 2:
            let fields = ["persistent ID", "name", "artist", "album", "duration"]
            let keys = ["id", "name", "artist", "album", "duration"]
            let column = try readPlaylistColumn(fields[job.column], job: job)
            for row in 0..<job.total {
                let item = wholeColumnItem(column, row: row)
                if job.column == 4 {
                    job.tracks[row][keys[job.column]] = number(item)
                } else {
                    job.tracks[row][keys[job.column]] = item?.stringValue ?? ""
                }
            }
            job.column += 1
            if job.column >= fields.count { job.phase = 3 }
        case 3:
            let finalIDs = try playlistColumnIDs(readPlaylistColumn("persistent ID", job: job), total: job.total)
            guard finalIDs == job.trackIDs else {
                throw RemoteFailure(code: "playlist_changed", message: "This playlist changed while loading. Open it again to refresh.",
                                    diagnostic: ["operation": "playlist.verify-ids", "expectedCount": job.total, "returnedCount": finalIDs.count])
            }
            job.phase = 4
        default:
            guard job.trackIDs.count == job.total, job.tracks.count == job.total else {
                throw RemoteFailure(code: "playlist_incomplete", message: "Music did not return all playlist songs. Open it again to refresh.")
            }
            try writePrivateJSON(["version": 1, "playlist": job.id, "updatedAt": Int(Date().timeIntervalSince1970), "total": job.total,
                                  "trackIds": job.trackIDs, "tracks": job.tracks], to: file("playlist-tracks.json"))
            var ready = status("ready", done: job.total, total: job.total, playlistID: job.id)
            ready["metadataVersion"] = 1
            try writePrivateJSON(ready, to: file("playlist-status.json"))
            playlist = nil
            return
        }
        try writePrivateJSON(status("building", done: job.trackIDs.count, total: job.total,
                                    message: "Reading playlist details on MP.", playlistID: job.id), to: file("playlist-status.json"))
    }

    func stepAlbum(_ job: AlbumBuild) throws {
        try requireMusicPermission()
        if job.playlistID == nil {
            var cleanup = ""
            if let previous = ownedQueueID, validTrackID(previous) {
                cleanup = """
                set previousQueue to missing value
                try
                    set previousQueue to first playlist whose persistent ID is "\(previous)"
                end try
                if previousQueue is not missing value then delete previousQueue
                """
            }
            // Only the ID saved when this helper created a queue may be deleted.
            // Never delete a playlist by its display name or delete its tracks.
            let result = try script("""
            tell application id "com.apple.Music"
                \(cleanup)
                set newQueue to make new user playlist with properties {name:"MP Remote Queue"}
                return persistent ID of newQueue
            end tell
            """, timeout: 3)
            guard let identifier = result.stringValue, validTrackID(identifier) else {
                throw RemoteFailure(code: "queue_unavailable", message: "Could not create the album queue in Music.")
            }
            ownedQueueID = identifier.uppercased()
            job.playlistID = identifier.uppercased()
            try writePrivateJSON(["version": 1, "id": identifier.uppercased(), "name": "MP Remote Queue", "createdAt": Int(Date().timeIntervalSince1970)], to: file("queue.json"))
        } else if job.done < job.trackIDs.count, let identifier = job.playlistID {
            let end = min(job.trackIDs.count, job.done + 25)
            let quotedIDs = job.trackIDs[job.done..<end].map { "\"" + $0 + "\"" }.joined(separator: ",")
            let result = try script("""
            tell application id "com.apple.Music"
                set destinationPlaylist to first playlist whose persistent ID is "\(identifier)"
                set addedCount to 0
                set startedAt to current date
                repeat with trackID in {\(quotedIDs)}
                    set chosenTrack to first track of library playlist 1 whose persistent ID is (contents of trackID)
                    duplicate chosenTrack to destinationPlaylist
                    set addedCount to addedCount + 1
                    if ((current date) - startedAt) is greater than or equal to 1 then exit repeat
                end repeat
                return addedCount
            end tell
            """, timeout: 3)
            let added = try boundedCount(result, maximum: end - job.done)
            guard added > 0 else {
                throw RemoteFailure(code: "queue_incomplete", message: "Music could not add this album to the queue.")
            }
            job.done += added
        } else if let identifier = job.playlistID {
            let result = try script("""
            tell application id "com.apple.Music"
                set destinationPlaylist to first playlist whose persistent ID is "\(identifier)"
                if (count tracks of destinationPlaylist) is not \(job.trackIDs.count) then return false
                play destinationPlaylist
                return true
            end tell
            """, timeout: 3)
            guard result.booleanValue else {
                throw RemoteFailure(code: "queue_incomplete", message: "Music could not prepare every song in this album.")
            }
            queueStatus = status("ready", done: job.done, total: job.trackIDs.count, message: "Playing the album on MP.")
            try writePrivateJSON(queueStatus, to: file("queue-status.json"))
            album = nil
            return
        }
        queueStatus = status("building", done: job.done, total: job.trackIDs.count, message: "Preparing the album on MP.")
        try writePrivateJSON(queueStatus, to: file("queue-status.json"))
    }

    func failAlbum(_ job: AlbumBuild, error: Error) {
        let message = (error as? RemoteFailure)?.message ?? "Could not prepare the album on MP."
        queueStatus = status("error", done: job.done, total: job.trackIDs.count, message: message)
        try? writePrivateJSON(queueStatus, to: file("queue-status.json"))
        album = nil
    }
}

final class Bridge: NSObject, NSApplicationDelegate {
    let ipc: URL
    let requests: URL
    let responses: URL
    let musicJobs: MusicJobs
    var timer: Timer?
    var processing = false
    init(ipc: URL) {
        self.ipc = ipc
        requests = ipc.appendingPathComponent("requests", isDirectory: true)
        responses = ipc.appendingPathComponent("responses", isDirectory: true)
        musicJobs = MusicJobs(ipc: ipc)
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        timer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in self?.processOne() }
        fputs("MP Remote Bridge ready.\n", stderr)
    }
    func writeResponse(_ response: [String: Any], id: String) {
        do {
            let data = try JSONSerialization.data(withJSONObject: response, options: [.sortedKeys])
            let temporary = responses.appendingPathComponent("." + UUID().uuidString + ".tmp")
            guard FileManager.default.createFile(atPath: temporary.path, contents: data, attributes: [.posixPermissions: 0o600]) else { return }
            let final = responses.appendingPathComponent(id + ".json")
            if rename(temporary.path, final.path) != 0 { try? FileManager.default.removeItem(at: temporary) }
        } catch { fputs("MP Remote Bridge: cannot write response.\n", stderr) }
    }
    func processOne() {
        if processing { return }
        guard let files = try? FileManager.default.contentsOfDirectory(at: requests, includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey], options: [.skipsHiddenFiles]) else { return }
        for file in files.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
            guard file.pathExtension == "json",
                  let uuid = UUID(uuidString: file.deletingPathExtension().lastPathComponent),
                  let resource = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
                  resource.isRegularFile == true, resource.isSymbolicLink != true else { continue }
            let id = file.deletingPathExtension().lastPathComponent
            guard uuid.uuidString.lowercased() == id.lowercased() else { continue }
            processing = true
            defer { processing = false }
            let claimed = requests.appendingPathComponent("." + id + ".processing")
            do { try FileManager.default.moveItem(at: file, to: claimed) }
            catch { processing = false; continue }
            defer { try? FileManager.default.removeItem(at: claimed) }
            do {
                let handle = try FileHandle(forReadingFrom: claimed)
                let data = handle.readData(ofLength: 131073)
                handle.closeFile()
                guard data.count <= 131072,
                      let request = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let requestID = request["id"] as? String, requestID == id else {
                    throw RemoteFailure(code: "invalid_request", message: "The control request format is invalid.")
                }
                guard data.count <= 4096 || request["action"] as? String == "music.playAlbum" else {
                    throw RemoteFailure(code: "invalid_request", message: "The control request is too large.")
                }
                if request["expiresAt"] != nil {
                    guard let expiresAt = request["expiresAt"] as? NSNumber,
                          CFGetTypeID(expiresAt) != CFBooleanGetTypeID(),
                          expiresAt.doubleValue.isFinite else {
                        throw RemoteFailure(code: "invalid_request", message: "The control request expiration time is invalid.")
                    }
                    guard Date().timeIntervalSince1970 < expiresAt.doubleValue else {
                        throw RemoteFailure(code: "request_expired", message: "This request has expired. Please try again.")
                    }
                }
                writeResponse(try handleRequest(request), id: id)
            } catch let error as RemoteFailure {
                writeResponse(["ok": false, "error": error.code, "message": error.message], id: id)
            } catch {
                writeResponse(["ok": false, "error": "invalid_request", "message": "Could not read the control request."], id: id)
            }
            return
        }
        // A pending request always wins over metadata work. NSAppleScript stays
        // on this main thread, with no concurrent access to the Music process.
        processing = true
        defer { processing = false }
        musicJobs.step()
    }
    func handleRequest(_ request: [String: Any]) throws -> [String: Any] {
        switch request["action"] as? String {
        case "music.index.start":
            return try musicJobs.startIndex(refresh: request["refresh"] as? Bool == true)
        case "music.playlists.refresh":
            return try musicJobs.refreshPlaylists()
        case "music.playlistTracks":
            guard let identifier = request["playlist"] as? String else {
                throw RemoteFailure(code: "invalid_playlist", message: "Choose a valid playlist from Music.")
            }
            return try musicJobs.startPlaylist(identifier, refresh: request["refresh"] as? Bool == true)
        case "music.playAlbum":
            return try musicJobs.startAlbum(request)
        case "state":
            var result = try handle(request)
            result["queue"] = musicJobs.queueStatus
            return result
        case "music.playTrack", "music.playPlaylist", "music.toggle", "music.previous", "music.next":
            musicJobs.cancelAlbumForPlayback()
            return try handle(request)
        default:
            return try handle(request)
        }
    }
}

let arguments = CommandLine.arguments
guard let index = arguments.firstIndex(of: "--ipc-dir"), index + 1 < arguments.count,
      arguments[index + 1].hasPrefix("/") else {
    fputs("Usage: MPRemoteBridge --ipc-dir /absolute/private/control-ipc\n", stderr)
    exit(64)
}
let ipc = URL(fileURLWithPath: arguments[index + 1], isDirectory: true).standardizedFileURL
for directory in [ipc, ipc.appendingPathComponent("requests"), ipc.appendingPathComponent("responses")] {
    var isDirectory: ObjCBool = false
    guard FileManager.default.fileExists(atPath: directory.path, isDirectory: &isDirectory), isDirectory.boolValue,
          let attributes = try? FileManager.default.attributesOfItem(atPath: directory.path),
          (attributes[.ownerAccountID] as? NSNumber)?.uint32Value == geteuid(),
          ((attributes[.posixPermissions] as? NSNumber)?.intValue ?? 0) & 0o077 == 0 else {
        fputs("IPC directories must exist, belong to this user, and have mode0700.\n", stderr)
        exit(78)
    }
}
let application = NSApplication.shared
application.setActivationPolicy(.accessory)
let bridge = Bridge(ipc: ipc)
application.delegate = bridge
application.run()
