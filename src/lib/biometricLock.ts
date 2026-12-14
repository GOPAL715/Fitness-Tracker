import { isRunningInNativeShell } from "./nativeShell";

/**
 * Optional biometric app lock for the native shells. The flag is device-local
 * (localStorage), like the theme/locale choices. On the web the lock is inert:
 * `unlockWithBiometric` resolves true so the gate never appears. The biometric
 * prompt itself is the OS's (Face ID / fingerprint via the
 * capacitor-native-biometric plugin, dynamically imported so web builds never
 * bundle it); no biometric data is collected or stored by the app — the OS
 * prompt is the whole mechanism, which is also what the store privacy
 * declarations say.
 */
const FLAG_KEY = "fittrack-biometric-lock";

export function isBiometricLockEnabled(): boolean {
  try {
    return window.localStorage.getItem(FLAG_KEY) === "1" && isRunningInNativeShell();
  } catch {
    return false;
  }
}

export function setBiometricLockEnabled(enabled: boolean): void {
  try {
    if (enabled) window.localStorage.setItem(FLAG_KEY, "1");
    else window.localStorage.removeItem(FLAG_KEY);
  } catch {
    // Private mode: the choice simply does not persist.
  }
}

type NativeBiometricModule = typeof import("capacitor-native-biometric");

async function loadPlugin(): Promise<NativeBiometricModule | null> {
  if (!isRunningInNativeShell()) return null;
  try {
    return await import("capacitor-native-biometric");
  } catch {
    return null;
  }
}

export async function biometricAvailable(): Promise<boolean> {
  const plugin = await loadPlugin();
  if (!plugin) return false;
  try {
    const result = await plugin.NativeBiometric.isAvailable({ useFallback: false });
    return result.isAvailable;
  } catch {
    return false;
  }
}

export async function unlockWithBiometric(reason: string): Promise<boolean> {
  const plugin = await loadPlugin();
  if (!plugin) return true;
  try {
    await plugin.NativeBiometric.verifyIdentity({ reason, useFallback: false });
    return true;
  } catch {
    return false;
  }
}
