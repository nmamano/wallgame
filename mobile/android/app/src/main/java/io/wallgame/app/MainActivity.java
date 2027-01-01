package io.wallgame.app;

import android.graphics.Color;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PageTheme.class);
        super.onCreate(savedInstanceState);
        // Dark bars, as our page is at the start. Without a style, Android sets the
        // colour of the clock again by the phone's own theme, after Capacitor did it
        // by the page's: dark on dark (emulator, 2027-01-01).
        SystemBarStyle dark = SystemBarStyle.dark(Color.TRANSPARENT);
        EdgeToEdge.enable(this, dark, dark);
    }
}
