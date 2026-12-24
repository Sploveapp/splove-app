import UIKit
import Capacitor

class AppDelegate: UIResponder, UIApplicationDelegate {

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        if let url = launchOptions?[.url] as? URL {
            NSLog("[IOS_DEEPLINK] cold_start launchOptions.url=%@", url.absoluteString)
        } else {
            NSLog("[IOS_DEEPLINK] cold_start launchOptions.url=(none)")
        }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        let source = options[.sourceApplication] as? String ?? "(unknown)"
        NSLog("[IOS_DEEPLINK] application_open url=%@", url.absoluteString)
        NSLog("[IOS_DEEPLINK] application_open scheme=%@ host=%@ path=%@", url.scheme ?? "(none)", url.host ?? "(none)", url.path)
        NSLog("[IOS_DEEPLINK] application_open sourceApplication=%@", source)
        let handled = ApplicationDelegateProxy.shared.application(app, open: url, options: options)
        NSLog("[IOS_DEEPLINK] application_open capacitorHandled=%@", handled ? "YES" : "NO")
        return handled
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        NSLog("[IOS_DEEPLINK] continue_user_activity activityType=%@", userActivity.activityType)
        if let url = userActivity.webpageURL {
            NSLog("[IOS_DEEPLINK] continue_user_activity webpageURL=%@", url.absoluteString)
        }
        let handled = ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
        NSLog("[IOS_DEEPLINK] continue_user_activity capacitorHandled=%@", handled ? "YES" : "NO")
        return handled
    }

}
