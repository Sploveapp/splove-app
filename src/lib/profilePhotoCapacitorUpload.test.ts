import { describe, expect, it } from "vitest";
import { arrayBufferToBase64 } from "./profilePhotoCapacitorUpload";

describe("arrayBufferToBase64", () => {
  it("encode un JPEG minimal", () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const encoded = arrayBufferToBase64(bytes.buffer);
    expect(atob(encoded)).toBe("\xff\xd8\xff\xd9");
  });

  it("retourne chaîne vide pour buffer vide", () => {
    expect(arrayBufferToBase64(new ArrayBuffer(0))).toBe("");
  });

  it("encode un buffer volumineux sans spread (régression iOS WKWebView)", () => {
    const bytes = new Uint8Array(256 * 1024);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = i % 256;
    }
    const encoded = arrayBufferToBase64(bytes.buffer);
    expect(encoded.length).toBeGreaterThan(0);
    const decoded = atob(encoded);
    expect(decoded.length).toBe(bytes.length);
    expect(decoded.charCodeAt(0)).toBe(0);
    expect(decoded.charCodeAt(255)).toBe(255);
  });
});
