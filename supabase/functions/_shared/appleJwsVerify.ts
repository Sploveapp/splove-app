import { decodeProtectedHeader, importX509, jwtVerify } from "https://deno.land/x/jose@v5.2.0/index.ts";
import { Buffer } from "node:buffer";
import { createHash, X509Certificate } from "node:crypto";
import { Environment, SignedDataVerifier } from "npm:@apple/app-store-server-library";
/** Payload JWSTransactionDecodedPayload (StoreKit 2 / App Store Server). */
export type AppleVerifiedTransaction = {
  bundleId: string;
  productId: string;
  transactionId: string;
  originalTransactionId: string;
  purchaseDate: number;
  originalPurchaseDate?: number;
  expiresDate?: number;
  environment?: string;
  revocationDate?: number;
  appAccountToken?: string;
  type?: string;
};

const EXPECTED_BUNDLE_ID = "com.splove.app";
const ALLOWED_PRODUCT_IDS = new Set([
  "splove_plus_monthly",
  "splove_play_monthly",
  "splove_destination_monthly",
]);

export function subscriptionStatusFromVerifiedTransaction(
  tx: AppleVerifiedTransaction,
  nowMs = Date.now(),
): "active" | "expired" | "canceled" {
  if (typeof tx.revocationDate === "number" && tx.revocationDate > 0) {
    return "canceled";
  }
  if (typeof tx.expiresDate === "number" && tx.expiresDate > nowMs) {
    return "active";
  }
  return "expired";
}

/**
 * Racines DER publiées par Apple PKI.
 * https://www.apple.com/certificateauthority/
 * SHA-256 : G3 63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179
 * G2 c2b9b042dd57830e7d117dac55ac8ae19407d38e41d88f3215bc3a890444a050
 * Apple Root CA b0b1730ecbc7ff4505142c49f1295e6eda6bcaed7e2c68c5be91b5a11001f024
 */
