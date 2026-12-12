import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface Polled<T> {
  data: T | null;
  error: Error | null;
  loading: boolean;
  updatedAt: number | null;
}

/**
 * Consulta periódica que se pausa cuando la pestaña no está visible
 * (no tiene caso gastar invocaciones de Lambda si nadie está mirando)
 * y conserva los últimos datos si una consulta falla.
 */
export function usePolling<T>(fetcher: (signal: AbortSignal) => Promise<T>, intervalMs: number, key = ''): Polled<T> {
  const [state, setState] = useState<Polled<T>>({ data: null, error: null, loading: true, updatedAt: null });
  const fetcherRef = useRef(fetcher);
  useLayoutEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    const ctrl = new AbortController();
    let timer: number | undefined;
    let running = false;

    const run = async () => {
      window.clearTimeout(timer);
      if (document.hidden || running) return;
      running = true;
      setState((s) => ({ ...s, loading: true }));
      try {
        const data = await fetcherRef.current(ctrl.signal);
        setState({ data, error: null, loading: false, updatedAt: Date.now() });
      } catch (err) {
        if (ctrl.signal.aborted) return;
        setState((s) => ({ ...s, error: err as Error, loading: false }));
      } finally {
        running = false;
        if (!ctrl.signal.aborted) timer = window.setTimeout(run, intervalMs);
      }
    };

    const onVisibility = () => {
      if (!document.hidden) void run();
    };

    void run();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [intervalMs, key]);

  return state;
}

/** Re-renderiza periódicamente para mantener frescos los textos "hace X min". */
export function useNow(intervalMs = 10_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Ancho real de un elemento, para dibujar el SVG a escala 1:1 (líneas nítidas). */
export function useElementWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}
