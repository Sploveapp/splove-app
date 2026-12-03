import { Capacitor } from "@capacitor/core";
import { Keyboard, KeyboardResize } from "@capacitor/keyboard";

/** iOS : pas de resize WebView au clavier — aligné sur capacitor.config `Keyboard.resize: none`. */
export function initViewportShell(): void {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios") {
    void Keyboard.setResizeMode({ mode: KeyboardResize.None });
  }
}
