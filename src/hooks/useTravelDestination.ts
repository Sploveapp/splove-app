import { isPrivateGpsEnabled } from "../lib/privateGpsMode";
import { useCallback, useEffect, useRef, useState } from "react";
import { parseFiniteCoordinate, type DiscoveryRadiusKm } from "../constants/discoverGeo";
import { resolveTravelDestinationAccess, type TravelDestinationAccess } from "../lib/travelDestinationAccess";
import {
  decideTravelActivation,
  destinationDraftCityAfterLoad,
  isDestinationSearchActive,
  isValidTravelCoords,
  rememberedDestinationRadius,
} from "../lib/travelDestinationDecision";
import {
  setTravelLocation,
  fetchViewerTravelFields,
} from "../services/travelDestination.service";
import { supabase } from "../lib/supabase";
import {
  SPLOVE_ENTITLEMENT_CHANGED_EVENT,
  type SploveEntitlementChangedDetail,
} from "../lib/sploveEntitlementEvents";

export type TravelDestinationState = {
  enabled: boolean;
  city: string;
  radiusKm: DiscoveryRadiusKm;
  latitude: number | null;
  longitude: number | null;
};

export type TravelPlaceCoords = {
  lat: number;
  lng: number;
  city: string;
};

const DEFAULT_RADIUS: DiscoveryRadiusKm = 25;

export function useTravelDestination(userId: string | null | undefined) {
  const [access, setAccess] = useState<TravelDestinationAccess>({
    entitled: false,
    viaSplovePlus: false,
    viaDestinationOption: false,
    commerciallySuspended: true,
  });
  const [state, setState] = useState<TravelDestinationState>({
    enabled: false,
    city: "",
    radiusKm: DEFAULT_RADIUS,
    latitude: null,
    longitude: null,
  });
  const [draftCity, setDraftCityState] = useState("");
  const [draftRadius, setDraftRadius] = useState<DiscoveryRadiusKm>(DEFAULT_RADIUS);
  const [selectedPlace, setSelectedPlace] = useState<TravelPlaceCoords | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const savingRef = useRef(false);

  const refresh = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [accessRes, profileRes] = await Promise.all([
        resolveTravelDestinationAccess(userId),
        isPrivateGpsEnabled()
          ? fetchViewerTravelFields(userId).then((data) => ({ data }))
          : supabase
              .from("profiles")
              .select(
                "travel_location_enabled, travel_city, travel_latitude, travel_longitude, travel_radius_km",
              )
              .eq("id", userId)
              .maybeSingle(),
      ]);
      setAccess(accessRes);

      const pr = profileRes.data as Record<string, unknown> | null;
      const enabled = pr?.travel_location_enabled === true;
      const travelCity = typeof pr?.travel_city === "string" ? pr.travel_city : "";
      const radius = rememberedDestinationRadius(pr?.travel_radius_km ?? null);
      const lat = parseFiniteCoordinate(pr?.travel_latitude);
      const lng = parseFiniteCoordinate(pr?.travel_longitude);

      setState({ enabled, city: travelCity, radiusKm: radius, latitude: lat, longitude: lng });
      setDraftCityState(destinationDraftCityAfterLoad(travelCity));
      setDraftRadius(radius);
      setSelectedPlace(null);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!userId) return;
    const onEntitlementChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<SploveEntitlementChangedDetail>).detail;
      if (detail?.userId && detail.userId !== userId) return;
      void refresh();
    };
    window.addEventListener(SPLOVE_ENTITLEMENT_CHANGED_EVENT, onEntitlementChanged);
    return () => window.removeEventListener(SPLOVE_ENTITLEMENT_CHANGED_EVENT, onEntitlementChanged);
  }, [userId, refresh]);

  const setDraftCity = useCallback((value: string) => {
    setDraftCityState(value);
    setSelectedPlace((prev) => {
      if (!prev) return null;
      return value.trim() === prev.city.trim() ? prev : null;
    });
  }, []);

  const selectPlace = useCallback((place: TravelPlaceCoords) => {
    const city = place.city.trim();
    setDraftCityState(city);
    setSelectedPlace({
      lat: place.lat,
      lng: place.lng,
      city,
    });
    setMessage(null);
  }, []);

  const activate = useCallback(async () => {
    if (!userId) return false;
    if (!access.entitled) {
      setMessage("entitlement_required");
      return false;
    }
    if (savingRef.current) return false;

    savingRef.current = true;
    setSaving(true);
    setMessage(null);
    try {
      const decision = decideTravelActivation({
        draftCity,
        enabled: state.enabled,
        storedCity: state.city,
        storedLatitude: state.latitude,
        storedLongitude: state.longitude,
        selectedPlace,
      });
      if (!decision.ok) {
        setMessage(decision.error);
        return false;
      }
      const lat = decision.latitude;
      const lng = decision.longitude;
      const city = decision.city;

      if (!isValidTravelCoords(lat, lng)) {
        setMessage("geocode_failed");
        return false;
      }

      const result = await setTravelLocation({
        enabled: true,
        latitude: lat,
        longitude: lng,
        city,
        radiusKm: draftRadius,
      });
      if (!result.ok) {
        setMessage(result.error);
        return false;
      }
      await refresh();
      return true;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [
    userId,
    access.entitled,
    draftCity,
    draftRadius,
    selectedPlace,
    state.enabled,
    state.latitude,
    state.longitude,
    state.city,
    refresh,
  ]);

  const deactivate = useCallback(async () => {
    if (!userId) return false;
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    setMessage(null);
    try {
      const result = await setTravelLocation({ enabled: false });
      if (!result.ok) {
        setMessage(result.error);
        return false;
      }
      await refresh();
      return true;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [userId, refresh]);

  const searchActive = isDestinationSearchActive({
    entitled: access.entitled,
    enabled: state.enabled,
    city: state.city,
    latitude: state.latitude,
    longitude: state.longitude,
    radiusKm: state.radiusKm,
  });

  return {
    access,
    state,
    searchActive,
    draftCity,
    setDraftCity,
    draftRadius,
    setDraftRadius,
    selectedPlace,
    selectPlace,
    loading,
    saving,
    message,
    setMessage,
    refresh,
    activate,
    deactivate,
  };
}
