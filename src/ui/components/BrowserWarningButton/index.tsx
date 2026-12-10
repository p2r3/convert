import { useWorkers } from "src/main";
import { PopupData } from "src/ui/AppState";
import { openPopup } from "src/ui/PopupStore";
import { TriangleAlert } from "lucide-preact";
import useTooltip from "src/ui/scripts/useTooltip";
import { useRef } from "preact/hooks";
import StyledButton, { ButtonVariant } from "src/ui/components/StyledButton";

import "./index.css";

const CODECS = ["VideoEncoder", "VideoDecoder", "AudioEncoder", "AudioDecoder"];

/** Missing browser features that a lot of handlers depend on. */
function getWarnings() {
  const warnings: { feature: string; effect: string }[] = [];
  if (!("WebAssembly" in globalThis))
    warnings.push({ feature: "WebAssembly", effect: "Many conversions won't work." });
  if (!("OffscreenCanvas" in globalThis))
    warnings.push({ feature: "OffscreenCanvas", effect: "Many image conversions won't work." });
  if (!globalThis.crossOriginIsolated)
    warnings.push({
      feature: "Multithreading",
      effect: "Many audio and video conversions won't work.",
    });
  if (!useWorkers)
    warnings.push({
      feature: "Web Workers",
      effect: "The page may freeze while converting, and cancelling might not work.",
    });
  // some browsers only have the video half
  const missing = CODECS.filter((name) => !(name in globalThis));
  if (missing.length)
    warnings.push({
      feature: missing.length === CODECS.length ? "WebCodecs" : `WebCodecs (${missing.join(", ")})`,
      effect: "Audio and video conversions may be slower, and some might not work.",
    });
  return warnings;
}

/** Only render this once the formats are ready, workers and isolation aren't settled before that. */
export default function BrowserWarningButton() {
  const btnRef = useRef<HTMLButtonElement>(null);

  useTooltip(btnRef, "Some features are unavailable");

  const warnings = getWarnings();
  if (!warnings.length) return null;

  const onWarningClick = () => {
    PopupData.value = {
      dismissible: true,
      buttonText: "Got it",
      contents: (
        <>
          <h1>Some features are unavailable</h1>
          <p>Your browser doesn't support everything this app uses. Updating it might help.</p>
          <ul>
            {warnings.map(({ feature, effect }) => (
              <li key={feature}>
                <strong>{feature}</strong>: {effect}
              </li>
            ))}
          </ul>
        </>
      ),
    };
    openPopup();
  };

  return (
    <StyledButton
      buttonRef={btnRef}
      className="browser-warning-button"
      variant={ButtonVariant.Icon}
      ariaLabel="Some features are unavailable"
      onClick={onWarningClick}
    >
      <TriangleAlert size={18} aria-hidden="true" />
    </StyledButton>
  );
}
