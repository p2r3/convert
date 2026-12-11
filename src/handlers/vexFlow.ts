import * as vexml from "@stringsync/vexml";
import VexFlow from "vexflow";
import { Document } from "linkedom/worker";
import { WorkerDOMParser } from "src/common/dom.ts";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";
import { buildMidi, addNote } from "./midi/midifilelib.js";
import bravuraUrl from "@vexflow-fonts/bravura/bravura.woff2?url";
import academicoUrl from "@vexflow-fonts/academico/academico.woff2?url";
import { changeExt, decode, encode, ownedBytes } from "src/common/index.ts";

const DOMParser = WorkerDOMParser;

// Note name to MIDI number mapping
function noteToMidi(step: string, octave: number, alter: number = 0): number {
  const noteMap: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const baseNote = noteMap[step.toUpperCase()];
  if (baseNote === undefined) return 60; // Default to middle C
  return baseNote + (octave + 1) * 12 + alter;
}

function renderCanvases(xml: string): OffscreenCanvas[] {
  const renderDocument = new DOMParser().parseFromString("<html></html>", "text/html");
  const canvases = new Map<Element, OffscreenCanvas>();

  const createElement = renderDocument.createElement.bind(renderDocument);
  Object.assign(renderDocument, {
    createElement(tag: string) {
      const element = createElement(tag);
      if (tag === "canvas") {
        const canvas = new OffscreenCanvas(300, 150);
        Object.assign(element, { getContext: () => canvas.getContext("2d") });
        canvases.set(element, canvas);
      }
      return element;
    },
  });
  VexFlow.Element.setTextMeasurementCanvas(new OffscreenCanvas(300, 150));
  // VexML's DOM wrapper is synchronous; don't leave these globals in the shared worker.
  Object.assign(globalThis, { document: renderDocument, Document, DOMParser });

  try {
    const div = renderDocument.createElement("div");
    vexml.renderMusicXML(xml, div, {
      config: { ...vexml.DEFAULT_CONFIG, WIDTH: 800, DRAWING_BACKEND: "canvas" },
    });
    return Array.from(div.querySelectorAll("canvas"), (canvas) => canvases.get(canvas)!);
  } finally {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "Document");
    Reflect.deleteProperty(globalThis, "DOMParser");
  }
}

function durationTicksOf(el: Element, ticksPerDivision: number) {
  const durationEl = el.querySelector("duration");
  const duration = durationEl ? parseInt(durationEl.textContent || "0") : 0;
  return Math.round((Number.isFinite(duration) ? duration : 0) * ticksPerDivision);
}

class vexFlowHandler implements FormatHandler {
  public readonly name = "vexFlow";
  public supportedFormats = [
    Formats.MUSICXML.builder("musicxml").from(),
    Formats.MXL.builder("mxl").from(),
    Formats.HTML.builder("html").to(),
    Formats.MIDI.builder("mid").to(),
  ];
  public ready = false;
  private static fontsLoaded = false;

  async init() {
    // Load VexFlow fonts (required for VexFlow 5)
    if (!vexFlowHandler.fontsLoaded) {
      try {
        await VexFlow.Font.load("Bravura", bravuraUrl);
        await VexFlow.Font.load("Academico", academicoUrl);
        vexFlowHandler.fontsLoaded = true;
        // oxlint-disable-next-line eslint/no-console -- init has no ctx
        console.debug("VexFlow fonts loaded successfully");
      } catch (e) {
        // oxlint-disable-next-line eslint/no-console -- init has no ctx
        console.warn("Error loading VexFlow fonts:", e);
        // Try to continue anyway, doConvert retries
      }
    }

    this.ready = true;
  }

  /**
   * Convert MusicXML to MIDI event table
   */
  private musicXMLToMidiEvents(xmlString: string, ctx?: ConvertContext): any[] {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlString, "application/xml");

    // Check for parsing errors
    const parserError = doc.querySelector("parsererror");
    if (parserError) {
      throw new Error("Failed to parse MusicXML: " + parserError.textContent);
    }

