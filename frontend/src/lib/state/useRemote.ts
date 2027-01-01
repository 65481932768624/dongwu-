"use client";

import { useEffect, useRef, useState } from "react";
import { subscribeBackendFallback } from "../adapter/backendFallback";
import { requestError } from "./errors";

type RemoteState<T> = { key: string; version: number; latest?: T; error?: string };

export function useRemote<T>(key: string, load: () => Promise<T>, enabled = true) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<RemoteState<T>>();
  const recoveryRef = useRef(-1);
  const retry = () => setVersion((value) => value + 1);

  useEffect(() => {
    if (!enabled) return;
    return subscribeBackendFallback((fallback) => {
      if (recoveryRef.current < 0) {
        recoveryRef.current = fallback.recoveryCount;
        return;
      }
      if (fallback.recoveryCount !== recoveryRef.current) {
        recoveryRef.current = fallback.recoveryCount;
        setVersion((value) => value + 1);
      }
    });
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    // Defer starting the request so the Strict Mode probe can clean up first.
    const timer = window.setTimeout(() => {
      load().then(
        (latest) => current && setResult({ key, version, latest }),
        (error: unknown) => current && setResult((old) => ({ key, version, latest: old?.latest, error: requestError(error) })),
      );
    }, 0);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
    // The key identifies all request parameters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key, version]);

  const active = enabled && result?.key === key && result.version === version ? result : undefined;
  useEffect(() => {
    if (!active?.error) return;
    const reconnect = () => setVersion((value) => value + 1);
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, [active?.error]);

  return { data: active?.error ? undefined : active?.latest, previous: result?.latest, error: active?.error, loading: enabled && !active, retry };
}
