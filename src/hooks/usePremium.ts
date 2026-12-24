import { useEffect, useState } from "react";
import { isPublicBetaFreeMode } from "../constants/publicBetaFreeMode";
import { deferSecondaryWork } from "../lib/deferSecondaryWork";
import { isNativeCapacitorApp } from "../lib/authRedirect";
import { hasPremiumAccess } from "../services/premium.service";

export function usePremium(profileId: string | null) {
  const [hasPlus, setHasPlus] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (isPublicBetaFreeMode()) {
      setHasPlus(false);
      setIsLoading(false);
      return;
    }
    if (!profileId) {
      setHasPlus(false);
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    const deferMs = isNativeCapacitorApp() ? 3_500 : 1_200;
    const cancelDefer = deferSecondaryWork(() => {
      setIsLoading(true);
      void hasPremiumAccess(profileId).then((ok) => {
        if (!cancelled) {
          setHasPlus(ok);
          setIsLoading(false);
        }
      });
    }, deferMs);
    return () => {
      cancelled = true;
      cancelDefer();
    };
  }, [profileId]);

  return { hasPlus, isLoading };
}
