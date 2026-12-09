import SwiftUI
import UIKit

/// The screen of ONE desktop: the bar (touch mode, keyboard, disconnect), the stage with the
/// canvas, the thick bar to move sideways, and the taskbar at the bottom. The same layout as the
/// PWA's `.desktop` section.
struct DesktopScreen: View {
    @ObservedObject var controller: DesktopController
    let back: () -> Void

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                Spacer(minLength: 0)
                ModeSwitch(mode: $controller.touchMode)
                SmallButton(title: t("keyboard"), id: "keyboard") { controller.canvas.toggleKeyboard() }
                SmallButton(title: t("disconnect"), id: "disconnect", action: back)
            }
            if controller.locked { UnlockRow(name: controller.name) { controller.unlock($0) } }
            ZStack(alignment: .top) {
                CanvasHost(view: controller.canvas)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(Palette.line))
                if let s = controller.status { StatusPill(text: s).accessibilityIdentifier("desktop-status") }
            }
            if controller.hscrollVisible {
                Slider(value: Binding(get: { controller.hscrollValue }, set: { controller.hscrollValue = $0; controller.canvas.setHScroll($0) }), in: 0...1)
                    .tint(Palette.accent)
                    .padding(.horizontal, 12).frame(height: 32)
                    .background(Capsule().fill(Palette.surface2)).overlay(Capsule().stroke(Palette.line))
                    .accessibilityLabel(t("hscroll"))
                    .accessibilityIdentifier("hscroll")
            }
            Taskbar(items: controller.tasks, pick: { controller.pick($0) })
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
        .onAppear { controller.canvas.setNeedsLayout() }
    }
}

/// The canvas inside SwiftUI.
private struct CanvasHost: UIViewRepresentable {
    let view: DesktopCanvasView
    func makeUIView(context: Context) -> DesktopCanvasView { view }
    func updateUIView(_ v: DesktopCanvasView, context: Context) {}
}

/// The touch-mode switch: both always in sight, the active one highlighted.
private struct ModeSwitch: View {
    @Binding var mode: TouchMode
    var body: some View {
        HStack(spacing: 0) {
            seg("✋ \(t("mode.pan"))", .pan, id: "mode-pan")
            seg("🖱 \(t("mode.mouse"))", .mouse, id: "mode-mouse")
        }
        .overlay(Capsule().stroke(Palette.line))
        .clipShape(Capsule())
        .accessibilityElement(children: .contain)
        .accessibilityLabel(t("touchMode"))
    }

    private func seg(_ title: String, _ m: TouchMode, id: String) -> some View {
        Button { mode = m } label: {
            Text(title).font(.subheadline).lineLimit(1)
                .foregroundColor(mode == m ? Palette.accentInk : Palette.text)
                .padding(.horizontal, 12).padding(.vertical, 7)
                .background(mode == m ? Palette.accent : Palette.surface)
        }
        .accessibilityAddTraits(mode == m ? .isSelected : [])
        .accessibilityIdentifier(id)
    }
}

private struct SmallButton: View {
    let title: String
    let id: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Text(title).font(.subheadline).lineLimit(1).foregroundColor(Palette.text)
                .padding(.horizontal, 12).padding(.vertical, 7)
                .background(Capsule().fill(Palette.surface)).overlay(Capsule().stroke(Palette.line))
        }
        .accessibilityIdentifier(id)
    }
}

/// What to look at: one button per window, plus «Active», «All» and each screen. A thin row that
/// slides sideways; the button of what is looked at, highlighted; the dot, the window with the
/// focus on the machine.
private struct Taskbar: View {
    let items: [TaskItem]
    let pick: (Watch) -> Void
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(items) { it in
                    Button { pick(it.what) } label: {
                        HStack(spacing: 6) {
                            if it.focus { Circle().fill(Palette.ok).frame(width: 7, height: 7) }
                            Text(it.label).font(.system(size: 13, weight: it.fixed ? .semibold : .regular)).lineLimit(1).truncationMode(.tail)
                        }
                        .foregroundColor(it.on ? Palette.accentInk : Palette.text)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .frame(maxWidth: 200)
                        .background(Capsule().fill(it.on ? Palette.accent : Palette.surface))
                        .overlay(Capsule().stroke(it.on ? Palette.accent : Palette.line))
                    }
                    .accessibilityIdentifier("task")
                }
            }
            .padding(.vertical, 4)
        }
        .accessibilityLabel(t("taskbar"))
        .accessibilityIdentifier("taskbar")
    }
}

/// The machine asks for its code: typed here, inline (no dialog), the same as the PWA's `.unlock` form.
private struct UnlockRow: View {
    let name: String
    let send: (String) -> Void
    @State private var code = ""
    @FocusState private var focused: Bool
    var body: some View {
        HStack(spacing: 8) {
            SecureField(t("code.label"), text: $code)
                .textContentType(.password).autocorrectionDisabled().textInputAutocapitalization(.never)
                .focused($focused)
                .onSubmit(go)
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(Capsule().fill(Palette.surface)).overlay(Capsule().stroke(Palette.line))
                .accessibilityLabel(t("code.label"))
                .accessibilityIdentifier("unlock-code")
            SmallButton(title: t("code.send"), id: "unlock-send", action: go)
        }
        .onAppear { focused = true }
    }
    private func go() { send(code); code = "" }
}
