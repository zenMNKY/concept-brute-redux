// Tiny wrapper around @capacitor/preferences (SharedPreferences on Android).
// Values stored here are included in Android Auto Backup, so key settings
// survive app reinstalls (with the same signing key), unlike WebView
// IndexedDB/localStorage which are wiped on uninstall. On web/desktop the
// plugin falls back to localStorage.
import { Preferences } from '@capacitor/preferences';

export async function prefsGet(key) {
    try {
        const res = await Preferences.get({ key });
        return (res && typeof res.value === 'string') ? res.value : null;
    } catch (_) {
        return null;
    }
}

export async function prefsSet(key, value) {
    try {
        await Preferences.set({ key, value: String(value) });
    } catch (_) {}
}
