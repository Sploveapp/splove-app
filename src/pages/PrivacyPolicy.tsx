import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { legalDocuments, formatLegalDocumentVersionLine } from "../constants/legalDocuments";
import { resolveLegalDocumentContentLanguage } from "../lib/legalDocumentLanguage";
import { useTranslation } from "../i18n/useTranslation";

export default function PrivacyPolicy() {
  const navigate = useNavigate();
  const { t, language } = useTranslation();

  const contentLanguage = resolveLegalDocumentContentLanguage(language);
  const versionLine = formatLegalDocumentVersionLine(
    legalDocuments.privacyVersion,
    legalDocuments.privacyUpdatedAt,
    language,
  );
  const title = language === "fr" ? "Politique de confidentialité" : "Privacy Policy";

  const frenchSections = useMemo(
    () => [
        {
          h: "Responsable du traitement",
          p: [
            "Le service SPLove détermine les finalités et les moyens des traitements de données personnelles réalisés dans le cadre de l’application. Pour toute question relative à la protection des données ou pour exercer vos droits, vous pouvez écrire à : contact@sploveapp.com.",
            "Les informations d’identification de l’éditeur pourront être complétées ou mises à jour en fonction de l’évolution du statut juridique du service.",
          ],
        },
        {
          h: "Données collectées",
          p: [
            "Données de compte et d’authentification : identifiants de connexion (adresse e-mail le cas échéant), informations transmises lors d’une connexion via Apple ou Google, et données techniques liées à la session.",
            "Données de profil : prénom, description, taille, ville, photo principale et autres informations affichées dans le profil.",
            "Âge et date de naissance : date de naissance enregistrée afin de vérifier l’éligibilité au service (18 ans minimum) et d’afficher l’âge sur le profil.",
            "Genre et préférences de rencontre : genre déclaré et préférences de mise en relation (par exemple les profils recherchés).",
            "Photos : photographies de profil (portrait, corps entier le cas échéant) téléversées par l’utilisateur et hébergées sur l’infrastructure technique de SPLove.",
            "Sports, niveau sportif et préférences : sports pratiqués, niveau, préférences de pratique et critères de découverte associés.",
            "Localisation : coordonnées géographiques (latitude et longitude) lorsque l’utilisateur autorise la géolocalisation, ville renseignée et rayon de recherche ; une distance approximative peut être calculée et affichée aux autres utilisateurs.",
            "Likes, matchs et propositions d’activité : interactions de découverte (likes, passes), matchs, propositions d’activité sportive, envois de Play et données associées à ces fonctionnalités.",
            "Messages et signalements : contenus des conversations, propositions d’activité échangées dans le chat, signalements de profils, photos ou comportements.",
            "Données d’abonnement et statut d’achat : statut d’abonnement ou de crédits premium, historique des achats intégrés enregistré dans l’application. SPLove ne stocke pas les coordonnées bancaires ; lorsqu’un paiement est traité par Apple ou Google, ces plateformes gèrent les données de paiement selon leurs propres conditions.",
            "Données techniques, journaux, appareil, version de l’application et diagnostics : identifiants de l’appareil et jetons nécessaires aux notifications push, plateforme (iOS ou Android), journaux techniques, événements d’usage internes et résultats de modération automatisée des photos lorsque ce dispositif est activé.",
            "Données de support : informations transmises lors d’un contact avec l’assistance à contact@sploveapp.com.",
          ],
        },
        {
          h: "Finalités et bases juridiques",
          p: [
            "Création et gestion du compte, affichage du profil, gestion des matchs, des messages et des fonctionnalités demandées : exécution du service demandé par l’utilisateur.",
            "Géolocalisation précise, lorsqu’elle est activée et soumise à une autorisation du système : consentement de l’utilisateur.",
            "Sécurité, prévention de la fraude, détection des abus, traitement des signalements et défense des droits de SPLove ou des utilisateurs : intérêt légitime et, lorsque cela est nécessaire, respect d’une obligation légale.",
            "Modération des photos, vérification d’identité lorsque le dispositif est proposé, envoi de notifications push liées à l’activité sur l’application (likes, messages, matchs, propositions) : exécution du service et, pour les notifications push, consentement de l’utilisateur via les autorisations de l’appareil.",
            "Gestion des achats et fonctionnalités premium : exécution du service et respect des obligations comptables ou légales applicables.",
          ],
        },
        {
          h: "Données pouvant révéler des informations particulières",
          p: [
            "Certaines informations librement renseignées par l’utilisateur, notamment dans sa description, ses messages, ses photos ou ses préférences de rencontre, peuvent révéler directement ou indirectement des informations relevant de sa vie privée ou, dans certains cas, des catégories particulières de données personnelles.",
            "L’utilisateur est invité à ne pas publier d’informations sensibles qui ne sont pas nécessaires à l’utilisation du service. Lorsque le traitement de certaines informations particulières repose sur le consentement, l’utilisateur peut retirer ce consentement selon les modalités proposées dans l’application, sans remettre en cause la licéité des traitements antérieurs.",
          ],
        },
        {
          h: "Géolocalisation",
          p: [
            "Lorsque l’utilisateur autorise la géolocalisation, SPLove peut utiliser sa position afin de calculer ou afficher une distance approximative, proposer des profils ou des activités à proximité et améliorer la pertinence du service.",
            "La position géographique exacte n’est pas affichée publiquement aux autres utilisateurs : seule une distance approximative, une indication de secteur ou la ville renseignée peut apparaître sur les profils.",
            "L’utilisateur peut retirer l’autorisation de localisation depuis les réglages de son appareil. Certaines fonctionnalités de proximité peuvent alors devenir indisponibles ou moins précises.",
          ],
        },
        {
          h: "Destinataires et sous-traitants",
          p: [
            "Les données peuvent être accessibles au personnel ou aux intervenants autorisés de SPLove, dans la stricte mesure nécessaire à l’exploitation, à la sécurité et au support du service.",
            "Supabase : hébergement de la base de données, de l’authentification, du stockage des photos et exécution de certaines fonctions techniques.",
            "Render : hébergement de l’application web.",
            "Apple : connexion via Sign in with Apple et envoi de notifications push sur iOS (APNs).",
            "Google : connexion via Google Sign-In et envoi de notifications push sur Android (Firebase Cloud Messaging).",
            "Prestataires de modération ou de vérification d’identité : analyse automatisée des photos (Sightengine, lorsque configuré) et vérification d’identité (Veriff, lorsque le dispositif est activé).",
            "Ces prestataires ne reçoivent que les données nécessaires à leurs missions et interviennent conformément à leurs propres obligations contractuelles et réglementaires.",
          ],
        },
        {
          h: "Transferts hors de l’Espace économique européen",
          p: [
            "Certains prestataires peuvent traiter des données depuis des pays situés en dehors de l’Espace économique européen. Lorsque cela se produit, SPLove veille à ce que le transfert repose sur un mécanisme reconnu par la réglementation applicable, tel qu’une décision d’adéquation ou des clauses contractuelles appropriées.",
          ],
        },
        {
          h: "Durées de conservation",
          p: [
            "Les données nécessaires au fonctionnement du compte sont conservées pendant la durée d’utilisation du service.",
            "Après la suppression du compte, les données sont supprimées ou anonymisées dans un délai raisonnable, sous réserve des sauvegardes techniques, des données nécessaires au traitement d’un litige, à la prévention de la fraude, au respect d’une obligation légale ou à la protection des utilisateurs.",
            "Les signalements et éléments de preuve liés à un abus peuvent être conservés pendant une durée adaptée à leur traitement et à la défense des droits concernés.",
            "Les durées précises applicables à chaque catégorie de données pourront être détaillées dans une version ultérieure de la présente Politique.",
          ],
        },
        {
          h: "Suppression du compte",
          p: [
            "L’utilisateur peut demander la suppression de son compte directement depuis les réglages ou l’espace prévu à cet effet dans l’application. Il peut également contacter : contact@sploveapp.com.",
            "La suppression du compte entraîne la désactivation de l’accès au service et la suppression ou l’anonymisation des données qui ne doivent plus être conservées. Certaines données peuvent être conservées temporairement lorsqu’une obligation légale, un litige, une exigence de sécurité, un signalement ou une prévention de la fraude le justifie.",
            "La suppression du compte SPLove ne résilie pas automatiquement un abonnement géré par l’App Store ou Google Play.",
          ],
        },
        {
          h: "Droits des utilisateurs",
          p: [
            "Selon la situation et dans les limites prévues par la réglementation, l’utilisateur peut exercer ses droits d’accès, de rectification, d’effacement, de limitation, d’opposition et de portabilité. Il peut également retirer son consentement lorsque le traitement repose sur celui-ci.",
            "Pour exercer ces droits, l’utilisateur peut écrire à contact@sploveapp.com. SPLove peut demander des informations raisonnablement nécessaires afin de vérifier l’identité du demandeur et d’éviter la communication de données à un tiers non autorisé.",
            "L’utilisateur dispose également du droit d’introduire une réclamation auprès de l’autorité de contrôle compétente, notamment la CNIL en France.",
          ],
        },
        {
          h: "Sécurité des données",
          p: [
            "SPLove met en œuvre des mesures techniques et organisationnelles adaptées aux risques afin de protéger les données contre l’accès non autorisé, la perte, l’altération, la divulgation ou la destruction.",
            "Aucun système informatique ne pouvant garantir une sécurité absolue, SPLove adapte ses mesures en fonction de l’évolution des risques, du service et des moyens raisonnablement disponibles.",
          ],
        },
        {
          h: "Modification de la Politique",
          p: [
            "SPLove peut modifier la présente Politique de confidentialité afin de tenir compte de l’évolution du service, des traitements réalisés ou des exigences légales.",
            "En cas de modification importante, les utilisateurs seront informés dans l’application ou par tout autre moyen approprié. La date de dernière mise à jour sera modifiée en conséquence. Lorsque cela est nécessaire, un nouvel accord ou une nouvelle autorisation sera demandé.",
          ],
        },
      ],
    [],
  );

  /** Brouillon EN — conservé pour relecture future, non affiché tant que LEGAL_DOCUMENTS_ENGLISH_AVAILABLE est false. */
  const englishSectionsDraft = useMemo(
    () => [
      {
        h: "Data we collect",
        p: [
          "SPLove may collect account data (email/identifiers), profile data (name, age, bio), photos, sports, preferences, messages, geolocation if enabled, and technical data (device, logs, diagnostics).",
        ],
      },
      {
        h: "Purposes",
        p: [
          "We use data to create and manage your account, provide matching, enable messaging and activity proposals, ensure safety and moderation, improve the service, and handle support.",
        ],
      },
      {
        h: "Legal bases",
        p: [
          "Depending on the context, processing is based on: consent (e.g., geolocation if enabled), performance of the service (account creation and management), and legitimate interest (safety, abuse prevention, service improvement).",
        ],
      },
      {
        h: "Sensitive data",
        p: [
          "Some information may indirectly reveal personal preferences (e.g., habits, sports interests, approximate location). It should only be used for providing the service, safety, and moderation.",
        ],
      },
      {
        h: "Hosting and technical providers",
        p: [
          "SPLove relies on technical providers to host and process some data, including Supabase. Additional verification or hosting services may be used when enabled.",
        ],
      },
      {
        h: "We do not sell data",
        p: ["SPLove does not sell its users’ personal data."],
      },
      {
        h: "Retention",
        p: [
          "We keep data for as long as needed for the purposes described, then delete or anonymize it, subject to legal and security obligations.",
        ],
      },
      {
        h: "Your GDPR rights",
        p: [
          "Under GDPR, you have rights including access, rectification, deletion, restriction, objection, and portability where applicable.",
        ],
      },
      {
        h: "Account deletion",
        p: [
          "You can request account deletion from the app (when available) or via support. Some data may be retained temporarily for legal or safety reasons.",
        ],
      },
      {
        h: "Data security",
        p: [
          "SPLove uses reasonable technical and organizational measures to protect data (access controls, encryption when relevant, abuse monitoring).",
        ],
      },
      {
        h: "Privacy contact",
        p: ["Privacy: replace with SPLove’s official email (e.g. contact@sploveapp.com)."],
      },
    ],
    [],
  );

  const sections = contentLanguage === "fr" ? frenchSections : englishSectionsDraft;

  return (
    <div className="min-h-screen bg-app-bg text-app-text">
      <header
        className="sticky top-0 z-20 border-b border-app-border/30 bg-app-bg/95 backdrop-blur-md"
        style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 12px)" }}
      >
        <div className="mx-auto w-full max-w-3xl px-4 pb-3">
          <button
            type="button"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/onboarding"))}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-app-border bg-app-bg/60 px-3 py-2 text-sm font-semibold text-app-text hover:bg-app-border"
            aria-label={t("back")}
          >
            ← {t("back")}
          </button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-3xl px-4 pb-10 pt-4">
        <div className="rounded-2xl border border-app-border bg-app-card/70 p-4 sm:p-6">
          <div className="space-y-1">
            <h1 className="text-lg font-bold">{title}</h1>
            <p className="text-xs text-app-muted">{versionLine}</p>
          </div>

          <div className="mt-4 max-h-[70vh] space-y-5 overflow-auto pr-1">
            {sections.map((s) => (
              <section key={s.h} className="space-y-2">
                <h2 className="text-sm font-semibold">{s.h}</h2>
                <div className="space-y-2 text-sm leading-relaxed text-app-text/90">
                  {s.p.map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

