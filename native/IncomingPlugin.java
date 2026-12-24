package com.roland.lecteur;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/** Reçoit les fichiers envoyés à l'appli (Ouvrir avec / Partager) et les copie dans le cache. */
@CapacitorPlugin(name = "Incoming")
public class IncomingPlugin extends Plugin {
    private JSObject pending;

    @Override
    public void load() {
        handle(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handle(intent);
    }

    @PluginMethod
    public void getPending(PluginCall call) {
        JSObject r;
        synchronized (this) {
            r = pending == null ? new JSObject() : pending;
            pending = null;
        }
        call.resolve(r);
    }

    private void handle(final Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(action)) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(action)) {
            uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        }
        if (uri == null) return;
        final Uri src = uri;
        intent.setAction(Intent.ACTION_MAIN); // évite de rouvrir le même fichier à la rotation
        new Thread(() -> {
            try {
                JSObject r = copyToCache(src);
                synchronized (IncomingPlugin.this) { pending = r; }
                notifyListeners("incoming", new JSObject(), true);
            } catch (Exception e) {
                JSObject err = new JSObject();
                err.put("error", String.valueOf(e.getMessage()));
                synchronized (IncomingPlugin.this) { pending = err; }
                notifyListeners("incoming", new JSObject(), true);
            }
        }).start();
    }

    private JSObject copyToCache(Uri uri) throws Exception {
        ContentResolver cr = getContext().getContentResolver();
        String name = null;
        if ("content".equals(uri.getScheme())) {
            try (Cursor c = cr.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (c != null && c.moveToFirst()) name = c.getString(0);
            } catch (Exception ignored) { }
        }
        if (name == null || name.isEmpty()) name = uri.getLastPathSegment();
        if (name == null || name.isEmpty()) name = "document";
        name = name.replaceAll("[\\\\/:*?\"<>|]", "_");

        File dir = new File(getContext().getCacheDir(), "incoming");
        if (dir.exists()) {
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
        } else {
            dir.mkdirs();
        }
        File out = new File(dir, name);
        try (InputStream in = cr.openInputStream(uri); OutputStream os = new FileOutputStream(out)) {
            if (in == null) throw new Exception("Fichier illisible");
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
        }
        JSObject r = new JSObject();
        r.put("path", out.getAbsolutePath());
        r.put("name", name);
        r.put("id", System.nanoTime());
        return r;
    }
}
