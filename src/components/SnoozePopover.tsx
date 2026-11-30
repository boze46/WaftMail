import { uiText, useUiLanguage } from "@/i18n";
import * as Popover from "@radix-ui/react-popover";
import { Clock, Sun, Sunset, Calendar, CalendarDays } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

interface SnoozePopoverProps {
  children: ReactNode;
  onSelect: (untilMs: number) => void;
}

function nextHour(): number {
  return Date.now() + 3_600_000;
}

function tonight(): number {
  const d = new Date();
  d.setHours(20, 0, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

function tomorrowMorning(): number {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

function thisWeekend(): number {
  const d = new Date();
  const diff = (6 - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + diff);
  d.setHours(10, 0, 0, 0);
  return d.getTime();
}

function nextMonday(): number {
  const d = new Date();
  const diff = (1 - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + diff);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

export function SnoozePopover({ children, onSelect }: SnoozePopoverProps) {
  useUiLanguage();
  const [open, setOpen] = useState(false);

  const presets = [
    { label: uiText("1 小时后"), hint: uiText("快速回看"), icon: Clock, get: nextHour },
    { label: uiText("今晚 20:00"), hint: uiText("下班后"), icon: Sunset, get: tonight },
    { label: uiText("明天 09:00"), hint: uiText("明早开工"), icon: Sun, get: tomorrowMorning },
    { label: uiText("本周末"), hint: uiText("周六 10:00"), icon: Calendar, get: thisWeekend },
    { label: uiText("下周一 09:00"), hint: uiText("下周处理"), icon: CalendarDays, get: nextMonday },
  ];

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={8}
          align="end"
          className="waftmail-popover-content z-[180] w-56 rounded-xl border border-[var(--waftmail-border-strong)] bg-[var(--waftmail-surface-elevated)] p-1.5 shadow-[var(--waftmail-modal-shadow)]"
        >
          <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--waftmail-ink-3)]">
            {uiText("稍后提醒我 (L)")}
          </div>
          {presets.map((p) => {
            const Icon = p.icon;
            return (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  onSelect(p.get());
                  setOpen(false);
                }}
                className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[12.5px] text-[var(--waftmail-ink)] hover:bg-[var(--waftmail-wash)] press-scale cursor-default"
              >
                <span className="flex items-center gap-2">
                  <Icon className="w-3.5 h-3.5 text-[var(--waftmail-amber)]" />
                  <span>{p.label}</span>
                </span>
                <span className="text-[11px] text-[var(--waftmail-ink-3)]">
                  {p.hint}
                </span>
              </button>
            );
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
