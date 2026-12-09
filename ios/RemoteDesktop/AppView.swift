import DotrinoNative
import DotrinoNativeUI
import SwiftUI

/// The app: your desktops and, from there, the desktop of one machine. The same screens as
/// `/desktops` of the PWA (an administrative screen, §5.1: no presentation, no documentation; the
/// «what is this» lives in the PWA's home and in the wiki).
struct AppView: View {
    @ObservedObject private var desktops = Desktops.shared
    @ObservedObject private var lang = DotrinoLang.shared
    @State private var problem: Problem?
    @State private var machines: [Machine]?
    @State private var online: Set<String> = []
    @State private var machinesError: String?
    @State private var active: DesktopController?
    @State private var web: URL?
    @State private var poll: Task<Void, Never>?

    struct Problem: Equatable { let text: String; let profileActions: Bool; let vaultAction: Bool }

    private var linkText: String? {
        guard active == nil, desktops.profile != nil, desktops.link != "online" else { return nil }
        return desktops.link == "connecting" ? t("link.connecting") : t("link.offline")
    }

    var body: some View {
        VStack(spacing: 0) {
            DotrinoTopbar(repo: "imdotrino/dotrino-remote-desktop", brand: .init(name: brandName, image: Image("Brand")),
                          profile: desktops.profile.map { .init(name: $0.name, key: $0.avatarSeed, avatar: $0.avatar) },
                          onProfileChanged: { leave(); desktops.forget(); boot() })
            Group {
                if let active {
                    DesktopScreen(controller: active, back: { leave(); loadMachines() })
                } else if let problem {
                    ProblemView(problem: problem, open: { web = $0 }, retry: { desktops.forget(); boot() })
                } else {
                    MachinesView(machines: machines, online: online, error: machinesError, enter: enter, refresh: loadMachines, howTo: openWiki)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay(alignment: .top) {
                if let text = linkText { StatusPill(text: text) }
            }
        }
        .background(Palette.bg.ignoresSafeArea())
        .sheet(item: Binding(get: { web.map(IdentURL.init) }, set: { web = $0?.url })) { u in
            DotrinoWebSheet(url: u.url) { web = nil; desktops.forget(); boot() }
        }
        .onAppear { if desktops.profile == nil { boot() } }
        .onChange(of: lang.code) { _ in active?.relabel() }
    }

    private var brandName: String { lang.code == "en" ? "Remote desktop" : "Escritorio remoto" }

    private struct IdentURL: Identifiable { let url: URL; var id: String { url.absoluteString } }

    private func boot() {
        problem = nil
        if desktops.demo {
            let c = DesktopController(machine: nil, demo: true)
            active = c
            c.start()
            return
        }
        do {
            _ = try desktops.boot()
            loadMachines()
        } catch let e as Desktops.BootError {
            switch e.code {
            case "no-profile", "no-profile-keys": problem = Problem(text: t("boot.noProfile"), profileActions: true, vaultAction: false)
            case "no-vault": problem = Problem(text: t("boot.noVault"), profileActions: false, vaultAction: true)
            default: problem = Problem(text: e.description, profileActions: false, vaultAction: false)
            }
        } catch {
            problem = Problem(text: "\(error)", profileActions: false, vaultAction: false)
        }
    }

    /// The machines with the desktop agent on (each is asked what it is), and again every 30 s:
    /// one that was seen stays in the list, with its dot saying whether it answers now.
    private func loadMachines() {
        machinesError = nil
        poll?.cancel()
        poll = Task { @MainActor in
            while !Task.isCancelled {
                do {
                    let found = try await desktops.machines()
                    var all = machines ?? []
                    for m in found where !all.contains(m) { all.append(m) }
                    machines = all.sorted { $0.label.lowercased() < $1.label.lowercased() }
                    online = Set(found.map(\.pubkey))
                    machinesError = nil
                } catch {
                    if machines == nil { machines = [] }
                    online = []
                    machinesError = t("machines.error", errorText(error))
                }
                try? await Task.sleep(nanoseconds: 30_000_000_000)
            }
        }
    }

    private func enter(_ m: Machine) {
        poll?.cancel(); poll = nil
        let c = DesktopController(machine: m)
        active = c
        c.start()
    }

    private func leave() {
        active?.stop()
        active = nil
    }

    private func openWiki() {
        let base = lang.code == "en" ? "https://wiki.dotrino.com/en" : "https://wiki.dotrino.com"
        if let u = URL(string: "\(base)/herramientas/escritorio-remoto/") { UIApplication.shared.open(u) }
    }
}

struct StatusPill: View {
    let text: String
    var body: some View {
        Text(text).font(.footnote).foregroundColor(Palette.text).multilineTextAlignment(.center)
            .padding(.horizontal, 14).padding(.vertical, 7)
            .background(RoundedRectangle(cornerRadius: 14).fill(Palette.surface2))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Palette.line, lineWidth: 1))
            .padding(.top, 8).padding(.horizontal, 24)
            .accessibilityIdentifier("status")
    }
}

