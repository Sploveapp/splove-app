import SwiftUI

enum SploveTab: Int, CaseIterable, Identifiable {
    case move
    case undo
    case likes
    case messages
    case profile

    var id: Int { rawValue }

    /// Dérive l’onglet actif du pathname React — jamais d’un state figé post-login.
    static func from(pathname: String) -> SploveTab? {
        var path = pathname.split(separator: "?").first.map(String.init) ?? pathname
        path = path.split(separator: "#").first.map(String.init) ?? path
        if path.count > 1, path.hasSuffix("/") {
            path = String(path.dropLast())
        }
        if path.isEmpty { path = "/" }

        if path == "/" || path == "/move" || path.hasPrefix("/move/")
            || path == "/discover" || path.hasPrefix("/discover/")
        {
            return .move
        }
        if path == "/likes-you" || path == "/likes"
            || path.hasPrefix("/likes-you/") || path.hasPrefix("/likes/")
        {
            return .likes
        }
        if path == "/messages" || path.hasPrefix("/messages/") || path.hasPrefix("/chat/") {
            return .messages
        }
        if path == "/profile" || path == "/profil"
            || path.hasPrefix("/profile/") || path.hasPrefix("/profil/")
        {
            return .profile
        }
        return nil
    }
}

/// Barre d’onglets flottante (glass sombre SPLove) — navigation via hash Capacitor.
struct BottomNavigationBar: View {
    @Binding var selectedTab: SploveTab
    var unreadMessagesCount: Int = 0

    private let activeColor = Color(red: 1, green: 0.23, blue: 0.23)
    private let inactiveColor = Color(red: 0.42, green: 0.42, blue: 0.46)

    /// Hauteur pilule compacte — icônes 28 / libellés 11.
    static let pillContentHeight: CGFloat = 44
    /// Espace libellés → safe area : 0 (offset bas unique).
    static let labelToSafeAreaGap: CGFloat = 0
    static let moveLabelToSafeAreaGap: CGFloat = 0
    static let horizontalInset: CGFloat = 16
    static let cornerRadius: CGFloat = 28
    /// Retour : −12 % (aligné web `SPLoveBottomNav.tsx`).
    private static let undoIconPointSize: CGFloat = 28 * SploveNavIconMetrics.undoOpticalScale
    /// Pictogrammes / labels — capsule compacte type barre de saisie mobile.
    private let iconPointSize: CGFloat = 28
    private let labelPointSize: CGFloat = 11

    /// Offset bas : safe area uniquement (aucune marge supplémentaire).
    static func bottomPadding(safeAreaBottom: CGFloat, selectedTab: SploveTab = .move) -> CGFloat {
        _ = selectedTab
        return max(safeAreaBottom, 0)
    }

    /// Clearance WebView : pilule + safe area.
    static func layoutHeight(safeAreaBottom: CGFloat, selectedTab: SploveTab = .move) -> CGFloat {
        pillContentHeight + bottomPadding(safeAreaBottom: safeAreaBottom, selectedTab: selectedTab)
    }

    /// Alias métriques bridge — hauteur contenu hors safe area (pilule seule).
    static var barContentHeight: CGFloat { pillContentHeight }
    static var barContentHeightMoveCompact: CGFloat { barContentHeight }