    // Check for score-partwise or score-timewise root element
    const scorePartwise = doc.querySelector("score-partwise");
    const scoreTimewise = doc.querySelector("score-timewise");

    if (!scorePartwise && !scoreTimewise) {
      ctx?.log(`XML structure: ${doc.documentElement?.tagName}`, "debug");
      throw new Error("Invalid MusicXML: missing score-partwise or score-timewise element");
    }

    const events: any[] = [];
    let skippedNotes = 0;
    const ticksPerBeat = 480; // Standard MIDI resolution
    let currentTempo = 120; // Default BPM

    // Parse divisions (ticks per quarter note in MusicXML)
    // Divisions can be in different places in the structure
    let divisionsEl = doc.querySelector("divisions");
    if (!divisionsEl) {
      // Try looking in attributes
      divisionsEl = doc.querySelector("attributes divisions");
    }
    const divisions = divisionsEl ? parseInt(divisionsEl.textContent || "1") : 1;
    const ticksPerDivision = ticksPerBeat / divisions;
    ctx?.log(`MusicXML: divisions=${divisions}, ticksPerDivision=${ticksPerDivision}`, "debug");

    // Parse tempo from sound or direction elements
    const soundEl = doc.querySelector("sound[tempo]");
    if (soundEl) {
      const tempoStr = soundEl.getAttribute("tempo");
      if (tempoStr) {
        currentTempo = parseFloat(tempoStr);
        ctx?.log(`Found tempo: ${currentTempo} BPM`, "debug");
      }
    }

    // Get all parts (tracks) - they are direct children of score-partwise
    const parts = scorePartwise
      ? scorePartwise.querySelectorAll(":scope > part")
      : scoreTimewise
        ? scoreTimewise.querySelectorAll(":scope > part")
        : [];
    ctx?.log(`Found ${parts.length} part(s) in MusicXML`, "debug");

    if (parts.length === 0) {
      throw new Error(
        "No parts found in MusicXML. The file may be empty or have an unsupported structure.",
      );
    }

    parts.forEach((part, partIndex) => {
      let partTick = 0;
      const channel = partIndex % 16; // MIDI has 16 channels
      const track = 0; // Use single track (format 0) for better compatibility

      // Set program (instrument) if available
      const instrumentEl = part.querySelector("score-instrument");
      if (instrumentEl) {
        events.push({
          track: track,
          tick: 0,
          absoluteSec: null,
          type: "program_change",
          channel: channel,
          program: 0, // Default to Acoustic Grand Piano
        });
      }

      const measures = part.querySelectorAll("measure");
      ctx?.log(`Part ${partIndex}: ${measures.length} measure(s)`, "debug");

      let lastNoteStartTick = 0;

      measures.forEach((measure, _measureIndex) => {
        Array.from(measure.children).forEach((note) => {
          const tag = note.localName;
          if (tag === "backup") {
            partTick = Math.max(0, partTick - durationTicksOf(note, ticksPerDivision));
            return;
          }
          if (tag === "forward") {
            partTick += durationTicksOf(note, ticksPerDivision);
            return;
          }
          if (tag !== "note") return;

          const isRest = note.querySelector("rest") !== null;
          const isChord = note.querySelector("chord") !== null;

          const durationTicks = durationTicksOf(note, ticksPerDivision);

          const noteStartTick = isChord ? lastNoteStartTick : partTick;
          if (!isChord) {
            lastNoteStartTick = partTick;
            partTick += durationTicks;
          }

          if (!isRest) {
            const pitchEl = note.querySelector("pitch");
            if (pitchEl) {
              const stepEl = pitchEl.querySelector("step");
              const octaveEl = pitchEl.querySelector("octave");
              const alterEl = pitchEl.querySelector("alter");

              if (stepEl && octaveEl) {
                const step = stepEl.textContent || "C";
                const octave = parseInt(octaveEl.textContent || "4");
                const alter = alterEl ? parseInt(alterEl.textContent || "0") : 0;
                const midiNote = noteToMidi(step, octave, alter);

                // Validate MIDI note is in valid range (21-108 for standard piano)
                if (midiNote < 0 || midiNote > 127) {
                  skippedNotes++;
                  return;
                }

                // Skip extremely low notes that might be parsing errors
                if (midiNote < 21) {
                  skippedNotes++;
                  return;
                }

                // Get velocity from dynamics (default to 80)
                let velocity = 80;
                const dynamicsEl = note.querySelector("dynamics");
                if (dynamicsEl) {
                  // Map dynamics to velocity (simplified)
                  if (dynamicsEl.querySelector("pp")) velocity = 40;
                  else if (dynamicsEl.querySelector("p")) velocity = 60;
                  else if (dynamicsEl.querySelector("mp")) velocity = 70;
                  else if (dynamicsEl.querySelector("mf")) velocity = 85;
                  else if (dynamicsEl.querySelector("f")) velocity = 100;
                  else if (dynamicsEl.querySelector("ff")) velocity = 115;
                }

                addNote(events, track, channel, noteStartTick, midiNote, durationTicks, velocity);
              }
            }
          }
        });
      });
    });

