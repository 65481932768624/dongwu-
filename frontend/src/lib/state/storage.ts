"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { safeCopyText } from "../core/browserSafety";
import { redactActiveStudent, safeStudentText } from "../privacy";

export function mutateStoredValue<T>(
  key: string,
  initial: T,
  fallback: T,
  updater: (prior: T) => T,
  publish: (value: T) => void,
  normalize?: (stored: T) => T,
) {
  const mutate = () => {
    let prior = fallback;
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(key);
      prior = raw === null ? initial : (JSON.parse(raw) as T);
      if (normalize) prior = normalize(prior);
    } catch {
      // Preserve session progress if storage is unavailable or corrupt.
    }
    const next = updater(prior);
    if (Object.is(next, prior)) {
      publish(next);
      return;
    }
    try {
      const serialized = JSON.stringify(next);
      if (serialized !== raw) {
        window.localStorage.setItem(key, serialized);
        window.dispatchEvent(new CustomEvent("soopath-storage", { detail: key }));
      }
    } catch {
      // The caller still receives the updated session value.
    }
    publish(next);
  };

  // Origin-wide Web Locks serialize the read-modify-write across tabs.
  const locks = window.navigator?.locks;
  if (locks) {
    let entered = false;
    void locks
      .request("soopath-storage:" + key, () => {
        entered = true;
        mutate();
      })
      .catch(() => {
        if (!entered) mutate();
      });
  } else mutate();
}

export function useStoredState<T>(key: string, initial: T, normalize?: (stored: T) => T) {
  const defaults = useRef(initial);
  const current = useRef(initial);
  const [value, setValue] = useState(initial);
  const [ready, setReady] = useState(false);
  const publish = useCallback((next: T) => {
    current.current = next;
    setValue(next);
  }, []);

  useEffect(() => {
    const read = () => {
      try {
        const stored = window.localStorage.getItem(key);
        const parsed = stored === null ? defaults.current : (JSON.parse(stored) as T);
        const next = normalize ? normalize(parsed) : parsed;
        if (JSON.stringify(next) !== JSON.stringify(current.current)) publish(next);
      } catch {
        // Storage can be unavailable in private browsing.
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) read();
    };
    const onLocal = (event: Event) => {
      if ((event as CustomEvent<string>).detail === key) read();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("soopath-storage", onLocal);
    read();
    setReady(true);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("soopath-storage", onLocal);
    };
  }, [key, normalize, publish]);

  const update = useCallback(
    (next: T | ((prior: T) => T)) => {
      mutateStoredValue(
        key,
        defaults.current,
        current.current,
        typeof next === "function" ? (next as (prior: T) => T) : () => next,
        publish,
        normalize,
      );
    },
    [key, normalize, publish],
  );
  return [value, update, ready] as const;
}

export function useDebounced(value: string, delay = 280) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [delay, value]);
  return debounced;
}

export function checklistItemKey(text: string) {
  return encodeURIComponent(safeStudentText(text, undefined, true).normalize("NFKC").trim().replace(/\s+/g, " "));
}

export function writeStoredCheck(storage: Storage, key: string, checked: boolean) {
  // Each checkbox has its own atomic storage entry, even on browsers without Web Locks.
  const saved = storage.getItem(key) === "1";
  if (checked === saved) return;
  if (checked) storage.setItem(key, "1");
  else storage.removeItem(key);
}

export function useIndependentChecks(namespace: string) {
  const prefix = namespace + ":";
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const read = () => {
      try {
        const storage = window.localStorage;
        const next: Record<string, boolean> = {};
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key?.startsWith(prefix) && storage.getItem(key) === "1") next[key.slice(prefix.length)] = true;
        }
        setChecks(next);
      } catch {
        // Keep session state when storage is unavailable.
      }
    };
    const receive = (event: StorageEvent) => {
      if (event.key === null) read();
      else if (event.key.startsWith(prefix)) {
        const key = event.key;
        setChecks((prior) => ({ ...prior, [key.slice(prefix.length)]: window.localStorage.getItem(key) === "1" }));
      }
    };
    const local = (event: Event) => {
      if ((event as CustomEvent<string>).detail === namespace) read();
    };
    window.addEventListener("storage", receive);
    window.addEventListener("soopath-storage", local);
    read();
    setReady(true);
    return () => {
      window.removeEventListener("storage", receive);
      window.removeEventListener("soopath-storage", local);
    };
  }, [namespace, prefix]);
  const update = (id: string, checked: boolean) => {
    try {
      writeStoredCheck(window.localStorage, prefix + id, checked);
      window.dispatchEvent(new CustomEvent("soopath-storage", { detail: namespace }));
    } catch {
      setChecks((prior) => ({ ...prior, [id]: checked }));
    }
  };
  return [checks, update, ready] as const;
}

export function toggleStoredCheck(previous: Record<string, string[]>, group: string, id: string) {
  const checks = previous[group] ?? [];
  return { ...previous, [group]: checks.includes(id) ? checks.filter((value) => value !== id) : [...checks, id] };
}

export async function copyStudentCard(text: string) {
  const ok = await safeCopyText(safeStudentText(redactActiveStudent(text)));
  if (!ok) throw new Error("clipboard_unavailable");
}
