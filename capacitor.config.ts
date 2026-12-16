import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.linse.music',
  appName: 'Linse',
  webDir: 'dist',
  android: {
    backgroundColor: '#09090b',
    allowMixedContent: true,
    webContentsDebuggingEnabled: true,
  },
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
};

export default config;