    ctx?.log(`Generated ${events.length} events before initTrack`, "debug");
    if (skippedNotes)
      ctx?.log(`Skipped ${skippedNotes} note(s) that are too low or too high.`, "warn");

    // Important: Don't call initTrack - we'll manually create the header
    // to ensure proper format 0 MIDI file structure

    // Add header manually
    events.unshift(
      {
        track: -1,
        tick: 0,
        absoluteSec: null,
        type: "header",
        format: 0, // Force format 0 (single track)
        numTracks: 1, // Force single track
        division: ticksPerBeat,
        ticksPerBeat: ticksPerBeat,
      },
      {
        track: 0,
        tick: 0,
        absoluteSec: null,
        type: "meta",
        metaType: 0x51,
        metaName: "Set Tempo",
        tempo: Math.round(60_000_000 / currentTempo),
        bpm: currentTempo,
      },
    );

    ctx?.log(`Final event count: ${events.length}`, "debug");
    ctx?.log(
      `Note events: ${events.filter((e) => e.type === "note_on" || e.type === "note_off").length}`,
      "debug",
    );
    return events;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    if (inputFormat.internal !== "musicxml" && inputFormat.internal !== "mxl") {
      throw new TypeError(
        `Unsupported input format of ${inputFormat.internal}. Expected MusicXML or MXL.`,
      );
    }
    if (outputFormat.internal !== "html" && outputFormat.internal !== "mid") {
      throw new TypeError(
        `Unsupported output format of ${outputFormat.internal}. Expected HTML or MIDI.`,
      );
    }

    const outputFiles: FileData[] = [];

