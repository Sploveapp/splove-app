import { useCallback, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { useAuth } from "../contexts/AuthContext";
import { useTranslation } from "../i18n/useTranslation";
import { hasSeenAppIntro, markAppIntroSeen } from "../lib/appIntroStorage";
import { resolveBootRoute } from "../lib/bootRouteDecision";
import { APP_BORDER, BRAND_BG, TEXT_ON_BRAND } from "../constants/theme";
import { publicAssetUrl } from "../lib/publicAssetUrl";
import welcomeLogoMark from "../assets/welcome/splove-mark.png";
import { ProfileReadRetry } from "../components/AuthBootstrapError";
import { RouteBootLoader } from "../components/RouteBootLoader";

const INTRO_BG_IMAGE = publicAssetUrl("welcome-sport-clean.png?v=2");
const LOGO_PUBLIC_FALLBACK = publicAssetUrl("logo.png");

const SLIDES = [
  { id: "intro-1", emoji: null as string | null, titleKey: "appIntro.slide1Title", subtitleKey: "appIntro.slide1Subtitle" },
  { id: "intro-2", emoji: "🏃", titleKey: "appIntro.slide2Title", subtitleKey: "appIntro.slide2Subtitle" },
  { id: "intro-3", emoji: "✨", titleKey: "appIntro.slide3Title", subtitleKey: "appIntro.slide3Subtitle" },
] as const;

const SWIPE_THRESHOLD_PX = 50;

function isInteractiveTouchTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return !!target.closest("button, a, input, textarea, select, label");
}

function SploveLogoMark({ logoSrc, onError }: { logoSrc: string; onError: () => void }) {
  return (
    <div className="flex items-center justify-center gap-1 sm:gap-1.5" role="img" aria-label="SPLove">
      <span aria-hidden className="text-[2rem] font-extrabold leading-none tracking-tight text-white sm:text-[2.2rem]">
        SPL
      </span>
      <img
        src={logoSrc}
        alt=""
        width={72}
        height={72}
        className="h-[3.1rem] w-[3.1rem] shrink-0 object-contain sm:h-[3.35rem] sm:w-[3.35rem]"
        decoding="async"
        draggable={false}
        aria-hidden
        onError={onError}
      />
      <span aria-hidden className="text-[2rem] font-extrabold leading-none tracking-tight text-white sm:text-[2.2rem]">
        VE
      </span>
    </div>
  );
}

