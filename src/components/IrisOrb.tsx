import React from "react";

export type IrisOrbPhase =
  | "idle"
  | "listening"
  | "transcribing"
  | "thinking"
  | "working"
  | "speaking"
  | "waiting";

interface IrisOrbProps {
  phase: IrisOrbPhase;
  level: number;
  size?: "hero" | "mini";
  onClick?: () => void;
  disabled?: boolean;
  label?: string;
}

export const IrisOrb: React.FC<IrisOrbProps> = ({
  phase,
  level,
  size = "hero",
  onClick,
  disabled = false,
  label,
}) => {
  const clamped = Math.max(0, Math.min(1, level));
  const scale =
    phase === "listening"
      ? 1 + clamped * 0.22
      : phase === "speaking"
        ? 1 + clamped * 0.16
        : 1;

  const ariaLabel =
    label ||
    (phase === "listening"
      ? "Listening — tap to send or pause"
      : phase === "speaking"
        ? "Iris is speaking — tap to interrupt"
        : phase === "thinking" || phase === "working" || phase === "transcribing"
          ? "Iris is working"
          : "Tap to speak to Iris");

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={phase === "listening"}
      data-phase={phase}
      className={`iris-voice-orb is-${size} is-${phase}`}
      style={
        {
          "--orb-scale": scale.toFixed(3),
          "--orb-level": clamped.toFixed(3),
        } as React.CSSProperties
      }
    >
      <span className="iris-orb-halo" aria-hidden="true" />
      <span className="iris-orb-ripple" aria-hidden="true" />
      <span className="iris-orb-sphere" aria-hidden="true">
        <span className="iris-orb-cloud-layer" />
        <span className="iris-orb-plasma-a" />
        <span className="iris-orb-plasma-b" />
        <span className="iris-orb-core-glow" />
        <span className="iris-orb-rim" />
      </span>
    </button>
  );
};
