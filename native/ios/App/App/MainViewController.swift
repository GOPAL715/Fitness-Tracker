import Capacitor

/// Custom bridge view controller (set as the storyboard's root controller).
///
/// Capacitor 7 on iOS only auto-registers plugins listed in `packageClassList`, which
/// `cap sync` generates from installed npm packages. `FitTrackHealthPlugin` lives in
/// this app target, so it has to be registered in code once the bridge exists.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(FitTrackHealthPlugin())
    }
}
