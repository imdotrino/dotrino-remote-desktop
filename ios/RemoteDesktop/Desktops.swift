import DotrinoNative
import DotrinoNativeWebRTC
import Foundation

/// A machine of the account running the remote desktop agent, as the list shows it.
struct Machine: Hashable, Identifiable {
    let pubkey: String
    let label: String
    var id: String { pubkey }
    /// `AB12-CD34`: the id `dotrino-vault members` shows for it.
    var keyId: String { (try? Delegation.keyLabel(pubkey)) ?? "" }
}

/// What a desktop screen needs from its session. A protocol so the screen runs without a network
/// (the `-demo` scene) and the protocol can be tested.
protocol Channel: AnyObject {
    func send(_ payload: JSON) throws
    @discardableResult func onMessage(_ l: @escaping (JSON) -> Void) -> () -> Void
    @discardableResult func onError(_ l: @escaping (Error) -> Void) -> () -> Void
    func close()
}

extension RemoteAgent.Session: Channel {
    func onError(_ l: @escaping (Error) -> Void) -> () -> Void { onError { (e: RemoteAgent.RemoteAgentError) in l(e) } }
}

/// The remote desktop of this process: ONE per app. The phone's profile, one connection to the
/// proxy identified as it, and the sessions with the machines. Identity, transport and the agent
/// session are dotrino-native's (`Profile`, `ProxyConnection`, `RemoteAgent`), the same as the
/// Terminal app (`Consoles.swift`); the PWA does it with `@dotrino/remote-agent/client`.
@MainActor
final class Desktops: ObservableObject {
    static let shared = Desktops()
    /// What the agent answers when asked what it is (agent/link.js `LABEL`).
    static let kind = "remote-desktop-agent"
    static let defaultProxy = "wss://proxy.dotrino.com"

    struct BootError: Error, CustomStringConvertible { let description: String; let code: String }

    @Published private(set) var profile: Profile?
    /// The connection to the proxy: `online`, `connecting`, `offline`.
    @Published private(set) var link = "connecting"
    /// DEBUG demo: the desktop screen fed by a scene drawn by hand, with no profile nor network.
    private(set) var demo = false

    private var conn: ProxyConnection?
    private var connecting: Task<ProxyConnection, Error>?
    /// Who wants to know that the connection dropped (the open desktop reconnects).
    private var lostListeners: [UUID: () -> Void] = [:]

    /// The phone's profile. Throws `BootError`: `no-profile`, `no-profile-keys`, `no-vault`.
    func boot() throws -> Profile {
        if let profile { return profile }
        let p: Profile
        do { p = try Profile.fromPhone() } catch let e as Profile.ProfileError { throw BootError(description: e.description, code: e.code) }
        // Without a vault there is no record that names the other machines: nothing to connect to.
        if p.vault == nil { throw BootError(description: "this profile is not linked to a vault", code: "no-vault") }
        profile = p
        return p
    }

    /// The profile changed (another account): start over.
    func forget() {
        profile = nil
        conn?.close(); conn = nil
    }

    func startDemo() { demo = true; link = "online" }

    @discardableResult func onLost(_ l: @escaping () -> Void) -> () -> Void {
        let id = UUID(); lostListeners[id] = l
        return { [weak self] in self?.lostListeners[id] = nil }
    }

    /// The connection, identified as the profile. One at a time: two callers wait for the same.
    func connection() async throws -> ProxyConnection {
        if let conn { return conn }
        if let connecting { return try await connecting.value }
        guard let p = profile else { throw BootError(description: "no profile", code: "no-profile") }
        let task = Task<ProxyConnection, Error> { @MainActor in
            link = "connecting"
            let c = try ProxyConnection(p.vault?.proxy ?? Self.defaultProxy, app: "remote-desktop")
            // The most direct road first (CLAUDE.md, 2026-09-03): the scene and the video go by
            // WebRTC (direct, or through TURN) as soon as the channel opens; the proxy is the last
            // resort. The agent only sends full-quality video over a direct road.
            c.useDirect(WebRTCDirect())
            do {
                _ = try await c.connect()
                try await c.identifyAs(p.publickey) { try p.signData($0) }
            } catch { c.close(); link = "offline"; throw error }
            // The TURN and the mailbox are the profile's (its vault's `transport` drawer), as in Terminal.
            c.enableTurn(profile: p) { what, e in print("remote-desktop: turn: \(what) \(e.map { "\($0)" } ?? "")") }
            link = "online"
            DotrinoNetwork.register(c)
            Task { @MainActor in
                _ = await c.awaitClosed()
                DotrinoNetwork.unregister(c)
                if self.conn === c { self.conn = nil }
                self.link = "offline"
                for l in Array(self.lostListeners.values) { l() }
            }
            return c
        }
        connecting = task
        defer { connecting = nil }
        let c = try await task.value
        conn = c
        return c
    }

    /// The machines of the account that answer as a remote desktop agent: key → online.
    func machines() async throws -> [Machine] {
        guard let p = profile else { throw BootError(description: "no profile", code: "no-profile") }
        let candidates = RemoteAgent.candidates(p)
        let found = try await RemoteAgent.probe(try await connection(), candidates.map(\.0))
        return candidates.filter { (found[$0.0] ?? nil) == Self.kind }
            .map { Machine(pubkey: $0.0, label: ($0.1?.isEmpty == false ? $0.1! : (try? Delegation.keyLabel($0.0)) ?? "")) }
            .sorted { $0.label.lowercased() < $1.label.lowercased() }
    }

    /// A session with `machine`. If its paper names a record newer than the phone's (the vault
    /// changed it), the phone catches up from the vault once and keeps it for every app.
    func openSession(_ machine: Machine) async throws -> RemoteAgent.Session {
        guard let p = profile else { throw BootError(description: "no profile", code: "no-profile") }
        let c = try await connection()
        return try await RemoteAgent.open(p, c, machine.pubkey, catchUp: { @MainActor in
            let next = try await ActaSync.catchUp(p, c)
            self.profile = next
            return next
        })
    }
}
