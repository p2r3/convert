import JSZip from "jszip";
import type { FileData } from "src/FormatHandler.ts";
import { ownedBytes } from "./index.ts";
import { filePath, joinPath, splitPath } from "./path.ts";

/**
 * Reads every non-empty file in a zip, folders kept.
 * @param parent Folder to put the entries in, e.g. from `extractedParent`.
 */
export async function readZip(bytes: Uint8Array, parent?: string): Promise<FileData[]> {
  const zip = await JSZip.loadAsync(bytes);
  const files: FileData[] = [];
  for (const path of Object.keys(zip.files).toSorted()) {
    const data = ownedBytes(await zip.files[path].async("uint8array"));
    if (!data.length) continue; // folders and empty files
    files.push({ ...splitPath(path, parent), bytes: data });
  }
  return files;
}

/** Packs files into a zip at their paths. `level` 0 stores, otherwise deflates. */
export async function writeZip(
  files: FileData[],
  level?: number,
  onProgress?: (fraction: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const zip = new JSZip();
  for (const file of files) {
    const { name, path } = splitPath(filePath(file));
    zip.file(joinPath(path, name), file.bytes);
  }
  return ownedBytes(
    await zip.generateAsync(
      {
        type: "uint8array",
        compression: level === 0 ? "STORE" : "DEFLATE",
        compressionOptions: level ? { level } : undefined,
      },
      onProgress && (({ percent }) => onProgress(percent / 100)),
    ),
  );
}
