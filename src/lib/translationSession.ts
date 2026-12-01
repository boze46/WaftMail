import { create } from "zustand";
import { toast } from "sonner";
import { uiDiagnostic, uiText } from "@/i18n";
import { api } from "@/lib/tauri";
import { useWaftmailStore } from "@/store/useWaftmailStore";
import type { SaveTranslationConfigRequest, TranslationConfig } from "@/types/mail";

/**
 * Once the user translates a mail, foreign mail opened afterwards is translated too, until
 * they ask for the original again. Kept for this session only; the reader and the flow
 * view share it.
 */
export const useTranslationSession = create<{ following: boolean }>(() => ({
  following: false,
}));

export function followTranslation(following: boolean) {
  if (useTranslationSession.getState().following !== following) {
    useTranslationSession.setState({ following });
  }
}

/** A save request that keeps everything already configured, including the stored key. */
export function translationConfigRequest(
  config: TranslationConfig,
  change: Partial<SaveTranslationConfigRequest> = {}
): SaveTranslationConfigRequest {
  return {
    provider: config.provider,
    targetLanguage: config.targetLanguage,
    autoTranslate: config.autoTranslate,
    deeplEndpoint: config.deeplEndpoint,
    microsoftRegion: config.microsoftRegion || "global",
    customBaseUrl: config.customBaseUrl,
    customModel: config.customModel,
    apiKey: null,
    ...change,
  };
}

async function saveAutoTranslate(mode: string): Promise<string> {
  const { translationConfig, setTranslationConfig } = useWaftmailStore.getState();
  const current = translationConfig ?? (await api.getTranslationConfig());
  const saved = await api.saveTranslationConfig(
    translationConfigRequest(current, { autoTranslate: mode })
  );
  setTranslationConfig(saved);
  return current.autoTranslate;
}

/** Translates foreign mail automatically from now on; undo restores the previous mode. */
export async function translateForeignMailAlways(undoHere: () => void) {
  try {
    const previous = await saveAutoTranslate("always");
    toast.success(uiText("以后外语邮件会自动翻译"), {
      action: {
        label: uiText("撤销"),
        onClick: () => {
          undoHere();
          void saveAutoTranslate(previous).catch((e) => toast.error(uiDiagnostic(e)));
        },
      },
    });
  } catch (e) {
    toast.error(uiDiagnostic(e));
  }
}