const TRUSTED_APPLE_ROOTS = [
  {
    sha256: "63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179",
    derBase64:
      "MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM6BgD56KyKA==",
  },
  {
    sha256: "c2b9b042dd57830e7d117dac55ac8ae19407d38e41d88f3215bc3a890444a050",
    derBase64:
      "MIIFkjCCA3qgAwIBAgIIAeDltYNno+AwDQYJKoZIhvcNAQEMBQAwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEcyMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxMDA5WhcNMzkwNDMwMTgxMDA5WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzIxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBANgREkhI2imKScUcx+xuM23+TfvgHN6sXuI2pyT5f1BrTM65MFQn5bPW7SXmMLYFN14UIhHF6Kob0vuy0gmVOKTvKkmMXT5xZgM4+xb1hYjkWpIMBDLyyED7Ul+f9sDx47pFoFDVEovy3d6RhiPw9bZyLgHaC/YuOQhfGaFjQQscp5TBhsRTL3b2CtcM0YM/GlMZ81fVJ3/8E7j4ko380yhDPLVoACVdJ2LT3VXdRCCQgzWTxb+4Gftr49wIQuavbfqeQMpOhYV4SbHXw8EwOTKrfl+q04tvny0aIWhwZ7Oj8ZhBbZF8+NfbqOdfIRqMM78xdLe40fTgIvS/cjTf94FNcX1RoeKz8NMoFnNvzcytN31O661A4T+B/fc9Cj6i8b0xlilZ3MIZgIxbdMYs0xBTJh0UT8TUgWY8h2czJxQI6bR3hDRSj4n4aJgXv8O7qhOTH11UL6jHfPsNFL4VPSQ08prcdUFmIrQB1guvkJ4M6mL4m1k8COKWNORj3rw31OsMiANDC1CvoDTdUE0V+1ok2Az6DGOeHwOx4e7hqkP0ZmUoNwIx7wHHHtHMn23KVDpA287PT0aLSmWaasZobNfMmRtHsHLDd4/E92GcdB/O/WuhwpyUgquUoue9G7q5cDmVF8Up8zlYNPXEpMZ7YLlmQ1A/bmH8DvmGqmAMQ0uVAgMBAAGjQjBAMB0GA1UdDgQWBBTEmRNsGAPCe8CjoA1/coB6HHcmjTAPBgNVHRMBAf8EBTADAQH/MA4GA1UdDwEB/wQEAwIBBjANBgkqhkiG9w0BAQwFAAOCAgEAUabz4vS4PZO/Lc4Pu1vhVRROTtHlznldgX/+tvCHM/jvlOV+3Gp5pxy+8JS3ptEwnMgNCnWefZKVfhidfsJxaXwU6s+DDuQUQp50DhDNqxq6EWGBeNjxtUVAeKuowM77fWM3aPbn+6/Gw0vsHzYmE1SGlHKy6gLti23kDKaQwFd1z4xCfVzmMX3zybKSaUYOiPjjLUKyOKimGY3xn83uamW8GrAlvacp/fQ+onVJv57byfenHmOZ4VxG/5IFjPoeIPmGlFYl5bRXOJ3riGQUIUkhOb9iZqmxospvPyFgxYnURTbImHy99v6ZSYA7LNKmp4gDBDEZt7Y6YUX6yfIjyGNzv1aJMbDZfGKnexWoiIqrOEDCzBL/FePwN983csvMmOa/orz6JopxVtfnJBtIRD6e/J/JzBrsQzwBvDR4yGn1xuZW7AYJNpDrFEobXsmII9oDMJELuDY++ee1KG++P+w8j2Ud5cAeh6Squpj9kuNsJnfdBrRkBof0Tta6SqoWqPQFZ2aWuuJVecMsXUmPgEkrihLHdoBR37q9ZV0+N0djMenl9MU/S60EinpxLK8JQzcPqOMyT/RFtm2XNuyE9QoB6he7hY1Ck3DDUOUUi78/w0EP3SIEIwiKum1xRKtzCTrJ+VKACd+66eYWyi4uTLLT3OUEVLLUNIAytbwPF+E=",
  },
  {
    sha256: "b0b1730ecbc7ff4505142c49f1295e6eda6bcaed7e2c68c5be91b5a11001f024",
    derBase64:
      "MIIEuzCCA6OgAwIBAgIBAjANBgkqhkiG9w0BAQUFADBiMQswCQYDVQQGEwJVUzETMBEGA1UEChMKQXBwbGUgSW5jLjEmMCQGA1UECxMdQXBwbGUgQ2VydGlmaWNhdGlvbiBBdXRob3JpdHkxFjAUBgNVBAMTDUFwcGxlIFJvb3QgQ0EwHhcNMDYwNDI1MjE0MDM2WhcNMzUwMjA5MjE0MDM2WjBiMQswCQYDVQQGEwJVUzETMBEGA1UEChMKQXBwbGUgSW5jLjEmMCQGA1UECxMdQXBwbGUgQ2VydGlmaWNhdGlvbiBBdXRob3JpdHkxFjAUBgNVBAMTDUFwcGxlIFJvb3QgQ0EwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDkkakJH5HbHkdQ6wXtXnmELes2oldMVeyLGYne+Uts9QerIjAC6Bg++FAJ039BqJj50cpmnCRrEdCju+QbKsMflZ56DKRHi1vUFjczy8QPTc4UadHJGXL1XQ7Vf1+b8iUDulWPTV0N8WQ1IxVLFVkds5T39pyez1C6wVhQZ48ItCD3y6wsIG9wtj8BMIy3Q88PnT3zK0koGsj+zrW5DtleHNbLPbU6rfQPDgCSC7EhFi501TwN22IWq6NxkkdTVcGvL0Gz+PvjcM3mo0xFfh9Ma1CWQYnEdGILEINBhzOKgbEwWOxaBDKMaLOPHd5lc/9nXmW8Sdh2nzMUZaF3lMktAgMBAAGjggF6MIIBdjAOBgNVHQ8BAf8EBAMCAQYwDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4EFgQUK9BpR5R2Cf70a40uQKb3R01/CF4wHwYDVR0jBBgwFoAUK9BpR5R2Cf70a40uQKb3R01/CF4wggERBgNVHSAEggEIMIIBBDCCAQAGCSqGSIb3Y2QFATCB8jAqBggrBgEFBQcCARYeaHR0cHM6Ly93d3cuYXBwbGUuY29tL2FwcGxlY2EvMIHDBggrBgEFBQcCAjCBthqBs1JlbGlhbmNlIG9uIHRoaXMgY2VydGlmaWNhdGUgYnkgYW55IHBhcnR5IGFzc3VtZXMgYWNjZXB0YW5jZSBvZiB0aGUgdGhlbiBhcHBsaWNhYmxlIHN0YW5kYXJkIHRlcm1zIGFuZCBjb25kaXRpb25zIG9mIHVzZSwgY2VydGlmaWNhdGUgcG9saWN5IGFuZCBjZXJ0aWZpY2F0aW9uIHByYWN0aWNlIHN0YXRlbWVudHMuMA0GCSqGSIb3DQEBBQUAA4IBAQBcNplMLXi37Yyb3PN3m/J20ncwT8EfhYOFG5k9RzfyqZtAjizUsZAS2L70c5vu0mQPy3lPNNiiPvl4/2vIB+x9OYOLUyDTOMSxv5pPCmv/K/xZpwUJfBdAVhEedNO3iyM7R6PVbyTi69G3cN8PReEnyvFteO3ntRcXqNx+IjXKJdXZD9Zr1KIkIxH3oayPc4FgxhtbCS+SsvhESPBgOJ4V9T0mZyCKM2r3DYLP3uujL/lTaltkwGMzd/c6ByxW69oPIQ7aunMZT7XZNn/Bh1XZp5m5MkL72NVxnn6hUrcbvZNCJBIqxw8dtk2cXmPIS4AXUKqK1drk/NAJBzewdXUh",
  },
] as const;