    for (const inputFile of inputFiles) {
      // Get the MusicXML string
      let xmlString: string;

      if (inputFormat.internal === "mxl" || inputFile.name.toLowerCase().endsWith(".mxl")) {
        // MXL format (compressed) - need to decompress
        const JSZip = (await import("jszip")).default;
        const zip = new JSZip();
        await zip.loadAsync(inputFile.bytes);
        ctx?.log(`MXL files: ${Object.keys(zip.files).join(", ")}`, "debug");

        // Find the main MusicXML file (usually in rootfiles from META-INF/container.xml)
        let xmlFile = null;

        // First, try to read container.xml
        const containerFile = zip.file("META-INF/container.xml");
        if (containerFile) {
          try {
            const containerXml = await containerFile.async("string");
            ctx?.log(`Container.xml: ${containerXml}`, "debug");
            const containerDoc = new DOMParser().parseFromString(containerXml, "application/xml");
            const rootfileEl = containerDoc.querySelector("rootfile");
            if (rootfileEl) {
              const fullPath = rootfileEl.getAttribute("full-path");
              ctx?.log(`Rootfile path from container: ${fullPath}`, "debug");
              if (fullPath) {
                const foundFile = zip.file(fullPath);
                if (foundFile) {
                  xmlFile = foundFile;
                }
              }
            }
          } catch (e) {
            ctx?.log(
              `Could not read container.xml: ${e instanceof Error ? e.message : String(e)}`,
              "warn",
            );
          }
        }

        // If no container.xml or it didn't work, look for XML files
        if (!xmlFile) {
          const xmlFiles = zip.file(/\.xml$/i);
          ctx?.log(`Found XML files: ${xmlFiles.map((f) => f.name).join(", ")}`, "debug");
          // Skip META-INF files and container.xml
          xmlFile = xmlFiles.find(
            (f) => !f.name.includes("META-INF") && !f.name.includes("container.xml"),
          );
          if (!xmlFile && xmlFiles.length > 0) {
            xmlFile = xmlFiles[0];
          }
        }

        if (!xmlFile) {
          throw new Error("Could not find MusicXML file in MXL archive");
        }

        ctx?.log(`Using XML file: ${xmlFile.name}`, "debug");
        xmlString = await xmlFile.async("string");
        ctx?.log(`XML content length: ${xmlString.length}`, "debug");
        ctx?.log(`XML starts with: ${xmlString.substring(0, 200)}`, "debug");
      } else {
        // Uncompressed MusicXML format
        xmlString = decode(inputFile.bytes);
      }

      // Handle MIDI output
      if (outputFormat.internal === "mid") {
        const events = this.musicXMLToMidiEvents(xmlString, ctx);

        // Validate that we have some notes
        const noteEvents = events.filter((e) => e.type === "note_on" || e.type === "note_off");
        if (noteEvents.length === 0) {
          throw new Error("No notes found in MusicXML file");
        }

        const midiBytes = buildMidi(events);

        // Validate MIDI header
        if (
          midiBytes.length < 14 ||
          midiBytes[0] !== 0x4d ||
          midiBytes[1] !== 0x54 ||
          midiBytes[2] !== 0x68 ||
          midiBytes[3] !== 0x64
        ) {
          throw new Error("Failed to generate valid MIDI file");
        }

        const name = changeExt(inputFile.name, "mid");
        outputFiles.push({ bytes: ownedBytes(midiBytes), name });
        continue;
      }

      // Handle HTML output
      // Ensure fonts are loaded before rendering
      if (!vexFlowHandler.fontsLoaded) {
        await VexFlow.Font.load("Bravura", bravuraUrl);
        await VexFlow.Font.load("Academico", academicoUrl);
        vexFlowHandler.fontsLoaded = true;
      }
      VexFlow.setFonts("Bravura", "Academico");

      const canvases = renderCanvases(xmlString);
      if (canvases.length === 0) {
        throw new Error("Failed to render MusicXML - no canvases generated");
      }

      // Convert canvases to base64 images for embedding in HTML
      const imageDataPromises = canvases.map(async (canvas) => {
        const blob = await canvas.convertToBlob({ type: "image/png" });
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.addEventListener("load", () =>
            typeof reader.result === "string"
              ? resolve(reader.result)
              : reject(new Error("Could not read the image as a data URL.")),
          );
          reader.addEventListener("error", () => reject(reader.error));
          reader.readAsDataURL(blob);
        });
      });

      const imageDataUrls = await Promise.all(imageDataPromises);

      // Create HTML with embedded images
      const imagesHtml = imageDataUrls
        .map(
          (dataUrl, idx) =>
            `<img src="${dataUrl}" alt="Music notation page ${idx + 1}" style="display: block; width: 100%; margin-bottom: 20px;" />`,
        )
        .join("\n    ");

      // Create a complete HTML document with embedded images
      const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Music Score</title>
  <style>
    body {
      margin: 0;
      padding: 20px;
      background: white;
      font-family: Arial, sans-serif;
    }
    .vexml-container {
      max-width: 900px;
      margin: 0 auto;
      background: white;
      padding: 20px;
    }
    img {
      display: block;
      width: 100%;
      height: auto;
      margin-bottom: 20px;
    }
  </style>
</head>
<body>
  <div class="vexml-container">
    ${imagesHtml}
  </div>
</body>
</html>`;

      // Convert HTML to Uint8Array
      const bytes = encode(html);
      const name = changeExt(inputFile.name, "html");

      outputFiles.push({ bytes, name });
    }

    return outputFiles;
  }
}

export default vexFlowHandler;
