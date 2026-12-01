import React from "react";
import type { CaptionLine } from "../hooks/useIrisVoice";

interface IrisSubtitlesProps {
  lines: CaptionLine[];
  /** Dimmed, static: what Iris just said, shown while the user is answering. */
  quiet?: boolean;
}

/** How many earlier lines stay on screen above the one being spoken. */
const HISTORY = 1;

/**
 * Live subtitles for Iris's voice. Each line mounts the moment its audio starts, and its words reveal on a CSS
 * schedule matched to the audio, so the text appears as it's said without re-rendering every frame.
 */
export const IrisSubtitles = React.memo(function IrisSubtitles({ lines, quiet = false }: IrisSubtitlesProps) {
  const visible = lines.slice(-(HISTORY + 1));
  return (
    <div className={`iris-subtitles ${quiet ? "is-quiet" : ""}`} aria-live="off">
      {/* Screen readers get each line once, whole, instead of word by word. */}
      <span className="sr-only" aria-live="polite">
        {lines.length ? lines[lines.length - 1].text : ""}
      </span>
      {visible.map((line, index) => {
        const age = visible.length - 1 - index;
        return (
          <p
            key={line.id}
            className={`iris-subtitle-line ${line.state === "speaking" && !quiet ? "is-live" : "is-said"}`}
            data-age={age}
            aria-hidden="true"
          >
            {line.words.map((word, i) => (
              <React.Fragment key={i}>
                <span
                  className="iris-word"
                  style={{ "--at": `${word.at}ms` } as React.CSSProperties}
                >
                  {word.text}
                </span>
                {i < line.words.length - 1 ? " " : null}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
});