const CERT_CHAIN_LENGTH = 3;
const CERT_DATE_SKEW_MS = 60_000;
/** OID d’usage App Store exigé par le vérificateur Apple sur le certificat feuille. */
const APPLE_LEAF_EXTENSION_OID = Buffer.from("2a864886f76364060b01", "hex");
/** OID d’usage App Store exigé sur l’intermédiaire. */
const APPLE_INTERMEDIATE_EXTENSION_OID = Buffer.from("2a864886f76364060201", "hex");

let trustedAppleRootsCache: X509Certificate[] | null = null;

function trustedAppleRoots(): X509Certificate[] {
  if (trustedAppleRootsCache) return trustedAppleRootsCache;
  trustedAppleRootsCache = TRUSTED_APPLE_ROOTS.map((root) => {
    const der = Buffer.from(root.derBase64, "base64");
    const digest = createHash("sha256").update(der).digest("hex");
    if (digest !== root.sha256) {
      throw new Error("apple_root_ca_mismatch");
    }
    const cert = new X509Certificate(der);
    if (!cert.ca || cert.issuer !== cert.subject || !cert.verify(cert.publicKey)) {
      throw new Error("apple_root_ca_mismatch");
    }
    return cert;
  });
  return trustedAppleRootsCache;
}

function assertCertificateCurrent(cert: X509Certificate, nowMs: number): void {
  const validFrom = new Date(cert.validFrom).getTime();
  const validTo = new Date(cert.validTo).getTime();
  if (
    !Number.isFinite(validFrom) ||
    !Number.isFinite(validTo) ||
    validFrom > nowMs + CERT_DATE_SKEW_MS ||
    validTo < nowMs - CERT_DATE_SKEW_MS
  ) {
    throw new Error("invalid_certificate_chain");
  }
}

/**
 * x5c contient feuille, intermédiaire et un troisième certificat ignoré comme ancre.
 * L’intermédiaire doit être signé par une racine Apple embarquée.
 */
function leafChainedToAppleRoot(x5c: unknown, nowMs: number): X509Certificate {
  if (!Array.isArray(x5c) || x5c.length !== CERT_CHAIN_LENGTH || x5c.some((part) => typeof part !== "string" || part.length === 0)) {
    throw new Error("invalid_certificate_chain");
  }

  let leaf: X509Certificate;
  let intermediate: X509Certificate;
  try {
    leaf = new X509Certificate(Buffer.from(x5c[0], "base64"));
    intermediate = new X509Certificate(Buffer.from(x5c[1], "base64"));
  } catch {
    throw new Error("invalid_certificate_chain");
  }

  const root = trustedAppleRoots().find(
    (candidate) => intermediate.verify(candidate.publicKey) && intermediate.issuer === candidate.subject,
  );
  if (
    !root ||
    !intermediate.ca ||
    !leaf.verify(intermediate.publicKey) ||
    leaf.issuer !== intermediate.subject ||
    !leaf.raw.includes(APPLE_LEAF_EXTENSION_OID) ||
    !intermediate.raw.includes(APPLE_INTERMEDIATE_EXTENSION_OID)
  ) {
    throw new Error("invalid_certificate_chain");
  }

  assertCertificateCurrent(leaf, nowMs);
  assertCertificateCurrent(intermediate, nowMs);
  assertCertificateCurrent(root, nowMs);
  return leaf;
}

/**
 * Vérifie un JWS StoreKit 2 : chaîne x5c jusqu’à une racine Apple, puis signature ES256 du certificat feuille.
 */
