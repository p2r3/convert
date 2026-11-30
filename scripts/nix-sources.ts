import { basename, join } from "node:path";
import { isPrebuilt, type RequirementsConfig } from "./build/types";

const root = join(import.meta.dir, "..");

const { default: requirements } = (await import(
  join(root, "recipe/requirements.config.ts")
)) as { default: RequirementsConfig };
const prebuiltDir = join(root, "prebuilt");

const downloads: { name: string; url: string; sha256: string }[] = [];
for (const requirement of requirements) {
  if (!requirement.url || isPrebuilt(requirement)) continue;
  if (requirement.hash[0] !== "sha256") {
    throw new Error(`${requirement.name} uses ${requirement.hash[0]}, only sha256 is supported`);
  }
  downloads.push({ name: requirement.name, url: requirement.url, sha256: requirement.hash[1] });
}

const prebuilts: { name: string; url: string; sha256: string }[] = [];
for (const requirement of requirements) {
  if (!isPrebuilt(requirement)) continue;
  const pointerPath = join(prebuiltDir, `${requirement.name}.json`);
  if (!(await Bun.file(pointerPath).exists())) continue;
  const pointer = await Bun.file(pointerPath).json();
  if (!pointer.url) continue;
  prebuilts.push({
    name: basename(new URL(pointer.url).pathname),
    url: pointer.url,
    sha256: pointer.sha256,
  });
}

const sources = {
  downloads: downloads.sort((a, b) => a.name.localeCompare(b.name)),
  prebuilts: prebuilts.sort((a, b) => a.name.localeCompare(b.name)),
};
console.log(JSON.stringify(sources, null, 2));

