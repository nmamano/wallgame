package io.wallgame.app;

import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PageTheme.class);
        registerPlugin(PhoneLogin.class);
        // Android makes the app again with the intent that first started it. If that was
        // the address of an older sign-in, it would use up the one that runs now.
        if (savedInstanceState != null) getIntent().setData(null);
        super.onCreate(savedInstanceState);
        // Dark bars, as our page is at the start. Without a style, Android sets the
        // colour of the clock again by the phone's own theme, after Capacitor did it
        // by the page's: dark on dark (emulator, 2027-01-01).
        SystemBarStyle dark = SystemBarStyle.dark(Color.TRANSPARENT);
        EdgeToEdge.enable(this, dark, dark);
    }

    /**
     * After a start from the store, older phones answer a tap on the icon with a second
     * copy of this activity. It would lie over the sign-in window, so it goes away.
     */
    @Override
    protected void load() {
        if (!isTaskRoot() && Intent.ACTION_MAIN.equals(getIntent().getAction())) finish();
        else super.load();
    }
}
