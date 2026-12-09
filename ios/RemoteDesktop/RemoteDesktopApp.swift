import DotrinoNative
import DotrinoNativeUI
import SwiftUI
import UIKit

@main
struct RemoteDesktopApp: App {
    init() {
        // Before touching any key or store: the Dotrino apps of the phone share keychain and files
        // (dotrino-native/docs/DISENO.md §2.1). Without the groups in the entitlements it stops
        // here with its error, instead of going on as another device.
        do {
            try SharedStorage.share(keychainAccessGroup: "P7G853375S.com.dotrino.shared", appGroup: "group.com.dotrino")
        } catch {
            fatalError("shared storage: \(error)")
        }
        DotrinoPalette.use(.init(bg: Palette.surface, card: Palette.surface2, fg: Palette.text, muted: Palette.textDim, accent: Palette.accent))
        #if DEBUG
        // `-demo`: the desktop screen with a scene drawn by hand (DemoScene.swift), with no profile nor network.
        if ProcessInfo.processInfo.arguments.contains("-demo") { Desktops.shared.startDemo() }
        #endif
    }

    var body: some SwiftUI.Scene {
        WindowGroup { AppView() }
    }
}

/// «Cool & Cozy», the ecosystem's theme (@dotrino/theme, `--dt-*`), light and dark: the system
/// decides, as in the PWA. The same values as `theme.css`.
enum Palette {
    private static func dyn(_ light: UInt32, _ dark: UInt32) -> UIColor {
        UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) }
    }
    static let uiBg = dyn(0xF7FAFC, 0x0F1416)            // --dt-bg
    static let uiBg2 = dyn(0xF1F4F6, 0x181C1E)           // --dt-bg-2
    static let uiSurface = dyn(0xFFFFFF, 0x1C2022)       // --dt-surface
    static let uiSurface2 = dyn(0xF1F4F6, 0x262A2D)      // --dt-surface-2
    static let uiSurface3 = dyn(0xE9EEF1, 0x313538)      // --dt-surface-3
    static let uiLine = dyn(0xBFC8CF, 0x3F484E)          // --dt-line
    static let uiText = dyn(0x181C1E, 0xDFE3E6)          // --dt-text
    static let uiTextDim = dyn(0x3F484E, 0xBFC8CF)       // --dt-text-dim
    static let uiTextFaint = dyn(0x70787F, 0x899296)     // --dt-text-faint
    static let uiAccent = dyn(0x00658C, 0x81CFFF)        // --dt-accent
    static let uiAccentInk = dyn(0xFFFFFF, 0x003549)     // --dt-accent-ink
    static let uiAccentSoft = dyn(0xD4ECFA, 0x004C6B)    // --dt-accent-soft
    static let uiAccentSoftInk = dyn(0x004E6E, 0xC6E7FF) // --dt-accent-soft-ink
    static let uiOk = dyn(0x006B5C, 0x7AD7C2)            // --dt-ok (mint)

    static let bg = Color(uiColor: uiBg)
    static let bg2 = Color(uiColor: uiBg2)
    static let surface = Color(uiColor: uiSurface)
    static let surface2 = Color(uiColor: uiSurface2)
    static let line = Color(uiColor: uiLine)
    static let text = Color(uiColor: uiText)
    static let textDim = Color(uiColor: uiTextDim)
    static let textFaint = Color(uiColor: uiTextFaint)
    static let accent = Color(uiColor: uiAccent)
    static let accentInk = Color(uiColor: uiAccentInk)
    static let ok = Color(uiColor: uiOk)
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}
