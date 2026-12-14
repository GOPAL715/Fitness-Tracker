package app.fittrack.mobile;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(FitTrackWidgetPlugin.class);
        registerPlugin(FitTrackHealthPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