    var body: some View {
        HStack(spacing: 0) {
            tabButton(.move, label: "Move") { SploveMoveNavIcon(color: selectedTab == .move ? activeColor : inactiveColor) }
            undoButton()
            tabButton(.likes, label: "Likes") { SploveLikesNavIcon(color: selectedTab == .likes ? activeColor : inactiveColor) }
            messagesTabButton()
            tabButton(.profile, label: "Profil") { SploveProfileNavIcon(color: selectedTab == .profile ? activeColor : inactiveColor) }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .frame(height: Self.pillContentHeight)
        .background(floatingPillBackground)
        .padding(.horizontal, Self.horizontalInset)
        .padding(.bottom, Self.bottomPadding(safeAreaBottom: safeAreaBottom, selectedTab: selectedTab))
        .frame(maxWidth: .infinity, alignment: .bottom)
        .background(Color.clear)
        // Safe area une seule fois via padding-bottom — pas d’inset SwiftUI supplémentaire.
        .ignoresSafeArea(edges: .bottom)
    }

    /// Fond discret : quasi opaque SPLove, transparence très légère, sans material type Instagram.
    private var floatingPillBackground: some View {
        RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
            .fill(Color(red: 12 / 255, green: 12 / 255, blue: 16 / 255).opacity(0.86))
            .overlay {
                RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
                    .strokeBorder(Color.white.opacity(0.06), lineWidth: 1)
            }
            .shadow(color: Color.black.opacity(0.22), radius: 10, x: 0, y: 2)
    }

    private var safeAreaBottom: CGFloat {
        guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
              let inset = scene.windows.first?.safeAreaInsets.bottom
        else { return 0 }
        return max(inset, 0)
    }

    private func messagesTabButton() -> some View {
        let isActive = selectedTab == .messages
        return Button {
            NativeNavigationBridge.navigate(hash: "#/messages")
        } label: {
            ZStack(alignment: .topTrailing) {
                tabItemLabel(label: "Messages", isActive: isActive) {
                    SploveMessagesNavIcon(color: isActive ? activeColor : inactiveColor)
                }
                if unreadMessagesCount > 0 {
                    Text(unreadMessagesCount > 9 ? "9+" : "\(unreadMessagesCount)")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 5)
                        .frame(minWidth: 17, minHeight: 17)
                        .background(Color(red: 1, green: 0.12, blue: 0.18))
                        .clipShape(Capsule())
                        .offset(x: 8, y: -4)
                }
            }
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
    }

    private func tabButton<Icon: View>(_ tab: SploveTab, label: String, @ViewBuilder icon: @escaping () -> Icon) -> some View {
        let isActive = selectedTab == tab
        return Button {
            // Actif dérivé du pathname via setSelectedTabFromPath — pas d’état optimiste.
            switch tab {
            case .move:
                NativeNavigationBridge.navigate(hash: "#/move")
            case .likes:
                NativeNavigationBridge.navigate(hash: "#/likes-you")
            case .messages:
                NativeNavigationBridge.navigate(hash: "#/messages")
            case .profile:
                NativeNavigationBridge.navigate(hash: "#/profile")
            case .undo:
                break
            }
        } label: {
            tabItemLabel(label: label, isActive: isActive, icon: icon)
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
    }

    private func undoButton() -> some View {
        Button {
            NativeNavigationBridge.triggerUndo()
        } label: {
            tabItemLabel(label: "Retour", isActive: false) {
                Image(systemName: "arrow.uturn.backward")
                    .font(.system(size: Self.undoIconPointSize, weight: .light))
                    .frame(width: iconPointSize, height: iconPointSize)
            }
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
    }

    private func tabItemLabel<Icon: View>(label: String, isActive: Bool, @ViewBuilder icon: () -> Icon) -> some View {
        VStack(spacing: 2) {
            icon()
                .frame(width: iconPointSize, height: iconPointSize)
            Text(label)
                .font(.system(size: labelPointSize, weight: .medium))
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity)
        .foregroundStyle(isActive ? activeColor : inactiveColor)
    }
}

// MARK: - Pictogrammes SPLove (alignés sur SPLoveBottomNav.tsx — viewBox 24, trait 1.65)

private enum SploveNavIconMetrics {
    static let canvas: CGFloat = 24
    static let stroke: CGFloat = 1.65
    /// Retour : −12 % taille, trait affiné via SF Symbol `.light`.
    static let undoOpticalScale: CGFloat = 0.88
}

private struct SploveNavIconFrame<Content: View>: View {
    let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        content
            .frame(width: SploveNavIconMetrics.canvas, height: SploveNavIconMetrics.canvas)
    }
}

private struct SploveMoveNavIcon: View {
    let color: Color

    var body: some View {
        SploveNavIconFrame {
            ZStack {
                Circle()
                    .stroke(color, lineWidth: SploveNavIconMetrics.stroke)
                    .frame(width: 16.5, height: 16.5)
                Group {
                    Capsule().frame(width: 1.65, height: 4.5).offset(y: -9.375)
                    Capsule().frame(width: 1.65, height: 4.5).offset(y: 9.375)
                    Capsule().frame(width: 4.5, height: 1.65).offset(x: 9.375)
                    Capsule().frame(width: 4.5, height: 1.65).offset(x: -9.375)
                }
                .foregroundStyle(color)
                SploveCompassNeedle()
                    .stroke(color, style: StrokeStyle(lineWidth: SploveNavIconMetrics.stroke, lineCap: .round, lineJoin: .round))
                    .frame(width: 5.1, height: 8.3)
                    .rotationEffect(.degrees(12))
                SploveCompassHeart()
                    .fill(color)
                    .frame(width: 3.2, height: 2.8)
            }
        }
    }
}

private struct SploveCompassNeedle: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX + rect.width * 0.12, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY + rect.height * 0.04))
        path.addLine(to: CGPoint(x: rect.midX - rect.width * 0.08, y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.midY - rect.height * 0.04))
        path.closeSubpath()
        return path
    }
}

