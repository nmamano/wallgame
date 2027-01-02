package io.wallgame.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.AtomicFile;
import androidx.browser.customtabs.CustomTabsIntent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/**
 * The phone's side of the login (frontend/src/lib/phone-login.ts): the sign-in window,
 * which is the browser's, and the player's token.
 */
@CapacitorPlugin(name = "Login")
public class PhoneLogin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        try {
            new CustomTabsIntent.Builder()
                .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
                .build()
                .launchUrl(getActivity(), Uri.parse(call.getString("url")));
            call.resolve();
        } catch (ActivityNotFoundException error) {
            call.reject("This phone has no browser", error);
        }
    }

    /** From LoginReturn, also when it has started the app. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri address = intent.getData();
        if (address == null || !"/app/auth".equals(address.getPath())) return;
        // Kept until the page listens, as the app may be starting only now.
        notifyListeners("returned", new JSObject().put("url", address.toString()), true);
    }

    /**
     * Android leaves this folder out of each backup and each move to a new phone. Not
     * Keystore: it loses its keys on some phones, and who can read the app's own files
     * can also act as the app.
     */
    private AtomicFile file() {
        return new AtomicFile(new File(getContext().getNoBackupFilesDir(), "login"));
    }

    @PluginMethod
    public void readToken(PluginCall call) {
        AtomicFile file = file();
        JSObject answer = new JSObject();
        try {
            answer.put("token", new String(file.readFully(), StandardCharsets.UTF_8));
        } catch (FileNotFoundException error) {
            // Java says this also for a file that it cannot open.
            if (file.getBaseFile().exists()) {
                call.reject("The login cannot be read", error);
                return;
            }
        } catch (IOException error) {
            call.reject("The login cannot be read", error);
            return;
        }
        call.resolve(answer);
    }

    @PluginMethod
    public void storeToken(PluginCall call) {
        AtomicFile file = file();
        FileOutputStream stream = null;
        try {
            stream = file.startWrite();
            stream.write(call.getString("token").getBytes(StandardCharsets.UTF_8));
            file.finishWrite(stream);
            call.resolve();
        } catch (IOException error) {
            file.failWrite(stream);
            call.reject("The login cannot be saved", error);
        }
    }

    @PluginMethod
    public void deleteToken(PluginCall call) {
        AtomicFile file = file();
        file.delete();
        if (file.getBaseFile().exists()) call.reject("The login cannot be deleted");
        else call.resolve();
    }
}
