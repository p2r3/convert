import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import { addNote, buildMidi, initTrack } from "./midi/midifilelib.js";
import Formats from "src/Formats.ts";
import { InitializationError } from "src/errors.ts";
import { changeExt, ownedBytes } from "src/common/index.ts";
import type { EventTable } from "./midi/midifilelib.types.ts";
import { fromArrayBuffer } from "@nbsjs/core";

export class nbsHandler implements FormatHandler {
  public readonly name = "nbs";
  public supportedFormats = [Formats.MIDI.builder("mid").to(), Formats.NBS.builder("nbs").from()];
  public ready = false;

  async init(): Promise<void> {
    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
  ): Promise<FileData[]> {
    if (!this.ready) throw new InitializationError("Handler not initialized.");
    const outputFiles: FileData[] = [];

    for (const inputFile of inputFiles) {
      if (inputFormat.internal === "nbs" && outputFormat.internal === "mid") {
        let eventTable: EventTable = [];
        // Lifted from midi.ts handler. Should really be deduplicated as a function?
        // Set up Lead 1 (square) with instant envelope
        eventTable.push({
          track: 0,
          tick: 0,
          absoluteSec: null,
          type: "program_change",
          channel: 0,
          program: 80,
        });
        eventTable.push({
          track: 0,
          tick: 0,
          absoluteSec: null,
          type: "control_change",
          channel: 0,
          controller: 73,
          value: 0,
        }); // Attack Time
        eventTable.push({
          track: 0,
          tick: 0,
          absoluteSec: null,
          type: "control_change",
          channel: 0,
          controller: 72,
          value: 0,
        }); // Release Time
        const song = fromArrayBuffer(inputFile.bytes.buffer);
        for (const layer of song.layers) {
          for (const [tick, note] of layer.notes) {
            // TODO: Key, finetuning/pitch
            addNote(eventTable, 0, 0, tick, 12 + 12 + (note.key ?? 0), 3);
          }
        }
        const ticksPerBeat = 20;
        const beatsPerMinute = 60;
        initTrack(eventTable, ticksPerBeat, beatsPerMinute, 0);
        outputFiles.push({
          name: changeExt(inputFile.name, outputFormat.extension),
          bytes: ownedBytes(buildMidi(eventTable)),
        });
      } else {
        throw new TypeError(`Unsupported input format: ${inputFormat.internal}`);
      }
    }

    return outputFiles;
  }
}

export default nbsHandler;