private struct SploveCompassHeart: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let w = rect.width
        let h = rect.height
        path.move(to: CGPoint(x: w * 0.5, y: h * 0.88))
        path.addCurve(
            to: CGPoint(x: w * 0.12, y: h * 0.34),
            control1: CGPoint(x: w * 0.5, y: h * 0.62),
            control2: CGPoint(x: w * 0.12, y: h * 0.52)
        )
        path.addCurve(
            to: CGPoint(x: w * 0.5, y: h * 0.18),
            control1: CGPoint(x: w * 0.12, y: h * 0.12),
            control2: CGPoint(x: w * 0.34, y: h * 0.18)
        )
        path.addCurve(
            to: CGPoint(x: w * 0.88, y: h * 0.34),
            control1: CGPoint(x: w * 0.66, y: h * 0.18),
            control2: CGPoint(x: w * 0.88, y: h * 0.12)
        )
        path.addCurve(
            to: CGPoint(x: w * 0.5, y: h * 0.88),
            control1: CGPoint(x: w * 0.88, y: h * 0.52),
            control2: CGPoint(x: w * 0.5, y: h * 0.62)
        )
        return path
    }
}

/// Pictogramme Likes — asset vectoriel `splove-likes-orbit.svg` (template = couleur de l’onglet).
private struct SploveLikesNavIcon: View {
    let color: Color

    var body: some View {
        SploveNavIconFrame {
            Image("SploveLikesOrbit")
                .renderingMode(.template)
                .resizable()
                .scaledToFit()
                .foregroundStyle(color)
        }
    }
}

private struct SploveMessagesNavIcon: View {
    let color: Color

    var body: some View {
        SploveNavIconFrame {
            ZStack {
                SploveMessageBubble()
                    .stroke(color, style: StrokeStyle(lineWidth: SploveNavIconMetrics.stroke, lineCap: .round, lineJoin: .round))
                    .frame(width: 17, height: 13.5)
                    .offset(y: -1)
                HStack(spacing: 2.7) {
                    Circle().frame(width: 1.3, height: 1.3)
                    Circle().frame(width: 1.3, height: 1.3)
                    Circle().frame(width: 1.3, height: 1.3)
                }
                .foregroundStyle(color)
                .offset(y: -0.5)
            }
        }
    }
}

private struct SploveMessageBubble: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let w = rect.width
        let h = rect.height
        let r: CGFloat = 2
        let tailH = h * 0.22
        path.move(to: CGPoint(x: r, y: 0))
        path.addLine(to: CGPoint(x: w - r, y: 0))
        path.addQuadCurve(to: CGPoint(x: w, y: r), control: CGPoint(x: w, y: 0))
        path.addLine(to: CGPoint(x: w, y: h - r))
        path.addQuadCurve(to: CGPoint(x: w - r, y: h), control: CGPoint(x: w, y: h))
        path.addLine(to: CGPoint(x: w * 0.38, y: h))
        path.addLine(to: CGPoint(x: w * 0.28, y: h + tailH))
        path.addLine(to: CGPoint(x: w * 0.28, y: h))
        path.addLine(to: CGPoint(x: r, y: h))
        path.addQuadCurve(to: CGPoint(x: 0, y: h - r), control: CGPoint(x: 0, y: h))
        path.addLine(to: CGPoint(x: 0, y: r))
        path.addQuadCurve(to: CGPoint(x: r, y: 0), control: CGPoint(x: 0, y: 0))
        path.closeSubpath()
        return path
    }
}

private struct SploveProfileNavIcon: View {
    let color: Color

    var body: some View {
        SploveNavIconFrame {
            ZStack {
                Circle()
                    .stroke(color, lineWidth: SploveNavIconMetrics.stroke)
                    .frame(width: 16.5, height: 16.5)
                Circle()
                    .stroke(color, lineWidth: SploveNavIconMetrics.stroke)
                    .frame(width: 4.4, height: 4.4)
                    .offset(y: -2.5)
                SploveProfileShoulders()
                    .stroke(color, style: StrokeStyle(lineWidth: SploveNavIconMetrics.stroke, lineCap: .round, lineJoin: .round))
                    .frame(width: 9.6, height: 3.2)
                    .offset(y: 5.2)
            }
        }
    }
}

private struct SploveProfileShoulders: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.maxY))
        path.addCurve(
            to: CGPoint(x: rect.maxX, y: rect.maxY),
            control1: CGPoint(x: rect.width * 0.28, y: rect.minY),
            control2: CGPoint(x: rect.width * 0.72, y: rect.minY)
        )
        return path
    }
}
