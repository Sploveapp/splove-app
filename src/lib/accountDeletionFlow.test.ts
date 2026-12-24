import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import fr from "../i18n/fr";
import {
  accountDeletionSuccessMessageKey,
  deleteAccountFailureMessageKey,
  describeDeleteAccountInvokeError,
  endAccountDeletion,
  interpretDeleteAccountInvoke,
  tryBeginAccountDeletion,
} from "./accountDeletionFlow";

describe("interpretDeleteAccountInvoke", () => {
  it("réussit seulement si Auth est confirmé supprimé", () => {
    expect(
      interpretDeleteAccountInvoke({
        invokeFailed: false,
        payload: { ok: true, authDeleted: true, storagePending: true },
      }),
    ).toEqual({ outcome: "success", storagePending: true });
    expect(
      interpretDeleteAccountInvoke({
        invokeFailed: false,
        payload: { ok: true, authDeleted: true },
      }),
    ).toEqual({ outcome: "success", storagePending: false });
    expect(accountDeletionSuccessMessageKey(true)).toBe("delete_success_storage_pending");
    expect(accountDeletionSuccessMessageKey(false)).toBe("delete_success_done");
  });

  it("refuse un succès sans authDeleted, une erreur HTTP ou un corps d’échec", () => {
    expect(
      interpretDeleteAccountInvoke({
        invokeFailed: false,
        payload: { ok: true },
      }),
    ).toMatchObject({ outcome: "failure" });
    expect(
      interpretDeleteAccountInvoke({
        invokeFailed: true,
        payload: { ok: true, authDeleted: true },
        httpStatus: 500,
      }),
    ).toMatchObject({ outcome: "failure" });
    expect(
      interpretDeleteAccountInvoke({
        invokeFailed: false,
        payload: { ok: false, error: "delete_auth_user_failed" },
      }),
    ).toMatchObject({ outcome: "failure", kind: "business", serverError: "delete_auth_user_failed" });
    expect(interpretDeleteAccountInvoke({ invokeFailed: false, payload: null })).toMatchObject({
      outcome: "failure",
    });
  });

  it("classe session, réseau, 404, HTTP non-2xx et erreur métier sans lire « Edge Function »", () => {
    expect(
      interpretDeleteAccountInvoke({ invokeFailed: true, payload: null, sessionPresent: false }),
    ).toMatchObject({ kind: "no_session" });
    expect(
      interpretDeleteAccountInvoke({
        invokeFailed: true,
        payload: { error: "unauthorized" },
        httpStatus: 401,
      }),
    ).toMatchObject({ kind: "no_session" });

    const fetchError = describeDeleteAccountInvokeError({
      name: "FunctionsFetchError",
      message: "Failed to send a request to the Edge Function",
    });
    expect(fetchError.transport).toBe("fetch");
    expect(
      interpretDeleteAccountInvoke({
        invokeFailed: true,
        payload: null,
        httpStatus: fetchError.httpStatus,
        transport: fetchError.transport,
      }),
    ).toMatchObject({ kind: "network" });
    expect(deleteAccountFailureMessageKey({ kind: "network", serverError: null })).toBe(
      "delete_error_network",
    );

    const relayError = describeDeleteAccountInvokeError({
      name: "FunctionsRelayError",
      message: "Relay Error invoking the Edge Function",
    });
    expect(
      interpretDeleteAccountInvoke({
        invokeFailed: true,
        payload: null,
        transport: relayError.transport,
      }),
    ).toMatchObject({ kind: "network" });

    expect(
      interpretDeleteAccountInvoke({
        invokeFailed: true,
        payload: null,
        httpStatus: 404,
        transport: "http",
      }),
    ).toMatchObject({ kind: "http_404" });
    expect(deleteAccountFailureMessageKey({ kind: "http_404", serverError: null })).toBe(
      "delete_error_function",
    );

    expect(
      interpretDeleteAccountInvoke({
        invokeFailed: true,
        payload: null,
        httpStatus: 500,
        transport: "http",
      }),
    ).toMatchObject({ kind: "http_non_2xx" });
    expect(deleteAccountFailureMessageKey({ kind: "http_non_2xx", serverError: null })).toBe(
      "delete_error_final",
    );

    const httpError = describeDeleteAccountInvokeError({
      name: "FunctionsHttpError",
      message: "Edge Function returned a non-2xx status code",
      context: { status: 500 },
    });
    expect(
      interpretDeleteAccountInvoke({
        invokeFailed: true,
        payload: { error: "delete_auth_user_failed" },
        httpStatus: httpError.httpStatus,
        transport: httpError.transport,
      }),
    ).toMatchObject({ kind: "business", serverError: "delete_auth_user_failed" });
    expect(
      deleteAccountFailureMessageKey({ kind: "business", serverError: "delete_auth_user_failed" }),
    ).toBe("delete_error_cleanup");
  });
});

