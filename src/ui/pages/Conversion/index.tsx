import "./index.css";

import { useState, useMemo, useCallback, useEffect, useRef } from "preact/hooks";
import {
  ConversionOptions,
  FormatListVersion,
  SelectedFiles,
  type ConversionOption,
  type ConversionOptionsMap,
} from "src/main";
import { Mode, ModeEnum } from "src/ui/SettingsStore";
import { getExt, stripExt } from "src/common/index.ts";
import { formatIdentifier, sameFormat, type FileData } from "src/FormatHandler";
import { detectFormatMatches } from "src/detectFormat";

import ConversionHeader from "src/ui/components/Conversion/ConversionHeader";
import FormatExplorer from "src/ui/components/Conversion/FormatExplorer";
import LoadingScreen, { type ConversionRunState } from "src/ui/components/LoadingScreen";
import Footer from "src/ui/components/Footer";
import { ArrowLeft, ArrowRight, Plus } from "lucide-preact";
import { PopupData } from "src/ui/AppState";
import { openPopup, popupOpen } from "src/ui/PopupStore";
import FileInfoBadge from "src/ui/components/FileInfo";
import { ConversionInProgress, CurrentPage, Pages } from "src/ui/AppState";
import { ProgressStore } from "src/ui/ProgressStore";
import StyledButton, { ButtonVariant } from "src/ui/components/StyledButton";
import SettingsPanel from "src/ui/components/Conversion/SettingsPanel";
import {
  SettingsPanelOpen,
  applicableSettings,
  availableSettings,
} from "src/ui/ConversionSettingsStore";

let previousSelection: {
  fileExt: string;
  from: ConversionOption;
  to: ConversionOption;
} | null = null;

type ConversionStep = "select-from" | "select-to" | "converting";

function countAvailableFormats(
  options: ConversionOptionsMap,
  direction: "from" | "to",
  advancedMode: boolean,
): number {
  const seen = new Set<string>();
  let count = 0;

  for (const [format] of options) {
    if (direction === "from" && !format.from) continue;
    if (direction === "to" && !format.to) continue;

    if (advancedMode) {
      count += 1;
      continue;
    }

    const dedupeKey = formatIdentifier(format);
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    count += 1;
  }

  return count;
}

function getConversionOptions(): ConversionOptionsMap {
  if (ConversionOptions.size) return new Map(ConversionOptions);
  throw new Error("Can't build format list!", { cause: "UI got empty global format list" });
}

/** Input formats the first file could be, best match first. */
function getMatchingFromFormats(options: ConversionOptionsMap, files: File[]) {
  if (files.length === 0) return [];
  const fromFormats = [...options.keys()].filter((format) => format.from);
  return detectFormatMatches(files[0], fromFormats, { loose: true });
}

function removeFile(key: string) {
  const rest = Object.fromEntries(Object.entries(SelectedFiles.value).filter(([k]) => k !== key));
  SelectedFiles.value = rest;
  if (Object.keys(rest).length === 0) CurrentPage.value = Pages.Upload;
}

function addFiles(fileList: FileList | null | undefined) {
  if (!fileList || fileList.length === 0) return;

  const files = [...Object.values(SelectedFiles.value), ...Array.from(fileList)];

  const sameMime = files.every((file) => file.type === files[0].type);
  if (!sameMime) {
    PopupData.value = {
      title: "Invalid selection",
      text: "All input files must be of the same type.",
      dismissible: true,
      buttonText: "OK",
    };
    openPopup();
    return;
  }

  SelectedFiles.value = Object.fromEntries(
    files.map((file) => [`${file.name}-${file.lastModified}`, file]),
  );
}

