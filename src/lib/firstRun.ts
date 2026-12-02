import { create } from "zustand";

export type FirstRunPhase = "intro" | "waiting" | "tour" | "done";

export function shouldStartTour(state: {
  phase: FirstRunPhase;
  accountsReady: boolean;
  hasSamples: boolean;
  busy: boolean;
}): boolean {
  return state.phase === "waiting" && state.accountsReady && state.hasSamples && !state.busy;
}

const INTRO_KEY = "waftmail.firstRun.intro";
const TOUR_KEY = "waftmail.firstRun.tour";

function read(key: string): string | null | undefined {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

function remember(key: string) {
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    // Best-effort only.
  }
}

function initialPhase(): FirstRunPhase {
  if (typeof window === "undefined") return "done";
  const intro = read(INTRO_KEY);
  const tour = read(TOUR_KEY);
  // Without working storage nothing could be remembered, and the welcome would come back
  // on every launch. Leave it out instead.
  if (intro === undefined || tour === undefined) return "done";
  if (tour) return "done";
  return intro ? "waiting" : "intro";
}

interface FirstRunState {
  phase: FirstRunPhase;
  finishIntro: () => void;
  startTour: () => void;
  finishTour: (clearSamples?: () => Promise<void>) => Promise<void>;
  /** Shows the tour again on request. */
  replayTour: () => void;
}

export const useFirstRun = create<FirstRunState>((set, get) => ({
  phase: initialPhase(),
  finishIntro: () => {
    remember(INTRO_KEY);
    if (get().phase === "intro") set({ phase: "waiting" });
  },
  startTour: () => {
    if (get().phase === "waiting") set({ phase: "tour" });
  },
  finishTour: async (clearSamples) => {
    // Remember the user's choice before IPC so a restart retries interrupted cleanup.
    remember(TOUR_KEY);
    if (clearSamples) await clearSamples();
    set({ phase: "done" });
  },
  replayTour: () => set({ phase: "tour" }),
}));

/** Development aid: forget that this computer has seen the welcome. */
export function forgetFirstRun() {
  try {
    window.localStorage.removeItem(INTRO_KEY);
    window.localStorage.removeItem(TOUR_KEY);
  } catch {
    // Best-effort only.
  }
}