describe("une seule demande à la fois", () => {
  it("refuse une seconde prise tant que la première n’est pas terminée", () => {
    const lock = { inFlight: false };
    expect(tryBeginAccountDeletion(lock)).toBe(true);
    expect(tryBeginAccountDeletion(lock)).toBe(false);
    endAccountDeletion(lock);
    expect(tryBeginAccountDeletion(lock)).toBe(true);
  });
});

describe("copie française du parcours", () => {
  it("reprend le texte validé, sans seconde confirmation", () => {
    expect(fr.delete_farewell_title).toBe("Ce n'est peut-être qu'un au revoir… ❤️");
    expect(fr.delete_farewell_p1).toBe(
      "Nous espérons que SPLove t'a permis de trouver l'amour, un partenaire sportif ou simplement de faire de belles rencontres.",
    );
    expect(fr.delete_farewell_p2).toBe("Merci d'avoir fait partie de notre aventure.");
    expect(fr.delete_farewell_p3).toBe(
      "Et si un jour tu souhaites revenir, sache que SPLove sera toujours là pour t'accueillir.",
    );
    expect(fr.delete_farewell_team).toBe("L'équipe SPLove");
    expect(fr.delete_farewell_legal).toBe(
      "La suppression de ton compte est définitive et entraîne l'effacement des données associées, conformément à notre politique de confidentialité.",
    );
    expect(fr.delete_confirm_button).toBe("Confirmer la suppression");
    expect(fr.delete_farewell_stay).toBe("Finalement, je reste ❤️");
    expect(fr.delete_in_progress).toBe("Suppression de ton compte en cours…");
    expect(fr.delete_success_done).toBe("Ton compte a été supprimé avec succès.");
    expect(fr.delete_error_final).toBe(
      "La suppression de ton compte n'a pas pu être finalisée. Réessaie plus tard ou contacte notre assistance.",
    );
    expect(fr.account_delete_forever).toBe("Supprimer mon compte");
  });
});

describe("écran de suppression", () => {
  const settings = readFileSync("src/pages/AccountSettings.tsx", "utf8");
  const dialog = readFileSync("src/components/account/DeleteAccountFarewellDialog.tsx", "utf8");
  const auth = readFileSync("src/pages/Auth.tsx", "utf8");

  it("n’appelle la suppression qu’après le bouton de confirmation", () => {
    expect(settings).toContain('setDeletePhase("confirm")');
    expect(settings).toContain("handleConfirmDelete");
    expect(settings).toContain("confirmPhrase: ACCOUNT_DELETION_CONFIRM_PHRASE");
    expect(settings).not.toContain("deleteInput");
    expect(dialog).toContain('publicAssetUrl("logo.png")');
    expect(dialog).toContain("#0B0B0F");
    expect(dialog).toContain("delete_success_storage_pending");
    expect(settings).toContain("tryBeginAccountDeletion");
    const confirmFn = settings.slice(settings.indexOf("async function handleConfirmDelete"));
    expect(confirmFn.indexOf('outcome.outcome !== "success"')).toBeGreaterThan(-1);
    expect(confirmFn.indexOf("clearPersistedAuthSession")).toBeGreaterThan(
      confirmFn.indexOf('outcome.outcome !== "success"'),
    );
  });

  it("affiche le logo officiel complet sur l’écran de connexion", () => {
    expect(auth).toContain('publicAssetUrl("brand/splove-logo-lockup.png?v=2")');
    expect(auth).toContain("delete_success_done");
    expect(auth).toContain("delete_local_signout_failed");
  });
});
