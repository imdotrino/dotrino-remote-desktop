import DotrinoNativeUI
import Foundation

/// The app's texts, es/en (CONVENCIONES §9: tuteo, plain language), in `es.lproj` and `en.lproj`
/// (`Localizable.strings`), in the language chosen in the topbar (`DotrinoLang`). The same words as
/// the PWA (`M` in src/main.js). A missing key is an error, not a hole on screen.
func t(_ key: String, _ args: String...) -> String {
    let code = DotrinoLang.shared.code
    guard let path = Bundle.main.path(forResource: code, ofType: "lproj"), let bundle = Bundle(path: path) else {
        preconditionFailure("missing \(code).lproj")
    }
    let missing = "\u{0}missing"
    let format = bundle.localizedString(forKey: key, value: missing, table: nil)
    if format == missing { preconditionFailure("missing i18n key: \(key) (\(code))") }
    return args.isEmpty ? format : String(format: format, arguments: args)
}
