package io.wallgame.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The window behind the page gets the colour of the page's theme. It can be seen
 * behind the clock and the home bar where the page does not reach them: with a web
 * view below 140, as on each Android 8 and 9. Capacitor paints the window by this
 * theme when web/system-bars.ts sets the colour of the clock, and again when the
 * phone changes its own dark mode.
 */
@CapacitorPlugin
public class PageTheme extends Plugin {

    @PluginMethod
    public void set(PluginCall call) {
        int style = "LIGHT".equals(call.getString("style")) ? R.style.LightPage : R.style.DarkPage;
        getBridge()
            .executeOnMainThread(() -> {
                getActivity().getTheme().applyStyle(style, true);
                call.resolve();
            });
    }
}
