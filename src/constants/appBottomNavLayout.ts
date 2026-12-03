/** z-index de la barre d’onglets fixe (sous modales plein écran, au-dessus du contenu). */
export const SPLOVE_BOTTOM_NAV_Z_INDEX = 50;

/** Hauteur pilule compacte (icônes 28 + libellés 11 + gap 2). */
export const SPLOVE_BOTTOM_NAV_PILL_HEIGHT_PX = 44;

/** Décalage bas minimal — 0 : safe area seule (pas de marge au-delà de l’indicateur Home). */
export const SPLOVE_BOTTOM_NAV_BOTTOM_OFFSET_MIN_PX = 0;

/** Inset horizontal de la capsule flottante. */
export const SPLOVE_BOTTOM_NAV_HORIZONTAL_INSET_PX = 16;

/**
 * Espace entre le bas des libellés et la safe area — 0 (safe area seule, type apps grand public).
 * @deprecated Conservé pour compat ; toujours 0.
 */
export const SPLOVE_BOTTOM_NAV_LABEL_TO_SAFE_GAP_PX = 0;

/**
 * Hauteur réelle de la barre web (pilule + safe area uniquement).
 */
export const SPLOVE_BOTTOM_NAV_HEIGHT_FALLBACK = `calc(${SPLOVE_BOTTOM_NAV_PILL_HEIGHT_PX}px + env(safe-area-inset-bottom, 0px))`;

/**
 * Hauteur contenu barre native — injectée par iOS (`SPLoveBridgeViewController`).
 * 0 px par défaut (Android / web) : seule la safe area système s’applique.
 */
export const SPLOVE_NATIVE_BOTTOM_NAV_CONTENT_HEIGHT_VAR =
  "--splove-native-bottom-nav-content-height";

/**
 * Clearance basse native : hauteur contenu barre + safe area (une seule fois).
 */
export const SPLOVE_BOTTOM_CLEARANCE =
  "calc(var(--splove-native-bottom-nav-content-height, 0px) + env(safe-area-inset-bottom, 0px))";

/** Alias shell authentifié iOS natif — même formule que {@link SPLOVE_BOTTOM_CLEARANCE}. */
export const SPLOVE_NATIVE_BOTTOM_NAV_HEIGHT_FALLBACK = SPLOVE_BOTTOM_CLEARANCE;

/** max-height sheets profil — viewport moins safe areas et barre native. */
export const SPLOVE_PROFILE_SHEET_MAX_HEIGHT =
  "calc(100dvh - env(safe-area-inset-top, 0px) - var(--splove-native-bottom-nav-content-height, 0px) - env(safe-area-inset-bottom, 0px))";

/** Variable CSS : hauteur totale barre native (pilule + gap + safe area). */
export const SPLOVE_NATIVE_BOTTOM_NAV_LAYOUT_HEIGHT_VAR =
  "--splove-native-bottom-nav-layout-height";

/** Variable CSS : hauteur pilule seule (zone cliquable / visuelle). */
export const SPLOVE_BOTTOM_NAV_PILL_HEIGHT_VAR = "--splove-bottom-nav-pill-height";

/** Variable CSS unique : hauteur layout barre (pilule + safe area, mesurée ou fallback). */
export const SPLOVE_BOTTOM_NAV_HEIGHT_VAR = "--splove-bottom-nav-height";

/** Clearance web composer — pilule + safe area (une seule couche, pas de cumul natif). */
export const CHAT_COMPOSER_WEB_BOTTOM_CLEARANCE = `var(${SPLOVE_BOTTOM_NAV_HEIGHT_VAR}, ${SPLOVE_BOTTOM_NAV_HEIGHT_FALLBACK})`;

/** Hauteur réelle du cadre WebView iOS (injectée par SPLoveBridgeViewController). */
export const SPLOVE_WEBVIEW_FRAME_HEIGHT_VAR = "--splove-webview-frame-height";