export default function Conversion() {
  const actionRef = useRef<HTMLButtonElement>(null);
  const filesRef = useRef<HTMLDivElement>(null);
  const actionBarRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const previousStep = useRef<ConversionStep | null>(null);
  const allOptions = useMemo(getConversionOptions, [FormatListVersion.value]);
  const files = useMemo(() => Object.values(SelectedFiles.value), [SelectedFiles.value]);
  const firstFile = files[0];
  const isAdvanced = Mode.value === ModeEnum.Advanced;
  const fileExt = firstFile ? getExt(firstFile.name).toLowerCase() : null;

  const fromMatches = useMemo(() => getMatchingFromFormats(allOptions, files), [allOptions, files]);

  const matchingFrom = useMemo<ConversionOptionsMap>(
    () => new Map(fromMatches.map(({ format }) => [format, allOptions.get(format)!])),
    [fromMatches, allOptions],
  );

  const fromMatchQuality = useMemo(
    () => new Map(fromMatches.map(({ format, match }) => [format, match])),
    [fromMatches],
  );

  const autoSelectOption = useMemo<ConversionOption | null>(() => {
    if (!fromMatches.length) return null;
    const first: ConversionOption = [fromMatches[0].format, allOptions.get(fromMatches[0].format)!];
    if (Mode.value !== ModeEnum.Simple) return fromMatches.length === 1 ? first : null;

    // chances are, an exact extension + MIME match is what the user wants
    if (fromMatches[0].match === "exact") return first;
    const uniqueFormats = new Set(fromMatches.map(({ format }) => formatIdentifier(format)));
    return uniqueFormats.size === 1 ? first : null;
  }, [fromMatches, allOptions, Mode.value]);

  const [step, setStep] = useState<ConversionStep>(() => {
    if (autoSelectOption) return "select-to";
    return "select-from";
  });

  const [fromOption, setFromOption] = useState<ConversionOption | null>(autoSelectOption);
  const [showAll, setShowAll] = useState(files.length === 0);

  const [toOption, setToOption] = useState<ConversionOption | null>(null);
  const [isConverting, setIsConverting] = useState(false);
  const [runState, setRunState] = useState<ConversionRunState>("running");
  const [runDetail, setRunDetail] = useState<string>();
  const [outputFiles, setOutputFiles] = useState<FileData[]>([]);
  const runId = useRef(0);

  const settingSpecs = useMemo(() => {
    if (!toOption) return new Map();
    if (isAdvanced) return availableSettings([toOption]);
    const id = formatIdentifier(toOption[0]);
    return availableSettings(
      [...allOptions].filter(([f]) => f.to && formatIdentifier(f) === id),
      true,
    );
  }, [toOption, isAdvanced, allOptions]);
  const settings = applicableSettings(settingSpecs);

  useEffect(() => {
    if (!firstFile || isConverting) return;

    const remembered = previousSelection;
    const sameInput = remembered && remembered.fileExt === fileExt;

    if (sameInput) {
      setFromOption(remembered.from);
      setToOption(remembered.to);
      setStep("select-to");
    } else if (autoSelectOption) {
      setFromOption(autoSelectOption);
      setToOption(null);
      setStep("select-to");
    } else {
      setFromOption(null);
      setToOption(null);
      setStep("select-from");
    }

    if (!sameInput) previousSelection = null;
    setShowAll(false);
  }, [firstFile]);

  useEffect(() => {
    if (fileExt && fromOption && toOption) {
      previousSelection = { fileExt, from: fromOption, to: toOption };
    }
  }, [fromOption, toOption]);

  useEffect(() => {
    if (previousStep.current === "converting" && step !== "converting" && !popupOpen.peek()) {
      actionRef.current?.focus();
    }
    previousStep.current = step;
  }, [step]);

  const handleFromSelect = useCallback((option: ConversionOption | null) => {
    setFromOption(option);
  }, []);

  const handleToSelect = useCallback((option: ConversionOption | null) => {
    setToOption(option);
  }, []);

  const handleNext = () => {
    if (step === "select-from" && fromOption) {
      setStep("select-to");
    }
  };

  const handleBack = () => {
    if (step === "select-to") {
      setStep("select-from");
    }
  };

  const handleFromToClickFrom = () => {
    setStep("select-from");
  };

  const handleFromToClickTo = () => {
    setStep("select-to");
  };

  const handleConvert = async () => {
    if (!fromOption || !toOption || !firstFile) return;

    const id = ++runId.current;
    const isCurrent = () => runId.current === id;
    setIsConverting(true);
    ConversionInProgress.value = true;
    setStep("converting");
    setRunState("running");
    setRunDetail(undefined);
    setOutputFiles([]);
    ProgressStore.reset();
    const abortController = ProgressStore.controller;

    try {
      const inputFileData = [];
      for (const f of files) {
        let buf;
        try {
          buf = await f.arrayBuffer();
        } catch (e) {
          if (f.size >= 2 ** 31)
            throw new Error(`${f.name} is too large.`, {
              cause: e,
            });
          throw e;
        }
        const bytes = new Uint8Array(buf);

        inputFileData.push({ name: f.name, bytes });
      }

      if (inputFileData.length === 0) {
        if (isCurrent()) setStep("select-to");
        return;
      }

      const fromNode = { handler: fromOption[1], format: fromOption[0] };
      const toNode = { handler: toOption[1], format: toOption[0] };

      const output = await window.tryConvertByTraversing(inputFileData, fromNode, toNode, {
        abort: abortController.signal,
        settings,
      });
      if (!isCurrent()) return;

      if (!output) {
        setRunState("error");
        const [format, { name }] = toOption;
        const unavailable =
          isAdvanced &&
          ![...ConversionOptions].some(
            ([f, handler]) => handler.name === name && f.to && sameFormat(f, format),
          );
        setRunDetail(
          unavailable
            ? `${name} can't convert to ${format.format.toUpperCase()} right now. Check the log for details.`
            : "Could not find a valid conversion route between these formats.",
        );
        return;
      }

      setOutputFiles(output.files);
      setRunDetail(
        `${fromOption[0].format.toUpperCase()} → ${toOption[0].format.toUpperCase()} via ${output.path.map((c) => c.format.format).join(" → ")}`,
      );
      setRunState("done");
    } catch (e) {
      const aborted = e instanceof Error && e.name === "AbortError";
      if (!aborted) console.error(e);
      if (!isCurrent()) return;
      if (aborted) {
        setRunState("paused");
      } else {
        setRunState("error");
        setRunDetail(`An unexpected error occurred: ${e instanceof Error ? e.message : String(e)}`);
      }
    } finally {
      if (isCurrent()) {
        setIsConverting(false);
        ConversionInProgress.value = false;
      }
    }
  };

  const handleDiscard = () => {
    runId.current++;
    ProgressStore.abort();
    setIsConverting(false);
    ConversionInProgress.value = false;
    setOutputFiles([]);
    setStep("select-to");
  };

  const addFileRef = useRef<HTMLInputElement>(null);

  const handleAddClick = (ev: MouseEvent) => {
    ev.preventDefault();
    addFileRef.current?.click();
  };

  const handleAddChange = () => {
    addFiles(addFileRef.current?.files);
    if (addFileRef.current) addFileRef.current.value = "";
  };

  const canProceed =
    step === "select-from" ? !!fromOption : !!fromOption && !!toOption && !!firstFile;

  return (
    <div className="conversion-body">
      <ConversionHeader
        logoDisabled={isConverting}
        settingsCount={Object.keys(settings).length}
        settingsDisabled={step === "converting"}
      />

      <main className="conversion-main">
        {step === "converting" ? (
          <LoadingScreen
            fileName={firstFile?.name || "file"}
            fileSize={firstFile?.size}
            from={fromOption?.[0]}
            to={toOption?.[0]}
            state={runState}
            detail={runDetail}
            outputFiles={outputFiles}
            archiveName={firstFile ? stripExt(firstFile.name) || "converted" : "converted"}
            onPause={() => ProgressStore.abort()}
            onResume={handleConvert}
            onDiscard={handleDiscard}
          />
        ) : (
          <FormatExplorer
            searchScopeRef={actionBarRef}
            conversionOptions={allOptions}
            matchingFrom={fromMatchQuality}
            onBack={handleBack}
            onAdvance={(option) => {
              if (step === "select-from") {
                setFromOption(option);
                setStep("select-to");
              } else {
                setToOption(option);
                requestAnimationFrame(() => actionRef.current?.focus());
              }
            }}
            onSelect={step === "select-from" ? handleFromSelect : handleToSelect}
            direction={step === "select-from" ? "from" : "to"}
            fromOption={fromOption}
            toOption={toOption}
            fromCount={countAvailableFormats(
              showAll ? allOptions : matchingFrom,
              "from",
              isAdvanced,
            )}
            toCount={countAvailableFormats(allOptions, "to", isAdvanced)}
            onClickFrom={handleFromToClickFrom}
            onClickTo={handleFromToClickTo}
            showAll={showAll}
            onShowAll={() => setShowAll(true)}
          />
        )}
        {SettingsPanelOpen.value && step !== "converting" && (
          <SettingsPanel specs={settingSpecs} formatName={toOption?.[0].format.toUpperCase()} />
        )}
      </main>

      {step !== "converting" && (
        <div className="conversion-action-bar" ref={actionBarRef}>
          <div className="conversion-action-files" ref={filesRef}>
            {Object.entries(SelectedFiles.value).map(([key, file]) => (
              <FileInfoBadge
                key={key}
                fileName={file.name}
                fileSize={file.size}
                extension={file.name.split(".").pop()}
                mimeType={file.type}
                onRemove={() => {
                  // Badges render in SelectedFiles order, so the key's index matches the DOM.
                  const buttons = [
                    ...(filesRef.current?.querySelectorAll<HTMLButtonElement>(
                      ".file-info-remove",
                    ) ?? []),
                  ];
                  const index = Object.keys(SelectedFiles.value).indexOf(key);
                  const next = buttons[index + 1] ?? buttons[index - 1];
                  removeFile(key);
                  requestAnimationFrame(() => {
                    if (next?.isConnected) next.focus();
                    else addButtonRef.current?.focus();
                  });
                }}
              />
            ))}
            <button
              ref={addButtonRef}
              type="button"
              className="file-info-badge file-info-add"
              onClick={handleAddClick}
              aria-label="Add more files"
            >
              <Plus size={16} />
            </button>
            <input ref={addFileRef} type="file" multiple hidden onChange={handleAddChange} />
          </div>
          {step === "select-to" && (
            <StyledButton onClick={handleBack}>
              <ArrowLeft size={16} />
              Back
            </StyledButton>
          )}
          <StyledButton
            buttonRef={actionRef}
            className="conversion-primary-action"
            variant={ButtonVariant.Primary}
            disabled={!canProceed}
            onClick={step === "select-from" ? handleNext : handleConvert}
          >
            {step === "select-from" ? "Next" : "Convert"}
            {step === "select-from" && <ArrowRight size={16} />}
          </StyledButton>
        </div>
      )}

      <Footer />
    </div>
  );
}
