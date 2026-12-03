import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { legalDocuments, formatLegalDocumentVersionLine } from "../constants/legalDocuments";
import { resolveLegalDocumentContentLanguage } from "../lib/legalDocumentLanguage";
import { useTranslation } from "../i18n/useTranslation";

export default function LegalCGU() {
  const navigate = useNavigate();
  const { t, language } = useTranslation();

  const contentLanguage = resolveLegalDocumentContentLanguage(language);
  const versionLine = formatLegalDocumentVersionLine(
    legalDocuments.termsVersion,
    legalDocuments.termsUpdatedAt,
    language,
  );
  const title = language === "fr" ? "Conditions générales d’utilisation (CGU)" : "Terms of Use";

  const frenchSections = useMemo(
    () => [
        {
          h: "Objet du service SPLove",
          p: [
            "SPLove est une application qui aide des personnes majeures à se rencontrer autour d’activités sportives, via un système de profils, de matchs et de propositions d’activité.",
          ],
        },
        {
          h: "Conditions d’accès",
          p: [
            "SPLove est réservé aux personnes âgées d’au moins 18 ans.",
            "Toute fausse déclaration concernant l’âge de l’utilisateur peut entraîner la suspension ou la suppression immédiate du compte.",
          ],
        },
        {
          h: "Création de compte",
          p: [
            "Pour utiliser SPLove, l’utilisateur crée un compte et renseigne des informations de profil. L’utilisateur est responsable de la confidentialité de ses accès.",
          ],
        },
        {
          h: "Exactitude des informations",
          p: ["L’utilisateur s’engage à fournir des informations exactes, à jour et non trompeuses."] ,
        },
        {
          h: "Photos et profil réel",
          p: ["Les photos et informations de profil doivent représenter l’utilisateur de manière authentique. Les usurpations d’identité et faux profils sont interdits."],
        },
        {
          h: "Droit à l’image et contenus publiés",
          p: [
            "L’utilisateur déclare disposer des droits et autorisations nécessaires sur les photographies, textes et autres contenus qu’il publie sur SPLove. Il garantit notamment que ces contenus ne portent pas atteinte aux droits d’un tiers, à sa vie privée ou à son droit à l’image.",
            "En publiant un contenu, l’utilisateur autorise SPLove, à titre non exclusif et uniquement pour les besoins du fonctionnement du service, à l’héberger, le stocker, le reproduire techniquement et l’afficher aux autres utilisateurs selon les paramètres et fonctionnalités de l’application. Cette autorisation prend fin lorsque le contenu ou le compte est supprimé, sous réserve des délais techniques de sauvegarde et des obligations légales applicables.",
          ],
        },
        {
          h: "Protection des contenus et de la vie privée",
          p: [
            "Il est interdit de copier, enregistrer, publier, transmettre ou diffuser en dehors de SPLove les photographies, messages, informations personnelles ou captures d’écran concernant un autre utilisateur sans son autorisation, notamment à des fins de harcèlement, de moquerie, de dénonciation publique ou d’exploitation commerciale.",
          ],
        },
        {
          h: "Règles de comportement",
          p: [
            "L’utilisateur s’engage à adopter un comportement respectueux et à ne pas perturber l’expérience des autres utilisateurs.",
          ],
        },
        {
          h: "Contenus et comportements interdits",
          p: [
            "Sont interdits : harcèlement, menaces, incitation à la haine, contenus discriminatoires, contenus explicitement sexuels, faux profils, et tout contenu illégal.",
          ],
        },
        {
          h: "Coordonnées externes",
          p: [
            "Si une règle interne de l’application l’exige, l’utilisateur s’engage à ne pas partager de coordonnées externes (numéro de téléphone, réseaux sociaux, email, etc.) avant la rencontre, afin de favoriser la sécurité et la modération.",
          ],
        },
        {
          h: "Fonctionnement des matchs et propositions d’activité",
          p: [
            "SPLove met en relation des profils selon des critères de compatibilité et permet de proposer une activité. Les échanges et propositions dépendent des actions des utilisateurs et de la disponibilité des fonctionnalités.",
          ],
        },
        {
          h: "Abonnements et fonctionnalités premium",
          p: [
            "Certaines fonctionnalités de SPLove peuvent être proposées gratuitement, temporairement, sous forme d’abonnement ou d’achat intégré. Les fonctionnalités concernées, leur prix, leur durée et leurs conditions d’accès sont présentés dans l’application avant tout achat.",
            "Lorsqu’un abonnement est souscrit par l’intermédiaire de l’App Store ou de Google Play, son paiement, son renouvellement, sa résiliation et, le cas échéant, son remboursement sont gérés conformément aux conditions de la plateforme concernée.",
            "Sauf indication contraire affichée lors de la souscription, un abonnement peut être renouvelé automatiquement. L’utilisateur doit gérer ou résilier son abonnement depuis les réglages de son compte App Store ou Google Play dans les délais indiqués par la plateforme.",
            "La suppression du compte SPLove ne résilie pas automatiquement un abonnement géré par Apple ou Google. L’utilisateur doit également procéder à sa résiliation depuis la plateforme de paiement concernée.",
          ],
        },
        { h: "Absence de garantie de rencontre", p: ["SPLove ne garantit pas l’obtention de matchs, de réponses, ni la réalisation effective d’une rencontre."] },
        {
          h: "Sécurité lors des rencontres physiques",
          p: [
            "SPLove facilite une mise en relation, mais n’organise pas les rencontres physiques et ne peut se substituer au jugement ou à la vigilance des utilisateurs.",
            "Lors d’une première rencontre, l’utilisateur est invité à choisir un lieu public, informer un proche, conserver son propre moyen de transport, ne pas communiquer immédiatement d’informations sensibles et interrompre la rencontre en cas de malaise ou de comportement inquiétant.",
            "SPLove ne procède pas nécessairement à une vérification systématique de l’identité, des déclarations ou des antécédents de chaque utilisateur. Les outils de signalement, de blocage ou de vérification éventuellement proposés constituent des mesures complémentaires et non une garantie absolue.",
          ],
        },
        {
          h: "Signalement et modération",
          p: [
            "Tout utilisateur peut signaler un profil, un message, un contenu ou un comportement qu’il estime contraire aux présentes CGU ou susceptible de compromettre la sécurité d’un utilisateur.",
            "SPLove peut examiner les signalements et prendre toute mesure proportionnée jugée nécessaire, notamment masquer un contenu, limiter certaines fonctionnalités, suspendre un compte ou supprimer définitivement un compte.",
            "Le dépôt d’un signalement ne garantit pas automatiquement une sanction. SPLove se réserve la possibilité de ne pas communiquer le détail de ses méthodes de modération lorsque cela est nécessaire à la sécurité du service ou à la protection des utilisateurs.",
          ],
        },
        {
          h: "Suspension ou suppression de compte",
          p: [
            "SPLove peut limiter l’accès à certaines fonctionnalités, suspendre temporairement ou supprimer définitivement un compte en cas de non-respect des présentes CGU, de fausse déclaration, de faux profil, d’usurpation d’identité, de comportement dangereux, de signalements sérieux ou répétés, de fraude, de tentative de contournement des dispositifs de sécurité ou pour toute autre raison légitime liée à la sécurité et à la conformité du service.",
            "Lorsque les circonstances le permettent, SPLove peut informer l’utilisateur de la mesure prise. En cas de risque immédiat, de fraude, de contenu manifestement illicite ou de menace pour la sécurité d’autrui, une mesure peut être appliquée sans préavis.",
          ],
        },
        {
          h: "Comptes inactifs",
          p: [
            "SPLove peut contacter les utilisateurs dont le compte est resté inactif pendant une durée prolongée et, lorsque cela est justifié, procéder à sa suppression ou à l’anonymisation de certaines données, sous réserve des obligations légales et des informations prévues dans la Politique de confidentialité.",
          ],
        },
        {
          h: "Propriété intellectuelle",
          p: [
            "Les éléments de l’application (marques, logos, textes, interfaces, code, bases de données) sont protégés. Toute reproduction non autorisée est interdite.",
          ],
        },
        {
          h: "Limitation de responsabilité",
          p: [
            "SPLove fournit une plateforme de mise en relation entre utilisateurs autour du sport et des activités. SPLove n’est pas partie aux échanges, aux propositions d’activité ou aux rencontres organisées entre utilisateurs.",
            "SPLove ne garantit ni l’identité, ni les intentions, ni le comportement, ni la disponibilité, ni l’exactitude de l’ensemble des déclarations d’un utilisateur. SPLove ne garantit pas non plus l’obtention de matchs, de réponses ou la réalisation effective d’une rencontre.",
            "Chaque utilisateur reste responsable de son comportement, de ses échanges, des informations qu’il communique et des précautions prises avant et pendant une rencontre.",
            "Aucune disposition des présentes CGU ne doit toutefois être interprétée comme excluant une responsabilité qui ne pourrait légalement être exclue ou limitée.",
          ],
        },
        {
          h: "Protection des données",
          p: [
            "Le traitement des données personnelles est régi par la Politique de confidentialité de SPLove, accessible depuis l’application.",
          ],
        },
        {
          h: "Modification des CGU",
          p: [
            "SPLove peut modifier les présentes CGU afin de tenir compte de l’évolution du service, de ses fonctionnalités, de ses règles de sécurité ou des exigences légales et réglementaires.",
            "En cas de modification importante, les utilisateurs seront informés dans l’application ou par tout autre moyen approprié. La date de dernière mise à jour sera modifiée en conséquence. Lorsque cela est nécessaire, l’utilisateur devra prendre connaissance ou accepter la nouvelle version avant de poursuivre l’utilisation du service.",
          ],
        },
        { h: "Loi applicable", p: ["Les présentes CGU sont régies par le droit français."] },
        {
          h: "Contact support",
          p: ["Pour toute question concernant les présentes Conditions Générales d’Utilisation, vous pouvez nous contacter à l’adresse suivante : contact@sploveapp.com."],
        },
      ],
    [],
  );

  /** Brouillon EN — conservé pour relecture future, non affiché tant que LEGAL_DOCUMENTS_ENGLISH_AVAILABLE est false. */
  const englishSectionsDraft = useMemo(
    () => [
      {
        h: "Purpose of the SPLove service",
        p: ["SPLove is an app designed to help adults meet through sports activities, via profiles, matches, and activity proposals."],
      },
      { h: "Access conditions", p: ["SPLove is for users aged 18 or older."] },
      { h: "Account creation", p: ["To use SPLove, you create an account and provide profile information. You are responsible for keeping your access credentials secure."] },
      { h: "Accuracy of information", p: ["You agree to provide accurate, up-to-date, and non-misleading information."] },
      { h: "Photos and authentic profile", p: ["Photos and profile content must represent you truthfully. Impersonation and fake profiles are prohibited."] },
      { h: "Behavior rules", p: ["You agree to behave respectfully and not disrupt other users’ experience."] },
      { h: "Prohibited content and conduct", p: ["Harassment, threats, hateful or discriminatory content, explicit sexual content, fake profiles, and any illegal content are prohibited."] },
      { h: "External contact details", p: ["If required by the app’s internal rules, you agree not to share external contact details (phone number, social media, email, etc.) before meeting, to support safety and moderation."] },
      { h: "How matches and activity proposals work", p: ["SPLove connects profiles based on compatibility criteria and lets you propose an activity. Outcomes depend on user actions and feature availability."] },
      { h: "No guarantee of meeting", p: ["SPLove does not guarantee matches, replies, or that a meeting will happen."] },
      { h: "Safety for in-person meetups", p: ["If you meet in person, choose a public place, tell a trusted person, and use common-sense safety precautions. SPLove cannot replace your judgement or vigilance."] },
      { h: "Account suspension or deletion", p: ["SPLove may suspend or delete accounts in case of violations of these Terms, serious reports, or for safety/compliance reasons."] },
      { h: "Intellectual property", p: ["App elements (trademarks, logos, text, UI, code, databases) are protected. Unauthorized reproduction is prohibited."] },
      { h: "Limitation of liability", p: ["SPLove provides a platform and cannot be held liable for user-to-user interactions or damages caused by misuse or third-party behavior."] },
      { h: "Governing law", p: ["These Terms are governed by French law."] },
      { h: "Support contact", p: ["Support: replace with SPLove’s official email (e.g. contact@sploveapp.com)."] },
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

