package br.org.contascf.mobile;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.database.Cursor;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "Contas")
public class ContasPlugin extends Plugin {
    private static final String ALIAS = "contascf.statement.v1";
    private static final String KEY_MARKER = "YW5kcm9pZC1rZXlzdG9yZS12MQ==";
    private static String enc(byte[] bytes) { return Base64.encodeToString(bytes, Base64.NO_WRAP); }
    private static byte[] dec(String text) { return Base64.decode(text, Base64.DEFAULT); }
    private SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(ALIAS)) {
            if (!create) throw new Exception("A chave de proteção não existe neste dispositivo.");
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
            generator.generateKey();
        }
        return (SecretKey) store.getKey(ALIAS, null);
    }
    @PluginMethod
    public void encrypt(PluginCall call) {
        try {
            String value = call.getString("value");
            if (value == null || value.isEmpty() || value.length() > 1024) throw new Exception("Senha do extrato inválida.");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key(true));
            byte[] output = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            JSObject result = new JSObject();
            result.put("version", 1); result.put("mode", "local"); result.put("key", KEY_MARKER);
            result.put("iv", enc(cipher.getIV())); result.put("data", enc(Arrays.copyOf(output, output.length - 16)));
            result.put("tag", enc(Arrays.copyOfRange(output, output.length - 16, output.length)));
            call.resolve(result);
        } catch (Exception e) { call.reject("Não foi possível proteger a senha neste dispositivo.", e); }
    }
    @PluginMethod
    public void decrypt(PluginCall call) {
        try {
            JSObject item = call.getObject("secret");
            if (item == null || !KEY_MARKER.equals(item.optString("key")) || !"local".equals(item.optString("mode")) || item.optInt("version") != 1)
                throw new Exception("Senha protegida por outro dispositivo.");
            byte[] data = dec(item.getString("data")), tag = dec(item.getString("tag"));
            byte[] output = Arrays.copyOf(data, data.length + tag.length);
            System.arraycopy(tag, 0, output, data.length, tag.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, dec(item.getString("iv"))));
            JSObject result = new JSObject();
            result.put("value", new String(cipher.doFinal(output), StandardCharsets.UTF_8));
            call.resolve(result);
        } catch (Exception e) { call.reject("Não foi possível desbloquear a senha neste dispositivo.", e); }
    }
    @PluginMethod
    public void pick(PluginCall call) {
        int maxBytes = call.getInt("maxBytes", 200 * 1024 * 1024);
        if (maxBytes < 1 || maxBytes > 200 * 1024 * 1024) { call.reject("Limite de arquivo inválido."); return; }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("type", "*/*"));
        startActivityForResult(call, intent, "picked");
    }
    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) { call.resolve(); return; }
        try {
            Uri uri = result.getData().getData();
            String name = "arquivo";
            try (Cursor cursor = getContext().getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) name = cursor.getString(0);
            }
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream input = getContext().getContentResolver().openInputStream(uri)) {
                if (input == null) throw new Exception("Arquivo indisponível.");
                byte[] buffer = new byte[8192]; int n; int size = 0;
                while ((n = input.read(buffer)) != -1) {
                    size += n;
                    if (size > call.getInt("maxBytes", 200 * 1024 * 1024)) throw new Exception("Arquivo excede o limite permitido.");
                    bytes.write(buffer, 0, n);
                }
            }
            JSObject value = new JSObject(); value.put("name", name); value.put("data", enc(bytes.toByteArray()));
            call.resolve(value);
        } catch (Exception e) { call.reject("Não foi possível ler o arquivo selecionado.", e); }
    }
    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name"), data = call.getString("data");
        if (name == null || data == null) { call.reject("Arquivo inválido."); return; }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("type", "application/octet-stream"));
        intent.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, intent, "saved");
    }
    @ActivityCallback
    private void saved(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) { call.resolve(); return; }
        try (OutputStream output = getContext().getContentResolver().openOutputStream(result.getData().getData())) {
            if (output == null) throw new Exception("Destino indisponível.");
            output.write(dec(call.getString("data")));
            JSObject value = new JSObject(); value.put("saved", true); call.resolve(value);
        } catch (Exception e) { call.reject("Não foi possível salvar o arquivo.", e); }
    }
    @PluginMethod
    public void view(PluginCall call) {
        try {
            byte[] bytes = dec(call.getString("data"));
            File dir = new File(getContext().getCacheDir(), "shared");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("Pasta temporária indisponível.");
            File file = new File(dir, "documento.pdf");
            try (FileOutputStream output = new FileOutputStream(file)) { output.write(bytes); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/pdf").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) { call.reject("Não foi possível abrir o PDF. Verifique se há um leitor instalado.", e); }
    }
}
