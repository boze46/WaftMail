import { uiText } from "@/i18n";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/tauri";
import type { MessageBody, MessageDetail, SecurityAnalysis } from "@/types/mail";

const maxBytes = 8 * 1024 * 1024;
const cache = new Map<string, { body: MessageBody; bytes: number }>();
const pending = new Map<string, Promise<MessageBody>>();
let cachedBytes = 0;

function getBody(id: string, version: number): Promise<MessageBody> {
  const key = JSON.stringify([id, version]);
  const saved = cache.get(key);
  if (saved) {
    cache.delete(key);
    cache.set(key, saved);
    return Promise.resolve(saved.body);
  }
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const request = api.getMessageBody(id, version).then((body) => {
    if (!body) throw new Error(uiText("邮件内容已更新，请刷新后重试"));
    const bytes = 2 * (body.htmlBody.length + body.textBody.length +
      Object.values(body.inlinePreviews).reduce((sum, value) => sum + value.length, 0));
    if (bytes <= maxBytes) {
      cache.set(key, { body, bytes });
      cachedBytes += bytes;
      for (const [oldKey, old] of cache) {
        if (cachedBytes <= maxBytes && cache.size <= 64) break;
        cache.delete(oldKey);
        cachedBytes -= old.bytes;
      }
    }
    return body;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

function mergeBody(message: MessageDetail, body: MessageBody): MessageDetail {
  const { htmlBody, textBody, inlinePreviews } = body;
  return {
    ...message, htmlBody, textBody,
    attachments: message.attachments.map((attachment) => {
      const previewDataUrl = inlinePreviews[attachment.id];
      return previewDataUrl ? { ...attachment, previewDataUrl } : attachment;
    }),
  };
}

export async function readMessageBody(message: MessageDetail): Promise<MessageDetail> {
  if (message.bodyVersion === undefined) return message;
  return mergeBody(message, await getBody(message.id, message.bodyVersion));
}

export function useMessageBody(message: MessageDetail | null | undefined, open: boolean) {
  const id = message?.id;
  const version = message?.bodyVersion;
  const [loaded, setLoaded] = useState<{
    id: string; version: number; body?: MessageBody; error?: string;
  }>();
  useEffect(() => {
    if (!open || !id || version === undefined) return;
    let cancelled = false;
    void getBody(id, version).then(
      (body) => { if (!cancelled) setLoaded({ id, version, body }); },
      (error) => { if (!cancelled) setLoaded({ id, version, error: String(error) }); },
    );
    return () => { cancelled = true; };
  }, [id, version, open]);
  const current = loaded?.id === id && loaded?.version === version ? loaded : undefined;
  const hydrated = useMemo(() => {
    if (!message || !open) return null;
    if (version === undefined) return message;
    return current?.body ? mergeBody(message, current.body) : null;
  }, [message, current?.body, open, version]);
  return { message: hydrated, error: current?.error };
}

export function useDefaultRemoteImages(message: MessageDetail | null, blockRemoteImages: boolean) {
  const key = message && JSON.stringify([
    message.id, message.bodyVersion, message.from.email, message.from.name,
    message.subject, message.rfcMessageId,
  ]);
  const [checked, setChecked] = useState<{ key: string; risk: SecurityAnalysis["riskLevel"] }>();
  const onLocalAnalysis = useCallback((analysis: SecurityAnalysis) => {
    if (key) setChecked({ key, risk: analysis.riskLevel });
  }, [key]);
  // Older messages can still be waiting for their first local risk assessment.
  const risk = message?.securityAnalysis?.riskLevel ?? (checked?.key === key ? checked?.risk : undefined);
  const allowByDefault = !blockRemoteImages && !message?.isSpam &&
    (risk === "safe" || risk === "caution");
  return { allowByDefault, onLocalAnalysis };
}
