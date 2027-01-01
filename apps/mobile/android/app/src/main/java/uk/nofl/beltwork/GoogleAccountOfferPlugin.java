package uk.nofl.beltwork;

import android.os.CancellationSignal;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

/**
 * Google's sheet with the accounts of the phone, which an app may open by itself. The plugin of the
 * sign-in button opens the window that Google keeps for a press of its button. `phoneSignIn.ts` of the
 * web client calls both.
 */
@CapacitorPlugin(name = "GoogleAccountOffer")
public class GoogleAccountOfferPlugin extends Plugin {

    @Nullable
    private CancellationSignal openSheet;

    /**
     * Answers `{ idToken }`, or nothing when the player closes the sheet or the phone has no account
     * to offer. After a few refusals Google stops showing the sheet for a while, which is the same.
     */
    @PluginMethod
    public void show(PluginCall call) {
        String clientId = call.getString("clientId");
        if (clientId == null || clientId.isEmpty()) {
            call.reject("clientId is missing");
            return;
        }
        GetGoogleIdOption option = new GetGoogleIdOption.Builder()
            .setServerClientId(clientId)
            // The accounts that never signed in to the game too.
            .setFilterByAuthorizedAccounts(false)
            .build();
        GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(option).build();
        CancellationSignal sheet = new CancellationSignal();
        replaceOpenSheet(sheet);
        CredentialManager.create(getContext()).getCredentialAsync(
            getActivity(),
            request,
            sheet,
            Runnable::run,
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(@NonNull GetCredentialResponse response) {
                    resolveWithToken(call, response.getCredential());
                }

                @Override
                public void onError(@NonNull GetCredentialException exception) {
                    if (exception instanceof GetCredentialCancellationException || exception instanceof NoCredentialException) {
                        // Google reports a wrong signing key as a cancellation too.
                        Logger.info(getLogTag(), "No account: " + exception.getErrorMessage());
                        call.resolve();
                    } else {
                        call.reject(exception.getType(), exception);
                    }
                }
            }
        );
    }

    /** Cancels the request. An older Android may still show the sheet, so the caller ignores a later answer. */
    @PluginMethod
    public void close(PluginCall call) {
        replaceOpenSheet(null);
        call.resolve();
    }

    private synchronized void replaceOpenSheet(@Nullable CancellationSignal sheet) {
        if (openSheet != null) {
            openSheet.cancel();
        }
        openSheet = sheet;
    }

    private static void resolveWithToken(@NonNull PluginCall call, @NonNull Credential credential) {
        try {
            String idToken = GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken();
            call.resolve(new JSObject().put("idToken", idToken));
        } catch (Exception exception) {
            call.reject("Google gave no token", exception);
        }
    }
}