export default function AppIntro() {
  const navigate = useNavigate();
  const { t, language, setLanguage } = useTranslation();
  const auth = useAuth();
  const [step, setStep] = useState(0);
  const [logoSrc, setLogoSrc] = useState(welcomeLogoMark);
  const touchStartRef = useRef<{ x: number; y: number; blocked: boolean } | null>(null);

  const bootDecision = resolveBootRoute(auth);

  const finishIntro = useCallback(() => {
    markAppIntroSeen();
    navigate("/auth", { replace: true });
  }, [navigate]);

  const goPrev = useCallback(() => {
    setStep((s) => Math.max(0, s - 1));
  }, []);

  const advanceSlide = useCallback(() => {
    setStep((s) => (s < SLIDES.length - 1 ? s + 1 : s));
  }, []);

  const goNext = useCallback(() => {
    if (step < SLIDES.length - 1) {
      setStep((s) => s + 1);
      return;
    }
    finishIntro();
  }, [step, finishIntro]);

  const handleTouchStart = useCallback((event: React.TouchEvent) => {
    const touch = event.touches[0];
    if (!touch) return;
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      blocked: isInteractiveTouchTarget(event.target),
    };
  }, []);

  const handleTouchEnd = useCallback(
    (event: React.TouchEvent) => {
      const start = touchStartRef.current;
      touchStartRef.current = null;
      if (!start || start.blocked) return;

      const touch = event.changedTouches[0];
      if (!touch) return;

      const deltaX = touch.clientX - start.x;
      const deltaY = touch.clientY - start.y;

      if (Math.abs(deltaX) < SWIPE_THRESHOLD_PX) return;
      if (Math.abs(deltaX) <= Math.abs(deltaY)) return;

      if (deltaX < 0) {
        advanceSlide();
        return;
      }
      goPrev();
    },
    [advanceSlide, goPrev],
  );

  if (hasSeenAppIntro() && !auth.session) {
    return <Navigate to="/auth" replace />;
  }

  if (auth.session?.user?.id) {
    if (bootDecision.status === "retry") {
      return <ProfileReadRetry />;
    }
    if (bootDecision.status === "loading") {
      return <RouteBootLoader />;
    }
    if (bootDecision.status === "ready" && bootDecision.route === "/account-settings") {
      return <Navigate to="/account-settings" replace />;
    }
    if (bootDecision.status === "ready" && bootDecision.route === "/onboarding") {
      return <Navigate to="/onboarding" replace />;
    }
    if (bootDecision.status === "ready" && bootDecision.route === "/move") {
      return <Navigate to="/move" replace />;
    }
  }

  const slide = SLIDES[step];

  return (
    <div
      className="relative min-h-[100dvh] w-full overflow-hidden"
      style={{ backgroundColor: "#050509", color: "#fafafa", touchAction: "pan-y pinch-zoom" }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <img
        src={INTRO_BG_IMAGE}
        alt=""
        aria-hidden
        decoding="async"
        draggable={false}
        className="pointer-events-none absolute left-1/2 top-1/2 h-[108%] w-[108%] max-w-none -translate-x-1/2 -translate-y-1/2 select-none object-cover object-[center_38%]"
        style={{ zIndex: 0 }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          zIndex: 1,
          background: "linear-gradient(to bottom, rgba(0,0,0,0.35), rgba(0,0,0,0.65), rgba(0,0,0,0.82))",
        }}
      />

      <div
        role="group"
        aria-label={t("language")}
        className="absolute right-4 z-20 flex items-center gap-0.5 rounded-full border p-0.5 shadow-sm backdrop-blur-md"
        style={{
          top: "max(0.75rem, env(safe-area-inset-top))",
          borderColor: APP_BORDER,
          background: "rgba(255,255,255,0.06)",
        }}
      >
        <button
          type="button"
          aria-label={t("french")}
          aria-pressed={language === "fr"}
          onClick={() => setLanguage("fr")}
          className="rounded-full px-2.5 py-1 text-[11px] font-bold tracking-wide"
          style={{
            background: language === "fr" ? BRAND_BG : "transparent",
            color: language === "fr" ? TEXT_ON_BRAND : "rgba(255,255,255,0.65)",
          }}
        >
          FR
        </button>
        <span aria-hidden className="px-0.5 text-[11px] opacity-30">
          |
        </span>
        <button
          type="button"
          aria-label={t("english")}
          aria-pressed={language === "en"}
          onClick={() => setLanguage("en")}
          className="rounded-full px-2.5 py-1 text-[11px] font-bold tracking-wide"
          style={{
            background: language === "en" ? BRAND_BG : "transparent",
            color: language === "en" ? TEXT_ON_BRAND : "rgba(255,255,255,0.65)",
          }}
        >
          EN
        </button>
      </div>

      <main
        className="relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-md flex-col justify-between px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(4.75rem,calc(env(safe-area-inset-top)+3rem))] sm:max-w-[21rem]"
      >
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <AnimatePresence mode="wait">
            <motion.div
              key={slide.id}
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -24 }}
              transition={{ duration: 0.28 }}
              className="w-full max-w-[22rem]"
            >
              {slide.emoji !== null ? (
                <p aria-hidden className="mb-5 text-[3rem] leading-none">
                  {slide.emoji}
                </p>
              ) : null}

              {slide.emoji === null ? (
                <div className="mb-5 flex justify-center">
                  <SploveLogoMark
                    logoSrc={logoSrc}
                    onError={() => {
                      setLogoSrc((prev) => (prev !== LOGO_PUBLIC_FALLBACK ? LOGO_PUBLIC_FALLBACK : prev));
                    }}
                  />
                </div>
              ) : null}

              <h1 className="text-[1.35rem] font-bold leading-snug tracking-tight text-white sm:text-[1.5rem]">
                {t(slide.titleKey)}
              </h1>
              <p className="mx-auto mt-3 max-w-[20rem] text-[15px] leading-relaxed text-white/85 sm:text-[16px]">
                {t(slide.subtitleKey)}
              </p>
            </motion.div>
          </AnimatePresence>

          <div className="mt-8 flex items-center justify-center gap-2" aria-hidden>
            {SLIDES.map((s, i) => (
              <span
                key={s.id}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  i === step ? "w-6 bg-[#FF1E2D]" : "w-1.5 bg-white/30"
                }`}
              />
            ))}
          </div>
        </div>

        <div className="mt-8 flex w-full max-w-[22rem] flex-col gap-2.5 self-center">
          <button
            type="button"
            onClick={goNext}
            className="w-full rounded-2xl py-3.5 text-[15px] font-semibold shadow-lg transition active:scale-[0.99]"
            style={{
              backgroundColor: BRAND_BG,
              color: TEXT_ON_BRAND,
              boxShadow: "0 10px 32px rgba(0,0,0,0.45)",
            }}
          >
            {t("continue")}
          </button>
          <button
            type="button"
            onClick={finishIntro}
            className="w-full rounded-2xl py-3 text-[14px] font-semibold text-white/70 transition hover:text-white/90 active:scale-[0.99]"
          >
            {t("skip")}
          </button>
        </div>
      </main>
    </div>
  );
}
