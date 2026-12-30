import SwiftUI

/// Confidentiality warning plus the consent the web asks before running the tool (`ToolLaunchConsent`).
struct LaunchConsent: View {
    @Binding var checked: Bool
    let privacyURL: URL
    /// What the data is used for (`tools.cvRoast.consent.understand` for a CV, `tools.common.consent.understand` for the rest).
    var understandKey: String.LocalizationValue = "tools.cvRoast.consent.understand"
    var identifier = "cvRoast.consent"
    @Environment(\.openURL) private var openURL

    private static let contactEmail = "admin@toptech.es"

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            (Text("tools.common.warnings.title").bold().foregroundColor(Theme.foreground)
                + Text(verbatim: " ")
                + Text("tools.common.warnings.confidential"))
                .ttFont(.footnote)
                .foregroundStyle(Theme.mutedForeground)
                .fixedSize(horizontal: false, vertical: true)

            HStack(alignment: .top, spacing: 0) {
                Button {
                    checked.toggle()
                } label: {
                    Image(systemName: checked ? "checkmark.square.fill" : "square")
                        .font(.title2)
                        .foregroundStyle(checked ? Theme.accentLink : Theme.mutedForeground)
                        .frame(width: 44, height: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                // One VoiceOver element: the whole text as the label, its two links as actions.
                .accessibilityLabel(Text(String(consentText.characters)))
                .accessibilityAddTraits(checked ? AccessibilityTraits([.isToggle, .isSelected]) : .isToggle)
                .accessibilityAction(named: Text("tools.cvRoast.consent.privacyLink")) { openURL(privacyURL) }
                .accessibilityAction(named: Text(verbatim: Self.contactEmail)) {
                    if let url = URL(string: "mailto:\(Self.contactEmail)") { openURL(url) }
                }
                .accessibilityIdentifier(identifier)
                .sensoryFeedback(.selection, trigger: checked)

                // Sighted users tap the links in the text; VoiceOver reaches them on the checkbox.
                Text(consentText)
                    .ttFont(.footnote)
                    .foregroundStyle(Theme.mutedForeground)
                    .tint(Theme.accentLink)
                    .padding(.top, 10)
                    .accessibilityHidden(true)
            }
        }
    }

    /// "He leído y acepto la [política de privacidad]. Entiendo que… Puedo ejercer mis derechos en admin@toptech.es".
    private var consentText: AttributedString {
        var text = AttributedString(localized: "tools.cvRoast.consent.text")
        var link = AttributedString(localized: "tools.cvRoast.consent.privacyLink")
        link.link = privacyURL
        link.underlineStyle = .single
        var email = AttributedString(Self.contactEmail)
        email.link = URL(string: "mailto:\(Self.contactEmail)")
        email.underlineStyle = .single
        text += AttributedString(" ") + link + AttributedString(". ")
        text += AttributedString(localized: understandKey) + AttributedString(" ")
        text += AttributedString(localized: "tools.cvRoast.consent.rights") + AttributedString(" ") + email
        return text
    }
}

/// A checkbox row (the same square check as `LaunchConsent`) for an on/off option inside a form.
struct CheckboxRow<Label: View>: View {
    @Binding var isOn: Bool
    @ViewBuilder var label: Label

    var body: some View {
        Button {
            isOn.toggle()
        } label: {
            HStack(alignment: .top, spacing: 16) {
                Image(systemName: isOn ? "checkmark.square.fill" : "square")
                    .font(.title2)
                    .foregroundStyle(isOn ? Theme.accentLink : Theme.mutedForeground)
                    .frame(width: 28, height: 28, alignment: .leading)
                    .accessibilityHidden(true)
                label
                    .foregroundStyle(Theme.foreground)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: Theme.controlHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOn ? AccessibilityTraits([.isToggle, .isSelected]) : .isToggle)
        .sensoryFeedback(.selection, trigger: isOn)
    }
}
