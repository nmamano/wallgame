package io.wallgame.app;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/**
 * Takes the address at the end of a sign-in, closes the sign-in window and shows the
 * app, which gets the address (PhoneLogin). It has no picture of its own.
 *
 * Apart from MainActivity, as that one would need "singleTask" to take an address. Then a
 * tap on the app's icon closes the sign-in window, and a player who looks up the code in
 * the mail app comes back with such a tap.
 */
public class LoginReturn extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        startActivity(
            new Intent(this, MainActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .setData(getIntent().getData())
                .addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP
                )
        );
        finish();
    }
}
