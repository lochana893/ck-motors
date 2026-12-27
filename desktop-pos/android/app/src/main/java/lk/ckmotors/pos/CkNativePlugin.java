package lk.ckmotors.pos;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.content.SharedPreferences;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Native helpers for the CK Motors POS phone app.
 * - secureGet/secureSet/secureRemove: the sign-in session, encrypted with AES-GCM using a key
 *   held in the Android Keystore (the key never leaves the device's secure hardware/keystore).
 * - printHtml: opens Android's print screen for a receipt or A4 document. From there the user
 *   picks a printer or "Save as PDF".
 */
@CapacitorPlugin(name = "CkNative")
public class CkNativePlugin extends Plugin {
    private static final String KEY_ALIAS = "ck_pos_session_key";
    private static final String PREFS = "ck_secure_session";
    private static final Pattern KEY_RE = Pattern.compile("^sb-[a-z0-9-]{1,64}-auth-token(-code-verifier)?$");
    private static final int MAX_VALUE = 64_000;
    private static final int MAX_HTML = 2_000_000;
    // Same rule as shared/external.ts: WhatsApp chats, the phone dialer and the POS release page.
    private static final Pattern URL_RE = Pattern.compile(
            "^(https://wa\\.me/(\\d{6,15}(\\?text=\\S{0,4000})?|\\?text=\\S{1,4000})|https://github\\.com/lochana893/ck-motors/releases(/[A-Za-z0-9._/-]{0,200})?|tel:\\+?\\d{6,15})$");

    private WebView printView; // kept alive until printing finishes

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    private String validKey(PluginCall call) {
        String k = call.getString("key");
        if (k == null || !KEY_RE.matcher(k).matches()) {
            call.reject("Invalid request");
            return null;
        }
        return k;
    }

    @PluginMethod
    public void secureSet(PluginCall call) {
        String k = validKey(call);
        if (k == null) return;
        String value = call.getString("value");
        if (value == null || value.length() > MAX_VALUE) {
            call.reject("Invalid request");
            return;
        }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] iv = c.getIV();
            byte[] enc = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
            ByteBuffer buf = ByteBuffer.allocate(1 + iv.length + enc.length);
            buf.put((byte) iv.length).put(iv).put(enc);
            prefs().edit().putString(k, Base64.encodeToString(buf.array(), Base64.NO_WRAP)).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not store the sign-in securely on this phone.");
        }
    }

    @PluginMethod
    public void secureGet(PluginCall call) {
        String k = validKey(call);
        if (k == null) return;
        JSObject ret = new JSObject();
        String stored = prefs().getString(k, null);
        if (stored == null) {
            ret.put("value", null);
            call.resolve(ret);
            return;
        }
        try {
            ByteBuffer buf = ByteBuffer.wrap(Base64.decode(stored, Base64.NO_WRAP));
            int ivLen = buf.get();
            byte[] iv = new byte[ivLen];
            buf.get(iv);
            byte[] enc = new byte[buf.remaining()];
            buf.get(enc);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
            ret.put("value", new String(c.doFinal(enc), StandardCharsets.UTF_8));
        } catch (Exception e) {
            // Unreadable (e.g. keystore reset): forget it, the user signs in again.
            prefs().edit().remove(k).apply();
            ret.put("value", null);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void secureRemove(PluginCall call) {
        String k = validKey(call);
        if (k == null) return;
        prefs().edit().remove(k).apply();
        call.resolve();
    }

    /** Opens WhatsApp, the dialer or the browser for an allowed address (see URL_RE). */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.length() > 4200 || !URL_RE.matcher(url).matches()) {
            call.reject("This link cannot be opened.");
            return;
        }
        Intent intent = new Intent(url.startsWith("tel:") ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, Uri.parse(url));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject(url.startsWith("https://wa.me/") ? "WhatsApp is not installed on this phone." : "No app on this phone can open this link.");
        }
    }

    @PluginMethod
    public void printHtml(PluginCall call) {
        String html = call.getString("html");
        String job = call.getString("jobName", "CK Motors");
        String mode = call.getString("mode", "a4");
        if (html == null || html.isEmpty() || html.length() > MAX_HTML) {
            call.reject("Invalid request");
            return;
        }
        final String jobName = job.replaceAll("[^A-Za-z0-9._ -]", "");
        // Receipts built for 58 mm paper carry <body data-paper="58">.
        final boolean narrowRoll = html.contains("<body data-paper=\"58\">");
        getActivity().runOnUiThread(() -> {
            try {
                WebView view = new WebView(getContext());
                view.getSettings().setJavaScriptEnabled(false);
                view.getSettings().setAllowFileAccess(false);
                view.getSettings().setAllowContentAccess(false);
                view.getSettings().setBlockNetworkLoads(true);
                view.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, android.webkit.WebResourceRequest r) {
                        return true; // no navigation from printed documents
                    }

                    @Override
                    public void onPageFinished(WebView v, String url) {
                        PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                        PrintDocumentAdapter adapter = v.createPrintDocumentAdapter(jobName.isEmpty() ? "CK Motors" : jobName);
                        PrintAttributes.Builder attrs = new PrintAttributes.Builder();
                        if ("receipt".equals(mode)) {
                            // 80 mm roll (about 3.15 in) or 58 mm roll (about 2.28 in); long enough for a receipt.
                            if (narrowRoll) {
                                attrs.setMediaSize(new PrintAttributes.MediaSize("ck_receipt_58", "Receipt 58 mm", 2283, 11690));
                            } else {
                                attrs.setMediaSize(new PrintAttributes.MediaSize("ck_receipt_80", "Receipt 80 mm", 3150, 11690));
                            }
                            attrs.setMinMargins(PrintAttributes.Margins.NO_MARGINS);
                        } else {
                            attrs.setMediaSize(PrintAttributes.MediaSize.ISO_A4);
                        }
                        pm.print(jobName.isEmpty() ? "CK Motors" : jobName, adapter, attrs.build());
                        printView = null;
                        call.resolve();
                    }
                });
                printView = view;
                view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
            } catch (Exception e) {
                call.reject("Could not open the print screen: " + e.getMessage());
            }
        });
    }
}
