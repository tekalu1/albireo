// 元: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0、commit 8310b60）の desktop/computer/mac。Albireo 向けに変更を加えた（NOTICE を参照）。
// アクセシビリティ（AXUIElement）での窓の列挙・要素の一覧・直接の操作（Albireo の Desktop 向けに追加）。
// Windows の win32-uia.ps1 と同じ面（一覧の番号 n・役割・名前・矩形・actionable・fillable・expanded・empty と、
// 押す（AXPress）・入力して読み戻す（AXValue の設定と照合））を macOS の AX API で満たす。
// マウスは動かさない。Chrome.swift の Chrome 特化の操作とは別に、窓の中の一般的な要素を扱う。
#if canImport(AppKit) && canImport(ScreenCaptureKit)
import AppKit
import ApplicationServices
import CoreGraphics
import Darwin
import Foundation
import ComputerProtocol

enum Ax {
    private struct Entry {
        let element: AXUIElement
        let rawRole: String
        let name: String
        let fillable: Bool
        let action: String?
        let document: Bool
    }

    private static var items: [Entry] = []
    private static var listedWindow: Int?
    private static var listedPid: pid_t = 0

    // ---- AX の属性を読む ----------------------------------------------------------------------

    private static func axValue(_ element: AXUIElement, _ attr: String) -> CFTypeRef? {
        var ref: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attr as CFString, &ref) == .success else { return nil }
        return ref
    }

    private static func string(_ element: AXUIElement, _ attr: String) -> String? {
        guard let val = axValue(element, attr) else { return nil }
        if let s = val as? String { return s }
        if let n = val as? NSNumber { return n.stringValue }
        return nil
    }

    private static func bool(_ element: AXUIElement, _ attr: String) -> Bool? {
        guard let val = axValue(element, attr) else { return nil }
        if let n = val as? NSNumber { return n.boolValue }
        return val as? Bool
    }

    private static func int(_ element: AXUIElement, _ attr: String) -> Int? {
        guard let val = axValue(element, attr) else { return nil }
        if let n = val as? NSNumber { return n.intValue }
        if let s = val as? String { return Int(s) }
        return nil
    }

    private static func point(_ element: AXUIElement, _ attr: String) -> CGPoint? {
        guard let val = axValue(element, attr), CFGetTypeID(val) == AXValueGetTypeID() else { return nil }
        var pt = CGPoint.zero
        guard AXValueGetValue(val as! AXValue, .cgPoint, &pt) else { return nil }
        return pt
    }

    private static func size(_ element: AXUIElement, _ attr: String) -> CGSize? {
        guard let val = axValue(element, attr), CFGetTypeID(val) == AXValueGetTypeID() else { return nil }
        var sz = CGSize.zero
        guard AXValueGetValue(val as! AXValue, .cgSize, &sz) else { return nil }
        return sz
    }

    private static func children(_ element: AXUIElement, _ attr: String = kAXChildrenAttribute as String) -> [AXUIElement] {
        guard let val = axValue(element, attr), let list = val as? [AXUIElement] else { return [] }
        return list
    }

    private static func element(_ element: AXUIElement, _ attr: String) -> AXUIElement? {
        guard let val = axValue(element, attr), CFGetTypeID(val) == AXUIElementGetTypeID() else { return nil }
        return (val as! AXUIElement)
    }

    private static func actionNames(_ element: AXUIElement) -> [String] {
        var names: CFArray?
        guard AXUIElementCopyActionNames(element, &names) == .success, let list = names as? [Any] else { return [] }
        return list.compactMap { $0 as? String }
    }

    private static func frame(_ element: AXUIElement) -> CGRect? {
        guard let p = point(element, kAXPositionAttribute as String), let s = size(element, kAXSizeAttribute as String) else { return nil }
        return CGRect(origin: p, size: s)
    }

    private static func intersects(_ a: CGRect, _ b: CGRect) -> Bool {
        let x = max(a.origin.x, b.origin.x), y = max(a.origin.y, b.origin.y)
        let right = min(a.origin.x + a.size.width, b.origin.x + b.size.width)
        let bottom = min(a.origin.y + a.size.height, b.origin.y + b.size.height)
        return right > x && bottom > y
    }

    // ---- 窓の一覧 ------------------------------------------------------------------------------

    private static func axWindows(pid: pid_t) -> [AXUIElement] {
        let app = AXUIElementCreateApplication(pid)
        var list = children(app, kAXWindowsAttribute as String)
        if let focused = element(app, kAXFocusedWindowAttribute as String), !list.contains(where: { CFEqual($0, focused) }) {
            list.insert(focused, at: 0)
        }
        return list
    }

    private static func frameMatches(_ element: AXUIElement, _ bounds: CGRect) -> Bool {
        guard let f = frame(element) else { return false }
        return frameMatches(f, bounds)
    }

    private static func frameMatches(_ frame: CGRect, _ bounds: CGRect) -> Bool {
        return abs(frame.origin.x - bounds.origin.x) <= 2 && abs(frame.origin.y - bounds.origin.y) <= 2 &&
            abs(frame.size.width - bounds.size.width) <= 2 && abs(frame.size.height - bounds.size.height) <= 2
    }

    private static func onScreenWindow(id: Int, pid: pid_t? = nil) -> (entry: [String: Any], bounds: CGRect)? {
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        for win in list {
            guard (win[kCGWindowNumber as String] as? NSNumber)?.intValue == id else { continue }
            if let pid, (win[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value != pid { return nil }
            let layer = (win[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
            if layer != 0 { return nil }
            guard let boundsDict = win[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: boundsDict as CFDictionary),
                  bounds.width >= 1, bounds.height >= 1 else { return nil }
            return (win, bounds)
        }
        return nil
    }

    private static func cgWindowId(for element: AXUIElement, pid: pid_t) -> Int? {
        if let exact = int(element, "AXWindowNumber") { return exact }
        guard let elementFrame = frame(element),
              let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        let matches = list.filter { win in
            guard (win[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
                  let boundsDict = win[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: boundsDict as CFDictionary) else { return false }
            return frameMatches(elementFrame, bounds)
        }
        let numberOf: ([String: Any]) -> Int? = { win in
            (win[kCGWindowNumber as String] as? NSNumber)?.intValue
        }
        if matches.count == 1, let id = numberOf(matches[0]) { return id }
        if let title = string(element, kAXTitleAttribute as String), !title.isEmpty {
            let named = matches.filter { ($0[kCGWindowName as String] as? String) == title }
            if named.count == 1, let id = numberOf(named[0]) { return id }
        }
        return nil
    }

    /** 窓の一覧。id は CGWindowID。題は CGWindowList の名前（画面収録の許可が要る）が無ければ AX の題で補う */
    static func windows(_ args: [String: Any]) throws -> [String: Any] {
        try Permissions.requireAccessibility()
        let excludePid = pid_t(intValue(args["excludePid"]) ?? Int(getppid()))
        let excludeBundleId = args["excludeBundleId"] as? String
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return ["windows": []]
        }
        var out: [[String: Any]] = []
        var axCache: [pid_t: [AXUIElement]] = [:]
        for win in list {
            let layer = (win[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
            if layer != 0 { continue }
            let alpha = (win[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1
            if alpha <= 0 { continue }
            let pid = (win[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value ?? 0
            if pid <= 0 || pid == excludePid { continue }
            guard let number = (win[kCGWindowNumber as String] as? NSNumber)?.intValue else { continue }
            guard let boundsDict = win[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: boundsDict as CFDictionary),
                  bounds.width >= 1, bounds.height >= 1 else { continue }
            let app = Apps.info(pid: pid)
            if let bid = app?["bundleId"] as? String, let exclude = excludeBundleId, !exclude.isEmpty,
               bid == exclude || bid.hasPrefix(exclude + ".") { continue }
            var title = (win[kCGWindowName as String] as? String) ?? ""
            if title.isEmpty {
                if axCache[pid] == nil { axCache[pid] = axWindows(pid: pid) }
                if let hit = axCache[pid]?.first(where: { frameMatches($0, bounds) }) {
                    title = string(hit, kAXTitleAttribute as String) ?? ""
                }
            }
            if title.isEmpty { continue }
            let owner = (win[kCGWindowOwnerName as String] as? String) ?? ""
            let appName = (app?["name"] as? String) ?? owner
            var entry: [String: Any] = [
                "id": number, "pid": Int(pid), "title": title, "app": appName,
                "x": Double(bounds.origin.x), "y": Double(bounds.origin.y),
                "width": Double(bounds.width), "height": Double(bounds.height),
            ]
            if let bid = app?["bundleId"] as? String { entry["bundleId"] = bid }
            out.append(entry)
        }
        return ["windows": out]
    }

    /** { pid, x, y, width, height }。アプリの最初の窓を、大きさを保ったまま指定ディスプレイの中央へ動かす。幅・高さは 1 未満にしない */
    static func moveWindowToDisplay(_ args: [String: Any]) throws -> [String: Any] {
        try Permissions.requireAccessibility()
        guard let pidRaw = intValue(args["pid"]), let x = doubleValue(args["x"]), let y = doubleValue(args["y"]),
              let dw = doubleValue(args["width"]), let dh = doubleValue(args["height"]), dw > 0, dh > 0 else {
            throw HelperError(.failed, "pid and display bounds are required")
        }
        let app = AXUIElementCreateApplication(pid_t(pidRaw))
        let list = children(app, kAXWindowsAttribute as String)
        guard let win = element(app, kAXFocusedWindowAttribute as String) ?? list.first else { throw HelperError(.notFound, "no window") }
        _ = AXUIElementSetAttributeValue(win, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
        let current = frame(win) ?? CGRect(x: x, y: y, width: dw, height: dh)
        let width = min(max(1, Double(current.size.width)), dw)
        let height = min(max(1, Double(current.size.height)), dh)
        let nx = x + max(0, (dw - width) / 2), ny = y + max(0, (dh - height) / 2)
        var sz = CGSize(width: width, height: height)
        if let sv = AXValueCreate(.cgSize, &sz) { _ = AXUIElementSetAttributeValue(win, kAXSizeAttribute as CFString, sv) }
        var pt = CGPoint(x: nx, y: ny)
        guard let pv = AXValueCreate(.cgPoint, &pt) else { throw HelperError(.failed, "position value") }
        guard AXUIElementSetAttributeValue(win, kAXPositionAttribute as CFString, pv) == .success else { throw HelperError(.failed, "move failed") }
        return ["moved": true, "x": nx, "y": ny, "width": width, "height": height]
    }

    /** 窓の今の位置と大きさ（撮影と静止の比較に使う）。画面に無い・最小化・別のプロセスなら notFound */
    static func windowRect(_ args: [String: Any]) throws -> [String: Any] {
        guard let id = intValue(args["id"]), let pid = intValue(args["pid"]) else {
            throw HelperError(.failed, "id and pid are required")
        }
        guard let hit = onScreenWindow(id: id, pid: pid_t(pid)) else {
            throw HelperError(.notFound, "window \(id) is not on screen")
        }
        let b = hit.bounds
        return ["x": Double(b.origin.x), "y": Double(b.origin.y), "width": Double(b.width), "height": Double(b.height)]
    }

    private static func axWindow(id: Int, pid: pid_t) throws -> AXUIElement {
        var windows = axWindows(pid: pid)
        // シート（保存の確認など）はアプリの AXWindows に載らず、親の窓の子にあることが多い
        for w in windows {
            for child in children(w) {
                let role = string(child, kAXRoleAttribute as String) ?? ""
                if (role == "AXSheet" || role == "AXDialog") && !windows.contains(where: { CFEqual($0, child) }) {
                    windows.append(child)
                }
            }
        }
        // CGWindowID が正確に当たるなら、しまわれた・隠れた窓でも戻して前に出せるように AX だけで選ぶ
        if let exact = windows.first(where: { cgWindowId(for: $0, pid: pid) == id }) { return exact }
        guard let hit = onScreenWindow(id: id, pid: pid) else {
            throw HelperError(.notFound, "window \(id) is not on screen")
        }
        let matches = windows.filter { frameMatches($0, hit.bounds) }
        if matches.count == 1 { return matches[0] }
        if let title = hit.entry[kCGWindowName as String] as? String, !title.isEmpty {
            if let named = matches.first(where: { string($0, kAXTitleAttribute as String) == title }) { return named }
            if let named = windows.first(where: { string($0, kAXTitleAttribute as String) == title }) { return named }
        }
        if let first = matches.first { return first }
        throw HelperError(.notFound, "window \(id) has no accessible window")
    }

    private static func isWithin(_ node: AXUIElement, ancestor: AXUIElement) -> Bool {
        var current: AXUIElement? = node
        for _ in 0..<32 {
            guard let now = current else { return false }
            if CFEqual(now, ancestor) { return true }
            current = element(now, kAXParentAttribute as String)
        }
        return false
    }

    private static func acceptsKeyboard(_ focused: AXUIElement, target: AXUIElement) -> Bool {
        if CFEqual(focused, target) { return true }
        let role = string(focused, kAXRoleAttribute as String) ?? ""
        let subrole = string(focused, kAXSubroleAttribute as String) ?? ""
        if role == "AXSheet" {
            if isWithin(focused, ancestor: target) { return true }
            if let owner = element(focused, "AXWindow"), CFEqual(owner, target) { return true }
            return false
        }
        return role == "AXDialog" || role == "AXSystemDialog" ||
            subrole == "AXDialog" || subrole == "AXSystemDialog" || subrole == "AXApplicationAlertDialog"
    }

    private static func keyboardCandidate(for target: AXUIElement, pid: pid_t) -> AXUIElement {
        let app = AXUIElementCreateApplication(pid)
        if let focused = element(app, kAXFocusedWindowAttribute as String), !CFEqual(focused, target), acceptsKeyboard(focused, target: target) { return focused }
        for child in children(target) where acceptsKeyboard(child, target: target) { return child }
        for window in axWindows(pid: pid) where !CFEqual(window, target) && acceptsKeyboard(window, target: target) { return window }
        return target
    }

    /** 指定した窓か、その窓に付いたシート・同じアプリのダイアログが、そのアプリの中でキー入力を受ける前面の窓か。受ける窓も返す */
    static func isFocusedWindow(_ args: [String: Any]) throws -> [String: Any] {
        try Permissions.requireAccessibility()
        guard let id = intValue(args["id"]), let pid = intValue(args["pid"]) else {
            throw HelperError(.failed, "id and pid are required")
        }
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid_t(pid) else { return ["focused": false] }
        let window = try axWindow(id: id, pid: pid_t(pid))
        let app = AXUIElementCreateApplication(pid_t(pid))
        guard let focused = element(app, kAXFocusedWindowAttribute as String), acceptsKeyboard(focused, target: window) else { return ["focused": false] }
        var receiver: [String: Any] = [:]
        if let receiverId = cgWindowId(for: focused, pid: pid_t(pid)) { receiver["id"] = receiverId }
        else if CFEqual(focused, window) { receiver["id"] = id }
        guard receiver["id"] != nil else { return ["focused": false] }
        if let title = string(focused, kAXTitleAttribute as String), !title.isEmpty { receiver["title"] = title }
        return ["focused": true, "window": receiver]
    }

    /** 指定した窓を前面に出し、アプリの前面化と窓の焦点を AX で確かめる。対象の窓にダイアログがあればそちらを出す。出せなければ失敗 */
    static func activateWindow(_ args: [String: Any]) throws -> [String: Any] {
        try Permissions.requireAccessibility()
        guard let id = intValue(args["id"]), let pid = intValue(args["pid"]) else {
            throw HelperError(.failed, "id and pid are required")
        }
        let target = try axWindow(id: id, pid: pid_t(pid))
        let window = keyboardCandidate(for: target, pid: pid_t(pid))
        guard let running = NSRunningApplication(processIdentifier: pid_t(pid)) else {
            throw HelperError(.notFound, "process is not running")
        }
        _ = AXUIElementSetAttributeValue(target, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
        _ = running.unhide()
        guard running.activate() else { throw HelperError(.failed, "activate failed") }
        _ = AXUIElementPerformAction(window, "AXRaise" as CFString)
        _ = AXUIElementSetAttributeValue(window, kAXMainAttribute as CFString, kCFBooleanTrue)
        _ = AXUIElementSetAttributeValue(window, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        func focusedNow() -> Bool {
            guard let data = try? isFocusedWindow(args) else { return false }
            return (data["focused"] as? Bool) == true
        }
        let deadline = Date().addingTimeInterval(1.5)
        while Date() < deadline {
            if focusedNow() { return ["activated": true] }
            _ = RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.05))
        }
        return ["activated": focusedNow()]
    }

    /** 前面アプリの今の焦点の窓（番号と題。結果の文に実際の送り先を載せるため） */
    static func focusedWindow(_ args: [String: Any]) throws -> [String: Any] {
        try Permissions.requireAccessibility()
        guard let pid = intValue(args["pid"]) else { throw HelperError(.failed, "pid is required") }
        let app = AXUIElementCreateApplication(pid_t(pid))
        guard let focused = element(app, kAXFocusedWindowAttribute as String) else { return [:] }
        var out: [String: Any] = [:]
        if let rect = frame(focused) {
            out["center"] = ["x": Int(rect.midX.rounded()), "y": Int(rect.midY.rounded())]
        }
        if let id = cgWindowId(for: focused, pid: pid_t(pid)) { out["id"] = id }
        if let title = string(focused, kAXTitleAttribute as String), !title.isEmpty { out["title"] = title }
        return ["window": out]
    }

    // ---- 要素の一覧 ----------------------------------------------------------------------------

    private static func elementName(_ el: AXUIElement, rawRole: String, fillable: Bool) -> String {
        if let t = string(el, kAXTitleAttribute as String), !t.isEmpty { return t }
        if let d = string(el, kAXDescriptionAttribute as String), !d.isEmpty { return d }
        if fillable {
            if let p = string(el, "AXPlaceholderValue"), !p.isEmpty { return p }
            return ""
        }
        switch rawRole {
        case "AXStaticText", "AXLink", "AXHeading", "AXImage", "AXCell", "AXMenuItem", "AXMenuBarItem",
             "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXComboBox", "AXTab", "AXSlider":
            if let v = string(el, kAXValueAttribute as String), !v.isEmpty { return v }
        default: break
        }
        return ""
    }

    /** 窓の中の直接操作できる要素を、見える順に番号 n（1 から）を付けて返す。Windows の list と同じ形 */
    static func elements(_ args: [String: Any]) throws -> [String: Any] {
        try Permissions.requireAccessibility()
        guard let id = intValue(args["id"]), let pid = intValue(args["pid"]) else {
            throw HelperError(.failed, "id and pid are required")
        }
        let window = try axWindow(id: id, pid: pid_t(pid))
        guard let windowFrame = frame(window) else { throw HelperError(.notFound, "window \(id) has no frame") }
        var list: [[String: Any]] = []
        var entries: [Entry] = []
        var stack: [(AXUIElement, Int, Bool)] = children(window).reversed().map { ($0, 0, false) }
        var visited = 0
        while let top = stack.popLast() {
            let (el, depth, attached) = top
            if entries.count >= 512 || visited >= 6000 { break }
            visited += 1
            let rawRole = string(el, kAXRoleAttribute as String) ?? ""
            if rawRole.isEmpty { continue }
            // 窓の飾り（閉じる・最小化・全画面のボタン）は一覧に入れない
            if rawRole == "AXTitleBar" { continue }
            let subrole = string(el, kAXSubroleAttribute as String) ?? ""
            if ["AXCloseButton", "AXMinimizeButton", "AXZoomButton", "AXFullScreenButton"].contains(subrole) { continue }
            if bool(el, kAXEnabledAttribute as String) == false { continue }
            let inDialog = attached || rawRole == "AXSheet" || rawRole == "AXDialog" || subrole == "AXDialog" || subrole == "AXSystemDialog"
            if depth < 40 {
                for kid in children(el).reversed() { stack.append((kid, depth + 1, inDialog)) }
            }
            if rawRole == "AXWindow" || rawRole == "AXApplication" || rawRole == "AXMenuBar" { continue }
            if subrole == "AXSecureTextField" || rawRole == "AXSecureTextField" { continue }
            guard let f = frame(el) else { continue }
            let w = Int(f.size.width.rounded()), h = Int(f.size.height.rounded())
            if w < 1 || h < 1 { continue }
            let rect = CGRect(x: f.origin.x.rounded(), y: f.origin.y.rounded(), width: Double(w), height: Double(h))
            // 窓の外・スクロールで隠れている要素は出さない（ダイアログの中は窓の枠に収まらないことがあるので除く）
            if !inDialog && !intersects(rect, windowFrame) { continue }
            var fillable = false
            if ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"].contains(rawRole) {
                var settable = DarwinBoolean(false)
                if AXUIElementIsAttributeSettable(el, kAXValueAttribute as CFString, &settable) == .success, settable.boolValue {
                    fillable = true
                }
            }
            let actions = actionNames(el)
            let press = ["AXPress", "AXPick", "AXOpen"].first { actions.contains($0) }
            let actionable = press != nil
            if !actionable && !fillable { continue }
            let name = elementName(el, rawRole: rawRole, fillable: fillable)
            if name.isEmpty && !fillable { continue }
            let role = rawRole.hasPrefix("AX") ? String(rawRole.dropFirst(2)) : rawRole
            var entry: [String: Any] = [
                "n": entries.count + 1,
                "role": role,
                "name": String(name.prefix(1000)),
                "rect": ["x": rect.origin.x, "y": rect.origin.y, "w": rect.size.width, "h": rect.size.height],
                "actionable": actionable,
                "fillable": fillable,
            ]
            if fillable {
                entry["empty"] = (string(el, kAXValueAttribute as String) ?? "").isEmpty
            }
            if let expanded = bool(el, "AXExpanded") { entry["expanded"] = expanded }
            entries.append(Entry(element: el, rawRole: rawRole, name: name, fillable: fillable, action: press, document: rawRole == "AXTextArea"))
            list.append(entry)
        }
        items = entries
        listedWindow = id
        listedPid = pid_t(pid)
        return ["list": list]
    }

    // ---- 要素を押す・入力する ------------------------------------------------------------------

    private static func menuLabels(_ element: AXUIElement) -> [String] {
        var labels: [String] = []
        func visit(_ el: AXUIElement, _ depth: Int) {
            if depth > 4 || labels.count >= 80 { return }
            let role = string(el, kAXRoleAttribute as String) ?? ""
            if role == "AXMenuItem" {
                if let t = string(el, kAXTitleAttribute as String), !t.isEmpty { labels.append(t) }
                return
            }
            if ["AXMenu", "AXMenuBarItem", "AXPopUpButton", "AXMenuButton"].contains(role) {
                for child in children(el) { visit(child, depth + 1) }
            }
        }
        visit(element, 0)
        return labels
    }

    private static func normalized(_ value: String) -> String {
        value.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
    }

    /** op: click（actionable を AX の操作で押す）か fill（AXValue に書いて読み戻して照合する）。Windows の act と同じ結果の形 */
    static func act(_ args: [String: Any]) throws -> [String: Any] {
        try Permissions.requireAccessibility()
        guard let id = intValue(args["id"]), let pid = intValue(args["pid"]), let n = intValue(args["n"]), n >= 1 else {
            throw HelperError(.failed, "id, pid and n are required")
        }
        guard listedWindow == id, listedPid == pid_t(pid), n <= items.count else {
            throw HelperError(.failed, "stale")
        }
        let item = items[n - 1]
        let el = item.element
        guard let rawRole = string(el, kAXRoleAttribute as String), rawRole == item.rawRole else {
            throw HelperError(.failed, "stale")
        }
        if bool(el, kAXEnabledAttribute as String) == false { throw HelperError(.failed, "stale") }
        let currentName = elementName(el, rawRole: rawRole, fillable: item.fillable)
        if !item.name.isEmpty && currentName != item.name { throw HelperError(.failed, "stale") }

        let op = args["op"] as? String ?? "click"
        if op == "click" {
            guard let action = item.action else { throw HelperError(.failed, "not actionable") }
            let error = AXUIElementPerformAction(el, action as CFString)
            guard error == .success else {
                throw HelperError(.failed, "AX action \(action) failed (\(error.rawValue))")
            }
            if ["AXMenuBarItem", "AXPopUpButton", "AXMenuButton"].contains(item.rawRole) {
                var labels: [String] = []
                for i in 0..<8 {
                    labels = menuLabels(el)
                    if !labels.isEmpty { break }
                    if i < 7 { usleep(50_000) }
                }
                return ["menu": labels]
            }
            return [:]
        }
        if op == "fill" {
            guard item.fillable else { throw HelperError(.failed, "not fillable") }
            let text = args["text"] as? String ?? ""
            if text.contains("\u{0}") { throw HelperError(.failed, "text contains NUL") }
            let mode = args["mode"] as? String
            // Windows と同じ既定: 文書（複数行の欄）は追記、それ以外は置き換え
            let append = mode == "append" || mode == "newLine" || (mode == nil && item.document)
            let before = append ? (string(el, kAXValueAttribute as String) ?? "") : ""
            var body = text
            if mode == "newLine" && !before.isEmpty && !before.hasSuffix("\n") && !body.hasPrefix("\n") {
                body = "\n" + body
            }
            let expected = before + body
            let first = AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, expected as CFString)
            if first != .success {
                // フォーカスが無いと AXValue を書けないアプリがある
                _ = AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                let retry = AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, expected as CFString)
                if retry != .success {
                    throw HelperError(.failed, "AX set value failed (\(first.rawValue))")
                }
            }
            var matched = false
            let want = normalized(expected)
            for i in 0..<6 {
                if i > 0 { usleep(40_000) }
                let actual = normalized(string(el, kAXValueAttribute as String) ?? "")
                if actual == want { matched = true; break }
            }
            return ["matched": matched, "appended": append && !before.isEmpty]
        }
        throw HelperError(.failed, "unknown op: \(op)")
    }
}
#endif
