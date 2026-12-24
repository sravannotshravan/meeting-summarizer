import { useEffect, useRef, useState } from "react";
import { loadTheme, saveTheme, watchSystemTheme, type ThemeChoice } from "../lib/theme";

const OPTIONS: { value: ThemeChoice; label: string; icon: React.ReactNode }[] = [
  {
    value: "light",
    label: "Light",
    icon: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
      </>
    ),
  },
  {
    value: "dark",
    label: "Dark",
    icon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
  },
  {
    value: "system",
    label: "System",
    icon: (
      <>
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M8 20h8M12 16v4" />
      </>
    ),
  },
];

export default function ThemePicker() {
  const [choice, setChoice] = useState<ThemeChoice>(loadTheme);
  const choiceRef = useRef(choice);

  useEffect(() => {
    choiceRef.current = choice;
  }, [choice]);

  useEffect(() => watchSystemTheme(() => choiceRef.current), []);

  function pick(value: ThemeChoice) {
    setChoice(value);
    saveTheme(value);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = OPTIONS.findIndex((option) => option.value === choice);
    const next = OPTIONS[(index + step + OPTIONS.length) % OPTIONS.length];
    pick(next.value);
    const group = event.currentTarget as HTMLElement;
    group.querySelector<HTMLButtonElement>(`[data-value="${next.value}"]`)?.focus();
  }

  return (
    <div className="theme-picker" role="radiogroup" aria-label="Colour theme" onKeyDown={onKeyDown}>
      {OPTIONS.map((option) => {
        const selected = option.value === choice;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.label}
            title={option.label}
            data-value={option.value}
            tabIndex={selected ? 0 : -1}
            className={selected ? "is-selected" : undefined}
            onClick={() => pick(option.value)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {option.icon}
            </svg>
          </button>
        );
      })}
    </div>
  );
}
