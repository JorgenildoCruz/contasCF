package br.org.contascf.mobile;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle state) {
        registerPlugin(ContasPlugin.class);
        super.onCreate(state);
    }
}