private struct ProblemView: View {
    let problem: AppView.Problem
    let open: (URL) -> Void
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            Text(problem.text).font(.body).foregroundColor(Palette.textDim).multilineTextAlignment(.center)
            if problem.profileActions {
                Pill(t("boot.create"), filled: true) { open(DotrinoTopbarURLs.create) }.accessibilityIdentifier("create-profile")
                Pill(t("boot.adopt")) { open(DotrinoTopbarURLs.adopt) }.accessibilityIdentifier("adopt-profile")
            }
            if problem.vaultAction { Pill(t("boot.connectVault"), filled: true) { open(DotrinoTopbarURLs.adopt) }.accessibilityIdentifier("connect-vault") }
            Pill(t("boot.retry"), filled: !problem.profileActions && !problem.vaultAction, action: retry).accessibilityIdentifier("recheck")
        }
        .padding(32)
    }
}

private struct MachinesView: View {
    let machines: [Machine]?
    let online: Set<String>
    let error: String?
    let enter: (Machine) -> Void
    let refresh: () -> Void
    let howTo: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(t("machines.title")).font(.title3.bold()).foregroundColor(Palette.text)
                if let machines {
                    if let error { Text(error).foregroundColor(Palette.textDim).accessibilityIdentifier("machines-status") }
                    if machines.isEmpty {
                        if error == nil { Text(t("machines.none")).foregroundColor(Palette.textDim).accessibilityIdentifier("machines-status") }
                        Pill(t("machines.howto"), action: howTo).accessibilityIdentifier("howto")
                    } else {
                        ForEach(machines) { m in
                            let on = online.contains(m.pubkey)
                            Button { enter(m) } label: {
                                HStack(spacing: 12) {
                                    Circle().fill(on ? Palette.ok : Palette.textFaint).frame(width: 10, height: 10)
                                        .accessibilityLabel(on ? t("machine.online") : t("machine.offline"))
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(m.label).font(.headline).foregroundColor(Palette.text)
                                        Text(m.keyId).font(.footnote.monospaced()).foregroundColor(Palette.textDim)
                                    }
                                    Spacer()
                                    Text("›").font(.title2).foregroundColor(Palette.textDim)
                                }
                                .padding(16).background(RoundedRectangle(cornerRadius: 16).fill(Palette.surface))
                                .overlay(RoundedRectangle(cornerRadius: 16).stroke(Palette.line))
                            }
                            .accessibilityIdentifier("machine-item")
                        }
                    }
                    Pill(t("machines.refresh"), action: refresh).accessibilityIdentifier("refresh").padding(.top, 8)
                } else {
                    Text(t("machines.loading")).foregroundColor(Palette.textDim)
                }
            }
            .padding(16)
            .frame(maxWidth: 820, alignment: .leading)
        }
    }
}

struct Pill: View {
    let title: String
    let filled: Bool
    let action: () -> Void
    init(_ title: String, filled: Bool = false, action: @escaping () -> Void) { self.title = title; self.filled = filled; self.action = action }
    var body: some View {
        Button(action: action) {
            Text(title).font(.body.bold()).foregroundColor(filled ? Palette.accentInk : Palette.text)
                .padding(.horizontal, 20).padding(.vertical, 12)
                .background(Capsule().fill(filled ? Palette.accent : Palette.surface))
                .overlay(Capsule().stroke(filled ? Color.clear : Palette.line))
        }
    }
}
