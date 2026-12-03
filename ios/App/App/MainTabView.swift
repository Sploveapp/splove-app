import SwiftUI

/// VStack : WebView Capacitor (hauteur réelle = écran − barre) + barre d’onglets native en dessous.
/// La WebView ne s’étend jamais sous la barre — contrairement au ZStack + safeAreaInset (WKWebView ignore l’inset).
struct MainTabView: View {
    @ObservedObject private var shellState = NativeShellState.shared

    private var selectedTabBinding: Binding<SploveTab> {
        Binding(
            get: { shellState.selectedTab },
            set: { shellState.setSelectedTab($0) }
        )
    }

    var body: some View {
        VStack(spacing: 0) {
            CapacitorHostView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)

            if shellState.showBottomNavigationBar {
                BottomNavigationBar(
                    selectedTab: selectedTabBinding,
                    unreadMessagesCount: shellState.unreadMessagesCount
                )
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .background(
            Color(red: 0.043, green: 0.043, blue: 0.059)
                .ignoresSafeArea()
        )
        // Safe area basse gérée une seule fois dans BottomNavigationBar — pas de bande vide sous la barre.
        .ignoresSafeArea(edges: .bottom)
        .animation(.easeOut(duration: 0.2), value: shellState.showBottomNavigationBar)
    }
}

#if DEBUG
struct MainTabView_Previews: PreviewProvider {
    static var previews: some View {
        MainTabView()
    }
}
#endif
