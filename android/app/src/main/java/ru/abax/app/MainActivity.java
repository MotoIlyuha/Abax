package ru.abax.app;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(CustomAppIconPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
