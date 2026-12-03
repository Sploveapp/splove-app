/**
 * Configuration App Store Server API (ASN V2 / renouvellements futurs).
 * Non requise pour la validation JWS StoreKit 2 de l'étape 2.
 */
export type AppleAppStoreApiSecrets = {
  keyId: string | null;
  issuerId: string | null;
  privateKey: string | null;
  bundleId: string;
};

export function readAppleAppStoreApiSecrets(): AppleAppStoreApiSecrets {
  return {
    keyId: Deno.env.get("APPLE_APP_STORE_KEY_ID") ?? null,
    issuerId: Deno.env.get("APPLE_APP_STORE_ISSUER_ID") ?? null,
    privateKey: Deno.env.get("APPLE_APP_STORE_PRIVATE_KEY") ?? null,
    bundleId: "com.splove.app",
  };
}

export function hasAppleAppStoreApiSecrets(secrets: AppleAppStoreApiSecrets): boolean {
  return Boolean(secrets.keyId && secrets.issuerId && secrets.privateKey);
}