export async function verifyAppleTransactionJws(
  jwsRepresentation: string,
): Promise<AppleVerifiedTransaction> {
  const trimmed = jwsRepresentation?.trim();
  if (!trimmed) {
    throw new Error("missing_jws");
  }

  let header: ReturnType<typeof decodeProtectedHeader>;
  try {
    header = decodeProtectedHeader(trimmed);
  } catch {
    throw new Error("invalid_certificate_chain");
  }

  const leaf = leafChainedToAppleRoot(header.x5c, Date.now());
  let publicKey: Awaited<ReturnType<typeof importX509>>;
  try {
    publicKey = await importX509(leaf.toString(), "ES256");
  } catch {
    throw new Error("invalid_certificate_chain");
  }

  let payload: Awaited<ReturnType<typeof jwtVerify>>["payload"];
  try {
    ({ payload } = await jwtVerify(trimmed, publicKey, { algorithms: ["ES256"] }));
  } catch {
    throw new Error("jws_signature_invalid");
  }

  const tx = payload as Record<string, unknown>;
  const bundleId = typeof tx.bundleId === "string" ? tx.bundleId : "";
  const productId = typeof tx.productId === "string" ? tx.productId : "";
  const transactionId = typeof tx.transactionId === "string" ? tx.transactionId : "";
  const originalTransactionId =
    typeof tx.originalTransactionId === "string" ? tx.originalTransactionId : "";

  if (bundleId !== EXPECTED_BUNDLE_ID) {
    throw new Error("invalid_bundle_id");
  }
  if (!ALLOWED_PRODUCT_IDS.has(productId)) {
    throw new Error("invalid_product_id");
  }
  if (!transactionId || !originalTransactionId) {
    throw new Error("invalid_transaction_ids");
  }

  const purchaseDate =
    typeof tx.purchaseDate === "number"
      ? tx.purchaseDate
      : Number.parseInt(String(tx.purchaseDate ?? ""), 10);

  if (!Number.isFinite(purchaseDate)) {
    throw new Error("invalid_purchase_date");
  }

  const originalPurchaseDate =
    typeof tx.originalPurchaseDate === "number"
      ? tx.originalPurchaseDate
      : typeof tx.originalPurchaseDate === "string"
        ? Number.parseInt(tx.originalPurchaseDate, 10)
        : undefined;

  const expiresDate =
    typeof tx.expiresDate === "number"
      ? tx.expiresDate
      : typeof tx.expiresDate === "string"
        ? Number.parseInt(tx.expiresDate, 10)
        : undefined;

  const revocationDate =
    typeof tx.revocationDate === "number"
      ? tx.revocationDate
      : typeof tx.revocationDate === "string"
        ? Number.parseInt(tx.revocationDate, 10)
        : undefined;

  return {
    bundleId,
    productId,
    transactionId,
    originalTransactionId,
    purchaseDate,
    originalPurchaseDate: Number.isFinite(originalPurchaseDate)
      ? originalPurchaseDate
      : undefined,
    expiresDate: Number.isFinite(expiresDate) ? expiresDate : undefined,
    environment: typeof tx.environment === "string" ? tx.environment : undefined,
    revocationDate: Number.isFinite(revocationDate) ? revocationDate : undefined,
    appAccountToken:
      typeof tx.appAccountToken === "string" ? tx.appAccountToken : undefined,
    type: typeof tx.type === "string" ? tx.type : undefined,
  };
}

export function assertAppAccountTokenMatchesUser(
  tx: AppleVerifiedTransaction,
  userId: string,
): void {
  if (!tx.appAccountToken) return;
  if (tx.appAccountToken.toLowerCase() !== userId.toLowerCase()) {
    throw new Error("app_account_token_mismatch");
  }
}

  export async function verifyAppleUndoSandbox(
    signedTransaction: string,
    userId: string,
  ) {
    const rootCa = Deno.env.get("APPLE_ROOT_CA_G3_BASE64");
    if (!rootCa) throw new Error("apple_root_ca_missing");
  
    const verifier = new SignedDataVerifier(
      [Buffer.from(rootCa, "base64")],
      true,
      Environment.SANDBOX,
      "com.splove.app",
    );
  
    const tx = await verifier.verifyAndDecodeTransaction(signedTransaction);
  
    if (
      tx.productId !== "splove_undo_1" ||
      tx.type !== "Consumable" ||
      tx.quantity !== 1 ||
      !tx.transactionId ||
      tx.revocationDate != null ||
      tx.appAccountToken?.toLowerCase() !== userId.toLowerCase()
    ) {
      throw new Error("invalid_undo_purchase");
    }
  
    return tx.transactionId;
  }
