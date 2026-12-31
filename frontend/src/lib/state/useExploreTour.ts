"use client";

import { useCallback, useState } from "react";

const STORAGE_KEY = "soopath-explore-tour-v1";

/**
 * On-demand Explore Spotlight tour state.
 * Never auto-blocks first visit — users open it explicitly via 「探索指南」.
 */
export function useExploreTour() {
  const [tourOpen, setTourOpen] = useState(false);
  const dismissTour = useCallback(() => {
    setTourOpen(false);
    try {
      window.localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // Explicit dismissal still works for this session without storage.
    }
  }, []);
  return { tourOpen, setTourOpen, dismissTour };
}
